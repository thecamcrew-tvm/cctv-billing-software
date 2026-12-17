import { isServiceProduct } from "../components/billingDiscountLimit.js";
import { baseQuantityMilli } from "./inventoryUnits.js";
import { quantityMilli, unitSnapshot } from "./billingItems.js";

const searchText = (value) => String(value ?? "").trim().toLowerCase();

export const BILLING_PAYMENT_METHODS = ["UPI", "Cash", "Bank Transfer", "Card", "Cheque", "Others"];

export function isBillingDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T00:00:00Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function searchBillingProducts(products, query, servicesOnly = false) {
  const terms = searchText(query).split(/\s+/).filter(Boolean);
  return products.filter((product) => {
    if (product.isActive === false) return false;
    if (servicesOnly && !isServiceProduct(product)) return false;
    const fields = [product.name, product.number, product.sku, product.barcode, product.brand,
      product.model, product.hsnSac, product.hsn, product.category].map(searchText);
    return terms.every((term) => fields.some((field) => field.includes(term)));
  });
}

export function exactBarcodeMatches(products, query) {
  const code = searchText(query);
  return code ? products.filter((product) => product.isActive !== false && searchText(product.barcode) === code) : [];
}

export function invoiceStockWarnings(items, products) {
  return invoiceStockDetails(items, products).warnings;
}

export function invoiceStockDetails(items, products, priorAllocations = []) {
  const committed = new Map(priorAllocations.map(entry => [entry.id, entry.quantity]));
  const balances = new Map();
  const warnings = new Map();
  const catalogue = new Map(products.map((product) => [String(product.id), product]));
  for (const item of items) {
    const id = String(item.productId || "");
    const product = catalogue.get(id);
    if (!product || isServiceProduct(product) || product.stock == null || product.stock === "") continue;
    try {
      const unit = unitSnapshot(product);
      const rowUnit = unitSnapshot(item);
      if (!item.sellingUnitId && (rowUnit.unit !== unit.unit || rowUnit.customUnit !== unit.customUnit)) {
        warnings.set(id, "Item unit does not match the stock unit.");
        continue;
      }
      const total = (balances.get(id)?.requested || 0) + (item.sellingUnitId ? baseQuantityMilli(item.qty, { ...rowUnit, factor: item.conversionFactor, precision: item.quantityPrecision }, unit.unit) : quantityMilli(item.qty, unit.unit));
      const available = quantityMilli(product.stock, unit.unit, true) + (committed.get(id) || 0);
      balances.set(id, { requested: total, available });
      if (total > available) {
        warnings.set(id, `Insufficient stock. Requested ${total / 1000}; available ${available / 1000}.`);
      }
    } catch {
      // The quantity validator and authoritative stock transaction handle invalid values.
    }
  }
  return { warnings, balances };
}

export function invoiceWhatsAppLink(invoice, formatMoney) {
  const digits = String(invoice.customerSnapshot?.customerPhone || "").replace(/[\s().-]/g, "");
  const phone = /^\+[1-9]\d{7,14}$/.test(digits) ? digits.slice(1)
    : /^[6-9]\d{9}$/.test(digits) ? "91" + digits
      : /^91[6-9]\d{9}$/.test(digits) ? digits : "";
  if (!phone) return null;
  const total = Number(invoice.total) || 0;
  const paid = invoice.status === "Paid" ? total : 0;
  const message = [
    `Hello ${invoice.customerName || "Customer"},`, "",
    `Your invoice ${invoice.id} has been generated.`, "",
    `Invoice Total: ${formatMoney(total)}`,
    `Amount Received: ${formatMoney(paid)}`,
    `Balance Due: ${formatMoney(total - paid)}`, "",
    "Thank you,", "The Cam Crew_TVM",
  ].join("\n");
  return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
}

export function spreadInvoiceDiscount(amount, capacities) {
  const total = capacities.reduce((sum, value) => sum + value, 0);
  if (!Number.isSafeInteger(amount) || amount < 0 || !Number.isSafeInteger(total) || amount > total) return null;
  if (amount === 0) return capacities.map(() => 0);
  const shares = capacities.map((capacity, index) => {
    const numerator = BigInt(capacity) * BigInt(amount);
    return { index, amount: Number(numerator / BigInt(total)), remainder: numerator % BigInt(total) };
  });
  let left = amount - shares.reduce((sum, entry) => sum + entry.amount, 0);
  for (const entry of [...shares].sort((first, second) => first.remainder > second.remainder ? -1 : first.remainder < second.remainder ? 1 : 0)) {
    if (!left || !entry.remainder) break;
    entry.amount++;
    left--;
  }
  return shares.map((entry) => entry.amount);
}
