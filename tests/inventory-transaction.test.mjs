import { SERIES, seriesKey } from "../lib/invoiceNumbers.js";
import test from "node:test";
import assert from "node:assert/strict";
import * as modules from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

test("real writer allocates mixed units atomically using a mock Firestore transaction", { skip: !modules.registerHooks }, async () => {
  const hook = modules.registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "next/server") return next("next/server.js", context);
      if (specifier === "@/lib/billingServerAuth") return { url: "data:text/javascript,export const getBillingAdminContext = request => request.actor", shortCircuit: true };
      if (specifier === "@/lib/firebaseAdminBilling") return { url: "data:text/javascript,let db;export const setDb = value => db=value;export const getBillingDb = () => db", shortCircuit: true };
      if (specifier === "server-only") return { url: "data:text/javascript,export{}", shortCircuit: true };
      if (specifier.startsWith("@/")) return next(pathToFileURL(resolve(specifier.slice(2) + ".js")).href, context);
      return next(specifier, context);
    },
  });
  try {
    const { saveBillingRecords } = await import("../lib/billingRecordWrites.js");
    const docs = new Map([["camCrewCustomers/c1", { name: "Fixture customer" }]]);
    const snapshot = (path) => ({ id: path.split("/").at(-1), exists: docs.has(path), data: () => docs.get(path), get: (key) => docs.get(path)?.[key] });
    const counter = SERIES + "/" + seriesKey("INV", "2026");
    docs.set(counter, { prefix: "INV", year: "2026", high: 24 });
    docs.set(counter + "/issued/24", { number: 24 });
    let head = Promise.resolve(), auto = 0;
    const db = {
      collection: (name) => ({ doc: (id = "auto-" + ++auto) => ({ id, path: name + "/" + id }), select: () => ({ query: name }), orderBy: () => ({ limit: () => ({ latest: name }) }) }),
      runTransaction(fn) {
        const job = head.then(async () => {
          const writes = new Map();
          const tx = {
            get: async (ref) => {
              assert.equal(writes.size, 0, "read before writes");
              if (ref.latest) return { docs: [...docs.keys()].filter(path => path.startsWith(ref.latest + "/"))
                .map(snapshot).sort((a,b) => b.data().number - a.data().number).slice(0, 1) };
              return ref.query ? { docs: [...docs.keys()].filter(path => path.startsWith(ref.query + "/")).map(snapshot) } : snapshot(ref.path);
            },
            set: (ref, value) => writes.set(ref.path, value),
            create: (ref, value) => {
              if (docs.has(ref.path) || writes.has(ref.path)) throw new Error("Already exists.");
              writes.set(ref.path, value);
            },
            update: (ref, value) => writes.set(ref.path, { ...docs.get(ref.path), ...value }),
            delete: (ref) => writes.set(ref.path, null),
          };
          const result = await fn(tx);
          for (const [path, value] of writes) value === null ? docs.delete(path) : docs.set(path, value);
          return result;
        });
        head = job.catch(() => {});
        return job;
      },
    };
    const { saveCustomers } = await import("../lib/customerWrites.js");
    const customer = { type: "create", id: "c2", value: { id: "c2", name: "New customer" } };
    const createdCustomer = (await saveCustomers(db, [customer])).saved[0];
    await assert.rejects(saveCustomers(db, [customer]), /already exists/);
    const rename = { type: "set", id: "c2", expectedRevision: createdCustomer.customerRevision,
      value: { ...createdCustomer, name: "Updated customer" } };
    await assert.rejects(saveCustomers(db, [{ ...rename, value: { ...rename.value, id: "c1" } }]), /cannot be changed/);
    assert.equal((await saveCustomers(db, [rename])).saved[0].id, "c2");

    const actor = { role: "superadmin", id: "admin" };
    const createProduct = (id, number) => ({ type: "create", id, value: {
      id, number, name: "Fixture cable", unit: "m", hsnSac: "001234", price: 30, purchasePrice: 6100, openingStock: 2, openingUnit: "purchase",
      inventory: { minimumStock: 50, purchase: { unit: "roll", factor: 305 }, defaultId: "meter",
        sellingUnits: [{ id: "meter", unit: "m", factor: 1, rate: 30 }, { id: "roll", unit: "roll", factor: 305, rate: 8500 }] },
    } });
    const createInvoice = (id, tuples) => ({ type: "create", id, value: { id, customerId: "c1", date: "2026-12-12",
      status: "Pending", method: "", items: tuples.map(([sellingUnitId, unit, qty, price]) => ({
        productId: "cable", name: "Fixture cable", hsnSac: "001234", sellingUnitId, unit, qty, price, discount: 0,
      })) } });
    const productPath = "camCrewProducts/cable";
    const competing = await Promise.allSettled([
      saveBillingRecords(db, "products", [createProduct("cable", " C-001 ")], true, null, actor),
      saveBillingRecords(db, "products", [createProduct("other", "c-001")], true, null, actor),
    ]);
    assert.deepEqual(competing.map(item => item.status), ["fulfilled", "rejected"]);
    assert.equal(docs.get(productPath).stock, 610);
    await assert.rejects(saveBillingRecords(db, "products", [{ type: "delete", id: "cable" }], true, null, actor), /Retain this inventory product/);
    const initial = docs.get(productPath);
    const editProduct = value => saveBillingRecords(db, "products", [{ type: "set", id: "cable", expectedStock: 610, value }], true, null, actor);
    await assert.rejects(editProduct({ ...initial, productType: "service" }), /converted to a service/);
    await assert.rejects(editProduct({ ...initial, unit: "ft" }), /base unit/);
    const belowCost = createProduct("cheap", "TOO-CHEAP");
    belowCost.value.inventory.sellingUnits[0].rate = 19.99;
    await assert.rejects(saveBillingRecords(db, "products", [belowCost], true, null, actor), /Sale price/);
    assert.equal(docs.has("camCrewProducts/cheap"), false);
    for (const role of ["superadmin", "admin"]) {
      const excessive = createInvoice("INV-EXCESS", [["meter", "m", 2.5, 30]]);
      Object.assign(excessive.value.items[0], { discount: 25.01, purchasePrice: 0, isService: true,
        purchaseBasis: { paise: 0, saleMilli: 1, purchaseMilli: 1 } });
      await assert.rejects(saveBillingRecords(db, "invoices", [excessive], true, null, { ...actor, role }), /maximum allowed/);
      const wrongRate = createInvoice("INV-TAMPER", [["meter", "m", 12, 1]]);
      await assert.rejects(saveBillingRecords(db, "invoices", [wrongRate], true, null, { ...actor, role }),
        error => error.status === 409 && error.rateChange.current === 30 && error.rateChange.previous === 1);
      const wrongConversion = createInvoice("INV-FACTOR", [["roll", "roll", 1, 8500]]);
      wrongConversion.value.items[0].conversionFactor = 1;
      await assert.rejects(saveBillingRecords(db, "invoices", [wrongConversion], true, null, { ...actor, role }), /conversion changed/);
    }
    const custom = createInvoice("INV-CUSTOM", [["meter", "m", 1, 30]]);
    Object.assign(custom.value.items[0], { productId: "", number: "", sellingUnitId: "" });
    await assert.rejects(saveBillingRecords(db, "invoices", [custom], true, null, actor), /catalogue product or service/);
    await assert.rejects(saveBillingRecords(db, "invoices", [createInvoice("INV-FRACTION", [["roll", "roll", 1.5, 8500]])], true, null, actor), /Quantity/);
    assert.equal(docs.get(productPath).stock, 610);

    const invoice = createInvoice("INV-MIXED", [["meter", "m", 15.5, 30], ["roll", "roll", 1, 8500]]);
    const result = await saveBillingRecords(db, "invoices", [invoice], true, null, actor);
    assert.equal(result.saved[0].id, "INV-2026-025");
    const issuedId = result.saved[0].id;
    assert.equal(result.saved[0].total, 8965);
    assert.equal(result.saved[0].billMetadata.terms, "Due on Receipt");
    const paymentRow = { ...result.saved[0], id: "INV-PAYMENT" };
    docs.set("camCrewInvoices/INV-PAYMENT", paymentRow);
    const pay = (row, changes) => saveBillingRecords(db, "invoices", [{
      type: "set", id: row.id, value: { ...row, method: "Cash", ...changes },
    }], false, null, actor);
    await assert.rejects(pay(paymentRow, { customerId: "other" }), /customer ID/);
    await assert.rejects(pay(paymentRow, { paidAmount: 8965.01 }), /exceeds/);
    await assert.rejects(pay(paymentRow, { paidAmount: -1 }), /non-negative/);
    const partial = (await pay(paymentRow, { status: "Paid", paidAmount: 500 })).saved[0];
    assert.equal(partial.billMetadata.terms, "Balance Due");
    assert.equal(partial.status, "Partially Paid");
    const settled = (await pay(partial, { paidAmount: 8965 })).saved[0];
    assert.equal(settled.billMetadata.terms, "Paid in Full");
    assert.equal(settled.customerId, "c1");
    assert.deepEqual(result.saved[0].items.map(line => line.conversionFactor), [1, 305]);
    assert.equal(docs.get(productPath).stock, 289.5);
    assert.deepEqual(result.saved[0].inventoryAllocations, [{ id: "cable", quantity: 320500 }]);
    const size = docs.size;
    await assert.rejects(saveBillingRecords(db, "invoices", [createInvoice("INV-OVER", [["roll", "roll", 1, 8500]])], true, null, actor), /Insufficient stock/);
    await assert.rejects(saveBillingRecords(db, "invoices", [invoice], true, null, actor), /already exists/);
    assert.equal(docs.get(productPath).stock, 289.5);
    assert.equal(docs.size, size);
    const historyBefore = [...docs.entries()].filter(([key]) => key.startsWith("camCrewStockMovements/"));
    const current = docs.get(productPath);
    docs.set(productPath, { ...current, internalCode: "retain" });
    const revised = { ...current, price: 35, salePrice: 35, purchasePrice: 6000, inventory: {
      ...current.inventory, sellingUnits: [
        { ...current.inventory.sellingUnits[0], rate: 35 }, current.inventory.sellingUnits[1],
        { id: "coil", unit: "coil", factor: 100, rate: 3000 },
      ],
    } };
    await saveBillingRecords(db, "products", [{ type: "set", id: "cable", value: revised, expectedStock: 289.5 }], true, null, actor);
    assert.equal(docs.get(productPath).internalCode, "retain");
    assert.equal(docs.get(productPath).purchasePrice, 6000);
    assert.deepEqual(docs.get(productPath).inventory.sellingUnits.map(row => row.id), ["meter", "roll", "coil"]);
    const status = type => saveBillingRecords(db, "products", [{ type, id: "cable" }], true, null, actor);
    await status("archive");
    assert.equal(docs.get(productPath).isActive, false);
    await assert.rejects(saveBillingRecords(db, "invoices", [createInvoice("ARCHIVED", [["meter", "m", 1, 35]])], true, null, actor), /archived/);
    await status("restore");
    assert.equal(docs.get(productPath).isActive, true);
    assert.equal(docs.get(productPath).stock, 289.5);
    assert.deepEqual([...docs.entries()].filter(([key]) => key.startsWith("camCrewStockMovements/")), historyBefore);
    assert.deepEqual(docs.get("camCrewInvoices/INV-2026-025"), result.saved[0]);
    await saveBillingRecords(db, "products", [{ type: "set", id: "cable", expectedStock: 289.5,
      value: { ...revised, purchasePrice: current.purchasePrice } }], true, null, actor);
    const saved = result.saved[0];
    const forged = { ...saved, items: saved.items.map((line, index) => index ? line : { ...line, price: 29 }) };
    await assert.rejects(saveBillingRecords(db, "invoices", [{ type: "set", id: saved.id, value: forged }], true, null, actor), /saved invoice rate/);
    const stale = createInvoice("INV-DRAFT-RATE", [["meter", "m", 12.75, 30]]);
    await assert.rejects(saveBillingRecords(db, "invoices", [stale], true, null, actor),
      error => error.status === 409 && error.rateChange.current === 35);
    const updated = { ...result.saved[0], items: result.saved[0].items.map((line, index) => index ? line : { ...line, qty: 20.5 }) };
    await saveBillingRecords(db, "invoices", [{ type: "set", id: issuedId, value: updated }], true, null, actor);
    assert.equal(docs.get(productPath).stock, 284.5);
    assert.deepEqual([...docs.values()].filter(row => row.before !== undefined).map(row => row.change), [610, -320.5, -5]);
    assert.equal(docs.get("camCrewInvoices/INV-2026-025").items[0].price, 30);
    stale.value.items[0].price = 35;
    const repriced = await saveBillingRecords(db, "invoices", [stale], true, null, actor);
    assert.equal(repriced.saved[0].total, 446.25);

    docs.set("camCrewProducts/installation", { number: "S-01", name: "Installation", unit: "service", price: 500, productType: "service" });
    const service = createInvoice("INV-SERVICE", [["", "service", 1, 500]]);
    Object.assign(service.value.items[0], { productId: "installation", hsnSac: "" });
    const confirmed = await saveBillingRecords(db, "invoices", [service], true, null, actor);
    assert.equal(confirmed.saved[0].total, 500);
    assert.deepEqual(confirmed.saved[0].inventoryAllocations, []);
    assert.equal(docs.get("camCrewProducts/installation").stock, undefined);
    for (const count of [1, 10, 25, 50, 100]) {
      const many = createInvoice("INV-ROWS-" + count, []);
      many.value.items = Array.from({ length: count }, () => ({ ...service.value.items[0] }));
      const result = await saveBillingRecords(db, "invoices", [many], true, null, actor);
      assert.equal(result.saved[0].total, count * 500);
      assert.equal(new Set(result.saved[0].items.map(line => line.lineId)).size, count);
    }
    const competingSales = await Promise.allSettled(["A", "B"].map(id => saveBillingRecords(db, "invoices",
      [createInvoice("INV-RACE-" + id, [["meter", "m", 200, 35]])], true, null, actor)));
    assert.equal(competingSales.filter(result => result.status === "fulfilled").length, 1);
    assert.equal(docs.get(productPath).stock, 71.75);

    const serviceRef = db.collection("billingClientRequests").doc("SR-1");
    const draftRef = db.collection("camCrewInvoiceDrafts").doc("service:SR-1");
    docs.set(serviceRef.path, { status: "completed", customerId: "c1", reference: "SR-1" });
    docs.set(draftRef.path, { revision: 4, draft: { items: stale.value.items } });
    const draft = { serviceRef, ref: draftRef, revision: 4, actor };
    const linked = createInvoice("INV-LINKED", [["meter", "m", 12, 35]]);
    linked.value.items.push(service.value.items[0]);
    const linkedResult = await saveBillingRecords(db, "invoices", [linked], true, draft, actor);
    assert.equal(linkedResult.saved[0].serviceRequestId, "SR-1");
    assert.equal(linkedResult.saved[0].total, 920);
    assert.equal(docs.get(serviceRef.path).billingInvoiceId, linkedResult.saved[0].id);
    assert.equal(docs.get(draftRef.path).revision, 5);
    assert.equal(docs.get(draftRef.path).draft, null);
    assert.equal(docs.get(productPath).stock, 59.75);
    await assert.rejects(saveBillingRecords(db, "invoices", [linked], true, draft, actor), /already has an invoice/);
    assert.equal(docs.get(productPath).stock, 59.75);
    await assert.rejects(saveBillingRecords(db, "invoices", [{ type: "delete", id: linkedResult.saved[0].id }], true, null, actor), /Linked service invoices/);
    const product = docs.get(productPath);
    docs.set(productPath, { ...product, inventory: { ...product.inventory,
      sellingUnits: product.inventory.sellingUnits.map(option => option.id === "roll" ? { ...option, factor: 350 } : option),
    } });
    const deletion = { type: "delete", id: issuedId, value: { inventoryAllocations: [{ id: "cable", quantity: 999 }] } };
    await saveBillingRecords(db, "invoices", [deletion], true, null, actor);
    assert.equal(docs.has("camCrewInvoices/" + issuedId), false);
    assert.equal(docs.get(productPath).stock, 385.25);
    await saveBillingRecords(db, "invoices", [deletion], true, null, actor);
    assert.equal(docs.get(productPath).stock, 385.25);
    assert.deepEqual([...docs.values()].filter(row => row.type === "invoice_restore").map(row => [row.reference, row.change]), [[issuedId, 325.5]]);
    docs.set("camCrewProducts/unnumbered", { id: "unnumbered", name: "Legacy item", price: 90, stock: 0, unit: "nos" });
    await saveBillingRecords(db, "products", [{ type: "set", id: "unnumbered", expectedStock: 0,
      value: { ...docs.get("camCrewProducts/unnumbered"), number: "00047" } }], true, null, actor);
    assert.equal(docs.get("camCrewProducts/unnumbered").number, "00047");
    assert.equal(docs.get("camCrewProducts/unnumbered").stock, 0);
    await assert.rejects(saveBillingRecords(db, "products", [createProduct("legacy-conflict", " 00047 ")], true, null, actor), /already exists/);

    const archive = { id: "old-custom", date: "2020-04-05", customerId: "c1", customerName: "Original",
      status: "Pending", method: "", total: 875, items: [{ name: "One-off labour", unit: "service",
        qty: 1, price: 875, discount: 0, amount: 875, hsnSac: "" }] };
    docs.set("camCrewInvoices/old-custom", archive);
    const replay = await saveBillingRecords(db, "invoices", [{ type: "set", id: archive.id,
      value: { ...archive, customerName: "Updated party", items: archive.items.map(item => ({ ...item, lineId: "legacy-0" })) } }], true, null, actor);
    assert.equal(replay.saved[0].total, 875);
    assert.equal(replay.saved[0].items[0].price, 875);
    assert.equal(replay.saved[0].inventoryAllocations, null);

    // Exercise the inventory endpoint against the same products and transaction queue.
    const { setDb } = await import("@/lib/firebaseAdminBilling");
    setDb(db);
    db.getAll = async (...refs) => refs.map(ref => snapshot(ref.path));
    const { POST: billing } = await import("../app/api/billing/state/route.js");
    const restricted = { id: "billing", role: "admin", permissions: { newInvoice: { create: true } } };
    const denied = await billing({ actor: restricted, json: async () => ({ section: "products", operations: [{ type: "archive", id: "cable" }] }) });
    assert.equal(denied.status, 403);
    assert.equal(docs.get(productPath).isActive, true);
    const quote = user => billing({ actor: user, json: async () => ({ section: "discountLimits",
      lines: [{ productId: "cable", qty: 2, price: 35, sellingUnitId: "meter" }] }) });
    assert.equal((await quote({ role: "admin" })).status, 403);
    const response = await quote(restricted);
    assert.deepEqual(await response.json(), { limits: [{ valid: true, share: 0 }] });
    for (const [discount, overallPaise, expected] of [[10, 1000, 1000], [10, 2001, null], [31, 0, null]]) {
      const check = await billing({ actor: restricted, json: async () => ({ section: "discountLimits", overallPaise,
        lines: [{ productId: "cable", qty: 2, price: 35, sellingUnitId: "meter", discount }] }) });
      assert.deepEqual(await check.json(), { limits: [{ valid: discount <= 30, share: expected }] });
    }
    const serviceProduct = { id: "work", name: "Installation", number: "S01", productType: "service",
      unit: "job", price: 1500, salePrice: 1500, purchasePrice: null };
    const serviceInvoice = createInvoice("LABOUR", [[undefined, "job", 2, 1500]]);
    Object.assign(serviceInvoice.value.items[0], { productId: "work", hsnSac: "", discount: 1 });
    docs.set("camCrewProducts/work", serviceProduct);
    await assert.rejects(saveBillingRecords(db, "invoices", [serviceInvoice], true, null, actor), /configured cost/);
    docs.set("camCrewProducts/work", { ...serviceProduct, purchasePrice: 1000 });
    serviceInvoice.value.items[0].discount = 1000;
    const labour = await saveBillingRecords(db, "invoices", [serviceInvoice], true, null, restricted);
    assert.equal(labour.saved[0].total, 2000);
    assert.equal(labour.saved[0].items[0].purchasePrice, 1000);
    const { POST } = await import("../app/api/billing/inventory/route.js");
    const adjust = (token, entries, user = actor) => POST({
      actor: user, json: async () => ({ action: "adjust", token, entries }),
    }).then(response => response.status);
    const add = { productId: "cable", type: "stock_in", reason: "New Purchase", remarks: "Delivery",
      quantity: "0.125", unit: "base", factor: 1, baseUnit: "m", baseCustomUnit: "", selectedUnit: "m", selectedCustomUnit: "" };
    const piece = { ...add, productId: "unnumbered", quantity: "1", baseUnit: "nos", selectedUnit: "nos" };
    const correction = { ...add, type: "correction", quantity: "0", expectedStock: 385.25 };
    const movements = () => [...docs.values()].filter(value => value.transactionId);
    assert.equal(await adjust("no-login", [add], null), 401);
    assert.equal(await adjust("no-access", [add], { role: "admin", id: "limited" }), 403);
    assert.equal(await adjust("bad-batch", [add, { ...piece, type: "stock_out" }]), 409);
    assert.equal(await adjust("bad-count", [{ ...piece, quantity: "0.1" }]), 400);
    assert.equal(await adjust("repeated", [piece, piece]), 400);
    assert.equal(docs.get(productPath).stock, 385.25);
    assert.equal(movements().length, 0);
    assert.deepEqual(await Promise.all([adjust("retry-one", [add, piece]), adjust("retry-one", [add, piece]),
      adjust("separate", [add])]), [200, 200, 200]);
    assert.equal(movements().length, 3);
    assert.equal(docs.get(productPath).stock, 385.5);
    assert.equal(docs.get("camCrewProducts/unnumbered").stock, 1);
    assert.equal(await adjust("retry-one", [piece]), 409);
    assert.equal(await adjust("stale-one", [correction]), 409);
    assert.equal(await adjust("sell-roll", [{ ...add, type: "stock_out", unit: "sale-roll",
      quantity: "1", factor: 350, selectedUnit: "roll" }]), 200);
    assert.equal(docs.get(productPath).stock, 35.5);
    assert.equal(await adjust("corrected", [{ ...correction, expectedStock: 35.5 }]), 200);
    assert.equal(docs.get(productPath).stock, 0);
    assert.equal(docs.get(productPath).purchasePrice, product.purchasePrice);
    assert.equal(docs.get(productPath).price, product.price);
    assert.equal(movements().at(-1).change, -35.5);
    assert.equal(movements().at(-1).actorId, actor.id);
    assert.equal(movements().at(-1).remarks, "Delivery");
    assert.ok(movements().at(-1).createdAt);
  } finally { hook.deregister(); }
});
