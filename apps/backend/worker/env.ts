export interface Env {
  DB: D1Database;
  ASSETS?: Fetcher;
  APP_NAME: string;
  APP_URL: string;
  SUPPORT_EMAIL: string;
  SESSION_SECRET?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_PRICE_GROWTH?: string;
  STRIPE_PRICE_SCALE?: string;
  AI_API_KEY?: string;
  AI_BASE_URL?: string;
  AI_MODEL?: string;
}

export interface SessionPayload {
  workspaceId: string;
  attioWorkspaceId: string;
  role: "admin" | "member";
  exp: number;
}
