
"use client";

import { createBrowserMutationId } from "@/lib/browserIds";
import { billingStatusLabel, serviceInvoiceEligible } from "@/lib/serviceInvoice";
import { hasAnyAdminPermission } from "@/lib/adminPermissions";
import { useStore } from "@/lib/store";
import { currency } from "@/lib/data";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  RefreshCw, X, AlertCircle, Wrench, Image as ImageIcon,
  ChevronLeft, ChevronRight, ZoomIn, ExternalLink, Trash2,
  CheckCircle2, User, Camera, Receipt,
} from "lucide-react";
import ServiceWorkspace, { STATUS_OPTIONS } from "./ServiceWorkspace";
import ServiceRequestDrawer, { useServicePanelFocus } from "./ServiceRequestDrawer";

const SERVICE_TYPES = [
  "CCTV Installation",
  "CCTV Repair",
  "Maintenance / AMC",
  "Access Control",
  "Smart Automation",
  "Other Service",
];

import {
  businessDate, CUSTOM_PROGRESS, CUSTOM_PROGRESS_MAX, DESCRIPTION_MAX, EQUIPMENT_BLOCK_MESSAGE,
  findWorkCategory, findWorkProgress, PRODUCT_DETAILS_MAX, WORK_CATEGORIES,
} from "@/lib/serviceWorkCatalog";

const EMPTY_WORK = { category: "", progress: "", custom: "", collect: false, product: "", returnDate: "" };

const STATUS_TRANSITIONS = {
  new: ["in_progress", "cancelled"],
  in_progress: ["in_progress", "completed", "cancelled"],
};

const STATUS_CONFIRMATIONS = {
  completed: {
    title: "Complete Service Request?",
    message: "Are you sure you want to mark this service request as Completed? This action is permanent and the service status cannot be changed again.",
    button: "Confirm Completion",
  },
  cancelled: {
    title: "Cancel Service Request?",
    message: "Are you sure you want to cancel this service request? This action is permanent and the service status cannot be changed again.",
    button: "Confirm Cancellation",
  },
};

const EMPTY_FORM = {
  name: "",
  phone: "",
  email: "",
  serviceType: "CCTV Installation",
  city: "",
  address: "",
  preferredDate: "",
  description: "",
};

const ADMIN_MAX_PHOTOS = 3;
const ADMIN_MAX_UPLOAD_BYTES = 1_200_000;

function servicePhotoUrl(request, photo, index) {
  let requestId = String(
    request?.id ?? request?.requestId ?? request?.docId ?? ""
  ).trim();

  let imageIndex = Number(photo?.index ?? photo?.imageIndex ?? index);

  if (!/^[A-Za-z0-9_-]{1,128}$/.test(requestId)) {
    const savedUrl = String(photo?.url ?? "");

    if (savedUrl.startsWith("/api/admin/client-requests/image?")) {
      const params = new URLSearchParams(savedUrl.split("?")[1] || "");

      requestId = String(
        params.get("requestId") ?? params.get("id") ?? ""
      ).trim();

      imageIndex = Number(
        params.get("index") ?? params.get("imageIndex") ?? imageIndex
      );
    }
  }

  if (
    !/^[A-Za-z0-9_-]{1,128}$/.test(requestId) ||
    !Number.isInteger(imageIndex) ||
    imageIndex < 0 ||
    imageIndex > 2
  ) {
    return null;
  }

  return `/api/admin/client-requests/image?requestId=${encodeURIComponent(requestId)}&index=${imageIndex}`;
}

function ServicePhotoThumbnail({ request, photo, index, onClick }) {
  const [failed, setFailed] = useState(false);
  const url = servicePhotoUrl(request, photo, index);

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!url || failed}
      title={`View photo ${index + 1}`}
      aria-label={`View service photo ${index + 1} for ${request.name}`}
      className="group relative h-[76px] w-[76px] shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-slate-100 transition hover:border-blue-400 hover:ring-2 hover:ring-blue-100 disabled:cursor-not-allowed"
    >
      {!url || failed ? (
        <span className="flex h-full flex-col items-center justify-center gap-1 text-[10px] text-slate-400">
          <ImageIcon size={19} />
          Unavailable
        </span>
      ) : (
        <img
          src={url}
          alt={`Service photo ${index + 1}`}
          loading="lazy"
          referrerPolicy="same-origin"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover transition duration-300 group-hover:scale-110"
        />
      )}

      {url && !failed && (
        <span className="absolute inset-0 flex items-center justify-center bg-slate-950/0 text-white opacity-0 transition group-hover:bg-slate-950/35 group-hover:opacity-100">
          <ZoomIn size={21} />
        </span>
      )}
    </button>
  );
}

function ServicePhotoFullImage({ url, index }) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);

  if (!url || failed) {
    return (
      <div role="alert" className="rounded-2xl border border-red-200 bg-white p-8 text-center text-sm text-red-700">
        This photo could not be loaded. Please check the protected admin image API.
      </div>
    );
  }

  return (
    <div className="grid place-items-center" aria-busy={!loaded}>
      {!loaded && <p role="status" className="px-6 py-4 text-sm text-slate-200">Loading service photo…</p>}
      <img
        src={url}
        alt={`Full size service photo ${index + 1}`}
        referrerPolicy="same-origin"
        onLoad={() => setLoaded(true)}
        onError={() => setFailed(true)}
        className="max-h-[70vh] max-w-full object-contain"
      />
    </div>
  );
}

function ServicePhotoViewer({ request, index, onClose, onChange }) {
  const images = Array.isArray(request?.images) ? request.images : [];
  const selected = images[index];
  const panel = useRef(null);
  useServicePanelFocus(panel, onClose);

  useEffect(() => {
    if (!selected) return;

    const onKeyDown = (event) => {
      if (event.key === "ArrowLeft") {
        onChange((index - 1 + images.length) % images.length);
      }
      if (event.key === "ArrowRight") {
        onChange((index + 1) % images.length);
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [selected, index, images.length, onClose, onChange]);

  if (!selected) return null;

  const url = servicePhotoUrl(request, selected, index);

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/90 p-3 sm:p-6"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={`Service photo ${index + 1} of ${images.length}`}
        className="flex max-h-[96vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl"
      >
        <header className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-4 sm:px-6">
          <div className="min-w-0">
            <h3 className="truncate font-extrabold text-slate-900">
              {request.name || "Service Request"}
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              {request.reference ? `${request.reference} · ` : ""}
              Photo {index + 1} of {images.length}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <a
              href={url || "#"}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => {
                if (!url) event.preventDefault();
              }}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"
            >
              <ExternalLink size={15} />
              <span className="hidden sm:inline">Open photo</span>
            </a>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close photo viewer"
              className="rounded-xl border border-slate-200 p-2 text-slate-600 hover:bg-slate-100"
            >
              <X size={18} />
            </button>
          </div>
        </header>

        <div className="relative flex min-h-[260px] flex-1 items-center justify-center overflow-auto bg-slate-950 p-4 sm:p-6">
          <ServicePhotoFullImage
            key={`${request.id}-${index}`}
            url={url}
            index={index}
          />

          {images.length > 1 && (
            <>
              <button
                type="button"
                onClick={() => onChange((index - 1 + images.length) % images.length)}
                aria-label="Previous photo"
                className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full bg-white p-3 text-slate-700 shadow-lg hover:bg-blue-50"
              >
                <ChevronLeft size={22} />
              </button>
              <button
                type="button"
                onClick={() => onChange((index + 1) % images.length)}
                aria-label="Next photo"
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full bg-white p-3 text-slate-700 shadow-lg hover:bg-blue-50"
              >
                <ChevronRight size={22} />
              </button>
            </>
          )}
        </div>

        <footer className="flex flex-wrap justify-between gap-2 border-t border-slate-100 px-4 py-3 text-xs text-slate-400 sm:px-6">
          <span>Images are accessed through the admin-only API.</span>
          <span>Esc to close · Arrow keys to navigate</span>
        </footer>
      </section>
    </div>
  );
}

async function prepareAdminPhoto(file) {
  if (!file?.type?.startsWith("image/")) {
    throw new Error("Choose an image file.");
  }

  if (file.size > 15_000_000) {
    throw new Error("Photos must be under 15 MB before compression.");
  }

  let bitmap;

  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("Unable to read this photo. Please use a JPEG or PNG image.");
  }

  try {
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1400 / Math.max(bitmap.width, bitmap.height));

    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));

    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not process the selected photo.");

    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

    const compress = (quality) =>
      new Promise((resolve, reject) => {
        canvas.toBlob(
          (blob) => blob
            ? resolve(blob)
            : reject(new Error("Could not compress this photo.")),
          "image/jpeg",
          quality
        );
      });

    let blob = await compress(0.8);

    if (blob.size > ADMIN_MAX_UPLOAD_BYTES) {
      blob = await compress(0.65);
    }

    if (blob.size > ADMIN_MAX_UPLOAD_BYTES) {
      const copy = document.createElement("canvas");
      copy.width = canvas.width;
      copy.height = canvas.height;

      const copyContext = copy.getContext("2d");
      if (!copyContext) throw new Error("Could not resize the selected photo.");

      copyContext.drawImage(canvas, 0, 0);

      canvas.width = Math.max(1, Math.round(canvas.width * 0.7));
      canvas.height = Math.max(1, Math.round(canvas.height * 0.7));

      const resizedContext = canvas.getContext("2d");
      if (!resizedContext) throw new Error("Could not resize the selected photo.");

      resizedContext.drawImage(copy, 0, 0, canvas.width, canvas.height);
      blob = await compress(0.6);
    }

    if (blob.size > ADMIN_MAX_UPLOAD_BYTES) {
      throw new Error("Photo is still too large. Please select a smaller photo.");
    }

    return new File(
      [blob],
      `admin-service-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`,
      { type: "image/jpeg" }
    );
  } finally {
    bitmap.close?.();
  }
}

function Field({ label, required, children, hint }) {
  return (
    <label className="block">
      <span className="mb-2 block text-sm font-bold text-slate-700">
        {label} {required && <span className="text-red-500">*</span>}
      </span>
      {children}
      {hint && <span className="mt-1.5 block text-xs text-slate-400">{hint}</span>}
    </label>
  );
}

const inputClass =
  "mt-1 block w-full rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-blue-400 focus:ring-4 focus:ring-blue-100";

function Modal({ title, subtitle, onClose, children, maxWidth = "max-w-xl", closeDisabled = false }) {
  const panel = useRef(null);
  useServicePanelFocus(panel, () => { if (!closeDisabled) onClose(); });
  useEffect(() => { panel.current?.focus({ preventScroll: true }); }, [title]);
  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center overflow-y-auto bg-slate-950/60 p-3 backdrop-blur-sm sm:p-5"
      role="presentation"
      onMouseDown={(event) => {
        if (!closeDisabled && event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`my-auto w-full ${maxWidth} overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl`}
      >
        <header className="flex items-start justify-between gap-4 border-b border-slate-100 bg-gradient-to-r from-blue-50 to-white px-5 py-5 sm:px-6">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">{title}</h2>
            {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={closeDisabled}
            aria-label="Close dialog"
            className="rounded-xl p-2 text-slate-400 transition hover:bg-white hover:text-slate-800"
          >
            <X size={19} />
          </button>
        </header>
        <div className="max-h-[78vh] overflow-y-auto p-5 sm:p-6">{children}</div>
      </section>
    </div>
  );
}

async function requestDeletion(body) {
  const response = await fetch("/api/admin/client-requests", {
    method: "DELETE",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.success) {
    throw Object.assign(new Error(result.error || "Could not apply the deletion request."), { status: response.status });
  }
  return result;
}

function DeletionNotices({ entries, onUndo }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 100);
    return () => window.clearInterval(timer);
  }, []);
  return <div className="pointer-events-none fixed inset-x-3 bottom-4 z-[70] ml-auto flex max-h-[45dvh] max-w-sm flex-col gap-2 overflow-y-auto sm:left-auto sm:right-5">
    {entries.map((entry) => {
      const seconds = Math.min(10, Math.max(0, Math.ceil((entry.expires - now) / 1000)));
      return <div key={entry.token} className="pointer-events-auto rounded-xl border border-slate-200 bg-white p-3 shadow-lg">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-bold" role="status">Service request deleted.</p>
            <p className="text-xs font-semibold text-slate-700">{entry.reference || entry.id}</p>
            <p className="text-xs text-slate-600">{seconds > 0 ? `Permanent deletion in ${seconds} seconds.` : "Undo period ended. Cleanup is queued."}</p>
          </div>
          <button type="button" className="rounded-lg border border-blue-200 px-3 py-1.5 text-sm font-semibold text-blue-700 disabled:opacity-50"
            aria-label={"Undo deletion for " + (entry.reference || entry.id)}
            disabled={entry.busy || !seconds} onClick={() => void onUndo(entry)}>Undo</button>
        </div>
        <progress className="mt-2 block h-1.5 w-full accent-blue-600" max={10} value={seconds} aria-label="Seconds remaining to undo" />
      </div>;
    })}
  </div>;
}


export default function ServiceRequests({ admin, initialRequest = null, onCreateInvoice, onViewInvoice }) {
  const { invoices } = useStore();
  const [conversion, setConversion] = useState(null);
  const canPrintInvoice = hasAnyAdminPermission(admin, [["invoices", "print"], ["newInvoice", "create"], ["invoices", "create"]]);
  const invoiceById = new Map(invoices.map((invoice) => [invoice.id, invoice]));
  const showBilling = Boolean(onCreateInvoice || onViewInvoice);

  function billing(item) {
    const invoice = onViewInvoice && item.linkedInvoiceId ? item.billingInvoice || invoiceById.get(item.linkedInvoiceId) : null;
    const label = billingStatusLabel(item, item.billingPaymentStatus ? { status: item.billingPaymentStatus } : invoice);
    const tone = {
      "Not Billed": "bg-slate-100 text-slate-700", "Draft Created": "bg-amber-100 text-amber-900",
      Invoiced: "bg-blue-100 text-blue-900", "Partially Paid": "bg-orange-100 text-orange-900",
      Paid: "bg-green-100 text-green-900",
    }[label] || "bg-slate-100 text-slate-700";
    const action = (title, callback) => <button type="button" className="btn btn-outline text-xs" onClick={(event) => {
      const menu = event.currentTarget.closest("details");
      if (menu) { menu.open = false; menu.querySelector("summary")?.focus(); }
      callback();
    }}><Receipt size={14} aria-hidden="true" />{title}</button>;
    let actions = null;
    if (item.billingState === "invoice") {
      if (onViewInvoice && item.linkedInvoiceId) actions = <>
        {action("View Invoice", () => onViewInvoice(item.linkedInvoiceId))}
        {canPrintInvoice && action("Print Invoice", () => onViewInvoice(item.linkedInvoiceId, true))}
        {canPrintInvoice && action("Download Invoice PDF", () => onViewInvoice(item.linkedInvoiceId, true))}
      </>;
    } else if (onCreateInvoice && item.billingState === "draft") {
      actions = action("Continue Invoice", () => onCreateInvoice(item.id));
    } else if (onCreateInvoice && serviceInvoiceEligible(item)) {
      actions = action("Convert to Invoice", () => setConversion(item));
    }
    return { invoice, actions, label, status: <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-1 text-xs font-medium ${tone}`}>{label}</span> };
  }

  function renderBilling(item) {
    const { invoice, actions, status, label } = billing(item);
    const received = invoice?.status === "Paid" ? Number(invoice.total) : Math.max(0, Math.min(Number(invoice?.total) || 0, Number(invoice?.paidAmount) || 0));
    return <section aria-label="Billing" className="mt-4 space-y-2 rounded-xl border border-slate-200 p-3">
      <h3 className="font-semibold">Billing</h3>
      {status}
      {invoice && <dl className="grid grid-cols-2 gap-1 text-sm">
        <dt>Invoice</dt><dd>{invoice.id}</dd><dt>Invoice date</dt><dd>{invoice.date}</dd>
        <dt>Invoice total</dt><dd>{currency(invoice.total)}</dd><dt>Amount received</dt><dd>{currency(received)}</dd>
        <dt>Balance due</dt><dd>{["Credited", "Cancelled"].includes(label) ? "—" : currency(Number(invoice.total) - received)}</dd>
        {invoice.invoiceCreatedBy && <><dt>Created by</dt><dd>{invoice.invoiceCreatedBy}</dd></>}
        {invoice.invoiceCreatedAt && <><dt>Created at</dt><dd>{new Date(invoice.invoiceCreatedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</dd></>}
      </dl>}
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </section>;
  }
  const isSuperAdmin = admin?.role === "superadmin";

  const canCreate =
    isSuperAdmin || admin?.permissions?.service?.create === true;

  const canUpdate =
    isSuperAdmin || admin?.permissions?.service?.update === true;

  const canDelete =
    isSuperAdmin || admin?.permissions?.service?.delete === true;


  const undoStorageKey = "camcrew-service-undo:" + (admin?.id || admin?.email || admin?.role || "");
  const [pendingDeletes, setPendingDeletes] = useState([]);
  const [loadedUndoKey, setLoadedUndoKey] = useState("");
  const undoPending = useRef(new Set());

  useEffect(() => {
    if (!canDelete) return;
    try {
      const stored = JSON.parse(sessionStorage.getItem(undoStorageKey) || "[]");
      setPendingDeletes(Array.isArray(stored) ? stored.filter((item) => item?.expires > Date.now()) : []);
    } catch {
      setPendingDeletes([]);
    }
    setLoadedUndoKey(undoStorageKey);
  }, [canDelete, undoStorageKey]);

  useEffect(() => {
    if (!canDelete || loadedUndoKey !== undoStorageKey) return;
    try {
      sessionStorage.setItem(undoStorageKey, JSON.stringify(pendingDeletes.map(({ id, reference, token, expires }) => ({ id, reference, token, expires }))));
    } catch {
      // Undo remains available in the current view.
    }
    if (!pendingDeletes.length) return;
    const next = Math.min(...pendingDeletes.map((entry) => entry.expires));
    const timer = window.setTimeout(() => {
      setPendingDeletes((current) => current.filter((entry) => entry.expires > Date.now()));
    }, Math.max(0, next - Date.now()) + 2000);
    return () => window.clearTimeout(timer);
  }, [canDelete, loadedUndoKey, pendingDeletes, undoStorageKey]);

  const [requests, setRequests] = useState([]);
  const [olderRequestsExist, setOlderRequestsExist] = useState(false);
  const [selectedItem, setSelectedItem] = useState(initialRequest);
  const deletePending = useRef(false);
  const createPending = useRef(false);
  const listRequest = useRef(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");


  const [savingId, setSavingId] = useState("");
  const [deletingId, setDeletingId] = useState("");

  const [showNew, setShowNew] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);

  const [photoViewer, setPhotoViewer] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteError, setDeleteError] = useState("");

  const [statusTarget, setStatusTarget] = useState(null);
  const [selectedStatus, setSelectedStatus] = useState("new");
  const [workDraft, setWorkDraft] = useState(EMPTY_WORK);
  const statusMutation = useRef(null);
  const [statusDescription, setStatusDescription] = useState("");
  const [statusError, setStatusError] = useState("");
  const [confirmingStatus, setConfirmingStatus] = useState(false);
  const statusSavePending = useRef(false);

  const [newServicePhotos, setNewServicePhotos] = useState([]);
  const [newPhotoPreviews, setNewPhotoPreviews] = useState([]);
  const [processingPhotos, setProcessingPhotos] = useState(false);

  useEffect(() => {
    const entries = newServicePhotos.map((file) => ({
      name: file.name,
      url: URL.createObjectURL(file),
    }));

    setNewPhotoPreviews(entries);

    return () => {
      entries.forEach((entry) => URL.revokeObjectURL(entry.url));
    };
  }, [newServicePhotos]);

  async function addNewServicePhotos(event) {
    const picked = Array.from(event.target.files || []);
    event.target.value = "";

    if (!picked.length) return;

    if (newServicePhotos.length + picked.length > ADMIN_MAX_PHOTOS) {
      setError("You can attach up to 3 photos.");
      return;
    }

    setError("");
    setProcessingPhotos(true);

    try {
      const ready = [];
      for (const photo of picked) {
        ready.push(await prepareAdminPhoto(photo));
      }

      setNewServicePhotos((current) =>
        [...current, ...ready].slice(0, ADMIN_MAX_PHOTOS)
      );
    } catch (err) {
      setError(err?.message || "Could not process photo.");
    } finally {
      setProcessingPhotos(false);
    }
  }

  const loadRequests = useCallback(async () => {
    listRequest.current?.abort();
    const controller = new AbortController();
    listRequest.current = controller;
    setLoading(true);
    setError("");

    try {
      const items = new Map();
      let cursor = null;
      for (let page = 0; page < 4; page++) {
        const params = new URLSearchParams({ limit: "50" });
        if (cursor) params.set("cursor", cursor);
        const response = await fetch(`/api/admin/client-requests?${params}`, {
          credentials: "same-origin", cache: "no-store", signal: controller.signal,
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !Array.isArray(result.requests)) {
          throw new Error(result.error || `Failed to load services (${response.status}).`);
        }
        for (const item of result.requests) items.set(item.id, item);
        cursor = result.nextCursor;
        if (!cursor) break;
      }
      if (!controller.signal.aborted) {
        setRequests([...items.values()]);
        setOlderRequestsExist(Boolean(cursor));
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      const message = err.message || "Could not load service requests.";
      setError(message);
      return message;
    } finally {
      if (listRequest.current === controller && !controller.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRequests();
    return () => {
      listRequest.current?.abort();
    };
  }, [loadRequests]);

  function clearMessages() {
    setError("");
    setNotice("");
  }

  function openStatusDialog(item) {
    const currentStatus = item.status || "new";
    if (!canUpdate || !STATUS_TRANSITIONS[currentStatus] || statusSavePending.current) return;
    clearMessages();
    setStatusError("");
    setConfirmingStatus(false);
    setStatusDescription("");
    setWorkDraft(EMPTY_WORK);
    setSelectedStatus(currentStatus === "in_progress" ? currentStatus : "");
    setStatusTarget(item);
  }

  function beginDelete(item) {
    if (!canDelete || deletePending.current) return;
    clearMessages();
    setDeleteError("");
    setDeleteTarget(item);
  }

  const mergeRequest = useCallback((id, changes) => {
    setRequests((items) => items.map((item) => item.id === id ? { ...item, ...changes } : item));
    setSelectedItem((item) => item?.id === id ? { ...item, ...changes } : item);
  }, []);

  function closeStatusDialog() {
    if (statusSavePending.current) return;
    if (confirmingStatus) {
      setConfirmingStatus(false);
    } else {
      setStatusTarget(null);
    }
  }

  async function updateStatus(confirmed = false) {
    if (!statusCanSave || statusSavePending.current) return;
    if (confirmed && (!confirmingStatus || !confirmation)) return;

    setStatusError("");
    if (confirmation && !confirmed) {
      setConfirmingStatus(true);
      return;
    }

    const { id } = statusTarget;
    const status = selectedStatus;
    const payload = {
      id, status, description: cleanDescription,
      ...(status === "in_progress" ? {
        workCategory: workDraft.category,
        workProgress: workDraft.progress,
        ...(workDraft.progress === CUSTOM_PROGRESS ? { customWorkProgress: workDraft.custom.trim() } : {}),
        ...(workDraft.collect ? {
          equipmentCollection: { productDetails: workDraft.product.trim(), expectedReturnDate: workDraft.returnDate },
        } : {}),
      } : {}),
    };
    const key = JSON.stringify(payload);

    statusSavePending.current = true;
    setSavingId(id);
    clearMessages();

    try {
      if (statusMutation.current?.key !== key) statusMutation.current = { key, id: createBrowserMutationId() };
      const response = await fetch("/api/admin/client-requests", {
        method: "PATCH",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ...payload, mutationId: statusMutation.current.id }),
      });

      const result = await response.json().catch(() => ({}));

      if (!response.ok || !result.success) {
        throw new Error(result.error || "Could not update service status.");
      }

      const saved = {
        status: result.status,
        progressStage: result.progressStage,
        workCategory: result.workCategory,
        workProgress: result.workProgress,
        customWorkProgress: result.customWorkProgress,
        hasCollectedEquipment: result.hasCollectedEquipment,
        activeEquipmentCount: result.activeEquipmentCount,
        nextEquipmentReturnDate: result.nextEquipmentReturnDate,
        latestEquipmentReturnedAt: result.latestEquipmentReturnedAt,
        statusHistory: result.statusHistory,
      };
      mergeRequest(id, saved);
      statusMutation.current = null;
      setStatusTarget(null);
      setConfirmingStatus(false);
      setStatusDescription("");
      setWorkDraft(EMPTY_WORK);
      setNotice(status === "in_progress" ? "Work progress recorded." : "Service status updated successfully.");
    } catch (err) {
      setConfirmingStatus(false);
      setStatusError(err.message || "Service status update failed.");
    } finally {
      statusSavePending.current = false;
      setSavingId("");
    }
  }

  function refreshDeletionViews() {
    window.dispatchEvent(new Event("camcrew-service-requests-changed"));
    void loadRequests();
  }

  async function deleteServiceRequest() {
    const target = deleteTarget;
    if (!canDelete || !target?.id || deletePending.current) return;

    deletePending.current = true;
    setDeleteError("");
    setDeletingId(target.id);
    clearMessages();

    try {
      const result = await requestDeletion({ id: target.id });
      setPendingDeletes((current) => [...current.filter((entry) => entry.id !== target.id), {
        id: target.id, reference: target.reference, token: result.token,
        expires: Date.now() + Math.max(0, result.deadline - result.serverNow),
      }]);
      setRequests((current) => current.filter((item) => item.id !== target.id));
      setDeleteTarget(null);
      setSelectedItem((item) => item?.id === target.id ? null : item);
      setPhotoViewer((current) => current?.request?.id === target.id ? null : current);
      refreshDeletionViews();
    } catch (err) {
      setDeleteError(err.message);
    } finally {
      deletePending.current = false;
      setDeletingId("");
    }
  }

  async function undoDeletion(entry) {
    if (!canDelete || undoPending.current.has(entry.token) || Date.now() >= entry.expires) return;
    undoPending.current.add(entry.token);
    setPendingDeletes((current) => current.map((item) => item.token === entry.token ? { ...item, busy: true } : item));
    try {
      await requestDeletion({ id: entry.id, action: "undo", token: entry.token });
      setPendingDeletes((current) => current.filter((item) => item.token !== entry.token));
      setNotice("Service request restored successfully.");
      refreshDeletionViews();
    } catch (err) {
      setError(err.message);
      if (err.status === 409) {
        setPendingDeletes((current) => current.filter((item) => item.token !== entry.token));
      }
    } finally {
      undoPending.current.delete(entry.token);
      setPendingDeletes((current) => current.map((item) => item.token === entry.token ? { ...item, busy: false } : item));
    }
  }


  function updateField(name, value) {
    setForm((previous) => ({ ...previous, [name]: value }));
  }

  async function createService(event) {
    event.preventDefault();

    if (!canCreate || createPending.current || processingPhotos) return;

    createPending.current = true;
    setSubmitting(true);
    clearMessages();

    try {
      const options = {
        method: "POST",
        credentials: "same-origin",
      };

      if (newServicePhotos.length) {
        const data = new FormData();

        for (const [key, value] of Object.entries(form)) {
          data.append(key, String(value ?? ""));
        }

        for (const photo of newServicePhotos) {
          data.append("images", photo, photo.name);
        }

        options.body = data;
      } else {
        options.headers = { "Content-Type": "application/json" };
        options.body = JSON.stringify(form);
      }

      const response = await fetch("/api/admin/client-requests", options);
      const result = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(result.error || "Could not create service.");
      }

      setShowNew(false);
      setForm(EMPTY_FORM);
      setNewServicePhotos([]);

      await loadRequests();

      setNotice(
        `New service created successfully${result.reference ? ` (${result.reference})` : ""}.`
      );
    } catch (err) {
      setError(err.message || "Failed to create service.");
    } finally {
      createPending.current = false;
      setSubmitting(false);
    }
  }

  const currentStatus = statusTarget?.status || "new";
  const allowedStatuses = STATUS_TRANSITIONS[currentStatus] || [];
  const confirmation = STATUS_CONFIRMATIONS[selectedStatus];
  const cleanDescription = statusDescription.trim();
  const progressOptions = findWorkCategory(workDraft.category)?.options || [];
  const today = businessDate();
  const closingWithEquipment = Boolean(confirmation && statusTarget?.activeEquipmentCount > 0);
  const statusCanSave = canUpdate && Boolean(statusTarget?.id) && allowedStatuses.includes(selectedStatus) &&
    Boolean(cleanDescription) && statusDescription.length <= DESCRIPTION_MAX && !savingId && !closingWithEquipment &&
    (selectedStatus !== "in_progress" || (
      Boolean(findWorkProgress(workDraft.category, workDraft.progress)) &&
      (workDraft.progress !== CUSTOM_PROGRESS || (Boolean(workDraft.custom.trim()) && workDraft.custom.length <= CUSTOM_PROGRESS_MAX)) &&
      (!workDraft.collect || (Boolean(workDraft.product.trim()) && workDraft.product.length <= PRODUCT_DETAILS_MAX && workDraft.returnDate >= today))
    ));

  function resetStatusDraft() {
    setSelectedStatus(currentStatus === "in_progress" ? currentStatus : "");
    setStatusDescription("");
    setWorkDraft(EMPTY_WORK);
    setStatusError("");
  }

  function changeWorkDraft(changes) {
    setWorkDraft((draft) => ({ ...draft, ...changes }));
    setStatusError("");
  }

  return (
    <section className="min-w-0 space-y-5 text-slate-800" aria-label="Service Requests">
      {!loading && olderRequestsExist && (
        <p role="status" className="rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">
          This workspace shows up to 200 recent records. Its search, filters and totals use those records.
          Use workspace search to find an older request by the beginning of its reference or customer name.
        </p>
      )}
      <ServiceWorkspace
        items={requests} loading={loading} error={!showNew ? error : ""} notice={notice}
        canCreate={canCreate} selectedId={selectedItem?.id} billing={showBilling ? billing : undefined}
        onOpen={setSelectedItem} onDelete={canDelete ? beginDelete : undefined} onRefresh={() => void loadRequests()}
        onCreate={() => {
          if (!canCreate) return;
          clearMessages();
          setForm(EMPTY_FORM);
          setNewServicePhotos([]);
          setShowNew(true);
        }}
      >
        {selectedItem && (
          <ServiceRequestDrawer
            key={selectedItem.id}
            item={requests.find((item) => item.id === selectedItem.id) || selectedItem}
            canUpdate={canUpdate} canDelete={canDelete}
            suspended={Boolean(statusTarget || deleteTarget || photoViewer || showNew || conversion)}
            onClose={() => setSelectedItem(null)}
            onChanged={mergeRequest}
            onUpdateStatus={openStatusDialog}
            onDelete={beginDelete}
            renderBilling={showBilling ? renderBilling : undefined}
            renderPhoto={(request, photo, index) => (
              <ServicePhotoThumbnail key={photo.url || index} request={request} photo={photo} index={index}
                onClick={() => setPhotoViewer({ request, index })} />
            )}
          />
        )}
      </ServiceWorkspace>

      {conversion && <Modal title="Convert Service Request to Invoice" onClose={() => setConversion(null)}>
        <dl className="grid grid-cols-2 gap-3 text-sm">
          {[
            ["Service reference", conversion.reference || conversion.id],
            ["Customer", conversion.name], ["Phone", conversion.phone], ["Address", conversion.address],
            ["Service type", conversion.serviceType],
            ["Status", STATUS_OPTIONS.find((option) => option.value === conversion.status)?.label],
            ["Technician", conversion.assignedTechnician],
          ].map(([label, value]) => <div key={label}><dt className="font-semibold">{label}</dt><dd>{value || "—"}</dd></div>)}
        </dl>
        <p className="mt-4 text-sm text-slate-700">Enter actual charges and parts in Smart Billing. Review the invoice before saving.</p>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="btn btn-outline" onClick={() => setConversion(null)}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={() => {
            setConversion(null);
            onCreateInvoice(conversion.id);
          }}>Continue to Invoice</button>
        </div>
      </Modal>}

      {canDelete && loadedUndoKey === undoStorageKey && pendingDeletes.length > 0 &&
        <DeletionNotices entries={pendingDeletes} onUndo={undoDeletion} />}

      {/* Delete confirmation */}
      {deleteTarget && (
        <Modal
          title="Delete service request?"
          subtitle="You have 10 seconds to undo this action."
          onClose={() => !deletingId && setDeleteTarget(null)}
          maxWidth="max-w-md"
          closeDisabled={Boolean(deletingId)}
        >
          <div className="flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 p-4">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-red-100 text-red-700">
              <Trash2 size={21} />
            </span>
            <div>
              <p className="font-extrabold text-red-900">
                {deleteTarget.name || "This customer"}
              </p>
              <p className="mt-1 text-sm leading-6 text-red-800">
                Permanently delete this service request
                {deleteTarget.reference ? ` (${deleteTarget.reference})` : ""}?
                Attached photos will be queued for permanent cleanup.
              </p>
            </div>
          </div>

          {deleteError && <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{deleteError}</p>}

          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              disabled={Boolean(deletingId)}
              onClick={() => setDeleteTarget(null)}
              className="rounded-xl border border-slate-200 px-5 py-3 text-sm font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={Boolean(deletingId)}
              onClick={() => void deleteServiceRequest()}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-red-600 px-5 py-3 text-sm font-bold text-white hover:bg-red-700 disabled:opacity-50"
            >
              {deletingId ? <RefreshCw size={16} className="animate-spin" /> : <Trash2 size={16} />}
              {deletingId ? "Deleting..." : "Yes, Delete"}
            </button>
          </div>
        </Modal>
      )}

      {statusTarget && (
        <Modal title={confirmingStatus ? confirmation.title : "Update Service"}
          onClose={closeStatusDialog} closeDisabled={Boolean(savingId)} maxWidth="max-w-xl">
          {confirmingStatus ? (
            <>
              <p className="text-sm leading-6 text-slate-700">{confirmation.message}</p>
              <div className="mt-5 flex flex-wrap justify-end gap-2">
                <button type="button" onClick={closeStatusDialog} disabled={Boolean(savingId)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold">Go Back</button>
                <button type="button" disabled={!statusCanSave} onClick={() => void updateStatus(true)}
                  className="rounded-xl bg-blue-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
                  {savingId ? "Saving..." : confirmation.button}
                </button>
              </div>
            </>
          ) : (
            <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void updateStatus(); }}>
              <p className="text-sm text-slate-600">
                Current Status: <strong className="text-slate-900">{STATUS_OPTIONS.find((option) => option.value === currentStatus)?.label}</strong>
              </p>
              <Field label="Select New Status" required>
                <select className={inputClass} required value={selectedStatus} disabled={Boolean(savingId)} onChange={(event) => {
                  setSelectedStatus(event.target.value);
                  if (event.target.value !== "in_progress") setWorkDraft(EMPTY_WORK);
                  setStatusError("");
                }}>
                  <option value="">Select status</option>
                  {STATUS_OPTIONS.filter((option) => allowedStatuses.includes(option.value)).map((option) =>
                    <option value={option.value} key={option.value}>{option.label}</option>)}
                </select>
              </Field>

              {selectedStatus === "in_progress" && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Work Category" required>
                    <select className={inputClass} required value={workDraft.category} disabled={Boolean(savingId)}
                      onChange={(event) => changeWorkDraft({ category: event.target.value, progress: "", custom: "" })}>
                      <option value="">Select category</option>
                      {WORK_CATEGORIES.map((category) => <option value={category.id} key={category.id}>{category.label}</option>)}
                    </select>
                  </Field>
                  <Field label="Work Progress" required>
                    <select className={inputClass} required value={workDraft.progress} disabled={!workDraft.category || Boolean(savingId)}
                      onChange={(event) => changeWorkDraft({ progress: event.target.value, custom: "" })}>
                      <option value="">Select activity</option>
                      {progressOptions.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
                    </select>
                  </Field>
                </div>
              )}

              {selectedStatus === "in_progress" && workDraft.progress === CUSTOM_PROGRESS && (
                <Field label="Custom Work Progress" required>
                  <input className={inputClass} required maxLength={CUSTOM_PROGRESS_MAX} value={workDraft.custom}
                    disabled={Boolean(savingId)} onChange={(event) => changeWorkDraft({ custom: event.target.value })} />
                </Field>
              )}

              <Field label={confirmation ? "Final Remarks" : "Work Description"} required>
                <textarea className={inputClass} required rows={3} maxLength={DESCRIPTION_MAX}
                  value={statusDescription} disabled={Boolean(savingId)} onChange={(event) => {
                    setStatusDescription(event.target.value); setStatusError("");
                  }} placeholder={confirmation ? "Enter final remarks..." : "Enter issue, work done and next action..."} />
              </Field>
              <p className="text-right text-xs text-slate-600">{statusDescription.length}/{DESCRIPTION_MAX}</p>

              {selectedStatus === "in_progress" && (
                <>
                  <label className="flex items-center gap-2 text-sm font-semibold text-slate-800">
                    <input type="checkbox" checked={workDraft.collect} disabled={Boolean(savingId)}
                      onChange={(event) => changeWorkDraft({ collect: event.target.checked, product: "", returnDate: "" })} />
                    Product taken to workshop
                  </label>
                  {workDraft.collect && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label="Product Details" required>
                        <input className={inputClass} required maxLength={PRODUCT_DETAILS_MAX} disabled={Boolean(savingId)}
                          value={workDraft.product} placeholder="Product name, model, serial number"
                          onChange={(event) => changeWorkDraft({ product: event.target.value })} />
                      </Field>
                      <Field label="Expected Return Date" required>
                        <input className={inputClass} required type="date" lang="en-GB" min={today} disabled={Boolean(savingId)}
                          value={workDraft.returnDate} onChange={(event) => changeWorkDraft({ returnDate: event.target.value })} />
                      </Field>
                    </div>
                  )}
                </>
              )}

              {(statusError || closingWithEquipment) && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
                {closingWithEquipment ? EQUIPMENT_BLOCK_MESSAGE : statusError}
              </p>}
              <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 pt-3">
                <button type="button" onClick={resetStatusDraft} disabled={Boolean(savingId)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold">Reset</button>
                <button type="submit" disabled={!statusCanSave}
                  className="rounded-xl bg-blue-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
                  {savingId ? "Saving..." : "Save Update"}
                </button>
              </div>
            </form>
          )}
        </Modal>
      )}

      {/* Photo viewer */}
      {photoViewer && (
        <ServicePhotoViewer
          request={photoViewer.request}
          index={photoViewer.index}
          onClose={() => setPhotoViewer(null)}
          onChange={(index) =>
            setPhotoViewer((previous) =>
              previous ? { ...previous, index } : null
            )
          }
        />
      )}

      {/* Create service dialog */}
      {showNew && (
        <Modal
          title="New Service Request"
          subtitle="Add a service request received by phone or in person."
          onClose={() => {
            if (submitting) return;
            setShowNew(false);
            setNewServicePhotos([]);
          }}
          maxWidth="max-w-3xl"
          closeDisabled={submitting}
        >
          <form onSubmit={createService} className="space-y-6">
            <div>
              <div className="mb-3 flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50 text-blue-700">
                  <User size={16} />
                </span>
                <h3 className="text-sm font-extrabold text-slate-800">Customer information</h3>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Client name" required>
                  <input
                    required
                    minLength={2}
                    maxLength={100}
                    value={form.name}
                    onChange={(event) => updateField("name", event.target.value)}
                    placeholder="Enter customer name"
                    className={inputClass}
                  />
                </Field>

                <Field label="Phone number" required>
                  <input
                    required
                    inputMode="tel"
                    maxLength={20}
                    value={form.phone}
                    onChange={(event) => updateField("phone", event.target.value)}
                    placeholder="Enter phone number"
                    className={inputClass}
                  />
                </Field>

                <Field label="Email address">
                  <input
                    type="email"
                    maxLength={150}
                    value={form.email}
                    onChange={(event) => updateField("email", event.target.value)}
                    placeholder="customer@example.com"
                    className={inputClass}
                  />
                </Field>

                <Field label="City / locality" required>
                  <input
                    required
                    maxLength={120}
                    value={form.city}
                    onChange={(event) => updateField("city", event.target.value)}
                    placeholder="Enter city or locality"
                    className={inputClass}
                  />
                </Field>
              </div>
            </div>

            <div className="border-t border-slate-100 pt-5">
              <div className="mb-3 flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50 text-blue-700">
                  <Wrench size={16} />
                </span>
                <h3 className="text-sm font-extrabold text-slate-800">Service information</h3>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Service type" required>
                  <select
                    required
                    value={form.serviceType}
                    onChange={(event) => updateField("serviceType", event.target.value)}
                    className={inputClass}
                  >
                    {SERVICE_TYPES.map((type) => (
                      <option key={type} value={type}>{type}</option>
                    ))}
                  </select>
                </Field>

                <Field label="Preferred date">
                  <input
                    type="date"
                    value={form.preferredDate}
                    onChange={(event) => updateField("preferredDate", event.target.value)}
                    className={inputClass}
                  />
                </Field>

                <div className="sm:col-span-2">
                  <Field label="Full address">
                    <textarea
                      maxLength={300}
                      rows={2}
                      value={form.address}
                      onChange={(event) => updateField("address", event.target.value)}
                      placeholder="House name, street, landmark..."
                      className={inputClass}
                    />
                  </Field>
                </div>

                <div className="sm:col-span-2">
                  <Field
                    label="Service / customer message"
                    required
                    hint="Describe the customer's problem or requested service."
                  >
                    <textarea
                      required
                      minLength={10}
                      maxLength={2000}
                      rows={4}
                      value={form.description}
                      onChange={(event) => updateField("description", event.target.value)}
                      placeholder="Describe the customer's issue or requested service..."
                      className={inputClass}
                    />
                  </Field>
                </div>
              </div>
            </div>

            {/* Photo upload */}
            <div className="border-t border-slate-100 pt-5">
              <div className="mb-3 flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50 text-blue-700">
                  <Camera size={16} />
                </span>
                <div>
                  <h3 className="text-sm font-extrabold text-slate-800">Problem photos</h3>
                  <p className="text-xs text-slate-400">Optional · Up to 3 images</p>
                </div>
              </div>

              <div className="rounded-2xl border border-dashed border-blue-200 bg-blue-50/50 p-4">
                <label className={`inline-flex cursor-pointer items-center gap-2 rounded-xl border border-blue-200 bg-white px-4 py-3 text-sm font-bold text-blue-700 transition hover:bg-blue-50 ${
                  processingPhotos || submitting || newServicePhotos.length >= ADMIN_MAX_PHOTOS
                    ? "pointer-events-none opacity-50"
                    : ""
                }`}>
                  <ImageIcon size={17} />
                  {processingPhotos ? "Processing photos..." : "Choose photos"}
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    disabled={processingPhotos || submitting || newServicePhotos.length >= ADMIN_MAX_PHOTOS}
                    onChange={addNewServicePhotos}
                    className="sr-only"
                    aria-label="Attach photos for new service request"
                  />
                </label>

                <p className="mt-2 text-xs text-slate-500">
                  Images are resized before upload and stored privately.
                </p>

                {newPhotoPreviews.length > 0 && (
                  <div className="mt-4 flex flex-wrap gap-3">
                    {newPhotoPreviews.map((preview, index) => (
                      <div key={preview.url} className="relative overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                        <img
                          src={preview.url}
                          alt={`New service photo ${index + 1}`}
                          className="h-24 w-24 object-cover"
                        />
                        <button
                          type="button"
                          disabled={submitting || processingPhotos}
                          onClick={() => setNewServicePhotos((current) => current.filter((_, i) => i !== index))}
                          aria-label={`Remove photo ${index + 1}`}
                          className="absolute right-1 top-1 rounded-full bg-red-600 p-1.5 text-white hover:bg-red-700 disabled:opacity-50"
                        >
                          <X size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <p className="mt-3 text-xs font-bold text-blue-700">
                  {newServicePhotos.length} of {ADMIN_MAX_PHOTOS} photos selected
                </p>
              </div>
            </div>

            {error && (
              <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                <AlertCircle size={17} className="mt-0.5 shrink-0" />
                {error}
              </div>
            )}

            <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-5 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  setShowNew(false);
                  setNewServicePhotos([]);
                }}
                className="rounded-xl border border-slate-200 px-5 py-3 text-sm font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>

              <button
                type="submit"
                disabled={submitting || processingPhotos}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-700 px-6 py-3 text-sm font-extrabold text-white shadow-sm transition hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submitting && <RefreshCw size={16} className="animate-spin" />}
                {submitting ? "Saving service..." : "Save New Service"}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </section>
  );
}
