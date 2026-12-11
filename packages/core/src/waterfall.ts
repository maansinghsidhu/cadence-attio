import { isClosedStage, isLostStage, isWonStage } from "./risk.js";
import type {
  DealRecord,
  SnapshotDeal,
  WaterfallBridge,
  WaterfallDealMovement,
} from "./types.js";

/**
 * Returns inclusive [startDate, endDate] YYYY-MM-DD bounds for a period string:
 * Supports "YYYY-Q1".."YYYY-Q4" or "YYYY-MM".
 */
export function getPeriodBounds(period: string): { start: string; end: string } {
  const qMatch = /^(\d{4})-Q([1-4])$/.exec(period.trim());
  if (qMatch) {
    const year = Number(qMatch[1]);
    const quarter = Number(qMatch[2]);
    const startMonth = (quarter - 1) * 3 + 1;
    const endMonth = startMonth + 2;
    const lastDay = new Date(Date.UTC(year, endMonth, 0)).getUTCDate();
    return {
      start: `${year}-${String(startMonth).padStart(2, "0")}-01`,
      end: `${year}-${String(endMonth).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`,
    };
  }
  const mMatch = /^(\d{4})-(\d{2})$/.exec(period.trim());
  if (mMatch) {
    const year = Number(mMatch[1]);
    const month = Number(mMatch[2]);
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return {
      start: `${year}-${String(month).padStart(2, "0")}-01`,
      end: `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`,
    };
  }
  return { start: "2000-01-01", end: "2099-12-31" };
}

export function isDateInPeriod(isoDate: string, period: string): boolean {
  const { start, end } = getPeriodBounds(period);
  const d = isoDate.slice(0, 10);
  return d >= start && d <= end;
}

function isOpenInPeriod(
  deal: { stage: string; closeDate: string; forecastCategory: string },
  period: string
): boolean {
  if (deal.forecastCategory === "omitted") return false;
  if (isClosedStage(deal.stage)) return false;
  return isDateInPeriod(deal.closeDate, period);
}

/**
 * Computes an exact, reconciled Pipeline Waterfall Bridge between a baseline snapshot
 * and the current pipeline state for a target fiscal period.
 *
 * Accounting Invariant:
 *   startingPipeline + newPipeline + expanded + pulledIn
 *   - pushedOut - contracted - closedWon - closedLost === endingPipeline
 */
export function computePipelineWaterfall(params: {
  period: string;
  baselineLabel: string;
  baselineTakenAt: string;
  baselineDeals: SnapshotDeal[];
  currentLabel?: string;
  currentDeals: DealRecord[];
}): WaterfallBridge {
  const { period, baselineLabel, baselineTakenAt, baselineDeals, currentDeals } = params;
  const currentLabel = params.currentLabel ?? "Current Live Pipeline";

  const baseMap = new Map<string, SnapshotDeal>();
  for (const d of baselineDeals) {
    baseMap.set(d.attioDealId, d);
  }
  const currMap = new Map<string, DealRecord>();
  for (const d of currentDeals) {
    currMap.set(d.attioDealId, d);
  }

  let startingPipeline = 0;
  let newPipeline = 0;
  let expanded = 0;
  let pulledIn = 0;
  let pushedOut = 0;
  let contracted = 0;
  let closedWon = 0;
  let closedLost = 0;
  let endingPipeline = 0;

  const movements: WaterfallDealMovement[] = [];
  const allIds = new Set<string>([...baseMap.keys(), ...currMap.keys()]);

  for (const id of allIds) {
    const prev = baseMap.get(id);
    const curr = currMap.get(id);

    const prevOpenInPeriod = prev ? isOpenInPeriod(prev, period) : false;
    const currOpenInPeriod = curr ? isOpenInPeriod(curr, period) : false;

    if (prevOpenInPeriod && prev) {
      startingPipeline += prev.amount;
    }
    if (currOpenInPeriod && curr) {
      endingPipeline += curr.amount;
    }

    // Case 1: Was open in period at baseline, still open in period now -> check expansion/contraction
    if (prevOpenInPeriod && prev && currOpenInPeriod && curr) {
      const diff = curr.amount - prev.amount;
      if (diff > 0) {
        expanded += diff;
        movements.push({
          attioDealId: id,
          dealName: curr.dealName,
          companyName: curr.companyName,
          ownerName: curr.ownerName,
          bucket: "expanded",
          deltaAmount: diff,
          previousAmount: prev.amount,
          currentAmount: curr.amount,
          previousStage: prev.stage,
          currentStage: curr.stage,
          previousCloseDate: prev.closeDate,
          currentCloseDate: curr.closeDate,
        });
      } else if (diff < 0) {
        const absDiff = Math.abs(diff);
        contracted += absDiff;
        movements.push({
          attioDealId: id,
          dealName: curr.dealName,
          companyName: curr.companyName,
          ownerName: curr.ownerName,
          bucket: "contracted",
          deltaAmount: -absDiff,
          previousAmount: prev.amount,
          currentAmount: curr.amount,
          previousStage: prev.stage,
          currentStage: curr.stage,
          previousCloseDate: prev.closeDate,
          currentCloseDate: curr.closeDate,
        });
      }
      continue;
    }

    // Case 2: Was NOT open in period at baseline, IS open in period now -> New vs Pulled In
    if (!prevOpenInPeriod && currOpenInPeriod && curr) {
      if (!prev) {
        newPipeline += curr.amount;
        movements.push({
          attioDealId: id,
          dealName: curr.dealName,
          companyName: curr.companyName,
          ownerName: curr.ownerName,
          bucket: "new",
          deltaAmount: curr.amount,
          previousAmount: 0,
          currentAmount: curr.amount,
          previousStage: null,
          currentStage: curr.stage,
          previousCloseDate: null,
          currentCloseDate: curr.closeDate,
        });
      } else {
        pulledIn += curr.amount;
        movements.push({
          attioDealId: id,
          dealName: curr.dealName,
          companyName: curr.companyName,
          ownerName: curr.ownerName,
          bucket: "pulled_in",
          deltaAmount: curr.amount,
          previousAmount: prev.amount,
          currentAmount: curr.amount,
          previousStage: prev.stage,
          currentStage: curr.stage,
          previousCloseDate: prev.closeDate,
          currentCloseDate: curr.closeDate,
        });
      }
      continue;
    }

    // Case 3: Was open in period at baseline, NO LONGER open in period now -> Won / Lost / Pushed Out
    if (prevOpenInPeriod && prev && !currOpenInPeriod) {
      if (curr && isWonStage(curr.stage)) {
        closedWon += prev.amount;
        movements.push({
          attioDealId: id,
          dealName: curr.dealName,
          companyName: curr.companyName,
          ownerName: curr.ownerName,
          bucket: "closed_won",
          deltaAmount: -prev.amount,
          previousAmount: prev.amount,
          currentAmount: curr.amount,
          previousStage: prev.stage,
          currentStage: curr.stage,
          previousCloseDate: prev.closeDate,
          currentCloseDate: curr.closeDate,
        });
      } else if (!curr || isLostStage(curr.stage) || curr.forecastCategory === "omitted") {
        closedLost += prev.amount;
        movements.push({
          attioDealId: id,
          dealName: curr?.dealName ?? prev.dealName,
          companyName: curr?.companyName ?? prev.companyName,
          ownerName: curr?.ownerName ?? prev.ownerName,
          bucket: "closed_lost",
          deltaAmount: -prev.amount,
          previousAmount: prev.amount,
          currentAmount: curr?.amount ?? 0,
          previousStage: prev.stage,
          currentStage: curr?.stage ?? "Removed",
          previousCloseDate: prev.closeDate,
          currentCloseDate: curr?.closeDate ?? null,
        });
      } else {
        // Still open, but close date moved outside the target period
        pushedOut += prev.amount;
        movements.push({
          attioDealId: id,
          dealName: curr.dealName,
          companyName: curr.companyName,
          ownerName: curr.ownerName,
          bucket: "pushed_out",
          deltaAmount: -prev.amount,
          previousAmount: prev.amount,
          currentAmount: curr.amount,
          previousStage: prev.stage,
          currentStage: curr.stage,
          previousCloseDate: prev.closeDate,
          currentCloseDate: curr.closeDate,
        });
      }
    }
  }

  const expectedEnding =
    startingPipeline +
    newPipeline +
    expanded +
    pulledIn -
    pushedOut -
    contracted -
    closedWon -
    closedLost;

  const reconciled = Math.abs(expectedEnding - endingPipeline) < 0.01;

  movements.sort((a, b) => Math.abs(b.deltaAmount) - Math.abs(a.deltaAmount));

  return {
    period,
    baselineLabel,
    baselineTakenAt,
    currentLabel,
    startingPipeline: Math.round(startingPipeline),
    newPipeline: Math.round(newPipeline),
    expanded: Math.round(expanded),
    pulledIn: Math.round(pulledIn),
    pushedOut: Math.round(pushedOut),
    contracted: Math.round(contracted),
    closedWon: Math.round(closedWon),
    closedLost: Math.round(closedLost),
    endingPipeline: Math.round(endingPipeline),
    netChange: Math.round(endingPipeline - startingPipeline),
    reconciled,
    movements,
  };
}
