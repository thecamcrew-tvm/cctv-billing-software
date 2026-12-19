export const ADMIN_PERMISSION_MODULES = [
  { id: "dashboard", label: "Dashboard", actions: ["view"] },
  { id: "service", label: "Service", actions: ["view", "create", "update", "delete"] },
  { id: "workshop", label: "Workshop", actions: ["view"] },
  { id: "newInvoice", label: "New Invoice", actions: ["view", "create"] },
  { id: "invoices", label: "Invoices", actions: ["view", "create", "update", "delete", "print"] },
  { id: "customers", label: "Customers", actions: ["view", "create", "update", "delete"] },
  { id: "inventory", label: "Inventory", actions: ["view", "adjust", "categories"] },
  { id: "products", label: "Products", actions: ["view", "create", "update", "delete"] },
  { id: "payments", label: "Payments", actions: ["view", "update"] },
  { id: "reports", label: "Reports", actions: ["view", "export"] },
  { id: "settings", label: "Settings", actions: ["view", "update"] },
];

export const ADMIN_PERMISSION_TEMPLATES = [
  { id: "service_billing", label: "Service & Billing" },
  { id: "service_only", label: "Service Team" },
  { id: "billing_only", label: "Billing Team" },
  { id: "read_only", label: "Read Only" },
  { id: "custom", label: "Custom Permissions" },
];

export function emptyAdminPermissions() {
  return Object.fromEntries(
    ADMIN_PERMISSION_MODULES.map(({ id, actions }) => [
      id,
      Object.fromEntries(actions.map((action) => [action, false])),
    ])
  );
}

export function permissionsForTemplate(template = "service_billing") {
  const permissions = emptyAdminPermissions();
  const enable = (module, ...actions) => {
    for (const action of actions) permissions[module][action] = true;
  };

  if (template === "service_billing") {
    enable("dashboard", "view");
    enable("service", "view", "create", "update");
    enable("newInvoice", "view", "create");
  } else if (template === "service_only") {
    enable("dashboard", "view");
    enable("service", "view", "create", "update");
  } else if (template === "billing_only") {
    enable("dashboard", "view");
    enable("newInvoice", "view", "create");
    enable("invoices", "view", "create", "update", "print");
    enable("customers", "view", "create");
    enable("products", "view");
    enable("payments", "view", "update");
  } else if (template === "read_only") {
    enable("dashboard", "view");
    enable("service", "view");
    enable("invoices", "view", "print");
    enable("customers", "view");
    enable("products", "view");
    enable("payments", "view");
    enable("reports", "view");
  }
  return permissions;
}

export function normalizeAdminPermissions(input) {
  const defaults = emptyAdminPermissions();
  if (!input || typeof input !== "object" || Array.isArray(input)) return defaults;
  for (const { id, actions } of ADMIN_PERMISSION_MODULES) {
    for (const action of actions) {
      defaults[id][action] = input?.[id]?.[action] === true;
    }
  }
  return defaults;
}

export function hasAdminPermission(context, module, action) {
  if (context?.role === "superadmin") return true;
  return context?.role === "admin" &&
    context?.permissions?.[module]?.[action] === true;
}

export function hasAnyAdminPermission(context, checks) {
  return checks.some(([module, action]) => hasAdminPermission(context, module, action));
}

// Navigation only. Server routes validate their own sessions and permissions.
export function canOpenDashboardPage(admin, page) {
  if (admin?.role === "superadmin") return true;
  const permissions = admin?.permissions;
  if (page === "admin-management") return false;
  if (page === "invoice-detail") return permissions?.invoices?.view === true;
  if (page === "workshop" && permissions?.service?.view !== true) return false;
  if (page === "new-invoice") {
    return (permissions?.newInvoice?.view === true && permissions?.newInvoice?.create === true)
      || permissions?.invoices?.create === true;
  }
  return permissions?.[page]?.view === true;
}
