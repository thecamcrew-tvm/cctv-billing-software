"use client";
import { useEffect, useRef, useState } from "react";
import { hasAdminPermission } from "@/lib/adminPermissions";
import { adjustmentTypes } from "@/lib/inventoryUnits";
import { historyCsv } from "@/lib/inventoryFilters";
import StockCategoryFilter from "./StockCategoryFilter";
import { unitLabel } from "@/lib/billingItems";

const movementDate = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });

const movementLabel = item => adjustmentTypes[item.type] || String(item.type || "Movement").replaceAll("_", " ");
const timestamp = item => item.createdAt ? movementDate.format(new Date(item.createdAt)) + " IST" : "";
const entered = item => item.enteredQuantity == null ? "" : [
  item.enteredQuantity, item.selectedUnit ? unitLabel(item.selectedUnit) : item.enteredUnit,
  "x", item.conversionFactor || 1, item.baseQuantity != null ? "= " + item.baseQuantity + " " + unitLabel(item) : "",
].join(" ");

function downloadHistory(items) {
  const csv = historyCsv([
    ["Time", "Product number", "Product", "Category", "Movement", "Before", "Change", "After", "Unit",
      "Entered", "Reason", "Remarks", "Admin", "Reference", "Movement ID"],
    ...items.map(item => [timestamp(item), item.number, item.name, item.category, movementLabel(item),
      item.before, item.change, item.after, unitLabel(item), entered(item), item.reason, item.remarks,
      item.actorName || item.actorId, item.reference || item.id, item.id]),
  ]);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
  link.download = "stock-history.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

export default function InventoryActions({ admin, products, onBulk, categories, setCategories }) {
  const [mode, setMode] = useState("");
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [category, setCategory] = useState({ name: "", active: true });
  const [history, setHistory] = useState({ movements: [], nextCursor: null });
  const [filters, setFilters] = useState({ category: "", search: "", product: "", type: "", from: "", to: "" });
  function changeFilter(key, value) {
    setFilters(previous => ({ ...previous, [key]: value }));
    setHistory({ movements: [], nextCursor: null });
  }
  async function request(path, options) {
    const response = await fetch("/api/billing/inventory" + path, options);
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "Inventory operation failed.");
    return result;
  }
  useEffect(() => {
    const controller = new AbortController();
    request("", { signal: controller.signal }).then((result) => {
      if (!Array.isArray(result.categories)) throw new Error("Unable to load product categories.");
      setCategories(result.categories);
    })
      .catch((cause) => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [setCategories]);
  async function loadHistory(cursor, exporting = false) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const params = new URLSearchParams({ view: "history" });
      for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
      if (exporting) {
        params.set("export", "1");
        const rows = [];
        let next;
        do {
          next = await request("?" + params);
          if (!Array.isArray(next.movements)) throw new Error("Unable to export stock history.");
          rows.push(...next.movements);
          if (next.nextCursor) params.set("cursor", next.nextCursor);
        } while (next.nextCursor);
        downloadHistory(rows);
        return;
      }
      if (cursor) params.set("cursor", cursor);
      const next = await request("?" + params);
      if (!Array.isArray(next.movements)) throw new Error("Unable to load stock history.");
      setHistory((old) => cursor ? { ...old, ...next, movements: [...old.movements, ...next.movements] } : next);
    } catch (cause) { setError(cause.message); }
    finally { pending.current = false; setBusy(false); }
  }
  async function save(event) {
    event.preventDefault();
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await request("", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "category", ...category }) });
      const result = await request("");
      if (!Array.isArray(result.categories)) throw new Error("Category saved. Reload to refresh categories.");
      setCategories(result.categories);
      setCategory({ name: "", active: true });
      setFeedback("Category saved.");
    } catch (cause) { setError(cause.message); }
    finally { pending.current = false; setBusy(false); }
  }
  return <section className="panel mb-4 space-y-3 p-4" aria-label="Inventory operations">
    <div className="flex flex-wrap gap-2">
      {hasAdminPermission(admin, "inventory", "categories") && <button className="btn btn-outline" type="button" onClick={() => setMode("category")}>Add Category</button>}
      {onBulk && <button className="btn btn-primary" type="button" onClick={onBulk}>Bulk Stock Update</button>}
      {hasAdminPermission(admin, "inventory", "view") && <button className="btn btn-outline" type="button" onClick={() => { setMode("history"); loadHistory(); }}>Stock History</button>}
    </div>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {feedback && <p role="status" className="text-sm text-green-800">{feedback}</p>}
    {mode === "category" && <form className="grid gap-3 sm:grid-cols-2" onSubmit={save}>
      <label className="text-sm">Existing category<select className="field" value={category.id || ""} onChange={(event) => setCategory(categories.find((row) => row.id === event.target.value) || { name: "", active: true })}>
        <option value="">New category</option>{categories.map(row => <option key={row.id} value={row.id}>{row.name}{row.active ? "" : " (inactive)"}</option>)}</select></label>
      <label className="text-sm">Category name<input className="field" required maxLength={100} value={category.name} onChange={(event) => setCategory({ ...category, name: event.target.value })} /></label>
      <label><input type="checkbox" checked={category.active} onChange={(event) => setCategory({ ...category, active: event.target.checked })} /> Active</label>
      <button type="submit" className="btn btn-primary" disabled={busy}>Save Category</button>
    </form>}
    {mode === "history" && <section className="space-y-2">
      <label>Search history<input className="field" type="search" placeholder="Product, reason, remarks, admin or reference"
        value={filters.search} disabled={busy} onChange={event => changeFilter("search", event.target.value)} /></label>
      <div className="grid gap-2 sm:grid-cols-2">
      <StockCategoryFilter categories={categories} products={products} history={history.movements}
        value={filters.category} onChange={value => changeFilter("category", value)} disabled={busy} />
      <label>Filter by product<select className="field" value={filters.product} disabled={busy} onChange={(event) => changeFilter("product", event.target.value)}>
        <option value="">All products</option>{products.map(item => <option key={item.id} value={item.id}>{item.number} · {item.name}</option>)}</select></label>
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <label>Movement type<select className="field" value={filters.type} disabled={busy} onChange={event => changeFilter("type", event.target.value)}>
          <option value="">All movement types</option><option value="opening">Opening stock</option><option value="stock_in">Stock in</option>
          <option value="stock_out">Stock out</option><option value="correction">Correction</option><option value="invoice_sale">Invoice sale</option><option value="invoice_edit">Invoice edit</option>
          <option value="invoice_restore">Invoice restoration</option></select></label>
        <label>From<input className="field" type="date" value={filters.from} disabled={busy} onChange={event => changeFilter("from", event.target.value)} /></label>
        <label>Through<input className="field" type="date" value={filters.to} disabled={busy} onChange={event => changeFilter("to", event.target.value)} /></label>
      </div>
      <button type="button" className="btn btn-outline" onClick={() => loadHistory()} disabled={busy}>Apply Filter</button>
      {hasAdminPermission(admin, "reports", "export") && <button type="button" className="btn btn-outline ml-2"
        onClick={() => loadHistory(null, true)} disabled={busy || !history.total}>Export CSV</button>}
      <p role="status" className="text-sm text-slate-600">{busy ? "Loading stock history..." :
        history.total == null ? "Apply filters to see matching movements." :
        history.movements.length + " of " + history.total + " matching movements"}</p>
      {!!history.movements.length && <div className="table-wrap">
        <table className="data-table">
          <thead><tr>{["Date / Admin", "Product", "Category", "Movement", "Stock", "Reason / Reference"].map(label =>
            <th key={label}>{label}</th>)}</tr></thead>
          <tbody>{history.movements.map(item => <tr key={item.id}>
            <td>{timestamp(item)}<div>{item.actorName || item.actorId}</div></td>
            <td><strong>{item.number}</strong><div>{item.name || item.productId}</div></td>
            <td>{item.category}</td>
            <td>{movementLabel(item)}<div className="text-xs">{entered(item)}</div></td>
            <td>{item.before} → {item.after} {unitLabel(item)} ({item.change > 0 ? "+" : ""}{item.change})</td>
            <td className="max-w-xs break-words">{[item.reason, item.remarks].filter(Boolean).join(" / ")}
              <div className="text-xs">Ref {item.reference || item.id}</div></td>
          </tr>)}</tbody>
        </table>
      </div>}
      {history.nextCursor && <button className="btn btn-outline" type="button" onClick={() => loadHistory(history.nextCursor)} disabled={busy}>Load More</button>}
    </section>}
    {mode && <button className="btn btn-outline" type="button" disabled={busy} onClick={() => setMode("")}>Close Inventory Tools</button>}
  </section>;
}
