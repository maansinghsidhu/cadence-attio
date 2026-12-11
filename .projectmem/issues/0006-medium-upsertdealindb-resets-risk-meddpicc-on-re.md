# #0006 MEDIUM: upsertDealInDb resets risk/MEDDPICC on resync; App.tsx silently falls back to demo session on any fetch error; cron loop lacks per-workspace isolation

- 2026-12-11T11:42:34Z `issue`: MEDIUM: upsertDealInDb resets risk/MEDDPICC on resync; App.tsx silently falls back to demo session on any fetch error; cron loop lacks per-workspace isolation [apps/backend/worker/index.ts:1168-1195, apps/backend/src/App.tsx:84-93]
- 2026-12-11T11:47:10Z `fix`: Preserved existing deal scorecard/category when recomputing risk in upsertDealInDb, isolated per-workspace errors in scheduled cron, and restricted App.tsx demo fallback to HTTP 401 only
