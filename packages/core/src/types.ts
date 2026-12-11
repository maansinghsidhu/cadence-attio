import { z } from "zod";

export const ForecastCategorySchema = z.enum([
  "commit",
  "most_likely",
  "best_case",
  "upside",
  "pipeline",
  "omitted",
]);
export type ForecastCategory = z.infer<typeof ForecastCategorySchema>;

export const MethodologySchema = z.enum(["MEDDPICC", "SPICED", "BANT"]);
export type Methodology = z.infer<typeof MethodologySchema>;

export const PlanTierSchema = z.enum(["free", "growth", "scale"]);
export type PlanTier = z.infer<typeof PlanTierSchema>;

export const CriterionStatusSchema = z.enum(["missing", "partial", "verified"]);
export type CriterionStatus = z.infer<typeof CriterionStatusSchema>;

export const ScorecardEntrySchema = z.object({
  status: CriterionStatusSchema.default("missing"),
  evidence: z.string().max(1000).default(""),
  updatedAt: z.string().optional(),
});
export type ScorecardEntry = z.infer<typeof ScorecardEntrySchema>;

export type DealScorecard = Record<string, ScorecardEntry>;

export const DealRecordSchema = z.object({
  id: z.string(),
  attioDealId: z.string(),
  dealName: z.string().min(1),
  companyName: z.string().default(""),
  ownerId: z.string().default("unassigned"),
  ownerName: z.string().default("Unassigned"),
  stage: z.string().default("Discovery"),
  amount: z.number().min(0),
  currency: z.string().default("USD"),
  closeDate: z.string(), // YYYY-MM-DD
  initialCloseDate: z.string(), // YYYY-MM-DD
  slipCount: z.number().int().min(0).default(0),
  daysInStage: z.number().int().min(0).default(0),
  contactCount: z.number().int().min(0).default(1),
  lastActivityAt: z.string().nullable().default(null),
  nextStep: z.string().default(""),
  nextStepDueAt: z.string().nullable().default(null),
  forecastCategory: ForecastCategorySchema.default("pipeline"),
  managerCategory: ForecastCategorySchema.nullable().default(null),
  scorecard: z.record(z.string(), ScorecardEntrySchema).default({}),
  notesExcerpt: z.string().default(""),
});
export type DealRecord = z.infer<typeof DealRecordSchema>;

export interface RepQuota {
  repId: string;
  repName: string;
  repEmail: string;
  period: string;
  quotaAmount: number;
  managerOverrideAmount: number | null;
  commitLockedAt: string | null;
}

export interface RiskSignal {
  code:
    | "CLOSE_DATE_SLIP"
    | "STAGE_AGING_BREACH"
    | "SINGLE_THREADED"
    | "STALE_ACTIVITY"
    | "MISSING_NEXT_STEP"
    | "OVERDUE_NEXT_STEP"
    | "QUALIFICATION_GAP";
  severity: "low" | "medium" | "high" | "critical";
  points: number;
  title: string;
  detail: string;
  recommendedAction: string;
}

export interface DealRiskAssessment {
  riskScore: number; // 0 (healthy) to 100 (critical risk)
  healthScore: number; // 100 - riskScore
  riskLevel: "low" | "medium" | "high" | "critical";
  meddpiccScore: number; // 0 to 100
  signals: RiskSignal[];
}

export interface EnrichedDeal extends DealRecord {
  riskScore: number;
  healthScore: number;
  riskLevel: "low" | "medium" | "high" | "critical";
  meddpiccScore: number;
  signals: RiskSignal[];
  weightedAmount: number;
  aiAdjustedAmount: number;
}

export interface RepRollup {
  repId: string;
  repName: string;
  repEmail: string;
  quota: number;
  closedWon: number;
  commit: number;
  mostLikely: number;
  bestCase: number;
  upside: number;
  openPipeline: number;
  weightedPipeline: number;
  aiAdjustedForecast: number;
  managerOverride: number | null;
  effectiveCommit: number;
  attainmentPct: number;
  projectedAttainmentPct: number;
  gapToQuota: number;
  coverageRatio: number;
  avgRiskScore: number;
  avgMeddpiccScore: number;
  dealCount: number;
  atRiskCount: number;
  commitLockedAt: string | null;
}

export interface ForecastRollup {
  period: string;
  currency: string;
  totalQuota: number;
  closedWon: number;
  commit: number;
  mostLikely: number;
  bestCase: number;
  upside: number;
  openPipeline: number;
  weightedPipeline: number;
  aiAdjustedForecast: number;
  managerCommit: number;
  attainmentPct: number;
  projectedAttainmentPct: number;
  gapToQuota: number;
  coverageRatio: number;
  avgRiskScore: number;
  avgMeddpiccScore: number;
  openDealCount: number;
  atRiskDealCount: number;
  reps: RepRollup[];
}

export type WaterfallBucket =
  | "new"
  | "expanded"
  | "pulled_in"
  | "pushed_out"
  | "contracted"
  | "closed_won"
  | "closed_lost";

export interface WaterfallDealMovement {
  attioDealId: string;
  dealName: string;
  companyName: string;
  ownerName: string;
  bucket: WaterfallBucket;
  deltaAmount: number;
  previousAmount: number;
  currentAmount: number;
  previousStage: string | null;
  currentStage: string | null;
  previousCloseDate: string | null;
  currentCloseDate: string | null;
}

export interface WaterfallBridge {
  period: string;
  baselineLabel: string;
  baselineTakenAt: string;
  currentLabel: string;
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
  reconciled: boolean;
  movements: WaterfallDealMovement[];
}

export interface SnapshotDeal {
  attioDealId: string;
  dealName: string;
  companyName: string;
  ownerId: string;
  ownerName: string;
  stage: string;
  amount: number;
  closeDate: string;
  forecastCategory: ForecastCategory;
}

export interface DealInspectionBrief {
  dealId: string;
  summary: string;
  confidenceVerdict: "strong" | "watch" | "at_risk";
  extractedCriteria: Array<{
    key: string;
    label: string;
    suggestedStatus: CriterionStatus;
    evidenceSnippet: string;
  }>;
  blindSpots: string[];
  nextBestAction: string;
  generatedBy: "ai" | "deterministic";
  generatedAt: string;
}

export interface ExecutiveForecastBrief {
  period: string;
  headline: string;
  commitVerdict: string;
  topRisks: string[];
  topOpportunities: string[];
  coachingPriorities: string[];
  generatedBy: "ai" | "deterministic";
  generatedAt: string;
}

export interface PlanLimits {
  plan: PlanTier;
  label: string;
  monthlyPriceUsd: number;
  maxReps: number;
  maxActiveDeals: number;
  maxSnapshots: number;
  aiInspectionEnabled: boolean;
  workflowBlocksEnabled: boolean;
  managerOverridesEnabled: boolean;
  boardExportEnabled: boolean;
}
