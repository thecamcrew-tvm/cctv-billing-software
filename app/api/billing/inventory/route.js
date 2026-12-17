import { createHash } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { NextResponse } from "next/server";
import { getBillingAdminContext } from "@/lib/billingServerAuth";
import { getBillingDb } from "@/lib/firebaseAdminBilling";
import { hasAdminPermission } from "@/lib/adminPermissions";
import { movementMatcher } from "@/lib/inventoryFilters";
import { stockHistoryQuery } from "@/lib/stockHistoryQuery";
import { stockAdjustment, stockReasons } from "@/lib/inventoryUnits";
import { invalidBilling } from "@/lib/billingItems";
import { SECTION_COLLECTIONS, assertValidRecordId } from "@/lib/billingFirestoreModel";

export const runtime = "nodejs";

const reply = (body, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function GET(request) {
  const actor = await getBillingAdminContext(request);
  if (!actor) return reply({ error: "Login required." }, 401);
  const db = getBillingDb();
  const params = new URL(request.url).searchParams;
  if (params.get("view") !== "history") {
    if (!hasAdminPermission(actor, "products", "view") && !hasAdminPermission(actor, "products", "create")) return reply({ error: "Product permission required." }, 403);
    const snapshot = await db.collection("camCrewProductCategories").orderBy("name").get();
    return reply({ categories: snapshot.docs.map(doc => ({ id: doc.id, name: doc.get("name"), active: doc.get("active") })) });
  }
  if (!hasAdminPermission(actor, "inventory", "view")) return reply({ error: "Stock history permission required." }, 403);
  try {
    const exporting = params.get("export") === "1";
    if (exporting && !hasAdminPermission(actor, "reports", "export")) {
      return reply({ error: "Export permission required." }, 403);
    }
    const collection = db.collection("camCrewStockMovements");
    let query = stockHistoryQuery(collection, params);
    if (params.get("cursor")) {
      assertValidRecordId(params.get("cursor"));
      const cursor = await collection.doc(params.get("cursor")).get();
      if (!cursor.exists) return reply({ error: "History cursor expired." }, 400);
      query = query.startAfter(cursor);
    }
    const [catalogue, master] = await Promise.all([
      db.collection(SECTION_COLLECTIONS.products).select("categoryId", "category", "name", "number").get(),
      db.collection("camCrewProductCategories").select("name", "active").get(),
    ]);
    const records = result => result.docs.map(doc => ({ ...doc.data(), id: doc.id }));
    const match = movementMatcher(records(master), records(catalogue), params);
    const pageSize = exporting ? 250 : 30;
    const first = !exporting && !params.get("cursor");
    const filtered = params.get("category") || params.get("search")?.trim();
    const movements = [];
    let total = 0;
    let nextCursor = null;
    // Count the whole filtered set once. Firestore cannot aggregate a text
    // search or a category joined from legacy products, so stream those rows.
    const scanAll = first && filtered;
    const page = filtered ? query : query.limit(pageSize + 1);
    for await (const doc of page.stream()) {
      const item = match({ ...doc.data(), id: doc.id });
      if (!item) continue;
      total++;
      if (movements.length < pageSize) {
        movements.push({ ...item, createdAt: item.createdAt?.toDate?.()?.toISOString() || null });
      } else {
        nextCursor = movements.at(-1).id;
        if (!scanAll) break;
      }
    }
    if (first && !filtered && nextCursor) total = (await query.count().get()).data().count;
    return reply({ movements, nextCursor, ...(first ? { total } : {}) });
  } catch (error) { return reply({ error: error.status ? error.message : "Stock history is unavailable." }, error.status || 503); }
}

export async function POST(request) {
  const actor = await getBillingAdminContext(request);
  if (!actor) return reply({ error: "Login required." }, 401);
  const body = await request.json().catch(() => null);
  if (!body) return reply({ error: "Invalid inventory request." }, 400);
  const db = getBillingDb();
  try {
    if (body.action === "category") {
      if (!hasAdminPermission(actor, "inventory", "categories")) return reply({ error: "Category permission required." }, 403);
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name || name.length > 100) return reply({ error: "Enter a category name of up to 100 characters." }, 400);
      const normalizedName = name.toLowerCase();
      const collection = db.collection("camCrewProductCategories");
      const hash = createHash("sha256").update(normalizedName).digest("hex");
      if (body.id) assertValidRecordId(body.id);
      const ref = collection.doc(body.id || hash);
      const registry = db.collection("camCrewCategoryNameRegistry").doc(hash);
      await db.runTransaction(async tx => {
        const [prior, claim] = await Promise.all([tx.get(ref), tx.get(registry)]);
        if (body.id && !prior.exists) throw invalidBilling("Category not found.", 404);
        if (!body.id && prior.exists || claim.exists && claim.get("categoryId") !== ref.id) throw invalidBilling("This category already exists.", 409);
        tx.set(registry, { categoryId: ref.id });
        tx.set(ref, { name, normalizedName, active: body.active !== false,
          updatedAt: FieldValue.serverTimestamp(), updatedBy: actor.id,
          ...(prior.exists ? {} : { createdAt: FieldValue.serverTimestamp(), createdBy: actor.id }) }, { merge: true });
      });
      return reply({ success: true });
    }
    if (body.action !== "adjust") return reply({ error: "Unknown inventory action." }, 400);
    if (!hasAdminPermission(actor, "inventory", "adjust")) return reply({ error: "Stock adjustment permission required." }, 403);
    const entries = body.entries === undefined ? [body] : body.entries;
    if (!Array.isArray(entries) || !entries.length || entries.length > 100 ||
        typeof body.token !== "string" || !/^[\w-]{8,100}$/.test(body.token)) {
      throw invalidBilling("Supply a transaction ID and 1 to 100 adjustments.");
    }
    const ids = new Set();
    for (const entry of entries) {
      try { assertValidRecordId(entry?.productId); }
      catch { throw invalidBilling("Choose a valid product."); }
      if (ids.has(entry.productId)) throw invalidBilling("Select each product only once.");
      ids.add(entry.productId);
      if (typeof entry.reason !== "string" || !entry.reason.trim() || entry.reason.length > 300 ||
          (body.entries && !stockReasons.includes(entry.reason))) throw invalidBilling("Choose a valid reason.");
      if (entry.remarks != null && (typeof entry.remarks !== "string" || entry.remarks.length > 500)) {
        throw invalidBilling("Remarks must be at most 500 characters.");
      }
    }
    const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
    const transactionId = hash([actor.id, body.token]);
    const fingerprint = hash(entries);
    const movements = db.collection("camCrewStockMovements");
    // The first immutable movement doubles as the receipt for the whole atomic request.
    const receipt = movements.doc(transactionId);
    await db.runTransaction(async tx => {
      const prior = await tx.get(receipt);
      if (prior.exists) {
        if (prior.get("fingerprint") !== fingerprint) throw invalidBilling("Adjustment identifier has already been used.", 409);
        return;
      }
      const refs = entries.map(entry => db.collection(SECTION_COLLECTIONS.products).doc(entry.productId));
      const snapshots = await Promise.all(refs.map(ref => tx.get(ref)));
      const changes = entries.map((entry, index) => {
        const product = snapshots[index].data();
        try {
          const change = stockAdjustment(product, entry);
          if (body.entries && (entry.factor !== change.conversionFactor ||
              entry.baseUnit !== change.unit || entry.baseCustomUnit !== change.customUnit ||
              entry.selectedUnit !== change.selectedUnit.unit || entry.selectedCustomUnit !== change.selectedUnit.customUnit)) {
            throw invalidBilling("Unit configuration changed. Refresh and review.", 409);
          }
          return change;
        } catch (error) {
          throw invalidBilling((product?.number || entry.productId) + " — " + error.message, error.status || 400);
        }
      });
      entries.forEach((entry, index) => {
        const product = snapshots[index].data();
        const record = index ? movements.doc(hash([transactionId, index])) : receipt;
        tx.update(refs[index], { stock: changes[index].after });
        tx.create(record, {
          categoryId: product.categoryId || "", category: product.category || "",
          productId: entry.productId, number: product.number || "", name: product.name || "",
          ...changes[index], type: entry.type, reason: entry.reason.trim(), remarks: entry.remarks?.trim() || "",
          reference: typeof entry.reference === "string" ? entry.reference.slice(0, 160) : transactionId,
          transactionId, fingerprint, idempotencyKey: record.id, actorId: actor.id, actorName: actor.name || "",
          createdAt: FieldValue.serverTimestamp(),
        });
      });
    });
    return reply({ success: true, transactionId });
  } catch (error) { return reply({ error: error.status ? error.message : "Inventory operation failed." }, error.status || 503); }
}
