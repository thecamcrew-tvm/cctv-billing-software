import "server-only";
import { FieldValue } from "firebase-admin/firestore";
import { getBillingDb } from "@/lib/firebaseAdminBilling";

export const ADMIN_AUDIT_COLLECTION = "camCrewAdminActivityLogs";

export function adminAuditEntry(context, { action, module, targetId = "", details = "" }) {
  return {
      actorId: String(context.id || ""),
      actorName: String(context.name || "Admin").slice(0, 100),
      actorEmail: String(context.email || "").slice(0, 254),
      actorRole: ["superadmin", "system"].includes(context.role) ? context.role : "admin",
      action: String(action || "activity").slice(0, 80),
      module: String(module || "system").slice(0, 50),
      targetId: String(targetId || "").slice(0, 180),
      details: String(details || "").slice(0, 500),
      createdAt: FieldValue.serverTimestamp(),
  };
}

export async function writeAdminAuditLog(context, activity) {
  if (!context) return;
  try {
    await getBillingDb().collection(ADMIN_AUDIT_COLLECTION).add(adminAuditEntry(context, activity));
  } catch (error) {
    console.error("Admin activity log write failed:", error?.message);
  }
}
