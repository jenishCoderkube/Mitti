"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Building2,
  Calendar,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Code2,
  Database,
  ExternalLink,
  FileDown,
  MapPin,
  RefreshCw,
  Search,
  Trash2,
  User,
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
  site_type: string | null;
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
  archived: boolean;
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
  description: string | null;
  status: string | null;
  priority: string | null;
  category: string | null;
  assignee: string | null;
  due_at: string | null;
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

function formatDuration(seconds: number | null) {
  if (!seconds || seconds <= 0) return null;
  const mins = Math.floor(seconds / 60);
  const secs = Math.round(seconds % 60);
  if (mins === 0) return `${secs}s`;
  return `${mins}m ${secs}s`;
}

function scoreBadgeStyle(pct: number | null) {
  if (pct === null) return "border-slate-200 bg-slate-100 text-slate-700";
  if (pct >= 80) return "border-emerald-200 bg-emerald-50 text-emerald-700";
  if (pct >= 60) return "border-amber-200 bg-amber-50 text-amber-700";
  return "border-rose-200 bg-rose-50 text-rose-700";
}

function asObj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}

function extractInspectionExtras(rawJson: Record<string, unknown>) {
  const feed = asObj(rawJson._feed);
  const inspection = asObj(rawJson.inspection);
  const meta = asObj(inspection.metadata);
  const owner = asObj(meta.owner);
  const items = Array.isArray(inspection.items)
    ? inspection.items.map(asObj)
    : [];

  let lat = typeof feed.latitude === "number" ? feed.latitude : null;
  let lng = typeof feed.longitude === "number" ? feed.longitude : null;
  let addressText =
    typeof feed.location === "string" && feed.location.trim()
      ? feed.location.trim()
      : null;

  for (const item of items) {
    if (item.type === "address") {
      const addr = asObj(item.address_item);
      const loc = asObj(addr.location);
      const geo = asObj(loc.geo_position);
      if (!addressText && typeof addr.location_text === "string") {
        addressText = addr.location_text;
      }
      if (lat === null && typeof geo.latitude === "number") {
        lat = geo.latitude;
      }
      if (lng === null && typeof geo.longitude === "number") {
        lng = geo.longitude;
      }
    }
  }

  return {
    durationSeconds: typeof feed.duration === "number" ? feed.duration : null,
    webReportLink:
      typeof feed.web_report_link === "string" ? feed.web_report_link : null,
    ownerName:
      (typeof owner.name === "string" && owner.name) ||
      (typeof feed.owner_name === "string" && feed.owner_name) ||
      null,
    documentNo:
      typeof feed.document_no === "string" && feed.document_no
        ? feed.document_no
        : null,
    lat,
    lng,
    addressText,
  };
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
  const [clearing, setClearing] = useState(false);
  const [syncLimit, setSyncLimit] = useState(10);
  const [syncBanner, setSyncBanner] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<
    "checklist" | "photos" | "issues" | "sites" | "json"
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

  const handleClearSupabase = async () => {
    const confirmed = window.confirm(
      "Clear all synced data and cached photos from Supabase only?\n\n(Your Mitti account data will NOT be touched.)"
    );
    if (!confirmed) return;

    setClearing(true);
    setSyncBanner(null);
    try {
      const res = await fetch("/api/inspections", { method: "DELETE" });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Failed to clear Supabase data");
      }

      setSelectedId(null);
      setSyncBanner({
        type: "success",
        text: `Cleared Supabase tables and removed ${json.removedMediaFiles ?? 0} cached photos (Mitti untouched). Click "Sync from Mitti" to fetch live again.`,
      });
      await loadData();
    } catch (err) {
      setSyncBanner({
        type: "error",
        text:
          err instanceof Error
            ? err.message
            : "Failed to clear Supabase data",
      });
    } finally {
      setClearing(false);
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

  const selectedExtras = useMemo(
    () =>
      selectedInspection
        ? extractInspectionExtras(selectedInspection.raw_json || {})
        : null,
    [selectedInspection]
  );

  const selectedMedia = useMemo(
    () =>
      selectedInspection
        ? media.filter((m) => m.inspection_id === selectedInspection.id)
        : [],
    [media, selectedInspection]
  );

  const flaggedCount = useMemo(
    () =>
      selectedInspection?.items_json?.filter((it) => it.flagged).length ?? 0,
    [selectedInspection]
  );

  const groupedChecklist = useMemo(() => {
    if (!selectedInspection?.items_json) return [];
    const groups = new Map<string, ChecklistItem[]>();
    for (const item of selectedInspection.items_json) {
      const key = item.sectionTitle || "General";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(item);
    }
    return Array.from(groups.entries());
  }, [selectedInspection]);

  const readyToSync = Boolean(
    health?.mittiConfigured && health?.supabaseConfigured && health?.dbReady
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Brand Top Accent */}
      <div className="h-1.5 w-full bg-gradient-to-r from-[#0057a3] via-[#0082c8] to-[#00a9e0]" />

      {/* Header */}
      <header className="border-b border-slate-200 bg-white shadow-xs">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#0057a3] to-[#00a9e0] text-sm font-bold text-white shadow-sm">
                SS
              </span>
              <div>
                <h1 className="text-lg font-bold tracking-tight text-slate-900">
                  Spec Services · Mitti → Supabase Integration POC
                </h1>
                <p className="text-xs text-slate-500">
                  Live REST sync of sites, inspections, scores, actions &amp; permanently cached photos
                </p>
              </div>
            </div>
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
              Mitti API {health?.mittiConfigured ? "Connected" : "Missing"}
            </span>

            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
                health?.dbReady
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                  : "border-amber-200 bg-amber-50 text-amber-700"
              }`}
            >
              <Database className="h-3.5 w-3.5" />
              Supabase {health?.dbReady ? "Ready" : "Setup Needed"}
            </span>

            <select
              value={syncLimit}
              onChange={(e) => setSyncLimit(Number(e.target.value))}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
              disabled={syncing || clearing}
            >
              <option value={5}>Last 5 inspections</option>
              <option value={10}>Last 10 inspections</option>
              <option value={25}>Last 25 inspections</option>
            </select>

            <button
              onClick={handleSync}
              disabled={syncing || clearing || !readyToSync}
              className="inline-flex items-center gap-2 rounded-lg bg-[#0057a3] px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#004584] disabled:cursor-not-allowed disabled:bg-slate-300"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
              {syncing ? "Syncing from Mitti..." : "Sync from Mitti"}
            </button>

            <button
              onClick={handleClearSupabase}
              disabled={syncing || clearing || !health?.dbReady}
              title="Delete synced records & cached photos from Supabase only (does not affect Mitti)"
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {clearing ? "Clearing..." : "Clear Supabase"}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6">
        {/* Setup Checklist Banner */}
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
                    Add <code className="rounded bg-amber-100 px-1">MITTI_API_TOKEN</code>,{" "}
                    <code className="rounded bg-amber-100 px-1">NEXT_PUBLIC_SUPABASE_URL</code>, and{" "}
                    <code className="rounded bg-amber-100 px-1">SUPABASE_SERVICE_ROLE_KEY</code> in{" "}
                    <code className="rounded bg-amber-100 px-1">.env.local</code>, then restart the server.
                  </li>
                  <li>
                    Run <code className="rounded bg-amber-100 px-1">supabase/schema.sql</code> in Supabase SQL Editor to create tables and{" "}
                    <code className="rounded bg-amber-100 px-1">{health.mediaBucket}</code> bucket.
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
              className="text-xs font-medium underline opacity-75 hover:opacity-100"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* KPI Cards */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <button
            onClick={() => setActiveTab("sites")}
            className="rounded-xl border border-slate-200 bg-white p-4 text-left shadow-xs transition hover:border-sky-300"
          >
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Synced Sites</span>
              <Building2 className="h-4 w-4 text-[#0057a3]" />
            </div>
            <p className="mt-2 text-2xl font-bold text-slate-900">{sites.length}</p>
            <p className="mt-0.5 text-[11px] text-slate-400">Stored in mitti_sites</p>
          </button>

          <button
            onClick={() => setActiveTab("checklist")}
            className="rounded-xl border border-slate-200 bg-white p-4 text-left shadow-xs transition hover:border-sky-300"
          >
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Synced Inspections</span>
              <ClipboardCheck className="h-4 w-4 text-emerald-600" />
            </div>
            <p className="mt-2 text-2xl font-bold text-slate-900">
              {inspections.length}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-400">Stored in mitti_inspections</p>
          </button>

          <button
            onClick={() => setActiveTab("photos")}
            className="rounded-xl border border-slate-200 bg-white p-4 text-left shadow-xs transition hover:border-sky-300"
          >
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Cached Photos</span>
              <Camera className="h-4 w-4 text-indigo-600" />
            </div>
            <p className="mt-2 text-2xl font-bold text-slate-900">{media.length}</p>
            <p className="mt-0.5 text-[11px] text-slate-400">Supabase Storage bucket</p>
          </button>

          <button
            onClick={() => setActiveTab("issues")}
            className="rounded-xl border border-slate-200 bg-white p-4 text-left shadow-xs transition hover:border-sky-300"
          >
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Actions &amp; Issues</span>
              <AlertTriangle className="h-4 w-4 text-amber-600" />
            </div>
            <p className="mt-2 text-2xl font-bold text-slate-900">{issues.length}</p>
            <p className="mt-0.5 text-[11px] text-slate-400">Stored in mitti_issues</p>
          </button>
        </div>

        {/* Main 2-Column Demo Grid */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left: Inspections List & Sync History */}
          <div className="space-y-4 lg:col-span-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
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
                  placeholder="Filter by site, title, or inspector..."
                  className="w-full rounded-lg border border-slate-200 py-1.5 pr-3 pl-9 text-xs outline-none focus:border-[#0057a3]"
                />
              </div>

              {loading ? (
                <p className="py-8 text-center text-xs text-slate-500">
                  Loading Supabase records...
                </p>
              ) : filteredInspections.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/70 p-6 text-center text-xs text-slate-500">
                  <p className="font-medium text-slate-700">Supabase is empty</p>
                  <p className="mt-1">
                    Click <strong>Sync from Mitti</strong> above to fetch live data from Mitti into Supabase.
                  </p>
                </div>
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
                            ? "border-[#0057a3] bg-sky-50/70 shadow-xs"
                            : "border-slate-200 bg-white hover:border-slate-300"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-slate-900">
                              {insp.site_name || insp.title}
                            </p>
                            <p className="mt-0.5 truncate text-[11px] text-slate-500">
                              {insp.template_name || "Site Inspection"} ·{" "}
                              {insp.prepared_by || "Inspector"}
                            </p>
                          </div>
                          <span
                            className={`shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${scoreBadgeStyle(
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
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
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
                          {log.trigger_type} sync ·{" "}
                          <span className="text-emerald-700">{log.status}</span>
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

          {/* Right: Inspection Report Viewer */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-8">
            {!selectedInspection ? (
              <div className="flex h-full min-h-[420px] flex-col items-center justify-center text-center text-slate-400">
                <ClipboardCheck className="mb-2 h-10 w-10 text-slate-300" />
                <p className="text-sm font-medium text-slate-600">
                  No inspection selected
                </p>
                <p className="mt-1 max-w-sm text-xs">
                  Click <strong>Sync from Mitti</strong> to ingest sites, inspection scores, photos, and actions into Supabase and preview the full report here.
                </p>
              </div>
            ) : (
              <div className="space-y-5">
                {/* Report Header */}
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-[#0057a3]">
                        Site Inspection Report · Synced from Mitti
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          selectedInspection.completed
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-amber-50 text-amber-700"
                        }`}
                      >
                        <span className="h-1.5 w-1.5 rounded-full bg-current" />
                        {selectedInspection.completed ? "Complete" : "In Progress"}
                      </span>
                      {flaggedCount > 0 && (
                        <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700">
                          {flaggedCount} Flagged
                        </span>
                      )}
                    </div>

                    <h2 className="mt-1.5 text-xl font-bold text-slate-900">
                      {selectedInspection.site_name || selectedInspection.title}
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {selectedInspection.title} · Template:{" "}
                      <span className="font-medium text-slate-700">
                        {selectedInspection.template_name || "—"}
                      </span>
                    </p>

                    {/* Action Links (PDF Export + Open in Mitti) */}
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <a
                        href={`/api/mitti/export?inspectionId=${encodeURIComponent(
                          selectedInspection.id
                        )}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100"
                      >
                        <FileDown className="h-3.5 w-3.5 text-[#0057a3]" />
                        Download Official Mitti PDF
                      </a>

                      {selectedExtras?.webReportLink && (
                        <a
                          href={selectedExtras.webReportLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
                        >
                          <ExternalLink className="h-3.5 w-3.5 text-slate-500" />
                          Open in Mitti
                        </a>
                      )}
                    </div>
                  </div>

                  {/* Overall Score Card */}
                  <div className="rounded-xl border border-sky-100 bg-sky-50/60 px-5 py-3 text-right">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-[#0057a3]">
                      Overall Score
                    </p>
                    <p className="mt-0.5 text-3xl font-bold text-slate-900">
                      {selectedInspection.score_percentage !== null
                        ? `${selectedInspection.score_percentage}%`
                        : "—"}
                    </p>
                    {selectedInspection.score !== null &&
                      selectedInspection.total_score !== null && (
                        <p className="text-xs font-medium text-slate-600">
                          {selectedInspection.score} /{" "}
                          {selectedInspection.total_score} points
                        </p>
                      )}
                  </div>
                </div>

                {/* Rich Metadata Cards (Everything Mitti Provides) */}
                <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-100 bg-slate-50 p-3.5 text-xs sm:grid-cols-2 lg:grid-cols-3">
                  <div className="flex items-start gap-2">
                    <Calendar className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                    <div>
                      <span className="text-slate-400">Conducted On</span>
                      <p className="font-medium text-slate-800">
                        {formatDate(selectedInspection.conducted_at)}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-2">
                    <User className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                    <div>
                      <span className="text-slate-400">Prepared By / Owner</span>
                      <p className="font-medium text-slate-800">
                        {selectedInspection.prepared_by ||
                          selectedExtras?.ownerName ||
                          "—"}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-2">
                    <Clock className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                    <div>
                      <span className="text-slate-400">Duration &amp; Sign-off</span>
                      <p className="font-medium text-slate-800">
                        {formatDuration(selectedExtras?.durationSeconds ?? null) ||
                          "—"}{" "}
                        · {selectedInspection.client_signoff || "No sign-off item"}
                      </p>
                    </div>
                  </div>

                  {selectedExtras &&
                    (selectedExtras.addressText ||
                      (selectedExtras.lat !== null &&
                        selectedExtras.lng !== null)) && (
                    <div className="flex items-start gap-2 sm:col-span-2 lg:col-span-3">
                      <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#0057a3]" />
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="font-medium text-slate-700">
                          {selectedExtras.addressText || "GPS Location"}
                        </span>
                        {selectedExtras.lat !== null &&
                          selectedExtras.lng !== null && (
                            <a
                              href={`https://maps.google.com/?q=${selectedExtras.lat},${selectedExtras.lng}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded bg-white px-2 py-0.5 text-[11px] font-medium text-[#0057a3] ring-1 ring-slate-200 hover:bg-sky-50"
                            >
                              GPS: {selectedExtras.lat.toFixed(4)},{" "}
                              {selectedExtras.lng.toFixed(4)}
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                      </div>
                    </div>
                  )}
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
                    {
                      id: "sites",
                      label: `Synced Sites (${sites.length})`,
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
                          ? "border-[#0057a3] text-[#0057a3]"
                          : "border-transparent text-slate-500 hover:text-slate-800"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {/* Tab: Areas & Checklist */}
                {activeTab === "checklist" && (
                  <div className="space-y-5">
                    {selectedInspection.areas_json?.length > 0 && (
                      <div className="space-y-2">
                        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                          Score by Area / Page
                        </h3>
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                          {selectedInspection.areas_json.map((area) => (
                            <div
                              key={area.id}
                              className="rounded-lg border border-slate-200 bg-slate-50/40 p-3"
                            >
                              <div className="flex items-center justify-between text-xs font-semibold">
                                <span className="truncate text-slate-800">
                                  {area.title}
                                </span>
                                <span className="text-[#0057a3]">
                                  {area.percentage !== null
                                    ? `${area.percentage}%`
                                    : `${area.itemCount} items`}
                                  {area.score !== null && area.totalScore !== null
                                    ? ` (${area.score}/${area.totalScore})`
                                    : ""}
                                </span>
                              </div>
                              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200">
                                <div
                                  className="h-full rounded-full bg-gradient-to-r from-[#0057a3] to-[#00a9e0]"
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
                      <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5">
                        <h3 className="text-xs font-semibold uppercase tracking-wide text-amber-900">
                          Key Observations &amp; Notes
                        </h3>
                        <ul className="mt-2 space-y-1.5 text-xs text-amber-900">
                          {selectedInspection.observations_json.map((obs, idx) => (
                            <li
                              key={idx}
                              className="rounded-md bg-white/70 px-2.5 py-1.5 ring-1 ring-amber-200/70"
                            >
                              {obs}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {/* Grouped Checklist Items */}
                    <div className="space-y-4">
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                        Inspection Checklist Items
                      </h3>
                      {groupedChecklist.length === 0 ? (
                        <p className="text-xs text-slate-500">
                          No checklist items parsed (inspect Raw Mitti JSON tab).
                        </p>
                      ) : (
                        groupedChecklist.map(([sectionTitle, sectionItems]) => (
                          <div
                            key={sectionTitle}
                            className="overflow-hidden rounded-xl border border-slate-200"
                          >
                            <div className="border-b border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700">
                              {sectionTitle} ({sectionItems.length})
                            </div>
                            <div className="divide-y divide-slate-100">
                              {sectionItems.map((item) => {
                                const itemPhotos = selectedMedia.filter(
                                  (m) =>
                                    m.item_id === item.id ||
                                    item.mediaIds.includes(m.id)
                                );
                                return (
                                  <div key={item.id} className="p-3.5 text-xs">
                                    <div className="flex items-start justify-between gap-3">
                                      <div className="min-w-0">
                                        <p className="font-semibold text-slate-900">
                                          {item.label}
                                        </p>
                                        <p className="mt-0.5 text-[11px] text-slate-500">
                                          Response:{" "}
                                          <span className="font-medium text-slate-800">
                                            {item.answer}
                                          </span>
                                        </p>
                                      </div>

                                      <div className="flex shrink-0 items-center gap-1.5">
                                        {item.flagged && (
                                          <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
                                            Flagged
                                          </span>
                                        )}
                                        <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 font-semibold text-slate-700">
                                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                                          {item.score !== null &&
                                          item.maxScore !== null
                                            ? `${item.score}/${item.maxScore}`
                                            : item.type}
                                        </span>
                                      </div>
                                    </div>

                                    {item.note && (
                                      <p className="mt-2 whitespace-pre-line rounded-md bg-amber-50/70 px-2.5 py-1.5 text-[11px] text-amber-900 ring-1 ring-amber-200/60">
                                        {item.note}
                                      </p>
                                    )}

                                    {itemPhotos.length > 0 && (
                                      <div className="mt-2.5 flex flex-wrap gap-2">
                                        {itemPhotos.map((p) => (
                                          <button
                                            key={p.id}
                                            onClick={() =>
                                              setLightboxUrl(p.public_url)
                                            }
                                            className="overflow-hidden rounded-lg border border-slate-200 shadow-xs transition hover:ring-2 hover:ring-[#0057a3]"
                                          >
                                            {/* eslint-disable-next-line @next/next/no-img-element */}
                                            <img
                                              src={p.public_url}
                                              alt={p.item_label || "Mitti evidence"}
                                              className="h-16 w-16 object-cover"
                                            />
                                          </button>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {/* Tab: Supabase Photos */}
                {activeTab === "photos" && (
                  <div>
                    {selectedMedia.length === 0 ? (
                      <p className="py-8 text-center text-xs text-slate-500">
                        No photos stored in Supabase for this inspection.
                      </p>
                    ) : (
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                        {selectedMedia.map((m, idx) => (
                          <button
                            key={m.id}
                            onClick={() => setLightboxUrl(m.public_url)}
                            className="group overflow-hidden rounded-xl border border-slate-200 bg-white text-left shadow-xs transition hover:border-[#0057a3]"
                          >
                            <div className="relative overflow-hidden bg-slate-100">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={m.public_url}
                                alt={m.item_label || "Inspection photo"}
                                className="h-36 w-full object-cover transition group-hover:scale-105"
                              />
                              <span className="absolute bottom-2 left-2 rounded bg-slate-900/75 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                                Photo {idx + 1}
                              </span>
                            </div>
                            <div className="p-2.5">
                              <p className="truncate text-xs font-medium text-slate-800">
                                {m.item_label || "Inspection Evidence"}
                              </p>
                              <p className="mt-0.5 truncate text-[10px] text-slate-400">
                                {m.mime_type || "image"} · Supabase Storage
                              </p>
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Tab: Actions & Issues */}
                {activeTab === "issues" && (
                  <div className="space-y-3">
                    {issues.length === 0 ? (
                      <p className="py-8 text-center text-xs text-slate-500">
                        No actions or issues synced from Mitti yet.
                      </p>
                    ) : (
                      issues.map((issue) => (
                        <div
                          key={issue.id}
                          className="rounded-xl border border-slate-200 bg-slate-50/40 p-4 text-xs"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded bg-[#0057a3]/10 px-2 py-0.5 text-[10px] font-semibold uppercase text-[#0057a3]">
                                {issue.kind}
                              </span>
                              {issue.unique_code && (
                                <span className="rounded bg-slate-200/80 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
                                  {issue.unique_code}
                                </span>
                              )}
                              <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                                {issue.status || "Open"}
                              </span>
                            </div>
                            {issue.due_at && (
                              <span className="text-[11px] text-slate-500">
                                Due: {formatDate(issue.due_at)}
                              </span>
                            )}
                          </div>

                          <p className="mt-2 text-sm font-semibold text-slate-900">
                            {issue.title}
                          </p>

                          {issue.description && (
                            <p className="mt-1 whitespace-pre-line text-xs leading-relaxed text-slate-600">
                              {issue.description}
                            </p>
                          )}

                          <div className="mt-3 flex flex-wrap items-center gap-4 border-t border-slate-200/70 pt-2 text-[11px] text-slate-500">
                            <span>
                              Assignee:{" "}
                              <strong className="text-slate-700">
                                {issue.assignee || "Unassigned"}
                              </strong>
                            </span>
                            {issue.category && (
                              <span>Category: {issue.category}</span>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {/* Tab: Synced Sites */}
                {activeTab === "sites" && (
                  <div className="space-y-2.5">
                    {sites.length === 0 ? (
                      <p className="py-8 text-center text-xs text-slate-500">
                        No sites synced yet.
                      </p>
                    ) : (
                      sites.map((site) => (
                        <div
                          key={site.id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-3.5 text-xs"
                        >
                          <div>
                            <p className="font-semibold text-slate-900">
                              {site.name}
                            </p>
                            <p className="mt-0.5 font-mono text-[11px] text-slate-400">
                              {site.id}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                            {site.region && (
                              <span className="rounded bg-slate-100 px-2 py-0.5">
                                Region: {site.region}
                              </span>
                            )}
                            {site.area && (
                              <span className="rounded bg-slate-100 px-2 py-0.5">
                                Area: {site.area}
                              </span>
                            )}
                            <span className="text-slate-400">
                              Synced {formatDate(site.synced_at)}
                            </span>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {/* Tab: Raw Mitti JSON */}
                {activeTab === "json" && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5 text-xs text-slate-500">
                      <Code2 className="h-4 w-4" />
                      <span>
                        Raw Mitti API payload archived in{" "}
                        <code>mitti_inspections.raw_json</code>
                      </span>
                    </div>
                    <pre className="max-h-[460px] overflow-auto rounded-xl bg-slate-900 p-4 text-[11px] text-slate-100">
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
