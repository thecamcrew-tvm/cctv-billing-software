export const ROLES = Object.freeze({
  SUPER_ADMIN: "superadmin",
  ADMIN: "admin",
});

export function normalizeStoredAdminRole(role) {
  if (role === ROLES.SUPER_ADMIN || role === "super_admin") return ROLES.SUPER_ADMIN;
  if (role === ROLES.ADMIN || role === "sub_admin") return ROLES.ADMIN;
  return null;
}
