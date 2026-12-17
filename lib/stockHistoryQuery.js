import { FieldPath } from "firebase-admin/firestore";
import { invalidBilling } from "./billingItems.js";

const movementTypes = new Set(["opening", "stock_in", "stock_out", "correction", "invoice_sale", "invoice_edit", "invoice_restore"]);

function historyDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw invalidBilling("Select a valid inventory history date.");
  const noon = new Date(value + "T12:00:00+05:30");
  if (!Number.isFinite(noon.getTime()) || noon.toISOString().slice(0, 10) !== value) throw invalidBilling("Select a valid inventory history date.");
  return new Date(value + "T00:00:00+05:30");
}

export function stockHistoryQuery(collection, params) {
  let query = collection.orderBy("createdAt", "desc").orderBy(FieldPath.documentId(), "desc");
  const product = params.get("product");
  const type = params.get("type");
  const from = params.get("from") ? historyDate(params.get("from")) : null;
  const through = params.get("to") ? historyDate(params.get("to")) : null;
  if (from && through && from > through) throw invalidBilling("The start date must be on or before the end date.");
  if (product) {
    if (product.length > 180 || product === "." || product === ".." || /[\\/]/.test(product) || !product.trim()) {
      throw invalidBilling("Invalid product identifier.");
    }
    query = query.where("productId", "==", product);
  }
  if (type) {
    if (!movementTypes.has(type)) throw invalidBilling("Select a valid movement type.");
    query = query.where("type", "==", type);
  }
  if (from) query = query.where("createdAt", ">=", from);
  if (through) query = query.where("createdAt", "<", new Date(through.getTime() + 86400000));
  return query;
}
