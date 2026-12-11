import type { Methodology, WaterfallBucket } from "@cadence/core";
import {
  AlertTriangle,
  BarChart3,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Layers,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ApiError,
  captureSnapshot,
  connectAttioWorkspace,
  downloadForecastCsv,
  fetchForecast,
  getStoredToken,
  initDemoSession,
  saveRepQuota,
  startBillingCheckout,
  updateWorkspaceSettings,
  type ForecastResponse,
} from "./api";
import { DealDrawer } from "./components/DealDrawer";
import { WaterfallChart } from "./components/WaterfallChart";

type TabId = "forecast" | "waterfall" | "inspection" | "settings";

function fmtMoney(amount: number, currency = "USD"): string {
  const symbol = currency === "EUR" ? "€" : currency === "GBP" ? "£" : "$";
  const sign = amount < 0 ? "-" : "";
  return `${sign}${symbol}${Math.round(Math.abs(amount)).toLocaleString()}`;
}

export function App() {
  const [activeTab, setActiveTab] = useState<TabId>("forecast");
  const [period, setPeriod] = useState("2026-Q4");
  const [snapshotId, setSnapshotId] = useState<string | undefined>(undefined);
  const [data, setData] = useState<ForecastResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Deal inspection filters & drawer
  const [search, setSearch] = useState("");
  const [riskFilter, setRiskFilter] = useState<"all" | "at_risk" | "healthy">("all");
  const [selectedDealId, setSelectedDealId] = useState<string | null>(null);
  const selectedDeal = useMemo(
    () => (selectedDealId && data ? data.deals.find((d) => d.attioDealId === selectedDealId) ?? null : null),
    [selectedDealId, data]
  );
  const [selectedBucket, setSelectedBucket] = useState<WaterfallBucket | "all">("all");

  // Snapshot modal / inline state
  const [snapLabel, setSnapLabel] = useState("");
  const [capturingSnap, setCapturingSnap] = useState(false);

  // Settings & Connect Attio state
  const [attioWsId, setAttioWsId] = useState("");
  const [attioWsName, setAttioWsName] = useState("");
  const [attioToken, setAttioToken] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [issuedApiKey, setIssuedApiKey] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = (type: "success" | "error", text: string) => {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ type, text });
    toastTimerRef.current = window.setTimeout(() => setToast(null), 4500);
  };

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (!getStoredToken()) {
        await initDemoSession();
      }
      const res = await fetchForecast(period, snapshotId);
      setData(res);
    } catch (err) {
      // Only fall back to demo session on 401 Unauthorized (expired/invalid token), never on 500/network glitches
      if (err instanceof ApiError && err.status === 401) {
        try {
          await initDemoSession();
          const res = await fetchForecast(period, snapshotId);
          setData(res);
          return;
        } catch (retryErr) {
          setError(retryErr instanceof Error ? retryErr.message : "Failed to load forecast data");
          return;
        }
      }
      setError(err instanceof Error ? err.message : "Failed to load forecast data");
    } finally {
      setLoading(false);
    }
  }, [period, snapshotId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredDeals = useMemo(() => {
    if (!data) return [];
    return data.deals.filter((d) => {
      if (riskFilter === "at_risk" && d.riskLevel !== "high" && d.riskLevel !== "critical") {
        return false;
      }
      if (riskFilter === "healthy" && (d.riskLevel === "high" || d.riskLevel === "critical")) {
        return false;
      }
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          d.dealName.toLowerCase().includes(q) ||
          d.companyName.toLowerCase().includes(q) ||
          d.ownerName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [data, riskFilter, search]);

  const filteredMovements = useMemo(() => {
    if (!data?.waterfall) return [];
    if (selectedBucket === "all") return data.waterfall.movements;
    return data.waterfall.movements.filter((m) => m.bucket === selectedBucket);
  }, [data, selectedBucket]);

  const handleCaptureSnapshot = async () => {
    const label = snapLabel.trim() || `Forecast Call ${new Date().toISOString().slice(0, 10)}`;
    setCapturingSnap(true);
    try {
      await captureSnapshot(period, label);
      setSnapLabel("");
      showToast("success", `Captured immutable snapshot "${label}".`);
      await loadData();
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Snapshot failed");
    } finally {
      setCapturingSnap(false);
    }
  };

  const handleExportCsv = async () => {
    try {
      await downloadForecastCsv(period);
      showToast("success", `Exported cadence-forecast-${period}.csv`);
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "CSV export failed");
    }
  };

  const handleQuotaBlur = async (
    repId: string,
    repName: string,
    repEmail: string,
    quotaAmount: number,
    managerOverrideAmount: number | null
  ) => {
    try {
      await saveRepQuota({
        repId,
        repName,
        repEmail,
        period,
        quotaAmount,
        managerOverrideAmount,
      });
      showToast("success", `Updated ${repName}'s forecast rollup.`);
      await loadData();
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Failed to save quota");
    }
  };

  const handleMethodologyChange = async (methodology: Methodology) => {
    try {
      await updateWorkspaceSettings({ methodology });
      showToast("success", `Switched workspace methodology to ${methodology}.`);
      await loadData();
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Failed to update settings");
    }
  };

  const handleConnectAttio = async (e: React.FormEvent) => {
    e.preventDefault();
    setConnectError(null);
    const idTrim = attioWsId.trim();
    const nameTrim = attioWsName.trim();
    const tokenTrim = attioToken.trim();

    if (idTrim.length < 2 || !nameTrim) {
      const msg =
        idTrim.length < 2 && !nameTrim
          ? "Enter both Attio Workspace ID (at least 2 characters) and Workspace Name."
          : idTrim.length < 2
            ? "Attio Workspace ID / Slug must be at least 2 characters."
            : "Enter a Workspace Name.";
      setConnectError(msg);
      showToast("error", msg);
      return;
    }
    if (tokenTrim && tokenTrim.length < 10) {
      const msg = "Attio Access Token must be at least 10 characters when provided.";
      setConnectError(msg);
      showToast("error", msg);
      return;
    }

    setConnecting(true);
    try {
      const res = await connectAttioWorkspace({
        attioWorkspaceId: idTrim,
        workspaceName: nameTrim,
        attioAccessToken: tokenTrim || undefined,
      });
      if (res.apiKey) setIssuedApiKey(res.apiKey);
      showToast("success", `Connected "${nameTrim}" (${res.syncedDeals} deals synced).`);
      await loadData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Connection failed";
      setConnectError(msg);
      showToast("error", msg);
    } finally {
      setConnecting(false);
    }
  };

  const handleUpgrade = async (plan: "growth" | "scale") => {
    try {
      const res = await startBillingCheckout(plan);
      if (res.url && res.url.startsWith("https://checkout.stripe.com/")) {
        window.location.href = res.url;
      } else if (res.url) {
        showToast("error", "Unexpected billing checkout URL returned.");
      }
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Billing unavailable");
    }
  };

  const navItems: Array<{ id: TabId; label: string; icon: typeof TrendingUp }> = [
    { id: "forecast", label: "Forecast Command", icon: TrendingUp },
    { id: "waterfall", label: "Pipeline Waterfall", icon: BarChart3 },
    { id: "inspection", label: "Deal Inspection", icon: ClipboardCheck },
    { id: "settings", label: "Settings & Billing", icon: Settings },
  ];

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[#F8F9FB] text-slate-900">
      {/* Sidebar */}
      <aside className="w-full lg:w-64 border-b lg:border-b-0 lg:border-r border-slate-200 bg-white flex flex-col justify-between shrink-0">
        <div>
          <div className="flex items-center gap-2.5 px-5 py-4 border-b border-slate-100">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-white">
              <Layers className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-bold tracking-tight text-slate-900">Cadence</div>
              <div className="text-[11px] text-slate-500">Forecast & Inspection for Attio</div>
            </div>
          </div>

          <nav className="p-3 flex lg:flex-col gap-1 overflow-x-auto" aria-label="Primary navigation">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => setActiveTab(item.id)}
                  className={`flex items-center gap-2.5 rounded-lg px-3 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? "bg-slate-900 text-white"
                      : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  {item.label}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="hidden lg:block p-4 border-t border-slate-100 text-xs text-slate-500 space-y-2">
          {data && (
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
              <div className="font-semibold text-slate-800 truncate">{data.workspace.name}</div>
              <div className="mt-1 flex items-center justify-between">
                <span className="uppercase tracking-wide text-[10px] font-semibold text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded">
                  {data.workspace.plan} plan
                </span>
                <span>{data.workspace.methodology}</span>
              </div>
            </div>
          )}
          <div className="text-[11px] text-slate-400">
            Northfield Software LTD · Attio App Partner
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 min-w-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white/90 backdrop-blur px-6 py-3.5">
          <div>
            <h1 className="text-lg font-semibold text-slate-900">
              {navItems.find((n) => n.id === activeTab)?.label}
            </h1>
            <p className="text-xs text-slate-500">
              Weekly commit rollups, reconciled pipeline waterfall & {data?.workspace.methodology ?? "MEDDPICC"} inspection
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <select
              aria-label="Fiscal Period"
              value={period}
              onChange={(e) => {
                setPeriod(e.target.value);
                setSnapshotId(undefined);
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 sm:py-1.5 min-h-[44px] sm:min-h-0 text-sm font-medium text-slate-800 focus:border-blue-500 focus:outline-none"
            >
              <option value="2026-Q4">2026-Q4</option>
              <option value="2027-Q1">2027-Q1</option>
              <option value="2026-12">2026-12 (Dec)</option>
            </select>

            <button
              type="button"
              onClick={handleExportCsv}
              aria-label="Export board forecast CSV"
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 sm:py-1.5 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Download className="h-4 w-4" />
              <span className="hidden sm:inline">Board CSV</span>
            </button>

            <button
              type="button"
              onClick={() => void loadData()}
              aria-label="Refresh forecast data"
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 sm:py-1.5 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 text-sm font-medium text-white hover:bg-blue-700 cursor-pointer"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              <span className="hidden sm:inline">Sync</span>
            </button>
          </div>
        </header>

        {/* Toast */}
        {toast && (
          <div className="mx-6 mt-4">
            <div
              role="status"
              className={`rounded-lg border px-4 py-2.5 text-sm font-medium ${
                toast.type === "success"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-rose-200 bg-rose-50 text-rose-800"
              }`}
            >
              {toast.text}
            </div>
          </div>
        )}

        <div className="p-6 max-w-[1440px] mx-auto space-y-6">
          {/* Loading State */}
          {loading && !data && (
            <div className="space-y-4" aria-busy="true">
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="h-28 rounded-xl border border-slate-200 bg-white p-4 animate-pulse">
                    <div className="h-3 w-24 rounded bg-slate-200" />
                    <div className="mt-4 h-7 w-32 rounded bg-slate-200" />
                    <div className="mt-3 h-2.5 w-20 rounded bg-slate-100" />
                  </div>
                ))}
              </div>
              <div className="h-72 rounded-xl border border-slate-200 bg-white animate-pulse" />
            </div>
          )}

          {/* Error State */}
          {error && !data && (
            <div className="rounded-xl border border-rose-200 bg-white p-8 text-center">
              <AlertTriangle className="mx-auto h-8 w-8 text-rose-500" />
              <h2 className="mt-3 text-base font-semibold text-slate-900">Unable to load forecast</h2>
              <p className="mt-1 text-sm text-slate-600">{error}</p>
              <button
                type="button"
                onClick={() => void loadData()}
                className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
              >
                Retry Connection
              </button>
            </div>
          )}

          {/* TAB 1: FORECAST COMMAND */}
          {data && activeTab === "forecast" && (
            <>
              {/* KPI Row */}
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
                <KpiCard
                  label="Period Quota"
                  value={fmtMoney(data.rollup.totalQuota, data.rollup.currency)}
                  sub={`${data.rollup.reps.length} active reps`}
                />
                <KpiCard
                  label="Closed Won"
                  value={fmtMoney(data.rollup.closedWon, data.rollup.currency)}
                  sub={`${data.rollup.attainmentPct}% of quota`}
                  tone="emerald"
                />
                <KpiCard
                  label="Manager Commit"
                  value={fmtMoney(data.rollup.managerCommit, data.rollup.currency)}
                  sub={`${data.rollup.projectedAttainmentPct}% projected attainment`}
                  tone="blue"
                />
                <KpiCard
                  label="AI Risk-Adjusted"
                  value={fmtMoney(data.rollup.closedWon + data.rollup.aiAdjustedForecast, data.rollup.currency)}
                  sub={`Weighted: ${fmtMoney(data.rollup.closedWon + data.rollup.weightedPipeline, data.rollup.currency)}`}
                />
                <KpiCard
                  label="Pipeline Coverage"
                  value={`${data.rollup.coverageRatio}×`}
                  sub={`${data.rollup.atRiskDealCount} at-risk of ${data.rollup.openDealCount} open`}
                  tone={data.rollup.atRiskDealCount > 0 ? "amber" : "emerald"}
                />
              </div>

              {/* Executive Forecast Brief */}
              <section className="rounded-xl border border-slate-200 bg-white p-5">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-blue-700">
                      <Sparkles className="h-3.5 w-3.5" />
                      Executive Forecast Brief
                    </div>
                    <h2 className="mt-1 text-base font-semibold text-slate-900">
                      {data.executiveBrief.headline}
                    </h2>
                    <p className="mt-1 text-sm text-slate-600">{data.executiveBrief.commitVerdict}</p>
                  </div>
                </div>
                <div className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-4 border-t border-slate-100 pt-4 text-xs">
                  <div>
                    <div className="font-semibold text-rose-700 mb-1.5">Top Forecast Risks</div>
                    <ul className="space-y-1 text-slate-600 list-disc pl-4">
                      {data.executiveBrief.topRisks.map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <div className="font-semibold text-emerald-700 mb-1.5">Upside & Pull-In Candidates</div>
                    <ul className="space-y-1 text-slate-600 list-disc pl-4">
                      {data.executiveBrief.topOpportunities.map((o, i) => (
                        <li key={i}>{o}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <div className="font-semibold text-slate-800 mb-1.5">Coaching Priorities</div>
                    <ul className="space-y-1 text-slate-600 list-disc pl-4">
                      {data.executiveBrief.coachingPriorities.map((c, i) => (
                        <li key={i}>{c}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </section>

              {/* Rep Quota & Commit Rollup Table */}
              <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">Rep Quota & Weekly Commit Rollup</h2>
                    <p className="text-xs text-slate-500">
                      Edit Manager Override inline to lock your executive commit call.
                    </p>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="px-5 py-3">Rep</th>
                        <th className="px-4 py-3 text-right">Quota</th>
                        <th className="px-4 py-3 text-right">Closed Won</th>
                        <th className="px-4 py-3 text-right">Rep Commit</th>
                        <th className="px-4 py-3 text-right">Manager Override</th>
                        <th className="px-4 py-3 text-right">Best Case</th>
                        <th className="px-4 py-3 text-right">Coverage</th>
                        <th className="px-4 py-3 text-right">Avg {data.workspace.methodology}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.rollup.reps.map((rep) => (
                        <tr key={rep.repId} className="hover:bg-slate-50/70">
                          <td className="px-5 py-3.5 font-medium text-slate-900">
                            <div>{rep.repName}</div>
                            <div className="text-xs text-slate-400">
                              {rep.dealCount} open · {rep.atRiskCount} at risk
                            </div>
                          </td>
                          <td className="px-4 py-3.5 text-right tabular-nums text-slate-700">
                            {fmtMoney(rep.quota, data.rollup.currency)}
                          </td>
                          <td className="px-4 py-3.5 text-right tabular-nums">
                            <div className="font-medium text-emerald-700">
                              {fmtMoney(rep.closedWon, data.rollup.currency)}
                            </div>
                            <div className="text-xs text-slate-400">{rep.attainmentPct}%</div>
                          </td>
                          <td className="px-4 py-3.5 text-right tabular-nums font-medium text-slate-900">
                            {fmtMoney(rep.closedWon + rep.commit, data.rollup.currency)}
                          </td>
                          <td className="px-4 py-3.5 text-right">
                            <input
                              key={`${rep.repId}-${rep.managerOverride ?? "none"}`}
                              type="number"
                              aria-label={`Manager override for ${rep.repName}`}
                              defaultValue={rep.managerOverride ?? ""}
                              placeholder="Use rep"
                              disabled={!data.workspace.planLimits.managerOverridesEnabled}
                              onBlur={(e) => {
                                const raw = e.target.value.trim();
                                const nextVal = raw === "" ? null : Number(raw);
                                if (nextVal !== rep.managerOverride) {
                                  void handleQuotaBlur(
                                    rep.repId,
                                    rep.repName,
                                    rep.repEmail,
                                    rep.quota,
                                    nextVal
                                  );
                                }
                              }}
                              className="w-28 rounded-md border border-slate-200 px-2 py-2 sm:py-1 min-h-[44px] sm:min-h-0 text-right text-xs tabular-nums text-slate-800 focus:border-blue-500 focus:outline-none disabled:bg-slate-100"
                            />
                          </td>
                          <td className="px-4 py-3.5 text-right tabular-nums text-slate-600">
                            {fmtMoney(rep.bestCase, data.rollup.currency)}
                          </td>
                          <td className="px-4 py-3.5 text-right tabular-nums font-medium text-slate-800">
                            {rep.coverageRatio}×
                          </td>
                          <td className="px-4 py-3.5 text-right tabular-nums">
                            <span
                              className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${
                                rep.avgMeddpiccScore >= 70
                                  ? "bg-emerald-50 text-emerald-700"
                                  : rep.avgMeddpiccScore >= 45
                                    ? "bg-amber-50 text-amber-700"
                                    : "bg-rose-50 text-rose-700"
                              }`}
                            >
                              {rep.avgMeddpiccScore}%
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}

          {/* TAB 2: PIPELINE WATERFALL */}
          {data && activeTab === "waterfall" && (
            <>
              <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-base font-semibold text-slate-900">
                        Pipeline Waterfall Bridge ({period})
                      </h2>
                      {data.waterfall?.reconciled && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 border border-emerald-200">
                          <CheckCircle2 className="h-3 w-3" />
                          Reconciled
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Click any movement bar below to inspect the exact deals that moved since your baseline snapshot.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {data.snapshots.length > 0 && (
                      <select
                        aria-label="Baseline Snapshot"
                        value={snapshotId ?? data.snapshots[data.snapshots.length - 1]?.id}
                        onChange={(e) => setSnapshotId(e.target.value)}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
                      >
                        {data.snapshots.map((s) => (
                          <option key={s.id} value={s.id}>
                            Baseline: {s.label}
                          </option>
                        ))}
                      </select>
                    )}

                    <input
                      type="text"
                      aria-label="Snapshot label"
                      value={snapLabel}
                      onChange={(e) => setSnapLabel(e.target.value)}
                      placeholder="Snapshot label (optional)"
                      className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={capturingSnap}
                      onClick={() => void handleCaptureSnapshot()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                    >
                      <Camera className="h-3.5 w-3.5" />
                      {capturingSnap ? "Saving..." : "Capture Snapshot"}
                    </button>
                  </div>
                </div>

                {data.waterfall ? (
                  <WaterfallChart
                    bridge={data.waterfall}
                    selectedBucket={selectedBucket}
                    onSelectBucket={setSelectedBucket}
                  />
                ) : (
                  <div className="rounded-lg border border-dashed border-slate-300 p-8 text-center">
                    <p className="text-sm font-medium text-slate-800">No baseline snapshot for {period} yet</p>
                    <p className="mt-1 text-xs text-slate-500">
                      Capture your first immutable snapshot now to start tracking pipeline slippage and expansion.
                    </p>
                  </div>
                )}
              </section>

              {data.waterfall && (
                <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                  <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100">
                    <h3 className="text-sm font-semibold text-slate-900">
                      Deal Movement Audit ({filteredMovements.length})
                    </h3>
                    {selectedBucket !== "all" && (
                      <button
                        type="button"
                        onClick={() => setSelectedBucket("all")}
                        className="text-xs font-medium text-blue-600 hover:underline cursor-pointer"
                      >
                        Clear filter ({selectedBucket.replace("_", " ")})
                      </button>
                    )}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500 border-b border-slate-200">
                        <tr>
                          <th className="px-5 py-3">Deal</th>
                          <th className="px-4 py-3">Movement</th>
                          <th className="px-4 py-3">Owner</th>
                          <th className="px-4 py-3 text-right">Delta</th>
                          <th className="px-4 py-3">Stage Change</th>
                          <th className="px-4 py-3">Close Date</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredMovements.map((m) => (
                          <tr key={`${m.attioDealId}-${m.bucket}`} className="hover:bg-slate-50/70">
                            <td className="px-5 py-3 font-medium text-slate-900">
                              {m.dealName}
                              <div className="text-xs text-slate-400">{m.companyName}</div>
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${
                                  m.bucket === "new" || m.bucket === "expanded" || m.bucket === "pulled_in"
                                    ? "bg-emerald-50 text-emerald-700"
                                    : m.bucket === "closed_won"
                                      ? "bg-blue-50 text-blue-700"
                                      : "bg-rose-50 text-rose-700"
                                }`}
                              >
                                {m.bucket.replace("_", " ")}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-slate-600">{m.ownerName}</td>
                            <td
                              className={`px-4 py-3 text-right font-semibold tabular-nums ${
                                m.bucket === "closed_won"
                                  ? "text-blue-700"
                                  : m.deltaAmount >= 0
                                    ? "text-emerald-700"
                                    : "text-rose-700"
                              }`}
                            >
                              {m.deltaAmount >= 0 ? "+" : ""}
                              {fmtMoney(m.deltaAmount, data.rollup.currency)}
                            </td>
                            <td className="px-4 py-3 text-xs text-slate-600">
                              {m.previousStage ?? "New"} → {m.currentStage ?? "Removed"}
                            </td>
                            <td className="px-4 py-3 text-xs tabular-nums text-slate-600">
                              {m.previousCloseDate ?? "—"} → {m.currentCloseDate ?? "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
            </>
          )}

          {/* TAB 3: DEAL INSPECTION */}
          {data && activeTab === "inspection" && (
            <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-slate-100">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    {data.workspace.methodology} Deal Inspection Grid ({filteredDeals.length})
                  </h2>
                  <p className="text-xs text-slate-500">
                    Click any deal to score {data.workspace.methodology}, inspect slippage, or run Grounded AI Analysis.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="search"
                    aria-label="Search deals, companies, or reps"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search deals, companies, reps..."
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-800 focus:border-blue-500 focus:outline-none w-56"
                  />
                  {(["all", "at_risk", "healthy"] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setRiskFilter(f)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium capitalize cursor-pointer ${
                        riskFilter === f
                          ? "bg-slate-900 text-white"
                          : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                      }`}
                    >
                      {f.replace("_", " ")}
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-5 py-3">Deal</th>
                      <th className="px-4 py-3">Owner</th>
                      <th className="px-4 py-3">Stage</th>
                      <th className="px-4 py-3 text-right">Amount</th>
                      <th className="px-4 py-3">Category</th>
                      <th className="px-4 py-3 text-right">Health</th>
                      <th className="px-4 py-3 text-right">{data.workspace.methodology}</th>
                      <th className="px-4 py-3 text-right">Slips</th>
                      <th className="px-4 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredDeals.map((deal) => (
                      <tr key={deal.attioDealId} className="hover:bg-slate-50/80">
                        <td className="px-5 py-3.5">
                          <div className="font-medium text-slate-900">{deal.dealName}</div>
                          <div className="text-xs text-slate-400">
                            {deal.companyName} · Close {deal.closeDate}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 text-slate-600">{deal.ownerName}</td>
                        <td className="px-4 py-3.5">
                          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                            {deal.stage}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 text-right font-semibold tabular-nums text-slate-900">
                          {fmtMoney(deal.amount, deal.currency)}
                        </td>
                        <td className="px-4 py-3.5">
                          <span className="inline-flex whitespace-nowrap rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-semibold uppercase text-blue-700">
                            {(deal.managerCategory ?? deal.forecastCategory).replace("_", " ")}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 text-right tabular-nums">
                          <span
                            className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${
                              deal.riskLevel === "critical"
                                ? "bg-rose-100 text-rose-800"
                                : deal.riskLevel === "high"
                                  ? "bg-amber-100 text-amber-800"
                                  : "bg-emerald-50 text-emerald-700"
                            }`}
                          >
                            {deal.healthScore}/100
                          </span>
                        </td>
                        <td className="px-4 py-3.5 text-right tabular-nums font-medium text-slate-700">
                          {deal.meddpiccScore}%
                        </td>
                        <td className="px-4 py-3.5 text-right tabular-nums text-slate-600">
                          {deal.slipCount}×
                        </td>
                        <td className="px-4 py-3.5 text-right">
                          <button
                            type="button"
                            onClick={() => setSelectedDealId(deal.attioDealId)}
                            className="rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-800 hover:bg-slate-900 hover:text-white transition-colors cursor-pointer"
                          >
                            Inspect
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* TAB 4: SETTINGS & BILLING */}
          {data && activeTab === "settings" && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Methodology & Attio Connection */}
              <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-5">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">Qualification Methodology</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Applies across Attio Deal Record Tabs, Widgets, and the Inspection Grid.
                  </p>
                  <div className="mt-3 flex gap-2">
                    {(["MEDDPICC", "SPICED", "BANT"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => void handleMethodologyChange(m)}
                        className={`rounded-lg px-4 py-2 text-xs font-semibold border cursor-pointer ${
                          data.workspace.methodology === m
                            ? "border-slate-900 bg-slate-900 text-white"
                            : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>

                <hr className="border-slate-100" />

                <form onSubmit={handleConnectAttio} className="space-y-3">
                  <h3 className="text-sm font-semibold text-slate-900">Connect Live Attio Workspace</h3>
                  <p className="text-xs text-slate-500">
                    Link your Attio workspace to sync live Deals and generate a workspace API key for the Attio App SDK Settings page.
                  </p>
                  <div>
                    <label htmlFor="connect-attio-ws-id" className="block text-xs font-medium text-slate-600 mb-1">
                      Attio Workspace ID / Slug
                    </label>
                    <input
                      id="connect-attio-ws-id"
                      type="text"
                      value={attioWsId}
                      onChange={(e) => {
                        setAttioWsId(e.target.value);
                        if (connectError) setConnectError(null);
                      }}
                      placeholder="e.g. northfield-hq"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="connect-attio-ws-name" className="block text-xs font-medium text-slate-600 mb-1">
                      Workspace Name
                    </label>
                    <input
                      id="connect-attio-ws-name"
                      type="text"
                      value={attioWsName}
                      onChange={(e) => {
                        setAttioWsName(e.target.value);
                        if (connectError) setConnectError(null);
                      }}
                      placeholder="e.g. Northfield Software"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="connect-attio-token" className="block text-xs font-medium text-slate-600 mb-1">
                      Attio Access Token (optional for live deal sync)
                    </label>
                    <input
                      id="connect-attio-token"
                      type="password"
                      value={attioToken}
                      onChange={(e) => {
                        setAttioToken(e.target.value);
                        if (connectError) setConnectError(null);
                      }}
                      placeholder="attio_live_..."
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                    />
                  </div>
                  {connectError && (
                    <p role="alert" className="text-xs font-medium text-rose-700">
                      {connectError}
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={connecting}
                    className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                  >
                    {connecting ? "Connecting..." : "Connect & Sync Attio"}
                  </button>

                  {issuedApiKey && (
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                      <div className="font-semibold">Attio App SDK Workspace API Key (copy once):</div>
                      <code className="mt-1 block break-all font-mono text-[11px]">{issuedApiKey}</code>
                    </div>
                  )}
                </form>
              </section>

              {/* Plans & Billing */}
              <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">Subscription & Entitlements</h2>
                    <p className="text-xs text-slate-500">
                      Current tier: <strong className="uppercase">{data.workspace.plan}</strong> · Billed securely via Stripe.
                    </p>
                  </div>
                  <ShieldCheck className="h-5 w-5 text-emerald-600" />
                </div>

                <div className="space-y-3">
                  <div className="rounded-xl border border-slate-200 p-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="font-semibold text-slate-900">Growth — $79/mo</div>
                        <div className="text-xs text-slate-500">
                          Up to 15 reps · 250 active deals · Manager Overrides · Board CSV · Attio Workflow Blocks
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={data.workspace.plan === "growth"}
                        onClick={() => void handleUpgrade("growth")}
                        className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:bg-emerald-50 disabled:text-emerald-700 disabled:border disabled:border-emerald-200 cursor-pointer disabled:cursor-default whitespace-nowrap"
                      >
                        {data.workspace.plan === "growth" ? "Current Plan" : "Upgrade"}
                      </button>
                    </div>
                  </div>

                  <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="font-semibold text-slate-900">Scale — $199/mo</div>
                        <div className="text-xs text-slate-500">
                          Unlimited reps & deals · Unlimited historical snapshots · Priority Attio RevOps support
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={data.workspace.plan === "scale"}
                        onClick={() => void handleUpgrade("scale")}
                        className="rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:bg-emerald-50 disabled:text-emerald-700 disabled:border disabled:border-emerald-200 cursor-pointer disabled:cursor-default whitespace-nowrap"
                      >
                        {data.workspace.plan === "scale" ? "Current Plan" : "Upgrade"}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="rounded-lg bg-slate-50 border border-slate-200 p-3.5 text-xs text-slate-600 space-y-1">
                  <div className="font-semibold text-slate-800">Support & Compliance</div>
                  <p>Published by Northfield Software LTD · 89 Queens Head Road, Birmingham, UK.</p>
                  <p>
                    Support & Security:{" "}
                    <a href="mailto:maanindersinghsidhu@gmail.com" className="text-blue-600 hover:underline">
                      maanindersinghsidhu@gmail.com
                    </a>
                  </p>
                </div>
              </section>
            </div>
          )}
        </div>
      </main>

      {/* Slide-over Deal Inspection Drawer */}
      {selectedDeal && data && (
        <DealDrawer
          key={selectedDeal.attioDealId}
          deal={selectedDeal}
          methodology={data.workspace.methodology}
          criteria={data.workspace.criteria}
          canManagerOverride={data.workspace.planLimits.managerOverridesEnabled}
          onClose={() => setSelectedDealId(null)}
          onDealUpdated={async () => {
            await loadData();
          }}
        />
      )}
    </div>
  );
}

function KpiCard({
  label,
  value,
  sub,
  tone = "neutral",
}: {
  label: string;
  value: string;
  sub: string;
  tone?: "neutral" | "emerald" | "blue" | "amber";
}) {
  const accent =
    tone === "emerald"
      ? "text-emerald-700"
      : tone === "blue"
        ? "text-blue-700"
        : tone === "amber"
          ? "text-amber-700"
          : "text-slate-900";
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className={`mt-1.5 text-2xl font-bold tracking-tight tabular-nums ${accent}`}>{value}</div>
      <div className="mt-1 text-xs text-slate-500">{sub}</div>
    </div>
  );
}

export default App;
