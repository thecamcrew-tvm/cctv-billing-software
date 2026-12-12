
"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ShieldCheck, Users, Activity, Plus, RefreshCw, Pencil,
  KeyRound, UserX, UserCheck, Save, X, Search, LayoutDashboard,
  ChevronDown, ChevronUp, Check, Lock, Mail, User, CalendarDays,
  AlertCircle, Eye, EyeOff, Settings2, ClipboardList, Clock,
  MoreHorizontal, Trash2, CheckCircle2, XCircle
} from "lucide-react";

import {
  ADMIN_PERMISSION_MODULES,
  ADMIN_PERMISSION_TEMPLATES,
  normalizeAdminPermissions,
  permissionsForTemplate,
} from "@/lib/adminPermissions";

const API = "/api/admin/sub-admins";

const TEMPLATE_INFO = {
  service_billing: "Manage service requests and create invoices.",
  service_only: "Access service management features only.",
  billing_only: "Access invoicing, customers and billing features.",
  read_only: "View permitted sections without editing.",
  custom: "Choose individual permissions for this account.",
};

const emptyForm = () => ({
  name: "",
  email: "",
  password: "",
  template: "service_billing",
  permissions: permissionsForTemplate("service_billing"),
});

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getErrorMessage(data, fallback) {
  return data?.error || data?.message || fallback;
}

async function apiRequest(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(getErrorMessage(data, "Something went wrong."));
  }

  return data;
}

function IconButton({ icon: Icon, label, onClick, danger = false, disabled = false }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className={`inline-flex items-center justify-center gap-2 rounded-xl border px-3 py-2 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${
        danger
          ? "border-red-200 bg-white text-red-600 hover:bg-red-50"
          : "border-slate-200 bg-white text-slate-700 hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700"
      }`}
    >
      <Icon size={16} />
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}

function StatusBadge({ active }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${
      active
        ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
        : "bg-slate-100 text-slate-500 ring-1 ring-slate-200"
    }`}>
      <span className={`h-1.5 w-1.5 rounded-full ${active ? "bg-emerald-500" : "bg-slate-400"}`} />
      {active ? "Active" : "Inactive"}
    </span>
  );
}

function Modal({ title, description, onClose, children, width = "max-w-xl" }) {
  const titleId = useId();
  const descriptionId = useId();
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-950/50 p-4 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section role="dialog" aria-modal="true" aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        onKeyDown={event => { if (event.key === "Escape") onClose(); }}
        className={`my-auto w-full ${width} overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl`}>
        <header className="flex items-start justify-between gap-4 border-b border-slate-100 bg-gradient-to-r from-blue-50 to-white px-6 py-5">
          <div>
            <h2 id={titleId} className="text-lg font-extrabold text-slate-900">{title}</h2>
            {description && <p id={descriptionId} className="mt-1 text-sm text-slate-500">{description}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-2 text-slate-400 transition hover:bg-white hover:text-slate-800"
            aria-label="Close dialog"
          >
            <X size={19} />
          </button>
        </header>
        <div className="max-h-[75vh] overflow-y-auto p-6">{children}</div>
      </section>
    </div>
  );
}

function Field({ label, icon: Icon, hint, children }) {
  return (
    <label className="block">
      <span className="mb-2 flex items-center gap-2 text-sm font-bold text-slate-700">
        {Icon && <Icon size={15} className="text-blue-600" />}
        {label}
      </span>
      {children}
      {hint && <span className="mt-1.5 block text-xs text-slate-400">{hint}</span>}
    </label>
  );
}

const inputClass =
  "w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-blue-400 focus:ring-4 focus:ring-blue-100";

function PermissionEditor({ value, onChange }) {
  const permissions = normalizeAdminPermissions(value);

  const toggle = (moduleId, action, checked) => {
    const next = structuredClone(permissions);
    next[moduleId][action] = checked;
    onChange(next);
  };

  const toggleModule = (module, checked) => {
    const next = structuredClone(permissions);
    module.actions.forEach((action) => {
      next[module.id][action] = checked;
    });
    onChange(next);
  };

  const enabledCount = ADMIN_PERMISSION_MODULES.reduce(
    (count, module) =>
      count + module.actions.filter((action) => permissions[module.id]?.[action]).length,
    0
  );

  const totalCount = ADMIN_PERMISSION_MODULES.reduce(
    (count, module) => count + module.actions.length,
    0
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between rounded-2xl border border-blue-100 bg-blue-50/70 p-4">
        <div>
          <p className="text-sm font-extrabold text-blue-950">Permission overview</p>
          <p className="mt-1 text-xs text-blue-700">
            Select exactly what this Admin can access.
          </p>
        </div>
        <div className="text-right">
          <p className="text-2xl font-black text-blue-700">{enabledCount}/{totalCount}</p>
          <p className="text-[10px] font-bold uppercase tracking-wider text-blue-500">Enabled</p>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {ADMIN_PERMISSION_MODULES.map((module) => {
          const enabled = module.actions.filter(
            (action) => permissions[module.id]?.[action]
          ).length;
          const allEnabled = enabled === module.actions.length;

          return (
            <div key={module.id} className="rounded-2xl border border-slate-200 bg-white p-4 transition hover:border-blue-200 hover:shadow-sm">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-extrabold text-slate-800">{module.label}</h4>
                  <p className="mt-0.5 text-xs text-slate-400">{enabled} of {module.actions.length} enabled</p>
                </div>
                <button
                  type="button"
                  onClick={() => toggleModule(module, !allEnabled)}
                  className="rounded-lg px-2.5 py-1.5 text-xs font-bold text-blue-700 hover:bg-blue-50"
                >
                  {allEnabled ? "Clear all" : "Select all"}
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                {module.actions.map((action) => {
                  const checked = permissions[module.id]?.[action] === true;
                  return (
                    <label
                      key={action}
                      className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold capitalize transition ${
                        checked
                          ? "border-blue-200 bg-blue-50 text-blue-800"
                          : "border-slate-200 bg-slate-50 text-slate-500 hover:border-blue-200"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(event) => toggle(module.id, action, event.target.checked)}
                        className="h-3.5 w-3.5 accent-blue-600"
                      />
                      {action}
                    </label>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function TemplateSelector({ value, onChange }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {ADMIN_PERMISSION_TEMPLATES.map((template) => {
        const selected = value === template.id;
        return (
          <button
            type="button"
            key={template.id}
            onClick={() => onChange(template.id)}
            className={`rounded-2xl border p-4 text-left transition ${
              selected
                ? "border-blue-400 bg-blue-50 ring-2 ring-blue-100"
                : "border-slate-200 bg-white hover:border-blue-200 hover:bg-slate-50"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className={`text-sm font-extrabold ${selected ? "text-blue-800" : "text-slate-800"}`}>
                {template.label}
              </span>
              <span className={`flex h-5 w-5 items-center justify-center rounded-full border ${
                selected ? "border-blue-600 bg-blue-600 text-white" : "border-slate-300"
              }`}>
                {selected && <Check size={12} />}
              </span>
            </div>
            <p className="mt-1.5 text-xs leading-5 text-slate-500">
              {TEMPLATE_INFO[template.id]}
            </p>
          </button>
        );
      })}
    </div>
  );
}

function AccountCard({ account, onEdit, onReset, onToggle, onRevoke, onDelete, busy }) {
  const initials = (account.name || account.email || "SA")
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");

  const permissionCount = ADMIN_PERMISSION_MODULES.reduce(
    (count, module) =>
      count + module.actions.filter(
        (action) => account.permissions?.[module.id]?.[action] === true
      ).length,
    0
  );

  const templateLabel =
    ADMIN_PERMISSION_TEMPLATES.find((item) => item.id === account.template)?.label ||
    "Custom Permissions";

  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:border-blue-200 hover:shadow-md">
      <div className="flex items-start gap-3">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-blue-600 to-blue-800 text-sm font-black text-white shadow-sm">
          {initials}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate font-extrabold text-slate-900">{account.name}</h3>
            <StatusBadge active={account.isActive !== false} />
          </div>
          <p className="mt-1 flex items-center gap-1.5 break-all text-sm text-slate-500">
            <Mail size={13} className="shrink-0" /> {account.email}
          </p>
        </div>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-3">
        <div className="rounded-xl bg-slate-50 p-3">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Admin · Permission template</p>
          <p className="mt-1 text-xs font-bold text-slate-700">{templateLabel}</p>
        </div>
        <div className="rounded-xl bg-slate-50 p-3">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Permissions</p>
          <p className="mt-1 text-xs font-bold text-slate-700">{permissionCount} enabled</p>
        </div>
      </div>

      <div className="mt-4 flex items-center gap-2 text-xs text-slate-400">
        <CalendarDays size={14} />
        Created {formatDate(account.createdAt)}
      </div>
      <p className="mt-2 text-xs text-slate-500">Last successful login {account.lastLoginAt ? formatDate(account.lastLoginAt) : "unavailable"}</p>

      <div className="mt-5 flex flex-wrap gap-2 border-t border-slate-100 pt-4">
        <IconButton icon={Pencil} label="Edit" onClick={() => onEdit(account)} disabled={busy} />
        <IconButton icon={KeyRound} label="Reset password" onClick={() => onReset(account)} disabled={busy} />
        <IconButton icon={Lock} label="Revoke sessions" onClick={() => onRevoke(account)} disabled={busy || !account.isActive} />
        <IconButton
          icon={account.isActive === false ? UserCheck : UserX}
          label={account.isActive === false ? "Activate" : "Deactivate"}
          onClick={() => onToggle(account)}
          danger={account.isActive !== false}
          disabled={busy}
        />
        {onDelete && <button type="button" onClick={() => onDelete(account)} disabled={busy}
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-red-200 bg-white px-3 py-2 text-sm font-semibold text-red-600 transition hover:bg-red-50 disabled:opacity-50">
          <Trash2 size={16} aria-hidden="true" /> Delete
        </button>}
      </div>
    </article>
  );
}

export default function SubAdminManagement({ admin }) {
  const canDelete = admin?.role === "superadmin";
  const [activeTab, setActiveTab] = useState("accounts");
  const [accounts, setAccounts] = useState([]);
  const [logs, setLogs] = useState([]);
  const [logCursor, setLogCursor] = useState(null);
  const [loadingMoreLogs, setLoadingMoreLogs] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyAccountId, setBusyAccountId] = useState(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [search, setSearch] = useState("");

  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState(emptyForm);
  const [showCreatePassword, setShowCreatePassword] = useState(false);
  const [showCreatePermissions, setShowCreatePermissions] = useState(false);

  const [editing, setEditing] = useState(null);
  const [editForm, setEditForm] = useState(null);
  const [showEditPermissions, setShowEditPermissions] = useState(false);

  const [resetTarget, setResetTarget] = useState(null);
  const [resetPassword, setResetPassword] = useState("");
  const [showResetPassword, setShowResetPassword] = useState(false);

  const [confirmTarget, setConfirmTarget] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteError, setDeleteError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const deletePending = useRef(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const [accountData, logData] = await Promise.all([
        apiRequest(API),
        apiRequest("/api/admin/activity-logs"),
      ]);

      setAccounts(
        accountData.subAdmins ||
        accountData.accounts ||
        accountData.data ||
        []
      );

      setLogs(
        logData.logs ||
        logData.activityLogs ||
        logData.data ||
        []
      );
      setLogCursor(logData.nextCursor);
    } catch (err) {
      setError(err.message || "Unable to load Admin information.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  function openDelete(account) {
    setDeleteTarget(account);
    setDeleteError("");
    setSuccess("");
  }

  function closeDelete() {
    if (!deletePending.current) setDeleteTarget(null);
  }

  async function deleteAccount() {
    if (!canDelete || !deleteTarget || deletePending.current) return;
    const { id } = deleteTarget;
    deletePending.current = true;
    setDeleting(true);
    setDeleteError("");
    setError("");
    try {
      const result = await apiRequest(`${API}/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (result.success !== true) throw new Error("Account deletion could not be confirmed.");
      setAccounts(current => current.filter(account => account.id !== id));
      setDeleteTarget(null);
      setSuccess("Sub-Admin deleted successfully.");
      await loadData();
    } catch (error) {
      setDeleteError(error.message || "Unable to delete the Sub-Admin account.");
    } finally {
      deletePending.current = false;
      setDeleting(false);
    }
  }

  const loadMoreLogs = async () => {
    if (!logCursor || loadingMoreLogs) return;
    setLoadingMoreLogs(true);
    setError("");
    try {
      const page = await apiRequest(`/api/admin/activity-logs?cursor=${encodeURIComponent(logCursor)}`);
      setLogs((items) => [...items, ...page.logs]);
      setLogCursor(page.nextCursor);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoadingMoreLogs(false);
    }
  };

  const revokeSessions = async (account) => {
    if (!window.confirm(`Sign out all sessions for ${account.name}?`)) return;
    setBusyAccountId(account.id);
    setError("");
    setSuccess("");
    try {
      await apiRequest(`${API}/${account.id}`, {
        method: "PATCH",
        body: JSON.stringify({ revokeSessions: true }),
      });
      setSuccess("Admin sessions revoked.");
      await loadData();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyAccountId(null);
    }
  };

  const filteredAccounts = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return accounts;

    return accounts.filter((account) =>
      [account.name, account.email, account.template]
        .filter(Boolean)
        .some((value) => value.toLowerCase().includes(query))
    );
  }, [accounts, search]);

  const stats = useMemo(() => ({
    total: accounts.length,
    active: accounts.filter((item) => item.isActive !== false).length,
    inactive: accounts.filter((item) => item.isActive === false).length,
    custom: accounts.filter((item) => item.template === "custom").length,
  }), [accounts]);

  const clearMessages = () => {
    setError("");
    setSuccess("");
  };

  const updateCreateTemplate = (template) => {
    setCreateForm((current) => ({
      ...current,
      template,
      permissions: permissionsForTemplate(template),
    }));
    setShowCreatePermissions(template === "custom");
  };

  const updateEditTemplate = (template) => {
    setEditForm((current) => ({
      ...current,
      template,
      permissions: permissionsForTemplate(template),
    }));
    setShowEditPermissions(template === "custom");
  };

  const createAccount = async (event) => {
    event.preventDefault();
    clearMessages();
    setSaving(true);

    try {
      await apiRequest(API, {
        method: "POST",
        body: JSON.stringify({
          name: createForm.name.trim(),
          email: createForm.email.trim(),
          password: createForm.password,
          template: createForm.template,
          ...(createForm.template === "custom"
            ? { permissions: createForm.permissions }
            : {}),
        }),
      });

      setCreateOpen(false);
      setCreateForm(emptyForm());
      setShowCreatePermissions(false);
      setSuccess("Admin account created successfully.");
      await loadData();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const openEdit = (account) => {
    setEditing(account);
    setEditForm({
      name: account.name || "",
      template: account.template || "custom",
      permissions: normalizeAdminPermissions(account.permissions),
    });
    setShowEditPermissions(account.template === "custom");
    clearMessages();
  };

  const saveEdit = async (event) => {
    event.preventDefault();
    if (!editing || !editForm) return;

    clearMessages();
    setSaving(true);

    try {
      await apiRequest(`${API}/${editing.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: editForm.name.trim(),
          ...(editForm.template !== editing.template ? { template: editForm.template } : {}),
          ...(editForm.template === "custom"
            ? { permissions: editForm.permissions }
            : {}),
        }),
      });

      setEditing(null);
      setEditForm(null);
      setSuccess("Admin details updated successfully.");
      await loadData();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async () => {
    if (!confirmTarget) return;

    const account = confirmTarget;
    const nextActive = account.isActive === false;

    setBusyAccountId(account.id);
    clearMessages();

    try {
      await apiRequest(`${API}/${account.id}`, {
        method: "PATCH",
        body: JSON.stringify({ isActive: nextActive }),
      });

      setConfirmTarget(null);
      setSuccess(nextActive
        ? "Admin account activated."
        : "Admin account deactivated."
      );
      await loadData();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyAccountId(null);
    }
  };

  const savePassword = async (event) => {
    event.preventDefault();
    if (!resetTarget) return;

    clearMessages();
    setSaving(true);

    try {
      await apiRequest(`${API}/${resetTarget.id}/reset-password`, {
        method: "POST",
        body: JSON.stringify({ password: resetPassword }),
      });

      setResetTarget(null);
      setResetPassword("");
      setSuccess("Password reset successfully.");
      await loadData();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="min-h-screen bg-slate-50 p-4 text-slate-800 sm:p-6 lg:p-8">
      <div className="mx-auto max-w-7xl space-y-6">

        {/* Page heading */}
        <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-blue-800 via-blue-700 to-blue-600 p-6 text-white shadow-lg sm:p-8">
          <div className="pointer-events-none absolute -right-16 -top-24 h-72 w-72 rounded-full border-[35px] border-white/10" />
          <div className="pointer-events-none absolute -bottom-28 right-44 h-64 w-64 rounded-full bg-white/5" />

          <div className="relative flex flex-col justify-between gap-6 sm:flex-row sm:items-center">
            <div>
              <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-bold text-blue-50">
                <ShieldCheck size={14} /> ADMINISTRATION
              </div>
              <h1 className="text-2xl font-black tracking-tight sm:text-3xl">
                Admin Management
              </h1>
              <p className="mt-2 max-w-xl text-sm leading-6 text-blue-100">
                Manage administrator accounts, control access permissions and monitor account activity.
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={loadData}
                disabled={loading}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/25 bg-white/10 px-4 py-3 text-sm font-bold text-white transition hover:bg-white/20 disabled:opacity-50"
              >
                <RefreshCw size={16} className={loading ? "animate-spin" : ""} />
                Refresh
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreateForm(emptyForm());
                  setCreateOpen(true);
                  clearMessages();
                }}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-extrabold text-blue-800 shadow-md transition hover:bg-blue-50"
              >
                <Plus size={17} /> Add Admin
              </button>
            </div>
          </div>
        </section>

        {/* Notifications */}
        {error && (
          <div role="alert" className="flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            <AlertCircle size={19} className="mt-0.5 shrink-0" />
            <span className="flex-1">{error}</span>
            <button type="button" onClick={() => setError("")} aria-label="Dismiss error">
              <X size={17} />
            </button>
          </div>
        )}

        {success && (
          <div role="status" className="flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-semibold text-emerald-700">
            <CheckCircle2 size={19} />
            <span className="flex-1">{success}</span>
            <button type="button" onClick={() => setSuccess("")} aria-label="Dismiss message">
              <X size={17} />
            </button>
          </div>
        )}

        {/* Summary cards */}
        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            { label: "Total Admins", value: stats.total, icon: Users, style: "bg-blue-50 text-blue-700" },
            { label: "Active Accounts", value: stats.active, icon: CheckCircle2, style: "bg-emerald-50 text-emerald-700" },
            { label: "Inactive Accounts", value: stats.inactive, icon: UserX, style: "bg-slate-100 text-slate-600" },
            { label: "Custom Roles", value: stats.custom, icon: Settings2, style: "bg-violet-50 text-violet-700" },
          ].map((item) => (
            <div key={item.label} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <div className={`flex h-10 w-10 items-center justify-center rounded-xl ${item.style}`}>
                  <item.icon size={19} />
                </div>
                <span className="text-2xl font-black tabular-nums text-slate-900">{item.value}</span>
              </div>
              <p className="mt-3 text-xs font-bold text-slate-500 sm:text-sm">{item.label}</p>
            </div>
          ))}
        </section>

        {/* Navigation */}
        <section className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="inline-flex w-fit rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
            <button
              type="button"
              onClick={() => setActiveTab("accounts")}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-bold transition ${
                activeTab === "accounts"
                  ? "bg-blue-700 text-white shadow-sm"
                  : "text-slate-500 hover:bg-slate-50 hover:text-slate-800"
              }`}
            >
              <Users size={16} /> Admins
              <span className={`rounded-full px-2 py-0.5 text-[10px] ${
                activeTab === "accounts" ? "bg-white/20 text-white" : "bg-slate-100 text-slate-500"
              }`}>{accounts.length}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("logs")}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-bold transition ${
                activeTab === "logs"
                  ? "bg-blue-700 text-white shadow-sm"
                  : "text-slate-500 hover:bg-slate-50 hover:text-slate-800"
              }`}
            >
              <Activity size={16} /> Activity Logs
            </button>
          </div>

          {activeTab === "accounts" && (
            <div className="relative w-full sm:max-w-sm">
              <Search size={17} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search by name, email or role..."
                className={`${inputClass} pl-10 pr-10`}
                aria-label="Search Admins"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  aria-label="Clear search"
                >
                  <X size={16} />
                </button>
              )}
            </div>
          )}
        </section>

        {/* Accounts */}
        {activeTab === "accounts" && (
          <section>
            {loading ? (
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {[1, 2, 3].map((item) => (
                  <div key={item} className="h-56 animate-pulse rounded-2xl border border-slate-200 bg-white" />
                ))}
              </div>
            ) : filteredAccounts.length === 0 ? (
              <div className="rounded-3xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
                  <Users size={25} />
                </div>
                <h3 className="mt-4 text-lg font-extrabold text-slate-800">
                  {search ? "No matching accounts" : "No Admins yet"}
                </h3>
                <p className="mx-auto mt-2 max-w-sm text-sm text-slate-500">
                  {search
                    ? "Try a different name, email address or role."
                    : "Create your first Admin account to delegate access safely."}
                </p>
                {!search && (
                  <button
                    type="button"
                    onClick={() => setCreateOpen(true)}
                    className="mt-5 inline-flex items-center gap-2 rounded-xl bg-blue-700 px-5 py-3 text-sm font-bold text-white hover:bg-blue-800"
                  >
                    <Plus size={16} /> Create Admin
                  </button>
                )}
              </div>
            ) : (
              <>
                <div className="mb-4 flex items-center justify-between">
                  <p className="text-sm text-slate-500">
                    Showing <strong className="text-slate-800">{filteredAccounts.length}</strong> of {accounts.length} accounts
                  </p>
                </div>
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {filteredAccounts.map((account) => (
                    <AccountCard
                      key={account.id}
                      account={account}
                      onEdit={openEdit}
                      onReset={(item) => {
                        setResetTarget(item);
                        setResetPassword("");
                        setShowResetPassword(false);
                      }}
                      onToggle={setConfirmTarget}
                      onRevoke={revokeSessions}
                      onDelete={canDelete && account.id !== admin.id ? openDelete : undefined}
                      busy={busyAccountId === account.id || deleting}
                    />
                  ))}
                </div>
              </>
            )}
          </section>
        )}

        {/* Activity logs */}
        {activeTab === "logs" && (
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-slate-100 p-5">
              <div>
                <h2 className="font-extrabold text-slate-900">Activity History</h2>
                <p className="mt-1 text-xs text-slate-500">Recent administrator actions and account changes.</p>
              </div>
              <div className="rounded-xl bg-blue-50 p-3 text-blue-700">
                <ClipboardList size={20} />
              </div>
            </div>

            {loading ? (
              <div className="space-y-3 p-5">
                {[1, 2, 3].map((item) => (
                  <div key={item} className="h-16 animate-pulse rounded-xl bg-slate-100" />
                ))}
              </div>
            ) : logs.length === 0 ? (
              <div className="px-6 py-16 text-center">
                <Activity size={30} className="mx-auto text-slate-300" />
                <p className="mt-3 font-bold text-slate-700">No activity recorded</p>
                <p className="mt-1 text-sm text-slate-400">Administrator activity will appear here.</p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {logs.map((log, index) => (
                  <article key={log.id || index} className="flex gap-3 p-4 transition hover:bg-slate-50 sm:gap-4 sm:px-5">
                    <div className="mt-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
                      <Activity size={17} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-extrabold text-slate-800">
                          {log.action || log.activity || "Administrator activity"}
                        </p>
                        {log.module && (
                          <span className="rounded-md bg-slate-100 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-slate-500">
                            {log.module}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-sm text-slate-600">
                        {log.details || log.description || "No additional details"}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
                        <span className="inline-flex items-center gap-1">
                          <User size={12} /> {log.actorName || log.actorEmail || "Administrator"}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Clock size={12} /> {formatDate(log.createdAt || log.timestamp)}
                        </span>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
            {logCursor && !loading && (
              <button type="button" className="btn btn-outline m-4" disabled={loadingMoreLogs} onClick={loadMoreLogs}>
                {loadingMoreLogs ? "Loading activity…" : "Load older activity"}
              </button>
            )}
          </section>
        )}

        <footer className="flex flex-wrap items-center justify-center gap-2 pb-4 text-xs text-slate-400">
          <ShieldCheck size={14} />
          Admin access is controlled by the assigned permissions.
        </footer>
      </div>

      {/* Create account */}
      {createOpen && (
        <Modal
          title="Create Admin"
          description="Create an account and choose the access level."
          onClose={() => !saving && setCreateOpen(false)}
          width="max-w-3xl"
        >
          <form onSubmit={createAccount} className="space-y-6">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Full name" icon={User}>
                <input
                  required
                  minLength={2}
                  maxLength={100}
                  value={createForm.name}
                  onChange={(event) => setCreateForm({ ...createForm, name: event.target.value })}
                  placeholder="Enter full name"
                  className={inputClass}
                />
              </Field>

              <Field label="Email address" icon={Mail}>
                <input
                  required
                  type="email"
                  value={createForm.email}
                  onChange={(event) => setCreateForm({ ...createForm, email: event.target.value })}
                  placeholder="admin@example.com"
                  className={inputClass}
                />
              </Field>

              <div className="sm:col-span-2">
                <Field label="Initial password" icon={Lock} hint="Use at least 12 characters. Share the password securely with the account owner.">
                  <div className="relative">
                    <input
                      required
                      minLength={12}
                      maxLength={128}
                      type={showCreatePassword ? "text" : "password"}
                      value={createForm.password}
                      onChange={(event) => setCreateForm({ ...createForm, password: event.target.value })}
                      placeholder="Enter a strong password"
                      className={`${inputClass} pr-12`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowCreatePassword(!showCreatePassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                      aria-label={showCreatePassword ? "Hide password" : "Show password"}
                    >
                      {showCreatePassword ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                </Field>
              </div>
            </div>

            <div className="border-t border-slate-100 pt-5">
              <div className="mb-3">
                <h3 className="font-extrabold text-slate-900">Choose access template</h3>
                <p className="mt-1 text-xs text-slate-500">You can select a permission template or configure individual permissions.</p>
              </div>
              <TemplateSelector value={createForm.template} onChange={updateCreateTemplate} />
            </div>

            {createForm.template === "custom" && (
              <div className="border-t border-slate-100 pt-5">
                <button
                  type="button"
                  onClick={() => setShowCreatePermissions(!showCreatePermissions)}
                  className="mb-4 flex w-full items-center justify-between rounded-xl bg-blue-50 p-3 text-sm font-bold text-blue-800"
                >
                  Configure individual permissions
                  {showCreatePermissions ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
                </button>
                {showCreatePermissions && (
                  <PermissionEditor
                    value={createForm.permissions}
                    onChange={(permissions) => setCreateForm({ ...createForm, permissions })}
                  />
                )}
              </div>
            )}

            <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-5 sm:flex-row sm:justify-end">
              <button type="button" onClick={() => setCreateOpen(false)} disabled={saving} className="rounded-xl border border-slate-200 px-5 py-3 text-sm font-bold text-slate-600 hover:bg-slate-50">
                Cancel
              </button>
              <button type="submit" disabled={saving} className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-700 px-6 py-3 text-sm font-extrabold text-white shadow-sm hover:bg-blue-800 disabled:opacity-50">
                {saving ? <RefreshCw size={16} className="animate-spin" /> : <Plus size={16} />}
                {saving ? "Creating..." : "Create Admin"}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Edit account */}
      {editing && editForm && (
        <Modal
          title="Edit Admin"
          description={`Update account details and access for ${editing.email}.`}
          onClose={() => !saving && setEditing(null)}
          width="max-w-3xl"
        >
          <form onSubmit={saveEdit} className="space-y-6">
            <Field label="Full name" icon={User}>
              <input
                required
                minLength={2}
                maxLength={100}
                value={editForm.name}
                onChange={(event) => setEditForm({ ...editForm, name: event.target.value })}
                className={inputClass}
              />
            </Field>

            <div>
              <h3 className="mb-3 font-extrabold text-slate-900">Access template</h3>
              <TemplateSelector value={editForm.template} onChange={updateEditTemplate} />
            </div>

            {editForm.template === "custom" && (
              <div>
                <button
                  type="button"
                  onClick={() => setShowEditPermissions(!showEditPermissions)}
                  className="mb-4 flex w-full items-center justify-between rounded-xl bg-blue-50 p-3 text-sm font-bold text-blue-800"
                >
                  Configure individual permissions
                  {showEditPermissions ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
                </button>
                {showEditPermissions && (
                  <PermissionEditor
                    value={editForm.permissions}
                    onChange={(permissions) => setEditForm({ ...editForm, permissions })}
                  />
                )}
              </div>
            )}

            <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-5 sm:flex-row sm:justify-end">
              <button type="button" onClick={() => setEditing(null)} disabled={saving} className="rounded-xl border border-slate-200 px-5 py-3 text-sm font-bold text-slate-600 hover:bg-slate-50">
                Cancel
              </button>
              <button type="submit" disabled={saving} className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-700 px-6 py-3 text-sm font-extrabold text-white hover:bg-blue-800 disabled:opacity-50">
                <Save size={16} /> {saving ? "Saving..." : "Save Changes"}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Reset password */}
      {resetTarget && (
        <Modal
          title="Reset Password"
          description={`Set a new password for ${resetTarget.name || resetTarget.email}.`}
          onClose={() => !saving && setResetTarget(null)}
          width="max-w-md"
        >
          <form onSubmit={savePassword} className="space-y-5">
            <div className="rounded-xl border border-blue-100 bg-blue-50 p-4">
              <p className="text-xs font-bold uppercase tracking-wider text-blue-600">Account</p>
              <p className="mt-1 font-bold text-blue-950">{resetTarget.email}</p>
            </div>
            <Field label="New password" icon={Lock} hint="Minimum 12 characters.">
              <div className="relative">
                <input
                  required
                  minLength={12}
                  maxLength={128}
                  type={showResetPassword ? "text" : "password"}
                  value={resetPassword}
                  onChange={(event) => setResetPassword(event.target.value)}
                  placeholder="Enter new password"
                  className={`${inputClass} pr-12`}
                />
                <button
                  type="button"
                  onClick={() => setShowResetPassword(!showResetPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400"
                  aria-label={showResetPassword ? "Hide password" : "Show password"}
                >
                  {showResetPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </Field>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" onClick={() => setResetTarget(null)} disabled={saving} className="rounded-xl border border-slate-200 px-5 py-3 text-sm font-bold text-slate-600">
                Cancel
              </button>
              <button type="submit" disabled={saving || resetPassword.length < 12} className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-700 px-5 py-3 text-sm font-bold text-white hover:bg-blue-800 disabled:opacity-50">
                <KeyRound size={16} /> {saving ? "Updating..." : "Reset Password"}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {deleteTarget && (
        <Modal title="Delete Sub-Admin?"
          description="Are you sure you want to permanently delete this Sub-Admin account?"
          onClose={closeDelete} width="max-w-md">
          <div className="rounded-xl border border-slate-200 p-4">
            <p className="break-words font-bold text-slate-900">{deleteTarget.name}</p>
            <p className="mb-2 break-all text-sm text-slate-600">{deleteTarget.email}</p>
            <StatusBadge active={deleteTarget.isActive === true} />
          </div>
          <p className="mt-4 rounded-xl bg-red-50 p-4 text-sm text-red-800">
            This action cannot be undone. The account will immediately lose access to the system.
            Existing invoices, service requests and activity history will be preserved.
          </p>
          {deleteError && <p role="alert" className="mt-4 text-sm font-semibold text-red-700">{deleteError}</p>}
          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" autoFocus onClick={closeDelete} disabled={deleting}
              className="rounded-xl border border-slate-200 px-5 py-3 text-sm font-bold text-slate-600 disabled:opacity-50">Cancel</button>
            <button type="button" onClick={deleteAccount} disabled={deleting}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-red-700 px-5 py-3 text-sm font-bold text-white hover:bg-red-800 disabled:opacity-50">
              <Trash2 size={16} aria-hidden="true" /> {deleting ? "Deleting..." : "Delete Admin"}
            </button>
          </div>
        </Modal>
      )}

      {/* Activate / deactivate confirmation */}
      {confirmTarget && (
        <Modal
          title={confirmTarget.isActive === false ? "Activate account?" : "Deactivate account?"}
          description="Please confirm this account status change."
          onClose={() => setConfirmTarget(null)}
          width="max-w-md"
        >
          <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4">
            <AlertCircle size={21} className="mt-0.5 shrink-0 text-amber-600" />
            <div>
              <p className="font-bold text-amber-900">{confirmTarget.name}</p>
              <p className="mt-1 text-sm text-amber-800">
                {confirmTarget.isActive === false
                  ? "This account will be allowed to access the admin portal again."
                  : "This account will lose access to the admin portal."}
              </p>
            </div>
          </div>
          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" onClick={() => setConfirmTarget(null)} className="rounded-xl border border-slate-200 px-5 py-3 text-sm font-bold text-slate-600">
              Cancel
            </button>
            <button
              type="button"
              onClick={toggleActive}
              disabled={busyAccountId === confirmTarget.id}
              className={`inline-flex items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-bold text-white disabled:opacity-50 ${
                confirmTarget.isActive === false
                  ? "bg-emerald-600 hover:bg-emerald-700"
                  : "bg-red-600 hover:bg-red-700"
              }`}
            >
              {busyAccountId === confirmTarget.id
                ? <RefreshCw size={16} className="animate-spin" />
                : confirmTarget.isActive === false
                  ? <UserCheck size={16} />
                  : <UserX size={16} />}
              {confirmTarget.isActive === false ? "Activate Account" : "Deactivate Account"}
            </button>
          </div>
        </Modal>
      )}
    </main>
  );
}
