import { INVALID_JSON, readRequestJson } from "@/lib/requestJson";
import { randomUUID } from "node:crypto";
import { adminJson as json } from "@/app/api/admin/json";
import { getCurrentBillingAdminContext } from "@/lib/billingServerAuth";
import { getBillingDb } from "@/lib/firebaseAdminBilling";
import { hashSubAdminPassword } from "@/lib/subAdminPasswords";
import { ADMIN_PERMISSION_TEMPLATES, normalizeAdminPermissions, permissionsForTemplate } from "@/lib/adminPermissions";
import { writeAdminAuditLog } from "@/lib/adminAudit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const isSuper = (context) => context?.role === "superadmin";
const validEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

export async function GET() {
  const context = await getCurrentBillingAdminContext();
  if (!isSuper(context)) return json({ error: "Super Admin access required." }, context ? 403 : 401);
  try {
    const snapshot = await getBillingDb().collection("camCrewSubAdmins").orderBy("createdAt", "desc").limit(500).get();
    const subAdmins = snapshot.docs.map((doc) => {
      const item = doc.data() || {};
      return {
        id: doc.id,
        name: String(item.name || ""),
        email: String(item.email || ""),
        template: String(item.template || "custom"),
        role: "admin",
        permissions: normalizeAdminPermissions(item.permissions),
        isActive: item.isActive === true,
        createdAt: item.createdAt?.toDate?.()?.toISOString?.() || null,
        updatedAt: item.updatedAt?.toDate?.()?.toISOString?.() || null,
        lastLoginAt: item.lastLoginAt?.toDate?.()?.toISOString?.() || null,
      };
    });
    return json({ subAdmins, templates: ADMIN_PERMISSION_TEMPLATES });
  } catch (error) {
    console.error("Sub-Admin list failed:", error?.message);
    return json({ error: "Unable to load Sub-Admin accounts." }, 503);
  }
}

export async function POST(request) {
  const context = await getCurrentBillingAdminContext();
  if (!isSuper(context)) return json({ error: "Super Admin access required." }, context ? 403 : 401);
  try {
    const body = await readRequestJson(request);
    if (body === INVALID_JSON) return json({ error: "Invalid JSON body." }, 400);
    const name = String(body?.name || "").trim().slice(0, 100);
    const email = String(body?.email || "").trim().toLowerCase();
    const password = String(body?.password || "");
    const template = ADMIN_PERMISSION_TEMPLATES.some((item) => item.id === body?.template) ? body.template : "custom";
    if (name.length < 2) return json({ error: "Enter a name with at least 2 characters." }, 400);
    if (!validEmail(email) || email.length > 254) return json({ error: "Enter a valid email address." }, 400);
    if (password.length < 12 || password.length > 128) return json({ error: "Password must contain 12–128 characters." }, 400);

    const db = getBillingDb();
    const existing = await db.collection("camCrewSubAdmins").where("email", "==", email).limit(1).get();
    if (!existing.empty || email === String(process.env.ADMIN_EMAIL || "").trim().toLowerCase()) {
      return json({ error: "An account with this email already exists." }, 409);
    }
    const id = randomUUID();
    const permissions = template === "custom" ? normalizeAdminPermissions(body?.permissions) : permissionsForTemplate(template);
    const passwordHash = await hashSubAdminPassword(password);
    await db.collection("camCrewSubAdmins").doc(id).create({
      name, email, passwordHash, template, permissions, isActive: true,
      sessionVersion: 1, createdAt: new Date(), updatedAt: new Date(),
      createdBy: context.id,
    });
    await writeAdminAuditLog(context, { action: "subadmin.created", module: "subAdmins", targetId: id, details: `Created Sub-Admin account for ${email}.` });
    return json({ success: true, id }, 201);
  } catch (error) {
    console.error("Sub-Admin create failed:", error?.message);
    return json({ error: "Unable to create the Sub-Admin account." }, 503);
  }
}
