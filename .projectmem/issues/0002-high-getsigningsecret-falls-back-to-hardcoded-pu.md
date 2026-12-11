# #0002 HIGH: getSigningSecret falls back to hardcoded public dev secret even in production if SESSION_SECRET is unset

- 2026-12-11T11:42:18Z `issue`: HIGH: getSigningSecret falls back to hardcoded public dev secret even in production if SESSION_SECRET is unset [apps/backend/worker/security.ts:45-48]
- 2026-12-11T11:47:10Z `fix`: Failed closed in getSigningSecret when SESSION_SECRET is unset on non-local origins, removed unsafe-inline from script-src CSP, and removed SESSION_SECRET fallback from /webhooks/compliance
