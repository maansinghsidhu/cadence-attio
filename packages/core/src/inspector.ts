import { getCriteriaForMethodology } from "./methodologies.js";
import type {
  CriterionStatus,
  DealInspectionBrief,
  EnrichedDeal,
  ExecutiveForecastBrief,
  ForecastRollup,
  Methodology,
  WaterfallBridge,
} from "./types.js";

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 6);
}

/**
 * Deterministic grounded deal inspector that extracts evidence snippets per methodology
 * criterion from Attio deal notes/context and combines them with risk signals.
 */
export function inspectDealDeterministic(
  deal: EnrichedDeal,
  methodology: Methodology
): DealInspectionBrief {
  const criteria = getCriteriaForMethodology(methodology);
  const sentences = splitSentences(deal.notesExcerpt || "");

  const extractedCriteria = criteria.map((criterion) => {
    const existing = deal.scorecard[criterion.key];
    const matchedSentence = sentences.find((sentence) => {
      const lower = sentence.toLowerCase();
      return criterion.keywords.some((kw) => lower.includes(kw));
    });

    if (existing && existing.status === "verified" && existing.evidence.trim()) {
      return {
        key: criterion.key,
        label: criterion.label,
        suggestedStatus: "verified" as CriterionStatus,
        evidenceSnippet: existing.evidence.trim(),
      };
    }

    if (matchedSentence) {
      return {
        key: criterion.key,
        label: criterion.label,
        suggestedStatus: (existing?.status === "verified" ? "verified" : "partial") as CriterionStatus,
        evidenceSnippet: matchedSentence.slice(0, 220),
      };
    }

    return {
      key: criterion.key,
      label: criterion.label,
      suggestedStatus: (existing?.status ?? "missing") as CriterionStatus,
      evidenceSnippet: existing?.evidence?.trim() || "No documented evidence found in Attio notes.",
    };
  });

  const blindSpots: string[] = [];
  for (const signal of deal.signals.slice(0, 3)) {
    blindSpots.push(`${signal.title}: ${signal.detail}`);
  }
  for (const item of extractedCriteria) {
    if (item.suggestedStatus === "missing" && blindSpots.length < 5) {
      blindSpots.push(`Missing ${item.label} verification in ${methodology} scorecard.`);
    }
  }

  const confidenceVerdict: DealInspectionBrief["confidenceVerdict"] =
    deal.riskScore >= 40 || deal.meddpiccScore < 45
      ? "at_risk"
      : deal.riskScore >= 20 || deal.meddpiccScore < 70
        ? "watch"
        : "strong";

  const nextBestAction =
    deal.signals[0]?.recommendedAction ??
    (extractedCriteria.find((c) => c.suggestedStatus === "missing")
      ? `Validate ${extractedCriteria.find((c) => c.suggestedStatus === "missing")!.label} with the buyer before advancing stage.`
      : "Lock final signature date and confirm mutual close plan owners.");

  const summary =
    `${deal.dealName} (${deal.currency} ${deal.amount.toLocaleString()}, ${deal.stage}) has a ` +
    `${deal.healthScore}/100 health score and ${deal.meddpiccScore}% ${methodology} completeness. ` +
    (deal.signals.length > 0
      ? `Primary risk: ${deal.signals[0].title}.`
      : `All major hygiene and qualification checks are green.`);

  return {
    dealId: deal.attioDealId,
    summary,
    confidenceVerdict,
    extractedCriteria,
    blindSpots,
    nextBestAction,
    generatedBy: "deterministic",
    generatedAt: new Date().toISOString(),
  };
}

export function generateExecutiveForecastBrief(params: {
  rollup: ForecastRollup;
  waterfall: WaterfallBridge | null;
  deals: EnrichedDeal[];
}): ExecutiveForecastBrief {
  const { rollup, waterfall, deals } = params;
  const openDeals = deals.filter((d) => d.riskScore >= 0 && !["closed won", "closed lost"].includes(d.stage.toLowerCase()));
  const riskiest = [...openDeals]
    .filter((d) => d.riskLevel === "high" || d.riskLevel === "critical")
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 3);

  const strongestUpside = [...openDeals]
    .filter((d) => (d.managerCategory ?? d.forecastCategory) === "best_case" && d.riskScore < 35)
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 3);

  const commitPct = rollup.projectedAttainmentPct;
  const headline =
    `${rollup.period} Forecast: ${rollup.currency} ${rollup.managerCommit.toLocaleString()} Commit ` +
    `(${commitPct}% of ${rollup.currency} ${rollup.totalQuota.toLocaleString()} quota) with ` +
    `${rollup.coverageRatio}× remaining pipeline coverage.`;

  const riskDelta = rollup.managerCommit - (rollup.closedWon + rollup.aiAdjustedForecast);
  const commitVerdict =
    riskDelta > rollup.totalQuota * 0.1
      ? `Caution: Manager Commit exceeds risk-adjusted AI forecast by ${rollup.currency} ${Math.round(riskDelta).toLocaleString()}. Inspect high-risk Commit deals immediately.`
      : `Healthy alignment: Manager Commit tracks closely with risk-adjusted pipeline (${rollup.currency} ${(rollup.closedWon + rollup.aiAdjustedForecast).toLocaleString()}).`;

  const topRisks = riskiest.map(
    (d) => `${d.dealName} (${rollup.currency} ${d.amount.toLocaleString()}, ${d.ownerName}) — Risk ${d.riskScore}/100: ${d.signals[0]?.title ?? "Review required"}`
  );
  if (waterfall && waterfall.pushedOut > 0) {
    topRisks.push(
      `Pipeline slippage: ${rollup.currency} ${waterfall.pushedOut.toLocaleString()} pushed out of ${rollup.period} since ${waterfall.baselineLabel}.`
    );
  }
  if (topRisks.length === 0) {
    topRisks.push("No critical deal risks flagged in the active quarter.");
  }

  const topOpportunities = strongestUpside.map(
    (d) => `${d.dealName} (${rollup.currency} ${d.amount.toLocaleString()}, Best Case) — Health ${d.healthScore}/100, candidate to pull into Commit.`
  );
  if (waterfall && waterfall.newPipeline > 0) {
    topOpportunities.push(
      `${rollup.currency} ${waterfall.newPipeline.toLocaleString()} in new pipeline created since ${waterfall.baselineLabel}.`
    );
  }
  if (topOpportunities.length === 0) {
    topOpportunities.push("Focus on accelerating Best Case deals with ≥70% qualification completeness.");
  }

  const coachingPriorities = rollup.reps
    .filter((r) => r.atRiskCount > 0 || r.avgMeddpiccScore < 60)
    .slice(0, 3)
    .map(
      (r) => `${r.repName}: ${r.atRiskCount} at-risk deal(s), avg qualification ${r.avgMeddpiccScore}%, ${r.coverageRatio}× coverage.`
    );
  if (coachingPriorities.length === 0) {
    coachingPriorities.push("All reps are maintaining healthy pipeline hygiene and qualification coverage.");
  }

  return {
    period: rollup.period,
    headline,
    commitVerdict,
    topRisks,
    topOpportunities,
    coachingPriorities,
    generatedBy: "deterministic",
    generatedAt: new Date().toISOString(),
  };
}
