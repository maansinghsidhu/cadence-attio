import { Settings } from "attio/server";
import { z } from "zod";
import workspaceSchema from "../app/settings/schema";

const DEFAULT_API_BASE = "https://cadence-attio.maanindersinghsidhu.workers.dev";
const DEFAULT_PERIOD = "2026-Q4";

export interface DealSummaryPayload {
  notSynced?: boolean;
  isDemoMode?: boolean;
  deal: {
    attioDealId: string;
    dealName: string;
    companyName: string;
    ownerName: string;
    stage: string;
    amount: number;
    currency: string;
    closeDate: string;
    slipCount: number;
    daysInStage: number;
    contactCount: number;
    nextStep: string;
    forecastCategory: string;
    managerCategory: string | null;
    riskScore: number;
    healthScore: number;
    riskLevel: "low" | "medium" | "high" | "critical";
    meddpiccScore: number;
    weightedAmount: number;
    aiAdjustedAmount: number;
    scorecard: Record<string, { status: string; evidence: string }>;
    signals: Array<{
      code: string;
      severity: string;
      points: number;
      title: string;
      detail: string;
      recommendedAction: string;
    }>;
  } | null;
  methodology: string;
  criteria: Array<{ key: string; shortLabel: string; label: string; weight: number; prompt: string }>;
  aiBrief: {
    summary: string;
    confidenceVerdict: string;
    blindSpots: string[];
    nextBestAction: string;
    generatedBy: string;
  } | null;
  portalUrl: string;
}

export interface ForecastOverviewPayload {
  isDemoMode?: boolean;
  workspace: {
    name: string;
    plan: string;
    methodology: string;
  };
  rollup: {
    period: string;
    currency: string;
    totalQuota: number;
    closedWon: number;
    commit: number;
    bestCase: number;
    openPipeline: number;
    weightedPipeline: number;
    aiAdjustedForecast: number;
    managerCommit: number;
    attainmentPct: number;
    projectedAttainmentPct: number;
    coverageRatio: number;
    avgRiskScore: number;
    avgMeddpiccScore: number;
    openDealCount: number;
    atRiskDealCount: number;
    reps: Array<{
      repId: string;
      repName: string;
      quota: number;
      closedWon: number;
      commit: number;
      bestCase: number;
      openPipeline: number;
      attainmentPct: number;
      projectedAttainmentPct: number;
      coverageRatio: number;
      atRiskCount: number;
    }>;
  };
  waterfall: {
    baselineLabel: string;
    startingPipeline: number;
    newPipeline: number;
    expanded: number;
    pulledIn: number;
    pushedOut: number;
    contracted: number;
    closedWon: number;
    closedLost: number;
    endingPipeline: number;
    netChange: number;
  } | null;
  deals: Array<{
    attioDealId: string;
    dealName: string;
    ownerName: string;
    stage: string;
    amount: number;
    currency: string;
    forecastCategory: string;
    riskScore: number;
    healthScore: number;
    riskLevel: string;
    meddpiccScore: number;
    slipCount: number;
  }>;
  executiveBrief: {
    headline: string;
    commitVerdict: string;
    topRisks: string[];
    topOpportunities: string[];
  };
  portalUrl: string;
}

const FETCH_TIMEOUT_MS = 10000;

const DemoSchema = z.object({ token: z.string().min(10) });
const AiInspectionSchema = z.object({
  brief: z.object({
    summary: z.string(),
    nextBestAction: z.string(),
  }),
});
const SnapshotResponseSchema = z.object({
  snapshot: z.object({
    id: z.string(),
    label: z.string(),
  }),
});

async function resolveConnection(): Promise<{
  baseUrl: string;
  headers: Record<string, string>;
  period: string;
  isDemoMode: boolean;
}> {
  let apiBaseUrl = DEFAULT_API_BASE;
  let apiKey = "";
  let period = DEFAULT_PERIOD;

  try {
    const settings = await Settings.getSettings(workspaceSchema);
    if (settings.apiBaseUrl && settings.apiBaseUrl.startsWith("https://")) {
      apiBaseUrl = settings.apiBaseUrl.replace(/\/$/, "");
    }
    if (settings.workspaceApiKey) {
      apiKey = settings.workspaceApiKey.trim();
    }
    if (settings.activePeriod) {
      period = settings.activePeriod.trim();
    }
  } catch {
    // Fall back to default workspace demo session when settings are not yet configured
  }

  if (apiKey) {
    return {
      baseUrl: apiBaseUrl,
      headers: {
        "Content-Type": "application/json",
        "X-Cadence-Api-Key": apiKey,
      },
      period,
      isDemoMode: false,
    };
  }

  // Zero-friction demo session for instant preview & App Store review
  const demoRes = await fetch(`${apiBaseUrl}/api/auth/demo`, {
    method: "POST",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!demoRes.ok) {
    throw new Error(`Cadence authentication failed (${demoRes.status})`);
  }
  const demoJson = DemoSchema.parse(await demoRes.json());
  return {
    baseUrl: apiBaseUrl,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${demoJson.token}`,
    },
    period,
    isDemoMode: true,
  };
}

export async function getForecastOverview(): Promise<ForecastOverviewPayload> {
  const { baseUrl, headers, period, isDemoMode } = await resolveConnection();
  const res = await fetch(`${baseUrl}/api/forecast?period=${encodeURIComponent(period)}`, {
    headers,
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch forecast overview (${res.status})`);
  }
  const data = (await res.json()) as Omit<ForecastOverviewPayload, "portalUrl" | "isDemoMode">;
  return { ...data, portalUrl: baseUrl, isDemoMode };
}

export async function getDealInspection(recordId: string): Promise<DealSummaryPayload> {
  const { baseUrl, headers, isDemoMode } = await resolveConnection();
  const res = await fetch(`${baseUrl}/api/deals/${encodeURIComponent(recordId)}`, {
    headers,
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });

  if (res.ok) {
    const data = (await res.json()) as Omit<DealSummaryPayload, "portalUrl" | "isDemoMode">;
    return { ...data, portalUrl: baseUrl, isDemoMode };
  }

  if (res.status === 404) {
    // Never substitute a different tenant/deal record on 404; return explicit unlinked state
    return {
      notSynced: true,
      isDemoMode,
      deal: null,
      methodology: "MEDDPICC",
      criteria: [],
      aiBrief: null,
      portalUrl: baseUrl,
    };
  }

  throw new Error(`Failed to load deal inspection (${res.status})`);
}

export async function updateDealForecast(params: {
  recordId: string;
  forecastCategory: string;
  nextStep: string;
}): Promise<{ ok: boolean }> {
  const { baseUrl, headers } = await resolveConnection();
  const res = await fetch(`${baseUrl}/api/deals/${encodeURIComponent(params.recordId)}`, {
    method: "PATCH",
    headers,
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    body: JSON.stringify({
      forecastCategory: params.forecastCategory,
      nextStep: params.nextStep,
    }),
  });
  if (!res.ok) {
    throw new Error(`Failed to update forecast (${res.status})`);
  }
  return { ok: true };
}

export async function triggerDealAiInspection(recordId: string): Promise<{
  summary: string;
  nextBestAction: string;
}> {
  const { baseUrl, headers } = await resolveConnection();
  const res = await fetch(`${baseUrl}/api/deals/${encodeURIComponent(recordId)}/inspect`, {
    method: "POST",
    headers,
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`Failed to run deal inspection (${res.status})`);
  }
  const data = AiInspectionSchema.parse(await res.json());
  return data.brief;
}

export async function createWeeklySnapshot(label: string): Promise<{ id: string; label: string }> {
  const { baseUrl, headers, period } = await resolveConnection();
  const res = await fetch(`${baseUrl}/api/snapshots`, {
    method: "POST",
    headers,
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    body: JSON.stringify({ period, label }),
  });
  if (!res.ok) {
    throw new Error(`Snapshot creation failed (${res.status})`);
  }
  const data = SnapshotResponseSchema.parse(await res.json());
  return data.snapshot;
}
