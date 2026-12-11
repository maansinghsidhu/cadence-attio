import { Settings } from "attio/server";
import { z } from "zod";
import workspaceSchema from "../app/settings/schema";

const DEFAULT_API_BASE = "https://cadence-attio.maanindersinghsidhu.workers.dev";
const DEFAULT_PERIOD = "2026-Q4";

export interface DealSummaryPayload {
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
  };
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

async function resolveConnection(): Promise<{
  baseUrl: string;
  headers: Record<string, string>;
  period: string;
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
    };
  }

  // Zero-friction demo session for instant preview & App Store review
  const demoRes = await fetch(`${apiBaseUrl}/api/auth/demo`, { method: "POST" });
  if (!demoRes.ok) {
    throw new Error(`Cadence authentication failed (${demoRes.status})`);
  }
  const DemoSchema = z.object({ token: z.string() });
  const demoJson = DemoSchema.parse(await demoRes.json());
  return {
    baseUrl: apiBaseUrl,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${demoJson.token}`,
    },
    period,
  };
}

export async function getForecastOverview(): Promise<ForecastOverviewPayload> {
  const { baseUrl, headers, period } = await resolveConnection();
  const res = await fetch(`${baseUrl}/api/forecast?period=${encodeURIComponent(period)}`, {
    headers,
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch forecast overview (${res.status})`);
  }
  const data = (await res.json()) as Omit<ForecastOverviewPayload, "portalUrl">;
  return { ...data, portalUrl: baseUrl };
}

export async function getDealInspection(recordId: string): Promise<DealSummaryPayload> {
  const { baseUrl, headers, period } = await resolveConnection();
  const res = await fetch(`${baseUrl}/api/deals/${encodeURIComponent(recordId)}`, { headers });

  if (res.ok) {
    const data = (await res.json()) as Omit<DealSummaryPayload, "portalUrl">;
    return { ...data, portalUrl: baseUrl };
  }

  // If this specific Attio record hasn't synced yet, return the top workspace deal as contextual preview
  const forecastRes = await fetch(`${baseUrl}/api/forecast?period=${encodeURIComponent(period)}`, {
    headers,
  });
  if (!forecastRes.ok) {
    throw new Error(`Failed to load deal inspection (${res.status})`);
  }
  const forecast = (await forecastRes.json()) as {
    deals: Array<{ attioDealId: string }>;
  };
  const fallbackId = forecast.deals[0]?.attioDealId;
  if (!fallbackId) {
    throw new Error("No synced deals found in Cadence workspace.");
  }
  const fallbackRes = await fetch(`${baseUrl}/api/deals/${encodeURIComponent(fallbackId)}`, {
    headers,
  });
  if (!fallbackRes.ok) {
    throw new Error("Unable to load deal details.");
  }
  const data = (await fallbackRes.json()) as Omit<DealSummaryPayload, "portalUrl">;
  return { ...data, portalUrl: baseUrl };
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
  });
  if (!res.ok) {
    throw new Error(`Failed to run deal inspection (${res.status})`);
  }
  const data = (await res.json()) as { brief: { summary: string; nextBestAction: string } };
  return data.brief;
}

export async function createWeeklySnapshot(label: string): Promise<{ id: string; label: string }> {
  const { baseUrl, headers, period } = await resolveConnection();
  const res = await fetch(`${baseUrl}/api/snapshots`, {
    method: "POST",
    headers,
    body: JSON.stringify({ period, label }),
  });
  if (!res.ok) {
    throw new Error(`Snapshot creation failed (${res.status})`);
  }
  const data = (await res.json()) as { snapshot: { id: string; label: string } };
  return data.snapshot;
}
