import { describe, expect, it } from "vitest";
import { createApp } from "../worker/index.js";
import type { Env } from "../worker/env.js";

/**
 * Lightweight in-memory SQLite-like mock D1Database for fast, deterministic
 * Worker security, multi-tenant, Stripe webhook, and API contract tests.
 */
function createMockD1() {
  const workspaces = new Map<string, Record<string, unknown>>();
  const quotas = new Map<string, Record<string, unknown>>();
  const deals = new Map<string, Record<string, unknown>>();
  const snapshots = new Map<string, Record<string, unknown>>();
  const webhookEvents = new Set<string>();

  function makeStmt(sql: string, bindings: unknown[] = []) {
    const normalized = sql.replace(/\s+/g, " ").trim().toLowerCase();

    const execFirst = async <T>(): Promise<T | null> => {
      if (normalized === "select 1") return { "1": 1 } as T;
      if (normalized.startsWith("select id from workspaces where id = ?")) {
        const ws = workspaces.get(String(bindings[0]));
        return (ws ? { id: ws.id } : null) as T | null;
      }
      if (normalized.startsWith("select * from workspaces where id = ?")) {
        return (workspaces.get(String(bindings[0])) ?? null) as T | null;
      }
      if (normalized.startsWith("select id, plan, api_key_hash from workspaces where attio_workspace_id = ?")) {
        for (const ws of workspaces.values()) {
          if (ws.attio_workspace_id === bindings[0]) {
            return { id: ws.id, plan: ws.plan, api_key_hash: ws.api_key_hash } as T;
          }
        }
        return null;
      }
      if (normalized.startsWith("select id from workspaces where stripe_subscription_id = ?")) {
        for (const ws of workspaces.values()) {
          if (ws.stripe_subscription_id === bindings[0] || ws.stripe_customer_id === bindings[1]) {
            return { id: ws.id } as T;
          }
        }
        return null;
      }
      if (normalized.startsWith("select id, attio_workspace_id from workspaces where api_key_hash = ?")) {
        for (const ws of workspaces.values()) {
          if (ws.api_key_hash === bindings[0]) {
            return { id: ws.id, attio_workspace_id: ws.attio_workspace_id } as T;
          }
        }
        return null;
      }
      if (normalized.startsWith("select * from deal_states where workspace_id = ? and attio_deal_id = ?")) {
        return (deals.get(`${bindings[0]}:${bindings[1]}`) ?? null) as T | null;
      }
      if (normalized.startsWith("select close_date, initial_close_date, slip_count from deal_states")) {
        const d = deals.get(`${bindings[0]}:${bindings[1]}`);
        return (d ?? null) as T | null;
      }
      if (normalized.startsWith("select count(*) as cnt from deal_states where workspace_id = ?")) {
        let cnt = 0;
        for (const d of deals.values()) if (d.workspace_id === bindings[0]) cnt++;
        return { cnt } as T;
      }
      if (normalized.startsWith("select count(*) as cnt from pipeline_snapshots where workspace_id = ?")) {
        let cnt = 0;
        for (const s of snapshots.values()) if (s.workspace_id === bindings[0]) cnt++;
        return { cnt } as T;
      }
      return null;
    };

    const execAll = async <T>(): Promise<{ results: T[] }> => {
      if (normalized.startsWith("select * from deal_states where workspace_id = ?")) {
        const results = [...deals.values()].filter((d) => d.workspace_id === bindings[0]) as T[];
        return { results };
      }
      if (normalized.startsWith("select rep_id, rep_name")) {
        const results = [...quotas.values()].filter(
          (q) => q.workspace_id === bindings[0] && q.period === bindings[1]
        ) as T[];
        return { results };
      }
      if (normalized.startsWith("select id, period, label, taken_at")) {
        const results = [...snapshots.values()].filter(
          (s) => s.workspace_id === bindings[0] && s.period === bindings[1]
        ) as T[];
        return { results };
      }
      return { results: [] };
    };

    const execRun = async () => {
      if (normalized.startsWith("insert or ignore into workspaces")) {
        const id = String(bindings[0]);
        if (!workspaces.has(id)) {
          workspaces.set(id, {
            id,
            attio_workspace_id: bindings[1],
            name: bindings[2],
            plan: "growth",
            methodology: "MEDDPICC",
            stage_probabilities_json: '{"Discovery":20,"Qualification":35,"Proposal":55,"Negotiation":80,"Closed Won":100,"Closed Lost":0}',
            stage_sla_days_json: '{"Discovery":14,"Qualification":14,"Proposal":21,"Negotiation":14}',
            api_key_hash: bindings[3],
          });
        }
        return { meta: { changes: 1 } };
      }
      if (normalized.startsWith("insert into workspaces")) {
        const id = String(bindings[0]);
        workspaces.set(id, {
          id,
          attio_workspace_id: bindings[1],
          name: bindings[2],
          plan: "free",
          methodology: "MEDDPICC",
          stage_probabilities_json: '{"Discovery":20,"Qualification":35,"Proposal":55,"Negotiation":80,"Closed Won":100,"Closed Lost":0}',
          stage_sla_days_json: '{"Discovery":14,"Qualification":14,"Proposal":21,"Negotiation":14}',
          attio_access_token_enc: bindings[3],
          api_key_hash: bindings[4],
        });
        return { meta: { changes: 1 } };
      }
      if (normalized.startsWith("insert or ignore into quotas")) {
        quotas.set(`${bindings[1]}:${bindings[2]}:${bindings[5]}`, {
          id: bindings[0],
          workspace_id: bindings[1],
          rep_id: bindings[2],
          rep_name: bindings[3],
          rep_email: bindings[4],
          period: bindings[5],
          quota_amount: bindings[6],
          manager_override_amount: bindings[7],
          commit_locked_at: null,
        });
        return { meta: { changes: 1 } };
      }
      if (normalized.startsWith("insert or ignore into deal_states") || normalized.startsWith("insert into deal_states")) {
        const wsId = String(bindings[1]);
        const attioId = String(bindings[2]);
        deals.set(`${wsId}:${attioId}`, {
          id: bindings[0],
          workspace_id: wsId,
          attio_deal_id: attioId,
          deal_name: bindings[3],
          company_name: bindings[4],
          owner_id: bindings[5],
          owner_name: bindings[6],
          stage: bindings[7],
          amount: bindings[8],
          currency: bindings[9],
          close_date: bindings[10],
          initial_close_date: bindings[11],
          slip_count: bindings[12],
          days_in_stage: bindings[13],
          contact_count: bindings[14],
          last_activity_at: bindings[15],
          next_step: bindings[16],
          next_step_due_at: bindings[17],
          forecast_category: bindings[18],
          manager_category: bindings[19],
          risk_score: bindings[20],
          meddpicc_score: bindings[21],
          scorecard_json: bindings[22],
          notes_excerpt: bindings[23],
          ai_brief_json: null,
        });
        return { meta: { changes: 1 } };
      }
      if (normalized.startsWith("update deal_states set forecast_category")) {
        const key = `${bindings[12]}:${bindings[13]}`;
        const existing = deals.get(key);
        if (existing) {
          existing.forecast_category = bindings[0];
          existing.manager_category = bindings[1];
          existing.stage = bindings[2];
          existing.amount = bindings[3];
          existing.close_date = bindings[4];
          existing.slip_count = bindings[5];
          existing.next_step = bindings[6];
          existing.next_step_due_at = bindings[7];
          existing.scorecard_json = bindings[8];
          existing.notes_excerpt = bindings[9];
          existing.risk_score = bindings[10];
          existing.meddpicc_score = bindings[11];
        }
        return { meta: { changes: existing ? 1 : 0 } };
      }
      if (normalized.startsWith("insert or ignore into pipeline_snapshots") || normalized.startsWith("insert into pipeline_snapshots")) {
        snapshots.set(String(bindings[0]), {
          id: bindings[0],
          workspace_id: bindings[1],
          period: bindings[2],
          label: bindings[3],
          taken_at: bindings[4],
          total_pipeline: bindings[5],
          commit_total: bindings[6],
          best_case_total: bindings[7],
          weighted_total: bindings[8],
          ai_adjusted_total: bindings[9],
          closed_won_total: bindings[10],
          deals_json: bindings[11],
        });
        return { meta: { changes: 1 } };
      }
      if (normalized.startsWith("insert or ignore into webhook_events")) {
        const eventId = String(bindings[1]);
        if (webhookEvents.has(eventId)) return { meta: { changes: 0 } };
        webhookEvents.add(eventId);
        return { meta: { changes: 1 } };
      }
      if (normalized.startsWith("update workspaces set plan = 'free', subscription_status = 'canceled'")) {
        const ws = workspaces.get(String(bindings[0]));
        if (ws) {
          ws.plan = "free";
          ws.subscription_status = "canceled";
        }
        return { meta: { changes: ws ? 1 : 0 } };
      }
      if (normalized.startsWith("update workspaces set plan = 'free'")) {
        const ws = workspaces.get(String(bindings[1]));
        if (ws) {
          ws.plan = "free";
          ws.subscription_status = bindings[0];
        }
        return { meta: { changes: ws ? 1 : 0 } };
      }
      if (normalized.startsWith("update workspaces set plan = ?")) {
        const ws = workspaces.get(String(bindings[4] ?? bindings[3]));
        if (ws) {
          ws.plan = bindings[0];
          if (bindings[1]) ws.stripe_customer_id = bindings[1];
          if (bindings[2]) ws.stripe_subscription_id = bindings[2];
        }
        return { meta: { changes: ws ? 1 : 0 } };
      }
      if (normalized.startsWith("update workspaces set subscription_status = ?")) {
        const ws = workspaces.get(String(bindings[1]));
        if (ws) ws.subscription_status = bindings[0];
        return { meta: { changes: ws ? 1 : 0 } };
      }
      return { meta: { changes: 1 } };
    };

    return {
      bind: (...args: unknown[]) => makeStmt(sql, args),
      first: execFirst,
      all: execAll,
      run: execRun,
    };
  }

  return {
    prepare: (sql: string) => makeStmt(sql),
  } as unknown as D1Database;
}

async function signStripeHeader(body: string, secret: string): Promise<string> {
  const ts = Math.floor(Date.now() / 1000);
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBuf = await crypto.subtle.sign("HMAC", key, enc.encode(`${ts}.${body}`));
  const hex = [...new Uint8Array(sigBuf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `t=${ts},v1=${hex}`;
}

describe("Cadence Worker API, Security & Billing", () => {
  const env: Env = {
    DB: createMockD1(),
    APP_NAME: "Cadence",
    APP_URL: "https://cadence-attio.northfieldsoftware.workers.dev",
    SUPPORT_EMAIL: "maanindersinghsidhu@gmail.com",
    SESSION_SECRET: "test-secret-key-32-chars-minimum",
    STRIPE_WEBHOOK_SECRET: "whsec_test_cadence_secret",
  };
  const app = createApp();

  it("exposes /api/health with security headers and blocks unauthenticated API calls", async () => {
    const health = await app.request("/api/health", {}, env);
    expect(health.status).toBe(200);
    expect(health.headers.get("x-content-type-options")).toBe("nosniff");
    expect(health.headers.get("content-security-policy")).toContain("frame-ancestors");

    const unauth = await app.request("/api/forecast", {}, env);
    expect(unauth.status).toBe(401);
  });

  it("returns reconciled forecast waterfall and enforces strict multi-tenant isolation", async () => {
    const demoRes = await app.request("/api/auth/demo", { method: "POST" }, env);
    expect(demoRes.status).toBe(200);
    const { token: demoToken } = (await demoRes.json()) as { token: string };

    const forecastRes = await app.request(
      "/api/forecast?period=2026-Q4",
      { headers: { Authorization: `Bearer ${demoToken}` } },
      env
    );
    expect(forecastRes.status).toBe(200);
    const forecast = (await forecastRes.json()) as {
      waterfall: { reconciled: boolean };
      deals: Array<{ attioDealId: string }>;
    };
    expect(forecast.waterfall.reconciled).toBe(true);
    expect(forecast.deals.length).toBeGreaterThanOrEqual(10);

    // Create a second isolated tenant workspace (free plan)
    const wsBRes = await app.request(
      "/api/auth/connect-attio",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ attioWorkspaceId: "tenant_b", workspaceName: "Tenant B" }),
      },
      env
    );
    expect(wsBRes.status).toBe(200);
    const { token: tokenB, workspaceId: wsBId } = (await wsBRes.json()) as {
      token: string;
      workspaceId: string;
    };

    // Tenant B must NOT see Tenant A's deal (Anti-IDOR)
    const crossTenant = await app.request(
      "/api/deals/attio_deal_002",
      { headers: { Authorization: `Bearer ${tokenB}` } },
      env
    );
    expect(crossTenant.status).toBe(404);

    // Free plan server-side entitlement gate blocks board CSV export
    const blockedCsv = await app.request(
      "/api/export/csv?period=2026-Q4",
      { headers: { Authorization: `Bearer ${tokenB}` } },
      env
    );
    expect(blockedCsv.status).toBe(403);

    // Stripe webhook rejects invalid signature (401)
    const payload = JSON.stringify({
      id: "evt_upgrade_123",
      type: "checkout.session.completed",
      data: {
        object: {
          customer: "cus_123",
          subscription: "sub_123",
          metadata: { workspaceId: wsBId, plan: "growth" },
        },
      },
    });
    const badWebhook = await app.request(
      "/api/webhooks/stripe",
      { method: "POST", headers: { "stripe-signature": "t=1,v1=deadbeef" }, body: payload },
      env
    );
    expect(badWebhook.status).toBe(401);

    // Valid Stripe webhook upgrades Tenant B to growth and handles replay idempotently
    const validSig = await signStripeHeader(payload, env.STRIPE_WEBHOOK_SECRET!);
    const okWebhook = await app.request(
      "/api/webhooks/stripe",
      { method: "POST", headers: { "stripe-signature": validSig }, body: payload },
      env
    );
    expect(okWebhook.status).toBe(200);
    expect(((await okWebhook.json()) as { duplicate: boolean }).duplicate).toBe(false);

    const replayWebhook = await app.request(
      "/api/webhooks/stripe",
      { method: "POST", headers: { "stripe-signature": validSig }, body: payload },
      env
    );
    expect(replayWebhook.status).toBe(200);
    expect(((await replayWebhook.json()) as { duplicate: boolean }).duplicate).toBe(true);

    // Now Tenant B (upgraded to growth) can export CSV!
    const allowedCsv = await app.request(
      "/api/export/csv?period=2026-Q4",
      { headers: { Authorization: `Bearer ${tokenB}` } },
      env
    );
    expect(allowedCsv.status).toBe(200);
  });

  it("increments close-date slip count when close date pushes later", async () => {
    const demoRes = await app.request("/api/auth/demo", { method: "POST" }, env);
    const { token } = (await demoRes.json()) as { token: string };

    const patchRes = await app.request(
      "/api/deals/attio_deal_002",
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ closeDate: "2026-12-30", forecastCategory: "commit" }),
      },
      env
    );
    expect(patchRes.status).toBe(200);
    const body = (await patchRes.json()) as { deal: { slipCount: number } };
    expect(body.deal.slipCount).toBe(1);
  });

  it("blocks unauthenticated takeover of existing workspaces and handles Stripe downgrade webhooks", async () => {
    // 1. Register new tenant C
    const wsCRes = await app.request(
      "/api/auth/connect-attio",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ attioWorkspaceId: "tenant_c", workspaceName: "Tenant C" }),
      },
      env
    );
    expect(wsCRes.status).toBe(200);
    const { workspaceId: wsCId, apiKey: wsCApiKey } = (await wsCRes.json()) as {
      workspaceId: string;
      apiKey: string;
    };

    // 2. Unauthenticated attacker trying to claim tenant_c must be rejected (403)
    const hijackRes = await app.request(
      "/api/auth/connect-attio",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ attioWorkspaceId: "tenant_c", workspaceName: "Hijacked" }),
      },
      env
    );
    expect(hijackRes.status).toBe(403);

    // 3. Demo workspace ID cannot be claimed via connect-attio
    const demoHijack = await app.request(
      "/api/auth/connect-attio",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ attioWorkspaceId: "attio_demo_workspace_v1", workspaceName: "Evil" }),
      },
      env
    );
    expect(demoHijack.status).toBe(403);

    // 4. Legitimate owner with Workspace API Key CAN reconnect
    const reconnectRes = await app.request(
      "/api/auth/connect-attio",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Cadence-Api-Key": wsCApiKey },
        body: JSON.stringify({ attioWorkspaceId: "tenant_c", workspaceName: "Tenant C" }),
      },
      env
    );
    expect(reconnectRes.status).toBe(200);

    // 5. Stripe checkout.session.completed upgrades tenant C, then subscription.deleted without metadata downgrades by subscription ID
    const upPayload = JSON.stringify({
      id: "evt_up_c",
      type: "checkout.session.completed",
      data: { object: { customer: "cus_c", subscription: "sub_c", metadata: { workspaceId: wsCId, plan: "growth" } } },
    });
    const upSig = await signStripeHeader(upPayload, env.STRIPE_WEBHOOK_SECRET!);
    expect(
      (await app.request("/api/webhooks/stripe", { method: "POST", headers: { "stripe-signature": upSig }, body: upPayload }, env)).status
    ).toBe(200);

    // Non-active subscription.updated (past_due) must NOT upgrade to scale
    const pastDuePayload = JSON.stringify({
      id: "evt_past_due_c",
      type: "customer.subscription.updated",
      data: { object: { id: "sub_c", customer: "cus_c", status: "past_due", metadata: { workspaceId: wsCId, plan: "scale" } } },
    });
    const pdSig = await signStripeHeader(pastDuePayload, env.STRIPE_WEBHOOK_SECRET!);
    await app.request("/api/webhooks/stripe", { method: "POST", headers: { "stripe-signature": pdSig }, body: pastDuePayload }, env);

    const wsInfoRes = await app.request("/api/workspace", { headers: { "X-Cadence-Api-Key": wsCApiKey } }, env);
    expect(((await wsInfoRes.json()) as { plan: string }).plan).toBe("growth");

    // subscription.deleted without metadata still finds tenant C via sub_c and downgrades to free
    const delPayload = JSON.stringify({
      id: "evt_del_c",
      type: "customer.subscription.deleted",
      data: { object: { id: "sub_c", customer: "cus_c" } },
    });
    const delSig = await signStripeHeader(delPayload, env.STRIPE_WEBHOOK_SECRET!);
    await app.request("/api/webhooks/stripe", { method: "POST", headers: { "stripe-signature": delSig }, body: delPayload }, env);

    const wsAfterDel = await app.request("/api/workspace", { headers: { "X-Cadence-Api-Key": wsCApiKey } }, env);
    expect(((await wsAfterDel.json()) as { plan: string }).plan).toBe("free");
  });

  it("serves /support, /privacy, /terms, /docs with 200 HTML and <main> landmark", async () => {
    for (const path of ["/support", "/privacy", "/terms", "/docs"]) {
      const res = await app.request(path, {}, env);
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html).toContain("<main>");
    }
  });
});
