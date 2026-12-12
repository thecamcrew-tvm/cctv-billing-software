import "server-only";
import { cookies } from "next/headers";
import { ADMIN_SESSION_COOKIE, readAdminSession } from "@/lib/adminSession";
import { getBillingDb } from "@/lib/firebaseAdminBilling";
import { normalizeAdminPermissions } from "@/lib/adminPermissions";

async function resolveContext(token) {
  const secret = process.env.ADMIN_SESSION_SECRET;
  if (!secret || secret.length < 32 || !token) return null;
  const session = await readAdminSession(token, secret);
  if (!session) return null;

  if (session.role === "superadmin") {
    return { ...session, role: "superadmin", permissions: null, isActive: true };
  }

  try {
    const snapshot = await getBillingDb().collection("camCrewSubAdmins").doc(session.id).get();
    if (!snapshot.exists) return null;
    const account = snapshot.data() || {};
    if (account.isActive !== true || Number(account.sessionVersion || 0) !== session.sessionVersion) return null;
    return {
      ...session,
      name: String(account.name || session.name),
      email: String(account.email || session.email),
      role: "admin",
      permissions: normalizeAdminPermissions(account.permissions),
      isActive: true,
    };
  } catch (error) {
    console.error("Unable to validate Sub-Admin session:", error?.message);
    return null;
  }
}

export async function getBillingAdminContext(request) {
  const token = request?.cookies?.get?.(ADMIN_SESSION_COOKIE)?.value;
  return resolveContext(token);
}

export async function getCurrentBillingAdminContext() {
  const store = await cookies();
  return resolveContext(store.get(ADMIN_SESSION_COOKIE)?.value);
}

export async function isBillingAdmin(request) {
  return Boolean(await getBillingAdminContext(request));
}
