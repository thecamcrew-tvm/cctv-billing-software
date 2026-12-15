import { BILLING_PAYMENT_METHODS } from "./smartBilling.js";

const status = invoice => String(invoice.status || invoice.paymentDetails?.status || invoice.payment?.status || "").trim().toLowerCase();
export const isPending = invoice => ["pending", "unpaid"].includes(status(invoice));
export const isExcluded = invoice => !isPending(invoice) && status(invoice) !== "paid";

export function paymentCategory(method) {
  const label = String(method || "").trim().toLowerCase();
  if (["gpay", "phonepe", "paytm"].includes(label)) return "UPI";
  if (["neft", "imps", "rtgs"].includes(label)) return "Bank Transfer";
  return BILLING_PAYMENT_METHODS.find(name => name.toLowerCase() === label) || "Unspecified";
}

export function financialSummary(invoices) {
  const paid = [], pending = [], review = [];
  const methods = new Map([...BILLING_PAYMENT_METHODS, "Unspecified"].map(name => [name, {name, count: 0, paise: 0}]));
  let collected = 0, outstanding = 0;
  for (const invoice of invoices) {
    const amount = Math.round(Number(invoice.total) * 100);
    if (!Number.isSafeInteger(amount) || invoice.total == null || isExcluded(invoice)) {
      if (status(invoice) !== "draft") review.push(invoice.id);
      continue;
    }
    if (isPending(invoice)) {
      pending.push(invoice);
      outstanding += amount;
    } else {
      paid.push(invoice);
      collected += amount;
      const method = methods.get(paymentCategory(invoice.method || invoice.paymentDetails?.method || invoice.payment?.method));
      method.count++;
      method.paise += amount;
      if (method.name === "Unspecified") review.push(invoice.id);
    }
  }
  return { paid, pending, review, collected: collected / 100, outstanding: outstanding / 100,
    billed: (collected + outstanding) / 100,
    methods: [...methods.values()].map(({name, count, paise}) => ({name, count, value: paise / 100})) };
}
