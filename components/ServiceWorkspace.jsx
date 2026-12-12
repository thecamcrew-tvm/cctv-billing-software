import { useMemo, useState } from "react";
import {
  ArrowDown, ArrowRight, ArrowUp, CalendarDays, CheckCircle2, ChevronsUp,
  ChevronLeft, ChevronRight, ClipboardList, Clock3, Columns3, Grid2X2,
  House, Image as ImageIcon, Inbox, Layers3, LayoutList, LockKeyhole,
  MoreHorizontal, Plus, RefreshCw, ScanLine, Search, SlidersHorizontal,
  Trash2, Wrench, X,
} from "lucide-react";
import { equipmentStatus, formatBusinessDate } from "@/lib/serviceWorkCatalog";
import styles from "./ServiceWorkspace.module.css";

export const STATUS_OPTIONS = [
  { value: "new", label: "New", tone: "blue" },
  { value: "in_progress", label: "In Progress", tone: "amber" },
  { value: "completed", label: "Completed", tone: "green" },
  { value: "cancelled", label: "Cancelled", tone: "red" },
];

export const PRIORITIES = [
  { value: "low", label: "Low", tone: "green" },
  { value: "normal", label: "Normal", tone: "blue" },
  { value: "high", label: "High", tone: "red" },
  { value: "urgent", label: "Urgent", tone: "red" },
];

const EMPTY_FILTERS = { status: "", priority: "", service: "", technician: "", from: "", to: "", followUp: "" };
const DAY_OFFSET = 330 * 60 * 1000;
const formatter = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric",
  hour: "2-digit", minute: "2-digit",
});

export function formatDate(value) {
  const date = value ? new Date(typeof value.toDate === "function" ? value.toDate() : value) : null;
  return date && Number.isFinite(+date) ? formatter.format(date) : "—";
}

export function kolkataInput(value) {
  const time = value ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? new Date(time + DAY_OFFSET).toISOString().slice(0, 16) : "";
}

export function followUpState(value, now = Date.now()) {
  const time = value ? Date.parse(value) : NaN;
  if (!Number.isFinite(time)) return "none";
  if (time < now) return "overdue";
  return Math.floor((time + DAY_OFFSET) / 86400000) === Math.floor((now + DAY_OFFSET) / 86400000) ? "today" : "upcoming";
}

const FOLLOW_UP_LABELS = { none: "No follow-up", overdue: "Overdue", today: "Today", upcoming: "Upcoming" };

function Badge({ item, dot = false }) {
  return <span className={styles.badge + " " + styles[item.tone]}>{dot && <i aria-hidden="true" />}{item.label}</span>;
}

const EQUIPMENT_TONES = { "At Workshop": "blue", "Due Today": "amber", Overdue: "red", Returned: "green" };

export function EquipmentBadge({ date, returned = false }) {
  const label = equipmentStatus(date, returned);
  return <Badge item={{ label, tone: EQUIPMENT_TONES[label] }} />;
}

function ReturnDate({ item, compact = false }) {
  const count = item.activeEquipmentCount || 0;
  if (!item.hasCollectedEquipment && count === 0) return compact ? null : "—";
  const returned = count === 0;
  const date = returned ? kolkataInput(item.latestEquipmentReturnedAt).slice(0, 10) : item.nextEquipmentReturnDate;
  const label = formatBusinessDate(date);
  return <span className={styles.returnDate}>
    {label ? <time dateTime={date}>{label}</time> : <span>—</span>}
    <EquipmentBadge date={date} returned={returned} />
    {count > 1 && <span className={styles.returnDateCount}>{count} items</span>}
  </span>;
}

export function StatusPill({ status }) {
  return <Badge item={STATUS_OPTIONS.find((item) => item.value === status) || STATUS_OPTIONS[0]} dot />;
}

export function PriorityPill({ priority }) {
  const item = PRIORITIES.find((entry) => entry.value === priority) || PRIORITIES[1];
  const Icon = { low: ArrowDown, normal: ChevronRight, high: ArrowUp, urgent: ChevronsUp }[item.value];
  return <span className={styles.priority + " " + styles["priority_" + item.value]}>
    <Icon size={14} aria-hidden="true" />{item.label}
  </span>;
}

export function initials(name) {
  return String(name || "").trim().split(/\s+/).slice(0, 2).map((word) => word[0] || "").join("").toUpperCase();
}

const SERVICE_ICONS = {
  "CCTV Installation": ScanLine, "CCTV Repair": Wrench, "Maintenance / AMC": Wrench,
  "Access Control": LockKeyhole, "Smart Automation": House,
};

export function FollowUp({ value, now }) {
  const state = followUpState(value, now);
  if (state === "none") return <span className="text-slate-500">No follow-up</span>;
  return <span className="grid gap-0.5">
    <span>{formatDate(value)}</span>
    <span className={"text-xs font-semibold " + (state === "overdue" ? "text-red-700" : "text-slate-600")}>{FOLLOW_UP_LABELS[state]}</span>
  </span>;
}

export function filterRequests(requests, query, filters, now) {
  const term = query.trim().toLowerCase();
  const digits = term.replace(/\D/g, "");
  return requests.filter((item) => {
    if (filters.status && item.status !== filters.status) return false;
    if (filters.priority && (item.priority || "normal") !== filters.priority) return false;
    if (filters.service && item.serviceType !== filters.service) return false;
    if (filters.technician === "unassigned" && item.assignedTechnician) return false;
    if (filters.technician.startsWith("name:") && item.assignedTechnician !== filters.technician.slice(5)) return false;
    if (filters.followUp && followUpState(item.followUpAt, now) !== filters.followUp) return false;
    const day = kolkataInput(item.createdAt).slice(0, 10);
    if ((filters.from || filters.to) && (!day || (filters.from && day < filters.from) || (filters.to && day > filters.to))) return false;
    return !term || [item.reference, item.name, item.phone, item.email, item.serviceType, item.city, item.address, item.description, item.progressStage]
      .some((value) => String(value || "").toLowerCase().includes(term)) ||
      (digits.length >= 3 && /^[+\d ()-]+$/.test(term) && String(item.phone || "").replace(/\D/g, "").includes(digits));
  });
}

const views = [
  { label: "Table", icon: LayoutList },
  { label: "Kanban", icon: Columns3 },
  { label: "Cards", icon: Grid2X2 },
];

function ServiceStats({ items, loading, selected, onFilter }) {
  const stats = [
    { label: "Total Requests", value: "", count: items.length, icon: Layers3, tone: "total" },
    { label: "New", value: "new", icon: Inbox, tone: "blue" },
    { label: "In Progress", value: "in_progress", icon: Clock3, tone: "amber" },
    { label: "Completed", value: "completed", icon: CheckCircle2, tone: "green" },
  ];
  return <section aria-label="Request totals in the latest 200 records" className={styles.stats}>
    {stats.map(({ label, value, count, icon: Icon, tone }) => <button key={label} type="button"
      aria-pressed={selected === value} onClick={() => onFilter(value)} className={styles.stat}>
      <span className={styles.statIcon + " " + styles[tone]}><Icon size={19} aria-hidden="true" /></span>
      <span className={styles.statLabel}>{label}</span>
      <strong>{loading ? <span className={styles.skeleton} aria-label="Loading" /> : (count ?? items.filter((item) => item.status === value).length)}</strong>
    </button>)}
  </section>;
}

function FilterField({ label, value, onChange, options, type, compact = false, placeholder }) {
  return <label className={styles.filterLabel}>
    <span className={compact ? "sr-only" : undefined}>{label}</span>
    {type === "date" ? <input className={styles.input} type="date" value={value} onChange={(event) => onChange(event.target.value)} /> :
      <select className={styles.input} value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">{placeholder || ("Any " + label.toLowerCase())}</option>
        {options.map((entry) => <option key={entry.value} value={entry.value}>{entry.label}</option>)}
      </select>}
  </label>;
}

function RequestActions({ item, onOpen, onDelete, billingActions }) {
  const reference = item.reference || item.id;
  if (!onDelete && !billingActions) return <button type="button" aria-label={"Open actions for " + reference} className={styles.iconButton}
    onClick={(event) => { event.stopPropagation(); onOpen(item); }}><MoreHorizontal size={17} aria-hidden="true" /></button>;

  return <details className={styles.requestActions} onClick={(event) => event.stopPropagation()}>
    <summary className={styles.iconButton} aria-label={"Open actions for " + reference} title="Request actions"><MoreHorizontal size={17} aria-hidden="true" /></summary>
    <div>
      <button type="button" onClick={(event) => {
        const menu = event.currentTarget.closest("details");
        menu.open = false;
        menu.querySelector("summary").focus();
        onOpen(item);
      }}>View details</button>
      {billingActions}
      {onDelete && <button type="button" className={styles.deleteAction} onClick={(event) => {
        const menu = event.currentTarget.closest("details");
        menu.open = false;
        menu.querySelector("summary").focus();
        onDelete(item);
      }}><Trash2 size={14} aria-hidden="true" /> Delete</button>}
    </div>
  </details>;
}

function RequestTable({ items, selectedId, onOpen, onDelete, now, billing }) {
  return <div className={styles.tableScroll} tabIndex={0} role="region" aria-label="Service requests table">
    <table className={styles.table}>
      <thead><tr>{["Reference", "Customer", "Service", "Status", "Priority", "Technician", "Created", "Follow-up", "Return Date", ...(billing ? ["Billing Status"] : []), "Actions"].map((label) =>
        <th scope="col" key={label}>{label}</th>)}</tr></thead>
      <tbody>{items.map((item) => {
        const ServiceIcon = SERVICE_ICONS[item.serviceType] || ClipboardList;
        const [day, time] = formatDate(item.createdAt).split(", ");
        return <tr key={item.id} onClick={() => onOpen(item)} data-selected={selectedId === item.id}>
        <th scope="row"><button type="button" aria-current={selectedId === item.id ? "true" : undefined} className={styles.reference}
          onClick={(event) => { event.stopPropagation(); onOpen(item); }}>{item.reference || item.id}</button></th>
        <td><strong>{item.name || "Customer"}</strong>{item.phone && <small>{item.phone}</small>}</td>
        <td>{item.serviceType || "—"}</td>
        <td><StatusPill status={item.status} />{item.status === "in_progress" && item.progressStage && <small>{item.progressStage}</small>}</td>
        <td><PriorityPill priority={item.priority} /></td>
        <td>{item.assignedTechnician ? <span className={styles.serviceCell}><span className={styles.avatar} aria-hidden="true">{initials(item.assignedTechnician)}</span>{item.assignedTechnician}</span> : <span className="text-slate-500">Unassigned</span>}</td>
        <td><time dateTime={item.createdAt || undefined}>{day}{time && <small>{time}</small>}</time></td>
        <td><FollowUp value={item.followUpAt} now={now} /></td>
        <td><ReturnDate item={item} /></td>
        {billing && <td>{billing(item).status}</td>}
        <td><RequestActions item={item} onOpen={onOpen} onDelete={onDelete} billingActions={billing?.(item).actions} /></td>
      </tr>; })}</tbody>
    </table>
  </div>;
}

function RequestCard({ item, onOpen, onDelete, selected, compact, now, billing }) {
  return <article className={styles.card} data-selected={selected}>
    <div className={styles.cardTop}><span className={styles.reference}>{item.reference || item.id}</span>{compact ? <PriorityPill priority={item.priority} /> : <StatusPill status={item.status} />}</div>
    <h3>{item.name || "Customer"}</h3><p>{item.serviceType || "Service request"}</p>
    {item.status === "in_progress" && item.progressStage && <p className={styles.currentStage}>{item.progressStage}</p>}
    <dl className={styles.cardFacts}>
      <div><dt>Technician</dt><dd>{item.assignedTechnician || "Unassigned"}</dd></div>
      <div><dt>Created</dt><dd>{formatDate(item.createdAt)}</dd></div>
      {!compact && <><div><dt>Priority</dt><dd><PriorityPill priority={item.priority} /></dd></div><div><dt>Follow-up</dt><dd><FollowUp value={item.followUpAt} now={now} /></dd></div></>}
    </dl>
    <ReturnDate item={item} compact />
    {billing?.(item).status}
    <div className={styles.cardFooter}>
      {!compact && <span><ImageIcon size={15} aria-hidden="true" />{item.images?.length || 0} photos</span>}
      <button type="button" onClick={() => onOpen(item)} aria-current={selected ? "true" : undefined}>View details <ArrowRight size={15} aria-hidden="true" /></button>
      {(onDelete || billing?.(item).actions) && <RequestActions item={item} onOpen={onOpen} onDelete={onDelete} billingActions={billing?.(item).actions} />}
    </div>
  </article>;
}

export default function ServiceWorkspace({ items, loading, error, notice, canCreate, selectedId, onOpen, onDelete, onCreate, onRefresh, billing, children }) {
  const [view, setView] = useState("Table");
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [advanced, setAdvanced] = useState(false);
  const [dateOpen, setDateOpen] = useState(false);
  const [page, setPage] = useState(1);
  const pageSize = 25;
  const now = Date.now();
  const filtered = filterRequests(items, query, filters, now);
  const services = useMemo(() => [...new Set(items.map((item) => item.serviceType).filter(Boolean))].sort(), [items]);
  const technicians = useMemo(() => [...new Set(items.map((item) => item.assignedTechnician).filter(Boolean))].sort(), [items]);
  const filterCount = Object.values(filters).filter(Boolean).length;
  const invalidRange = filters.from && filters.to && filters.from > filters.to;
  const matches = invalidRange ? [] : filtered;
  const pageCount = Math.ceil(matches.length / pageSize);
  const currentPage = Math.min(page, pageCount || 1);
  const start = (currentPage - 1) * pageSize;
  const visible = matches.slice(start, start + pageSize);
  const update = (key, value) => { setFilters((old) => ({ ...old, [key]: value })); setPage(1); };
  const reset = () => { setFilters(EMPTY_FILTERS); setQuery(""); setPage(1); };
  const search = (value) => { setQuery(value); setPage(1); };

  return <div className={styles.workspace + (children ? " " + styles.split : "")}>
    <div className={styles.primaryPane}>
      <header className={styles.header}>
        <div><h1>Service Requests</h1><p>Manage, track and resolve customer service requests.</p></div>
        <div className={styles.headerActions}>
          <div className={styles.switcher} role="group" aria-label="Request view">
            {views.map(({ label, icon: Icon }) => <button className={view === label ? styles.viewActive : undefined} key={label} type="button"
              aria-pressed={view === label} onClick={() => setView(label)}><Icon size={16} aria-hidden="true" />{label}</button>)}
          </div>
          {canCreate && <button type="button" className={styles.primary} onClick={onCreate}><Plus size={18} aria-hidden="true" /> New Request</button>}
        </div>
      </header>

      {error && <div role="alert" className={styles.error}>{error}</div>}
      {notice && <div role="status" className={styles.notice}>{notice}</div>}
      <ServiceStats items={items} loading={loading} selected={filters.status} onFilter={(value) => { if (!value) reset(); else update("status", value); }} />

      <section className={styles.management} aria-label="Request management" aria-busy={loading}>
        <div className={styles.toolbar}>
          <label className={styles.search}>
            <Search size={18} aria-hidden="true" /><span className="sr-only">Search service requests</span>
            <input type="search" placeholder="Search reference, customer, or service…" value={query} onChange={(event) => search(event.target.value)} />
            {query && <button type="button" aria-label="Clear search" onClick={() => search("")}><X size={15} /></button>}
          </label>
          <div className={styles.quickFilters}>
            <FilterField compact label="Status" placeholder="All Status" value={filters.status} onChange={(value) => update("status", value)} options={STATUS_OPTIONS} />
            <FilterField compact label="Priority" placeholder="All Priority" value={filters.priority} onChange={(value) => update("priority", value)} options={PRIORITIES} />
            <FilterField compact label="Service" placeholder="All Services" value={filters.service} onChange={(value) => update("service", value)} options={services.map((value) => ({ value, label: value }))} />
            <FilterField compact label="Technician" placeholder="All Technicians" value={filters.technician} onChange={(value) => update("technician", value)} options={[
              { value: "unassigned", label: "Unassigned" }, ...technicians.map((name) => ({ value: "name:" + name, label: name })),
            ]} />
          </div>
          <div className={styles.toolbarActions}>
            <button type="button" className={styles.secondary} aria-expanded={dateOpen} onClick={() => setDateOpen(!dateOpen)}>
              <CalendarDays size={17} aria-hidden="true" /> Date Range
            </button>
            <button type="button" className={styles.iconButton} aria-label="More filters" title="More filters" aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}>
              <SlidersHorizontal size={17} aria-hidden="true" />{filterCount > 0 && <span className={styles.count}>{filterCount}</span>}
            </button>
            <button type="button" className={styles.iconButton} aria-label="Refresh requests" title="Refresh requests" disabled={loading} onClick={onRefresh}>
              <RefreshCw size={17} aria-hidden="true" />
            </button>
          </div>
        </div>

        {(dateOpen || advanced) && <div className={styles.filters}>
          {dateOpen && <>
            <FilterField label="Created from" type="date" value={filters.from} onChange={(value) => update("from", value)} />
            <FilterField label="Created to" type="date" value={filters.to} onChange={(value) => update("to", value)} />
          </>}
          {advanced && <FilterField label="Follow-up" value={filters.followUp} onChange={(value) => update("followUp", value)}
            options={Object.entries(FOLLOW_UP_LABELS).map(([value, label]) => ({ value, label }))} />}
          <button className={styles.secondary} type="button" onClick={reset}>Reset filters</button>
        </div>}
        {invalidRange && <p role="alert" className={styles.error}>The end date must be on or after the start date.</p>}

        <div className={styles.surface}>
          {loading ? <div className={styles.loadingRows} role="status" aria-label="Loading service requests">
            {Array.from({ length: 5 }, (_, index) => <div key={index} className={styles.skeleton} />)}
          </div> : matches.length === 0 ? <div className={styles.empty}>
            <ClipboardList size={25} aria-hidden="true" /><h2>{error && !items.length ? "Requests could not be loaded" : "No requests found"}</h2>
            {error && !items.length ? <button type="button" className={styles.secondary} onClick={onRefresh}>Retry</button> :
              (filterCount > 0 || query) ? <button type="button" className={styles.secondary} onClick={reset}>Clear search and filters</button> :
              <p>Customer and admin requests will appear here.</p>}
          </div> : view === "Table" ? <RequestTable items={visible} selectedId={selectedId} onOpen={onOpen} onDelete={onDelete} now={now} billing={billing} /> :
            view === "Kanban" ? <div className={styles.kanban} role="region" aria-label="Requests grouped by status" tabIndex={0}>
              {STATUS_OPTIONS.map(({ value, label, tone }) => {
                const all = matches.filter((item) => item.status === value);
                const shown = visible.filter((item) => item.status === value);
                return <section key={value} className={styles.lane} aria-label={label}>
                  <h2 className={styles.laneHeading}><span className={styles.dot + " " + styles[tone]} />{label}<span className={styles.count}>{all.length}</span></h2>
                  {shown.map((item) => <RequestCard key={item.id} item={item} onOpen={onOpen} onDelete={onDelete} selected={selectedId === item.id} compact now={now} billing={billing} />)}
                  {!shown.length && <p className={styles.laneEmpty}>{all.length ? "Requests in this column are on other pages." : "No requests"}</p>}
                  {shown.length > 0 && shown.length < all.length && <p className={styles.laneEmpty}>{shown.length} shown of {all.length}</p>}
                </section>;
              })}
            </div> : <div className={styles.cards}>{visible.map((item) =>
              <RequestCard key={item.id} item={item} onOpen={onOpen} onDelete={onDelete} selected={selectedId === item.id} now={now} billing={billing} />)}</div>}
        </div>

        <footer className={styles.pager}>
          <div className={styles.pageSummary}>
            <p role="status">{loading ? "Loading requests…" : matches.length
              ? "Showing " + (start + 1) + "–" + (start + visible.length) + " of " + matches.length + " requests"
              : "0 matching requests"}</p>
            <span>Latest 200 records</span>
            {filterCount > 0 && <button type="button" onClick={reset}>Clear filters</button>}
          </div>
          {pageCount > 1 && !loading && <nav className={styles.pageButtons} aria-label="Request pages">
            <button type="button" className={styles.iconButton} aria-label="Previous page" disabled={currentPage === 1}
              onClick={() => setPage(currentPage - 1)}><ChevronLeft size={17} aria-hidden="true" /></button>
            {Array.from({ length: pageCount }, (_, index) => index + 1).map((number) =>
              <button type="button" key={number} className={number === currentPage ? styles.primary : styles.secondary}
                aria-label={"Page " + number} aria-current={number === currentPage ? "page" : undefined}
                onClick={() => setPage(number)}>{number}</button>
            )}
            <button type="button" className={styles.iconButton} aria-label="Next page" disabled={currentPage >= pageCount}
              onClick={() => setPage(currentPage + 1)}><ChevronRight size={17} aria-hidden="true" /></button>
          </nav>}
        </footer>
      </section>
    </div>
    {children}
  </div>;
}
