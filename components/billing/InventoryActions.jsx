"use client";
import { useEffect, useRef, useState } from "react";
import { hasAdminPermission } from "@/lib/adminPermissions";
import { baseQuantityMilli } from "@/lib/inventoryUnits";
import { createBrowserMutationId } from "@/lib/browserIds";
import { unitSnapshot } from "@/lib/billingItems";

const movementDate = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });

export default function InventoryActions({ admin, products, refresh, categories, setCategories }) {
  const [mode, setMode] = useState("");
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const adjustment = useRef(null);
  const [category, setCategory] = useState({ name: "", active: true });
  const [entry, setEntry] = useState({ productId: "", type: "stock_in", unit: "base", quantity: "", reason: "", reference: "" });
  const [history, setHistory] = useState({ movements: [], nextCursor: null });
  const [filters, setFilters] = useState({ product: "", type: "", from: "", to: "" });
  function changeFilter(key, value) {
    setFilters(previous => ({ ...previous, [key]: value }));
    setHistory({ movements: [], nextCursor: null });
  }
  const product = products.find((row) => row.id === entry.productId);
  let delta = null;
  if (product && entry.quantity !== "") {
    try {
      const base = unitSnapshot(product);
      delta = baseQuantityMilli(entry.quantity, entry.unit === "purchase" ? product.inventory?.purchase || base : base, base.unit) / 1000;
      if (entry.type === "stock_out") delta *= -1;
    } catch {}
  }
  async function request(path, options) {
    const response = await fetch("/api/billing/inventory" + path, options);
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "Inventory operation failed.");
    return result;
  }
  useEffect(() => {
    const controller = new AbortController();
    request("", { signal: controller.signal }).then((result) => setCategories(result.categories))
      .catch((cause) => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [setCategories]);
  async function loadHistory(cursor) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const params = new URLSearchParams({ view: "history" });
      for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
      if (cursor) params.set("cursor", cursor);
      const next = await request("?" + params);
      setHistory((old) => cursor ? { ...next, movements: [...old.movements, ...next.movements] } : next);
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
      let body = { action: "category", ...category };
      if (mode === "adjust") {
        const key = JSON.stringify(entry);
        if (adjustment.current?.key !== key) adjustment.current = { key, token: createBrowserMutationId() };
        body = { action: "adjust", ...entry, token: adjustment.current.token };
      }
      await request("", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (mode === "category") {
        setCategories((await request("")).categories);
        setCategory({ name: "", active: true });
      } else {
        adjustment.current = null;
        setEntry({ ...entry, quantity: "", reason: "", reference: "" });
        await refresh();
      }
      setFeedback(mode === "category" ? "Category saved." : "Stock adjustment saved.");
    } catch (cause) { setError(cause.message); }
    finally { pending.current = false; setBusy(false); }
  }
  const field = (key, label, type = "text") => <label className="text-sm">{label}<input className="field" type={type} required={key !== "reference"}
    {...(type === "number" ? { min: "0.001", step: "0.001" } : {})} value={entry[key]} onChange={(event) => setEntry({ ...entry, [key]: event.target.value })} /></label>;
  return <section className="panel mb-4 space-y-3 p-4" aria-label="Inventory operations">
    <div className="flex flex-wrap gap-2">
      {hasAdminPermission(admin, "inventory", "categories") && <button className="btn btn-outline" type="button" onClick={() => setMode("category")}>Add Category</button>}
      {hasAdminPermission(admin, "inventory", "adjust") && <button className="btn btn-outline" type="button" onClick={() => setMode("adjust")}>Stock Adjustment</button>}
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
    {mode === "adjust" && <form className="grid gap-3 sm:grid-cols-2" onSubmit={save}>
      <label className="text-sm">Stock product<select className="field" required value={entry.productId} onChange={(event) => setEntry({ ...entry, productId: event.target.value })}>
        <option value="">Select a product</option>{products.filter(row => row.stock != null && row.stock !== "").map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
      <label className="text-sm">Direction<select className="field" value={entry.type} onChange={(event) => setEntry({ ...entry, type: event.target.value })}>
        <option value="stock_in">Stock In</option><option value="stock_out">Stock Out</option></select></label>
      {field("quantity", "Quantity", "number")}
      <label className="text-sm">Stock unit<select className="field" value={entry.unit} onChange={(event) => setEntry({ ...entry, unit: event.target.value })}>
        <option value="base">Base unit</option><option value="purchase">Purchase unit</option></select></label>
      {field("reason", "Reason")}{field("reference", "Reference (optional)")}
      {product && delta !== null && <p>Current stock: {product.stock} · Change: {delta} · Result: {Math.round((Number(product.stock) + delta) * 1000) / 1000} {product.unit}</p>}
      <button type="submit" className="btn btn-primary" disabled={busy || delta === null}>Confirm Adjustment</button>
    </form>}
    {mode === "history" && <section className="space-y-2">
      <label>Filter by product<select className="field" value={filters.product} disabled={busy} onChange={(event) => changeFilter("product", event.target.value)}>
        <option value="">All products</option>{products.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <div className="grid gap-2 sm:grid-cols-3">
        <label>Movement type<select className="field" value={filters.type} disabled={busy} onChange={event => changeFilter("type", event.target.value)}>
          <option value="">All movement types</option><option value="opening">Opening stock</option><option value="stock_in">Stock in</option>
          <option value="stock_out">Stock out</option><option value="invoice_sale">Invoice sale</option><option value="invoice_edit">Invoice edit</option>
          <option value="invoice_restore">Invoice restoration</option></select></label>
        <label>From<input className="field" type="date" value={filters.from} disabled={busy} onChange={event => changeFilter("from", event.target.value)} /></label>
        <label>Through<input className="field" type="date" value={filters.to} disabled={busy} onChange={event => changeFilter("to", event.target.value)} /></label>
      </div>
      <button type="button" className="btn btn-outline" onClick={() => loadHistory()} disabled={busy}>Apply Filter</button>
      <ul>{history.movements.map(item => <li key={item.id} className="border-b py-2 text-sm">{item.name} · {item.type} · {item.before} → {item.after} {item.unit} · {item.createdAt ? movementDate.format(new Date(item.createdAt)) : ""}{item.reason ? " · " + item.reason : ""}</li>)}</ul>
      {history.nextCursor && <button className="btn btn-outline" type="button" onClick={() => loadHistory(history.nextCursor)} disabled={busy}>Load More</button>}
    </section>}
    {mode && <button className="btn btn-outline" type="button" disabled={busy} onClick={() => setMode("")}>Close Inventory Tools</button>}
  </section>;
}
