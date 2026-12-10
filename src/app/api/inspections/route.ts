import { NextResponse } from "next/server";
import { getEnvStatus, getSupabaseAdmin } from "@/lib/supabase";

export async function GET() {
  const { supabaseConfigured } = getEnvStatus();
  if (!supabaseConfigured) {
    return NextResponse.json({
      configured: false,
      sites: [],
      inspections: [],
      media: [],
      issues: [],
      syncLogs: [],
    });
  }

  try {
    const supabase = getSupabaseAdmin();

    const [sitesRes, inspRes, mediaRes, issuesRes, logsRes] = await Promise.all([
      supabase.from("mitti_sites").select("*").order("name", { ascending: true }),
      supabase
        .from("mitti_inspections")
        .select("*")
        .order("conducted_at", { ascending: false, nullsFirst: false })
        .limit(50),
      supabase
        .from("mitti_media")
        .select("*")
        .order("created_at", { ascending: true }),
      supabase
        .from("mitti_issues")
        .select("*")
        .order("synced_at", { ascending: false })
        .limit(50),
      supabase
        .from("mitti_sync_logs")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(10),
    ]);

    const firstError =
      sitesRes.error ||
      inspRes.error ||
      mediaRes.error ||
      issuesRes.error ||
      logsRes.error;

    if (firstError) {
      return NextResponse.json(
        { configured: true, error: firstError.message },
        { status: 500 }
      );
    }

    return NextResponse.json({
      configured: true,
      sites: sitesRes.data ?? [],
      inspections: inspRes.data ?? [],
      media: mediaRes.data ?? [],
      issues: issuesRes.data ?? [],
      syncLogs: logsRes.data ?? [],
    });
  } catch (err) {
    return NextResponse.json(
      {
        configured: true,
        error: err instanceof Error ? err.message : String(err),
      },
      { status: 500 }
    );
  }
}

/**
 * Clears all synced Mitti records and cached photos from Supabase ONLY
 * (never touches Mitti) so the live sync demo can be re-run cleanly.
 */
export async function DELETE() {
  const { supabaseConfigured, mediaBucket } = getEnvStatus();
  if (!supabaseConfigured) {
    return NextResponse.json(
      { error: "Supabase is not configured in .env.local" },
      { status: 400 }
    );
  }

  try {
    const supabase = getSupabaseAdmin();

    // 1. Collect storage paths before clearing DB rows
    const { data: mediaRows } = await supabase
      .from("mitti_media")
      .select("storage_path");

    const storagePaths = (mediaRows ?? [])
      .map((r) => r.storage_path)
      .filter((p): p is string => typeof p === "string" && p.length > 0);

    if (storagePaths.length > 0) {
      await supabase.storage.from(mediaBucket).remove(storagePaths);
    }

    // 2. Delete DB rows in dependency-safe order
    const delMedia = await supabase.from("mitti_media").delete().neq("id", "");
    const delInsp = await supabase
      .from("mitti_inspections")
      .delete()
      .neq("id", "");
    const delIssues = await supabase.from("mitti_issues").delete().neq("id", "");
    const delSites = await supabase.from("mitti_sites").delete().neq("id", "");
    const delLogs = await supabase.from("mitti_sync_logs").delete().gt("id", 0);

    const firstError =
      delMedia.error ||
      delInsp.error ||
      delIssues.error ||
      delSites.error ||
      delLogs.error;

    if (firstError) {
      return NextResponse.json({ error: firstError.message }, { status: 500 });
    }

    return NextResponse.json({
      cleared: true,
      removedMediaFiles: storagePaths.length,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
