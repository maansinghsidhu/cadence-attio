# Project Map - attio

## Project purpose
Cadence (`cadence-forecast`) is a revenue forecasting, weekly pipeline waterfall accounting, rep quota rollup, and interactive MEDDPICC/SPICED/BANT deal inspection platform for Attio CRM, built with a shared TypeScript core engine, a Cloudflare Workers + D1 + Stripe backend & Executive Portal SPA, and a native Attio App SDK integration.

## Structure
- `packages/core/` — shared deterministic business logic (`@cadence/core`)
  - `packages/core/src/types.ts` — Zod schemas & domain TypeScript interfaces
  - `packages/core/src/forecast.ts` — deal enrichment, weighted/AI-adjusted forecasts, rep quota rollups
  - `packages/core/src/waterfall.ts` — reconciled pipeline waterfall accounting bridge
  - `packages/core/src/risk.ts` — deterministic deal risk scoring & signals
  - `packages/core/src/methodologies.ts` — MEDDPICC, SPICED, BANT criteria & scorecard math
  - `packages/core/src/inspector.ts` — grounded deal inspection & executive forecast brief generator
  - `packages/core/src/plans.ts` — Free / Growth / Scale plan limits & feature entitlements
  - `packages/core/src/core.test.ts` — Vitest unit tests for core engine
- `apps/backend/` — Cloudflare Worker + D1 + Stripe + React/Tailwind SPA (`@cadence/backend`)
  - `apps/backend/worker/index.ts` — Hono API routes, Stripe webhooks, legal/docs HTML, cron snapshots
  - `apps/backend/worker/security.ts` — HMAC-SHA256 session tokens, Stripe signature verifier, CSP & security headers
  - `apps/backend/worker/attio-sync.ts` — Attio REST v2 deals sync with timeout & 429/5xx retry
  - `apps/backend/worker/ai.ts` — Optional LLM deal inspection enhancement with deterministic fallback
  - `apps/backend/worker/seed.ts` — Northfield Demo Workspace seed data
  - `apps/backend/migrations/0001_init.sql` — D1 multi-tenant schema (`workspaces`, `quotas`, `deal_states`, `pipeline_snapshots`, `webhook_events`)
  - `apps/backend/src/App.tsx` — Executive Forecast Portal SPA (Forecast Command, Pipeline Waterfall, Deal Inspection, Settings & Billing)
  - `apps/backend/src/components/DealDrawer.tsx` — Slide-over deal inspection & scorecard drawer
  - `apps/backend/src/components/WaterfallChart.tsx` — Interactive waterfall bridge chart
  - `apps/backend/src/api.ts` — Browser API client with Bearer token auth
  - `apps/backend/tests/api.test.ts` — Vitest API, multi-tenant isolation, Stripe webhook & slip tests
- `apps/attio-app/` — Native Attio App SDK (`cadence-forecast`)
  - `apps/attio-app/src/app/pages/forecast-command/page.tsx` — Attio AppPage surface
  - `apps/attio-app/src/app/extensions/deal-health-widget/extension.tsx` — Attio Deal RecordWidget
  - `apps/attio-app/src/app/extensions/deal-inspection-tab/extension.tsx` — Attio Deal RecordTab
  - `apps/attio-app/src/app/extensions/inspect-deal-action/extension.tsx` — Attio Deal RecordAction
  - `apps/attio-app/src/components/update-forecast-dialog.tsx` — Native Attio dialog form
  - `apps/attio-app/src/utils/cadence-api.server.ts` — Server functions calling Cadence backend
  - `apps/attio-app/src/app/settings/schema.ts` — Attio workspace settings schema

## Relationships
- `apps/backend/worker/index.ts` imports `@cadence/core` and queries Cloudflare D1 (`DB`) + `apps/backend/worker/security.ts` + `apps/backend/worker/attio-sync.ts` + `apps/backend/worker/ai.ts`.
- `apps/backend/src/App.tsx` calls `apps/backend/src/api.ts` to talk to `apps/backend/worker/index.ts`.
- `apps/attio-app/src/app/**` calls server functions in `apps/attio-app/src/utils/*.server.ts`, which delegate to `apps/attio-app/src/utils/cadence-api.server.ts`.
