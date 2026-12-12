import { createHash } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { NextResponse } from "next/server";
import { getBillingAdminContext } from "@/lib/billingServerAuth";
import { getBillingDb } from "@/lib/firebaseAdminBilling";
import { hasAdminPermission } from "@/lib/adminPermissions";
import { isServiceProduct } from "@/components/billingDiscountLimit";
import { stockHistoryQuery } from "@/lib/stockHistoryQuery";
import { baseQuantityMilli } from "@/lib/inventoryUnits";
import { invalidBilling, quantityMilli, unitSnapshot } from "@/lib/billingItems";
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
    const snapshot = await db.collection("camCrewProductCategories").orderBy("name").limit(200).get();
    return reply({ categories: snapshot.docs.map(doc => ({ id: doc.id, name: doc.get("name"), active: doc.get("active") })) });
  }
  if (!hasAdminPermission(actor, "inventory", "view")) return reply({ error: "Stock history permission required." }, 403);
  try {
    const collection = db.collection("camCrewStockMovements");
    let query = stockHistoryQuery(collection, params);
    if (params.get("cursor")) {
      assertValidRecordId(params.get("cursor"));
      const cursor = await collection.doc(params.get("cursor")).get();
      if (!cursor.exists) return reply({ error: "History cursor expired." }, 400);
      query = query.startAfter(cursor);
    }
    const result = await query.limit(31).get();
    const docs = result.docs.slice(0, 30);
    return reply({ movements: docs.map(doc => ({ ...doc.data(), id: doc.id, createdAt: doc.get("createdAt")?.toDate?.()?.toISOString() || null })),
      nextCursor: result.docs.length > 30 ? docs.at(-1).id : null });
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
    assertValidRecordId(body.productId);
    if (typeof body.token !== "string" || !/^[\w-]{8,100}$/.test(body.token) || !["stock_in", "stock_out"].includes(body.type)) {
      return reply({ error: "An adjustment identifier and direction are required." }, 400);
    }
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (!reason || reason.length > 300) return reply({ error: "A reason of up to 300 characters is required." }, 400);
    const ref = db.collection(SECTION_COLLECTIONS.products).doc(body.productId);
    const id = createHash("sha256").update(JSON.stringify([actor.id, body.token])).digest("hex");
    const record = db.collection("camCrewStockMovements").doc(id);
    await db.runTransaction(async tx => {
      const [snapshot, existing] = await Promise.all([tx.get(ref), tx.get(record)]);
      if (existing.exists) {
        if (existing.get("productId") !== ref.id || existing.get("reason") !== reason ||
          existing.get("type") !== body.type || existing.get("enteredUnit") !== body.unit ||
          existing.get("enteredQuantity") !== Number(body.quantity)) throw invalidBilling("Adjustment identifier has already been used.", 409);
        return;
      }
      const product = snapshot.data();
      if (!product || product.stock == null || product.stock === "" || isServiceProduct(product)) {
        throw invalidBilling("Choose a stock-tracked product.");
      }
      const base = unitSnapshot(product);
      if (!["base", "purchase"].includes(body.unit)) throw invalidBilling("Choose base or purchase units.");
      const enter = body.unit === "purchase" ? product.inventory?.purchase || base : base;
      const delta = baseQuantityMilli(body.quantity, enter, base.unit) * (body.type === "stock_out" ? -1 : 1);
      const before = quantityMilli(product.stock, base.unit, true);
      const after = before + delta;
      if (after < 0) throw invalidBilling("Insufficient stock for this adjustment.", 409);
      quantityMilli(after / 1000, base.unit, true);
      tx.update(ref, { stock: after / 1000 });
      tx.create(record, { productId: ref.id, number: product.number || "", name: product.name || "", unit: base.unit,
        before: before / 1000, after: after / 1000, change: delta / 1000, type: body.type,
        enteredQuantity: Number(body.quantity), enteredUnit: body.unit, conversionFactor: enter.factor || 1,
        reason, reference: typeof body.reference === "string" ? body.reference.slice(0, 160) : "",
        actorId: actor.id, idempotencyKey: id, createdAt: FieldValue.serverTimestamp() });
    });
    return reply({ success: true });
  } catch (error) { return reply({ error: error.status ? error.message : "Inventory operation failed." }, error.status || 503); }
}
