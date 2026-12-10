"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Building2,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Code2,
  Database,
  RefreshCw,
  Search,
  X,
} from "lucide-react";

interface HealthStatus {
  mittiConfigured: boolean;
  supabaseConfigured: boolean;
  dbReady: boolean;
  dbError: string | null;
  mediaBucket: string;
}

interface SiteRow {
  id: string;
  name: string;
  region: string | null;
  area: string | null;
  synced_at: string;
}

interface AreaScore {
  id: string;
  title: string;
  score: number | null;
  totalScore: number | null;
  percentage: number | null;
  itemCount: number;
}

interface ChecklistItem {
  id: string;
  sectionTitle: string;
  label: string;
  type: string;
  answer: string;
  score: number | null;
  maxScore: number | null;
  note: string | null;
  flagged: boolean;
  mediaIds: string[];
}

interface InspectionRow {
  id: string;
  site_id: string | null;
  site_name: string | null;
  template_name: string | null;
  title: string;
  completed: boolean;
  score: number | null;
  total_score: number | null;
  score_percentage: number | null;
  conducted_at: string | null;
  prepared_by: string | null;
  client_signoff: string | null;
  areas_json: AreaScore[];
  items_json: ChecklistItem[];
  observations_json: string[];
  raw_json: Record<string, unknown>;
  synced_at: string;
}

interface MediaRow {
  id: string;
  inspection_id: string;
  item_id: string | null;
  item_label: string | null;
  public_url: string;
  mime_type: string | null;
}

interface IssueRow {
  id: string;
  kind: "action" | "incident";
  unique_code: string | null;
  site_id: string | null;
  inspection_id: string | null;
  title: string;
  status: string | null;
  priority: string | null;
  category: string | null;
  assignee: string | null;
}

interface SyncLogRow {
  id: number;
  trigger_type: string;
  status: string;
  sites_synced: number;
  inspections_synced: number;
  media_synced: number;
  issues_synced: number;
  error_message: string | null;
  created_at: string;
}

function formatDate(iso: string | null) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-AU", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function scoreColor(pct: number | null) {
  if (pct === null) return "bg-slate-100 text-slate-700";
  if (pct >= 80) return "bg-emerald-50 text-emerald-700 border-emerald-200";
  if (pct >= 60) return "bg-amber-50 text-amber-700 border-amber-200";
  return "bg-rose-50 text-rose-700 border-rose-200";
}

export default function MittiPocDashboard() {
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [sites, setSites] = useState<SiteRow[]>([]);
  const [inspections, setInspections] = useState<InspectionRow[]>([]);
  const [media, setMedia] = useState<MediaRow[]>([]);
  const [issues, setIssues] = useState<IssueRow[]>([]);
  const [syncLogs, setSyncLogs] = useState<SyncLogRow[]>([]);

  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncLimit, setSyncLimit] = useState(10);
  const [syncBanner, setSyncBanner] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<
    "checklist" | "photos" | "issues" | "json"
  >("checklist");
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const fetchDashboardState = useCallback(async () => {
    const [hRes, dRes] = await Promise.all([
      fetch("/api/health", { cache: "no-store" }),
      fetch("/api/inspections", { cache: "no-store" }),
    ]);
    const hJson = (await hRes.json()) as HealthStatus;
    const dJson = dRes.ok ? await dRes.json() : null;
    return { hJson, dJson };
  }, []);

  const applyDashboardState = useCallback(
    (hJson: HealthStatus, dJson: Record<string, unknown> | null) => {
      setHealth(hJson);
      if (dJson) {
        const nextInspections = (dJson.inspections || []) as InspectionRow[];
        setSites((dJson.sites || []) as SiteRow[]);
        setInspections(nextInspections);
        setMedia((dJson.media || []) as MediaRow[]);
        setIssues((dJson.issues || []) as IssueRow[]);
        setSyncLogs((dJson.syncLogs || []) as SyncLogRow[]);
        setSelectedId((prev) =>
          prev && nextInspections.some((i) => i.id === prev)
            ? prev
            : nextInspections[0]?.id ?? null
        );
      }
    },
    []
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const { hJson, dJson } = await fetchDashboardState();
      applyDashboardState(hJson, dJson);
    } catch (err) {
      setSyncBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to load dashboard data",
      });
    } finally {
      setLoading(false);
    }
  }, [applyDashboardState, fetchDashboardState]);

  useEffect(() => {
    let cancelled = false;
    fetchDashboardState()
      .then(({ hJson, dJson }) => {
        if (!cancelled) {
          applyDashboardState(hJson, dJson);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setSyncBanner({
            type: "error",
            text:
              err instanceof Error
                ? err.message
                : "Failed to load dashboard data",
          });
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [applyDashboardState, fetchDashboardState]);

  const handleSync = async () => {
    setSyncing(true);
    setSyncBanner(null);
    try {
      const res = await fetch("/api/mitti/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ limit: syncLimit }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Sync failed");
      }

      const warnSuffix =
        Array.isArray(json.warnings) && json.warnings.length > 0
          ? ` (${json.warnings.length} warnings)`
          : "";

      setSyncBanner({
        type: "success",
        text: `Synced ${json.sitesSynced} sites, ${json.inspectionsSynced} inspections, ${json.mediaSynced} photos, ${json.issuesSynced} actions/issues into Supabase${warnSuffix}.`,
      });
      await loadData();
    } catch (err) {
      setSyncBanner({
        type: "error",
        text: err instanceof Error ? err.message : "Sync failed",
      });
    } finally {
      setSyncing(false);
    }
  };

  const filteredInspections = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return inspections;
    return inspections.filter(
      (i) =>
        i.title.toLowerCase().includes(q) ||
        (i.site_name || "").toLowerCase().includes(q) ||
        (i.prepared_by || "").toLowerCase().includes(q)
    );
  }, [inspections, search]);

  const selectedInspection = useMemo(
    () => inspections.find((i) => i.id === selectedId) ?? null,
    [inspections, selectedId]
  );

  const selectedMedia = useMemo(
    () =>
      selectedInspection
        ? media.filter((m) => m.inspection_id === selectedInspection.id)
        : [],
    [media, selectedInspection]
  );

  const readyToSync = Boolean(
    health?.mittiConfigured && health?.supabaseConfigured && health?.dbReady
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Top Bar */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-sky-600 text-sm font-bold text-white">
                S
              </span>
              <h1 className="text-lg font-semibold text-slate-900">
                Spec Services · Mitti → Supabase Sync POC
              </h1>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Live Mitti REST API ingestion, Supabase Postgres storage & cached photo gallery
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
                health?.mittiConfigured
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                  : "border-amber-200 bg-amber-50 text-amber-700"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  health?.mittiConfigured ? "bg-emerald-500" : "bg-amber-500"
                }`}
              />
              Mitti Token {health?.mittiConfigured ? "Ready" : "Missing"}
            </span>

            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
                health?.dbReady
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                  : "border-amber-200 bg-amber-50 text-amber-700"
              }`}
            >
              <Database className="h-3.5 w-3.5" />
              Supabase {health?.dbReady ? "Connected" : "Setup Needed"}
            </span>

            <select
              value={syncLimit}
              onChange={(e) => setSyncLimit(Number(e.target.value))}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
              disabled={syncing}
            >
              <option value={5}>Last 5 inspections</option>
              <option value={10}>Last 10 inspections</option>
              <option value={25}>Last 25 inspections</option>
            </select>

            <button
              onClick={handleSync}
              disabled={syncing || !readyToSync}
              className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-sky-700 disabled:cursor-not-allowed disabled:bg-slate-300"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
              {syncing ? "Syncing from Mitti..." : "Sync from Mitti"}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6">
        {/* Setup Checklist Banner if env or schema missing */}
        {health && !readyToSync && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
              <div className="space-y-1.5">
                <p className="font-semibold">
                  Finish 2-step setup to enable live Mitti → Supabase sync:
                </p>
                <ul className="list-inside list-disc space-y-1 text-xs">
                  <li>
                    Copy <code className="rounded bg-amber-100 px-1">.env.example</code> to{" "}
                    <code className="rounded bg-amber-100 px-1">.env.local</code> and add{" "}
                    <code className="rounded bg-amber-100 px-1">MITTI_API_TOKEN</code>,{" "}
                    <code className="rounded bg-amber-100 px-1">NEXT_PUBLIC_SUPABASE_URL</code>, and{" "}
                    <code className="rounded bg-amber-100 px-1">SUPABASE_SERVICE_ROLE_KEY</code>, then restart{" "}
                    <code className="rounded bg-amber-100 px-1">npm run dev</code>.
                  </li>
                  <li>
                    Run <code className="rounded bg-amber-100 px-1">supabase/schema.sql</code> in your Supabase SQL Editor to create the tables and{" "}
                    <code className="rounded bg-amber-100 px-1">{health.mediaBucket}</code> storage bucket.
                  </li>
                </ul>
                {health.dbError && (
                  <p className="text-xs text-rose-700">DB check: {health.dbError}</p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Sync Feedback Banner */}
        {syncBanner && (
          <div
            className={`flex items-center justify-between rounded-xl border px-4 py-3 text-sm ${
              syncBanner.type === "success"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-rose-200 bg-rose-50 text-rose-800"
            }`}
          >
            <span>{syncBanner.text}</span>
            <button
              onClick={() => setSyncBanner(null)}
              className="text-xs underline opacity-75 hover:opacity-100"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* KPI Cards */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Synced Sites</span>
              <Building2 className="h-4 w-4 text-sky-600" />
            </div>
            <p className="mt-2 text-2xl font-bold text-slate-900">{sites.length}</p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Synced Inspections</span>
              <ClipboardCheck className="h-4 w-4 text-emerald-600" />
            </div>
            <p className="mt-2 text-2xl font-bold text-slate-900">
              {inspections.length}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Cached Photos (Supabase)</span>
              <Camera className="h-4 w-4 text-indigo-600" />
            </div>
            <p className="mt-2 text-2xl font-bold text-slate-900">{media.length}</p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Actions & Issues</span>
              <AlertTriangle className="h-4 w-4 text-amber-600" />
            </div>
            <p className="mt-2 text-2xl font-bold text-slate-900">{issues.length}</p>
          </div>
        </div>

        {/* Main 2-Column Demo Grid */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left: Inspections List & Sync History */}
          <div className="space-y-4 lg:col-span-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">
                  Synced Inspections ({filteredInspections.length})
                </h2>
              </div>

              <div className="relative mb-3">
                <Search className="absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter by site or title..."
                  className="w-full rounded-lg border border-slate-200 py-1.5 pr-3 pl-9 text-xs outline-none focus:border-sky-500"
                />
              </div>

              {loading ? (
                <p className="py-8 text-center text-xs text-slate-500">
                  Loading Supabase records...
                </p>
              ) : filteredInspections.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500">
                  No synced inspections yet. Click <strong>Sync from Mitti</strong> above.
                </p>
              ) : (
                <div className="max-h-[420px] space-y-2 overflow-y-auto pr-1">
                  {filteredInspections.map((insp) => {
                    const active = insp.id === selectedId;
                    const photoCount = media.filter(
                      (m) => m.inspection_id === insp.id
                    ).length;
                    return (
                      <button
                        key={insp.id}
                        onClick={() => setSelectedId(insp.id)}
                        className={`w-full rounded-lg border p-3 text-left transition ${
                          active
                            ? "border-sky-500 bg-sky-50/70"
                            : "border-slate-200 bg-white hover:border-slate-300"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-slate-900">
                              {insp.site_name || insp.title}
                            </p>
                            <p className="truncate text-[11px] text-slate-500">
                              {insp.template_name || insp.title}
                            </p>
                          </div>
                          <span
                            className={`shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${scoreColor(
                              insp.score_percentage
                            )}`}
                          >
                            {insp.score_percentage !== null
                              ? `${insp.score_percentage}%`
                              : "N/A"}
                          </span>
                        </div>
                        <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500">
                          <span>{formatDate(insp.conducted_at)}</span>
                          <span>{photoCount} photos</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Sync History */}
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                Recent Sync Runs
              </h3>
              {syncLogs.length === 0 ? (
                <p className="text-xs text-slate-400">No sync runs logged yet.</p>
              ) : (
                <div className="space-y-2">
                  {syncLogs.slice(0, 5).map((log) => (
                    <div
                      key={log.id}
                      className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-[11px]"
                    >
                      <div className="flex items-center justify-between font-medium">
                        <span className="capitalize text-slate-700">
                          {log.trigger_type} sync · {log.status}
                        </span>
                        <span className="text-slate-400">
                          {formatDate(log.created_at)}
                        </span>
                      </div>
                      <p className="mt-0.5 text-slate-500">
                        Sites: {log.sites_synced} · Inspections:{" "}
                        {log.inspections_synced} · Photos: {log.media_synced} ·
                        Issues: {log.issues_synced}
                      </p>
                      {log.error_message && (
                        <p className="mt-1 truncate text-rose-600">
                          {log.error_message}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right: Inspection Detail Viewer */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-8">
            {!selectedInspection ? (
              <div className="flex h-full min-h-[360px] flex-col items-center justify-center text-center text-slate-400">
                <ClipboardCheck className="mb-2 h-10 w-10 text-slate-300" />
                <p className="text-sm font-medium text-slate-600">
                  Select a synced inspection to preview
                </p>
                <p className="mt-1 max-w-sm text-xs">
                  All scores, checklist sections, observations, and photos shown here are read directly from Supabase.
                </p>
              </div>
            ) : (
              <div className="space-y-5">
                {/* Report Header */}
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
                  <div>
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-600">
                      Site Inspection Report · Synced from Mitti
                    </span>
                    <h2 className="mt-1 text-xl font-bold text-slate-900">
                      {selectedInspection.site_name || selectedInspection.title}
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {selectedInspection.template_name || "Inspection Template"} ·
                      ID: <code className="text-[11px]">{selectedInspection.id}</code>
                    </p>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-right">
                    <p className="text-[11px] font-medium text-slate-500">
                      Overall Score
                    </p>
                    <p className="text-2xl font-bold text-slate-900">
                      {selectedInspection.score_percentage !== null
                        ? `${selectedInspection.score_percentage}%`
                        : "—"}
                    </p>
                    {selectedInspection.score !== null &&
                      selectedInspection.total_score !== null && (
                        <p className="text-[11px] text-slate-500">
                          {selectedInspection.score} /{" "}
                          {selectedInspection.total_score} pts
                        </p>
                      )}
                  </div>
                </div>

                {/* Metadata Grid */}
                <div className="grid grid-cols-1 gap-3 rounded-lg bg-slate-50 p-3 text-xs sm:grid-cols-3">
                  <div>
                    <span className="text-slate-400">Conducted On</span>
                    <p className="font-medium text-slate-800">
                      {formatDate(selectedInspection.conducted_at)}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-400">Prepared By</span>
                    <p className="font-medium text-slate-800">
                      {selectedInspection.prepared_by || "—"}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-400">Client Sign-off</span>
                    <p className="font-medium text-slate-800">
                      {selectedInspection.client_signoff || "Not recorded"}
                    </p>
                  </div>
                </div>

                {/* Sub-tabs */}
                <div className="flex flex-wrap gap-1 border-b border-slate-200">
                  {[
                    {
                      id: "checklist",
                      label: `Areas & Checklist (${selectedInspection.items_json?.length || 0})`,
                    },
                    {
                      id: "photos",
                      label: `Supabase Photos (${selectedMedia.length})`,
                    },
                    {
                      id: "issues",
                      label: `Actions & Issues (${issues.length})`,
                    },
                    { id: "json", label: "Raw Mitti JSON" },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      onClick={() =>
                        setActiveTab(tab.id as typeof activeTab)
                      }
                      className={`border-b-2 px-3 py-2 text-xs font-medium transition ${
                        activeTab === tab.id
                          ? "border-sky-600 text-sky-700"
                          : "border-transparent text-slate-500 hover:text-slate-800"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {/* Tab Content */}
                {activeTab === "checklist" && (
                  <div className="space-y-4">
                    {/* Score by area */}
                    {selectedInspection.areas_json?.length > 0 && (
                      <div className="space-y-2">
                        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                          Score by Area
                        </h3>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {selectedInspection.areas_json.map((area) => (
                            <div
                              key={area.id}
                              className="rounded-lg border border-slate-200 p-3"
                            >
                              <div className="flex items-center justify-between text-xs font-medium">
                                <span className="truncate text-slate-800">
                                  {area.title}
                                </span>
                                <span className="text-slate-600">
                                  {area.percentage !== null
                                    ? `${area.percentage}%`
                                    : `${area.itemCount} items`}
                                </span>
                              </div>
                              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                                <div
                                  className="h-full rounded-full bg-sky-600"
                                  style={{
                                    width: `${Math.min(
                                      Math.max(area.percentage ?? 0, 0),
                                      100
                                    )}%`,
                                  }}
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Observations */}
                    {selectedInspection.observations_json?.length > 0 && (
                      <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3">
                        <h3 className="text-xs font-semibold text-amber-900">
                          Notes & Observations
                        </h3>
                        <ul className="mt-1.5 list-inside list-disc space-y-1 text-xs text-amber-800">
                          {selectedInspection.observations_json.map((obs, idx) => (
                            <li key={idx}>{obs}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {/* Checklist items */}
                    <div className="space-y-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                        Checklist Items
                      </h3>
                      {selectedInspection.items_json?.length === 0 ? (
                        <p className="text-xs text-slate-500">
                          No checklist items parsed (inspect Raw Mitti JSON tab to check field names).
                        </p>
                      ) : (
                        <div className="max-h-[420px] space-y-2 overflow-y-auto pr-1">
                          {selectedInspection.items_json.map((item) => {
                            const itemPhotos = selectedMedia.filter(
                              (m) =>
                                m.item_id === item.id ||
                                item.mediaIds.includes(m.id)
                            );
                            return (
                              <div
                                key={item.id}
                                className="rounded-lg border border-slate-200 p-3 text-xs"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div>
                                    <span className="text-[10px] font-medium uppercase text-slate-400">
                                      {item.sectionTitle}
                                    </span>
                                    <p className="font-medium text-slate-900">
                                      {item.label}
                                    </p>
                                  </div>
                                  <div className="flex shrink-0 items-center gap-1.5">
                                    {item.flagged && (
                                      <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
                                        Flagged
                                      </span>
                                    )}
                                    <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 font-semibold text-slate-700">
                                      <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                                      {item.score !== null && item.maxScore !== null
                                        ? `${item.score}/${item.maxScore}`
                                        : item.answer}
                                    </span>
                                  </div>
                                </div>
                                {item.note && (
                                  <p className="mt-1.5 rounded bg-slate-50 px-2 py-1 text-[11px] text-slate-600">
                                    {item.note}
                                  </p>
                                )}
                                {itemPhotos.length > 0 && (
                                  <div className="mt-2 flex flex-wrap gap-2">
                                    {itemPhotos.map((p) => (
                                      <button
                                        key={p.id}
                                        onClick={() => setLightboxUrl(p.public_url)}
                                        className="overflow-hidden rounded border border-slate-200 hover:opacity-90"
                                      >
                                        {/* eslint-disable-next-line @next/next/no-img-element */}
                                        <img
                                          src={p.public_url}
                                          alt={p.item_label || "Mitti evidence"}
                                          className="h-14 w-14 object-cover"
                                        />
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {activeTab === "photos" && (
                  <div>
                    {selectedMedia.length === 0 ? (
                      <p className="py-8 text-center text-xs text-slate-500">
                        No photos stored in Supabase for this inspection.
                      </p>
                    ) : (
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                        {selectedMedia.map((m) => (
                          <button
                            key={m.id}
                            onClick={() => setLightboxUrl(m.public_url)}
                            className="group overflow-hidden rounded-lg border border-slate-200 bg-slate-50 text-left"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={m.public_url}
                              alt={m.item_label || "Inspection photo"}
                              className="h-32 w-full object-cover transition group-hover:scale-105"
                            />
                            <p className="truncate px-2 py-1.5 text-[11px] font-medium text-slate-700">
                              {m.item_label || m.id}
                            </p>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {activeTab === "issues" && (
                  <div className="space-y-2">
                    {issues.length === 0 ? (
                      <p className="py-8 text-center text-xs text-slate-500">
                        No actions or issues synced from Mitti yet.
                      </p>
                    ) : (
                      issues.map((issue) => (
                        <div
                          key={issue.id}
                          className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 p-3 text-xs"
                        >
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-600">
                                {issue.kind}
                              </span>
                              {issue.unique_code && (
                                <span className="font-mono text-[11px] text-slate-500">
                                  {issue.unique_code}
                                </span>
                              )}
                            </div>
                            <p className="mt-1 font-medium text-slate-900">
                              {issue.title}
                            </p>
                          </div>
                          <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-800">
                            {issue.status || "Open"}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {activeTab === "json" && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5 text-xs text-slate-500">
                      <Code2 className="h-4 w-4" />
                      <span>
                        Raw Mitti API payload archived in{" "}
                        <code>mitti_inspections.raw_json</code>
                      </span>
                    </div>
                    <pre className="max-h-[420px] overflow-auto rounded-lg bg-slate-900 p-4 text-[11px] text-slate-100">
                      {JSON.stringify(selectedInspection.raw_json, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Photo Lightbox */}
      {lightboxUrl && (
        <div
          onClick={() => setLightboxUrl(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
        >
          <button
            onClick={() => setLightboxUrl(null)}
            className="absolute top-4 right-4 rounded-full bg-white/10 p-2 text-white hover:bg-white/20"
          >
            <X className="h-5 w-5" />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={lightboxUrl}
            alt="Full inspection photo"
            className="max-h-[90vh] max-w-[90vw] rounded-lg object-contain"
          />
        </div>
      )}
    </div>
  );
}
