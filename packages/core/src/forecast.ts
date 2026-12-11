import { assessDealRisk, isClosedStage, isWonStage } from "./risk.js";
import { isDateInPeriod } from "./waterfall.js";
import type {
  DealRecord,
  EnrichedDeal,
  ForecastRollup,
  Methodology,
  RepQuota,
  RepRollup,
} from "./types.js";

export const DEFAULT_STAGE_PROBABILITIES: Record<string, number> = {
  Discovery: 20,
  Qualification: 35,
  Proposal: 55,
  Negotiation: 80,
  "Closed Won": 100,
  "Closed Lost": 0,
};

export interface ForecastConfig {
  period: string;
  methodology: Methodology;
  stageProbabilities?: Record<string, number>;
  stageSlaDays?: Record<string, number>;
  currency?: string;
  referenceDate?: Date;
}

export function enrichDeal(deal: DealRecord, config: ForecastConfig): EnrichedDeal {
  const probMap = { ...DEFAULT_STAGE_PROBABILITIES, ...(config.stageProbabilities ?? {}) };
  const risk = assessDealRisk(deal, {
    methodology: config.methodology,
    stageSlaDays: config.stageSlaDays,
    referenceDate: config.referenceDate,
  });

  const stageProb = (probMap[deal.stage] ?? 25) / 100;
  const weightedAmount = isClosedStage(deal.stage)
    ? isWonStage(deal.stage)
      ? deal.amount
      : 0
    : Math.round(deal.amount * stageProb);

  // Risk-haircut factor: 0 risk -> 1.0x, 100 risk -> 0.45x
  const riskFactor = 1 - (risk.riskScore / 100) * 0.55;
  const aiAdjustedAmount = isClosedStage(deal.stage)
    ? isWonStage(deal.stage)
      ? deal.amount
      : 0
    : Math.round(deal.amount * stageProb * riskFactor);

  return {
    ...deal,
    riskScore: risk.riskScore,
    healthScore: risk.healthScore,
    riskLevel: risk.riskLevel,
    meddpiccScore: risk.meddpiccScore,
    signals: risk.signals,
    weightedAmount,
    aiAdjustedAmount,
  };
}

export function computeForecastRollup(
  deals: DealRecord[],
  quotas: RepQuota[],
  config: ForecastConfig
): { rollup: ForecastRollup; enrichedDeals: EnrichedDeal[] } {
  const enrichedDeals = deals.map((d) => enrichDeal(d, config));
  const periodDeals = enrichedDeals.filter((d) => isDateInPeriod(d.closeDate, config.period));

  const quotaByRep = new Map<string, RepQuota>();
  for (const q of quotas) {
    if (q.period === config.period) {
      quotaByRep.set(q.repId, q);
    }
  }

  const repIds = new Set<string>([
    ...quotaByRep.keys(),
    ...periodDeals.map((d) => d.ownerId),
  ]);

  const reps: RepRollup[] = [];

  for (const repId of repIds) {
    const q = quotaByRep.get(repId);
    const repDeals = periodDeals.filter((d) => d.ownerId === repId);
    const repName = q?.repName ?? repDeals[0]?.ownerName ?? "Unassigned";
    const repEmail = q?.repEmail ?? "";
    const quota = q?.quotaAmount ?? 0;

    let closedWon = 0;
    let commit = 0;
    let mostLikely = 0;
    let bestCase = 0;
    let upside = 0;
    let openPipeline = 0;
    let weightedPipeline = 0;
    let aiAdjustedForecast = 0;
    let riskSum = 0;
    let meddpiccSum = 0;
    let openCount = 0;
    let atRiskCount = 0;

    for (const d of repDeals) {
      if (isWonStage(d.stage)) {
        closedWon += d.amount;
        continue;
      }
      if (isClosedStage(d.stage)) continue;

      const cat = d.managerCategory ?? d.forecastCategory;
      if (cat === "omitted") continue;

      openPipeline += d.amount;
      weightedPipeline += d.weightedAmount;
      aiAdjustedForecast += d.aiAdjustedAmount;
      riskSum += d.riskScore;
      meddpiccSum += d.meddpiccScore;
      openCount += 1;
      if (d.riskLevel === "high" || d.riskLevel === "critical") {
        atRiskCount += 1;
      }

      if (cat === "commit") commit += d.amount;
      else if (cat === "most_likely") mostLikely += d.amount;
      else if (cat === "best_case") bestCase += d.amount;
      else if (cat === "upside") upside += d.amount;
    }

    const effectiveCommit =
      q?.managerOverrideAmount != null ? q.managerOverrideAmount : closedWon + commit;
    const attainmentPct = quota > 0 ? Math.round((closedWon / quota) * 1000) / 10 : 0;
    const projectedAttainmentPct =
      quota > 0 ? Math.round((effectiveCommit / quota) * 1000) / 10 : 0;
    const gapToQuota = Math.max(0, quota - closedWon);
    const coverageRatio =
      gapToQuota > 0 ? Math.round((openPipeline / gapToQuota) * 100) / 100 : openPipeline > 0 ? 9.9 : 0;

    reps.push({
      repId,
      repName,
      repEmail,
      quota: Math.round(quota),
      closedWon: Math.round(closedWon),
      commit: Math.round(commit),
      mostLikely: Math.round(mostLikely),
      bestCase: Math.round(bestCase),
      upside: Math.round(upside),
      openPipeline: Math.round(openPipeline),
      weightedPipeline: Math.round(weightedPipeline),
      aiAdjustedForecast: Math.round(aiAdjustedForecast),
      managerOverride: q?.managerOverrideAmount ?? null,
      effectiveCommit: Math.round(effectiveCommit),
      attainmentPct,
      projectedAttainmentPct,
      gapToQuota: Math.round(gapToQuota),
      coverageRatio,
      avgRiskScore: openCount > 0 ? Math.round(riskSum / openCount) : 0,
      avgMeddpiccScore: openCount > 0 ? Math.round(meddpiccSum / openCount) : 0,
      dealCount: openCount,
      atRiskCount,
      commitLockedAt: q?.commitLockedAt ?? null,
    });
  }

  reps.sort((a, b) => b.quota - a.quota || b.openPipeline - a.openPipeline);

  const totalQuota = reps.reduce((s, r) => s + r.quota, 0);
  const closedWon = reps.reduce((s, r) => s + r.closedWon, 0);
  const commit = reps.reduce((s, r) => s + r.commit, 0);
  const mostLikely = reps.reduce((s, r) => s + r.mostLikely, 0);
  const bestCase = reps.reduce((s, r) => s + r.bestCase, 0);
  const upside = reps.reduce((s, r) => s + r.upside, 0);
  const openPipeline = reps.reduce((s, r) => s + r.openPipeline, 0);
  const weightedPipeline = reps.reduce((s, r) => s + r.weightedPipeline, 0);
  const aiAdjustedForecast = reps.reduce((s, r) => s + r.aiAdjustedForecast, 0);
  const managerCommit = reps.reduce((s, r) => s + r.effectiveCommit, 0);

  const openPeriodDeals = periodDeals.filter(
    (d) => !isClosedStage(d.stage) && (d.managerCategory ?? d.forecastCategory) !== "omitted"
  );
  const openDealCount = openPeriodDeals.length;
  const atRiskDealCount = openPeriodDeals.filter(
    (d) => d.riskLevel === "high" || d.riskLevel === "critical"
  ).length;
  const avgRiskScore =
    openDealCount > 0
      ? Math.round(openPeriodDeals.reduce((s, d) => s + d.riskScore, 0) / openDealCount)
      : 0;
  const avgMeddpiccScore =
    openDealCount > 0
      ? Math.round(openPeriodDeals.reduce((s, d) => s + d.meddpiccScore, 0) / openDealCount)
      : 0;

  const attainmentPct = totalQuota > 0 ? Math.round((closedWon / totalQuota) * 1000) / 10 : 0;
  const projectedAttainmentPct =
    totalQuota > 0 ? Math.round((managerCommit / totalQuota) * 1000) / 10 : 0;
  const gapToQuota = Math.max(0, totalQuota - closedWon);
  const coverageRatio =
    gapToQuota > 0 ? Math.round((openPipeline / gapToQuota) * 100) / 100 : openPipeline > 0 ? 9.9 : 0;

  return {
    rollup: {
      period: config.period,
      currency: config.currency ?? "USD",
      totalQuota,
      closedWon,
      commit,
      mostLikely,
      bestCase,
      upside,
      openPipeline,
      weightedPipeline,
      aiAdjustedForecast,
      managerCommit,
      attainmentPct,
      projectedAttainmentPct,
      gapToQuota,
      coverageRatio,
      avgRiskScore,
      avgMeddpiccScore,
      openDealCount,
      atRiskDealCount,
      reps,
    },
    enrichedDeals,
  };
}
