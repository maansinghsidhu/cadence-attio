# #0001 CRITICAL: Unauthenticated POST /api/auth/connect-attio allows cross-tenant workspace takeover & Attio token overwrite by passing existing attioWorkspaceId

- 2026-12-11T11:42:18Z `issue`: CRITICAL: Unauthenticated POST /api/auth/connect-attio allows cross-tenant workspace takeover & Attio token overwrite by passing existing attioWorkspaceId [apps/backend/worker/index.ts:297-362]
- 2026-12-11T11:47:10Z `fix`: Blocked unauthenticated takeover of existing workspaces and demo ID in POST /api/auth/connect-attio, encrypted attio_access_token_enc with AES-GCM, capped synced deals to plan limits; verified via Vitest and live 403 check
