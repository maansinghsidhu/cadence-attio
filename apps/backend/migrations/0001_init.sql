-- Cadence Revenue Forecast, Pipeline Waterfall & Deal Inspection Schema (Cloudflare D1 / SQLite)
-- All tenant-owned tables include indexed workspace_id for strict multi-tenant isolation.

CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  attio_workspace_id TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'growth', 'scale')),
  stripe_customer_id TEXT,
  stripe_subscription_id TEXT,
  subscription_status TEXT DEFAULT 'active',
  methodology TEXT NOT NULL DEFAULT 'MEDDPICC' CHECK (methodology IN ('MEDDPICC', 'SPICED', 'BANT')),
  stage_probabilities_json TEXT NOT NULL DEFAULT '{"Discovery":20,"Qualification":35,"Proposal":55,"Negotiation":80,"Closed Won":100,"Closed Lost":0}',
  stage_sla_days_json TEXT NOT NULL DEFAULT '{"Discovery":14,"Qualification":14,"Proposal":21,"Negotiation":14}',
  attio_access_token_enc TEXT,
  api_key_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS quotas (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  rep_id TEXT NOT NULL,
  rep_name TEXT NOT NULL,
  rep_email TEXT NOT NULL DEFAULT '',
  period TEXT NOT NULL,
  quota_amount REAL NOT NULL DEFAULT 0,
  manager_override_amount REAL,
  commit_locked_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
  UNIQUE (workspace_id, rep_id, period)
);
CREATE INDEX IF NOT EXISTS idx_quotas_workspace_period ON quotas(workspace_id, period);

CREATE TABLE IF NOT EXISTS deal_states (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  attio_deal_id TEXT NOT NULL,
  deal_name TEXT NOT NULL,
  company_name TEXT NOT NULL DEFAULT '',
  owner_id TEXT NOT NULL DEFAULT 'unassigned',
  owner_name TEXT NOT NULL DEFAULT 'Unassigned',
  stage TEXT NOT NULL DEFAULT 'Discovery',
  amount REAL NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'USD',
  close_date TEXT NOT NULL,
  initial_close_date TEXT NOT NULL,
  slip_count INTEGER NOT NULL DEFAULT 0,
  days_in_stage INTEGER NOT NULL DEFAULT 0,
  contact_count INTEGER NOT NULL DEFAULT 1,
  last_activity_at TEXT,
  next_step TEXT NOT NULL DEFAULT '',
  next_step_due_at TEXT,
  forecast_category TEXT NOT NULL DEFAULT 'pipeline' CHECK (forecast_category IN ('commit', 'most_likely', 'best_case', 'upside', 'pipeline', 'omitted')),
  manager_category TEXT CHECK (manager_category IS NULL OR manager_category IN ('commit', 'most_likely', 'best_case', 'upside', 'pipeline', 'omitted')),
  risk_score INTEGER NOT NULL DEFAULT 0,
  meddpicc_score INTEGER NOT NULL DEFAULT 0,
  scorecard_json TEXT NOT NULL DEFAULT '{}',
  notes_excerpt TEXT NOT NULL DEFAULT '',
  ai_brief_json TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
  UNIQUE (workspace_id, attio_deal_id)
);
CREATE INDEX IF NOT EXISTS idx_deal_states_workspace ON deal_states(workspace_id);
CREATE INDEX IF NOT EXISTS idx_deal_states_workspace_owner ON deal_states(workspace_id, owner_id);
CREATE INDEX IF NOT EXISTS idx_deal_states_workspace_close ON deal_states(workspace_id, close_date);

CREATE TABLE IF NOT EXISTS pipeline_snapshots (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  period TEXT NOT NULL,
  label TEXT NOT NULL,
  taken_at TEXT NOT NULL DEFAULT (datetime('now')),
  total_pipeline REAL NOT NULL DEFAULT 0,
  commit_total REAL NOT NULL DEFAULT 0,
  best_case_total REAL NOT NULL DEFAULT 0,
  weighted_total REAL NOT NULL DEFAULT 0,
  ai_adjusted_total REAL NOT NULL DEFAULT 0,
  closed_won_total REAL NOT NULL DEFAULT 0,
  deals_json TEXT NOT NULL DEFAULT '[]',
  FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_snapshots_workspace_period ON pipeline_snapshots(workspace_id, period, taken_at DESC);

CREATE TABLE IF NOT EXISTS webhook_events (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  event_id TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  workspace_id TEXT,
  processed_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_webhook_events_provider ON webhook_events(provider, event_id);
