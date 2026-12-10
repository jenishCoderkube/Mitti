import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { runMittiSync } from "@/lib/sync";

function verifyMittiSignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string
): boolean {
  if (!signatureHeader) return false;
  const expected = crypto
    .createHmac("sha256", secret)
    .update(rawBody, "utf8")
    .digest("hex");

  const actualBuf = Buffer.from(signatureHeader.trim(), "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

/**
 * Mitti Webhook receiver for real-time inspection updates.
 * Register URL: https://<your-domain>/api/mitti/webhook
 */
export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  const secret = process.env.MITTI_WEBHOOK_SECRET?.trim();

  if (secret) {
    const sig = request.headers.get("x-safetyculture-signature");
    if (!verifyMittiSignature(rawBody, sig, secret)) {
      return NextResponse.json({ error: "Invalid webhook signature" }, { status: 401 });
    }
  }

  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const data = (payload.data || payload) as Record<string, unknown>;
  const inspectionId =
    (typeof data.audit_id === "string" && data.audit_id) ||
    (typeof data.inspection_id === "string" && data.inspection_id) ||
    (typeof data.id === "string" && data.id) ||
    undefined;

  const summary = await runMittiSync({
    triggerType: "webhook",
    inspectionId,
    limit: inspectionId ? 1 : 5,
  });

  return NextResponse.json({
    received: true,
    webhookId: request.headers.get("webhook-id"),
    inspectionId: inspectionId ?? null,
    summary,
  });
}
