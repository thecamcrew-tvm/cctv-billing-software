import { createHash } from "node:crypto";
import { normalizedProductNumber } from "./inventoryUnits.js";

export const productNumberKey = number => createHash("sha256").update(number).digest("hex");

export function legacyProductNumber(value) {
  try { return normalizedProductNumber(value); } catch { return null; }
}

export function reconcileProductNumbers(products, claims) {
  const issues = [];
  const groups = new Map();
  const owners = new Map(products.map(product => [product.id, product]));
  const claimsById = new Map(claims.map(claim => [claim.id, claim]));
  const invalidProducts = new Set();
  const report = (kind, details, proposedAction) => issues.push({ kind, ...details, proposedAction });

  for (const { id, data } of products) {
    const number = data.number;
    const normalized = legacyProductNumber(number);
    const invalid = [];
    if (data.id !== undefined && data.id !== id) invalid.push("id");
    if (typeof data.name !== "string" || !data.name.trim()) invalid.push("name");
    for (const field of ["stock", "allocatedStock", "price", "salePrice", "purchasePrice"]) {
      const value = data[field];
      if (value == null || (value === "" && field !== "allocatedStock")) continue;
      if ((typeof value !== "number" && typeof value !== "string") || !String(value).trim() ||
        !Number.isFinite(Number(value)) || Number(value) < 0 ||
        (field === "allocatedStock" && !Number.isSafeInteger(value))) invalid.push(field);
    }
    if (invalid.length) {
      invalidProducts.add(id);
      report("invalid_record", { productId: id, fields: invalid }, "Verify the recorded fields against an approved source before assigning a claim.");
    }
    if (normalized === null) {
      const kind = number == null ? "missing_number" : typeof number === "string" && !number.trim() ? "empty_number" : "invalid_number";
      report(kind, { productId: id, ...(typeof number === "string" ? { number } : {}) }, "Confirm the original identifier or approve a unique replacement as text; preserve leading zeros and the document ID.");
      continue;
    }
    if (!groups.has(normalized)) groups.set(normalized, []);
    groups.get(normalized).push({ productId: id, number });
  }

  for (const { id, data } of claims) {
    if (typeof data.number !== "string" || legacyProductNumber(data.number) !== data.number || id !== productNumberKey(data.number) ||
      typeof data.productId !== "string" || !data.productId.trim() || data.productId.includes("/")) {
      report("invalid_claim", { claimId: id }, "Check the claim key, normalized number and owning document against the backup before approving repairs.");
      continue;
    }
    if (!owners.has(data.productId) || legacyProductNumber(owners.get(data.productId).data.number) !== data.number) {
      report("reserved_number", { claimId: id, normalized: data.number, productId: data.productId }, "Keep this reservation unless the business explicitly approves reassignment.");
    }
  }

  const proposedClaims = [];
  for (const [normalized, group] of groups) {
    const claimId = productNumberKey(normalized);
    const claim = claimsById.get(claimId)?.data;
    if (group.length > 1) {
      const originals = [...new Set(group.map(item => item.number))];
      report("duplicate_number", {
        normalized, products: group,
        exactDuplicate: originals.length !== group.length,
        caseVariant: new Set(originals.map(number => number.trim())).size > 1,
        whitespaceVariant: new Set(originals.map(number => number.toLowerCase())).size > 1 &&
          originals.some(number => number !== number.trim()),
      }, "Choose the one product that keeps this number and approve unique replacements for the others. Keep document IDs and invoice references.");
    }
    if (claim && (claim.number !== normalized || !group.some(product => product.productId === claim.productId))) {
      report("registry_conflict", { normalized, claimId, products: group, claimedProductId: claim.productId ?? null }, "Resolve ownership before any backfill. Do not overwrite the reservation.");
    }
    if (!claim && group.length === 1 && !invalidProducts.has(group[0].productId)) {
      proposedClaims.push({ id: claimId, number: normalized, productId: group[0].productId });
    }
  }

  const sort = rows => rows.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return { mode: "dry-run", productCount: products.length, registryCount: claims.length,
    issues: sort(issues), proposedClaims: sort(proposedClaims) };
}
