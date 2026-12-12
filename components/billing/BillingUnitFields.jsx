import { UNITS, quantityStep } from "@/lib/billingItems";

export function BillingUnitFields({ value, onChange, disabled = false, className = "field" }) {
  return <>
    <select aria-label="Unit" className={className} value={value.unit} disabled={disabled}
      onChange={(event) => onChange({ unit: event.target.value, customUnit: "" })}>
      {UNITS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
    </select>
    {value.unit === "custom" && <input aria-label="Custom unit" className={className} maxLength={32}
      value={value.customUnit || ""} disabled={disabled} onChange={(event) => onChange({ customUnit: event.target.value })} />}
  </>;
}

export const quantityAttributes = (unit) => ({ min: quantityStep(unit), step: quantityStep(unit) });
