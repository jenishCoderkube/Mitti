import { NextRequest, NextResponse } from "next/server";
import { mittiRequest } from "@/lib/mitti";
import { getEnvStatus } from "@/lib/supabase";

/**
 * Generates an official Mitti PDF report for a synced inspection via
 * POST /inspection/v1/export and redirects/returns the download URL.
 */
export async function GET(request: NextRequest) {
  const { mittiConfigured } = getEnvStatus();
  if (!mittiConfigured) {
    return NextResponse.json(
      { error: "MITTI_API_TOKEN is not configured" },
      { status: 400 }
    );
  }

  const inspectionId = request.nextUrl.searchParams.get("inspectionId")?.trim();
  if (!inspectionId) {
    return NextResponse.json(
      { error: "Missing inspectionId query parameter" },
      { status: 400 }
    );
  }

  try {
    const result = await mittiRequest<{ url?: string; status?: string }>(
      "/inspection/v1/export",
      {
        method: "POST",
        body: JSON.stringify({
          type: "DOCUMENT_TYPE_PDF",
          export_data: [{ inspection_id: inspectionId }],
        }),
      }
    );

    if (!result.url) {
      return NextResponse.json(
        { error: "Mitti export did not return a PDF URL" },
        { status: 502 }
      );
    }

    return NextResponse.redirect(result.url);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
