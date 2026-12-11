# #0005 MEDIUM: DealDrawer doesn't close on Escape, lacks key reset & persisted aiBrief load, 16 orphaned form inputs, mobile 390px overflow/touch targets, /support missing

- 2026-12-11T11:42:34Z `issue`: MEDIUM: DealDrawer doesn't close on Escape, lacks key reset & persisted aiBrief load, 16 orphaned form inputs, mobile 390px overflow/touch targets, /support missing [apps/backend/src/components/DealDrawer.tsx, apps/backend/src/App.tsx]
- 2026-12-11T11:47:10Z `fix`: Added Escape/backdrop close + persisted aiBrief fetch + 390px grid fix in DealDrawer, fixed all 16 orphaned inputs, added /support route + <main> landmarks, fixed mobile >=44px touch targets; verified live in Playwright
