// Offline only. Input is a normalized list of candidate IDs for ONE series.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { seriesKey } from "../lib/invoiceNumbers.js";

const sources = ["invoices", "backups", "archives", "audit", "stock", "payments", "services", "documents", "reservations"];

export function reviewSeries({ prefix, year, evidence, previousHigh }) {
  if (!prefix || typeof prefix !== "string" || prefix.trim() !== prefix || /[\/\\]/.test(prefix) ||
      typeof year !== "string" || !/^\d{4}$/.test(year)) throw new Error("Invalid invoice series");
  if (previousHigh != null && (!Number.isSafeInteger(previousHigh) || previousHigh < 24)) throw new Error("Invalid prior counter");
  let observed = null;
  const missing = [], invalid = [], counts = {};
  const start = prefix + "-" + year + "-";
  for (const key of sources) {
    const ids = evidence?.[key];
    if (!Array.isArray(ids)) {
      missing.push(key);
      continue;
    }
    counts[key] = ids.length;
    ids.forEach((id, index) => {
      const suffix = typeof id === "string" && id.startsWith(start) ? id.slice(start.length) : "";
      if (!/^\d+$/.test(suffix) || !Number.isSafeInteger(Number(suffix))) invalid.push({ key, index });
      else observed = Math.max(observed ?? 0, Number(suffix));
    });
  }
  const lowerBound = Math.max(24, observed ?? 0, previousHigh ?? 0);
  return { prefix, year, key: seriesKey(prefix, year), observed, lowerBound,
    counts, missing, invalid, ownerReviewRequired: true, writes: 0 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(reviewSeries(JSON.parse(readFileSync(process.argv[2], "utf8").replace(/^\uFEFF/, ""))), null, 2));
}
