import type { Context, Next } from "hono";
import type { Env, SessionPayload } from "./env.js";

const encoder = new TextEncoder();

function toHex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function toBase64Url(input: string): string {
  return btoa(input).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(input: string): string {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((input.length + 3) % 4);
  return atob(padded);
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function sha256Hex(value: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return toHex(hash);
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return toHex(sig);
}

function getSigningSecret(env: Env, requestUrl?: string): string {
  if (env.SESSION_SECRET) return env.SESSION_SECRET;
  if (requestUrl) {
    try {
      const host = new URL(requestUrl).hostname;
      if (host !== "localhost" && host !== "127.0.0.1") {
        throw new Error("SESSION_SECRET is required in non-local environments");
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes("SESSION_SECRET")) throw err;
    }
  }
  // shortcut: falls back to deterministic dev secret only when SESSION_SECRET is unset on localhost/tests
  return "cadence-local-dev-signing-secret-change-in-prod";
}

async function deriveAesKey(secret: string): Promise<CryptoKey> {
  const hash = await crypto.subtle.digest("SHA-256", encoder.encode(secret));
  return crypto.subtle.importKey("raw", hash, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function encryptSecret(plaintext: string, env: Env, requestUrl?: string): Promise<string> {
  const key = await deriveAesKey(getSigningSecret(env, requestUrl));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(plaintext));
  const ivHex = toHex(iv.buffer);
  const cipherB64 = btoa(String.fromCharCode(...new Uint8Array(cipher)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  return `enc:v1:${ivHex}:${cipherB64}`;
}

export async function signSessionToken(
  payload: Omit<SessionPayload, "exp">,
  env: Env,
  ttlSeconds = 60 * 60 * 24 * 7,
  requestUrl?: string
): Promise<string> {
  const fullPayload: SessionPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const body = toBase64Url(JSON.stringify(fullPayload));
  const sig = await hmacSha256Hex(getSigningSecret(env, requestUrl), body);
  return `${body}.${sig}`;
}

export async function verifySessionToken(
  token: string,
  env: Env,
  requestUrl?: string
): Promise<SessionPayload | null> {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = await hmacSha256Hex(getSigningSecret(env, requestUrl), body);
  if (!timingSafeEqualStr(sig, expected)) return null;

  try {
    const parsed = JSON.parse(fromBase64Url(body)) as SessionPayload;
    if (!parsed.workspaceId || !parsed.exp) return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Verifies Stripe-Signature header (`t=<ts>,v1=<hex>`) against raw request body
 * with 5-minute replay tolerance.
 */
export async function verifyStripeSignature(
  rawBody: string,
  signatureHeader: string | null,
  webhookSecret: string,
  nowSeconds = Math.floor(Date.now() / 1000)
): Promise<boolean> {
  if (!signatureHeader || !webhookSecret) return false;
  const parts = signatureHeader.split(",").map((p) => p.trim());
  const tPart = parts.find((p) => p.startsWith("t="));
  const v1Parts = parts.filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));
  if (!tPart || v1Parts.length === 0) return false;

  const timestamp = Number(tPart.slice(2));
  if (!Number.isFinite(timestamp) || Math.abs(nowSeconds - timestamp) > 300) {
    return false;
  }

  const expected = await hmacSha256Hex(webhookSecret, `${timestamp}.${rawBody}`);
  return v1Parts.some((v1) => timingSafeEqualStr(v1, expected));
}

export async function securityHeadersMiddleware(c: Context, next: Next): Promise<void> {
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "strict-origin-when-cross-origin");
  c.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  c.header(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https:; connect-src 'self' https://api.attio.com https://api.stripe.com; frame-ancestors 'self' https://app.attio.com;"
  );
}

export function logStructured(event: {
  requestId: string;
  workspaceId?: string;
  action: string;
  status: number;
  durationMs: number;
  errorCode?: string;
}): void {
  console.log(JSON.stringify({ ts: new Date().toISOString(), ...event }));
}
