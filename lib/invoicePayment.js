export function recordedPayment(invoice) {
  for (const source of [invoice, invoice.paymentDetails, invoice.payment]) {
    for (const value of [source?.paidAmount, source?.amountPaid]) {
      if (value != null && String(value).trim() !== "") return value;
    }
  }
  return null;
}

function currencyPaise(value) {
  if (typeof value !== "number" && typeof value !== "string") return NaN;
  if (!/^\d+(?:\.\d+)?$/.test(String(value).trim())) return NaN;
  return Math.round(Number(value) * 100);
}

export function invoicePayment(invoice) {
  const total = currencyPaise(invoice.total);
  const valid = Number.isSafeInteger(total) && total >= 0;
  const amount = recordedPayment(invoice);
  const status = invoice.status || invoice.paymentDetails?.status || invoice.payment?.status;
  // Only status-only historical invoices need a fallback.
  const received = amount === null
    ? (/^(paid|completed|success)$/i.test(String(status).trim()) ? total : 0)
    : currencyPaise(amount);
  const paid = valid && Number.isSafeInteger(received) && received > 0 ? Math.min(received, total) : 0;
  const balance = valid ? total - paid : 0;
  const full = valid && balance === 0;
  return {
    paidAmount: paid / 100, balanceDue: balance / 100,
    terms: full ? "Paid in Full" : paid ? "Balance Due" : "Due on Receipt",
    status: full ? "Paid" : paid ? "Partially Paid" : "Pending",
  };
}

export function invoiceCustomerId(invoice) {
  return String(invoice.customerId ?? invoice.customerSnapshot?.id ?? invoice.customer?.id ?? invoice.customerID ?? "");
}
