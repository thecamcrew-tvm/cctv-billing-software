import { inventoryStatus } from "../lib/inventoryUnits.js";
import assert from "node:assert/strict";

export const products = "camCrewProducts";
export const movements = "camCrewStockMovements";
export const archive = "camCrewStockMovementArchive";
export const marker = "camCrewMaintenance/stock-opening-v1";

export function planStock(records) {
  const rows = collection => records.filter(r => r.path.split("/")[0] === collection && r.path.split("/").length === 2);
  const items = rows(products);
  const history = rows(movements);
  assert(items.length && history.length, "No inventory or movement records");
  assert(!records.some(r => r.path === marker || r.path.startsWith(archive + "/")), "Already archived");
  const balances = items.map(({ path, data: product }) => {
    const id = path.split("/")[1];
    const tracked = inventoryStatus(product) !== "Not tracked";
    const chain = history.filter(r => r.data.productId === id)
      .sort((a,b) => a.data.createdAt.toMillis() - b.data.createdAt.toMillis());
    let balance = 0;
    for (const {data: row} of chain) {
      assert(tracked && Number.isFinite(row.after) && row.before === balance &&
        Math.round(row.after * 1000) - Math.round(balance * 1000) === Math.round(row.change * 1000),
        "Broken movement chain for " + id);
      balance = row.after;
    }
    if (tracked) assert(balance === product.stock, "Stock mismatch for " + id);
    const links = records.filter(r => {
      if (r.path === path || chain.includes(r)) return false;
      const body = JSON.stringify(r.data);
      if (chain.some(m => r.path.startsWith(m.path + "/") || body.includes(m.path.split("/")[1]))) return true;
      if (r.path.startsWith("camCrewProductNumberRegistry/") ||
          (r.path.startsWith("camCrewAdminActivityLogs/") && /^products\./.test(r.data.action))) return false;
      return body.includes(id);
    }).map(r => r.path);
    const entry = chain[0]?.data;
    // Adjustment documents are also replay receipts. Never move them or split a product ledger.
    const reviewable = tracked && product.isActive === false && product.allocatedStock === 0 &&
      !links.length && chain.length === 1 && entry.type === "opening" && entry.reference === id &&
      entry.unit === product.unit && !entry.transactionId && !entry.idempotencyKey && !entry.fingerprint &&
      !entry.reason && !entry.remarks && !Object.keys(entry).some(k => /invoice|payment|order|request|purchaseId/i.test(k));
    return { id, name: product.name, number: product.number, before: product.stock, projected: product.stock,
      unit: tracked ? product.unit : null, links, reviewable,
      decision: reviewable ? "Hold until explicitly confirmed test" : "Preserve",
      history: chain.map(({path, data}) => ({id: path.split("/")[1], type: data.type, reason: data.reason,
        change: data.change, after: data.after, date: data.createdAt.toDate().toISOString()})) };
  });
  assert.equal(balances.flatMap(b => b.history).length, history.length, "Orphaned movements");
  return balances;
}

export function opening(product, productId, createdAt) {
  const { number, name, unit, customUnit = "", categoryId = "", category = "", stock } = product;
  return { productId, number, name, unit, customUnit, category, categoryId, type: "opening",
    before: 0, after: stock, change: stock, baseQuantity: stock, enteredQuantity: stock,
    enteredUnit: "base", selectedUnit: {unit, customUnit}, conversionFactor: 1,
    reference: productId, reason: "Opening balance", actorId: "stock-opening-v1", createdAt };
}

export function stageArchive(tx, db, records, ids, sha256, timestamp) {
  const allowed = planStock(records).filter(b => b.reviewable).map(b => b.history[0].id);
  assert(ids.length && ids.length <= 100 && new Set(ids).size === ids.length &&
    ids.every(id => allowed.includes(id) && /^[A-Za-z0-9]{20}$/.test(id)), "Invalid opening scope");
  const data = new Map(records.map(r => [r.path, r.data]));
  tx.create(db.doc(marker), {ids, sha256, createdAt:timestamp});
  for (const id of ids) {
    const path = movements + "/" + id;
    const original = data.get(path);
    const product = data.get(products + "/" + original.productId);
    tx.create(db.doc(archive + "/" + id), original);
    tx.create(db.doc(movements + "/baseline-" + id), opening(product, original.productId, timestamp));
    tx.delete(db.doc(path));
  }
}
