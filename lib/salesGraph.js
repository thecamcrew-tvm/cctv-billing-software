import { isExcluded } from "./financialSummary.js";

function getInvoiceDate(invoice) {
  const value = invoice?.date ?? invoice?.createdAt;
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value?.toDate === "function") {
    return value.toDate();
  }
  if (typeof value?.seconds === "number") {
    return new Date(value.seconds * 1000);
  }
  if (typeof value === "number") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const text = String(value).trim();
  const isoDate = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|T)/);
  if (isoDate && text.length === 10) {
    const date = new Date(+isoDate[1], +isoDate[2] - 1, +isoDate[3]);
    return date.getMonth() === +isoDate[2] - 1 && date.getDate() === +isoDate[3]
      ? date
      : null;
  }
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date;
}

function dayKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function createGraphData(invoices, range, now = new Date()) {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);

  if (range === "1 Year") {
    const beginning = new Date(today.getFullYear(), today.getMonth() - 11, 1);
    const buckets = Array.from({ length: 12 }, (_, index) => {
      const date = new Date(beginning.getFullYear(), beginning.getMonth() + index, 1);
      return {
        key: `${date.getFullYear()}-${date.getMonth()}`,
        date: date.toLocaleDateString("en-IN", { month: "short" }),
        sales: 0,
      };
    });
    const byKey = new Map(buckets.map((entry) => [entry.key, entry]));
    invoices.forEach((invoice) => {
      if (isExcluded(invoice)) return;
      const date = getInvoiceDate(invoice);
      if (!date || date < beginning || date > now) return;
      const item = byKey.get(`${date.getFullYear()}-${date.getMonth()}`);
      if (item) item.sales += (Number(invoice.total) || 0);
    });
    return buckets;
  }

  // Calendar-day buckets for 7/30 days; consecutive 7-day buckets for 3 months.
  const weekly = range === "3 Months";
  const count = weekly ? 13 : range === "7 Days" ? 7 : 30;
  const start = new Date(today);
  start.setDate(start.getDate() - (weekly ? 90 : count - 1));
  const buckets = Array.from({ length: count }, (_, index) => {
    const date = new Date(start);
    date.setDate(date.getDate() + (weekly ? index * 7 : index));
    return {
      date: weekly
        ? date.toLocaleDateString("en-IN", { day: "numeric", month: "short" })
        : date.toLocaleDateString("en-IN", { day: "numeric", month: "short" }),
      sales: 0,
      key: dayKey(date),
    };
  });
  const dailyIndex = new Map(buckets.map((entry, index) => [entry.key, index]));
  invoices.forEach((invoice) => {
    if (isExcluded(invoice)) return;
    const date = getInvoiceDate(invoice);
    if (!date || date < start || date > now) return;
    let index;
    if (weekly) {
      const invoiceDay = new Date(date.getFullYear(), date.getMonth(), date.getDate());
      index = Math.floor((invoiceDay - start) / 86400000 / 7);
    } else {
      index = dailyIndex.get(dayKey(date));
    }
    if (index >= 0 && index < buckets.length) {
      buckets[index].sales += (Number(invoice.total) || 0);
    }
  });
  return buckets;
}
