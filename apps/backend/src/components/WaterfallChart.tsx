import type { WaterfallBridge, WaterfallBucket } from "@cadence/core";

interface BarItem {
  id: string;
  label: string;
  bucket: WaterfallBucket | null;
  value: number;
  start: number;
  end: number;
  tone: "neutral" | "positive" | "negative" | "won";
}

function fmtCompact(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? "-" : "";
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${Math.round(abs / 1_000)}k`;
  return `${sign}$${abs}`;
}

export function WaterfallChart({
  bridge,
  selectedBucket,
  onSelectBucket,
}: {
  bridge: WaterfallBridge;
  selectedBucket: WaterfallBucket | "all";
  onSelectBucket: (bucket: WaterfallBucket | "all") => void;
}) {
  let running = bridge.startingPipeline;
  const bars: BarItem[] = [
    {
      id: "start",
      label: "Start",
      bucket: null,
      value: bridge.startingPipeline,
      start: 0,
      end: bridge.startingPipeline,
      tone: "neutral",
    },
  ];

  const pushPositive = (id: string, label: string, bucket: WaterfallBucket, amount: number) => {
    const start = running;
    running += amount;
    bars.push({ id, label, bucket, value: amount, start, end: running, tone: "positive" });
  };

  const pushNegative = (
    id: string,
    label: string,
    bucket: WaterfallBucket,
    amount: number,
    tone: "negative" | "won" = "negative"
  ) => {
    const start = running;
    running -= amount;
    bars.push({ id, label, bucket, value: -amount, start: running, end: start, tone });
  };

  pushPositive("new", "New", "new", bridge.newPipeline);
  pushPositive("expanded", "Expanded", "expanded", bridge.expanded);
  pushPositive("pulled_in", "Pulled In", "pulled_in", bridge.pulledIn);
  pushNegative("pushed_out", "Pushed Out", "pushed_out", bridge.pushedOut);
  pushNegative("contracted", "Contracted", "contracted", bridge.contracted);
  pushNegative("closed_won", "Closed Won", "closed_won", bridge.closedWon, "won");
  pushNegative("closed_lost", "Closed Lost", "closed_lost", bridge.closedLost);

  bars.push({
    id: "end",
    label: "Ending",
    bucket: null,
    value: bridge.endingPipeline,
    start: 0,
    end: bridge.endingPipeline,
    tone: "neutral",
  });

  const maxVal = Math.max(1, ...bars.map((b) => Math.max(b.start, b.end))) * 1.15;
  const chartHeight = 220;

  const fillClass = (bar: BarItem, active: boolean) => {
    const ring = active ? "ring-2 ring-slate-900 ring-offset-2" : "";
    if (bar.tone === "positive") return `bg-emerald-500 hover:bg-emerald-600 ${ring}`;
    if (bar.tone === "won") return `bg-blue-600 hover:bg-blue-700 ${ring}`;
    if (bar.tone === "negative") return `bg-rose-500 hover:bg-rose-600 ${ring}`;
    return `bg-slate-800 hover:bg-slate-900 ${ring}`;
  };

  return (
    <div className="w-full overflow-x-auto pb-2">
      <div className="min-w-[680px]">
        <div
          className="relative flex items-end justify-between gap-3 border-b border-slate-200 px-2 pt-8"
          style={{ height: `${chartHeight + 48}px` }}
        >
          {bars.map((bar) => {
            const bottomPx = Math.round((Math.min(bar.start, bar.end) / maxVal) * chartHeight);
            const heightPx = Math.max(6, Math.round((Math.abs(bar.end - bar.start) / maxVal) * chartHeight));
            const isSelected = bar.bucket !== null && selectedBucket === bar.bucket;
            const clickable = bar.bucket !== null;

            return (
              <div key={bar.id} className="relative flex flex-1 flex-col items-center h-full justify-end">
                <div
                  className="absolute flex flex-col items-center w-full"
                  style={{ bottom: `${bottomPx}px` }}
                >
                  <span className="mb-1.5 text-xs font-semibold tabular-nums text-slate-700">
                    {bar.bucket && bar.value > 0 ? `+${fmtCompact(bar.value)}` : fmtCompact(bar.value)}
                  </span>
                  <button
                    type="button"
                    disabled={!clickable}
                    onClick={() => {
                      if (!bar.bucket) return;
                      onSelectBucket(selectedBucket === bar.bucket ? "all" : bar.bucket);
                    }}
                    aria-label={`${bar.label}: ${fmtCompact(bar.value)}`}
                    className={`w-full max-w-[62px] rounded-t-md rounded-b-sm transition-all ${fillClass(bar, isSelected)} ${
                      clickable ? "cursor-pointer" : "cursor-default"
                    }`}
                    style={{ height: `${heightPx}px` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
        <div className="mt-2.5 flex justify-between gap-3 px-2">
          {bars.map((bar) => (
            <div key={bar.id} className="flex-1 text-center text-xs font-medium text-slate-600">
              {bar.label}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
