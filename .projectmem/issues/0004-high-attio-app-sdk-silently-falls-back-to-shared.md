# #0004 HIGH: Attio App SDK silently falls back to shared public demo workspace and substitutes unrelated deal on 404, risking cross-tenant data display/mutation

- 2026-12-11T11:42:18Z `issue`: HIGH: Attio App SDK silently falls back to shared public demo workspace and substitutes unrelated deal on 404, risking cross-tenant data display/mutation [apps/attio-app/src/utils/cadence-api.server.ts:135-221]
- 2026-12-11T11:47:10Z `fix`: Removed silent unrelated-deal fallback on 404 in Attio App SDK cadence-api.server.ts, added AbortSignal.timeout(10000) and Zod response schemas, removed raw console.error in update-forecast-dialog.tsx; attio build passed
