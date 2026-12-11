import { describe, expect, it } from "vitest";
import {
  assessDealRisk,
  checkFeatureEntitlement,
  computeForecastRollup,
  computePipelineWaterfall,
  computeScorecardScore,
  enrichDeal,
  generateExecutiveForecastBrief,
  inspectDealDeterministic,
  type DealRecord,
  type RepQuota,
  type SnapshotDeal,
} from "./index.js";

const REF_DATE = new Date("2026-12-11T00:00:00Z");

function makeDeal(overrides: Partial<DealRecord> = {}): DealRecord {
  return {
    id: "d1",
    attioDealId: "attio-d1",
    dealName: "Acme Enterprise Rollout",
    companyName: "Acme Corp",
    ownerId: "rep-1",
    ownerName: "Maya Chen",
    stage: "Negotiation",
    amount: 120000,
    currency: "USD",
    closeDate: "2026-12-20",
    initialCloseDate: "2026-12-20",
    slipCount: 0,
    daysInStage: 8,
    contactCount: 4,
    lastActivityAt: "2026-12-09T12:00:00Z",
    nextStep: "Final MSA review with legal",
    nextStepDueAt: "2026-12-15",
    forecastCategory: "commit",
    managerCategory: null,
    scorecard: {
      metrics: { status: "verified", evidence: "Target 30% RevOps time savings" },
      economic_buyer: { status: "verified", evidence: "VP Finance approved budget" },
      decision_criteria: { status: "verified", evidence: "SOC2 + native Attio SDK" },
      decision_process: { status: "verified", evidence: "Legal review ends Dec 15" },
      paper_process: { status: "partial", evidence: "MSA sent to procurement" },
      identify_pain: { status: "verified", evidence: "Manual spreadsheet forecast breaks weekly" },
      champion: { status: "verified", evidence: "Head of RevOps sponsoring rollout" },
      competition: { status: "verified", evidence: "Status quo spreadsheets" },
    },
    notesExcerpt:
      "VP Finance confirmed budget sign-off. Legal redlines on MSA due Dec 15. Targeting 30% forecast accuracy improvement.",
    ...overrides,
  };
}

describe("@cadence/core", () => {
  it("computes weighted MEDDPICC and SPICED scorecard scores accurately", () => {
    const deal = makeDeal();
    const score = computeScorecardScore(deal.scorecard, "MEDDPICC");
    // All verified except paper_process (weight 10) at partial (5/10) => 95/100
    expect(score).toBe(95);

    const emptyScore = computeScorecardScore({}, "BANT");
    expect(emptyScore).toBe(0);
  });

  it("flags multi-signal deal risks deterministically", () => {
    const healthy = assessDealRisk(makeDeal(), {
      methodology: "MEDDPICC",
      referenceDate: REF_DATE,
    });
    expect(healthy.riskLevel).toBe("low");
    expect(healthy.riskScore).toBe(0);

    const risky = assessDealRisk(
      makeDeal({
        slipCount: 2,
        daysInStage: 28,
        contactCount: 1,
        lastActivityAt: "2026-11-10T00:00:00Z",
        nextStep: "",
        scorecard: {},
        forecastCategory: "commit",
      }),
      { methodology: "MEDDPICC", referenceDate: REF_DATE }
    );
    expect(risky.riskLevel).toBe("critical");
    expect(risky.riskScore).toBeGreaterThanOrEqual(80);
    expect(risky.signals.map((s) => s.code)).toContain("CLOSE_DATE_SLIP");
    expect(risky.signals.map((s) => s.code)).toContain("SINGLE_THREADED");
    expect(risky.signals.map((s) => s.code)).toContain("QUALIFICATION_GAP");
  });

  it("reconciles pipeline waterfall accounting identity across all movement buckets", () => {
    const baseline: SnapshotDeal[] = [
      {
        attioDealId: "a",
        dealName: "Expanded Deal",
        companyName: "Alpha",
        ownerId: "rep-1",
        ownerName: "Maya",
        stage: "Proposal",
        amount: 50000,
        closeDate: "2026-11-20",
        forecastCategory: "best_case",
      },
      {
        attioDealId: "b",
        dealName: "Contracted Deal",
        companyName: "Beta",
        ownerId: "rep-1",
        ownerName: "Maya",
        stage: "Negotiation",
        amount: 80000,
        closeDate: "2026-12-10",
        forecastCategory: "commit",
      },
      {
        attioDealId: "c",
        dealName: "Pushed Deal",
        companyName: "Gamma",
        ownerId: "rep-2",
        ownerName: "Liam",
        stage: "Discovery",
        amount: 60000,
        closeDate: "2026-12-18",
        forecastCategory: "pipeline",
      },
      {
        attioDealId: "d",
        dealName: "Won Deal",
        companyName: "Delta",
        ownerId: "rep-1",
        ownerName: "Maya",
        stage: "Negotiation",
        amount: 90000,
        closeDate: "2026-11-15",
        forecastCategory: "commit",
      },
      {
        attioDealId: "e",
        dealName: "Lost Deal",
        companyName: "Epsilon",
        ownerId: "rep-2",
        ownerName: "Liam",
        stage: "Proposal",
        amount: 40000,
        closeDate: "2026-11-25",
        forecastCategory: "upside",
      },
      {
        attioDealId: "f",
        dealName: "Pulled In Deal",
        companyName: "Zeta",
        ownerId: "rep-2",
        ownerName: "Liam",
        stage: "Qualification",
        amount: 70000,
        closeDate: "2027-01-20", // outside Q4 at baseline
        forecastCategory: "pipeline",
      },
    ];

    const current: DealRecord[] = [
      makeDeal({ attioDealId: "a", dealName: "Expanded Deal", amount: 65000, stage: "Negotiation", closeDate: "2026-12-15" }),
      makeDeal({ attioDealId: "b", dealName: "Contracted Deal", amount: 60000, stage: "Negotiation", closeDate: "2026-12-12" }),
      makeDeal({ attioDealId: "c", dealName: "Pushed Deal", amount: 60000, stage: "Discovery", closeDate: "2027-02-01" }),
      makeDeal({ attioDealId: "d", dealName: "Won Deal", amount: 90000, stage: "Closed Won", closeDate: "2026-11-18" }),
      makeDeal({ attioDealId: "e", dealName: "Lost Deal", amount: 40000, stage: "Closed Lost", closeDate: "2026-11-28" }),
      makeDeal({ attioDealId: "f", dealName: "Pulled In Deal", amount: 70000, stage: "Proposal", closeDate: "2026-12-22" }),
      makeDeal({ attioDealId: "g", dealName: "Brand New Deal", amount: 45000, stage: "Discovery", closeDate: "2026-12-28" }),
    ];

    const bridge = computePipelineWaterfall({
      period: "2026-Q4",
      baselineLabel: "Nov 1 Snapshot",
      baselineTakenAt: "2026-11-01T07:00:00Z",
      baselineDeals: baseline,
      currentDeals: current,
    });

    expect(bridge.reconciled).toBe(true);
    expect(bridge.startingPipeline).toBe(320000);
    expect(bridge.newPipeline).toBe(45000);
    expect(bridge.expanded).toBe(15000);
    expect(bridge.pulledIn).toBe(70000);
    expect(bridge.pushedOut).toBe(60000);
    expect(bridge.contracted).toBe(20000);
    expect(bridge.closedWon).toBe(90000);
    expect(bridge.closedLost).toBe(40000);
    expect(bridge.endingPipeline).toBe(240000);
    expect(
      bridge.startingPipeline +
        bridge.newPipeline +
        bridge.expanded +
        bridge.pulledIn -
        bridge.pushedOut -
        bridge.contracted -
        bridge.closedWon -
        bridge.closedLost
    ).toBe(bridge.endingPipeline);
  });

  it("computes forecast rollups, manager overrides, and executive briefs", () => {
    const deals: DealRecord[] = [
      makeDeal({ attioDealId: "w1", stage: "Closed Won", amount: 150000, ownerId: "rep-1", ownerName: "Maya Chen" }),
      makeDeal({ attioDealId: "o1", stage: "Negotiation", amount: 120000, forecastCategory: "commit", ownerId: "rep-1", ownerName: "Maya Chen" }),
      makeDeal({ attioDealId: "o2", stage: "Proposal", amount: 80000, forecastCategory: "best_case", ownerId: "rep-2", ownerName: "Liam Park" }),
    ];
    const quotas: RepQuota[] = [
      { repId: "rep-1", repName: "Maya Chen", repEmail: "maya@acme.io", period: "2026-Q4", quotaAmount: 300000, managerOverrideAmount: 260000, commitLockedAt: null },
      { repId: "rep-2", repName: "Liam Park", repEmail: "liam@acme.io", period: "2026-Q4", quotaAmount: 200000, managerOverrideAmount: null, commitLockedAt: null },
    ];

    const { rollup, enrichedDeals } = computeForecastRollup(deals, quotas, {
      period: "2026-Q4",
      methodology: "MEDDPICC",
      referenceDate: REF_DATE,
    });

    expect(rollup.totalQuota).toBe(500000);
    expect(rollup.closedWon).toBe(150000);
    expect(rollup.commit).toBe(120000);
    expect(rollup.managerCommit).toBe(260000); // Maya override 260k + Liam 0 commit
    expect(rollup.attainmentPct).toBe(30);

    const dealBrief = inspectDealDeterministic(
      enrichDeal(deals[1], { period: "2026-Q4", methodology: "MEDDPICC", referenceDate: REF_DATE }),
      "MEDDPICC"
    );
    expect(dealBrief.confidenceVerdict).toBe("strong");

    const execBrief = generateExecutiveForecastBrief({ rollup, waterfall: null, deals: enrichedDeals });
    expect(execBrief.headline).toContain("2026-Q4");
  });

  it("enforces server-side plan entitlements", () => {
    expect(checkFeatureEntitlement("free", "managerOverrides").allowed).toBe(false);
    expect(checkFeatureEntitlement("growth", "managerOverrides").allowed).toBe(true);
    expect(checkFeatureEntitlement("scale", "boardExport").allowed).toBe(true);
  });
});
