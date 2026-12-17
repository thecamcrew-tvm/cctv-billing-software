import { invalidBilling, paise, quantityMilli, unitSnapshot, validateUnit } from "./billingItems.js";

const families = {
  nos: ["nos", "box", "pack"], pieces: ["pieces", "box", "pack"],
  m: ["m", "roll", "coil"], ft: ["ft", "roll", "coil"],
  kg: ["kg", "g", "bag"], l: ["l", "ml", "can"],
  set: ["set"], pair: ["pair"], custom: ["custom"],
};

export function compatibleUnits(base) {
  return Object.hasOwn(families, base) ? families[base] : [base];
}

export function unitKey(record) {
  const { unit, customUnit } = unitSnapshot(record);
  return unit === "custom" ? "custom:" + customUnit.toLowerCase() : unit;
}

export function fixedFactor(base, selected) {
  if (unitKey(base) === unitKey(selected)) return 1;
  if ((base.unit === "kg" && selected.unit === "g") || (base.unit === "l" && selected.unit === "ml")) return 0.001;
  return null;
}

export function sameConversion(a, b) {
  return Boolean(a && b && unitKey(a) === unitKey(b) && Number(a.factor) === Number(b.factor) &&
    (a.unit !== "custom" || a.precision === b.precision));
}

export function normalizedProductNumber(value) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 100) throw invalidBilling("Enter a product number of up to 100 characters.");
  return value.trim().toLowerCase();
}

export function baseQuantityMilli(quantity, sellingUnit, baseUnit, allowZero = false) {
  const amount = quantityMilli(quantity, sellingUnit.unit, allowZero);
  if (sellingUnit.unit === "custom" && sellingUnit.precision !== undefined) {
    if (![0, 1, 2, 3].includes(sellingUnit.precision) || amount % (10 ** (3 - sellingUnit.precision))) {
      throw invalidBilling("Quantity exceeds the custom unit precision.");
    }
  }
  const factor = quantityMilli(sellingUnit.factor ?? 1, "m");
  const scaled = BigInt(amount) * BigInt(factor);
  if (scaled % 1000n) throw invalidBilling("Conversion requires more than three base-unit decimals.");
  const result = Number(scaled / 1000n);
  if (!Number.isSafeInteger(result) || result > 1e12) throw invalidBilling("Converted quantity is too large.");
  return quantityMilli(result / 1000, baseUnit, allowZero);
}

export function inventoryConfiguration(value, base, prior = null) {
  const input = value.inventory;
  if (!input) return null;
  const baseRecord = { unit: base, customUnit: value.customUnit };
  const checkUnit = (row, previous) => {
    // Allow price edits on legacy configurations without changing their meaning.
    if (sameConversion(row, previous)) return;
    if (!compatibleUnits(base).includes(row.unit)) throw invalidBilling("Choose a unit compatible with the base unit.");
    const fixed = fixedFactor(baseRecord, row);
    if (fixed !== null && row.factor !== fixed) throw invalidBilling("Incorrect conversion for the selected unit.");
  };
  const purchase = validateUnit(input.purchase || {});
  const factor = quantityMilli(input.purchase.factor, "m") / 1000;
  checkUnit({ ...purchase, factor }, prior?.purchase);
  if (!Array.isArray(input.sellingUnits) || input.sellingUnits.length < 1 || input.sellingUnits.length > 16) {
    throw invalidBilling("Configure between 1 and 16 selling units.");
  }
  const ids = new Set();
  const units = new Map();
  const sellingUnits = input.sellingUnits.map((row) => {
    const unit = validateUnit(row);
    if (typeof row.id !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(row.id) || ids.has(row.id)) throw invalidBilling("Selling unit identifiers must be unique.");
    ids.add(row.id);
    if (unit.unit === "custom" && ![0, 1, 2, 3].includes(row.precision)) throw invalidBilling("Select a custom unit quantity precision.");
    const sale = { ...unit, id: row.id, factor: quantityMilli(row.factor, "m") / 1000,
      rate: paise(row.rate, "Selling rate") / 100, active: row.active !== false,
      ...(unit.unit === "custom" ? { precision: row.precision } : {}) };
    const previous = prior?.sellingUnits?.find(old => old.id === sale.id);
    checkUnit(sale, previous);
    const key = unitKey(sale);
    const unchanged = sameConversion(sale, previous);
    if (units.has(key) && !(units.get(key) && unchanged)) {
      throw invalidBilling("Each selling unit can only be configured once.");
    }
    units.set(key, unchanged);
    baseQuantityMilli(1, sale, base);
    return sale;
  });
  if (!sellingUnits.some((unit) => unit.id === input.defaultId && unit.active)) throw invalidBilling("Select an active default selling unit.");
  baseQuantityMilli(1, { ...purchase, factor }, base);
  return { purchase: { ...purchase, factor }, sellingUnits, defaultId: input.defaultId,
    minimumStock: quantityMilli(input.minimumStock ?? 0, base, true) / 1000 };
}

export function sellingOptions(product) {
  return product?.inventory?.sellingUnits?.filter((unit) => unit.active) || [];
}

export function defaultSellingOption(product) {
  return sellingOptions(product).find((unit) => unit.id === product.inventory.defaultId);
}

export function saleSnapshot(option) {
  return { sellingUnitId: option.id, unit: option.unit, customUnit: option.customUnit || "", price: option.rate,
    conversionFactor: option.factor, ...(option.precision === undefined ? {} : { quantityPrecision: option.precision }) };
}

export function costForSellingUnit(product, option) {
  if (product.costRestricted || product.purchasePrice == null || product.purchasePrice === "") return null;
  try {
    const numerator = BigInt(paise(product.purchasePrice)) * BigInt(quantityMilli(option.factor, "m"));
    const denominator = BigInt(quantityMilli(product.inventory.purchase.factor, "m")) * 100n;
    return Number(numerator) / Number(denominator);
  } catch { return null; }
}

export function inventoryStatus(product) {
  if (product?.stock == null || product.stock === "" || product.productType === "service" || (!product.productType && /^(service(?:\s|$)|services)/i.test(String(product.category || "").trim()))) return "Not tracked";
  if (Number(product.stock) === 0) return "Out of stock";
  return Number(product.stock) <= Number(product.inventory?.minimumStock ?? 0) ? "Low stock" : "In stock";
}

export function catalogueSaleFields(product, option = defaultSellingOption(product)) {
  return option ? { ...saleSnapshot(option), purchasePrice: costForSellingUnit(product, option) } : {};
}

export const adjustmentTypes = {
  stock_in: "Add Stock", stock_out: "Remove Stock", correction: "Correct Stock Quantity",
};
export const stockReasons = ["New Purchase", "Stock Correction", "Damaged Product", "Product Return", "Other"];

export function adjustmentUnits(product) {
  const units = [{ key: "base", ...unitSnapshot(product), factor: 1 }];
  if (product.inventory?.purchase) units.push({ ...product.inventory.purchase, key: "purchase" });
  for (const option of sellingOptions(product)) units.push({ ...option, key: "sale-" + option.id });
  return units;
}

// Both the preview and the transaction calculate from the supplied product snapshot.
export function stockAdjustment(product, entry) {
  if (!product || inventoryStatus(product) === "Not tracked") throw invalidBilling("Choose a stock-tracked product.");
  if (!Object.hasOwn(adjustmentTypes, entry.type)) throw invalidBilling("Choose a stock action.");
  const base = unitSnapshot(product);
  const selected = adjustmentUnits(product).find(option => option.key === entry.unit);
  if (!selected) throw invalidBilling("Choose a configured unit.");
  const correction = entry.type === "correction";
  const before = quantityMilli(product.stock, base.unit, true);
  if (correction && quantityMilli(entry.expectedStock, base.unit, true) !== before) {
    throw invalidBilling("Stock changed. Refresh and review the correction.", 409);
  }
  const amount = baseQuantityMilli(entry.quantity, selected, base.unit, correction);
  const after = correction ? amount : before + (entry.type === "stock_in" ? amount : -amount);
  if (after < 0) throw invalidBilling("Insufficient stock for this adjustment.", 409);
  if (before === after) throw invalidBilling("Enter a different stock quantity.");
  quantityMilli(after / 1000, base.unit, true);
  return {
    ...base, before: before / 1000, after: after / 1000, change: (after - before) / 1000,
    enteredUnit: entry.unit, enteredQuantity: Number(entry.quantity), selectedUnit: unitSnapshot(selected),
    conversionFactor: selected.factor, baseQuantity: amount / 1000,
  };
}
