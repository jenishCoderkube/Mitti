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
