import { randomUUID, createHash } from "node:crypto";
import { SECTION_COLLECTIONS } from "./billingFirestoreModel.js";
import { SERVICE_REQUEST_COLLECTION } from "./serviceInvoice.js";

function reject(message, status = 409) {
  throw Object.assign(new Error(message), { status });
}

function contact({name, phone}) {
  const digits = String(phone || "").replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
  return digits && JSON.stringify([String(name || "").trim().toLowerCase().replace(/\s+/g, " "), digits]);
}

function normalize(value) {
  const result = { ...value, customerRevision: randomUUID() };
  for (const field of ["name", "phone", "email"]) {
    if (value[field] != null && typeof value[field] !== "string") reject("Invalid " + field, 400);
    result[field] = (value[field] || "").trim();
  }
  if (!result.name) reject("Customer name is required.", 400);
  if (result.phone && (!/^\+?[0-9 ()-]{7,20}$/.test(result.phone) ||
    !/^\d{7,15}$/.test(result.phone.replace(/\D/g, "")))) reject("Enter a valid phone number.", 400);
  if (result.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result.email)) reject("Enter a valid email address.", 400);
  return result;
}

async function checkReferences(tx, db, id) {
  const ids = [id];
  if (Number.isSafeInteger(Number(id)) && String(Number(id)) === id) ids.push(Number(id));
  for (const [collection, field] of [
    [SECTION_COLLECTIONS.invoices, "customerId"], [SECTION_COLLECTIONS.invoices, "customer.id"],
    [SECTION_COLLECTIONS.invoices, "customerSnapshot.id"], [SECTION_COLLECTIONS.invoices, "customerID"],
    [SERVICE_REQUEST_COLLECTION, "customerId"], ["camCrewInvoiceDrafts", "draft.customerId"],
  ]) {
    const matches = await tx.get(db.collection(collection).where(field, "in", ids).limit(1));
    if (!matches.empty) reject("Customer is linked to an invoice, draft or service request and cannot be deleted.");
  }
}

export async function saveCustomers(db, operations) {
  for (const op of operations) {
    if (op.type !== "delete" && String(op.value.id) !== op.id) reject("Customer ID cannot be changed.", 400);
  }
  const customers = db.collection(SECTION_COLLECTIONS.customers);
  const rows = operations.map(op => ({ ...op, ref: customers.doc(op.id),
    value: op.type === "delete" ? null : normalize(op.value) }));
  if (new Set(rows.map(row => row.id)).size !== rows.length) reject("Repeated customer ID.");
  return db.runTransaction(async tx => {
    const claims = new Map();
    for (const row of rows) {
      const previous = await tx.get(row.ref);
      if (row.type === "create") {
        if (previous.exists) reject("Customer already exists. Refresh and try again.");
      } else {
        if (!previous.exists) reject("Customer was deleted. Reopen the customer list.", 404);
        if ((previous.get("customerRevision") ?? null) !== (row.expectedRevision ?? null))
          reject("Customer changed. Reopen the latest record before editing.");
      }
      if (!row.value) await checkReferences(tx, db, row.id);
      else {
        const key = contact(row.value);
        if (!key || (previous.exists && key === contact(previous.data()))) continue;
        if (claims.has(key)) reject("Duplicate customer name and phone.");
        // Serialize matching creates even when the legacy collection is empty.
        const lock = db.collection("camCrewCustomerContacts").doc(createHash("sha256").update(key).digest("hex"));
        await tx.get(lock);
        claims.set(key, { lock, id: row.id });
      }
    }
    if (claims.size) {
      const existing = await tx.get(customers.select("name", "phone"));
      for (const doc of existing.docs) {
        if (claims.has(contact(doc.data()))) reject("A customer with this name and phone already exists. Select the existing customer.");
      }
    }
    for (const { lock } of claims.values()) tx.set(lock, { version: randomUUID() });
    for (const row of rows) {
      if (!row.value) tx.delete(row.ref);
      else if (row.type === "create") tx.create(row.ref, row.value);
      else tx.update(row.ref, row.value);
    }
    return { saved: rows.map(row => row.value).filter(Boolean) };
  });
}
