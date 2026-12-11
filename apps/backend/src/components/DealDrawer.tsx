import type {
  CriterionStatus,
  DealInspectionBrief,
  DealScorecard,
  EnrichedDeal,
  ForecastCategory,
  Methodology,
} from "@cadence/core";
import { AlertTriangle, CheckCircle2, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { fetchDealDetail, inspectDeal, updateDeal, type MethodologyCriterionMeta } from "../api";

const CATEGORIES: Array<{ value: ForecastCategory; label: string }> = [
  { value: "commit", label: "Commit" },
  { value: "most_likely", label: "Most Likely" },
  { value: "best_case", label: "Best Case" },
  { value: "upside", label: "Upside" },
  { value: "pipeline", label: "Pipeline" },
  { value: "omitted", label: "Omitted" },
];

const STATUS_CYCLE: CriterionStatus[] = ["missing", "partial", "verified"];

export function DealDrawer({
  deal,
  methodology,
  criteria,
  canManagerOverride,
  onClose,
  onDealUpdated,
}: {
  deal: EnrichedDeal;
  methodology: Methodology;
  criteria: MethodologyCriterionMeta[];
  canManagerOverride: boolean;
  onClose: () => void;
  onDealUpdated: () => Promise<void>;
}) {
  const [category, setCategory] = useState<ForecastCategory>(deal.forecastCategory);
  const [managerCategory, setManagerCategory] = useState<string>(deal.managerCategory ?? "");
  const [closeDate, setCloseDate] = useState(deal.closeDate);
  const [nextStep, setNextStep] = useState(deal.nextStep);
  const [scorecard, setScorecard] = useState<DealScorecard>(deal.scorecard);
  const [saving, setSaving] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const [brief, setBrief] = useState<DealInspectionBrief | null>(null);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    closeBtnRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  useEffect(() => {
    let active = true;
    void fetchDealDetail(deal.attioDealId)
      .then((res) => {
        if (active && res.aiBrief) {
          setBrief(res.aiBrief);
        }
      })
      .catch(() => {
        // Non-blocking: drawer already has enriched deal state
      });
    return () => {
      active = false;
    };
  }, [deal.attioDealId]);

  const handleSave = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      await updateDeal(deal.attioDealId, {
        forecastCategory: category,
        managerCategory: canManagerOverride
          ? ((managerCategory || null) as ForecastCategory | null)
          : undefined,
        closeDate,
        nextStep,
        scorecard,
      });
      await onDealUpdated();
      setFeedback({ type: "success", text: "Deal forecast & scorecard saved." });
    } catch (err) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to save changes",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleRunInspection = async () => {
    setInspecting(true);
    setFeedback(null);
    try {
      const res = await inspectDeal(deal.attioDealId);
      setBrief(res.brief);
    } catch (err) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to run deal inspection",
      });
    } finally {
      setInspecting(false);
    }
  };

  const cycleStatus = (key: string) => {
    const current = scorecard[key]?.status ?? "missing";
    const next = STATUS_CYCLE[(STATUS_CYCLE.indexOf(current) + 1) % STATUS_CYCLE.length];
    setScorecard((prev) => ({
      ...prev,
      [key]: {
        status: next,
        evidence: prev[key]?.evidence ?? "",
        updatedAt: new Date().toISOString(),
      },
    }));
  };

  const updateEvidence = (key: string, evidence: string) => {
    setScorecard((prev) => ({
      ...prev,
      [key]: {
        status: prev[key]?.status ?? (evidence.trim() ? "partial" : "missing"),
        evidence,
        updatedAt: new Date().toISOString(),
      },
    }));
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/35 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label={`Inspect ${deal.dealName}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl border-l border-slate-200">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold text-slate-900">{deal.dealName}</h2>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700 whitespace-nowrap">
                {deal.stage}
              </span>
            </div>
            <p className="mt-0.5 text-sm text-slate-500">
              {deal.companyName || "Account"} · Owner: {deal.ownerName} ·{" "}
              <span className="font-semibold text-slate-800 tabular-nums">
                {deal.currency} {deal.amount.toLocaleString()}
              </span>
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close drawer"
            className="rounded-lg p-2.5 sm:p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {feedback && (
            <div
              className={`rounded-lg border px-3.5 py-2.5 text-sm ${
                feedback.type === "success"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-rose-200 bg-rose-50 text-rose-800"
              }`}
            >
              {feedback.text}
            </div>
          )}

          {/* Top metrics */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-xl border border-slate-200 p-3">
              <div className="text-xs font-medium text-slate-500">Deal Health</div>
              <div className="mt-1 text-lg sm:text-xl font-semibold tabular-nums text-slate-900">
                {deal.healthScore}
                <span className="text-xs font-normal text-slate-400">/100</span>
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 p-3">
              <div className="text-xs font-medium text-slate-500">{methodology} Score</div>
              <div className="mt-1 text-lg sm:text-xl font-semibold tabular-nums text-slate-900">
                {deal.meddpiccScore}%
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 p-3">
              <div className="text-xs font-medium text-slate-500">AI-Adjusted</div>
              <div className="mt-1 text-lg sm:text-xl font-semibold tabular-nums text-slate-900 truncate">
                ${deal.aiAdjustedAmount.toLocaleString()}
              </div>
            </div>
          </div>

          {/* Grounded AI Inspector */}
          <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-blue-600" />
                <span className="text-sm font-semibold text-slate-900">Grounded Deal Inspector</span>
              </div>
              <button
                type="button"
                disabled={inspecting}
                onClick={handleRunInspection}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {inspecting ? "Analyzing..." : "Run Deal Inspection"}
              </button>
            </div>
            {brief ? (
              <div className="mt-3 space-y-2 text-sm text-slate-700">
                <p>{brief.summary}</p>
                <div className="rounded-lg bg-white border border-blue-100 p-2.5 text-xs">
                  <span className="font-semibold text-blue-800">Next Best Action: </span>
                  {brief.nextBestAction}
                </div>
                {brief.blindSpots.length > 0 && (
                  <ul className="list-disc pl-4 text-xs text-slate-600 space-y-1">
                    {brief.blindSpots.map((spot, idx) => (
                      <li key={idx}>{spot}</li>
                    ))}
                  </ul>
                )}
              </div>
            ) : (
              <p className="mt-2 text-xs text-slate-600">
                Extract {methodology} evidence from Attio notes, verify blind spots, and generate a forecast-call recommendation.
              </p>
            )}
          </div>

          {/* Forecast Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="drawer-rep-category" className="block text-xs font-medium text-slate-600 mb-1">
                Rep Forecast Category
              </label>
              <select
                id="drawer-rep-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as ForecastCategory)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
              >
                {CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="drawer-mgr-override" className="block text-xs font-medium text-slate-600 mb-1">
                Manager Override {!canManagerOverride && "(Growth+)"}
              </label>
              <select
                id="drawer-mgr-override"
                value={managerCategory}
                disabled={!canManagerOverride}
                onChange={(e) => setManagerCategory(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 disabled:bg-slate-100 disabled:text-slate-400 focus:border-blue-500 focus:outline-none"
              >
                <option value="">No Override (Use Rep)</option>
                {CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="drawer-close-date" className="block text-xs font-medium text-slate-600 mb-1">
                Close Date (Slipped {deal.slipCount}×)
              </label>
              <input
                id="drawer-close-date"
                type="date"
                value={closeDate}
                onChange={(e) => setCloseDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="drawer-next-step" className="block text-xs font-medium text-slate-600 mb-1">
                Mutual Next Step
              </label>
              <input
                id="drawer-next-step"
                type="text"
                value={nextStep}
                placeholder="e.g. Legal redline call Dec 15"
                onChange={(e) => setNextStep(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Risk Signals */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
              Deterministic Risk Signals ({deal.signals.length})
            </h3>
            {deal.signals.length === 0 ? (
              <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                No hygiene, slippage, or qualification risks detected.
              </div>
            ) : (
              <div className="space-y-2">
                {deal.signals.map((sig) => (
                  <div
                    key={sig.code}
                    className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-xs"
                  >
                    <div className="flex items-center justify-between font-semibold text-amber-950">
                      <span className="inline-flex items-center gap-1.5">
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                        {sig.title}
                      </span>
                      <span className="rounded bg-amber-200/80 px-1.5 py-0.5 text-[10px] uppercase">
                        +{sig.points} risk
                      </span>
                    </div>
                    <p className="mt-1 text-amber-900/80">{sig.detail}</p>
                    <p className="mt-1 font-medium text-slate-800">Action: {sig.recommendedAction}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Interactive Scorecard */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
              {methodology} Qualification Scorecard (Click badge to cycle status)
            </h3>
            <div className="space-y-2.5">
              {criteria.map((c) => {
                const entry = scorecard[c.key] ?? { status: "missing" as CriterionStatus, evidence: "" };
                const badgeClass =
                  entry.status === "verified"
                    ? "bg-emerald-100 text-emerald-800 border-emerald-200"
                    : entry.status === "partial"
                      ? "bg-amber-100 text-amber-800 border-amber-200"
                      : "bg-slate-100 text-slate-600 border-slate-200";
                return (
                  <div key={c.key} className="rounded-lg border border-slate-200 p-3">
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <span className="text-sm font-medium text-slate-900">
                        <span className="mr-1.5 inline-flex h-5 w-5 items-center justify-center rounded bg-slate-900 text-[11px] font-bold text-white">
                          {c.shortLabel}
                        </span>
                        {c.label}
                        <span className="ml-1.5 text-xs text-slate-400">({c.weight}%)</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => cycleStatus(c.key)}
                        className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide cursor-pointer ${badgeClass}`}
                      >
                        {entry.status}
                      </button>
                    </div>
                    <input
                      type="text"
                      aria-label={`${c.label} evidence`}
                      value={entry.evidence}
                      placeholder={c.prompt}
                      onChange={(e) => updateEvidence(c.key, e.target.value)}
                      className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-2 sm:py-1.5 text-xs text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none"
                    />
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-6 py-3.5">
          <div className="text-xs font-medium">
            {feedback && (
              <span className={feedback.type === "success" ? "text-emerald-700" : "text-rose-700"}>
                {feedback.text}
              </span>
            )}
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Close
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {saving ? "Saving..." : "Save Changes"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
