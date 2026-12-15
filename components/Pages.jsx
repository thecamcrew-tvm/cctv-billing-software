'use client';
import { financialSummary, isPending } from "@/lib/financialSummary";
import { useState, useMemo, useEffect, useRef, useId, useCallback } from 'react';
import { useStore } from '@/lib/store';
import { csvCell } from '@/lib/csv';
import { createTemporaryId } from '@/lib/browserIds';
import { useUnsavedInvoiceChanges } from '@/lib/useUnsavedInvoiceChanges';
import BillClient from '@/app/bill/BillClient';
import { baseQuantityMilli, catalogueSaleFields, defaultSellingOption, inventoryStatus, sellingOptions } from '@/lib/inventoryUnits';
import InventoryControls from '@/components/billing/InventoryControls';
import InventoryActions from '@/components/billing/InventoryActions';
import { matchServiceCustomer } from '@/lib/serviceInvoice';
import { businessDate } from '@/lib/serviceWorkCatalog';
import { BILLING_PAYMENT_METHODS, exactBarcodeMatches, invoiceStockDetails, invoiceWhatsAppLink, isBillingDate, searchBillingProducts, spreadInvoiceDiscount } from '@/lib/smartBilling';
import { configuredSellingRate, catalogSnapshot, invoiceLineAmounts, linePaise, paise, quantityMilli, storedHsn, unitLabel, unitSnapshot, validateHsn, validateUnit } from '@/lib/billingItems';
import { BillingUnitFields, quantityAttributes } from './billing/BillingUnitFields';
import { productPurchasePrice, maxAllowedLineDiscount, lineDiscountError, isServiceProduct } from '@/components/billingDiscountLimit';
import { currency, shortCurrency, niceDate, isoToday } from '@/lib/data';
import { SummaryCards, SalesGraph, PaymentAnalytics, RecentInvoices, QuickActions } from './Widgets';
import { Plus, Search, Eye, Trash2, Printer, ArrowLeft, Save, Check, Download, FileText, Users, Package, Wallet, Receipt, ChartNoAxesCombined, Settings as SettingsIcon, Edit2, CalendarDays, X, ChevronDown, ChevronUp } from 'lucide-react';

function InvoicePrintJob({ job, customers, settings, close }) {
  const started = useRef(false);
  const originalTitle = useRef(null);
  const finish = useCallback(() => {
    if (originalTitle.current !== null) document.title = originalTitle.current;
    originalTitle.current = null;
    close(null);
  }, [close]);
  useEffect(() => () => window.removeEventListener('afterprint', finish), [finish]);

  function print() {
    if (started.current) return;
    started.current = true;
    originalTitle.current = document.title;
    document.title = `${job.draft ? 'DRAFT-' : ''}${job.invoice.id}`;
    window.addEventListener('afterprint', finish, { once: true });
    window.print();
  }

  return <div className="invoice-print-only">
    <BillClient invoice={job.invoice} customers={customers} settings={settings} canEdit={false}
      draft={job.draft} onReady={print} printOnly />
  </div>;
}

const blankCustomer = { name: '', company: '', phone: '', email: '', address: '', city: '', state: 'Kerala', pin: '' };
const blankProduct = { number: '', name: '', category: 'CCTV Cameras', productType: '', sku: '', barcode: '', brand: '', model: '', purchasePrice: '', price: '', salePrice: '', stock: '', hsnSac: '', unit: 'nos', customUnit: '' };

// Use the optional catalogue sale price when creating a NEW invoice line.
// Preserve the original Unit Rate for products without a sale price.
// A sale price of 0 is valid; an empty value means no sale price is set.
function productInvoiceRate(product) {
  return configuredSellingRate(product, defaultSellingOption(product));
}

// The catalogue supplies a preview warning. The billing transaction checks live stock.
function productStockWarning(product, quantity = 1) {
  if (!product || isServiceProduct(product)) return null;
  const rawStock = product.stock;
  if (rawStock === null || rawStock === undefined || String(rawStock).trim() === '') return null;
  const available = Number(rawStock);
  if (!Number.isFinite(available) || available < 0) return null;
  if (available === 0) return 'Out of Stock';
  if (Number(quantity) > available) return `Only ${available} in stock`;
  return null;
}

// New invoices use a simple GST-free line calculation. Legacy GST fields are
// read only to reproduce the original amount on previously issued invoices.
const invoiceLineTotals = (item) => invoiceLineAmounts(item, true);

const Field = ({ title, children }) =>
  <div>
    <label className="label">{title}</label>{children}
  </div>
  ;
const Top = ({ title, subtitle, action }) =>
  <div className="mb-6 flex items-start sm:items-center justify-between gap-4 flex-wrap">
    <div>
      <h1 className="page-title">{title}</h1>{subtitle && <p className="text-[13px] muted mt-1">{subtitle}</p>}
    </div>
    {action}
  </div>
  ;
const Empty = ({ text }) =>
  <div className="py-14 text-center muted text-sm">{text}
  </div>
  ;
const Button = ({
  children,
  onClick,
  kind = "primary",
  block = false,
  className = "",
  type = "button",
  ...props
}) => {
  return (
    <button
      type={type}
      onClick={onClick}
      className={`
        btn
        btn-${kind}
        ${block ? "w-full" : ""}
        ${className}
      `}
      {...props}
    >
      {children}
    </button>
  );
};
/**
 * Search existing customers by name, company, phone or email.
 * Calls the existing selectCustomer(id) function in NewInvoice.
 */
function SearchableCustomerSelect({ customers = [], selectedCustomer, onSelect }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const wrapperRef = useRef(null);
  const listId = useId();

  const matches = useMemo(() => {
    const term = query.trim().toLowerCase();
    return customers
      .filter((customer) =>
        [customer.name, customer.id, customer.company, customer.phone, customer.email]
          .some((value) => String(value ?? '').toLowerCase().includes(term))
      )
      .slice(0, 40);
  }, [customers, query]);

  useEffect(() => {
    if (!open) return;
    function closeOnOutsideClick(event) {
      if (!wrapperRef.current?.contains(event.target)) {
        setOpen(false);
        setQuery('');
      }
    }
    document.addEventListener('pointerdown', closeOnOutsideClick);
    return () => document.removeEventListener('pointerdown', closeOnOutsideClick);
  }, [open]);

  function choose(customer) {
    onSelect(String(customer.id));
    setQuery('');
    setActiveIndex(0);
    setOpen(false);
  }

  const selectedLabel = selectedCustomer
    ? `${selectedCustomer.name}${selectedCustomer.phone ? ` — ${selectedCustomer.phone}` : ''}`
    : '';

  return (
    <div className="relative w-full" ref={wrapperRef}>
      <Search
        size={17}
        className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#819288]"
      />
      <input
        type="text"
        className="field !pl-10 !pr-10"
        placeholder="Search customer name, phone, company..."
        value={open ? query : selectedLabel}
        autoComplete="off"
        role="combobox"
        aria-label="Search and select customer"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && matches.length ? `${listId}-option-${Math.min(activeIndex, matches.length - 1)}` : undefined}
        onFocus={() => {
          setQuery('');
          setActiveIndex(0);
          setOpen(true);
        }}
        onChange={(event) => {
          const value = event.target.value;
          setQuery(value);
          setActiveIndex(0);
          setOpen(true);
          // Prevent saving an invoice with an old selection after typing a new name.
          if (selectedCustomer) onSelect('');
        }}
        onKeyDown={(event) => {
          if (!open) return;
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setActiveIndex((previous) => Math.min(previous + 1, Math.max(0, matches.length - 1)));
          } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            setActiveIndex((previous) => Math.max(0, previous - 1));
          } else if (event.key === 'Enter' && matches.length) {
            event.preventDefault();
            choose(matches[Math.min(activeIndex, matches.length - 1)]);
          } else if (event.key === 'Escape') {
            setOpen(false);
            setQuery('');
            event.currentTarget.blur();
          }
        }}
      />
      {selectedCustomer && !open && (
        <button
          type="button"
          onClick={() => {
            onSelect('');
            setQuery('');
          }}
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-gray-500 hover:bg-gray-100"
          aria-label="Clear selected customer"
          title="Clear selection"
        >
          <X size={16} />
        </button>
      )}
      {open && (
        <div
          id={listId}
          role="listbox"
          aria-label="Matching customers"
          className="absolute left-0 right-0 top-full z-50 mt-1 max-h-64 overflow-y-auto rounded-xl border border-[#d9e8dd] bg-white p-1 shadow-xl"
        >
          {matches.length ? (
            matches.map((customer, index) => (
              <button
                key={customer.id}
                id={`${listId}-option-${index}`}
                type="button"
                role="option"
                aria-selected={index === activeIndex}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => choose(customer)}
                className={`block w-full rounded-lg px-3 py-2.5 text-left transition-colors ${
                  index === activeIndex ? 'bg-[#eaf7ed]' : 'hover:bg-[#f2f8f3]'
                }`}
              >
                <span className="block text-sm font-semibold text-[#165035]">{customer.name}</span>
                <span className="mt-0.5 block text-xs text-[#68796d]">
                  {[customer.phone, customer.company]
                    .filter(Boolean).join(' · ') || 'Customer'}
                </span>
              </button>
            ))
          ) : (
            <p className="px-3 py-4 text-center text-sm text-gray-500">
              No customers found. Use Add Customer to create a new record.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export function Dashboard({ go, view, admin }) {
  const { invoices, customers, products, customerCount, productCount, inventorySummary } = useStore();
  const stockSummary = admin?.role === "superadmin" || admin?.permissions?.products?.view
    ? products.reduce((summary, product) => {
      const status = inventoryStatus(product);
      if (Object.hasOwn(summary, status)) summary[status]++;
      return summary;
    }, { "In stock": 0, "Low stock": 0, "Out of stock": 0 })
    : inventorySummary;
  return <>
    <div className="flex flex-wrap justify-between items-center gap-4 mb-6">
      <div className="border-l-4 border-[#cdaa34] pl-5">
        <h1 className="text-[29px] md:text-[34px] font-bold tracking-tight text-[#063e2b]">Welcome Back, {admin?.name || "Admin"}!</h1>
        <p className="text-[13px] muted mt-1">Here's your business overview for today.</p>
      </div>
      <span className="flex gap-2 items-center bg-white border border-[#eee9da] rounded-xl px-4 py-3 shadow-sm text-xs font-semibold"><CalendarDays size={18} className="text-[#087747]" />{new Date().toLocaleDateString('en-GB', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })}</span>
    </div>
    <SummaryCards invoices={invoices} customers={customers} products={products} customerCount={customerCount} productCount={productCount} />
    {stockSummary && <section aria-label="Inventory summary" className="mt-5 grid gap-3 sm:grid-cols-3">
      {Object.entries(stockSummary).map(([label, count]) => <div className="panel p-4" key={label}>
        <p className={label === "In stock" ? "muted" : "font-semibold text-amber-800"}>{label}</p>
        <strong>{count}</strong>
      </div>)}
    </section>}
    <div className="grid grid-cols-1 xl:grid-cols-[1.65fr_1fr] gap-5 mt-5"><SalesGraph /><PaymentAnalytics />
    </div>
    <div className="grid grid-cols-1 xl:grid-cols-[1.65fr_1fr] gap-5 mt-5"><RecentInvoices
      invoices={invoices}
      onView={view}
      onAll={() => go('invoices')}
      canOpen={admin?.role === "superadmin" || admin?.permissions?.invoices?.view === true}
      canViewAll={admin?.role === "superadmin" || admin?.permissions?.invoices?.view === true}
    /><QuickActions go={go} allowed={admin?.role === "superadmin" ? undefined : [
      ...((admin?.permissions?.newInvoice?.view && admin?.permissions?.newInvoice?.create) || admin?.permissions?.invoices?.create ? ["new-invoice"] : []),
      ...(admin?.permissions?.invoices?.view ? ["invoices"] : []),
      ...(admin?.permissions?.reports?.view ? ["reports"] : []),
      ...(admin?.permissions?.products?.view ? ["products"] : []),
    ]} />
    </div>
  </>;
}
export function Invoices({ go, view, admin }) {
  const { invoices, customers, settings, update } = useStore();
  const isSuperAdmin = admin?.role === "superadmin";
  const canCreate = isSuperAdmin || admin?.permissions?.invoices?.create === true || admin?.permissions?.newInvoice?.create === true;
  const canPrint = isSuperAdmin || admin?.permissions?.invoices?.print === true || canCreate;
  const canDelete = isSuperAdmin || admin?.permissions?.invoices?.delete === true;
  const [printJob, setPrintJob] = useState(null);
  const [query, setQuery] = useState(''), [status, setStatus] = useState('All');
  useEffect(() => {
    const q = sessionStorage.getItem('cam-crew-search');
    if (q) {
      setQuery(q);
      sessionStorage.removeItem('cam-crew-search');
    }
  }, []);
  function removeInvoice(id) {
    if (confirm(`Delete invoice ${id}?`)) update('invoices', invoices => invoices.filter(invoice => invoice.id !== id));
  }
  const filtered = invoices.filter(x => (status === 'All' || status === x.status) && [x.id, x.customerName, x.method].join(' ').toLowerCase().includes(query.toLowerCase())).sort((a, b) => b.date.localeCompare(a.date));
  return <>
    <div className={printJob ? "no-print" : undefined}>
    <Top title="Invoices" subtitle="Manage, search, print and track customer invoices." action={canCreate ? <Button onClick={() => go('new-invoice')}><Plus size={17} />New Invoice</Button> : null} />
    <div className="panel p-4">
      <div className="flex gap-3 mb-4 flex-wrap">
        <div className="relative flex-1 min-w-[200px]"><Search size={17} className="absolute left-3 top-3 text-[#809084]" /><input className="field !pl-10" placeholder="Search invoice number or customer" value={query} onChange={e => setQuery(e.target.value)} />
        </div>
        <select className="field max-w-[160px]" value={status} onChange={e => setStatus(e.target.value)}>
          <option>All</option>
          <option>Paid</option>
          <option>Pending</option></select>
      </div>
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>{['Invoice #', 'Customer', 'Date', 'Amount', 'Status', 'Payment', 'Actions'].map(s => <th key={s}>{s}</th>)}
            </tr>
          </thead>
          <tbody>{filtered.map(x =>
            <tr key={x.id}>
              <td className="text-[#04764a] font-bold">{x.id}</td>
              <td>{x.customerName}</td>
              <td>{niceDate(x.date)}</td>
              <td className="font-semibold">{currency(x.total)}</td>
              <td>
                <span className={`badge ${x.status === 'Paid' ? 'badge-paid' : 'badge-pending'}`}>{x.status}</span></td>
              <td>{x.method || '—'}</td>
              <td>
                <div className="flex gap-2">
                  <button title="View" onClick={() => view(x.id)} className="btn btn-outline !p-2"><Eye size={15} /></button>
                  {canPrint && <button type="button" title="Print" aria-label={`Print ${x.id}`} onClick={() => setPrintJob({ invoice: x })}
                    className="btn btn-outline !p-2" disabled={Boolean(printJob)}><Printer size={15} /></button>}
                  {canPrint && <button type="button" title="Choose Save as PDF in the browser dialog" aria-label={`Download PDF ${x.id}`}
                    onClick={() => setPrintJob({ invoice: x })} className="btn btn-outline !p-2" disabled={Boolean(printJob)}><Download size={15} /></button>}
                  {canDelete && !x.serviceRequestId && <button type="button" title="Delete" aria-label={`Delete ${x.id}`} onClick={() => removeInvoice(x.id)} className="btn btn-danger !p-2"><Trash2 size={15} /></button>}
                </div>
              </td>
            </tr>
          )}
          </tbody>
        </table>
      </div>
      {!filtered.length && <Empty text="No matching invoices found." />}
    </div>
    </div>
    {printJob && <InvoicePrintJob job={printJob} customers={customers} settings={settings} close={setPrintJob} />}
  </>;
}
export function InvoiceDetails({ id, go, admin, registerLeave, autoPrint }) {
  const { invoices, customers, products, settings, update } = useStore();
  const isSuperAdmin = admin?.role === "superadmin";
  const canEditInvoice = isSuperAdmin || admin?.permissions?.invoices?.update === true;
  const canUpdate = isSuperAdmin || admin?.permissions?.invoices?.update === true || admin?.permissions?.payments?.update === true;
  const canPrint = isSuperAdmin || admin?.permissions?.invoices?.print === true || admin?.permissions?.newInvoice?.create === true || admin?.permissions?.invoices?.create === true;
  const invoice = invoices.find((item) => item.id === id);
  const [editing, setEditing] = useState(false);
  const [printJob, setPrintJob] = useState(null);
  const startedPrint = useRef(false);
  useEffect(() => {
    if (autoPrint && canPrint && invoice && !startedPrint.current) {
      startedPrint.current = true;
      setPrintJob({ invoice });
    }
  }, [autoPrint, canPrint, invoice]);

  const [selectedMethod, selectMethod] = useState('');
  function markPaid() {
    if (!BILLING_PAYMENT_METHODS.includes(selectedMethod)) return;
    update('invoices', (records) => records.map((item) => item.id === id ? { ...item, status: 'Paid', method: selectedMethod } : item));
  }

  return <>
    <div className="no-print">
      <Top title="Invoice Details" subtitle={id} action={
        <div className="flex flex-wrap gap-2">
          <Button kind="outline" onClick={() => go('invoices')}><ArrowLeft size={16} />Back</Button>
          {invoice && canUpdate && isPending(invoice) && <><select aria-label="Payment method" value={selectedMethod} onChange={e => selectMethod(e.target.value)}>
            <option value="">Select method</option>
            {BILLING_PAYMENT_METHODS.map(m => <option key={m}>{m}</option>)}
          </select><Button kind="light" onClick={markPaid} disabled={editing || !selectedMethod}><Check size={16} />Mark Paid</Button></>}
          {invoice && canPrint && <Button onClick={() => window.print()} disabled={editing}><Printer size={16} />Print / Save PDF</Button>}
        </div>
      } />
    </div>
    <div className={printJob ? "no-print" : undefined}>{invoice
      ? <BillClient key={invoice.id} invoice={invoice} settings={settings} customers={customers} products={products}
          canEdit={canEditInvoice} registerLeave={registerLeave} onEditingChange={setEditing}
          saveSuppliedInvoice={(record) => update('invoices', (records) => records.map((item) => item.id === id ? record : item), { returnSaved: true })} />
      : <Empty text="Invoice not found." />}</div>
    {printJob && <InvoicePrintJob job={printJob} customers={customers} settings={settings} close={setPrintJob} />}
  </>;
}
export function NewInvoice({ go, admin, registerLeave, serviceRequestId, onViewService }) {
  const { products, customers, invoices, update, settings } = useStore();
  const canViewInvoices = admin?.role === "superadmin" || admin?.permissions?.invoices?.view === true;

  const [customerId, setCustomerId] = useState('');
  const [defaultDate] = useState(() => businessDate());
  const [date, setDate] = useState(defaultDate);
  const [terms, setTerms] = useState('Due on Receipt');
  const [dueDate, setDueDate] = useState('');
  const [status, setStatus] = useState('Pending');
  const [method, setMethod] = useState('UPI');
  const [productQuery, setProductQuery] = useState('');
  const [showOptions, setShowOptions] = useState(false);
  const [servicesOnly, setServicesOnly] = useState(false);
  const [productIndex, setProductIndex] = useState(-1);
  const productInput = useRef(null);
  const productDropdownRef = useRef(null);
  const productListRef = useRef(null);
  const productSearchId = useId();
  const productListId = `billing-product-results-${productSearchId}`;
  const editor = useRef(null);
  const successDialog = useRef(null);
  const previewPane = useRef(null);
  const [splitPreview, setSplitPreview] = useState(false);
  const [zoom, setZoom] = useState(100);
  const [validationError, setValidationError] = useState('');
  const [items, setItems] = useState([]);
  const [overallDiscount, setOverallDiscount] = useState('');
  const [overallMode, setOverallMode] = useState('amount');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [previewInvoice, setPreviewInvoice] = useState(null);
  const [printJob, setPrintJob] = useState(null);
  const [finalizedInvoice, setFinalizedInvoice] = useState(null);
  const [actionMessage, setActionMessage] = useState('');
  const [quickProduct, setQuickProduct] = useState(false);
  const [removedItem, setRemovedItem] = useState(null);
  useEffect(() => {
    if (!removedItem) return;
    const timeout = setTimeout(() => setRemovedItem(null), 8000);
    return () => clearTimeout(timeout);
  }, [removedItem]);
  const [recentIds, setRecentIds] = useState([]);
  const replacementId = useRef(null);
  const canQuickAdd = admin?.role === 'superadmin' || admin?.permissions?.products?.create === true;
  const [draftBaseline, setDraftBaseline] = useState(null);
  const [draftReady, setDraftReady] = useState(false);
  const [draftSaving, setDraftSaving] = useState(false);
  const [autoSave, setAutoSave] = useState(false);
  const draftRevision = useRef(null);
  const serviceCustomerSuggested = useRef(false);
  const [linkedService, setLinkedService] = useState(null);
  const [serviceError, setServiceError] = useState('');
  const draftResource = serviceRequestId ? `/api/billing/draft?service=${encodeURIComponent(serviceRequestId)}` : '/api/billing/draft';
  const draftInFlight = useRef(false);
  const cancelDialog = useRef(null);
  const saveInFlight = useRef(false);
  const attemptedInvoiceId = useRef(null);
  const draftKey = `camcrew-invoice-draft:${admin?.id || ''}`;
  const [addCustomerOpen, setAddCustomerOpen] = useState(false);
  const [newCustomer, setNewCustomer] = useState({ ...blankCustomer });
  const [newCustomerError, setNewCustomerError] = useState('');
  const [stockMessage, setStockMessage] = useState('');
  const [discountNotice, setDiscountNotice] = useState('');
  const editableInvoice = JSON.stringify({ customerId, date, terms, dueDate, status, method, items, notes, overallDiscount, overallMode });
  const emptyInvoice = JSON.stringify({ customerId: '', date: defaultDate, terms: 'Due on Receipt', dueDate: '', status: 'Pending', method: 'UPI', items: [], notes: '', overallDiscount: '', overallMode: 'amount' });
  const dirty = !finalizedInvoice && editableInvoice !== (draftBaseline ?? emptyInvoice);
  useUnsavedInvoiceChanges(dirty, saving, registerLeave);
  useEffect(() => {
    if (finalizedInvoice && !printJob) successDialog.current?.showModal();
  }, [finalizedInvoice, printJob]);

  useEffect(() => {
    let cancelled = false;
    async function loadDraft() {
      let draft;
      try {
        const response = await fetch(draftResource, { cache: 'no-store' });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Draft service is unavailable.');
        if (cancelled) return;
        draftRevision.current = data.revision;
        setLinkedService(data.service || null);
        draft = data.draft ?? (serviceRequestId ? null : JSON.parse(localStorage.getItem(draftKey) || 'null'));
        if (draft) serviceCustomerSuggested.current = true;
      } catch (error) {
        if (!cancelled) {
          if (serviceRequestId) setServiceError(error.message);
          else setActionMessage('Drafts could not be loaded. Reopen the editor to retry.');
        }
      } finally {
        if (!cancelled) setDraftReady(true);
      }
      if (cancelled || !Array.isArray(draft?.items)) return;
      const restored = {
        customerId: draft.customerId ?? '', date: draft.date || defaultDate, terms: draft.terms || 'Due on Receipt', dueDate: draft.dueDate || '',
        status: draft.status === 'Paid' ? 'Paid' : 'Pending', method: draft.method || 'UPI',
        items: draft.items.map(({ purchasePrice, ...item }) => item), notes: draft.notes ?? '', overallDiscount: draft.overallDiscount || '', overallMode: draft.overallMode === 'percent' ? 'percent' : 'amount',
      };
      setCustomerId(restored.customerId);
      setDate(restored.date);
      setTerms(restored.terms);
      setDueDate(restored.dueDate);
      setStatus(restored.status);
      setMethod(restored.method);
      restored.items = restored.items.map((item) => ({ ...item, _rowId: createTemporaryId() }));
      setItems(restored.items);
      setNotes(restored.notes);
      setOverallDiscount(restored.overallDiscount);
      setOverallMode(restored.overallMode);
      setDraftBaseline(JSON.stringify(restored));
      setActionMessage('Saved draft restored.');
    }
    void loadDraft();
    return () => { cancelled = true; };
  }, [draftKey, defaultDate, draftResource, serviceRequestId]);

  useEffect(() => {
    if (!linkedService || serviceCustomerSuggested.current) return;
    serviceCustomerSuggested.current = true;
    const match = matchServiceCustomer(linkedService, customers);
    if (match) setCustomerId(String(match.id));
  }, [linkedService, customers]);

  const selectedCustomer = customers.find(
    (customer) => String(customer.id) === String(customerId)
  );

  const invoiceNumber = useMemo(() => {
    const year = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date.slice(0, 4) : defaultDate.slice(0, 4);
    const prefix = String(settings?.invoicePrefix || 'INV').trim() || 'INV';
    const prefixWithYear = `${prefix}-${year}-`;
    const numbers = invoices
      .map((invoice) => String(invoice.id || ''))
      .filter((id) => id.startsWith(prefixWithYear))
      .map((id) => Number(id.slice(prefixWithYear.length)))
      .filter((value) => Number.isInteger(value) && value >= 0);
    const nextNumber = Math.max(24, ...numbers) + 1;
    return `${prefixWithYear}${String(nextNumber).padStart(3, '0')}`;
  }, [date, defaultDate, invoices, settings?.invoicePrefix]);

  const productById = useMemo(() => new Map(products.map(product => [String(product.id), product])), [products]);
  const filteredProducts = useMemo(() => {
    const matches = searchBillingProducts(products, productQuery, servicesOnly);
    if (productQuery.trim() || !recentIds.length) return matches.slice(0, 10);
    const recent = recentIds.map(id => matches.find(product => String(product.id) === id)).filter(Boolean);
    return [...recent, ...matches.filter(product => !recentIds.includes(String(product.id)))].slice(0, 10);
  }, [products, productQuery, servicesOnly, recentIds]);
  const activeProductIndex = showOptions && productIndex < filteredProducts.length ? productIndex : -1;
  const activeProduct = filteredProducts[activeProductIndex];
  const optionId = (product) => `${productListId}-${encodeURIComponent(product.id)}`;

  const closeProductSearch = useCallback(() => {
    replacementId.current = null;
    setShowOptions(false);
    setProductIndex(-1);
  }, []);

  useEffect(() => {
    if (!showOptions) return;
    function closeOnOutsidePointer(event) {
      if (!productDropdownRef.current?.contains(event.target)) closeProductSearch();
    }
    document.addEventListener('pointerdown', closeOnOutsidePointer, true);
    return () => document.removeEventListener('pointerdown', closeOnOutsidePointer, true);
  }, [showOptions, closeProductSearch]);

  useEffect(() => {
    if (productIndex >= filteredProducts.length) setProductIndex(-1);
    const list = productListRef.current;
    const option = activeProductIndex >= 0 ? list?.children[activeProductIndex] : null;
    if (!option) return;
    if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
    const bottom = option.offsetTop + option.offsetHeight;
    if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }, [activeProductIndex, productIndex, filteredProducts.length]);
  const stockDetails = useMemo(() => invoiceStockDetails(items, products), [items, products]);
  const stockWarnings = stockDetails.warnings;

  const rows = useMemo(() => items.map(invoiceLineTotals), [items]);
  const subtotal = rows.reduce((sum, row) => sum + row.gross, 0);
  const discount = rows.reduce((sum, row) => sum + row.discount, 0);
  const netPaise = Math.round(rows.reduce((sum, row) => sum + row.amount, 0) * 100);
  const rawOverall = Number(overallDiscount || 0);
  const requestedDiscount = overallMode === 'percent' ? Math.round(netPaise * rawOverall / 100) : Math.round(rawOverall * 100);
  const capacities = items.map(item => {
    const product = productById.get(item.productId);
    return Math.max(0, Math.round((maxAllowedLineDiscount(item, item.sellingUnitId && !product?.costRestricted ? null : product) - Number(item.discount || 0)) * 100));
  });
  const allocation = rawOverall >= 0 && (overallMode !== 'percent' || rawOverall <= 100) && requestedDiscount <= netPaise
    ? spreadInvoiceDiscount(requestedDiscount, capacities)
    : null;
  const grandTotal = (netPaise - (allocation ? requestedDiscount : 0)) / 100;
  const totalQty = items.reduce((sum, row) => sum + (Number(row.qty) || 0), 0);

  function selectCustomer(nextId) {
    setCustomerId(nextId);
  }

  function openAddCustomer() {
    setNewCustomer(linkedService ? { ...blankCustomer, name: linkedService.name, phone: linkedService.phone,
      email: linkedService.email, address: linkedService.address, city: linkedService.city } : { ...blankCustomer });
    setNewCustomerError('');
    setAddCustomerOpen(true);
  }

  const creatingCustomer = useRef(false);
  async function saveNewCustomer(event) {
    event.preventDefault();
    const entry = Object.fromEntries(
      Object.keys(blankCustomer).map((key) => [key, String(newCustomer[key] ?? '').trim()])
    );

    if (!entry.name) {
      setNewCustomerError('Customer name is required.');
      return;
    }
    if (entry.phone && !/^[+0-9 ()-]{7,20}$/.test(entry.phone)) {
      setNewCustomerError('Enter a valid phone number, or leave it blank.');
      return;
    }
    if (entry.pin && !/^\d{6}$/.test(entry.pin)) {
      setNewCustomerError('PIN code should contain 6 digits.');
      return;
    }
    if (entry.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(entry.email)) {
      setNewCustomerError('Enter a valid email address, or leave it blank.');
      return;
    }

    // Match an existing record rather than duplicating the same name and phone.
    const existing = entry.phone && customers.find((customer) =>
      String(customer.name || '').trim().toLowerCase() === entry.name.toLowerCase() &&
      String(customer.phone || '').replace(/\s+/g, '') === entry.phone.replace(/\s+/g, '')
    );
    if (existing) {
      selectCustomer(String(existing.id));
      setAddCustomerOpen(false);
      return;
    }

    const customer = {
      ...entry,
      id: `C${Date.now()}${Math.random().toString(36).slice(2, 6)}`,
    };

    try {
      if (creatingCustomer.current) return;
      creatingCustomer.current = true;
      if (!await update('customers', previous => [...previous, customer], { throwOnError: true })) throw new Error('Customer not saved. Try again.');
      setCustomerId(customer.id);
      setAddCustomerOpen(false);
      setNewCustomer({ ...blankCustomer });
      setNewCustomerError('');
    } catch (error) {
      console.error('Unable to add customer:', error);
      setNewCustomerError(error.message);
    } finally {
      creatingCustomer.current = false;
    }
  }

  function addProduct(product) {
    if (!product || !String(product.number || '').trim() || !String(product.name || '').trim()) {
      alert('This catalogue product is missing a product number or name. Please update it in Products & Services.');
      return;
    }
    const target = replacementId.current;
    const rowId = target || createTemporaryId();
    if (!target && items.length >= 100) return setStockMessage('An invoice can contain up to 100 items.');
    const row = { _rowId: rowId, ...catalogSnapshot(product), qty: 1, discount: 0,
      purchasePrice: productPurchasePrice(product), isService: isServiceProduct(product),
      ...catalogueSaleFields(product), price: productInvoiceRate(product) };
    setItems(previous => target ? previous.map(item => item._rowId === target ? row : item) : [...previous, row]);
    replacementId.current = null;
    setRecentIds(previous => [String(product.id), ...previous.filter(id => id !== String(product.id))].slice(0, 10));
    setStockMessage('');
    setProductQuery('');
    closeProductSearch();
    requestAnimationFrame(() => document.getElementById('quantity-' + rowId)?.focus());
  }

  function openItemSearch(rowId = null, serviceOnly = false) {
    replacementId.current = rowId;
    setServicesOnly(serviceOnly);
    setProductQuery('');
    setProductIndex(-1);
    setShowOptions(true);
    productInput.current?.focus();
    productInput.current?.scrollIntoView({ block: 'nearest' });
  }

  function addItem() {
    if (items.length >= 100) return setStockMessage('An invoice can contain up to 100 items.');
    const rowId = createTemporaryId();
    setItems(previous => [...previous, { _rowId: rowId, productId: '', name: '', unit: 'nos', qty: 1, price: null }]);
    openItemSearch(rowId);
  }

  function duplicateItem(item, product) {
    if (!product || items.length >= 100) return;
    const option = sellingOptions(product).find(unit => unit.id === item.sellingUnitId);
    if (item.sellingUnitId && !option) return setStockMessage('Select an active selling unit before duplicating this item.');
    const duplicate = { ...item, ...catalogueSaleFields(product, option), _rowId: createTemporaryId(),
      price: configuredSellingRate(product, option), discount: 0 };
    setItems(previous => [...previous, duplicate]);
  }

  function moveItem(index, delta) {
    setItems(previous => {
      const next = [...previous];
      [next[index], next[index + delta]] = [next[index + delta], next[index]];
      return next;
    });
  }

  function productSearchKey(event) {
    if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape' && showOptions) event.preventDefault();
      closeProductSearch();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setShowOptions(true);
      if (!filteredProducts.length) {
        setProductIndex(-1);
        return;
      }
      const last = filteredProducts.length - 1;
      const next = event.key === 'ArrowDown' ? activeProductIndex + 1 : activeProductIndex < 0 ? last : activeProductIndex - 1;
      setProductIndex(Math.max(0, Math.min(last, next)));
      return;
    }
    if (event.key !== 'Enter' || event.repeat) return;
    event.preventDefault();
    const matches = activeProduct ? [] : exactBarcodeMatches(products, productQuery);
    if (matches.length > 1) {
      setShowOptions(true);
      setStockMessage('Multiple products share this barcode. Select the intended product manually.');
      return;
    }
    const product = activeProduct || matches[0];
    if (!product) return;
    const existing = !replacementId.current && matches.length && items.find((item) => item.productId === String(product.id));
    if (existing) {
      editor.current?.querySelector(`[data-item-id="${CSS.escape(existing._rowId)}"] input[aria-label="Line quantity"]`)?.focus();
      setProductQuery('');
      closeProductSearch();
    } else {
      addProduct(product);
    }
  }

  function changeItem(rowId, key, value) {
    const target = items.find((item) => item._rowId === rowId);
    if (!target) return;
    const updated = { ...target, [key]: value };
    const product = productById.get(target.productId);
    const catalog = target.sellingUnitId && !product?.costRestricted ? null : product;
    const max = maxAllowedLineDiscount(updated, catalog);
    if (key === 'discount' && Number(value) > max) {
      setDiscountNotice(`Maximum allowed discount for ${target.name} is ₹${max.toFixed(2)}. The selling amount cannot fall below purchase price.`);
      updated.discount = max;
    } else if (key === 'qty' && Number(updated.discount) > max) {
      updated.discount = max;
      setDiscountNotice(`Discount adjusted to ₹${max.toFixed(2)} because the quantity changed.`);
    } else {
      setDiscountNotice('');
    }
    setItems((previous) => previous.map((item) => item._rowId === rowId ? updated : item));
  }

  function removeItem(rowId) {
    const index = items.findIndex(item => item._rowId === rowId);
    if (index < 0) return;
    if (replacementId.current === rowId) replacementId.current = null;
    setRemovedItem({ item: items[index], index });
    setItems(previous => previous.filter(item => item._rowId !== rowId));
  }

  function prepareInvoice(number) {
    const invalid = (message, selector) => {
      setValidationError(message);
      if (previewInvoice) setPreviewInvoice(null);
      if (selector) requestAnimationFrame(() => editor.current?.querySelector(selector)?.focus());
    };
    if (status === 'Paid' && !BILLING_PAYMENT_METHODS.includes(method)) return invalid('Choose a supported payment method.');
    if (!selectedCustomer) return invalid('Select a customer.', '[aria-label="Search and select customer"]');
    if (!isBillingDate(date)) return invalid('Enter a valid invoice date.', '[aria-label="Invoice Date"]');
    if (dueDate && (!isBillingDate(dueDate) || dueDate < date)) return invalid('The due date must be on or after the invoice date.', '[aria-label="Due Date"]');
    if (!items.length) return invalid('Add at least one invoice item.', '[aria-label="Search by product number or name"]');
    if (stockWarnings.size) return invalid(stockWarnings.values().next().value, '[aria-label="Line quantity"]');
    if (!allocation) return invalid('Overall discount exceeds the remaining permitted discount.', '[aria-label="Overall discount"]');
    try {
      for (const item of items) {
        if (!item.productId) throw new Error('Select a catalogue product or service for each line.');
        if (item.price == null || item.price === '') throw new Error('Configure the selling price in Products & Services.');
        if (item.sellingUnitId && productById.has(item.productId)) {
          baseQuantityMilli(item.qty, { ...item, factor: item.conversionFactor, precision: item.quantityPrecision }, unitSnapshot(productById.get(item.productId)).unit);
        }
        validateHsn(item.hsnSac);
        validateUnit(item);
        linePaise(item.qty, item.price, item.discount || 0, item.unit);
      }
    } catch (error) { return invalid(error.message, '[aria-label="Line quantity"]'); }
    if (
      items.some((item) => {
        const quantity = Number(item.qty);
        const rate = Number(item.price);
        const lineDiscount = Number(item.discount);
        const product = productById.get(item.productId);
        return (
          !String(item.name || '').trim() ||
          !Number.isFinite(quantity) || quantity <= 0 ||
          !Number.isFinite(rate) || rate < 0 ||
          !Number.isFinite(lineDiscount) || lineDiscount < 0 ||
          Boolean(lineDiscountError(item, item.sellingUnitId && !product?.costRestricted ? null : product))
        );
      })
    ) {
      return invalid('Check item descriptions, quantities, rates and discounts. A discount cannot reduce an item below its purchase cost.');
    }
    if (invoices.some((invoice) => invoice.id === number)) {
      return invalid('This invoice number already exists. Refresh and review the existing invoice.');
    }
    setValidationError('');
    return buildInvoice(number);
  }

  function buildInvoice(number = invoiceNumber) {
    const normalizedItems = items.map(({ _rowId, ...item }, index) => ({
      ...item, lineId: _rowId,
      number: String(item.number || '').trim(),
      name: String(item.name || '').trim(),
      qty: Number(item.qty),
      price: Number(item.price),
      discount: (Math.round(Number(item.discount || 0) * 100) + (allocation?.[index] || 0)) / 100,
    }));

    return {
      id: number,
      customerId: selectedCustomer?.id || '',
      customerName: selectedCustomer?.name || '',
      date,
      status,
      method: status === 'Paid' ? method : '',
      notes: notes.trim(),
      total: Number(
        normalizedItems.reduce((sum, line) => sum + invoiceLineTotals(line).total, 0).toFixed(2)
      ),
      items: normalizedItems,
      bankDetails: {
        bankAccountName: String(settings?.bankAccountName || '').trim(),
        bankName: String(settings?.bankName || '').trim(),
        bankAccountNumber: String(settings?.bankAccountNumber || '').trim(),
        bankIfsc: String(settings?.bankIfsc || '').trim().toUpperCase(),
        bankBranch: String(settings?.bankBranch || '').trim(),
        bankUpiId: String(settings?.bankUpiId || '').trim(),
      },
      customerSnapshot: {
        customerName: selectedCustomer?.name || '',
        customerCompany: selectedCustomer?.company || '',
        customerAddress: selectedCustomer?.address || '',
        customerCity: selectedCustomer?.city || '',
        customerState: selectedCustomer?.state || 'Kerala',
        customerPin: selectedCustomer?.pin || '',
        customerPhone: selectedCustomer?.phone || '',
        customerEmail: selectedCustomer?.email || '',
      },
      billMetadata: {
        ...(settings?.company != null ? { sellerName: settings.company } : {}),
        ...(settings?.subtitle != null ? { sellerSubtitle: settings.subtitle } : {}),
        ...(settings?.address != null ? { sellerAddress: settings.address } : {}),
        ...(settings?.phone != null ? { sellerPhone: settings.phone } : {}),
        ...(settings?.email != null ? { sellerEmail: settings.email } : {}),
        terms: terms.trim() || 'Due on Receipt',
        ...(dueDate ? { dueDate } : {}),
        roundToRupee: false,
        adjustment: 0,
      },
    };
  }

  async function writeDraft(value, automatic = false) {
    if (draftInFlight.current || saveInFlight.current || draftRevision.current === null) return false;
    draftInFlight.current = true;
    setDraftSaving(true);
    try {
      const response = await fetch(draftResource, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision: draftRevision.current, draft: value === null ? null : JSON.parse(value) }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Draft could not be saved.');
      draftRevision.current = result.revision;
      setDraftBaseline(value);
      if (!serviceRequestId) try { localStorage.removeItem(draftKey); } catch {}
      setActionMessage(value === null ? 'Draft discarded.' : 'Draft saved.');
      return true;
    } catch (error) {
      if (automatic) setAutoSave(false);
      setActionMessage(`${automatic ? 'Auto-save failed. ' : ''}${error.message}`);
      return false;
    } finally {
      draftInFlight.current = false;
      setDraftSaving(false);
    }
  }

  useEffect(() => {
    if (!autoSave || !dirty || saving || draftSaving || finalizedInvoice) return;
    const timer = window.setTimeout(() => void writeDraft(editableInvoice, true), 1800);
    return () => window.clearTimeout(timer);
  }, [autoSave, dirty, editableInvoice, saving, draftSaving, finalizedInvoice]);

  function resetInvoice() {
    attemptedInvoiceId.current = null;
    setFinalizedInvoice(null);
    setCustomerId('');
    setDate(defaultDate);
    setTerms('Due on Receipt');
    setDueDate('');
    setStatus('Pending');
    setMethod('UPI');
    setItems([]);
    setRemovedItem(null);
    replacementId.current = null;
    setOverallDiscount('');
    setOverallMode('amount');
    setNotes('');
    setProductQuery('');
    setShowOptions(false);
    setStockMessage('');
    setDiscountNotice('');
    setActionMessage('');
    setPreviewInvoice(null);
    setDraftBaseline(null);
    setValidationError('');
    setSplitPreview(false);
  }

  function leaveInvoice() {
    cancelDialog.current?.close();
    if (canViewInvoices) go('invoices', { discard: true });
    else resetInvoice();
  }

  function cancelInvoice() {
    closeProductSearch();
    if (dirty) cancelDialog.current?.showModal();
    else leaveInvoice();
  }

  async function saveInvoice(andPrint) {
    if (saveInFlight.current || draftInFlight.current || finalizedInvoice) return;
    closeProductSearch();
    const invoiceData = prepareInvoice(attemptedInvoiceId.current || invoiceNumber);
    if (!invoiceData) return;
    attemptedInvoiceId.current = invoiceData.id;
    saveInFlight.current = true;
    setSaving(true);
    setActionMessage('');
    try {
      const saved = await update('invoices', (previous) => {
        if (previous.some((invoice) => invoice.id === invoiceData.id)) throw new Error('An invoice with this number already exists.');
        return [invoiceData, ...previous];
      }, { returnSaved: true, draftRevision: draftRevision.current ?? undefined, serviceRequestId });
      if (!saved?.id) throw new Error('Saving could not be confirmed. Check the invoice list before retrying.');
      try {
        if (!serviceRequestId) localStorage.removeItem(draftKey);
      } catch {
        // The invoice is already saved.
      }
      setPreviewInvoice(null);
      setFinalizedInvoice(saved);
      if (draftRevision.current !== null) draftRevision.current += 1;
      window.scrollTo({ top: 0 });
      if (andPrint) setPrintJob({ invoice: saved });
    } catch (error) {
      setActionMessage(error.message);
      const change = error.rateChange;
      if (change && window.confirm(change.name + ': ' + currency(change.previous) + ' to ' + currency(change.current) + '. Apply the updated price for review?')) {
        setItems(previous => previous.map(item => item._rowId === change.lineId ? { ...item, price: change.current } : item));
        setPreviewInvoice(null);
        setActionMessage('Updated price applied. Review the invoice before saving again.');
      }
    } finally {
      saveInFlight.current = false;
      setSaving(false);
    }
  }

  if (!draftReady) return <p role="status" className="panel p-5">Loading invoice workspace…</p>;
  if (serviceError) return <div className="panel space-y-3 p-5">
    <p role="alert">{serviceError}</p>
    <Button onClick={() => onViewService?.(serviceRequestId)}>Back to Service Request</Button>
  </div>;
  const linkedServicePanel = linkedService && <section className="panel no-print mb-4 flex flex-wrap items-center justify-between gap-3 p-4">
    <div><h2 className="font-bold text-slate-900">Linked Service Request</h2>
      <p className="text-sm text-slate-700">{linkedService.reference || linkedService.id} · {linkedService.name} · {linkedService.serviceType} · {linkedService.status.replaceAll('_', ' ')}</p>
      <p className="text-xs text-slate-500">Service &amp; Repair</p></div>
    <Button kind="outline" onClick={() => onViewService?.(linkedService.id)}>View Service Request</Button>
  </section>;
  const working = saving || draftSaving || Boolean(printJob);
  const actionBar = <div className="no-print sticky bottom-0 z-30 mt-5 space-y-2 rounded-xl border border-slate-200 bg-white p-3 pb-[max(.75rem,env(safe-area-inset-bottom))] shadow-lg sm:p-4">
    <div className="flex flex-wrap gap-2" role="group" aria-label="Invoice actions">
      <Button kind="outline" className="!border-red-300 !text-red-700" onClick={cancelInvoice} disabled={working}>Cancel</Button>
      <Button kind="outline" onClick={() => void writeDraft(editableInvoice)} disabled={working || draftRevision.current === null}>Save Draft</Button>
      <Button kind="outline" onClick={() => {
        setPreviewInvoice(buildInvoice());
        window.scrollTo({ top: 0 });
      }} disabled={working}><Eye size={16} />Preview Bill</Button>
      <Button kind="outline" onClick={() => setPrintJob({ invoice: buildInvoice(), draft: true })} disabled={working}><Printer size={16} />Print</Button>
      <Button kind="outline" title="Choose Save as PDF in the browser dialog" onClick={() => setPrintJob({ invoice: buildInvoice(), draft: true })} disabled={working}><Download size={16} />Download PDF</Button>
      <Button onClick={() => saveInvoice(false)} disabled={working}><Save size={16} />Save Invoice</Button>
      <Button onClick={() => saveInvoice(true)} disabled={working}><Printer size={16} />Save &amp; Print</Button>
      <strong className="ml-auto self-center whitespace-nowrap text-sm text-slate-800">{currency(grandTotal)}</strong>
    </div>
    {validationError && <p role="alert" className="text-sm font-semibold text-red-700">{validationError}</p>}
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-700">
      <label className="inline-flex items-center gap-2">
        <input type="checkbox" checked={autoSave} onChange={(event) => setAutoSave(event.target.checked)} disabled={draftRevision.current === null} />Auto-save draft
      </label>
      {draftBaseline && <Button kind="outline" className="!py-1 !text-xs" disabled={working} onClick={async () => {
        if (window.confirm('Discard the saved draft?') && await writeDraft(null)) resetInvoice();
      }}>Discard Draft</Button>}
      {(saving || draftSaving || actionMessage || dirty) && <p role="status">{saving ? 'Saving invoice…' : draftSaving ? 'Saving draft…' : dirty && !actionMessage ? 'Unsaved changes' : actionMessage}</p>}
    </div>
  </div>;
  const discardDialog = <dialog ref={cancelDialog} aria-labelledby="cancel-invoice-title" aria-describedby="cancel-invoice-message"
      className="no-print m-auto w-[calc(100%_-_2rem)] max-w-md rounded-xl border border-slate-200 bg-white p-6 text-slate-900 shadow-xl backdrop:bg-slate-950/50">
    <h2 id="cancel-invoice-title" className="text-lg font-bold">Cancel New Invoice?</h2>
    <p id="cancel-invoice-message" className="my-4 text-sm">You have unsaved changes. If you cancel now, your unsaved invoice details will be discarded.</p>
    <div className="flex flex-wrap justify-end gap-2">
      <Button kind="outline" autoFocus onClick={() => cancelDialog.current?.close()}>Continue Editing</Button>
      <Button onClick={leaveInvoice}>Discard &amp; Exit</Button>
    </div>
  </dialog>;
  const printDocument = printJob && <InvoicePrintJob job={printJob} customers={customers} settings={settings} close={setPrintJob} />;
  const displayedInvoice = finalizedInvoice || previewInvoice;
  const whatsApp = finalizedInvoice && invoiceWhatsAppLink(finalizedInvoice, currency);
  function workspaceKeys(event) {
    if (event.defaultPrevented || event.repeat || working || finalizedInvoice) return;
    const key = event.key.toLowerCase();
    const command = event.ctrlKey || event.metaKey;
    if (command && key === 's') {
      event.preventDefault();
      void writeDraft(editableInvoice);
    } else if (command && key === 'p') {
      event.preventDefault();
      setPrintJob({ invoice: buildInvoice(), draft: true });
    } else if (key === 'escape' && previewInvoice && !cancelDialog.current?.open) {
      setPreviewInvoice(null);
    } else if (!previewInvoice && ['f2', 'f3', 'f4', 'f6', 'f8'].includes(key)) {
      event.preventDefault();
      if (key === 'f2') editor.current?.querySelector('[aria-label="Search and select customer"]')?.focus();
      if (key === 'f3') productInput.current?.focus();
      if (key === 'f4') addItem();
      if (key === 'f6') editor.current?.querySelector('[aria-label="Payment Status"]')?.focus();
      if (key === 'f8') { closeProductSearch(); setPreviewInvoice(buildInvoice()); window.scrollTo({ top: 0 }); }
    }
  }

  if (displayedInvoice) return <>
    <section aria-label={finalizedInvoice ? "Saved invoice" : "Bill preview"} className={printJob ? "no-print" : undefined} onKeyDown={workspaceKeys}>
      {linkedServicePanel}
      <div className="no-print">
        <Top title={finalizedInvoice ? "Invoice Saved" : "Bill Preview"} subtitle={displayedInvoice.id}
          action={!finalizedInvoice && <Button kind="outline" onClick={() => setPreviewInvoice(null)} disabled={working}><ArrowLeft size={16} />Back to Editing</Button>} />
      </div>
      {!finalizedInvoice && <div className="no-print mb-3 flex flex-wrap items-center gap-2" role="group" aria-label="Preview zoom">
        <Button kind="outline" onClick={() => setZoom((value) => Math.max(40, value - 10))}>Zoom Out</Button>
        <output aria-label="Zoom level">{zoom}%</output>
        <Button kind="outline" onClick={() => setZoom((value) => Math.min(150, value + 10))}>Zoom In</Button>
        <Button kind="outline" onClick={() => setZoom(Math.round(Math.min(1.5, (previewPane.current.clientWidth - 24) / 794) * 100))}>Fit to Width</Button>
        <Button kind="outline" onClick={() => setZoom(Math.round(Math.min((innerHeight - 100) / 1123, (previewPane.current.clientWidth - 24) / 794) * 100))}>Fit to Page</Button>
      </div>}
      <div ref={previewPane} className="billing-preview-pane overflow-x-auto">
        <div className="billing-preview-scale" style={{ '--billing-preview-zoom': finalizedInvoice ? 1 : zoom / 100 }}>
          <BillClient invoice={displayedInvoice} settings={settings} customers={customers} canEdit={false} draft={!finalizedInvoice} />
        </div>
      </div>
      {finalizedInvoice ? <div className="no-print mt-5 flex flex-wrap gap-2">
        <Button kind="outline" onClick={() => setPrintJob({ invoice: finalizedInvoice })} disabled={working}><Printer size={16} />Print / Save PDF</Button>
        <Button onClick={resetInvoice} disabled={working}>New Invoice</Button>
        {canViewInvoices && <Button kind="outline" onClick={() => go('invoices')} disabled={working}>All Invoices</Button>}
      </div> : actionBar}
    </section>
    {printDocument}
    {discardDialog}
    {finalizedInvoice && <dialog ref={successDialog} aria-labelledby="invoice-success-title"
      className="no-print m-auto w-[calc(100%_-_2rem)] max-w-lg rounded-xl border border-slate-200 bg-white p-6 text-slate-900 shadow-xl backdrop:bg-slate-950/50">
      <Check className="mb-2 text-green-700" size={26} />
      <h2 id="invoice-success-title" className="text-lg font-bold">Invoice Saved Successfully</h2>
      <p className="mt-1 text-sm">{finalizedInvoice.id} · {finalizedInvoice.customerName}</p>
      <dl className="my-4 grid grid-cols-2 gap-2 text-sm">
        <dt>Invoice total</dt><dd>{currency(finalizedInvoice.total)}</dd>
        <dt>Amount received</dt><dd>{currency(finalizedInvoice.status === 'Paid' ? finalizedInvoice.total : 0)}</dd>
        <dt>Balance due</dt><dd>{currency(finalizedInvoice.status === 'Paid' ? 0 : finalizedInvoice.total)}</dd>
        <dt>Payment status</dt><dd>{finalizedInvoice.status}</dd>
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button kind="outline" onClick={() => { successDialog.current.close(); setPrintJob({ invoice: finalizedInvoice }); }}>Print Invoice</Button>
        <Button kind="outline" title="Choose Save as PDF in the browser dialog" onClick={() => { successDialog.current.close(); setPrintJob({ invoice: finalizedInvoice }); }}>Download PDF</Button>
        {whatsApp && <a className="btn btn-outline" href={whatsApp} target="_blank" rel="noopener noreferrer">Share via WhatsApp</a>}
        <Button kind="outline" onClick={() => successDialog.current.close()}>View Invoice</Button>
        {!serviceRequestId && <Button onClick={resetInvoice}>Create Another Invoice</Button>}
        {canViewInvoices && <Button kind="outline" onClick={() => go('invoices')}>Back to Invoices</Button>}
      </div>
    </dialog>}
  </>;

  return (
    <>
    <div ref={editor} className={printJob ? "no-print" : undefined} onKeyDown={workspaceKeys}>
      {linkedServicePanel}
      <Top
        title="Create New Invoice"
        subtitle="Select products at their sale prices, with editable rates and discounts."
        action={<div className="flex flex-wrap gap-2">
          <Button kind="outline" className="hidden xl:inline-flex" onClick={() => setSplitPreview((value) => !value)}
            aria-pressed={splitPreview}>{splitPreview ? 'Edit Mode' : 'Split View'}</Button>
          {canViewInvoices && (
          <Button kind="outline" onClick={() => go('invoices')}>
            <ArrowLeft size={16} /> All Invoices
          </Button>
          )}
          <details className="relative text-sm">
            <summary className="btn btn-outline cursor-pointer">Keyboard shortcuts</summary>
            <p className="absolute right-0 z-40 mt-2 w-64 rounded-lg border bg-white p-3 shadow">
              F2 customer · F3 product · F4 add item · F6 payment · F8 preview · Ctrl/⌘+S draft · Ctrl/⌘+P print
            </p>
          </details>
        </div>}
      />

      <div className={`grid grid-cols-1 gap-5 items-start ${splitPreview ? 'xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]' : 'xl:grid-cols-[minmax(0,1.8fr)_minmax(290px,0.8fr)]'}`}>
        <div className="space-y-5 min-w-0">
          <section className="panel p-5 sm:p-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-bold text-[#0C1C33]">Invoice Details</h2>
              <span className="rounded-lg bg-blue-50 px-3 py-2 text-xs font-bold text-blue-800">{invoiceNumber}</span>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field title="Invoice Date *">
                <input className="field" aria-label="Invoice Date" type="date" value={date} onChange={(event) => setDate(event.target.value)} />
              </Field>
              <Field title="Payment Terms">
                <input className="field" aria-label="Payment Terms" value={terms} maxLength={80} onChange={(event) => setTerms(event.target.value)} />
              </Field>
              <Field title="Due Date">
                <input className="field" aria-label="Due Date" type="date" min={date} value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
              </Field>
            </div>
          </section>

          <section className="panel relative z-20 overflow-visible p-5 sm:p-6">
            <h2 className="mb-4 text-base font-bold text-[#0C1C33]">Customer Details</h2>
            <div className="space-y-4">
                <Field title="Customer *">
                  <div className="flex flex-wrap items-start gap-2">
                    <div className="min-w-0 basis-48 flex-1">
                      <SearchableCustomerSelect
                        customers={customers}
                        selectedCustomer={selectedCustomer}
                        onSelect={selectCustomer}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={openAddCustomer}
                      className="btn btn-outline shrink-0 !px-3"
                      title="Add a new customer without leaving this invoice"
                    >
                      <Plus size={16} /> Add Customer
                    </button>
                  </div>
                </Field>
              {selectedCustomer ? (
                <div className="rounded-xl border border-[#dce9df] bg-[#f8fbf8] p-4">
                  <div className="flex items-center gap-2 text-[11px] uppercase tracking-wide font-bold text-[#6d8371] mb-2">
                    <Users size={14} /> Bill To
                  </div>
                  <div className="text-sm font-bold text-[#164d34]">{selectedCustomer.name}</div>
                  <div className="mt-1 text-xs leading-5 text-[#576c5c]">
                    {[selectedCustomer.company, selectedCustomer.address, selectedCustomer.city, selectedCustomer.state, selectedCustomer.pin].filter(Boolean).join(', ') || 'No address provided'}
                    {selectedCustomer.phone && <span className="block">Phone: {selectedCustomer.phone}</span>}
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-[#d4e1d6] bg-[#f9fbf9] px-4 py-4 text-xs text-[#6c7d6f]">
                  Select a customer to show their billing information here.
                </div>
              )}
            </div>
          </section>

          {/* Search and editable invoice items table */}
          <section className="panel overflow-visible">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e8ede8] px-5 sm:px-6 py-4 bg-[#fbfdfb]">
              <div className="flex items-center gap-3">
                <span className="flex items-center justify-center w-9 h-9 rounded-lg bg-[#e9f5ed] text-[#08633c]">
                  <Package size={18} />
                </span>
                <div>
                  <h2 className="text-base font-bold text-[#0C1C33]">Invoice Items</h2>
                  <p className="text-xs muted mt-1">Add products, materials and services to your invoice.</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-[#587262]">{items.length} line item{items.length !== 1 ? 's' : ''}</span>
                <Button kind="light" onClick={addItem}>Add Item</Button>
                {canQuickAdd && <Button kind="outline" onClick={() => setQuickProduct(true)}>Quick Add Product</Button>}
              </div>
            </div>

            <div className="p-5 sm:p-6">
              <div className="flex flex-col sm:flex-row items-end gap-3">
                <div ref={productDropdownRef} className={`relative w-full flex-1 min-w-0 ${showOptions ? 'z-30' : ''}`}>
                  <label htmlFor={productSearchId} className="label">{replacementId.current ? 'Select a product or service for this row' : 'Search by product, category, SKU or barcode'}</label>
                  <div className="relative">
                  <Search size={18} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#758579]" />
                  <input
                    id={productSearchId}
                    ref={productInput}
                    type="text"
                    autoComplete="off"
                    role="combobox"
                    className="field !pl-10 !pr-11"
                    aria-label="Search by product number or name"
                    aria-autocomplete="list"
                    aria-expanded={showOptions}
                    aria-activedescendant={activeProduct ? optionId(activeProduct) : undefined}
                    value={productQuery}
                    onChange={(event) => {
                      setProductQuery(event.target.value);
                      setProductIndex(-1);
                      setShowOptions(true);
                    }}
                    onFocus={() => setShowOptions(true)}
                    onClick={() => setShowOptions(true)}
                    onKeyDown={productSearchKey}
                    placeholder="Name, SKU, model, HSN/SAC or scan a barcode"
                    aria-controls={showOptions ? productListId : undefined}
                  />
                  <button type="button"
                    className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-lg text-slate-600 hover:text-blue-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
                    aria-label={showOptions ? 'Close product results' : 'Open product results'}
                    aria-expanded={showOptions}
                    aria-controls={showOptions ? productListId : undefined}
                    onClick={() => {
                      if (showOptions) closeProductSearch();
                      else {
                        productInput.current?.focus();
                        setShowOptions(true);
                      }
                    }}>
                    {showOptions ? <ChevronUp size={18} aria-hidden="true" /> : <ChevronDown size={18} aria-hidden="true" />}
                  </button>
                  </div>
                  {showOptions && (
                    <div id={productListId} ref={productListRef} role="listbox" aria-label="Product results" className="absolute top-full left-0 right-0 z-30 mt-1 max-h-64 overflow-y-auto rounded-xl border border-[#dce9df] bg-white shadow-xl">
                      {filteredProducts.map((product, resultIndex) => {
                        const stockWarning = productStockWarning(product);
                        return (
                        <button
                          key={product.id}
                          id={optionId(product)}
                          type="button"
                          tabIndex={-1}
                          role="option"
                          aria-selected={resultIndex === activeProductIndex}
                          className={`flex w-full items-center justify-between gap-3 border-b px-4 py-3 text-left last:border-0 ${resultIndex === activeProductIndex ? "ring-2 ring-inset ring-blue-500" : ""} ${stockWarning ? "border-red-200 bg-red-50 hover:bg-red-100" : resultIndex === activeProductIndex ? "border-[#edf2ee] bg-blue-50" : "border-[#edf2ee] hover:bg-[#f2f9f4]"}`}
                          title={stockWarning ? `${product.name}: ${stockWarning}` : undefined}
                          onClick={() => addProduct(product)}
                        >
                          <span className="min-w-0">
                            <span className={`block text-xs font-bold ${stockWarning ? "text-red-700" : "text-[#075c3b]"}`}>{product.number}</span>
                            <span className={`block text-sm ${stockWarning ? "font-bold text-red-700" : "text-[#273b2e]"}`}>{product.name}</span>
                            <span className="block text-xs text-slate-500">{[product.category, product.model, storedHsn(product), unitLabel(product), product.stock !== '' && product.stock != null ? `${product.stock} available` : ''].filter(Boolean).join(' · ')}</span>
                            {stockWarning && <span className="mt-1 block text-[11px] font-extrabold text-red-700">{stockWarning}</span>}
                          </span>
                          <span className="shrink-0 text-right">
                            <span className="block text-sm font-bold text-[#174c94]">
                              {productInvoiceRate(product) === null ? 'Price missing' : currency(productInvoiceRate(product)) + ' / ' + unitLabel(defaultSellingOption(product) || product)}
                            </span>
                            <span className="block text-xs text-slate-500">{inventoryStatus(product)}</span>
                          </span>
                        </button>
                      );})}
                      {!filteredProducts.length && (
                        <div role="status" className="px-4 py-3 text-sm muted">No matching products found.</div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="mt-3 flex flex-wrap gap-2">
                <Button kind="outline" onClick={() => openItemSearch(null, true)}>Add Service</Button>
                {quickProduct && canQuickAdd && <Products admin={admin} quickAdd={{ close: () => setQuickProduct(false), select: product => { setQuickProduct(false); addProduct(product); } }} />}
              </div>
              {removedItem && <p role="status" className="mt-3 text-sm">Item removed. <button type="button" className="text-blue-700 underline" disabled={items.length >= 100} onClick={() => {
                setItems(previous => [...previous.slice(0, removedItem.index), removedItem.item, ...previous.slice(removedItem.index)]);
                setRemovedItem(null);
              }}>Undo</button></p>}
              {stockMessage && <p role="status" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700">{stockMessage}</p>}
              {discountNotice && <p role="alert" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">{discountNotice}</p>}
              {items.length ? (
                <div className="invoice-items-layout mt-4">
                  <table className="invoice-items-table" aria-label="Invoice items">
                    <thead><tr>{["Sl.No", "Product / Description", "HSN/SAC", "Unit", "Qty", "Rate", "Amount", "Actions"].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
                    <tbody>
                    {items.map((item, index) => {
                      const product = productById.get(item.productId);
                      const options = sellingOptions(product);
                      const warning = stockWarnings.get(item.productId);
                      const balance = stockDetails.balances.get(item.productId);
                      const maximumDiscount = maxAllowedLineDiscount(item, item.sellingUnitId && !product?.costRestricted ? null : product);
                      const customStep = item.unit === "custom" && item.quantityPrecision != null ? 10 ** -item.quantityPrecision : null;
                      let quantityError;
                      let consumption;
                      try {
                        consumption = item.sellingUnitId && product
                          ? baseQuantityMilli(item.qty, { ...item, factor: item.conversionFactor, precision: item.quantityPrecision }, unitSnapshot(product).unit)
                          : quantityMilli(item.qty, item.unit);
                      } catch (error) { quantityError = error.message; }
                      return <tr key={item._rowId} data-item-id={item._rowId} className={warning ? "bg-red-50" : undefined}>
                        <td data-label="Item">{index + 1}</td>
                        <td data-label="Product / Description">
                          <strong className="block break-words">{item.name || "Select a product or a service"}</strong>
                          <p className="muted">{item.number}</p>
                          <button type="button" className="py-1 text-blue-700 underline" onClick={() => openItemSearch(item._rowId)}>{item.productId ? "Change product" : "Select product"}</button>
                          {balance && <p className="muted">{inventoryStatus(product)} · Available {balance.available / 1000} {unitLabel(product)} · Remaining {(balance.available - balance.requested) / 1000} {unitLabel(product)}
                            {consumption != null && <span className="block">Uses {consumption / 1000} {unitLabel(product)} from stock</span>}</p>}
                          {warning && <p role="status" className="font-semibold text-red-700">{warning}</p>}
                        </td>
                        <td data-label="HSN/SAC">{item.hsnSac || "—"}</td>
                        <td data-label="Unit">{options.length > 1 || (options.length === 1 && options[0].id !== item.sellingUnitId) ?
                          <select className="field" aria-label="Selling unit" value={options.some(option => option.id === item.sellingUnitId) ? item.sellingUnitId : ""} onChange={event => {
                            const option = options.find(unit => unit.id === event.target.value);
                            if (option) setItems(previous => previous.map(row => row._rowId === item._rowId ? { ...row, ...catalogueSaleFields(product, option), qty: 1, discount: 0 } : row));
                          }}><option value="" disabled>Choose unit</option>{options.map(option => <option key={option.id} value={option.id}>{unitLabel(option)}</option>)}</select> : unitLabel(item)}</td>
                        <td data-label="Qty">
                          <input className="field" type="number" {...(customStep ? { min: customStep, step: customStep } : quantityAttributes(item.unit))} id={"quantity-" + item._rowId} value={item.qty}
                            aria-label="Line quantity" aria-invalid={Boolean(quantityError)} onChange={event => changeItem(item._rowId, "qty", event.target.value)}
                            onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); const next = items[index + 1]; if (next) document.getElementById("quantity-" + next._rowId)?.focus(); else productInput.current?.focus(); } }} />
                          {quantityError && <p className="text-red-700">{quantityError}</p>}
                        </td>
                        <td data-label="Rate" className="invoice-items-money">{item.price == null || item.price === "" ? <span className="text-red-700">{item.productId ? "Configure price in Products" : "—"}</span> : <span aria-label="Rate">{currency(item.price)}</span>}</td>
                        <td data-label="Amount" className="invoice-items-money"><strong>{currency(rows[index].amount)}</strong>
                          <label className="mt-1 block muted">Discount<input className="field" type="number" min="0" step="0.01" max={maximumDiscount} value={item.discount ?? 0} disabled={!item.productId}
                            aria-label="Line discount in rupees" onChange={event => changeItem(item._rowId, "discount", event.target.value)} /></label>
                        </td>
                        <td data-label="Actions"><div className="flex flex-wrap gap-x-2">
                          <button type="button" className="py-2 text-blue-700 disabled:opacity-40" disabled={!product} onClick={() => duplicateItem(item, product)}>Duplicate</button>
                          <button type="button" className="py-2 text-red-700" onClick={() => removeItem(item._rowId)}>Remove</button>
                          <button type="button" className="py-2 disabled:opacity-40" disabled={index === 0} onClick={() => moveItem(index, -1)}>Move up</button>
                          <button type="button" className="py-2 disabled:opacity-40" disabled={index === items.length - 1} onClick={() => moveItem(index, 1)}>Move down</button>
                        </div></td>
                      </tr>;
                    })}
                    </tbody>
                  </table>
                  <Button className="mt-3" kind="outline" onClick={addItem}>Add Item</Button>
                </div>
              ) : (
                <div className="mt-5 rounded-xl border-2 border-dashed border-[#e0e9e1] bg-[#fbfdfb] px-5 py-10 text-center">
                  <Package size={30} className="mx-auto mb-3 text-[#89a18e]" />
                  <p className="text-sm font-semibold text-[#345e42]">No products added</p>
                  <p className="mt-1 text-xs muted">Search by product number or name above, then select a catalogue product to add it.</p>
                </div>
              )}
            </div>
          </section>

          <section className="panel p-5 sm:p-6">
            <h2 className="mb-4 text-base font-bold text-[#0C1C33]">Notes and Payment Details</h2>
            <div className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field title="Payment Status">
                  <select className="field" aria-label="Payment Status" value={status} onChange={(event) => setStatus(event.target.value)}>
                    <option value="Pending">Pending</option>
                    <option value="Paid">Paid</option>
                  </select>
                </Field>
                <Field title="Payment Method">
                  <select
                    className="field"
                    disabled={status !== 'Paid'}
                    value={method}
                    onChange={(event) => setMethod(event.target.value)}
                  >
                    {BILLING_PAYMENT_METHODS.map((value) => (
                      <option key={value} value={value}>{value}</option>
                    ))}
                  </select>
                </Field>
            </div>
            <Field title="Invoice Notes (optional)">
              <textarea
                className="field"
                rows={3}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                placeholder="Special instructions, delivery details, or notes..."
              />
            </Field>
          </section>
        </div>

        {/* Sticky invoice summary */}
        <div className="min-w-0 space-y-4">
        {splitPreview && <section className="billing-split-preview hidden min-w-0 xl:block" aria-label="Live bill preview">
          <BillClient invoice={buildInvoice()} settings={settings} customers={customers} canEdit={false} draft />
        </section>}
        <aside className="panel overflow-hidden">
          <div className="border-b border-slate-200 bg-slate-50 p-5">
            <h2 className="text-base font-bold text-[#0C1C33]">Invoice Summary</h2>
            <p className="mt-1 text-xs font-semibold text-slate-500">{invoiceNumber}</p>
          </div>
          <div className="p-5 space-y-4">
            <div className="flex justify-between gap-3 text-sm">
              <span className="muted">Line Items</span>
              <strong>{items.length}</strong>
            </div>
            <div className="flex justify-between gap-3 text-sm">
              <span className="muted">Total Quantity</span>
              <strong>{totalQty.toLocaleString('en-IN', { maximumFractionDigits: 3 })}</strong>
            </div>
            <div className="border-t border-[#e8ede8] pt-4 space-y-3">
              <div className="flex justify-between gap-3 text-sm">
                <span className="muted">Subtotal</span>
                <strong>{currency(subtotal)}</strong>
              </div>
              <div className="flex justify-between gap-3 text-sm">
                <span className="muted">Item discounts</span>
                <strong className="text-[#a33a32]">− {currency(discount)}</strong>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor="overall-invoice-discount" className="text-sm">Overall discount</label>
                <div className="flex w-full gap-2">
                  <select aria-label="Overall discount type" className="field" value={overallMode} onChange={(event) => setOverallMode(event.target.value)}>
                    <option value="amount">Amount (₹)</option><option value="percent">Percentage</option>
                  </select>
                  <input id="overall-invoice-discount" aria-label="Overall discount" aria-invalid={!allocation}
                    className="field" type="number" min="0" step="0.01" value={overallDiscount} onChange={(event) => setOverallDiscount(event.target.value)} />
                </div>
                {!allocation && <p className="text-xs text-red-700">Discount exceeds the available amount.</p>}
              </div>
              <div className="flex justify-between gap-3 text-sm">
                <span className="muted">Paid Amount</span>
                <strong>{currency(status === 'Paid' ? grandTotal : 0)}</strong>
              </div>
              <div className="flex justify-between gap-3 text-sm">
                <span className="muted">Balance</span>
                <strong>{currency(status === 'Paid' ? 0 : grandTotal)}</strong>
              </div>
            </div>
            <div className="rounded-xl bg-[#0C1C33] px-4 py-4 text-white">
              <span className="block text-xs text-white/80">Invoice Total</span>
              <strong className="mt-1 block text-2xl font-extrabold">{currency(grandTotal)}</strong>
            </div>
          </div>
        </aside>
        </div>
      </div>
      {actionBar}

      {addCustomerOpen && (
        <Modal title="Add New Customer" onClose={() => setAddCustomerOpen(false)}>
          <p className="mb-5 text-xs text-[#687c6e]">
            Save the customer here and they will be selected automatically for this invoice.
          </p>
          <form onSubmit={saveNewCustomer} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {[
              ['name', 'Customer Name *'],
              ['company', 'Company Name'],
              ['phone', 'Phone Number'],
              ['email', 'Email Address'],
              ['address', 'Address'],
              ['city', 'City'],
              ['state', 'State'],
              ['pin', 'PIN Code'],
            ].map(([key, title]) => (
              <div key={key} className={key === 'address' ? 'sm:col-span-2' : ''}>
                <Field title={title}>
                  <input
                    className="field"
                    required={key === 'name'}
                    autoFocus={key === 'name'}
                    type={key === 'email' ? 'email' : key === 'phone' ? 'tel' : 'text'}
                    inputMode={key === 'phone' || key === 'pin' ? 'numeric' : 'text'}
                    maxLength={key === 'pin' ? 6 : 160}
                    value={newCustomer[key] ?? ''}
                    onChange={(event) => {
                      setNewCustomer((previous) => ({ ...previous, [key]: event.target.value }));
                      if (newCustomerError) setNewCustomerError('');
                    }}
                    placeholder={title.replace(' *', '')}
                  />
                </Field>
              </div>
            ))}
            {newCustomerError && (
              <p role="alert" className="sm:col-span-2 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">
                {newCustomerError}
              </p>
            )}
            <div className="sm:col-span-2 flex flex-wrap justify-end gap-3 border-t pt-4">
              <button type="button" className="btn btn-outline" onClick={() => setAddCustomerOpen(false)}>
                Cancel
              </button>
              <Button type="submit">
                <Save size={16} /> Save &amp; Select Customer
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
    {printDocument}
    {discardDialog}
    </>
  );
}

export function Customers({ admin, initialSearch = "" }) {
  const { customers, update, refresh } = useStore();
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');
  async function persist(change) {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setProblem('');
    try {
      if (!await update('customers', change, { throwOnError: true })) throw new Error('Save unavailable. Try again.');
      setOpen(false);
    } catch (error) {
      setProblem(error.message);
      if ([404, 409].includes(error.status)) await refresh();
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  const isSuperAdmin = admin?.role === "superadmin";
  const canCreate = isSuperAdmin || admin?.permissions?.customers?.create === true;
  const canUpdate = isSuperAdmin || admin?.permissions?.customers?.update === true;
  const canDelete = isSuperAdmin || admin?.permissions?.customers?.delete === true;
  const [query, setQuery] = useState(initialSearch), [edit, setEdit] = useState(null), [form, setForm] = useState(blankCustomer), [open, setOpen] = useState(false);
  const filtered = customers.filter((customer) =>
    [customer.name, customer.company, customer.phone, customer.email, customer.address, customer.city, customer.state, customer.pin]
      .join(' ').toLowerCase().includes(query.toLowerCase())
  );
  function begin(c) {
    setProblem('');
    setEdit(c?.id || null);
    setForm(c ? { ...c } : blankCustomer);
    setOpen(true);
  }
  function save(e) {
    e.preventDefault();
    if (!form.name.trim()) return;
    const { gstin: _legacyGstin, ...customerFields } = form;
    const entry = { ...customerFields, id: edit || `C${Date.now()}` };
    persist(rows => {
      if (edit && !rows.some(row => row.id === edit)) throw new Error('Customer was deleted. Reopen the customer list.');
      return edit ? rows.map(x => x.id === edit ? entry : x) : [...rows, entry];
    });
  }
  function remove(id) {
    if (confirm('Delete this customer?')) persist(a => a.filter(x => x.id !== id));
  }
  return <><Top title="Customers" subtitle="Keep customer contact and address details organized." action={canCreate ? <Button onClick={() => begin()}><Plus size={17} />Add Customer</Button> : null} />
    {!open && problem && <p role="alert">{problem}</p>}
    <div className="panel p-4">
      <div className="relative mb-4 max-w-lg"><Search size={17} className="absolute top-3 left-3 muted" /><input value={query} onChange={e => setQuery(e.target.value)} className="field !pl-10" placeholder="Search customers by name or phone" />
      </div>
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>{['Customer', 'Phone', 'Address', 'PIN', 'Actions'].map(x => <th key={x}>{x}</th>)}
            </tr>
          </thead>
          <tbody>{filtered.map(c =>
            <tr key={c.id}>
              <td>
                <b>{c.name}</b>
                <div className="text-xs muted">{c.email}
                </div>
              </td>
              <td>{c.phone || '—'}</td>
              <td>{c.address || '—'}</td>
              <td>{c.pin || '—'}</td>
              <td>
                <div className="flex gap-2">
                  {canUpdate && <button className="btn btn-outline !p-2" onClick={() => begin(c)}><Edit2 size={15} /></button>}
                  {canDelete && <button className="btn btn-danger !p-2" onClick={() => remove(c.id)}><Trash2 size={15} /></button>}
                </div>
              </td>
            </tr>
          )}
          </tbody>
        </table>
      </div>
      {!filtered.length && <Empty text="No customers match your search." />}
    </div>
    {open && <Modal title={edit ? 'Edit Customer' : 'Add Customer'} onClose={() => !saving && setOpen(false)}>
      {problem && <p role="alert" className="text-red-700">{problem}</p>}
      <form onSubmit={save} className="grid sm:grid-cols-2 gap-4">{[['name', 'Customer Name *'], ['company', 'Company'], ['city', 'City'], ['state', 'State'], ['phone', 'Phone Number'], ['email', 'Email Address'], ['pin', 'PIN Code'], ['address', 'Address']].map(([k, label]) =>
        <div key={k} className={k === 'address' ? 'sm:col-span-2' : ''}>
          <Field title={label}><input required={k === 'name'} className="field" value={form[k] || ''} onChange={e => setForm(a => ({ ...a, [k]: e.target.value }))} /></Field>
        </div>
      )}
        <div className="sm:col-span-2 flex justify-end">
          <Button disabled={saving} submit={true} type="submit"><Save size={16} />{saving ? "Saving..." : "Save Customer"}</Button>
        </div>
      </form>
    </Modal>}</>;
}
export function Products({ admin, initialSearch = "", quickAdd }) {
  const { products, update, refresh } = useStore();
  const [categories, setCategories] = useState([]);
  const [stockFilter, setStockFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("product");

  const serviceTab = typeFilter === "service";
  const isSuperAdmin = admin?.role === "superadmin";
  const canCreate = isSuperAdmin || admin?.permissions?.products?.create === true;
  const canUpdate = isSuperAdmin || admin?.permissions?.products?.update === true;
  const canDelete = isSuperAdmin || admin?.permissions?.products?.delete === true;
  const [query, setQuery] = useState(initialSearch);
  const [edit, setEdit] = useState(null);
  const [form, setForm] = useState({ ...blankProduct, productType: "product" });
  const serviceForm = form.productType === "service";
  const [savingProduct, setSavingProduct] = useState(false);
  const productSavePending = useRef(false);
  const [stockAtOpen, setStockAtOpen] = useState(null);
  const [open, setOpen] = useState(Boolean(quickAdd) && canCreate);

const filtered = products.filter(product =>
  (isServiceProduct(product) ? "service" : "product") === typeFilter &&
  (serviceTab || !stockFilter || inventoryStatus(product) === stockFilter) &&
  [
    product.number,
    product.name,
    product.category,
    product.sku,
    product.barcode,
    product.brand,
    product.model,
  ]
    .join(" ")
    .toLowerCase()
    .includes(query.toLowerCase())
);

  function begin(product) {
  setEdit(product?.id || null);
  setStockAtOpen(product?.stock ?? null);

  setForm(
    product
      ? {
          ...blankProduct,
          ...product,
          productType: isServiceProduct(product)
            ? "service"
            : "product",
          salePrice: product.salePrice ?? "",
          ...(isServiceProduct(product) ? { price: productInvoiceRate(product) } : {}),
          stock: product.stock ?? "",
          hsnSac: storedHsn(product),
          ...unitSnapshot(product),
        }
      : {
          ...blankProduct,
          productType: typeFilter,
          category: serviceTab ? "Services" : "CCTV Cameras",
        }
  );

  setOpen(true);
}

  async function save(event) {
    event.preventDefault();
    if (edit && (products.find((product) => product.id === edit)?.stock ?? null) !== stockAtOpen) {
      return alert('Stock changed while this product was open. Reopen it before saving.');
    }

    const number = String(form.number ?? '').trim();
    const name = String(form.name ?? '').trim();
    if (!name || !number) {
      return alert('Product number and product name are required.');
    }

    if (productSavePending.current) return;
    const same = products.some(
      (product) =>
        String(product.number ?? '').trim().toLowerCase() === number.toLowerCase() &&
        product.id !== edit
    );
    if (same) return alert('A product with this number already exists.');

    const price = Number(form.price || 0);
    const purchasePrice = form.purchasePrice === '' || form.purchasePrice === null || form.purchasePrice === undefined
      ? null : Number(form.purchasePrice);
    if (purchasePrice !== null && (!Number.isFinite(purchasePrice) || purchasePrice < 0)) {
      return alert('Purchase Price must be a valid, non-negative amount.');
    }
    const hasSalePrice = !serviceForm && form.salePrice !== '' && form.salePrice !== null && form.salePrice !== undefined;
    const salePrice = hasSalePrice ? Number(form.salePrice) : null;
    const stock = form.stock === "" || form.stock == null ? null : Number(form.stock);
    if (serviceForm && (form.inventory || stock !== null)) {
      return alert("Review inventory and stock before converting this item to a service.");
    }
    try {
      validateHsn(form.hsnSac);
      validateUnit(form);
      paise(price);
      if (hasSalePrice) paise(salePrice);
      if (purchasePrice !== null) paise(purchasePrice);
      if (stock !== null) quantityMilli(stock, form.unit, true);
    } catch (error) { return alert(error.message); }

    if (!Number.isFinite(price) || price < 0) {
      return alert('Unit Rate must be a valid, non-negative amount.');
    }
    if (hasSalePrice && (!Number.isFinite(salePrice) || salePrice < 0)) {
      return alert('Sale Price must be a valid, non-negative amount.');
    }
    if (stock !== null && (!Number.isFinite(stock) || stock < 0)) {
      return alert('Stock must be a valid, non-negative number.');
    }

    const productFields = { ...form, hsnSac: validateHsn(form.hsnSac), ...validateUnit(form) };
    const entry = {
      ...productFields,
      id: edit || `P-${createTemporaryId()}`,
      number,
      name,
      price,
      categoryId: categories.find((category) => category.active && category.name === form.category)?.id || (edit && products.find(item => item.id === edit)?.category === form.category ? products.find(item => item.id === edit)?.categoryId : "") || "",
      purchasePrice, // Stored cost floor for discounts. Null means not configured.
      salePrice, // null means that a sale price has not been set.
      stock,
    };

    productSavePending.current = true;
    setSavingProduct(true);
    try {
      const saved = await update('products', (previous) =>
      edit
        ? previous.map((product) => product.id === edit ? entry : product)
        : [...previous, entry],
        { returnSaved: Boolean(quickAdd) }
      );
      if (saved && quickAdd) {
        await refresh();
        quickAdd.select(saved);
      } else if (saved) {
        setTypeFilter(form.productType);
        setStockFilter("");
        setOpen(false);
      }
    } finally {
      productSavePending.current = false;
      setSavingProduct(false);
    }
  }

  function remove(id) {
    if (confirm('Delete this product?')) {
      update('products', (previous) => previous.filter((product) => product.id !== id));
    }
  }

const fields = serviceForm
  ? [
      ["number", "Service Number *"],
      ["name", "Service Name *"],
      ["price", "Service Charge (₹)"],
    ]
  : [
      ["number", "Product Number *"],
      ["name", "Product Name *"],
      ["sku", "SKU"],
      ["barcode", "Barcode"],
      ["brand", "Brand"],
      ["model", "Model"],
      ["price", "Unit Rate (₹)"],
      ...(isSuperAdmin
        ? [["purchasePrice", "Purchase Price (₹)"]]
        : []),
      ["salePrice", "Sale Price (₹)"],
      ...(!form.inventory && !edit
        ? [["stock", "Available Stock"]]
        : []),
    ];
  return (
    <>
      <div className={quickAdd ? "hidden" : undefined}>
      <Top
        title="Products & Services"
        subtitle="Manage product numbers, unit rates, sale prices and stock."
        action={
  canCreate ? (
    <Button onClick={() => begin()}>
      <Plus size={17} />
      {serviceTab ? "Add Service" : "Add Product"}
    </Button>
  ) : null
}
      />

      <InventoryActions admin={admin} products={products} refresh={refresh} categories={categories} setCategories={setCategories} />
      <div className="mb-4 grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {["In stock", "Low stock", "Out of stock"].map(status => <div key={status} className="panel p-3"><p>{status}</p><strong>{products.filter(item => inventoryStatus(item) === status).length}</strong></div>)}
        <div className="panel p-3"><p>Products</p><strong>{products.filter(item => !isServiceProduct(item)).length}</strong></div>
        <div className="panel p-3"><p>Services</p><strong>{products.filter(isServiceProduct).length}</strong></div>
        {isSuperAdmin && <div className="panel p-3"><p>Inventory purchase value</p><strong>{currency(products.reduce((sum, item) => {
          const cost = productPurchasePrice(item);
          return sum + (!isServiceProduct(item) && item.stock != null && cost !== null ? Number(item.stock) * cost / (item.inventory?.purchase.factor || 1) : 0);
        }, 0))}</strong><p className="text-xs text-slate-500">Tracked stock with known cost</p></div>}
      </div>
      <div className="panel p-4">
        <div className="mb-4 flex gap-2 border-b border-slate-200">
  {["product", "service"].map(type => (
    <button
      key={type}
      type="button"
      onClick={() => {
        setTypeFilter(type);
        setStockFilter("");
        setQuery("");
      }}
      className={`px-6 py-3 text-sm font-semibold border-b-2 ${
        typeFilter === type
          ? "border-blue-700 text-blue-700"
          : "border-transparent text-slate-500 hover:text-blue-700"
      }`}
    >
      {type === "product" ? "Products" : "Services"}
    </button>
  ))}
</div>
        {!serviceTab && (
  <label className="mb-3 block max-w-xs">
    Stock Status
    <select
      className="field"
      value={stockFilter}
      onChange={event => setStockFilter(event.target.value)}
    >
      <option value="">All</option>
      {[
        "In stock",
        "Low stock",
        "Out of stock",
        "Not tracked",
      ].map(status => (
        <option key={status}>{status}</option>
      ))}
    </select>
  </label>
)}
        <div className="relative mb-4 max-w-lg">
          <Search size={17} className="absolute left-3 top-3 muted" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="field !pl-10"
            placeholder={serviceTab ? "Search service name, number or category" : "Search product name, number, category or unit"}
          />
        </div>

        <div className="table-wrap">
  <table className="data-table">
    <thead>
      <tr>
        {(serviceTab
          ? [
              "Service No.",
              "Service Name",
              "Category",
              "Service Charge",
              "Actions",
            ]
          : [
              "Product No.",
              "Product Name",
              "Category",
              "Base Unit",
              "Purchase Unit",
              "Selling Units",
              ...(isSuperAdmin ? ["Purchase Price"] : []),
              "Sale Price",
              "Stock",
              "Actions",
            ]
        ).map(heading => (
          <th key={heading}>{heading}</th>
        ))}
      </tr>
    </thead>

    <tbody>
      {filtered.map(product => (
        <tr key={product.id}>
          <td className="font-bold text-[#174c94]">
            {product.number}
          </td>

          <td className="font-semibold">
            {product.name}
          </td>

          <td>{product.category}</td>

          {!serviceTab && (
            <>
              <td>{unitLabel(product)}</td>

              <td>
                {unitLabel(product.inventory?.purchase || product)}
              </td>

              <td>
                {sellingOptions(product)
                  .map(option => unitLabel(option))
                  .join(", ") || unitLabel(product)}
              </td>

              {isSuperAdmin && (
                <td>
                  {productPurchasePrice(product) === null
                    ? "Not set"
                    : currency(productPurchasePrice(product))}
                </td>
              )}
            </>
          )}

          <td className="font-bold text-[#174c94]">
            {currency(productInvoiceRate(product))}
          </td>

          {!serviceTab && (
            <td>
              {product.stock ?? "—"}
              <span className="ml-2 text-[11px]">
                {inventoryStatus(product)}
              </span>
            </td>
          )}

          <td>
            <div className="flex gap-2">
              {canUpdate && (
                <button
                  type="button"
                  title="Edit"
                  className="btn btn-outline !p-2"
                  onClick={() => begin(product)}
                >
                  <Edit2 size={15} />
                </button>
              )}

              {canDelete && (
                <button
                  type="button"
                  title="Delete"
                  className="btn btn-danger !p-2"
                  onClick={() => remove(product.id)}
                >
                  <Trash2 size={15} />
                </button>
              )}
            </div>
          </td>
        </tr>
      ))}
    </tbody>
  </table>
</div>
        {!filtered.length && <Empty text={serviceTab ? "No services match your search." : "No products match your search."} />}
      </div>
      </div>

      {open && (
  <Modal
    title={`${edit ? "Edit" : "Add"} ${serviceForm ? "Service" : "Product"}`}
    onClose={quickAdd ? quickAdd.close : () => setOpen(false)}
  >
          <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
            <label className="text-sm">Category
              <input className="field" list="inventory-category-options" value={form.category} onChange={(event) => setForm(previous => ({ ...previous, category: event.target.value }))} />
              <datalist id="inventory-category-options">{categories.filter(category => category.active).map(category => <option key={category.id} value={category.name} />)}</datalist>
            </label>
            <label className="text-sm">Product type<select className="field" value={form.productType || ""} onChange={(event) => setForm(previous => ({ ...previous, productType: event.target.value }))}>
              <option value="product">Product</option><option value="service">Service</option>
            </select></label>
            {!serviceForm && (
  <>
    <InventoryControls
      form={form}
      setForm={setForm}
      editing={Boolean(edit)}
      canViewCost={isSuperAdmin}
    />

    <Field title={form.inventory ? "Base Inventory Unit" : "Unit"}>
      <BillingUnitFields
        value={form}
        onChange={fields =>
          setForm(previous => ({
            ...previous,
            ...fields,
          }))
        }
      />
    </Field>
  </>
)}
            {fields.map(([key, label]) => {
              const numeric = ['price', 'purchasePrice', 'salePrice', 'stock'].includes(key);
              return (
                <div key={key}>
                  <Field title={label}>
                    <input
                      required={['number', 'name', 'price'].includes(key)}
                      className="field"
                      type={numeric ? 'number' : 'text'}
                      min={numeric ? 0 : undefined}
                      step={key === 'stock' ? quantityAttributes(form.unit).step : numeric ? '0.01' : undefined}
                      placeholder={key === 'hsnSac' ? 'Enter HSN/SAC code' : undefined}
                      aria-label={label}
                      maxLength={key === 'hsnSac' ? 8 : undefined}
                      inputMode={key === 'hsnSac' ? 'numeric' : undefined}
                      value={form[key] ?? ''}
                      onChange={(event) =>
                        setForm((previous) => ({ ...previous, [key]: event.target.value }))
                      }
                    />
                  </Field>
                </div>
              );
            })}
            <div className="flex justify-end sm:col-span-2">
  <button
    type="submit"
    className="btn btn-primary"
    disabled={savingProduct}
  >
    <Save size={16} />

    {savingProduct
      ? "Saving..."
      : edit
        ? "Save Changes"
        : serviceForm
          ? "Save Service"
          : "Save Product"}
  </button>
</div>
          </form>
        </Modal>
      )}
    </>
  );
}

export function Payments({ view, admin }) {
  const { invoices, update } = useStore();
  const isSuperAdmin = admin?.role === "superadmin";
  const canUpdate = isSuperAdmin || admin?.permissions?.payments?.update === true;
  const [method, setMethod] = useState('UPI');
  const { pending, paid, collected, outstanding } = financialSummary(invoices);
  function mark(id) {
    if (!BILLING_PAYMENT_METHODS.includes(method)) return;
    update('invoices', a => a.map(x => x.id === id ? { ...x, status: 'Paid', method } : x));
  }
  return <><Top title="Payments" subtitle="Track paid and outstanding customer invoices." />
    <div className="grid sm:grid-cols-3 gap-4 mb-5"><Metric label="Collected" value={currency(collected)} Icon={Wallet} /><Metric label="Outstanding" value={currency(outstanding)} Icon={Receipt} /><Metric label="Paid Invoices" value={paid.length} Icon={FileText} />
    </div>
    <div className="panel p-5">
      <div className="flex flex-wrap gap-3 justify-between items-center mb-4">
        <h2 className="card-heading">Outstanding Payments</h2>
        <div className="flex gap-2 items-center text-xs">
          {canUpdate && <><span className="muted">Payment method:</span>
          <select className="field !w-auto" value={method} onChange={e => setMethod(e.target.value)}>{BILLING_PAYMENT_METHODS.map(x => <option key={x}>{x}</option>)}</select></>}
        </div>
      </div>
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Invoice</th>
              <th>Customer</th>
              <th>Amount</th>
              <th>Issue Date</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>{pending.map(x =>
            <tr key={x.id}>
              <td className="font-bold text-[#067548]">{x.id}</td>
              <td>{x.customerName}</td>
              <td>{currency(x.total)}</td>
              <td>{niceDate(x.date)}</td>
              <td>
                <div className="flex gap-2">
                  {canUpdate && <Button kind="light" onClick={() => mark(x.id)}><Check size={14} />Mark Paid</Button>}
                  {(admin?.role === "superadmin" || admin?.permissions?.invoices?.view === true) && <button className="btn btn-outline !p-2" onClick={() => view(x.id)}><Eye size={16} /></button>}
                </div>
              </td>
            </tr>
          )}
          </tbody>
        </table>
      </div>
      {!pending.length && <Empty text="All invoices have been paid." />}
    </div>
  </>;
}
function Metric({ label, value, Icon }) {
  return (
  <div className="panel p-5 flex items-center gap-4">
    <div className="icon-box"><Icon />
    </div>
    <div>
      <div className="text-xs muted">{label}
      </div>
      <div className="text-xl font-extrabold mt-1">{value}
      </div>
    </div>
  </div>
  );
}
export function Reports({ admin }) {
  const { invoices, products, customers, customerCount, productCount } = useStore();
  const { paid, pending, collected, outstanding, billed, methods, review } = financialSummary(invoices);
  function exportCSV() {
    const rows = [['Invoice Number', 'Customer', 'Date', 'Total', 'Status', 'Payment Method'], ...invoices.map(x => [x.id, x.customerName, x.date, x.total, x.status, x.method])];
    const csv = rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' }), url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'cam-crew-invoices.csv';
    a.click();
    URL.revokeObjectURL(url);
  }
  const canExport = admin?.role === "superadmin" || admin?.permissions?.reports?.export === true;
  return <><Top title="Reports & Analytics" subtitle="Review revenue, outstanding amounts and invoice activity." action={canExport && <Button onClick={exportCSV}><Download size={16} />Export CSV</Button>} />
    <div className="grid sm:grid-cols-3 gap-4 mb-5"><Metric label="Total Invoiced" value={currency(billed)} Icon={Receipt} /><Metric label="Paid Revenue" value={currency(collected)} Icon={Wallet} /><Metric label="Outstanding" value={currency(outstanding)} Icon={ChartNoAxesCombined} />
    </div>
    <div className="grid lg:grid-cols-2 gap-5"><SalesGraph />
      <div className="panel p-6">
        <h2 className="card-heading mb-5">Business Summary</h2>
        {!!review.length && <details><summary>Reconcile historical records ({review.length})</summary>
          <p>Check cancellations and unclear amounts or methods. Refunds are not inferred.</p>{review.join(', ')}
        </details>}
        <div className="space-y-5 text-sm">{[['Total Customers', customerCount ?? customers.length], ['Product Catalog', productCount ?? products.length], ['Total Invoices', invoices.length], ['Paid Invoices', paid.length], ['Pending Invoices', pending.length], ...methods.map(m => [m.name + " payments", m.count + " / " + currency(m.value)])].map(([label, v]) =>
          <div key={label} className="flex justify-between border-b pb-3">
            <span className="muted">{label}</span>
            <strong>{v}</strong>
          </div>
        )}
        </div>
      </div>
    </div>
  </>;
}
export function Settings({ admin }) {
  const { settings, update } = useStore();
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const dirty = useRef(false);
  const isSuperAdmin = admin?.role === "superadmin";
  const canUpdate = isSuperAdmin || admin?.permissions?.settings?.update === true;
  const [form, setForm] = useState(() => {
    const { gstin: _legacyGstin, ...cleanSettings } = settings || {};
    return cleanSettings;
  });
  const [message, setMessage] = useState('');

  useEffect(() => {
    const { gstin: _legacyGstin, ...cleanSettings } = settings || {};
    if (!dirty.current) setForm(cleanSettings);
  }, [settings]);

  const setField = (key, value) => {
    dirty.current = true;
    setMessage('');
    setForm((previous) => ({ ...previous, [key]: value }));
  };

  const bankFields = [
    ['bankAccountName', 'Account Holder Name', 'Name as registered with the bank'],
    ['bankName', 'Bank Name', 'e.g. State Bank of India'],
    ['bankAccountNumber', 'Account Number', 'Enter the bank account number'],
    ['bankIfsc', 'IFSC Code', 'e.g. SBIN0001234'],
    ['bankBranch', 'Branch', 'Branch name'],
    ['bankUpiId', 'UPI ID (optional)', 'e.g. business@upi'],
  ];

  async function save(event) {
    event.preventDefault();
    if (busy.current || !canUpdate) return;

    const bankAccountNumber = String(form.bankAccountNumber || '').trim();
    const bankIfsc = String(form.bankIfsc || '').replace(/\s+/g, '').toUpperCase();

    // Account numbers are stored as strings so leading zeroes are preserved.
    if (bankAccountNumber && !/^\d{6,25}$/.test(bankAccountNumber)) {
      setMessage('Please enter a valid bank account number (6–25 digits).');
      return;
    }
    if (bankIfsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(bankIfsc)) {
      setMessage('Please enter a valid 11-character Indian IFSC code.');
      return;
    }

    const { gstin: _legacyGstin, ...cleanForm } = form;
    const { gstin: _savedLegacyGstin, ...cleanSettings } = settings || {};
    const nextSettings = {
      ...cleanSettings,
      ...cleanForm,
      bankAccountName: String(form.bankAccountName || '').trim(),
      bankName: String(form.bankName || '').trim(),
      bankAccountNumber,
      bankIfsc,
      bankBranch: String(form.bankBranch || '').trim(),
      bankUpiId: String(form.bankUpiId || '').trim(),
    };

    try {
      busy.current = true;
      setSaving(true);
      setMessage('');
      if (!await update('settings', nextSettings, { throwOnError: true })) throw new Error('Save unavailable. Try again.');
      dirty.current = false;
      setForm(nextSettings);
      setMessage('Business settings and default bank details saved successfully.');
    } catch (error) {
      console.error('Unable to save business settings:', error);
      setMessage('Unable to save settings. ' + error.message + ' Please retry.');
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return (
    <>
      <Top
        title="Settings"
        subtitle="Save business and default bank details for future invoices."
      />

      <form onSubmit={save} className="max-w-4xl space-y-5">
        <fieldset disabled={!canUpdate || saving} className="contents">
        <section className="panel p-5 sm:p-6">
          <h2 className="card-heading mb-1">Business Information</h2>
          <p className="muted mb-5 text-xs">Used on your invoice header and seller details.</p>

          <div className="grid gap-5 sm:grid-cols-2">
            {[
              ['company', 'Company Name'],
              ['subtitle', 'Business Subtitle'],
              ['phone', 'Contact Number'],
              ['email', 'Business Email'],
                            ['invoicePrefix', 'Invoice Prefix'],
            ].map(([key, title]) => (
              <Field key={key} title={title}>
                <input
                  className="field"
                  value={form[key] || ''}
                  onChange={(event) => setField(key, event.target.value)}
                />
              </Field>
            ))}

            <div className="sm:col-span-2">
              <Field title="Business Address">
                <textarea
                  className="field"
                  rows={3}
                  value={form.address || ''}
                  onChange={(event) => setField('address', event.target.value)}
                />
              </Field>
            </div>
            <div className="sm:col-span-2">
              <Field title="Default Invoice Footer Notes">
                <textarea
                  className="field"
                  rows={3}
                  value={form.notes || ''}
                  onChange={(event) => setField('notes', event.target.value)}
                />
              </Field>
            </div>
          </div>
        </section>

        <section className="panel p-5 sm:p-6">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="card-heading">Permanent Bank Details</h2>
              <p className="muted mt-1 text-xs">
                Save once; these details will automatically fill new invoices.
              </p>
            </div>
            <span className="rounded-full bg-[#e8f5ec] px-3 py-1 text-[11px] font-bold text-[#087747]">
              Default for invoices
            </span>
          </div>

          <div className="grid gap-5 sm:grid-cols-2">
            {bankFields.map(([key, title, placeholder]) => (
              <Field key={key} title={title}>
                <input
                  className="field"
                  type="text"
                  inputMode={key === 'bankAccountNumber' ? 'numeric' : 'text'}
                  autoComplete="off"
                  value={form[key] || ''}
                  onChange={(event) =>
                    setField(
                      key,
                      key === 'bankIfsc'
                        ? event.target.value.toUpperCase()
                        : event.target.value
                    )
                  }
                  placeholder={placeholder}
                  maxLength={key === 'bankAccountNumber' ? 25 : key === 'bankIfsc' ? 11 : 120}
                />
              </Field>
            ))}
          </div>
          <p className="muted mt-4 text-xs leading-5">
            Bank details are saved with each newly created invoice so already-issued
            invoices retain their original bank information when defaults change.
          </p>
        </section>

        {message && (
          <p
            role="status"
            className={`rounded-lg px-4 py-3 text-sm ${
              message.startsWith('Business settings')
                ? 'bg-[#eaf7ed] text-[#087747]'
                : 'bg-red-50 text-red-700'
            }`}
          >
            {message}
          </p>
        )}

        {canUpdate && <div className="flex flex-wrap gap-3">
          <button type="submit" className="btn btn-primary">
            <Save size={16} /> {saving ? "Saving..." : "Save Business & Bank Details"}
          </button>
        </div>}
        </fieldset>
      </form>

      <p className="muted mt-5 max-w-3xl text-xs leading-6">
        Confirmed business and bank settings are shared through the billing database.
      </p>
    </>
  );
}

function Modal({ title, onClose, children }) {
  
  return (
    <div
      className="fixed inset-0 bg-[#10261c]/55 z-50 flex items-center justify-center p-4"
      onMouseDown={onClose}
    >
      <div
        className="bg-white shadow-2xl rounded-2xl p-6 w-full max-w-2xl max-h-[90vh] overflow-y-auto"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-6">
          <h2 className="card-heading">{title}</h2>

          <button
            type="button"
            className="btn btn-outline !p-2"
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        {children}
      </div>
    </div>
  );
}