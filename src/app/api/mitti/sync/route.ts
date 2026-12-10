import { NextRequest, NextResponse } from "next/server";
import { getEnvStatus } from "@/lib/supabase";
import { runMittiSync } from "@/lib/sync";

export async function POST(request: NextRequest) {
  const env = getEnvStatus();

  if (!env.mittiConfigured || !env.supabaseConfigured) {
    return NextResponse.json(
      {
        error:
          "Missing MITTI_API_TOKEN or Supabase credentials in .env.local. Configure keys and restart the dev server.",
      },
      { status: 400 }
    );
  }

  let body: { limit?: number; completedOnly?: boolean; inspectionId?: string } = {};
  try {
    body = await request.json();
  } catch {
    // Allow empty POST body with defaults
  }

  const summary = await runMittiSync({
    triggerType: "manual",
    limit: typeof body.limit === "number" ? body.limit : 10,
    completedOnly: Boolean(body.completedOnly),
    inspectionId: body.inspectionId,
  });

  const statusCode = summary.status === "failed" ? 500 : 200;
  return NextResponse.json(summary, { status: statusCode });
}
