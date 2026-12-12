import { timingSafeEqual } from "node:crypto";
import { getBillingDb } from "@/lib/firebaseAdminBilling";
import { recoverServiceAssets } from "@/lib/serviceRequestRecovery";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request) {
  const secret = process.env.CRON_SECRET;
  const provided = Buffer.from(request.headers.get("authorization") || "");
  const expected = Buffer.from(`Bearer ${secret || ""}`);
  const headers = { "Cache-Control": "no-store" };
  if (!secret || secret.length < 32 || provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return Response.json({ error: "Unauthorized." }, { status: 401, headers });
  }
  try {
    return Response.json(await recoverServiceAssets(getBillingDb()), { headers });
  } catch {
    return Response.json({ error: "Recovery is unavailable." }, { status: 503, headers });
  }
}

