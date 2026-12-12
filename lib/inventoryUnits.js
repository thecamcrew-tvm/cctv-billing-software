import { invalidBilling, paise, quantityMilli, unitSnapshot, validateUnit } from "./billingItems.js";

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

export function inventoryConfiguration(value, base) {
  const input = value.inventory;
  if (!input) return null;
  const purchase = validateUnit(input.purchase || {});
  const factor = quantityMilli(input.purchase.factor, "m") / 1000;
  if (!Array.isArray(input.sellingUnits) || input.sellingUnits.length < 1 || input.sellingUnits.length > 16) {
    throw invalidBilling("Configure between 1 and 16 selling units.");
  }
  const ids = new Set();
  const sellingUnits = input.sellingUnits.map((row) => {
    const unit = validateUnit(row);
    if (typeof row.id !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(row.id) || ids.has(row.id)) throw invalidBilling("Selling unit identifiers must be unique.");
    ids.add(row.id);
    if (unit.unit === "custom" && ![0, 1, 2, 3].includes(row.precision)) throw invalidBilling("Select a custom unit quantity precision.");
    const sale = { ...unit, id: row.id, factor: quantityMilli(row.factor, "m") / 1000,
      rate: paise(row.rate, "Selling rate") / 100, active: row.active !== false,
      ...(unit.unit === "custom" ? { precision: row.precision } : {}) };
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
  if (product.purchasePrice == null || product.purchasePrice === "") return null;
  return Number(product.purchasePrice) * (option.factor / product.inventory.purchase.factor);
}

export function inventoryStatus(product) {
  if (product?.stock == null || product.stock === "" || product.productType === "service" || (!product.productType && /^(service(?:\s|$)|services)/i.test(String(product.category || "").trim()))) return "Not tracked";
  if (Number(product.stock) === 0) return "Out of stock";
  return Number(product.stock) <= Number(product.inventory?.minimumStock ?? 0) ? "Low stock" : "In stock";
}

export function catalogueSaleFields(product, option = defaultSellingOption(product)) {
  return option ? { ...saleSnapshot(option), purchasePrice: costForSellingUnit(product, option) } : {};
}
