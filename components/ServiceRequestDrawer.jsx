import { useEffect, useRef, useState } from "react";
import { CalendarDays, Check, ClipboardList, Clock3, Copy, FileText, Image as ImageIcon, MapPin, MessageCircle, Pencil, Phone, Trash2, UserRound, X } from "lucide-react";
import {
  FollowUp, formatDate, initials, kolkataInput, PRIORITIES, PriorityPill, StatusPill,
} from "./ServiceWorkspace";
import EquipmentCustody from "./EquipmentCustody";
import { findWorkCategory, formatBusinessDate } from "@/lib/serviceWorkCatalog";
import { createBrowserMutationId } from "@/lib/browserIds";
import styles from "./ServiceWorkspace.module.css";

const API = "/api/admin/client-requests";
const EMPTY_EQUIPMENT = [];
const TABS = ["Overview", "History", "Photos", "Notes", "Assignment"];
const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex="0"]';
let scrollLocks = 0;
let previousBodyOverflow = "";

export function useServicePanelFocus(panel, onClose, { trapped = true, suspended = false } = {}) {
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; }, [onClose]);
  useEffect(() => {
    const previous = document.activeElement;
    panel.current?.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected && !previous.closest("[inert]")) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [panel]);
  useEffect(() => {
    if (!trapped) return;
    if (scrollLocks === 0) {
      previousBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    scrollLocks += 1;
    return () => {
      scrollLocks -= 1;
      if (scrollLocks === 0) document.body.style.overflow = previousBodyOverflow;
    };
  }, [trapped]);
  useEffect(() => {
    if (suspended) return;
    function handleKey(event) {
      if (event.defaultPrevented || !panel.current) return;
      if (event.key === "Escape") {
        event.preventDefault();
        close.current?.();
      }
      if (event.key !== "Tab" || !trapped) return;
      const elements = [...panel.current.querySelectorAll(FOCUSABLE)].filter((element) => element.getClientRects().length > 0);
      const first = elements[0], last = elements.at(-1), active = document.activeElement;
      if (!first) { event.preventDefault(); panel.current.focus(); return; }
      if (!panel.current.contains(active) || active === panel.current || (event.shiftKey && active === first) || (!event.shiftKey && active === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [panel, trapped, suspended]);
}

async function fetchDetails(id, includeNotes, signal) {
  const query = new URLSearchParams({ id });
  if (includeNotes) query.set("include", "notes");
  const response = await fetch(API + "?" + query, { credentials: "same-origin", cache: "no-store", signal });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.request) throw new Error(result.error || "Could not load request details.");
  return result.request;
}

export function contactLinks(raw) {
  const phone = String(raw || "").trim();
  if (!/^\+?[\d ()-]+$/.test(phone)) return {};
  const digits = phone.replace(/\D/g, "");
  if (!/^\d{8,15}$/.test(digits)) return {};
  const international = phone.startsWith("+") && /^[1-9]\d{7,14}$/.test(digits) ? digits :
    /^[6-9]\d{9}$/.test(digits) ? "91" + digits :
      /^0[6-9]\d{9}$/.test(digits) ? "91" + digits.slice(1) :
        /^91[6-9]\d{9}$/.test(digits) ? digits : "";
  return {
    call: "tel:" + (phone.startsWith("+") ? "+" : "") + digits,
    whatsapp: international ? "https://wa.me/" + international : "",
  };
}

function Timeline({ entries, currentStage }) {
  if (!entries?.length) return <p className="text-sm text-slate-600">No recorded status updates.</p>;
  const ordered = [...entries].reverse();
  const currentIndex = currentStage ? ordered.findLastIndex((entry) => entry.progressStage === currentStage && (!entry.equipment || entry.equipment.action === "collected")) : -1;
  return <ol className={styles.timeline}>
    {ordered.map((entry, index) => <li key={entry.id || index}>
      <span className={styles.timelineIcon + (index === currentIndex ? " " + styles.timelineCurrent : "")} aria-hidden="true">{index === currentIndex ? <Clock3 size={13} /> : <Check size={13} />}</span>
      <div className="flex flex-wrap items-center gap-2">
        <StatusPill status={entry.status} />
        {entry.workCategory && <span className="text-xs font-semibold text-slate-700">{findWorkCategory(entry.workCategory)?.label}</span>}
        {entry.progressStage && <span className="text-xs font-semibold text-slate-700">{entry.progressStage}</span>}
        {index === currentIndex && <span className="text-xs font-semibold text-blue-700">Current stage</span>}
      </div>
      {entry.description && <p>{entry.description}</p>}
      {entry.equipment && <div className="mt-1 rounded-md bg-white p-2 text-xs">
        <strong>{{ collected: "Product Collected", return_date_changed: "Return Date Changed", returned: "Product Returned" }[entry.equipment.action]}</strong>
        <p>{entry.equipment.productDetails}</p>
        {entry.equipment.previousReturnDate && <p>Previous return date: {formatBusinessDate(entry.equipment.previousReturnDate)}</p>}
        {entry.equipment.expectedReturnDate && <p>Expected return: {formatBusinessDate(entry.equipment.expectedReturnDate)}</p>}
      </div>}
      <small>{[entry.changedBy?.name, entry.changedAt && formatDate(entry.changedAt)].filter(Boolean).join(" · ")}</small>
    </li>)}
  </ol>;
}

function Photos({ request, renderPhoto, compact = false }) {
  const images = Array.isArray(request.images) ? request.images : [];
  if (!images.length) return <p className="text-sm text-slate-600">No customer photos attached.</p>;
  return <div className={styles.photoGrid}>
    {images.slice(0, compact ? 3 : images.length).map((image, index) => renderPhoto(request, image, index))}
  </div>;
}

function Overview({ request, renderPhoto, onShowPhotos, equipmentSection }) {
  return <>
    <section className={styles.detailSection}>
      <div className={styles.customerDetail}>
        <div>
          <h3><UserRound size={17} aria-hidden="true" /> Customer details</h3>
          <dl className={styles.customerFacts}>
            <div><dt className="sr-only">Customer</dt><dd><UserRound size={15} aria-hidden="true" /><strong>{request.name || "Customer"}</strong></dd></div>
            {request.phone && <div><dt className="sr-only">Phone</dt><dd><Phone size={15} aria-hidden="true" />{request.phone}</dd></div>}
            {(request.city || request.address) && <div><dt className="sr-only">Location</dt><dd><MapPin size={15} aria-hidden="true" />{[request.address, request.city].filter(Boolean).join(", ")}</dd></div>}
            {request.email && <div><dt className="sr-only">Email</dt><dd>{request.email}</dd></div>}
          </dl>
        </div>
        <span className={styles.customerAvatar} aria-hidden="true">{initials(request.name) || "?"}</span>
      </div>
    </section>
    <dl className={styles.detailMetrics}>
      <div><dt>Priority</dt><dd><PriorityPill priority={request.priority} /></dd></div>
      <div><dt><UserRound size={14} aria-hidden="true" />Technician</dt><dd>{request.assignedTechnician || "Unassigned"}</dd></div>
      <div><dt><CalendarDays size={14} aria-hidden="true" />Follow-up</dt><dd><FollowUp value={request.followUpAt} /></dd></div>
    </dl>
    {equipmentSection}
    <section className={styles.detailSection}>
      <h3><FileText size={17} aria-hidden="true" /> Customer description</h3>
      <p className="whitespace-pre-wrap break-words text-sm text-slate-700">{request.description || "No description provided."}</p>
      {request.preferredDate && <p className="mt-2 text-xs text-slate-600">Preferred service date · {request.preferredDate}</p>}
    </section>
    <section className={styles.detailSection}>
      <h3><Clock3 size={17} aria-hidden="true" /> Service activity</h3>
      <Timeline entries={request.statusHistory?.slice(0, 3)} currentStage={request.progressStage} />
    </section>
    <section className={styles.detailSection}>
      <div className={styles.photoHeading}>
        <h3><ImageIcon size={17} aria-hidden="true" /> Customer photos ({request.images?.length || 0})</h3>
        {request.images?.length > 0 && <button type="button" className={styles.reference} onClick={onShowPhotos}>View All</button>}
      </div>
      <Photos request={request} renderPhoto={renderPhoto} compact />
    </section>
  </>;
}

function Assignment({ request, canUpdate, write, busy }) {
  const [priority, setPriority] = useState(request.priority || "normal");
  const [technician, setTechnician] = useState(request.assignedTechnician || "");
  const [followUp, setFollowUp] = useState(kolkataInput(request.followUpAt));
  const changed = priority !== (request.priority || "normal") || technician.trim() !== (request.assignedTechnician || "") ||
    followUp !== kolkataInput(request.followUpAt);
  if (!canUpdate) return <dl className={styles.infoGrid}>
    <div><dt>Priority</dt><dd><PriorityPill priority={request.priority} /></dd></div>
    <div><dt>Technician</dt><dd>{request.assignedTechnician || "Unassigned"}</dd></div>
    <div><dt>Follow-up</dt><dd><FollowUp value={request.followUpAt} /></dd></div>
  </dl>;

  return <form className={styles.form} onSubmit={(event) => {
    event.preventDefault();
    if (!changed || busy || technician.trim().length > 100) return;
    const changes = {};
    if (priority !== (request.priority || "normal")) changes.priority = priority;
    if (technician.trim() !== (request.assignedTechnician || "")) changes.assignedTechnician = technician.trim();
    if (followUp !== kolkataInput(request.followUpAt)) changes.followUpAt = followUp ? followUp + ":00+05:30" : null;
    void write({ action: "update_details", ...changes });
  }}>
    <label className={styles.filterLabel}>Priority<select className={styles.input} value={priority} onChange={(event) => setPriority(event.target.value)} disabled={busy}>
      {PRIORITIES.map(({ value, label }) => <option value={value} key={value}>{label}</option>)}
    </select></label>
    <label className={styles.filterLabel}>Technician<input className={styles.input} value={technician} maxLength={100}
      placeholder="Unassigned" onChange={(event) => setTechnician(event.target.value)} disabled={busy} /></label>
    <label className={styles.filterLabel}>Follow-up (Asia/Kolkata)<input className={styles.input} type="datetime-local" step={60} value={followUp}
      onChange={(event) => setFollowUp(event.target.value)} disabled={busy} /></label>
    <div className={styles.drawerActions}>
      {followUp && <button type="button" className={styles.secondary} onClick={() => setFollowUp("")} disabled={busy}>Clear follow-up</button>}
      <button type="submit" className={styles.primary} disabled={!changed || busy}>{busy ? "Saving…" : "Save assignment"}</button>
    </div>
  </form>;
}

function Notes({ notes, canUpdate, write, busy }) {
  const [draft, setDraft] = useState("");
  return <>
    <p className="mb-3 text-sm text-slate-600">Internal notes for authorized administrators.</p>
    {canUpdate && <form className={styles.form + " mb-4"} onSubmit={async (event) => {
      event.preventDefault();
      if (busy || !draft.trim() || draft.trim().length > 2000) return;
      if (await write({ action: "add_note", note: draft.trim() })) setDraft("");
    }}>
      <label className={styles.filterLabel}>Private note<textarea className={styles.input} rows={3} maxLength={2000}
        value={draft} onChange={(event) => setDraft(event.target.value)} disabled={busy} /></label>
      <div className="flex items-center justify-between gap-2"><span className="text-xs text-slate-600">{draft.length}/2000</span>
        <button type="submit" className={styles.primary} disabled={busy || !draft.trim()}>{busy ? "Saving…" : "Add note"}</button></div>
    </form>}
    {notes.length ? <ul className="space-y-3">
      {notes.map((note) => <li key={note.id} className="rounded-xl border border-slate-200 p-3">
        <p className="whitespace-pre-wrap break-words text-sm text-slate-800">{note.note}</p>
        <p className="mt-2 text-xs text-slate-600">{[note.createdBy?.name, note.createdAt && formatDate(note.createdAt)].filter(Boolean).join(" · ")}</p>
      </li>)}
    </ul> : <p className="text-sm text-slate-600">No private notes yet.</p>}
  </>;
}

export default function ServiceRequestDrawer({
  item, canUpdate, canDelete, suspended, onClose, onUpdateStatus, onDelete, onChanged, renderPhoto, renderBilling,
}) {
  const [request, setRequest] = useState(null);
  const [tab, setTab] = useState("Overview");
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(true);
  const [detailError, setDetailError] = useState("");
  const [notes, setNotes] = useState(null);
  const [noteError, setNoteError] = useState("");
  const [message, setMessage] = useState("");
  const [writeError, setWriteError] = useState("");
  const [busy, setBusy] = useState(false);
  const [overlay, setOverlay] = useState(true);
  const panel = useRef(null);
  const pending = useRef(false);
  const equipmentMutation = useRef(null);
  const id = item.id;
  useServicePanelFocus(panel, () => { if (!pending.current) onClose(); }, { trapped: overlay, suspended });

  useEffect(() => {
    const workspace = panel.current?.parentElement;
    if (!workspace) return;
    const update = () => setOverlay(workspace.clientWidth < 1280);
    const observer = new ResizeObserver(update);
    observer.observe(workspace);
    update();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setDetailError("");
    fetchDetails(id, false, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setRequest(result);
        if (result.latestEquipmentReturnedAt) {
          onChanged(id, { latestEquipmentReturnedAt: result.latestEquipmentReturnedAt });
        }
      })
      .catch((error) => { if (!controller.signal.aborted) setDetailError(error.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [id, item.status, item.progressStage, item.updatedAt, item.statusHistory?.[0]?.id, onChanged, retry]);

  const notesReady = notes !== null;
  useEffect(() => {
    if (tab !== "Notes" || notesReady) return;
    const controller = new AbortController();
    setNoteError("");
    fetchDetails(id, true, controller.signal)
      .then((result) => { if (!controller.signal.aborted) setNotes(result.privateNotes || []); })
      .catch((error) => { if (!controller.signal.aborted) setNoteError(error.message); });
    return () => controller.abort();
  }, [id, tab, notesReady, retry]);

  async function write(data) {
    if (!canUpdate || pending.current) return false;
    pending.current = true;
    setBusy(true);
    setWriteError("");
    setMessage("");
    try {
      const equipmentAction = data.action === "return_equipment" || data.action === "revise_equipment_return";
      let payload = { id, ...data };
      if (equipmentAction) {
        const key = JSON.stringify(payload);
        if (equipmentMutation.current?.key !== key) equipmentMutation.current = { key, id: createBrowserMutationId() };
        payload = { ...payload, mutationId: equipmentMutation.current.id };
      }
      const response = await fetch(API, {
        method: "PATCH", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.success) throw new Error(result.error || "Could not save your changes.");
      if (data.action === "add_note") {
        setNotes(result.privateNotes || []);
        setMessage("Private note added.");
      } else if (equipmentAction) {
        equipmentMutation.current = null;
        onChanged(id, {
          hasCollectedEquipment: result.hasCollectedEquipment,
          activeEquipmentCount: result.activeEquipmentCount,
          nextEquipmentReturnDate: result.nextEquipmentReturnDate,
          latestEquipmentReturnedAt: result.latestEquipmentReturnedAt,
          statusHistory: result.statusHistory,
        });
        setMessage(data.action === "return_equipment" ? "Equipment marked as returned." : "Expected return date updated.");
        setRetry((value) => value + 1);
      } else {
        const changes = { priority: result.priority, assignedTechnician: result.assignedTechnician, followUpAt: result.followUpAt };
        setRequest((previous) => ({ ...previous, ...changes }));
        onChanged(id, changes);
        setMessage("Assignment saved.");
      }
      return true;
    } catch (error) {
      setWriteError(error.message);
      return false;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function changeTab(next) {
    setTab(next);
    setMessage("");
    setWriteError("");
  }

  const record = request || item;
  const reference = record.reference || id;
  const { call, whatsapp } = request ? contactLinks(request.phone) : {};
  const mayChangeStatus = canUpdate && !loading && !detailError && ["new", "in_progress"].includes(request?.status);
  const selectTabWithKeys = (event, index) => {
    let next;
    if (event.key === "ArrowRight") next = (index + 1) % TABS.length;
    if (event.key === "ArrowLeft") next = (index + TABS.length - 1) % TABS.length;
    if (event.key === "Home") next = 0;
    if (event.key === "End") next = TABS.length - 1;
    if (next === undefined) return;
    event.preventDefault();
    changeTab(TABS[next]);
    panel.current?.querySelectorAll('[role="tab"]')[next]?.focus();
  };

  return <>
    {overlay && <div className={styles.drawerBackdrop} aria-hidden="true" onClick={() => { if (!suspended && !busy) onClose(); }} />}
    <aside ref={panel} className={styles.drawer} data-overlay={overlay} role={overlay ? "dialog" : undefined}
      aria-modal={overlay && !suspended ? true : undefined} aria-label="Service request details" tabIndex={-1} inert={suspended || undefined}>
      <header className={styles.drawerHeader}>
        <div className={styles.drawerHeading}>
          <span className={styles.drawerReference}><ClipboardList size={18} aria-hidden="true" />{reference}</span>
          <div className="flex items-center gap-1">
            <button type="button" className={styles.iconButton} aria-label="Copy request reference" onClick={async () => {
              try { await navigator.clipboard.writeText(reference); setMessage("Reference copied."); }
              catch { setMessage("Could not copy the reference."); }
            }}><Copy size={16} /></button>
            <button type="button" className={styles.iconButton} aria-label="Close request details" onClick={onClose} disabled={busy}><X size={18} /></button>
          </div>
        </div>
        <div className={styles.drawerLead}>
          <div>
            <StatusPill status={record.status} />
            <h2>{record.serviceType || "Service request"}</h2>
            <p>Created: {formatDate(record.createdAt)}</p>
          </div>
        {(call || whatsapp) && <div className={styles.drawerActions}>
          {call && <a className={styles.iconButton} href={call} aria-label="Call customer" title="Call customer"><Phone size={17} /></a>}
          {whatsapp && <a className={styles.iconButton + " " + styles.whatsapp} href={whatsapp} target="_blank" rel="noopener noreferrer" aria-label="WhatsApp" title="WhatsApp"><MessageCircle size={17} /></a>}
        </div>}
        </div>
      </header>

      <div className={styles.drawerTabs} role="tablist" aria-label="Request details sections">
        {TABS.map((name, index) => <button key={name} id={"service-tab-" + name} type="button" role="tab"
          aria-controls="service-request-tabpanel" aria-selected={tab === name} tabIndex={tab === name ? 0 : -1}
          onKeyDown={(event) => selectTabWithKeys(event, index)} onClick={() => changeTab(name)}>{name}{name === "Photos" && record.images?.length > 0 ? " (" + record.images.length + ")" : ""}</button>)}
      </div>

      <section role="tabpanel" id="service-request-tabpanel" aria-labelledby={"service-tab-" + tab} className={styles.drawerBody} tabIndex={0}>
        {message && <div role="status" className={styles.notice + " mb-3"}>{message}</div>}
        {writeError && <div role="alert" className={styles.error + " mb-3"}>{writeError}</div>}
        {loading ? <div role="status" aria-label="Loading request details" className={styles.loadingRows}>
          {[0, 1, 2].map((index) => <div className={styles.skeleton} key={index} />)}
        </div> : detailError ? <div role="alert" className={styles.error}>{detailError} <button type="button" className={styles.secondary} onClick={() => setRetry((value) => value + 1)}>Retry</button></div> :
          request && <>
            {tab === "Overview" && <Overview request={request} renderPhoto={renderPhoto} onShowPhotos={() => changeTab("Photos")}
              equipmentSection={<EquipmentCustody id={id} equipment={request.equipment || EMPTY_EQUIPMENT}
                cursor={request.nextEquipmentCursor} count={request.activeEquipmentCount || 0}
                canUpdate={canUpdate && ["new", "in_progress"].includes(request.status)} busy={busy} write={write} />} />}
            {tab === "Overview" && renderBilling?.(request)}
            {tab === "History" && <><h3>Status history</h3><p className="mb-3 text-xs text-slate-600">Up to 50 recent updates, oldest first.</p>
              <Timeline entries={request.statusHistory} currentStage={request.progressStage} /></>}
            {tab === "Photos" && <><h3>Customer photos ({request.images?.length || 0})</h3><Photos request={request} renderPhoto={renderPhoto} /></>}
            <div hidden={tab !== "Notes"}>
              {notes === null ? noteError ? <div role="alert" className={styles.error}>{noteError}
                <button type="button" className={styles.secondary} onClick={() => setRetry((value) => value + 1)}>Retry</button>
              </div> : tab === "Notes" && <p role="status" className="text-sm text-slate-600">Loading private notes…</p> :
                <Notes notes={notes} canUpdate={canUpdate} busy={busy} write={write} />}
            </div>
            <div hidden={tab !== "Assignment"}>
              <Assignment request={request} canUpdate={canUpdate} busy={busy} write={write} />
            </div>
          </>}
      </section>
      {(mayChangeStatus || (canDelete && request && !detailError)) && <footer className={styles.drawerFooter}>
        {mayChangeStatus && <button type="button" className={styles.primary} disabled={busy} onClick={() => onUpdateStatus(request)}><Pencil size={17} /> Update Service</button>}
        {canDelete && request && !detailError && <button type="button" className={styles.deleteAction} title="Delete service request"
          disabled={busy || loading} onClick={() => onDelete(request)}><Trash2 size={17} aria-hidden="true" /> Delete</button>}
      </footer>}
    </aside>
  </>;
}

