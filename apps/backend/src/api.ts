import type {
  DealInspectionBrief,
  DealScorecard,
  EnrichedDeal,
  ExecutiveForecastBrief,
  ForecastCategory,
  ForecastRollup,
  Methodology,
  PlanLimits,
  PlanTier,
  WaterfallBridge,
} from "@cadence/core";

export interface MethodologyCriterionMeta {
  key: string;
  shortLabel: string;
  label: string;
  weight: number;
  prompt: string;
}

export interface SnapshotMeta {
  id: string;
  period: string;
  label: string;
  taken_at: string;
  total_pipeline: number;
  commit_total: number;
  best_case_total: number;
  weighted_total: number;
  ai_adjusted_total: number;
  closed_won_total: number;
}

export interface ForecastResponse {
  workspace: {
    id: string;
    name: string;
    plan: PlanTier;
    planLimits: PlanLimits;
    methodology: Methodology;
    criteria: MethodologyCriterionMeta[];
  };
  rollup: ForecastRollup;
  waterfall: WaterfallBridge | null;
  deals: EnrichedDeal[];
  snapshots: SnapshotMeta[];
  executiveBrief: ExecutiveForecastBrief;
}

const TOKEN_KEY = "cadence_session_token";

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token);
}

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(init.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(path, { ...init, headers });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new ApiError(errBody?.error?.message || `Request failed (${res.status})`, res.status);
  }
  return (await res.json()) as T;
}

export async function initDemoSession(): Promise<{ token: string; workspaceName: string }> {
  const data = await apiFetch<{ token: string; workspaceName: string }>("/api/auth/demo", {
    method: "POST",
  });
  setStoredToken(data.token);
  return data;
}

export async function connectAttioWorkspace(params: {
  attioWorkspaceId: string;
  workspaceName: string;
  attioAccessToken?: string;
}): Promise<{ token: string; workspaceId: string; syncedDeals: number; apiKey?: string }> {
  const data = await apiFetch<{
    token: string;
    workspaceId: string;
    syncedDeals: number;
    apiKey?: string;
  }>("/api/auth/connect-attio", {
    method: "POST",
    body: JSON.stringify(params),
  });
  setStoredToken(data.token);
  return data;
}

export async function fetchForecast(period: string, snapshotId?: string): Promise<ForecastResponse> {
  const qs = new URLSearchParams({ period });
  if (snapshotId) qs.set("snapshotId", snapshotId);
  return apiFetch<ForecastResponse>(`/api/forecast?${qs.toString()}`);
}

export async function fetchDealDetail(
  attioDealId: string
): Promise<{ deal: EnrichedDeal; aiBrief: DealInspectionBrief | null }> {
  return apiFetch<{ deal: EnrichedDeal; aiBrief: DealInspectionBrief | null }>(
    `/api/deals/${encodeURIComponent(attioDealId)}`
  );
}

export async function updateDeal(
  attioDealId: string,
  payload: {
    forecastCategory?: ForecastCategory;
    managerCategory?: ForecastCategory | null;
    closeDate?: string;
    nextStep?: string;
    scorecard?: DealScorecard;
  }
): Promise<{ ok: boolean; deal: EnrichedDeal }> {
  return apiFetch<{ ok: boolean; deal: EnrichedDeal }>(
    `/api/deals/${encodeURIComponent(attioDealId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export async function inspectDeal(
  attioDealId: string
): Promise<{ ok: boolean; brief: DealInspectionBrief; deal: EnrichedDeal }> {
  return apiFetch<{ ok: boolean; brief: DealInspectionBrief; deal: EnrichedDeal }>(
    `/api/deals/${encodeURIComponent(attioDealId)}/inspect`,
    { method: "POST" }
  );
}

export async function captureSnapshot(period: string, label: string): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>("/api/snapshots", {
    method: "POST",
    body: JSON.stringify({ period, label }),
  });
}

export async function saveRepQuota(payload: {
  repId: string;
  repName: string;
  repEmail: string;
  period: string;
  quotaAmount: number;
  managerOverrideAmount: number | null;
  lockCommit?: boolean;
}): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>("/api/quotas", {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export async function updateWorkspaceSettings(payload: {
  name?: string;
  methodology?: Methodology;
}): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>("/api/workspace/settings", {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function startBillingCheckout(plan: "growth" | "scale"): Promise<{ url?: string }> {
  return apiFetch<{ url?: string }>("/api/billing/checkout", {
    method: "POST",
    body: JSON.stringify({ plan }),
  });
}

export async function downloadForecastCsv(period: string): Promise<void> {
  const token = getStoredToken();
  const res = await fetch(`/api/export/csv?period=${encodeURIComponent(period)}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new Error(err?.error?.message || "Export failed");
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `cadence-forecast-${period}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
