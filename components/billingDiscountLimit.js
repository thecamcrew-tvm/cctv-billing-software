import { configuredSellingRate, linePaise, paise, quantityMilli } from "../lib/billingItems.js";
import { sellingOptions } from "../lib/inventoryUnits.js";

function validMoney(value) {
  if (value == null || String(value).trim() === "") return null;
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

export function productPurchasePrice(product) {
  if (!product || product.costRestricted || typeof product !== "object") return null;
  for (const key of ["purchasePrice", "costPrice", "buyPrice", "buyingPrice", "purchaseAmount"]) {
    const amount = validMoney(product[key]);
    if (amount !== null) return amount;
  }
  return null;
}

export function isServiceProduct(product) {
  if (product?.productType === "product" || product?.productType === "service") return product.productType === "service";
  const category = String(product?.category ?? "").trim().toLowerCase();
  return category === "service" || category.startsWith("service ") || category.startsWith("services");
}

export function purchasePriceForLine(line, product) {
  return validMoney(line?.purchasePrice) ?? productPurchasePrice(product);
}

// Keep the original purchase amount and conversion ratio for fractional costs.
// A rounded cost per metre can otherwise undercharge for an entire roll.
export function purchaseBasis(product, option) {
  const cost = productPurchasePrice(product);
  if (cost === null) return null;
  return {
    paise: paise(cost),
    purchaseMilli: quantityMilli(option ? product.inventory.purchase.factor : 1, "m"),
    saleMilli: quantityMilli(option?.factor ?? 1, "m"),
  };
}

function costFraction(line, product) {
  let basis = line.purchaseBasis;
  if (!basis && product && !product.costRestricted) {
    const option = sellingOptions(product).find(unit => unit.id === line.sellingUnitId);
    basis = purchaseBasis(product, option);
  }
  if (basis) return [BigInt(basis.paise) * BigInt(basis.saleMilli), BigInt(basis.purchaseMilli)];
  const snapshot = purchasePriceForLine(line, product);
  if (snapshot == null) return null;
  // Older saved invoices may only contain a fractional per-selling-unit cost.
  const [whole, decimals = ""] = String(snapshot).split(".");
  return [BigInt(whole + decimals) * 100n, 10n ** BigInt(decimals.length)];
}

export function discountLimit(line, product) {
  const qty = line.qty ?? line.quantity;
  const rate = line.price ?? line.rate;
  const unit = line.unit || "custom";
  const gross = linePaise(qty, rate, 0, unit).gross;
  const fraction = costFraction(line, product);
  if (!fraction) return { maximum: 0, missing: true };
  const [cost, divisor] = fraction;
  const denominator = divisor * 1000n;
  const minimum = (cost * BigInt(quantityMilli(qty, unit)) + denominator - 1n) / denominator;
  const below = BigInt(paise(rate)) * divisor < cost || BigInt(gross) < minimum;
  return { maximum: below ? 0 : gross - Number(minimum), below };
}

export function maxAllowedLineDiscount(line, product) {
  try { return discountLimit(line, product).maximum / 100; }
  catch { return 0; }
}

export function lineDiscountError(line, product, limit) {
  try {
    const discount = paise(line.discount === "" ? 0 : line.discount ?? 0, "Discount");
    const result = limit ?? discountLimit(line, product);
    if (result.restricted) return result.valid ? null : "The requested price or discount is not permitted.";
    if (result.below) return "Sale price is below the permitted minimum. Review catalogue pricing.";
    if (discount && result.missing) return "Discounts require a configured cost. Contact an authorized administrator.";
    if (discount > result.maximum) return "Discount exceeds the maximum allowed for this item.";
    return null;
  } catch { return "Check quantity, sale price and discount. Use at most two decimal places for money."; }
}

export function productPricingError(product) {
  const options = product.inventory ? sellingOptions(product) : [null];
  for (const option of options) {
    const rate = configuredSellingRate(product, option);
    if (rate === null) return "Enter a valid sale price for every selling unit.";
    const basis = purchaseBasis(product, option);
    if (basis && BigInt(paise(rate)) * BigInt(basis.purchaseMilli) < BigInt(basis.paise) * BigInt(basis.saleMilli)) {
      return "Sale price must cover the configured cost for every selling unit.";
    }
  }
  return null;
}

export function invoiceDiscountPaise(value, mode, netPaise) {
  try {
    if (value === "") return 0;
    if (mode !== "percent") return paise(value, "Discount");
    const text = String(value).trim();
    if (!/^\d+(?:\.\d{1,4})?$/.test(text) || Number(text) > 100) return null;
    const [whole, fraction = ""] = text.split(".");
    const percent = BigInt(whole + fraction.padEnd(4, "0"));
    return Number((BigInt(netPaise) * percent + 500000n) / 1000000n);
  } catch { return null; }
}
