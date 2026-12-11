import { Hono } from "hono";
import { z } from "zod";
import {
  assessDealRisk,
  checkFeatureEntitlement,
  computeForecastRollup,
  computePipelineWaterfall,
  computeScorecardScore,
  DealRecordSchema,
  DEFAULT_STAGE_PROBABILITIES,
  DEFAULT_STAGE_SLA_DAYS,
  enrichDeal,
  ForecastCategorySchema,
  generateExecutiveForecastBrief,
  getCriteriaForMethodology,
  getPlanLimits,
  MethodologySchema,
  ScorecardEntrySchema,
  type DealRecord,
  type Methodology,
  type PlanTier,
  type RepQuota,
  type SnapshotDeal,
} from "@cadence/core";
import { runDealInspection } from "./ai.js";
import { fetchAttioDeals, verifyAttioWorkspaceToken } from "./attio-sync.js";
import type { Env, SessionPayload } from "./env.js";
import {
  encryptSecret,
  logStructured,
  securityHeadersMiddleware,
  sha256Hex,
  signSessionToken,
  timingSafeEqualStr,
  verifySessionToken,
  verifyStripeSignature,
} from "./security.js";
import {
  DEMO_ATTIO_WORKSPACE_ID,
  DEMO_BASELINE_SNAPSHOT_DEALS,
  DEMO_DEALS,
  DEMO_PERIOD,
  DEMO_QUOTAS,
  DEMO_WORKSPACE_ID,
} from "./seed.js";

type AppVariables = {
  requestId: string;
  session?: SessionPayload;
};

interface WorkspaceRow {
  id: string;
  attio_workspace_id: string;
  name: string;
  plan: PlanTier;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  subscription_status: string | null;
  methodology: Methodology;
  stage_probabilities_json: string;
  stage_sla_days_json: string;
  attio_access_token_enc: string | null;
}

interface DealRow {
  id: string;
  workspace_id: string;
  attio_deal_id: string;
  deal_name: string;
  company_name: string;
  owner_id: string;
  owner_name: string;
  stage: string;
  amount: number;
  currency: string;
  close_date: string;
  initial_close_date: string;
  slip_count: number;
  days_in_stage: number;
  contact_count: number;
  last_activity_at: string | null;
  next_step: string;
  next_step_due_at: string | null;
  forecast_category: DealRecord["forecastCategory"];
  manager_category: DealRecord["managerCategory"];
  scorecard_json: string;
  notes_excerpt: string;
  ai_brief_json: string | null;
}

function rowToDeal(row: DealRow): DealRecord {
  let scorecard = {};
  try {
    scorecard = JSON.parse(row.scorecard_json || "{}");
  } catch {
    scorecard = {};
  }
  return {
    id: row.id,
    attioDealId: row.attio_deal_id,
    dealName: row.deal_name,
    companyName: row.company_name,
    ownerId: row.owner_id,
    ownerName: row.owner_name,
    stage: row.stage,
    amount: Number(row.amount) || 0,
    currency: row.currency || "USD",
    closeDate: row.close_date,
    initialCloseDate: row.initial_close_date,
    slipCount: Number(row.slip_count) || 0,
    daysInStage: Number(row.days_in_stage) || 0,
    contactCount: Number(row.contact_count) || 1,
    lastActivityAt: row.last_activity_at,
    nextStep: row.next_step || "",
    nextStepDueAt: row.next_step_due_at,
    forecastCategory: row.forecast_category,
    managerCategory: row.manager_category,
    scorecard,
    notesExcerpt: row.notes_excerpt || "",
  };
}

function parseJsonRecord<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function ensureDemoWorkspace(db: D1Database): Promise<void> {
  const existing = await db
    .prepare("SELECT id FROM workspaces WHERE id = ?")
    .bind(DEMO_WORKSPACE_ID)
    .first();
  if (existing) return;

  const keyHash = await sha256Hex("demo-cadence-api-key");
  await db
    .prepare(
      `INSERT OR IGNORE INTO workspaces (id, attio_workspace_id, name, plan, methodology, api_key_hash)
       VALUES (?, ?, ?, 'growth', 'MEDDPICC', ?)`
    )
    .bind(DEMO_WORKSPACE_ID, DEMO_ATTIO_WORKSPACE_ID, "Northfield Demo Workspace", keyHash)
    .run();

  for (const q of DEMO_QUOTAS) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO quotas (id, workspace_id, rep_id, rep_name, rep_email, period, quota_amount, manager_override_amount)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        `quota_${q.repId}_${DEMO_PERIOD}`,
        DEMO_WORKSPACE_ID,
        q.repId,
        q.repName,
        q.repEmail,
        DEMO_PERIOD,
        q.quotaAmount,
        q.managerOverrideAmount
      )
      .run();
  }

  for (const d of DEMO_DEALS) {
    const risk = assessDealRisk(d, { methodology: "MEDDPICC" });
    await db
      .prepare(
        `INSERT OR IGNORE INTO deal_states (
          id, workspace_id, attio_deal_id, deal_name, company_name, owner_id, owner_name,
          stage, amount, currency, close_date, initial_close_date, slip_count, days_in_stage,
          contact_count, last_activity_at, next_step, next_step_due_at, forecast_category,
          manager_category, risk_score, meddpicc_score, scorecard_json, notes_excerpt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        d.id,
        DEMO_WORKSPACE_ID,
        d.attioDealId,
        d.dealName,
        d.companyName,
        d.ownerId,
        d.ownerName,
        d.stage,
        d.amount,
        d.currency,
        d.closeDate,
        d.initialCloseDate,
        d.slipCount,
        d.daysInStage,
        d.contactCount,
        d.lastActivityAt,
        d.nextStep,
        d.nextStepDueAt,
        d.forecastCategory,
        d.managerCategory,
        risk.riskScore,
        risk.meddpiccScore,
        JSON.stringify(d.scorecard),
        d.notesExcerpt
      )
      .run();
  }

  await db
    .prepare(
      `INSERT OR IGNORE INTO pipeline_snapshots (
        id, workspace_id, period, label, taken_at, total_pipeline, commit_total,
        best_case_total, weighted_total, ai_adjusted_total, closed_won_total, deals_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      "snap_demo_nov15",
      DEMO_WORKSPACE_ID,
      DEMO_PERIOD,
      "Nov 15 Monday Forecast Call",
      "2026-11-15T07:00:00Z",
      872000,
      405000,
      327000,
      490000,
      415000,
      325000,
      JSON.stringify(DEMO_BASELINE_SNAPSHOT_DEALS)
    )
    .run();
}

export function createApp() {
  const app = new Hono<{ Bindings: Env; Variables: AppVariables }>();

  app.use("*", securityHeadersMiddleware);
  app.use("/api/*", async (c, next) => {
    const start = Date.now();
    const requestId = crypto.randomUUID().slice(0, 12);
    c.set("requestId", requestId);
    c.header("X-Request-Id", requestId);
    await next();
    logStructured({
      requestId,
      workspaceId: c.get("session")?.workspaceId,
      action: `${c.req.method} ${c.req.path}`,
      status: c.res.status,
      durationMs: Date.now() - start,
    });
  });

  // Health & readiness probes (never rely externally on /healthz)
  app.get("/api/health", (c) =>
    c.json({
      ok: true,
      service: "cadence-attio",
      version: "1.0.0",
      timestamp: new Date().toISOString(),
    })
  );

  app.get("/api/ready", async (c) => {
    try {
      await c.env.DB.prepare("SELECT 1").first();
      return c.json({ ok: true, db: "connected" });
    } catch {
      return c.json(
        { error: { code: "DB_UNAVAILABLE", message: "Database readiness check failed", requestId: c.get("requestId") } },
        503
      );
    }
  });

  // Auth: Demo sandbox workspace (zero-friction evaluation for prospects & Attio reviewers)
  app.post("/api/auth/demo", async (c) => {
    await ensureDemoWorkspace(c.env.DB);
    const token = await signSessionToken(
      {
        workspaceId: DEMO_WORKSPACE_ID,
        attioWorkspaceId: DEMO_ATTIO_WORKSPACE_ID,
        role: "admin",
      },
      c.env,
      60 * 60 * 24 * 7,
      c.req.url
    );
    return c.json({
      token,
      workspaceId: DEMO_WORKSPACE_ID,
      workspaceName: "Northfield Demo Workspace",
      plan: "growth",
    });
  });

  // Auth: Connect real Attio workspace (from Attio App SDK Settings or Portal)
  const ConnectAttioSchema = z.object({
    attioWorkspaceId: z.string().min(2).max(120),
    workspaceName: z.string().min(1).max(120),
    attioAccessToken: z.string().min(10).max(500).optional(),
  });

  app.post("/api/auth/connect-attio", async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = ConnectAttioSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: { code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid payload", requestId: c.get("requestId") } },
        400
      );
    }

    const { attioWorkspaceId, workspaceName, attioAccessToken } = parsed.data;
    if (attioWorkspaceId === DEMO_ATTIO_WORKSPACE_ID) {
      return c.json(
        { error: { code: "DEMO_WORKSPACE_RESERVED", message: "Demo workspace ID is reserved.", requestId: c.get("requestId") } },
        403
      );
    }

    const existing = await c.env.DB.prepare(
      "SELECT id, plan, api_key_hash FROM workspaces WHERE attio_workspace_id = ?"
    )
      .bind(attioWorkspaceId)
      .first<{ id: string; plan: PlanTier; api_key_hash: string }>();

    let workspaceId = existing?.id;
    let plan: PlanTier = existing?.plan ?? "free";
    let issuedApiKey: string | undefined;

    if (existing) {
      // Prevent unauthenticated cross-tenant workspace takeover: require valid session/API-key or verified Attio token for this workspace
      const authHeader = c.req.header("authorization") || "";
      const apiKeyHeader = c.req.header("x-cadence-api-key") || "";
      let authorized = false;

      if (authHeader.startsWith("Bearer ")) {
        const session = await verifySessionToken(authHeader.slice(7).trim(), c.env, c.req.url);
        if (session && session.workspaceId === existing.id) {
          authorized = true;
        }
      }
      if (!authorized && apiKeyHeader) {
        const hashed = await sha256Hex(apiKeyHeader.trim());
        if (timingSafeEqualStr(hashed, existing.api_key_hash)) {
          authorized = true;
        }
      }
      if (!authorized && attioAccessToken) {
        const verified = await verifyAttioWorkspaceToken(attioAccessToken);
        if (verified && (verified.workspaceId === attioWorkspaceId || verified.workspaceSlug === attioWorkspaceId)) {
          authorized = true;
        }
      }

      if (!authorized) {
        return c.json(
          {
            error: {
              code: "WORKSPACE_ALREADY_CONNECTED",
              message: "This Attio workspace is already connected. Authenticate with your Workspace API Key or valid Attio token to reconnect.",
              requestId: c.get("requestId"),
            },
          },
          403
        );
      }
    }

    const encryptedToken = attioAccessToken
      ? await encryptSecret(attioAccessToken, c.env, c.req.url)
      : null;

    if (!workspaceId) {
      workspaceId = `ws_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
      issuedApiKey = `cad_${crypto.randomUUID().replace(/-/g, "")}`;
      const keyHash = await sha256Hex(issuedApiKey);
      await c.env.DB.prepare(
        `INSERT INTO workspaces (id, attio_workspace_id, name, plan, attio_access_token_enc, api_key_hash)
         VALUES (?, ?, ?, 'free', ?, ?)`
      )
        .bind(workspaceId, attioWorkspaceId, workspaceName, encryptedToken, keyHash)
        .run();
    } else if (encryptedToken) {
      await c.env.DB.prepare(
        "UPDATE workspaces SET name = ?, attio_access_token_enc = ?, updated_at = datetime('now') WHERE id = ?"
      )
        .bind(workspaceName, encryptedToken, workspaceId)
        .run();
    }

    let syncedDeals = 0;
    if (attioAccessToken) {
      try {
        const limits = getPlanLimits(plan);
        const deals = await fetchAttioDeals(attioAccessToken);
        for (const d of deals.slice(0, limits.maxActiveDeals)) {
          await upsertDealInDb(c.env.DB, workspaceId, d, "MEDDPICC");
          syncedDeals += 1;
        }
      } catch {
        // Connection still succeeds; user can retry sync from UI
      }
    }

    const token = await signSessionToken(
      { workspaceId, attioWorkspaceId, role: "admin" },
      c.env,
      60 * 60 * 24 * 7,
      c.req.url
    );

    return c.json({
      token,
      workspaceId,
      workspaceName,
      plan,
      syncedDeals,
      apiKey: issuedApiKey,
    });
  });

  // Stripe Webhook (verifies raw body HMAC-SHA256 + idempotent event deduplication)
  app.post("/api/webhooks/stripe", async (c) => {
    const rawBody = await c.req.text();
    const sigHeader = c.req.header("stripe-signature") ?? null;
    const webhookSecret = c.env.STRIPE_WEBHOOK_SECRET || "";

    const valid = await verifyStripeSignature(rawBody, sigHeader, webhookSecret);
    if (!valid) {
      return c.json(
        { error: { code: "INVALID_SIGNATURE", message: "Invalid Stripe webhook signature", requestId: c.get("requestId") } },
        401
      );
    }

    let event: { id?: string; type?: string; data?: { object?: Record<string, unknown> } };
    try {
      event = JSON.parse(rawBody);
    } catch {
      return c.json({ error: { code: "INVALID_JSON", message: "Malformed webhook JSON", requestId: c.get("requestId") } }, 400);
    }

    const eventId = event.id;
    const eventType = event.type || "unknown";
    if (!eventId) {
      return c.json({ error: { code: "MISSING_EVENT_ID", message: "Missing Stripe event id", requestId: c.get("requestId") } }, 400);
    }

    const obj = event.data?.object ?? {};
    const metadata = (obj.metadata as Record<string, string> | undefined) ?? {};
    const customerId = typeof obj.customer === "string" ? obj.customer : null;
    const subId =
      typeof obj.subscription === "string"
        ? obj.subscription
        : eventType.startsWith("customer.subscription.") && typeof obj.id === "string"
          ? obj.id
          : null;

    let workspaceId: string | undefined = metadata.workspaceId;
    if (!workspaceId && (subId || customerId)) {
      const matched = await c.env.DB.prepare(
        "SELECT id FROM workspaces WHERE stripe_subscription_id = ? OR stripe_customer_id = ? LIMIT 1"
      )
        .bind(subId ?? "", customerId ?? "")
        .first<{ id: string }>();
      workspaceId = matched?.id;
    }

    // Idempotent deduplication via UNIQUE(event_id)
    const insertRes = await c.env.DB.prepare(
      "INSERT OR IGNORE INTO webhook_events (id, provider, event_id, event_type, workspace_id) VALUES (?, 'stripe', ?, ?, ?)"
    )
      .bind(crypto.randomUUID(), eventId, eventType, workspaceId ?? null)
      .run();

    if ((insertRes.meta?.changes ?? 0) === 0) {
      return c.json({ received: true, duplicate: true });
    }

    if (workspaceId && eventType === "checkout.session.completed") {
      const requestedPlan = (metadata.plan === "scale" ? "scale" : "growth") as PlanTier;
      await c.env.DB.prepare(
        `UPDATE workspaces
         SET plan = ?, stripe_customer_id = COALESCE(?, stripe_customer_id),
             stripe_subscription_id = COALESCE(?, stripe_subscription_id),
             subscription_status = 'active', updated_at = datetime('now')
         WHERE id = ?`
      )
        .bind(requestedPlan, customerId, subId, workspaceId)
        .run();
    } else if (workspaceId && eventType === "customer.subscription.updated") {
      const subStatus = typeof obj.status === "string" ? obj.status : "active";
      if (subStatus === "active" || subStatus === "trialing") {
        const metaPlan = metadata.plan === "scale" ? "scale" : metadata.plan === "growth" ? "growth" : null;
        if (metaPlan) {
          await c.env.DB.prepare(
            `UPDATE workspaces
             SET plan = ?, stripe_customer_id = COALESCE(?, stripe_customer_id),
                 stripe_subscription_id = COALESCE(?, stripe_subscription_id),
                 subscription_status = ?, updated_at = datetime('now')
             WHERE id = ?`
          )
            .bind(metaPlan, customerId, subId, subStatus, workspaceId)
            .run();
        } else {
          await c.env.DB.prepare(
            `UPDATE workspaces
             SET stripe_customer_id = COALESCE(?, stripe_customer_id),
                 stripe_subscription_id = COALESCE(?, stripe_subscription_id),
                 subscription_status = ?, updated_at = datetime('now')
             WHERE id = ?`
          )
            .bind(customerId, subId, subStatus, workspaceId)
            .run();
        }
      } else if (subStatus === "canceled" || subStatus === "unpaid" || subStatus === "incomplete_expired") {
        await c.env.DB.prepare(
          `UPDATE workspaces SET plan = 'free', subscription_status = ?, updated_at = datetime('now') WHERE id = ?`
        )
          .bind(subStatus, workspaceId)
          .run();
      } else {
        await c.env.DB.prepare(
          `UPDATE workspaces SET subscription_status = ?, updated_at = datetime('now') WHERE id = ?`
        )
          .bind(subStatus, workspaceId)
          .run();
      }
    } else if (workspaceId && eventType === "customer.subscription.deleted") {
      await c.env.DB.prepare(
        `UPDATE workspaces SET plan = 'free', subscription_status = 'canceled', updated_at = datetime('now') WHERE id = ?`
      )
        .bind(workspaceId)
        .run();
    }

    return c.json({ received: true, duplicate: false });
  });

  // Protected API middleware: requires valid Bearer session token OR valid workspace API key
  app.use("/api/*", async (c, next) => {
    const publicPaths = new Set([
      "/api/health",
      "/api/ready",
      "/api/auth/demo",
      "/api/auth/connect-attio",
      "/api/webhooks/stripe",
    ]);
    if (publicPaths.has(c.req.path)) {
      return next();
    }

    const authHeader = c.req.header("authorization") || "";
    const apiKeyHeader = c.req.header("x-cadence-api-key") || "";

    if (authHeader.startsWith("Bearer ")) {
      const session = await verifySessionToken(authHeader.slice(7).trim(), c.env, c.req.url);
      if (session) {
        c.set("session", session);
        return next();
      }
    }

    if (apiKeyHeader) {
      const hashed = await sha256Hex(apiKeyHeader.trim());
      const ws = await c.env.DB.prepare(
        "SELECT id, attio_workspace_id FROM workspaces WHERE api_key_hash = ?"
      )
        .bind(hashed)
        .first<{ id: string; attio_workspace_id: string }>();
      if (ws) {
        c.set("session", {
          workspaceId: ws.id,
          attioWorkspaceId: ws.attio_workspace_id,
          role: "admin",
          exp: Math.floor(Date.now() / 1000) + 3600,
        });
        return next();
      }
    }

    return c.json(
      { error: { code: "UNAUTHORIZED", message: "Valid authentication token required", requestId: c.get("requestId") } },
      401
    );
  });

  // Workspace info & settings
  app.get("/api/workspace", async (c) => {
    const session = c.get("session")!;
    const ws = await loadWorkspace(c.env.DB, session.workspaceId);
    if (!ws) return c.json({ error: { code: "NOT_FOUND", message: "Workspace not found" } }, 404);
    return c.json({
      id: ws.id,
      attioWorkspaceId: ws.attio_workspace_id,
      name: ws.name,
      plan: ws.plan,
      planLimits: getPlanLimits(ws.plan),
      methodology: ws.methodology,
      criteria: getCriteriaForMethodology(ws.methodology),
      stageProbabilities: parseJsonRecord(ws.stage_probabilities_json, DEFAULT_STAGE_PROBABILITIES),
      stageSlaDays: parseJsonRecord(ws.stage_sla_days_json, DEFAULT_STAGE_SLA_DAYS),
      hasAttioConnection: Boolean(ws.attio_access_token_enc),
    });
  });

  const UpdateSettingsSchema = z.object({
    name: z.string().min(1).max(120).optional(),
    methodology: MethodologySchema.optional(),
    stageProbabilities: z.record(z.string(), z.number().min(0).max(100)).optional(),
    stageSlaDays: z.record(z.string(), z.number().int().min(1).max(365)).optional(),
  });

  app.patch("/api/workspace/settings", async (c) => {
    const session = c.get("session")!;
    const parsed = UpdateSettingsSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: { code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid settings" } }, 400);
    }
    const ws = await loadWorkspace(c.env.DB, session.workspaceId);
    if (!ws) return c.json({ error: { code: "NOT_FOUND", message: "Workspace not found" } }, 404);

    const nextName = parsed.data.name ?? ws.name;
    const nextMethodology = parsed.data.methodology ?? ws.methodology;
    const nextProbs = parsed.data.stageProbabilities
      ? JSON.stringify(parsed.data.stageProbabilities)
      : ws.stage_probabilities_json;
    const nextSlas = parsed.data.stageSlaDays
      ? JSON.stringify(parsed.data.stageSlaDays)
      : ws.stage_sla_days_json;

    await c.env.DB.prepare(
      `UPDATE workspaces
       SET name = ?, methodology = ?, stage_probabilities_json = ?, stage_sla_days_json = ?, updated_at = datetime('now')
       WHERE id = ?`
    )
      .bind(nextName, nextMethodology, nextProbs, nextSlas, ws.id)
      .run();

    return c.json({ ok: true, methodology: nextMethodology, name: nextName });
  });

  // Main Forecast Command endpoint (Rollup + Waterfall + Enriched Deals + Snapshots + Executive Brief)
  app.get("/api/forecast", async (c) => {
    const session = c.get("session")!;
    const period = c.req.query("period") || DEMO_PERIOD;
    const baselineSnapshotId = c.req.query("snapshotId");

    const ws = await loadWorkspace(c.env.DB, session.workspaceId);
    if (!ws) return c.json({ error: { code: "NOT_FOUND", message: "Workspace not found" } }, 404);

    const stageProbabilities = parseJsonRecord(ws.stage_probabilities_json, DEFAULT_STAGE_PROBABILITIES);
    const stageSlaDays = parseJsonRecord(ws.stage_sla_days_json, DEFAULT_STAGE_SLA_DAYS);

    const dealRows = await c.env.DB.prepare(
      "SELECT * FROM deal_states WHERE workspace_id = ? ORDER BY amount DESC"
    )
      .bind(ws.id)
      .all<DealRow>();
    const deals = (dealRows.results ?? []).map(rowToDeal);

    const quotaRows = await c.env.DB.prepare(
      "SELECT rep_id, rep_name, rep_email, period, quota_amount, manager_override_amount, commit_locked_at FROM quotas WHERE workspace_id = ? AND period = ?"
    )
      .bind(ws.id, period)
      .all<{
        rep_id: string;
        rep_name: string;
        rep_email: string;
        period: string;
        quota_amount: number;
        manager_override_amount: number | null;
        commit_locked_at: string | null;
      }>();

    const quotas: RepQuota[] = (quotaRows.results ?? []).map((q) => ({
      repId: q.rep_id,
      repName: q.rep_name,
      repEmail: q.rep_email,
      period: q.period,
      quotaAmount: Number(q.quota_amount) || 0,
      managerOverrideAmount: q.manager_override_amount != null ? Number(q.manager_override_amount) : null,
      commitLockedAt: q.commit_locked_at,
    }));

    const { rollup, enrichedDeals } = computeForecastRollup(deals, quotas, {
      period,
      methodology: ws.methodology,
      stageProbabilities,
      stageSlaDays,
    });

    const snapRows = await c.env.DB.prepare(
      `SELECT id, period, label, taken_at, total_pipeline, commit_total, best_case_total, weighted_total, ai_adjusted_total, closed_won_total, deals_json
       FROM pipeline_snapshots WHERE workspace_id = ? AND period = ? ORDER BY taken_at DESC LIMIT 24`
    )
      .bind(ws.id, period)
      .all<{
        id: string;
        period: string;
        label: string;
        taken_at: string;
        total_pipeline: number;
        commit_total: number;
        best_case_total: number;
        weighted_total: number;
        ai_adjusted_total: number;
        closed_won_total: number;
        deals_json: string;
      }>();

    const snapshots = snapRows.results ?? [];
    const baseline =
      (baselineSnapshotId ? snapshots.find((s) => s.id === baselineSnapshotId) : snapshots[snapshots.length - 1]) ??
      null;

    const waterfall = baseline
      ? computePipelineWaterfall({
          period,
          baselineLabel: baseline.label,
          baselineTakenAt: baseline.taken_at,
          baselineDeals: parseJsonRecord<SnapshotDeal[]>(baseline.deals_json, []),
          currentDeals: deals,
        })
      : null;

    const executiveBrief = generateExecutiveForecastBrief({
      rollup,
      waterfall,
      deals: enrichedDeals,
    });

    return c.json({
      workspace: {
        id: ws.id,
        name: ws.name,
        plan: ws.plan,
        planLimits: getPlanLimits(ws.plan),
        methodology: ws.methodology,
        criteria: getCriteriaForMethodology(ws.methodology),
      },
      rollup,
      waterfall,
      deals: enrichedDeals,
      snapshots: snapshots.map(({ deals_json: _ignored, ...meta }) => meta),
      executiveBrief,
    });
  });

  // Single Deal lookup (used by Attio Deal Record Widget & Record Tab)
  app.get("/api/deals/:attioDealId", async (c) => {
    const session = c.get("session")!;
    const attioDealId = c.req.param("attioDealId");
    const ws = await loadWorkspace(c.env.DB, session.workspaceId);
    if (!ws) return c.json({ error: { code: "NOT_FOUND", message: "Workspace not found" } }, 404);

    const row = await c.env.DB.prepare(
      "SELECT * FROM deal_states WHERE workspace_id = ? AND attio_deal_id = ?"
    )
      .bind(ws.id, attioDealId)
      .first<DealRow>();

    if (!row) {
      return c.json({ error: { code: "NOT_FOUND", message: "Deal not found in workspace" } }, 404);
    }

    const deal = rowToDeal(row);
    const enriched = enrichDeal(deal, {
      period: DEMO_PERIOD,
      methodology: ws.methodology,
      stageProbabilities: parseJsonRecord(ws.stage_probabilities_json, DEFAULT_STAGE_PROBABILITIES),
      stageSlaDays: parseJsonRecord(ws.stage_sla_days_json, DEFAULT_STAGE_SLA_DAYS),
    });

    return c.json({
      deal: enriched,
      methodology: ws.methodology,
      criteria: getCriteriaForMethodology(ws.methodology),
      aiBrief: row.ai_brief_json ? parseJsonRecord(row.ai_brief_json, null) : null,
    });
  });

  // Upsert / Create Deal (for Attio Server Function sync or direct creation)
  app.post("/api/deals", async (c) => {
    const session = c.get("session")!;
    const ws = await loadWorkspace(c.env.DB, session.workspaceId);
    if (!ws) return c.json({ error: { code: "NOT_FOUND", message: "Workspace not found" } }, 404);

    const parsed = DealRecordSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: { code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid deal" } }, 400);
    }

    const countRow = await c.env.DB.prepare("SELECT COUNT(*) as cnt FROM deal_states WHERE workspace_id = ?")
      .bind(ws.id)
      .first<{ cnt: number }>();
    const limits = getPlanLimits(ws.plan);
    if ((countRow?.cnt ?? 0) >= limits.maxActiveDeals) {
      return c.json(
        { error: { code: "PLAN_LIMIT_EXCEEDED", message: `Plan limit of ${limits.maxActiveDeals} active deals reached. Upgrade to add more.` } },
        403
      );
    }

    await upsertDealInDb(c.env.DB, ws.id, parsed.data, ws.methodology);
    return c.json({ ok: true, attioDealId: parsed.data.attioDealId }, 201);
  });

  // Update Deal forecast category, manager override, next step, close date, or scorecard
  const PatchDealSchema = z.object({
    forecastCategory: ForecastCategorySchema.optional(),
    managerCategory: ForecastCategorySchema.nullable().optional(),
    stage: z.string().min(1).max(80).optional(),
    amount: z.number().min(0).optional(),
    closeDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    nextStep: z.string().max(500).optional(),
    nextStepDueAt: z.string().max(40).nullable().optional(),
    scorecard: z.record(z.string(), ScorecardEntrySchema).optional(),
    notesExcerpt: z.string().max(4000).optional(),
  });

  app.patch("/api/deals/:attioDealId", async (c) => {
    const session = c.get("session")!;
    const attioDealId = c.req.param("attioDealId");
    const ws = await loadWorkspace(c.env.DB, session.workspaceId);
    if (!ws) return c.json({ error: { code: "NOT_FOUND", message: "Workspace not found" } }, 404);

    const parsed = PatchDealSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: { code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid update" } }, 400);
    }

    if (parsed.data.managerCategory !== undefined) {
      const ent = checkFeatureEntitlement(ws.plan, "managerOverrides");
      if (!ent.allowed) {
        return c.json({ error: { code: "PLAN_REQUIRED", message: ent.reason } }, 403);
      }
    }

    const row = await c.env.DB.prepare(
      "SELECT * FROM deal_states WHERE workspace_id = ? AND attio_deal_id = ?"
    )
      .bind(ws.id, attioDealId)
      .first<DealRow>();
    if (!row) return c.json({ error: { code: "NOT_FOUND", message: "Deal not found" } }, 404);

    const current = rowToDeal(row);
    const nextCloseDate = parsed.data.closeDate ?? current.closeDate;
    const slipped = nextCloseDate > current.closeDate ? 1 : 0;

    const updated: DealRecord = {
      ...current,
      forecastCategory: parsed.data.forecastCategory ?? current.forecastCategory,
      managerCategory:
        parsed.data.managerCategory !== undefined ? parsed.data.managerCategory : current.managerCategory,
      stage: parsed.data.stage ?? current.stage,
      amount: parsed.data.amount ?? current.amount,
      closeDate: nextCloseDate,
      slipCount: current.slipCount + slipped,
      nextStep: parsed.data.nextStep ?? current.nextStep,
      nextStepDueAt:
        parsed.data.nextStepDueAt !== undefined ? parsed.data.nextStepDueAt : current.nextStepDueAt,
      scorecard: parsed.data.scorecard
        ? { ...current.scorecard, ...parsed.data.scorecard }
        : current.scorecard,
      notesExcerpt: parsed.data.notesExcerpt ?? current.notesExcerpt,
    };

    const risk = assessDealRisk(updated, {
      methodology: ws.methodology,
      stageSlaDays: parseJsonRecord(ws.stage_sla_days_json, DEFAULT_STAGE_SLA_DAYS),
    });

    await c.env.DB.prepare(
      `UPDATE deal_states
       SET forecast_category = ?, manager_category = ?, stage = ?, amount = ?, close_date = ?,
           slip_count = ?, next_step = ?, next_step_due_at = ?, scorecard_json = ?, notes_excerpt = ?,
           risk_score = ?, meddpicc_score = ?, updated_at = datetime('now')
       WHERE workspace_id = ? AND attio_deal_id = ?`
    )
      .bind(
        updated.forecastCategory,
        updated.managerCategory,
        updated.stage,
        updated.amount,
        updated.closeDate,
        updated.slipCount,
        updated.nextStep,
        updated.nextStepDueAt,
        JSON.stringify(updated.scorecard),
        updated.notesExcerpt,
        risk.riskScore,
        risk.meddpiccScore,
        ws.id,
        attioDealId
      )
      .run();

    const enriched = enrichDeal(updated, {
      period: DEMO_PERIOD,
      methodology: ws.methodology,
      stageProbabilities: parseJsonRecord(ws.stage_probabilities_json, DEFAULT_STAGE_PROBABILITIES),
      stageSlaDays: parseJsonRecord(ws.stage_sla_days_json, DEFAULT_STAGE_SLA_DAYS),
    });

    return c.json({ ok: true, deal: enriched });
  });

  // Grounded AI + Deterministic Deal Inspection
  app.post("/api/deals/:attioDealId/inspect", async (c) => {
    const session = c.get("session")!;
    const attioDealId = c.req.param("attioDealId");
    const ws = await loadWorkspace(c.env.DB, session.workspaceId);
    if (!ws) return c.json({ error: { code: "NOT_FOUND", message: "Workspace not found" } }, 404);

    const row = await c.env.DB.prepare(
      "SELECT * FROM deal_states WHERE workspace_id = ? AND attio_deal_id = ?"
    )
      .bind(ws.id, attioDealId)
      .first<DealRow>();
    if (!row) return c.json({ error: { code: "NOT_FOUND", message: "Deal not found" } }, 404);

    const enriched = enrichDeal(rowToDeal(row), {
      period: DEMO_PERIOD,
      methodology: ws.methodology,
      stageProbabilities: parseJsonRecord(ws.stage_probabilities_json, DEFAULT_STAGE_PROBABILITIES),
      stageSlaDays: parseJsonRecord(ws.stage_sla_days_json, DEFAULT_STAGE_SLA_DAYS),
    });

    const brief = await runDealInspection(enriched, ws.methodology, c.env);

    await c.env.DB.prepare(
      "UPDATE deal_states SET ai_brief_json = ?, updated_at = datetime('now') WHERE workspace_id = ? AND attio_deal_id = ?"
    )
      .bind(JSON.stringify(brief), ws.id, attioDealId)
      .run();

    return c.json({ ok: true, brief, deal: enriched });
  });

  // Take immutable pipeline snapshot
  const CreateSnapshotSchema = z.object({
    period: z.string().min(4).max(16).default(DEMO_PERIOD),
    label: z.string().min(2).max(100),
  });

  app.post("/api/snapshots", async (c) => {
    const session = c.get("session")!;
    const ws = await loadWorkspace(c.env.DB, session.workspaceId);
    if (!ws) return c.json({ error: { code: "NOT_FOUND", message: "Workspace not found" } }, 404);

    const parsed = CreateSnapshotSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: { code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid snapshot" } }, 400);
    }

    const snapCount = await c.env.DB.prepare(
      "SELECT COUNT(*) as cnt FROM pipeline_snapshots WHERE workspace_id = ?"
    )
      .bind(ws.id)
      .first<{ cnt: number }>();
    const limits = getPlanLimits(ws.plan);
    if ((snapCount?.cnt ?? 0) >= limits.maxSnapshots) {
      return c.json(
        { error: { code: "PLAN_LIMIT_EXCEEDED", message: `Snapshot limit (${limits.maxSnapshots}) reached on ${limits.label}.` } },
        403
      );
    }

    const snapshot = await captureWorkspaceSnapshot(c.env.DB, ws, parsed.data.period, parsed.data.label);
    return c.json({ ok: true, snapshot }, 201);
  });

  // Upsert Rep Quota / Manager Override / Lock Commit
  const UpsertQuotaSchema = z.object({
    repId: z.string().min(1).max(80),
    repName: z.string().min(1).max(120),
    repEmail: z.string().max(160).default(""),
    period: z.string().min(4).max(16).default(DEMO_PERIOD),
    quotaAmount: z.number().min(0),
    managerOverrideAmount: z.number().min(0).nullable().optional(),
    lockCommit: z.boolean().optional(),
  });

  app.put("/api/quotas", async (c) => {
    const session = c.get("session")!;
    const ws = await loadWorkspace(c.env.DB, session.workspaceId);
    if (!ws) return c.json({ error: { code: "NOT_FOUND", message: "Workspace not found" } }, 404);

    const parsed = UpsertQuotaSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: { code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid quota" } }, 400);
    }

    if (parsed.data.managerOverrideAmount !== undefined && parsed.data.managerOverrideAmount !== null) {
      const ent = checkFeatureEntitlement(ws.plan, "managerOverrides");
      if (!ent.allowed) {
        return c.json({ error: { code: "PLAN_REQUIRED", message: ent.reason } }, 403);
      }
    }

    const commitLockedAt = parsed.data.lockCommit ? new Date().toISOString() : null;
    await c.env.DB.prepare(
      `INSERT INTO quotas (id, workspace_id, rep_id, rep_name, rep_email, period, quota_amount, manager_override_amount, commit_locked_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(workspace_id, rep_id, period) DO UPDATE SET
         rep_name = excluded.rep_name,
         rep_email = excluded.rep_email,
         quota_amount = excluded.quota_amount,
         manager_override_amount = excluded.manager_override_amount,
         commit_locked_at = COALESCE(excluded.commit_locked_at, quotas.commit_locked_at),
         updated_at = datetime('now')`
    )
      .bind(
        `quota_${ws.id}_${parsed.data.repId}_${parsed.data.period}`,
        ws.id,
        parsed.data.repId,
        parsed.data.repName,
        parsed.data.repEmail,
        parsed.data.period,
        parsed.data.quotaAmount,
        parsed.data.managerOverrideAmount ?? null,
        commitLockedAt
      )
      .run();

    return c.json({ ok: true });
  });

  // Attio Workflow Block evaluation endpoint
  app.post("/api/workflows/evaluate-deal", async (c) => {
    const session = c.get("session")!;
    const ws = await loadWorkspace(c.env.DB, session.workspaceId);
    if (!ws) return c.json({ error: { code: "NOT_FOUND", message: "Workspace not found" } }, 404);

    const ent = checkFeatureEntitlement(ws.plan, "workflowBlocks");
    if (!ent.allowed) {
      return c.json({ error: { code: "PLAN_REQUIRED", message: ent.reason } }, 403);
    }

    const body = (await c.req.json().catch(() => null)) as { attioDealId?: string } | null;
    if (!body?.attioDealId) {
      return c.json({ error: { code: "VALIDATION_ERROR", message: "attioDealId is required" } }, 400);
    }

    const row = await c.env.DB.prepare(
      "SELECT * FROM deal_states WHERE workspace_id = ? AND attio_deal_id = ?"
    )
      .bind(ws.id, body.attioDealId)
      .first<DealRow>();
    if (!row) return c.json({ error: { code: "NOT_FOUND", message: "Deal not found" } }, 404);

    const deal = rowToDeal(row);
    const assessment = assessDealRisk(deal, {
      methodology: ws.methodology,
      stageSlaDays: parseJsonRecord(ws.stage_sla_days_json, DEFAULT_STAGE_SLA_DAYS),
    });

    return c.json({
      attioDealId: deal.attioDealId,
      dealName: deal.dealName,
      riskScore: assessment.riskScore,
      healthScore: assessment.healthScore,
      riskLevel: assessment.riskLevel,
      meddpiccScore: assessment.meddpiccScore,
      slipCount: deal.slipCount,
      shouldEscalate: assessment.riskScore >= 40 || deal.slipCount >= 2,
      topRiskReason: assessment.signals[0]?.title ?? "Healthy",
      recommendedAction: assessment.signals[0]?.recommendedAction ?? "Proceed on plan",
    });
  });

  // Board-ready CSV export
  app.get("/api/export/csv", async (c) => {
    const session = c.get("session")!;
    const period = c.req.query("period") || DEMO_PERIOD;
    const ws = await loadWorkspace(c.env.DB, session.workspaceId);
    if (!ws) return c.json({ error: { code: "NOT_FOUND", message: "Workspace not found" } }, 404);

    const ent = checkFeatureEntitlement(ws.plan, "boardExport");
    if (!ent.allowed) {
      return c.json({ error: { code: "PLAN_REQUIRED", message: ent.reason } }, 403);
    }

    const dealRows = await c.env.DB.prepare(
      "SELECT * FROM deal_states WHERE workspace_id = ? ORDER BY amount DESC"
    )
      .bind(ws.id)
      .all<DealRow>();
    const deals = (dealRows.results ?? []).map((r) =>
      enrichDeal(rowToDeal(r), { period, methodology: ws.methodology })
    );

    const header = [
      "Deal Name",
      "Company",
      "Owner",
      "Stage",
      "Amount",
      "Currency",
      "Close Date",
      "Forecast Category",
      "Slip Count",
      "Health Score",
      "Risk Score",
      `${ws.methodology} %`,
      "Weighted Amount",
      "AI-Adjusted Amount",
      "Next Step",
    ];
    const escapeCsv = (val: unknown) => `"${String(val ?? "").replace(/"/g, '""')}"`;
    const lines = [
      header.map(escapeCsv).join(","),
      ...deals.map((d) =>
        [
          d.dealName,
          d.companyName,
          d.ownerName,
          d.stage,
          d.amount,
          d.currency,
          d.closeDate,
          d.managerCategory ?? d.forecastCategory,
          d.slipCount,
          d.healthScore,
          d.riskScore,
          d.meddpiccScore,
          d.weightedAmount,
          d.aiAdjustedAmount,
          d.nextStep,
        ]
          .map(escapeCsv)
          .join(",")
      ),
    ];

    return new Response(lines.join("\n"), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="cadence-forecast-${period}.csv"`,
      },
    });
  });

  // Stripe Checkout session creation
  app.post("/api/billing/checkout", async (c) => {
    const session = c.get("session")!;
    const body = (await c.req.json().catch(() => ({}))) as { plan?: string };
    const plan = body.plan === "scale" ? "scale" : "growth";

    if (!c.env.STRIPE_SECRET_KEY) {
      return c.json(
        {
          error: {
            code: "BILLING_NOT_CONFIGURED",
            message: "Stripe Checkout keys are not configured in this environment yet.",
          },
        },
        503
      );
    }

    const priceId = plan === "scale" ? c.env.STRIPE_PRICE_SCALE : c.env.STRIPE_PRICE_GROWTH;
    if (!priceId) {
      return c.json(
        { error: { code: "PRICE_NOT_CONFIGURED", message: `Stripe price ID for ${plan} is not set.` } },
        503
      );
    }

    const params = new URLSearchParams({
      mode: "subscription",
      "line_items[0][price]": priceId,
      "line_items[0][quantity]": "1",
      success_url: `${c.env.APP_URL}/?billing=success`,
      cancel_url: `${c.env.APP_URL}/?billing=canceled`,
      "metadata[workspaceId]": session.workspaceId,
      "metadata[plan]": plan,
      "subscription_data[metadata][workspaceId]": session.workspaceId,
      "subscription_data[metadata][plan]": plan,
    });

    const stripeRes = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      signal: AbortSignal.timeout(12000),
      headers: {
        Authorization: `Bearer ${c.env.STRIPE_SECRET_KEY}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: params.toString(),
    });

    if (!stripeRes.ok) {
      return c.json({ error: { code: "STRIPE_ERROR", message: "Failed to create Stripe checkout session" } }, 502);
    }
    const checkout = (await stripeRes.json()) as { url?: string };
    return c.json({ url: checkout.url });
  });

  // Attio App Store required legal, support & documentation pages
  const renderDocPage = (title: string, bodyHtml: string) =>
    new Response(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>${title} — Cadence</title><style>body{font-family:Inter,system-ui,sans-serif;max-width:740px;margin:48px auto;padding:0 24px;color:#0f172a;line-height:1.65}h1{font-size:28px;margin-bottom:8px}h2{font-size:18px;margin-top:28px}a{color:#2563eb}.meta{color:#475569;font-size:14px;margin-bottom:32px}</style></head><body><main><h1>${title}</h1><p class="meta">Cadence by Northfield Software LTD · 89 Queens Head Road, Birmingham, UK · Support: <a href="mailto:maanindersinghsidhu@gmail.com">maanindersinghsidhu@gmail.com</a></p>${bodyHtml}<p style="margin-top:40px"><a href="/">&larr; Back to Cadence Portal</a></p></main></body></html>`,
      { headers: { "Content-Type": "text/html; charset=utf-8" } }
    );

  app.get("/privacy", () =>
    renderDocPage(
      "Privacy Policy",
      `<h2>1. Data We Process</h2><p>Cadence processes Attio deal metadata (deal name, amount, stage, close date, owner, qualification scorecard, and user-approved notes excerpts) strictly to compute revenue forecasts, pipeline waterfall diffs, and deal risk signals for your workspace.</p>
      <h2>2. Multi-Tenant Isolation & Security</h2><p>All workspace records are strictly partitioned by workspace ID in encrypted Cloudflare D1 storage. API requests require signed HMAC-SHA256 tokens or workspace API keys. We never sell, share, or train foundation models on customer CRM data.</p>
      <h2>3. Retention & Deletion</h2><p>Workspace admins can request full data export or permanent deletion at any time by emailing <a href="mailto:maanindersinghsidhu@gmail.com">maanindersinghsidhu@gmail.com</a>. Data is purged within 72 hours.</p>`
    )
  );

  app.get("/terms", () =>
    renderDocPage(
      "Terms of Service",
      `<h2>1. Service</h2><p>Cadence is provided by Northfield Software LTD ("Company") as an extension for the Attio CRM platform and companion Executive Forecast Portal.</p>
      <h2>2. Subscriptions & Billing</h2><p>Starter tier is free for up to 3 reps and 25 active deals. Paid Growth ($79/mo) and Scale ($199/mo) subscriptions are billed monthly via Stripe and may be canceled at any time from your billing portal.</p>
      <h2>3. Liability & SLA</h2><p>The service is provided on an "as is" basis with commercially reasonable uptime targets. Contact <a href="mailto:maanindersinghsidhu@gmail.com">maanindersinghsidhu@gmail.com</a> for enterprise SLA inquiries.</p>`
    )
  );

  app.get("/docs", () =>
    renderDocPage(
      "Documentation & Setup Guide",
      `<h2>1. Install Cadence in Attio</h2><p>Install Cadence from the Attio App Store to add the <strong>Cadence Deal Health</strong> widget, <strong>Deal Inspection</strong> record tab, <strong>Update Cadence forecast</strong> action, and <strong>Forecast Command</strong> app page.</p>
      <h2>2. Connect Your Workspace</h2><p>Open the Cadence Portal &rarr; <strong>Settings & Billing</strong>, enter your Attio workspace slug and API token, and copy your generated Workspace API Key into Attio &rarr; Settings &rarr; Apps &rarr; Cadence.</p>
      <h2>3. Run Weekly Forecast Calls</h2><p>Use <strong>Forecast Command</strong> to review rep quotas and manager overrides, capture weekly immutable snapshots in <strong>Pipeline Waterfall</strong>, and inspect MEDDPICC/SPICED/BANT criteria directly on deal records.</p>`
    )
  );

  app.get("/support", () =>
    renderDocPage(
      "Support & Contact",
      `<h2>1. Technical Support</h2><p>Need help connecting your Attio workspace, configuring MEDDPICC/SPICED/BANT criteria, or auditing a pipeline waterfall? Email <a href="mailto:maanindersinghsidhu@gmail.com">maanindersinghsidhu@gmail.com</a> or call +44 7821 354276 (Mon–Fri, 09:00–18:00 UK).</p>
      <h2>2. Security & Compliance Inquiries</h2><p>To report a security issue or request workspace data export/deletion under GDPR, email <a href="mailto:maanindersinghsidhu@gmail.com">maanindersinghsidhu@gmail.com</a>. Requests are fulfilled within 72 hours.</p>
      <h2>3. Helpful Links</h2><p><a href="/docs">Documentation & Setup Guide</a> · <a href="/privacy">Privacy Policy</a> · <a href="/terms">Terms of Service</a></p>`
    )
  );

  // Compliance webhook endpoint (GDPR/data deletion & marketplace HMAC verification)
  app.post("/webhooks/compliance", async (c) => {
    const rawBody = await c.req.text();
    const sigHeader = c.req.header("stripe-signature") ?? c.req.header("x-webhook-signature") ?? null;
    const secret = c.env.STRIPE_WEBHOOK_SECRET || "";
    const valid = await verifyStripeSignature(rawBody, sigHeader, secret);
    if (!valid) {
      return c.json(
        { error: { code: "INVALID_SIGNATURE", message: "Invalid webhook HMAC signature" } },
        401
      );
    }
    return c.json({ received: true });
  });

  // Fallback to static SPA assets when running on Cloudflare Workers
  app.all("*", async (c) => {
    if (c.env.ASSETS) {
      return c.env.ASSETS.fetch(c.req.raw);
    }
    return c.text("Not Found", 404);
  });

  return app;
}

async function loadWorkspace(db: D1Database, workspaceId: string): Promise<WorkspaceRow | null> {
  return db.prepare("SELECT * FROM workspaces WHERE id = ?").bind(workspaceId).first<WorkspaceRow>();
}

async function upsertDealInDb(
  db: D1Database,
  workspaceId: string,
  deal: DealRecord,
  methodology: Methodology
): Promise<void> {
  const existing = await db
    .prepare(
      `SELECT close_date, initial_close_date, slip_count, forecast_category, manager_category,
              next_step, next_step_due_at, scorecard_json, notes_excerpt
       FROM deal_states WHERE workspace_id = ? AND attio_deal_id = ?`
    )
    .bind(workspaceId, deal.attioDealId)
    .first<{
      close_date: string;
      initial_close_date: string;
      slip_count: number;
      forecast_category: DealRecord["forecastCategory"];
      manager_category: DealRecord["managerCategory"];
      next_step: string;
      next_step_due_at: string | null;
      scorecard_json: string;
      notes_excerpt: string;
    }>();

  const initialCloseDate = existing?.initial_close_date ?? deal.initialCloseDate;
  const slipCount =
    (existing?.slip_count ?? deal.slipCount) +
    (existing && deal.closeDate > existing.close_date ? 1 : 0);

  const normalized: DealRecord = {
    ...deal,
    initialCloseDate,
    slipCount,
    forecastCategory: existing?.forecast_category ?? deal.forecastCategory,
    managerCategory: existing ? existing.manager_category : deal.managerCategory,
    nextStep: existing?.next_step || deal.nextStep,
    nextStepDueAt: existing?.next_step_due_at ?? deal.nextStepDueAt,
    scorecard: existing ? parseJsonRecord(existing.scorecard_json, deal.scorecard) : deal.scorecard,
    notesExcerpt: existing?.notes_excerpt || deal.notesExcerpt,
  };
  const risk = assessDealRisk(normalized, { methodology });
  const meddpiccScore = computeScorecardScore(normalized.scorecard, methodology);

  await db
    .prepare(
      `INSERT INTO deal_states (
        id, workspace_id, attio_deal_id, deal_name, company_name, owner_id, owner_name,
        stage, amount, currency, close_date, initial_close_date, slip_count, days_in_stage,
        contact_count, last_activity_at, next_step, next_step_due_at, forecast_category,
        manager_category, risk_score, meddpicc_score, scorecard_json, notes_excerpt, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(workspace_id, attio_deal_id) DO UPDATE SET
        deal_name = excluded.deal_name,
        company_name = excluded.company_name,
        owner_id = excluded.owner_id,
        owner_name = excluded.owner_name,
        stage = excluded.stage,
        amount = excluded.amount,
        currency = excluded.currency,
        close_date = excluded.close_date,
        slip_count = excluded.slip_count,
        days_in_stage = excluded.days_in_stage,
        contact_count = excluded.contact_count,
        last_activity_at = excluded.last_activity_at,
        risk_score = excluded.risk_score,
        meddpicc_score = excluded.meddpicc_score,
        updated_at = datetime('now')`
    )
    .bind(
      `dl_${workspaceId}_${deal.attioDealId}`,
      workspaceId,
      deal.attioDealId,
      deal.dealName,
      deal.companyName,
      deal.ownerId,
      deal.ownerName,
      deal.stage,
      deal.amount,
      deal.currency,
      deal.closeDate,
      initialCloseDate,
      slipCount,
      deal.daysInStage,
      deal.contactCount,
      deal.lastActivityAt,
      deal.nextStep,
      deal.nextStepDueAt,
      deal.forecastCategory,
      deal.managerCategory,
      risk.riskScore,
      meddpiccScore,
      JSON.stringify(deal.scorecard),
      deal.notesExcerpt
    )
    .run();
}

async function captureWorkspaceSnapshot(
  db: D1Database,
  ws: WorkspaceRow,
  period: string,
  label: string
) {
  const dealRows = await db
    .prepare("SELECT * FROM deal_states WHERE workspace_id = ?")
    .bind(ws.id)
    .all<DealRow>();
  const deals = (dealRows.results ?? []).map(rowToDeal);
  const { rollup } = computeForecastRollup(deals, [], {
    period,
    methodology: ws.methodology,
    stageProbabilities: parseJsonRecord(ws.stage_probabilities_json, DEFAULT_STAGE_PROBABILITIES),
    stageSlaDays: parseJsonRecord(ws.stage_sla_days_json, DEFAULT_STAGE_SLA_DAYS),
  });

  const snapshotDeals: SnapshotDeal[] = deals.map((d) => ({
    attioDealId: d.attioDealId,
    dealName: d.dealName,
    companyName: d.companyName,
    ownerId: d.ownerId,
    ownerName: d.ownerName,
    stage: d.stage,
    amount: d.amount,
    closeDate: d.closeDate,
    forecastCategory: d.managerCategory ?? d.forecastCategory,
  }));

  const id = `snap_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const takenAt = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO pipeline_snapshots (
        id, workspace_id, period, label, taken_at, total_pipeline, commit_total,
        best_case_total, weighted_total, ai_adjusted_total, closed_won_total, deals_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      id,
      ws.id,
      period,
      label,
      takenAt,
      rollup.openPipeline,
      rollup.commit,
      rollup.bestCase,
      rollup.weightedPipeline,
      rollup.aiAdjustedForecast,
      rollup.closedWon,
      JSON.stringify(snapshotDeals)
    )
    .run();

  return { id, period, label, takenAt, totalPipeline: rollup.openPipeline };
}

const app = createApp();

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledEvent, env: Env): Promise<void> {
    const workspaces = await env.DB.prepare("SELECT * FROM workspaces").all<WorkspaceRow>();
    const now = new Date();
    const q = Math.floor(now.getUTCMonth() / 3) + 1;
    const period = `${now.getUTCFullYear()}-Q${q}`;
    const label = `Auto Weekly Snapshot (${now.toISOString().slice(0, 10)})`;

    for (const ws of workspaces.results ?? []) {
      const start = Date.now();
      try {
        await captureWorkspaceSnapshot(env.DB, ws, period, label);
      } catch (err) {
        logStructured({
          requestId: "cron",
          workspaceId: ws.id,
          action: "CRON snapshot",
          status: 500,
          durationMs: Date.now() - start,
          errorCode: err instanceof Error ? err.message : "SNAPSHOT_ERROR",
        });
      }
    }
  },
};
