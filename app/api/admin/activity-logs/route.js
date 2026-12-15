import { NextResponse } from "next/server";
import { getCurrentBillingAdminContext } from "@/lib/billingServerAuth";
import { getBillingDb } from "@/lib/firebaseAdminBilling";
import { normalizeStoredAdminRole } from "@/lib/adminRoles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request) {
  const context = await getCurrentBillingAdminContext();
  if (context?.role !== "superadmin") return NextResponse.json({ error: "Super Admin access required." }, { status: context ? 403 : 401 });
  try {
    const collection = getBillingDb().collection("camCrewAdminActivityLogs");
    const cursor = new URL(request.url).searchParams.get("cursor");
    const pageSize = 50;
    let query = collection.orderBy("createdAt", "desc");
    if (cursor) {
      if (!/^[a-zA-Z0-9]{20}$/.test(cursor)) return NextResponse.json({ error: "Invalid activity cursor." }, { status: 400 });
      const anchor = await collection.doc(cursor).get();
      if (!anchor.exists) return NextResponse.json({ error: "Refresh the activity log to continue." }, { status: 409 });
      query = query.startAfter(anchor);
    }
    const snapshot = await query.limit(pageSize + 1).get();
    const logs = snapshot.docs.slice(0, pageSize).map((doc) => {
      const data = doc.data() || {};
      return {
        id: doc.id,
        actorName: data.actorName || "Admin",
        actorEmail: data.actorEmail || "",
        actorRole: data.actorRole === "system" ? "system" : normalizeStoredAdminRole(data.actorRole),
        action: data.action || "activity",
        module: data.module || "system",
        targetId: data.targetId || "",
        details: data.details || "",
        createdAt: data.createdAt?.toDate?.()?.toISOString?.() || null,
      };
    });
    const nextCursor = snapshot.size > pageSize ? logs.at(-1).id : null;
    return NextResponse.json({ logs, nextCursor }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Activity log read failed:", error?.message);
    return NextResponse.json({ error: "Unable to load activity logs." }, { status: 503 });
  }
}
