import type { PlanLimits, PlanTier } from "./types.js";

export const PLAN_LIMITS: Record<PlanTier, PlanLimits> = {
  free: {
    plan: "free",
    label: "Starter (Free)",
    monthlyPriceUsd: 0,
    maxReps: 3,
    maxActiveDeals: 25,
    maxSnapshots: 4,
    aiInspectionEnabled: true,
    workflowBlocksEnabled: false,
    managerOverridesEnabled: false,
    boardExportEnabled: false,
  },
  growth: {
    plan: "growth",
    label: "Growth",
    monthlyPriceUsd: 79,
    maxReps: 15,
    maxActiveDeals: 250,
    maxSnapshots: 100,
    aiInspectionEnabled: true,
    workflowBlocksEnabled: true,
    managerOverridesEnabled: true,
    boardExportEnabled: true,
  },
  scale: {
    plan: "scale",
    label: "Scale",
    monthlyPriceUsd: 199,
    maxReps: 1000,
    maxActiveDeals: 10000,
    maxSnapshots: 1000,
    aiInspectionEnabled: true,
    workflowBlocksEnabled: true,
    managerOverridesEnabled: true,
    boardExportEnabled: true,
  },
};

export function getPlanLimits(plan: PlanTier): PlanLimits {
  return PLAN_LIMITS[plan] ?? PLAN_LIMITS.free;
}

export function checkFeatureEntitlement(
  plan: PlanTier,
  feature: "aiInspection" | "workflowBlocks" | "managerOverrides" | "boardExport"
): { allowed: boolean; requiredPlan: PlanTier; reason?: string } {
  const limits = getPlanLimits(plan);
  const map = {
    aiInspection: limits.aiInspectionEnabled,
    workflowBlocks: limits.workflowBlocksEnabled,
    managerOverrides: limits.managerOverridesEnabled,
    boardExport: limits.boardExportEnabled,
  };
  if (map[feature]) {
    return { allowed: true, requiredPlan: plan };
  }
  return {
    allowed: false,
    requiredPlan: "growth",
    reason: `Upgrade to Cadence Growth ($79/mo) to unlock ${feature}.`,
  };
}
