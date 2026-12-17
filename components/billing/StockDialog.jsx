"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, PackagePlus } from "lucide-react";
import { stockCandidates, visibleSelection } from "@/lib/inventoryFilters";
import StockCategoryFilter from "./StockCategoryFilter";
import { createBrowserMutationId } from "@/lib/browserIds";
import { unitLabel } from "@/lib/billingItems";
import { adjustmentTypes, adjustmentUnits, stockAdjustment, stockReasons } from "@/lib/inventoryUnits";

function newRow(product) {
  return { product, type: "stock_in", quantity: "", unit: "base", reason: "", remarks: "", expectedStock: product.stock };
}

function preview({ product, ...entry }) {
  try {
    const change = stockAdjustment(product, entry);
    return { change, payload: { ...entry, productId: product.id, factor: change.conversionFactor,
      baseUnit: change.unit, baseCustomUnit: change.customUnit,
      selectedUnit: change.selectedUnit.unit, selectedCustomUnit: change.selectedUnit.customUnit } };
  } catch (error) { return { error: error.message }; }
}

export default function StockDialog({ products, categories = [], archived = false, initial, close, saved }) {
  const dialog = useRef(null);
  const pending = useRef(false);
  const attempt = useRef(null);
  const [rows, setRows] = useState(() => initial ? [newRow(initial)] : []);
  const [category, setCategory] = useState("");
  const [query, setQuery] = useState("");
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  }, []);
  const matches = initial || review ? [] : stockCandidates(products, categories, category, query, archived);
  const selected = new Set(rows.map(row => row.product.id));
  const visible = new Set(matches.map(item => item.id));
  const unselected = matches.filter(item => !selected.has(item.id));
  const tooMany = rows.length + unselected.length > 100;
  const previews = rows.map(preview);
  const valid = rows.length > 0 && rows.every((row, i) => row.reason && previews[i].change);
  function edit(next) {
    setRows(next);
    setError("");
    setConflict(false);
  }
  async function submit(event) {
    event.preventDefault();
    if (pending.current || !valid) return;
    if (!review) return setReview(true);
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const entries = previews.map(result => result.payload);
      const key = JSON.stringify(entries);
      if (attempt.current?.key !== key) attempt.current = { key, token: createBrowserMutationId() };
      const response = await fetch("/api/billing/inventory", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "adjust", entries, token: attempt.current.token }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        setConflict(response.status === 409);
        throw new Error(result.error || "Could not confirm the stock update.");
      }
      saved(rows.length);
    } catch (cause) {
      setError(cause.message || "Unable to confirm. Retry the same request.");
      pending.current = false;
      setBusy(false);
    }
  }

  return <dialog ref={dialog} aria-labelledby="stock-title" onCancel={event => {
    event.preventDefault();
    if (!pending.current) close(conflict);
  }} className="m-auto max-h-[92dvh] w-[94vw] max-w-2xl rounded-2xl bg-white text-slate-900 shadow-xl backdrop:bg-slate-950/50">
    <form onSubmit={submit} className="flex max-h-[92dvh] flex-col">
      <header className="border-b p-5">
        <h2 id="stock-title" className="card-heading flex items-center gap-2"><PackagePlus size={20} />
          {review ? "Confirm stock changes" : initial ? "Update Stock" : "Bulk Stock Update"}</h2>
        <p className="mt-1 text-xs text-slate-600">{review ? rows.length + " selected. Review every change before saving together." :
          initial ? "Check the unit and resulting balance before saving." : rows.length + " of 100 products selected"}</p>
      </header>
      <div className="min-h-0 space-y-4 overflow-y-auto p-4 sm:p-5" key={String(review)}>
        {!initial && !review && <section>
          {archived && <p className="mb-2 text-sm font-semibold">Archived products only</p>}
          <div className="grid items-end gap-2 sm:grid-cols-2">
            <StockCategoryFilter categories={categories} products={products} value={category} onChange={setCategory} />
          <input className="field" type="search" aria-label="Find stock products" placeholder="Search name, product number or barcode"
            value={query} onChange={event => setQuery(event.target.value)} />
          </div>
          <div className="mt-3 flex items-center justify-between gap-2 text-sm">
            <span>{matches.length} visible, {matches.length - unselected.length} selected here</span>
            <button type="button" className="btn btn-outline" disabled={!matches.length || tooMany}
              onClick={() => edit(unselected.length ? visibleSelection(rows, matches, newRow)
                : rows.filter(row => !visible.has(row.product.id)))}>
              {matches.length && !unselected.length ? "Clear visible" : "Select all visible"}
            </button>
          </div>
          {tooMany && <p className="text-sm text-amber-800">Maximum 100 products per update. Narrow the filter or select individually.</p>}
          <div className="mt-2 max-h-40 overflow-y-auto rounded-xl border">
            {matches.map(product => {
              const checked = selected.has(product.id);
              return <label key={product.id} className="flex cursor-pointer items-center gap-3 border-b p-3 text-sm last:border-0 hover:bg-blue-50">
                <input type="checkbox" checked={checked} disabled={!checked && rows.length >= 100}
                  onChange={() => edit(checked ? rows.filter(row => row.product.id !== product.id) : [...rows, newRow(product)])} />
                <span className="min-w-0 flex-1 break-words">{product.number} · {product.name}
                  <small className="block text-slate-600">{adjustmentUnits(product).map(unit =>
                    (unit.key === "base" ? "Base" : unit.key === "purchase" ? "Purchase" : "Selling") +
                    " " + unitLabel(unit) + " x " + unit.factor).join(" / ")}</small>
                </span>
                <strong>{product.stock} {unitLabel(product)}</strong>
              </label>;
            })}
            {!matches.length && <p className="p-3 text-sm">{archived ? "No matching archived stock." : "No matching active stock. Archived products are separate."}</p>}
          </div>
        </section>}
        {rows.map((row, index) => {
          const { product } = row;
          if (!initial && !review && !visible.has(product.id)) return null;
          const { change, error: invalid } = previews[index];
          const field = key => ({ value: row[key], onChange: event => edit(rows.map(item =>
            item === row ? { ...item, [key]: event.target.value } : item)) });
          return <section key={product.id} className="space-y-3 rounded-xl border border-slate-200 p-4 text-sm">
            <h3 className="break-words font-bold text-[#174c94]">{product.number} · {product.name}</h3>
            {product.isActive === false && <p className="font-semibold">Archived product</p>}
            <p>Current stock <strong>{product.stock} {unitLabel(product)}</strong></p>
            {review ? <p className="break-words">{adjustmentTypes[row.type]} · {row.quantity} {unitLabel(change.selectedUnit)} · {row.reason} {row.remarks}</p> :
              <div className="grid gap-3 sm:grid-cols-2">
                <label>Stock action<select className="field" {...field("type")}>{Object.entries(adjustmentTypes).map(([id, label]) =>
                  <option key={id} value={id}>{label}</option>)}</select></label>
                <label>Reason<select className="field" required {...field("reason")}><option value="">Choose reason</option>
                  {stockReasons.map(reason => <option key={reason}>{reason}</option>)}</select></label>
                <label>{row.type === "correction" ? "Corrected quantity" : "Quantity"}
                  <input className="field" type="number" inputMode="decimal" required min="0" step="any" {...field("quantity")} /></label>
                <label>Unit<select className="field" {...field("unit")}>{adjustmentUnits(product).map(unit =>
                  <option key={unit.key} value={unit.key}>{unitLabel(unit)} · {unit.key === "base" ? "Base" : unit.key === "purchase" ? "Purchase" : "Selling"} × {unit.factor}</option>)}</select></label>
                <label className="sm:col-span-2">Remarks<textarea className="field" rows={2} maxLength={500} {...field("remarks")} /></label>
              </div>}
            {change ? <p className="rounded-lg bg-emerald-50 p-3 text-emerald-900">Updated stock <strong>{change.after} {unitLabel(product)}</strong> ({change.change > 0 ? "+" : ""}{change.change} {unitLabel(product)})</p>
              : row.quantity !== "" && <p role="alert" className="text-red-700">{invalid}</p>}
          </section>;
        })}
      </div>
      <footer className="space-y-2 border-t p-4">
        {!initial && !review && rows.length > 0 && !valid && <p className="text-xs text-slate-600">
          {rows.filter((row, i) => !row.reason || !previews[i].change).length} selections need a valid quantity and reason.
          {(category || query) && <button type="button" className="ml-2 underline" onClick={() => { setCategory(""); setQuery(""); }}>Show all selections</button>}
        </p>}
        {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button className="btn btn-outline" type="button" disabled={busy} onClick={() => close(conflict)}>Cancel</button>
          {review && !conflict && <button type="button" className="btn btn-outline" disabled={busy} onClick={() => setReview(false)}>Edit</button>}
          {conflict ? <button className="btn btn-primary" type="button" onClick={() => close(true)}>Refresh Products</button> :
            <button className="btn btn-primary" disabled={!valid || busy} type="submit">
              {busy && <Loader2 size={16} className="animate-spin" />}{busy ? "Saving..." : review ? "Confirm Update" : initial ? "Update Stock" : "Review Changes"}
            </button>}
        </div>
      </footer>
    </form>
  </dialog>;
}
