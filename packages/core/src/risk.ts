import { computeScorecardScore } from "./methodologies.js";
import type { DealRecord, DealRiskAssessment, Methodology, RiskSignal } from "./types.js";

export const DEFAULT_STAGE_SLA_DAYS: Record<string, number> = {
  Discovery: 14,
  Qualification: 14,
  Proposal: 21,
  Negotiation: 14,
};

export interface RiskConfig {
  methodology: Methodology;
  stageSlaDays?: Record<string, number>;
  referenceDate?: Date;
}

function daysBetween(isoDate: string, ref: Date): number {
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return 0;
  return Math.floor((ref.getTime() - parsed.getTime()) / (1000 * 60 * 60 * 24));
}

export function isClosedStage(stage: string): boolean {
  const normalized = stage.trim().toLowerCase();
  return normalized === "closed won" || normalized === "closed lost" || normalized === "won" || normalized === "lost";
}

export function isWonStage(stage: string): boolean {
  const normalized = stage.trim().toLowerCase();
  return normalized === "closed won" || normalized === "won";
}

export function isLostStage(stage: string): boolean {
  const normalized = stage.trim().toLowerCase();
  return normalized === "closed lost" || normalized === "lost";
}

export function assessDealRisk(deal: DealRecord, config: RiskConfig): DealRiskAssessment {
  const ref = config.referenceDate ?? new Date();
  const meddpiccScore = computeScorecardScore(deal.scorecard, config.methodology);

  if (isClosedStage(deal.stage)) {
    return {
      riskScore: 0,
      healthScore: 100,
      riskLevel: "low",
      meddpiccScore,
      signals: [],
    };
  }

  const signals: RiskSignal[] = [];
  const slaMap = { ...DEFAULT_STAGE_SLA_DAYS, ...(config.stageSlaDays ?? {}) };

  // 1. Close-date slippage
  if (deal.slipCount >= 2) {
    signals.push({
      code: "CLOSE_DATE_SLIP",
      severity: "critical",
      points: 25,
      title: `Close date slipped ${deal.slipCount}×`,
      detail: `Originally slated for ${deal.initialCloseDate}, now ${deal.closeDate}. Repeated pushes correlate strongly with no-decision outcomes.`,
      recommendedAction: "Re-validate mutual close plan and confirm executive compelling event before keeping in Commit.",
    });
  } else if (deal.slipCount === 1) {
    signals.push({
      code: "CLOSE_DATE_SLIP",
      severity: "medium",
      points: 12,
      title: "Close date pushed once",
      detail: `Moved from ${deal.initialCloseDate} to ${deal.closeDate}.`,
      recommendedAction: "Verify procurement and legal milestones are locked for the revised close date.",
    });
  }

  // 2. Stage-aging SLA breach
  const stageSla = slaMap[deal.stage] ?? 21;
  if (deal.daysInStage > stageSla * 1.5) {
    signals.push({
      code: "STAGE_AGING_BREACH",
      severity: "high",
      points: 20,
      title: `Stuck in ${deal.stage} (${deal.daysInStage}d vs ${stageSla}d SLA)`,
      detail: `Deal has been in ${deal.stage} for ${deal.daysInStage} days — more than 1.5× the ${stageSla}-day stage benchmark.`,
      recommendedAction: "Escalate in weekly pipeline inspection or downgrade forecast category until exit criteria are met.",
    });
  } else if (deal.daysInStage > stageSla) {
    signals.push({
      code: "STAGE_AGING_BREACH",
      severity: "medium",
      points: 10,
      title: `Aging in ${deal.stage} (${deal.daysInStage}d / ${stageSla}d SLA)`,
      detail: `Deal exceeded the ${stageSla}-day target duration for ${deal.stage}.`,
      recommendedAction: "Schedule a live working session to clear the current stage exit blocker.",
    });
  }

  // 3. Single-threaded contact risk
  const isLateStage = ["proposal", "negotiation"].includes(deal.stage.trim().toLowerCase());
  if (deal.contactCount <= 1 && (deal.amount >= 15000 || isLateStage)) {
    signals.push({
      code: "SINGLE_THREADED",
      severity: isLateStage ? "high" : "medium",
      points: isLateStage ? 18 : 10,
      title: "Single-threaded buyer engagement",
      detail: `Only ${deal.contactCount} active stakeholder linked on a ${deal.currency} ${deal.amount.toLocaleString()} deal.`,
      recommendedAction: "Multi-thread into the Economic Buyer and technical/procurement stakeholders this week.",
    });
  }

  // 4. Stale activity
  if (deal.lastActivityAt) {
    const staleDays = daysBetween(deal.lastActivityAt, ref);
    if (staleDays >= 21) {
      signals.push({
        code: "STALE_ACTIVITY",
        severity: "high",
        points: 20,
        title: `No activity for ${staleDays} days`,
        detail: `Last recorded touchpoint was ${staleDays} days ago.`,
        recommendedAction: "Run an executive re-engagement check or move to Omitted/Closed Lost if unresponsive.",
      });
    } else if (staleDays >= 10) {
      signals.push({
        code: "STALE_ACTIVITY",
        severity: "medium",
        points: 10,
        title: `Quiet for ${staleDays} days`,
        detail: `Activity velocity has slowed (${staleDays} days since last touch).`,
        recommendedAction: "Send value-add follow-up tied to buyer's stated pain and confirm next meeting.",
      });
    }
  } else {
    signals.push({
      code: "STALE_ACTIVITY",
      severity: "medium",
      points: 10,
      title: "No activity timestamp recorded",
      detail: "Unable to verify recent buyer engagement on this deal.",
      recommendedAction: "Log latest call/email touchpoint in Attio.",
    });
  }

  // 5. Next step hygiene
  if (!deal.nextStep || deal.nextStep.trim().length < 4) {
    signals.push({
      code: "MISSING_NEXT_STEP",
      severity: "medium",
      points: 12,
      title: "Missing mutual next step",
      detail: "No concrete buyer-committed next step is recorded on this deal.",
      recommendedAction: "Document the dated next step and owner before the forecast call.",
    });
  } else if (deal.nextStepDueAt) {
    const overdueDays = daysBetween(deal.nextStepDueAt, ref);
    if (overdueDays > 0) {
      signals.push({
        code: "OVERDUE_NEXT_STEP",
        severity: overdueDays >= 7 ? "high" : "medium",
        points: overdueDays >= 7 ? 15 : 8,
        title: `Next step overdue by ${overdueDays}d`,
        detail: `Scheduled for ${deal.nextStepDueAt}: "${deal.nextStep}".`,
        recommendedAction: "Complete or reschedule the overdue milestone with the buyer.",
      });
    }
  }

  // 6. Qualification gap
  const effectiveCategory = deal.managerCategory ?? deal.forecastCategory;
  if (effectiveCategory === "commit" && meddpiccScore < 70) {
    signals.push({
      code: "QUALIFICATION_GAP",
      severity: "high",
      points: 20,
      title: `${config.methodology} score ${meddpiccScore}% is low for Commit`,
      detail: `Commit deals should meet ≥70% ${config.methodology} verification.`,
      recommendedAction: `Verify missing ${config.methodology} pillars (especially Economic Buyer & Paper Process) or move to Best Case.`,
    });
  } else if (isLateStage && meddpiccScore < 50) {
    signals.push({
      code: "QUALIFICATION_GAP",
      severity: "medium",
      points: 12,
      title: `Incomplete ${config.methodology} (${meddpiccScore}%) in ${deal.stage}`,
      detail: `Late-stage deal has fewer than half of ${config.methodology} criteria verified.`,
      recommendedAction: `Complete the Deal Inspection scorecard in Attio to uncover blind spots.`,
    });
  }

  const rawPoints = signals.reduce((sum, s) => sum + s.points, 0);
  const riskScore = Math.min(100, Math.max(0, rawPoints));
  const healthScore = 100 - riskScore;

  const riskLevel: DealRiskAssessment["riskLevel"] =
    riskScore >= 60 ? "critical" : riskScore >= 35 ? "high" : riskScore >= 18 ? "medium" : "low";

  return {
    riskScore,
    healthScore,
    riskLevel,
    meddpiccScore,
    signals: signals.sort((a, b) => b.points - a.points),
  };
}
