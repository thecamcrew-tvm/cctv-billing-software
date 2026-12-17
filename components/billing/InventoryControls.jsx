import { createTemporaryId } from "@/lib/browserIds";
import { baseQuantityMilli, compatibleUnits, costForSellingUnit, fixedFactor, unitKey } from "@/lib/inventoryUnits";
import { UNITS, quantityStep, unitLabel, unitSnapshot } from "@/lib/billingItems";
import { currency } from "@/lib/data";

export function initialInventory(product) {
  const base = { ...unitSnapshot(product), factor: 1 };
  return {
    purchase: base, defaultId: "base", minimumStock: 0,
    sellingUnits: [{ ...base, id: "base", rate: product.salePrice ?? "", active: true,
      ...(base.unit === "custom" ? { precision: 3 } : {}) }],
  };
}

const names = new Map(UNITS.map(([id, label]) => [id, id === "m" ? "Metre (m)" : label]));
const baseUnits = ["nos", "pieces", "m", "ft", "kg", "l", "set", "pair", "custom"];
const grid = "grid gap-3 sm:grid-cols-2";
const panel = "space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-4";

function Amount({ label, value, change, step = "0.01", required = false, disabled = false, min = 0 }) {
  return <label className="block min-w-0">{label}
    <input className="field" type="number" inputMode="decimal" min={min} step={step}
      disabled={disabled} required={required} value={value ?? ""} onChange={event => change(event.target.value)} />
  </label>;
}

function UnitSelect({ label, choices, value, disabled, change }) {
  return <label>{label}
    <select className="field" aria-label={label} disabled={disabled} value={value} onChange={event => change(event.target.value)}>
      {[...new Set([...choices, value])].map(id => <option key={id} value={id}>{names.get(id) || id}</option>)}
    </select>
  </label>;
}

export default function InventoryControls({ form, setForm, original, canViewCost }) {
  const config = form.inventory;
  const editing = Boolean(original);
  const locked = editing && (original.stock != null && original.stock !== "" || original.allocatedStock > 0);
  const base = unitLabel(form);
  const choices = compatibleUnits(form.unit);
  const change = fields => setForm(previous => ({ ...previous, ...fields }));
  const configure = fields => change({ inventory: { ...config, ...fields } });
  const updateRow = (id, fields) => configure({ sellingUnits: config.sellingUnits.map(row =>
    row.id === id ? { ...row, ...fields } : row) });

  function changeBase(unit) {
    if (config && (editing || config.sellingUnits.length > 1 || fixedFactor(form, config.purchase) === null ||
      unitKey(config.sellingUnits[0]) !== unitKey(form)) &&
      !window.confirm("Changing the base unit clears the packaging conversions in this form. Continue?")) return;
    const next = { unit, customUnit: "", salePrice: config?.sellingUnits.find(row => row.id === config.defaultId)?.rate ?? form.salePrice };
    change({ ...next, ...(config ? { inventory: initialInventory(next) } : {}), ...(!editing ? { openingStock: "" } : {}) });
  }
  function renameBase(customUnit) {
    const rename = row => unitKey(row) === unitKey(form) ? { ...row, customUnit } : row;
    change({ customUnit, ...(config ? { inventory: { ...config, purchase: rename(config.purchase),
      sellingUnits: config.sellingUnits.map(rename) } } : {}) });
  }
  const baseFields = <div className={grid}>
    {locked && <p className="text-xs text-slate-600 sm:col-span-2">Stock tracking locks the base unit. Create a separate product to use a different base unit.</p>}
    <UnitSelect label="Base Unit" choices={baseUnits} value={form.unit} disabled={locked} change={changeBase} />
    {form.unit === "custom" && <label>Base unit name<input className="field" value={form.customUnit}
      required maxLength={32} disabled={locked} onChange={event => renameBase(event.target.value)} /></label>}
  </div>;

  if (!config) return <section className="space-y-3 text-sm sm:col-span-2">
    {baseFields}
    <div className={grid}>
      {canViewCost && <Amount label={"Purchase Price per " + base} value={form.purchasePrice} change={purchasePrice => change({ purchasePrice })} />}
      <Amount label={"Sale Price per " + base} required value={form.salePrice} change={salePrice => change({ salePrice })} />
    </div>
    <button type="button" className="btn btn-outline" onClick={() => change({ inventory: initialInventory(form) })}>Configure purchase and selling units</button>
  </section>;

  const { purchase, sellingUnits } = config;
  const unused = choices.filter(unit => unit === "custom" || !sellingUnits.some(row => row.unit === unit));
  function selection(unit, customUnit = "") {
    const selected = { unit, customUnit };
    return { ...selected, factor: fixedFactor(form, selected) ?? "" };
  }
  function unitFields(row, label, update, disabled, options) {
    const fixed = fixedFactor(form, row);
    return <>
      {form.unit === "custom" && row.unit === "custom" ?
        <label>{label}<input className="field" required maxLength={32} disabled={disabled}
          value={row.customUnit} onChange={event => {
            const customUnit = event.target.value;
            const factor = fixedFactor(form, { ...row, customUnit }) ?? (fixed === null ? row.factor : "");
            update({ customUnit, factor });
          }} /></label> :
        <UnitSelect label={label} choices={options} value={row.unit} disabled={disabled}
          change={unit => update(selection(unit))} />}
      {fixed === null ? <Amount label={base + " per " + (unitLabel(row) || "unit")} value={row.factor}
        change={factor => update({ factor })} required disabled={disabled} min={quantityStep(form.unit)} step={quantityStep(form.unit)} />
        : fixed !== 1 && <p className="self-end pb-3 text-xs text-slate-600">1 {unitLabel(row)} = {row.factor} {base}</p>}
    </>;
  }
  function cost(row) {
    const value = costForSellingUnit(form, row);
    if (!canViewCost || value == null) return null;
    return <span>Purchase cost per {unitLabel(row)} <strong>{value > 0 && value < 0.01 ? "₹" + value.toPrecision(4) : currency(value)}</strong></span>;
  }
  let opening;
  if (!editing && form.openingStock !== "" && form.openingStock != null) {
    try { opening = baseQuantityMilli(form.openingStock, purchase, form.unit, true) / 1000; }
    catch (error) { opening = error.message; }
  }
  return <section className="space-y-4 text-sm sm:col-span-2">
    {baseFields}
    <div className={panel}>
      <h3 className="font-bold text-[#174c94]">Purchase &amp; stock</h3>
      <div className={grid}>
        {unitFields(purchase, "Purchase Unit", fields => configure({ purchase: { ...purchase, ...fields } }),
          Boolean(original?.inventory && (locked || !canViewCost)), choices)}
        {canViewCost && <Amount label={"Purchase Price per " + unitLabel(purchase)} value={form.purchasePrice} change={purchasePrice => change({ purchasePrice })} />}
        {!editing && <Amount label={"Opening Stock (" + unitLabel(purchase) + ")"} value={form.openingStock}
          step={quantityStep(purchase.unit)} change={openingStock => change({ openingStock, openingUnit: "purchase" })} />}
        <Amount label={"Minimum Stock (" + base + ")"} value={config.minimumStock} step={quantityStep(form.unit)}
          change={minimumStock => configure({ minimumStock: minimumStock || 0 })} />
      </div>
      <div className="flex flex-wrap justify-between gap-2 rounded-lg bg-blue-50 p-3 text-xs text-blue-900">
        {cost({ ...unitSnapshot(form), factor: 1 })}
        {editing ? <span>Current stock <strong>{form.stock === "" ? "Not tracked" : form.stock + " " + base}</strong></span>
          : typeof opening === "string" ? <span role="alert" className="text-red-700">{opening}</span>
          : <span>{opening == null ? "Leave opening stock blank to skip tracking." : "Total base stock " + opening + " " + base}</span>}
      </div>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-bold text-[#174c94]">Selling units</h3>
      {unused.length > 0 && sellingUnits.length < 16 && <button type="button" className="btn btn-outline" onClick={() => {
        const unit = unused[0];
        configure({ sellingUnits: [...sellingUnits, { ...selection(unit), id: createTemporaryId(), rate: "", active: true,
          ...(unit === "custom" ? { precision: 3 } : {}) }] });
      }}>Add Selling Unit</button>}
    </div>
    {sellingUnits.map((row, index) => {
      const existing = original?.inventory?.sellingUnits.some(old => old.id === row.id);
      const primary = row.id === config.defaultId;
      const update = fields => updateRow(row.id, fields);
      return <div key={row.id} className={panel}>
        <div className={grid}>
          {unitFields(row, "Selling Unit " + (index + 1), update, locked && existing, unused)}
          <Amount label={"Sale Price per " + unitLabel(row)} required value={row.rate} change={rate => update({ rate })} />
          {row.unit === "custom" && <label>Quantity decimals<select className="field" disabled={locked && existing} value={row.precision}
            onChange={event => update({ precision: Number(event.target.value) })}>{[0,1,2,3].map(n => <option key={n}>{n}</option>)}</select></label>}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-700">
          {cost(row)}
          {sellingUnits.length > 1 && <>
            <label><input type="radio" name="defaultSellingUnit" checked={primary} disabled={!row.active}
              onChange={() => configure({ defaultId: row.id })} /> Default selling unit</label>
            {existing ? <label><input type="checkbox" disabled={primary} checked={row.active}
              onChange={event => update({ active: event.target.checked })} /> Active</label>
              : !primary && <button type="button" className="font-bold text-red-700"
                onClick={() => configure({ sellingUnits: sellingUnits.filter(item => item.id !== row.id) })}>Remove unit</button>}
          </>}
        </div>
      </div>;
    })}
  </section>;
}
