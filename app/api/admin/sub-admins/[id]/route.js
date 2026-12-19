import { INVALID_JSON, readRequestJson } from "@/lib/requestJson";
import { adminJson as json } from "@/app/api/admin/json";
import { FieldValue } from "firebase-admin/firestore";
import { getCurrentBillingAdminContext } from "@/lib/billingServerAuth";
import { getBillingDb } from "@/lib/firebaseAdminBilling";
import { ADMIN_PERMISSION_TEMPLATES, normalizeAdminPermissions, permissionsForTemplate } from "@/lib/adminPermissions";
import { ADMIN_AUDIT_COLLECTION, adminAuditEntry, writeAdminAuditLog } from "@/lib/adminAudit";
import { normalizeStoredAdminRole, ROLES } from "@/lib/adminRoles";

export const runtime = "nodejs";

export async function DELETE(_request, { params }) {
  const context = await getCurrentBillingAdminContext();
  if (context?.role !== ROLES.SUPER_ADMIN) return json({ error: "Super Admin access required." }, context ? 403 : 401);

  const { id } = await params;
  if (id === context.id) return json({ error: "You cannot delete your own account." }, 403);
  if (id === "super-admin") return json({ error: "The Super Admin account cannot be deleted." }, 403);
  if (typeof id !== "string" || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)) {
    return json({ error: "Invalid account ID." }, 400);
  }

  try {
    const db = getBillingDb();
    const ref = db.collection("camCrewSubAdmins").doc(id);
    const audit = db.collection(ADMIN_AUDIT_COLLECTION).doc();
    const result = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) return "missing";
      const account = snapshot.data();
      const email = String(account.email || "").trim().slice(0, 254);
      const protectedEmail = String(process.env.ADMIN_EMAIL || "").trim().toLowerCase();
      if ((protectedEmail && email.toLowerCase() === protectedEmail) ||
          (account.role !== undefined && normalizeStoredAdminRole(account.role) !== ROLES.ADMIN)) {
        return "protected";
      }

      const name = String(account.name || "").trim().slice(0, 100);
      transaction.delete(ref);
      transaction.create(audit, {
        ...adminAuditEntry(context, {
          action: "subadmin.deleted", module: "subAdmins", targetId: id,
          details: `Deleted Sub-Admin ${name} (${email}).`,
        }),
        targetName: name,
        targetEmail: email,
        result: "success",
      });
      return "deleted";
    });

    if (result === "missing") return json({ error: "Sub-Admin account not found." }, 404);
    if (result === "protected") return json({ error: "Only Sub-Admin accounts can be deleted." }, 403);
    return json({ success: true });
  } catch (error) {
    console.error("Sub-Admin deletion failed:", error?.code || error?.name);
    return json({ error: "Unable to delete the Sub-Admin account. Try again." }, 503);
  }
}

export async function PATCH(request, { params }) {
  const context = await getCurrentBillingAdminContext();
  if (context?.role !== "superadmin") return json({ error: "Super Admin access required." }, context ? 403 : 401);
  try {
    const { id } = await params;
    if (!/^[a-f\d-]{36}$/i.test(String(id || ""))) return json({ error: "Invalid account ID." }, 400);
    const body = await readRequestJson(request);
    if (body === INVALID_JSON) return json({ error: "Invalid JSON body." }, 400);
    const ref = getBillingDb().collection("camCrewSubAdmins").doc(id);
    const snapshot = await ref.get();
    if (!snapshot.exists) return json({ error: "Sub-Admin account not found." }, 404);
    const saved = snapshot.data() || {};
    const update = { updatedAt: new Date() };
    if (body?.name !== undefined) {
      const name = String(body.name || "").trim().slice(0, 100);
      if (name.length < 2) return json({ error: "Name must contain at least 2 characters." }, 400);
      update.name = name;
    }
    if (body?.template !== undefined || body?.permissions !== undefined) {
      const template = ADMIN_PERMISSION_TEMPLATES.some((item) => item.id === body.template) ? body.template : "custom";
      update.template = template;
      update.permissions = template === "custom"
        ? normalizeAdminPermissions(body.permissions)
        : permissionsForTemplate(template);
    }
    if (body?.isActive !== undefined) {
      if (typeof body.isActive !== "boolean") return json({ error: "Invalid active status." }, 400);
      update.isActive = body.isActive;
    }
    if (body?.revokeSessions !== undefined && body.revokeSessions !== true) {
      return json({ error: "Invalid session revocation request." }, 400);
    }
    if (body?.isActive !== undefined || body?.revokeSessions === true) update.sessionVersion = FieldValue.increment(1);
    await ref.update(update);
    await writeAdminAuditLog(context, {
      action: body?.isActive === false ? "subadmin.deactivated" : body?.isActive === true ? "subadmin.reactivated" : body?.revokeSessions ? "subadmin.sessions_revoked" : "subadmin.updated",
      module: "subAdmins", targetId: id,
      details: `Updated Sub-Admin account ${String(saved.email || "")}.`,
    });
    return json({ success: true });
  } catch (error) {
    console.error("Sub-Admin update failed:", error?.message);
    return json({ error: "Unable to update the Sub-Admin account." }, 503);
  }
}
