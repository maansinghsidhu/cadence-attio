# Cadence — Revenue Forecast, Pipeline Waterfall & Deal Inspection for Attio

**Date:** 2026-12-11
**Owner:** Northfield Software LTD
**Platform:** Attio App Marketplace (Native Attio App SDK + Cloudflare Workers / D1 / Stripe Companion Platform)
**Slug:** `cadence-forecast`

---

## 1. Intent & Why

Series A–C B2B teams on Attio consistently hit a RevOps ceiling when running weekly pipeline and forecast calls: Attio has no native commit/best-case forecast rollups with manager overrides, no immutable historical pipeline waterfall (tracking what slipped, pushed, expanded, or pulled in week-over-week), no rep quota attainment ledger, and no embedded MEDDPICC/SPICED/BANT deal inspection.

**Cadence** delivers Clari + Scratchpad rigor natively inside Attio, backed by a Cloudflare Workers + D1 time-series engine and Stripe monetization.

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **Native Attio Adoption:** Reps inspect deals, update forecast categories, and score MEDDPICC/SPICED directly on Attio Deal records (`RecordWidget`, `RecordTab`, `RecordAction`, `AppPage`, `Workflow` blocks).
- **Deterministic Financial Math:** Exact weekly pipeline waterfall accounting (`Starting + New + Expanded + PulledIn - PushedOut - Contracted - ClosedWon - ClosedLost = Ending`), quota attainment, coverage ratios, and manager overrides.
- **Deterministic + AI Deal Inspection:** Rule-based deal risk scoring (close-date slips, stage aging vs. cohort median, single-threading, stale activity, missing next steps) augmented by grounded AI evidence extraction from Attio notes/tasks and executive forecast briefs.
- **Real SaaS Monetization:** Freemium tier (up to 3 reps / 25 active deals) + Stripe Checkout & Customer Portal (`Growth $79/mo`, `Scale $199/mo`) enforced server-side.
- **World-Class UI/UX:** Native Attio components inside Attio; Linear/Attio-grade Executive Web Portal with 4-state coverage (loading, empty, error, populated), keyboard navigation, zero dead controls, and board-ready CSV/print exports.

### Non-Goals
- Replacing Attio's native email sync, call recorder, or enrichment.
- Building a quoting/CPQ or commission calculator (already served by DocuPotion/Hyperline/CompCode).

### Anti-Goals
- Shallow "AI wrapper" that only summarizes text without deterministic financial snapshots, waterfall accounting, or structured qualification workflows.
- Cross-tenant data leaks, client-trusted billing flags, or unverified webhook handlers.

## 3. Architecture

Monorepo in `d:\attio`:

```
d:\attio\
├── packages/core/          # Shared deterministic forecast, waterfall, MEDDPICC, risk & AI-synthesis engine (Vitest)
├── apps/backend/           # Cloudflare Worker (Hono) + D1 SQLite + Cron snapshots + Stripe billing + Static SPA Portal
├── apps/attio-app/         # Native Attio App SDK (@attio / attio@1.1.12) surfaces & server functions
└── docs/superpowers/specs/ # Design & implementation specs
```

### Multi-Tenant Security & Resilience
- Every D1 table includes indexed `workspace_id` (`tenant_id`) and composite indexes `(workspace_id, ...)`.
- API requests authenticate via signed HMAC-SHA256 workspace session tokens (`Authorization: Bearer <token>`) or Attio workspace secret exchange; every query scopes strictly by verified `workspace_id`.
- Stripe webhooks verify `Stripe-Signature` HMAC-SHA256 against the raw request body using constant-time comparison and deduplicate by `stripe_event_id` (unique DB constraint -> idempotent `200`).
- Health endpoints: `/api/health` (lightweight) and `/api/ready` (D1 connectivity check).
- Strict Zod validation on all API boundaries, parameterized D1 queries exclusively, security headers (`CSP`, `X-Content-Type-Options`, `Referrer-Policy`, `HSTS`).

### Core Data Model (Cloudflare D1)
- `workspaces`: `id`, `attio_workspace_id`, `name`, `plan` (`free|growth|scale`), `stripe_customer_id`, `stripe_subscription_id`, `methodology` (`MEDDPICC|SPICED|BANT`), `stage_probabilities_json`, `stage_sla_days_json`, `api_key_hash`, `created_at`, `updated_at`
- `quotas`: `id`, `workspace_id`, `rep_id`, `rep_name`, `rep_email`, `period` (`2026-Q4`), `quota_amount`, `manager_override_amount`, `commit_locked_at`
- `deal_states`: `id`, `workspace_id`, `attio_deal_id`, `deal_name`, `company_name`, `owner_id`, `owner_name`, `stage`, `amount`, `currency`, `close_date`, `initial_close_date`, `slip_count`, `days_in_stage`, `contact_count`, `last_activity_at`, `next_step`, `next_step_due_at`, `forecast_category` (`commit|most_likely|best_case|upside|omitted`), `manager_category`, `risk_score`, `meddpicc_score`, `scorecard_json`, `ai_brief_json`, `updated_at`
- `pipeline_snapshots`: `id`, `workspace_id`, `period`, `label`, `taken_at`, `total_pipeline`, `commit_total`, `best_case_total`, `weighted_total`, `ai_adjusted_total`, `closed_won_total`, `deals_json`
- `webhook_events`: `id`, `provider`, `event_id` (UNIQUE), `event_type`, `processed_at`

## 4. Verification & Release Criteria
1. Unit tests (`packages/core` + `apps/backend` Vitest): 100% pass on waterfall invariants, forecast rollups, quota attainment, MEDDPICC scoring, risk engine, tenant isolation, Stripe webhook HMAC & idempotency.
2. Live Playwright E2E + gstack-style visual/interaction verification on the Executive Web Portal (all routes, 4 states, 0 console errors, 0 HTTP >=400, desktop + mobile viewports).
3. Attio App SDK typecheck & build (`npm run build` in `apps/attio-app`).
4. `nf-gate full --dir d:\attio` passes with `PASS` verdict.
5. Cloudflare Worker + D1 deployed live + verified with `nf-gate probe --url <live-url>`.
6. Attio App registered and published via Attio Developer Console / CLI, then tested live.
