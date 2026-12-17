"use client";

import { useEffect, useMemo, useState } from "react";
import { discountLimit } from "@/components/billingDiscountLimit";
import { quantityMilli } from "./billingItems";

// Only restricted editors need a server quote. Never reuse a quote after the
// quantity, unit, rate or underlying catalogue snapshot changes.
export function useDiscountLimits(lines, products, invoiceId, overallPaise = 0) {
  const [quote, setQuote] = useState(null);
  const catalogue = useMemo(() => new Map(products.map(product => [String(product.id), product])), [products]);
  const requests = [];
  const limits = lines.map((line, index) => {
    const product = catalogue.get(line.productId);
    const qty = line.qty ?? line.quantity;
    const price = line.price ?? line.rate;
    try {
      quantityMilli(qty, line.unit);
      if (price == null || price === "") return { maximum: 0 };
      if (product?.costRestricted || (invoiceId && !product && line.productId && line.purchasePrice == null)) {
        requests.push({ index, productId: line.productId, lineId: line.id, sellingUnitId: line.sellingUnitId, price, qty,
          discount: invoiceId && overallPaise ? 0 : line.discount || 0 });
        return { restricted: true, pending: true };
      }
      return discountLimit(line, invoiceId && line.savedAmounts ? null : product);
    } catch { return { maximum: 0 }; }
  });
  const body = requests.length ? JSON.stringify({ section: "discountLimits", lines: requests, invoiceId, overallPaise }) : "";
  useEffect(() => {
    if (!body) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch("/api/billing/state", {
          method: "POST", headers: { "Content-Type": "application/json" }, body, signal: controller.signal,
        });
        const result = await response.json();
        if (!response.ok || !Array.isArray(result.limits)) throw new Error();
        if (!controller.signal.aborted) setQuote({ body, products, limits: result.limits });
      } catch {
        if (!controller.signal.aborted) setQuote({ body, products, limits: [] });
      }
    }, 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [body, products]);
  if (quote?.body === body && quote.products === products) {
    requests.forEach(({ index }, i) => {
      const result = quote.limits[i];
      limits[index] = { restricted: true, valid: result?.valid === true, share: result?.share, unavailable: !result };
    });
  }
  return limits;
}
