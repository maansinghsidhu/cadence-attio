# projectmem - attio

_Last updated: 2026-12-11_

## Project purpose
Cadence (`cadence-forecast`) is a revenue forecasting, weekly pipeline waterfall accounting, rep quota rollup, and interactive MEDDPICC/SPICED/BANT deal inspection platform for Attio CRM, built with a shared TypeScript core engine, a Cloudflare Workers + D1 + Stripe backend & Executive Portal SPA, and a native Attio App SDK integration.

## Recent issues
- [DONE] #0006 MEDIUM: upsertDealInDb resets risk/MEDDPICC on resync; App.tsx silently falls back to demo session on any fetch error; cron loop lacks per-workspace isolation [apps/backend/worker/index.ts:1168-1195, apps/backend/src/App.tsx:84-93] (fixed)
- [DONE] #0005 MEDIUM: DealDrawer doesn't close on Escape, lacks key reset & persisted aiBrief load, 16 orphaned form inputs, mobile 390px overflow/touch targets, /support missing [apps/backend/src/components/DealDrawer.tsx, apps/backend/src/App.tsx] (fixed)
- [DONE] #0004 HIGH: Attio App SDK silently falls back to shared public demo workspace and substitutes unrelated deal on 404, risking cross-tenant data display/mutation [apps/attio-app/src/utils/cadence-api.server.ts:135-221] (fixed)
- [DONE] #0003 HIGH: Stripe webhook grants active plan on non-active subscription.updated statuses and checkout omits subscription_data.metadata for cancellations [apps/backend/worker/index.ts:406-425,1061-1069] (fixed)
- [DONE] #0002 HIGH: getSigningSecret falls back to hardcoded public dev secret even in production if SESSION_SECRET is unset [apps/backend/worker/security.ts:45-48] (fixed)
- [DONE] #0001 CRITICAL: Unauthenticated POST /api/auth/connect-attio allows cross-tenant workspace takeover & Attio token overwrite by passing existing attioWorkspaceId [apps/backend/worker/index.ts:297-362] (fixed)

## Decisions
- Monorepo with @cadence/core (deterministic forecast/waterfall/MEDDPICC/risk engine), @cadence/backend (Hono Cloudflare Worker + D1 + Stripe + React/Tailwind SPA), and cadence-forecast (Attio App SDK v1.1.12).
- Multi-tenant isolation partitions all D1 tables (quotas, deal_states, pipeline_snapshots) by workspace_id with HMAC-SHA256 Bearer session tokens and SHA-256 workspace API keys.

## Notes
- Production Worker runs on cadence-attio.maanindersinghsidhu.workers.dev with D1 cadence-db, Stripe Checkout/Webhooks, and Attio App SDK surfaces. Live browser QA can run via Python playwright with channel='chrome'.

## Key files
- `App.tsx`
- `apps/backend/worker/index.ts:297-362`
- `apps/backend/worker/security.ts:45-48`
- `apps/backend/worker/index.ts:406-425,1061-1069`
- `apps/attio-app/src/utils/cadence-api.server.ts:135-221`
- `apps/backend/src/components/DealDrawer.tsx, apps/backend/src/App.tsx`
- `apps/backend/worker/index.ts:1168-1195, apps/backend/src/App.tsx:84-93`
- `update-forecast-dialog.tsx`
- `cadence-api.server.ts`

## Open questions
- None logged yet.
