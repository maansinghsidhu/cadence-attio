import type { DealScorecard, Methodology } from "./types.js";

export interface MethodologyCriterion {
  key: string;
  shortLabel: string;
  label: string;
  weight: number;
  prompt: string;
  keywords: string[];
}

export const METHODOLOGY_CRITERIA: Record<Methodology, MethodologyCriterion[]> = {
  MEDDPICC: [
    {
      key: "metrics",
      shortLabel: "M",
      label: "Metrics",
      weight: 14,
      prompt: "What quantifiable business impact or ROI is the buyer targeting?",
      keywords: ["roi", "metric", "save", "revenue", "arr", "percent", "%", "cost", "hours", "payback", "kpi"],
    },
    {
      key: "economic_buyer",
      shortLabel: "E",
      label: "Economic Buyer",
      weight: 18,
      prompt: "Who holds budget authority and have we met them directly?",
      keywords: ["cfo", "cro", "vp", "ceo", "cto", "svp", "budget", "sign-off", "approver", "economic buyer"],
    },
    {
      key: "decision_criteria",
      shortLabel: "D",
      label: "Decision Criteria",
      weight: 12,
      prompt: "What technical, security, and commercial criteria will decide the winner?",
      keywords: ["criteria", "soc2", "security", "requirement", "must have", "integration", "api", "sla", "compliance"],
    },
    {
      key: "decision_process",
      shortLabel: "D",
      label: "Decision Process",
      weight: 12,
      prompt: "What are the exact steps, owners, and dates from evaluation to signature?",
      keywords: ["procurement", "legal", "redline", "timeline", "board", "approval", "signature", "pilot", "poc"],
    },
    {
      key: "paper_process",
      shortLabel: "P",
      label: "Paper Process",
      weight: 10,
      prompt: "Are MSA, DPA, infosec review, and vendor onboarding timelines confirmed?",
      keywords: ["msa", "dpa", "infosec", "vendor", "order form", "po ", "purchase order", "contract"],
    },
    {
      key: "identify_pain",
      shortLabel: "I",
      label: "Identify Pain",
      weight: 12,
      prompt: "What urgent business pain makes doing nothing unacceptable?",
      keywords: ["pain", "broken", "manual", "bottleneck", "churn", "missed", "urgent", "failing", "costing"],
    },
    {
      key: "champion",
      shortLabel: "C",
      label: "Champion",
      weight: 14,
      prompt: "Who is actively selling internally on our behalf when we aren't in the room?",
      keywords: ["champion", "advocate", "sponsor", "pushing", "internal", "intro", "coach"],
    },
    {
      key: "competition",
      shortLabel: "C",
      label: "Competition",
      weight: 8,
      prompt: "Who are we competing against (including status quo) and what is our trap?",
      keywords: ["competitor", "salesforce", "hubspot", "clari", "gong", "in-house", "status quo", "vs", "alternative"],
    },
  ],
  SPICED: [
    {
      key: "situation",
      shortLabel: "S",
      label: "Situation",
      weight: 14,
      prompt: "What is the buyer's current stack, team size, and operating context?",
      keywords: ["current", "team", "stack", "using", "seats", "workflow", "setup"],
    },
    {
      key: "pain",
      shortLabel: "P",
      label: "Pain",
      weight: 18,
      prompt: "What specific operational or revenue pain triggered this evaluation?",
      keywords: ["pain", "manual", "broken", "slow", "missed", "friction", "frustrated"],
    },
    {
      key: "impact",
      shortLabel: "I",
      label: "Impact",
      weight: 20,
      prompt: "What measurable business outcome happens if they solve this?",
      keywords: ["impact", "roi", "revenue", "save", "increase", "reduce", "%", "target"],
    },
    {
      key: "critical_event",
      shortLabel: "C",
      label: "Critical Event",
      weight: 18,
      prompt: "What hard deadline or external event creates urgency?",
      keywords: ["deadline", "renewal", "board", "launch", "q1", "q2", "q3", "q4", "audit", "go-live"],
    },
    {
      key: "decision",
      shortLabel: "E",
      label: "Decision Process & Criteria",
      weight: 16,
      prompt: "Who decides, by what criteria, and through what procurement steps?",
      keywords: ["cfo", "vp", "procurement", "legal", "criteria", "security", "approve"],
    },
    {
      key: "champion",
      shortLabel: "D",
      label: "Dedicated Champion",
      weight: 14,
      prompt: "Who owns driving internal consensus and next steps?",
      keywords: ["champion", "sponsor", "owner", "lead", "advocate"],
    },
  ],
  BANT: [
    {
      key: "budget",
      shortLabel: "B",
      label: "Budget",
      weight: 28,
      prompt: "Is budget approved or explicitly allocated for this purchase?",
      keywords: ["budget", "approved", "allocated", "spend", "pricing", "cost", "$"],
    },
    {
      key: "authority",
      shortLabel: "A",
      label: "Authority",
      weight: 28,
      prompt: "Have we engaged the final decision maker?",
      keywords: ["cfo", "cro", "ceo", "vp", "director", "sign", "decision maker"],
    },
    {
      key: "need",
      shortLabel: "N",
      label: "Need",
      weight: 24,
      prompt: "Is there a verified, high-priority business problem we uniquely solve?",
      keywords: ["need", "pain", "problem", "urgent", "priority", "replacing"],
    },
    {
      key: "timeline",
      shortLabel: "T",
      label: "Timeline",
      weight: 20,
      prompt: "Is there a mutually agreed go-live and signature date?",
      keywords: ["timeline", "date", "month", "quarter", "by ", "go-live", "deadline"],
    },
  ],
};

export function getCriteriaForMethodology(methodology: Methodology): MethodologyCriterion[] {
  return METHODOLOGY_CRITERIA[methodology] ?? METHODOLOGY_CRITERIA.MEDDPICC;
}

export function computeScorecardScore(
  scorecard: DealScorecard,
  methodology: Methodology
): number {
  const criteria = getCriteriaForMethodology(methodology);
  const totalWeight = criteria.reduce((sum, c) => sum + c.weight, 0);
  if (totalWeight <= 0) return 0;

  let earned = 0;
  for (const criterion of criteria) {
    const entry = scorecard[criterion.key];
    if (!entry) continue;
    if (entry.status === "verified") {
      earned += criterion.weight;
    } else if (entry.status === "partial") {
      earned += criterion.weight * 0.5;
    }
  }
  return Math.round((earned / totalWeight) * 100);
}
