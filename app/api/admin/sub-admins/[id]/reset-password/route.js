import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getCurrentBillingAdminContext } from "@/lib/billingServerAuth";
import { getBillingDb } from "@/lib/firebaseAdminBilling";
import { hashSubAdminPassword } from "@/lib/subAdminPasswords";
import { writeAdminAuditLog } from "@/lib/adminAudit";

export const runtime = "nodejs";
const json = (data, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request, { params }) {
  const context = await getCurrentBillingAdminContext();
  if (context?.role !== "superadmin") return json({ error: "Super Admin access required." }, context ? 403 : 401);
  try {
    const { id } = await params;
    if (!/^[a-f\d-]{36}$/i.test(String(id || ""))) return json({ error: "Invalid account ID." }, 400);
    const body = await request.json();
    const password = String(body?.password || "");
    if (password.length < 12 || password.length > 128) return json({ error: "Password must contain 12–128 characters." }, 400);
    const ref = getBillingDb().collection("camCrewSubAdmins").doc(id);
    const snapshot = await ref.get();
    if (!snapshot.exists) return json({ error: "Sub-Admin account not found." }, 404);
    await ref.update({ passwordHash: await hashSubAdminPassword(password), sessionVersion: FieldValue.increment(1), updatedAt: new Date() });
    await writeAdminAuditLog(context, { action: "subadmin.password_reset", module: "subAdmins", targetId: id, details: `Reset password for ${String(snapshot.data()?.email || "Sub-Admin")}.` });
    return json({ success: true });
  } catch (error) {
    console.error("Sub-Admin password reset failed:", error?.message);
    return json({ error: "Unable to reset the password." }, 503);
  }
}
