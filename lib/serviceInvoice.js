export const SERVICE_REQUEST_COLLECTION = "billingClientRequests";

export function validServiceInvoiceId(id) {
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(id);
}

export function serviceInvoiceEligible(request) {
  return Boolean(request && !request.deletingAt && !request.billingInvoiceId &&
    ["in_progress", "completed"].includes(request.status));
}

export function serviceDraftKey(id) {
  return `service:${id}`;
}

export function billingStatusLabel(request, invoice) {
  if (request.billingState === "draft") return "Draft Created";
  if (request.billingState !== "invoice") return "Not Billed";
  if (!invoice) return "Invoiced";
  const status = String(invoice.status || "").toLowerCase();
  if (status === "paid") return "Paid";
  if (["cancelled", "canceled", "credited"].includes(status)) return status === "credited" ? "Credited" : "Cancelled";
  if (status === "partially paid") return "Partially Paid";
  return "Invoiced";
}

export function matchServiceCustomer(request, customers) {
  const linked = customers.find((customer) => String(customer.id) === request.customerId);
  if (linked) return linked;
  const normalizePhone = (phone) => String(phone ?? "").replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
  const phone = normalizePhone(request.phone);
  const candidates = phone.length >= 8 ? customers.filter((customer) => normalizePhone(customer.phone) === phone) : [];
  return candidates.length === 1 ? candidates[0] : null;
}
