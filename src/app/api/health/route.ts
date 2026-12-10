import { NextResponse } from "next/server";
import { getEnvStatus, getSupabaseAdmin } from "@/lib/supabase";

export async function GET() {
  const env = getEnvStatus();
  let dbReady = false;
  let dbError: string | null = null;

  if (env.supabaseConfigured) {
    try {
      const supabase = getSupabaseAdmin();
      const { error } = await supabase
        .from("mitti_inspections")
        .select("id", { count: "exact", head: true });
      if (error) {
        dbError = error.message;
      } else {
        dbReady = true;
      }
    } catch (err) {
      dbError = err instanceof Error ? err.message : String(err);
    }
  }

  return NextResponse.json({
    ...env,
    dbReady,
    dbError,
  });
}
