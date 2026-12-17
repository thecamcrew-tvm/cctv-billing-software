export const UNITS = [
  ["nos", "Nos", "Nos"], ["m", "Meter (m)", "m"], ["ft", "Feet (ft)", "ft"],
  ["pieces", "Pieces", "Pieces"], ["coil", "Coil", "Coil"], ["bag", "Bag", "Bag"], ["can", "Can", "Can"],
  ["cm", "Centimeter (cm)", "cm"], ["roll", "Roll", "Roll"], ["box", "Box", "Box"],
  ["set", "Set", "Set"], ["pair", "Pair", "Pair"], ["pack", "Pack", "Pack"],
  ["sqft", "Square Feet (sq. ft)", "sq. ft"], ["sqm", "Square Meter (sq. m)", "sq. m"],
  ["kg", "Kilogram (kg)", "kg"], ["g", "Gram (g)", "g"], ["l", "Litre (L)", "L"], ["ml", "Millilitre (mL)", "mL"], ["hour", "Hour", "Hour"], ["day", "Day", "Day"],
  ["job", "Job", "Job"], ["service", "Service", "Service"], ["custom", "Custom Unit", ""],
];
const count = new Set(["nos", "pieces", "roll", "coil", "bag", "can", "box", "set", "pair", "pack", "job", "service"]);
const aliases = new Map(UNITS.flatMap(([id, label, short]) => [id, label, short].filter(Boolean).map((name) => [name.toLowerCase(), id])));
for (const [name, unit] of Object.entries({ meter:"m", metre:"m", feet:"ft", foot:"ft", centimeter:"cm", kilogram:"kg", "square feet":"sqft", "square meter":"sqm", pcs:"nos", piece:"nos", packet:"pack" })) aliases.set(name, unit);

export function invalidBilling(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

export function unitSnapshot(record = {}) {
  const value = typeof record.unit === "string" ? record.unit.trim() : "";
  const unit = aliases.get(value.toLowerCase()) || (value ? "custom" : "nos");
  return { unit, customUnit: unit === "custom" ? (value === "custom" ? String(record.customUnit || "").trim() : value) : "" };
}

export function validateUnit(record) {
  if (!UNITS.some(([id]) => id === record.unit)) throw invalidBilling("Select a valid unit.");
  const { unit, customUnit } = unitSnapshot(record);
  if (unit === "custom" && (typeof record.customUnit !== "string" || !customUnit || customUnit.length > 32 || /[\x00-\x1f\x7f]/.test(customUnit))) {
    throw invalidBilling("Enter a valid custom unit name of up to 32 characters.");
  }
  return { unit, customUnit };
}

export function unitLabel(record) {
  const { unit, customUnit } = unitSnapshot(record);
  return customUnit || UNITS.find(([id]) => id === unit)?.[2] || "Nos";
}

export const quantityStep = (unit) => count.has(unit) ? "1" : "0.001";
export const quantityAttributes = (unit) => ({ min: quantityStep(unit), step: quantityStep(unit) });

export function storedHsn(record) {
  const value = record?.hsnSac ?? record?.hsn ?? "";
  return typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
}

export function validateHsn(value = "") {
  if (typeof value !== "string" || !/^\d{0,8}$/.test(value.trim())) throw invalidBilling("HSN/SAC must contain up to 8 digits.");
  return value.trim();
}

function scaled(value, places, label) {
  const text = typeof value === "number" || typeof value === "string" ? String(value).trim() : "";
  if (!/^\d+(?:\.\d+)?$/.test(text) || (text.split(".")[1]?.length || 0) > places || Number(text) > 1000000000) {
    throw invalidBilling(label + " must be a non-negative number with at most " + places + " decimal places.");
  }
  const [whole, fraction = ""] = text.split(".");
  return Number(whole) * 10 ** places + Number(fraction.padEnd(places, "0"));
}

export function quantityMilli(value, unit, allowZero = false) {
  const amount = count.has(unit) ? scaled(value, 0, "Quantity") * 1000 : scaled(value, 3, "Quantity");
  if (!allowZero && amount === 0) throw invalidBilling("Quantity must be greater than zero.");
  return amount;
}

export const paise = (value, label = "Rate") => scaled(value, 2, label);

export function configuredSellingRate(product, option) {
  const explicit = product?.salePrice;
  const value = option ? option.rate : explicit != null && explicit !== "" ? explicit : product?.price;
  try { return paise(value) / 100; } catch { return null; }
}

export function linePaise(qty, price, discount = 0, unit = "custom") {
  const quantity = quantityMilli(qty, unit);
  const rate = paise(price);
  const rebate = paise(discount, "Discount");
  const gross = Number((BigInt(quantity) * BigInt(rate) + 500n) / 1000n);
  if (!Number.isSafeInteger(gross) || rebate > gross) throw invalidBilling("Invalid line amount or discount.");
  return { gross, discount: rebate, amount: gross - rebate };
}

export function invoiceLineAmounts(item, includeLegacyTax = false) {
  let values;
  try {
    const line = linePaise(item.qty, item.price, item.discount ?? 0);
    values = Object.fromEntries(Object.entries(line).map(([key, value]) => [key, value / 100]));
  } catch {
    if (!includeLegacyTax) return { gross: 0, discount: 0, amount: 0, total: 0 };
    const gross = Math.round((Number(item.qty || 0) * Number(item.price || 0) + Number.EPSILON) * 100) / 100;
    const discount = Math.min(gross, Math.max(0, Number(item.discount) || 0));
    values = { gross, discount, amount: Math.round((gross - discount + Number.EPSILON) * 100) / 100 };
  }
  const tax = includeLegacyTax ? Math.round((values.amount * (Number(item.gst) || 0) / 100 + Number.EPSILON) * 100) / 100 : 0;
  return { ...values, tax, total: Math.round((values.amount + tax + Number.EPSILON) * 100) / 100 };
}

export function isTaxableHistory(invoice) {
  const fields = invoice?.billMetadata || {};
  return Boolean(fields.supplyType || fields.placeOfSupply || fields.sellerGstin || invoice?.gstTotal ||
    invoice?.items?.some((item) => Number(item.gst || item.taxAmount || item.cgst || item.sgst || item.igst) > 0));
}

function savedMoney(value) {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function savedInvoiceLineAmounts(item, includeLegacyTax) {
  const calculated = invoiceLineAmounts(item, includeLegacyTax);
  const amount = savedMoney(item.amount) ?? calculated.amount;
  const taxParts = [item.cgst, item.sgst, item.igst].map(savedMoney);
  const tax = includeLegacyTax
    ? savedMoney(item.taxAmount) ?? (taxParts.some((part) => part !== null)
      ? taxParts.reduce((sum, part) => sum + (part ?? 0), 0)
      : calculated.tax)
    : 0;
  return {
    ...calculated,
    amount,
    tax,
    total: savedMoney(item.total) ?? Math.round(((amount ?? 0) + tax + Number.EPSILON) * 100) / 100,
  };
}

export function catalogSnapshot(product) {
  return { productId: String(product.id), name: String(product.name || ""), number: String(product.number || ""),
    hsnSac: storedHsn(product), ...unitSnapshot(product) };
}
