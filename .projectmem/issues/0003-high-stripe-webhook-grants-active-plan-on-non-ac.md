# #0003 HIGH: Stripe webhook grants active plan on non-active subscription.updated statuses and checkout omits subscription_data.metadata for cancellations

- 2026-12-11T11:42:18Z `issue`: HIGH: Stripe webhook grants active plan on non-active subscription.updated statuses and checkout omits subscription_data.metadata for cancellations [apps/backend/worker/index.ts:406-425,1061-1069]
- 2026-12-11T11:47:10Z `fix`: Added subscription_data.metadata to Stripe checkout, added subscription/customer ID fallback and status-aware downgrade handling on customer.subscription.updated/deleted, verified via Vitest
