import { BillingUnitFields } from "./BillingUnitFields";
import { createTemporaryId } from "@/lib/browserIds";
import { costForSellingUnit } from "@/lib/inventoryUnits";
import { unitLabel } from "@/lib/billingItems";
import { currency } from "@/lib/data";

export default function InventoryControls({ form, setForm, editing, canViewCost }) {
  const config = form.inventory;
  const change = (fields) => setForm((old) => ({ ...old, ...fields }));
  const setConfig = (fields) => change({ inventory: { ...config, ...fields } });
  const changeRow = (id, fields) => setConfig({ sellingUnits: config.sellingUnits.map((row) => row.id === id ? { ...row, ...fields } : row) });
  const number = (label, value, onChange) => <label className="block text-sm">{label}
    <input className="field" type="number" min={0} step="0.001" value={value ?? ""} onChange={(event) => onChange(event.target.value)} />
  </label>;
  function enable() {
    const unit = { unit: form.unit, customUnit: form.customUnit };
    change({ inventory: { purchase: { ...unit, factor: 1 }, defaultId: "base", minimumStock: 0,
      sellingUnits: [{ ...unit, factor: 1, rate: form.salePrice || form.price || "0", active: true, id: "base", precision: 3 }] },
      openingStock: 0, openingUnit: "base" });
  }
  if (!config) return <div className="sm:col-span-2">
    <button className="btn btn-outline" type="button" onClick={enable}>Configure inventory selling units</button>
  </div>;
  const base = unitLabel(form);
  const opening = Number(form.openingStock || 0) * (form.openingUnit === "purchase" ? Number(config.purchase.factor) : 1);
  return <section className="space-y-4 rounded-lg border border-slate-200 p-4 sm:col-span-2">
    <h3 className="font-semibold text-slate-900">Purchase and selling units</h3>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-sm">Purchase unit<BillingUnitFields value={config.purchase} onChange={(fields) => setConfig({ purchase: { ...config.purchase, ...fields } })} /></label>
      {number("1 purchase unit in " + base, config.purchase.factor, (factor) => setConfig({ purchase: { ...config.purchase, factor } }))}
      {number("Minimum stock in " + base, config.minimumStock, (minimumStock) => setConfig({ minimumStock }))}
      {!editing && <>
        {number("Opening quantity", form.openingStock, (openingStock) => change({ openingStock }))}
        <label className="text-sm">Opening stock unit
          <select className="field" value={form.openingUnit || "base"} onChange={(event) => change({ openingUnit: event.target.value })}>
            <option value="base">{base} (base)</option><option value="purchase">{unitLabel(config.purchase)} (purchase)</option>
          </select>
        </label>
        <p className="text-sm">Opening balance: {Number.isFinite(opening) ? opening : "—"} {base}</p>
      </>}
      {canViewCost && form.purchasePrice !== "" && Number(config.purchase.factor) > 0 &&
        <p className="text-sm">Purchase cost per {base}: {currency(Number(form.purchasePrice) / Number(config.purchase.factor))}
          {!editing && <> · Opening purchase value: {currency(opening * Number(form.purchasePrice) / Number(config.purchase.factor))}</>}</p>}
    </div>
    {config.sellingUnits.map((row, index) => {
      const cost = costForSellingUnit(form, row);
      const profit = cost === null ? null : Number(row.rate) - cost;
      return <div key={row.id} className="grid gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-2">
        <label className="text-sm">Selling unit {index + 1}<BillingUnitFields value={row} onChange={(fields) => changeRow(row.id, fields)} /></label>
        {number("Conversion to " + base, row.factor, (factor) => changeRow(row.id, { factor }))}
        {number("Selling price (INR)", row.rate, (rate) => changeRow(row.id, { rate }))}
        {row.unit === "custom" && <label className="text-sm">Quantity decimals<select className="field" value={row.precision ?? 3} onChange={(event) => changeRow(row.id, { precision: Number(event.target.value) })}>{[0, 1, 2, 3].map((digits) => <option key={digits}>{digits}</option>)}</select></label>}
        <label className="text-sm"><input type="radio" name="defaultSellingUnit" checked={config.defaultId === row.id} disabled={!row.active} onChange={() => setConfig({ defaultId: row.id })} /> Default</label>
        <label className="text-sm"><input type="checkbox" checked={row.active} onChange={(event) => changeRow(row.id, { active: event.target.checked })} /> Active</label>
        {canViewCost && profit !== null && Number.isFinite(profit) && <p className="text-sm">Purchase cost {currency(cost)} · Gross profit {currency(profit)} · Gross margin {Number(row.rate) > 0 ? (profit * 100 / Number(row.rate)).toFixed(2) + "%" : "Unavailable"}</p>}
      </div>;
    })}
    <button type="button" className="btn btn-outline" disabled={config.sellingUnits.length >= 16} onClick={() => setConfig({
      sellingUnits: [...config.sellingUnits, { id: createTemporaryId(), unit: form.unit, customUnit: form.customUnit, rate: 0, factor: 1, precision: 3, active: true }],
    })}>Add selling unit</button>
    <p className="text-xs text-slate-600">Roll sales represent equivalent lengths. This catalogue does not track intact rolls.</p>
  </section>;
}
