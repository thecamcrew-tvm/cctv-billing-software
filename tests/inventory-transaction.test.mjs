import test from "node:test";
import assert from "node:assert/strict";
import * as modules from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

test("real writer allocates mixed units atomically using a mock Firestore transaction", { skip: !modules.registerHooks }, async () => {
  const hook = modules.registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "server-only") return { url: "data:text/javascript,export{}", shortCircuit: true };
      if (specifier.startsWith("@/")) return next(pathToFileURL(resolve(specifier.slice(2) + ".js")).href, context);
      return next(specifier, context);
    },
  });
  try {
    const { saveBillingRecords } = await import("../lib/billingRecordWrites.js");
    const docs = new Map([["camCrewCustomers/c1", { name: "Fixture customer" }]]);
    const snapshot = (path) => ({ id: path.split("/").at(-1), exists: docs.has(path), data: () => docs.get(path), get: (key) => docs.get(path)?.[key] });
    let head = Promise.resolve(), auto = 0;
    const db = {
      collection: (name) => ({ doc: (id = "auto-" + ++auto) => ({ id, path: name + "/" + id }), select: () => ({ query: name }) }),
      runTransaction(fn) {
        const job = head.then(async () => {
          const writes = new Map();
          const tx = {
            get: async (ref) => {
              assert.equal(writes.size, 0, "read before writes");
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
    for (const role of ["superadmin", "admin"]) {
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
    assert.equal(result.saved[0].total, 8965);
    assert.deepEqual(result.saved[0].items.map(line => line.conversionFactor), [1, 305]);
    assert.equal(docs.get(productPath).stock, 289.5);
    assert.deepEqual(result.saved[0].inventoryAllocations, [{ id: "cable", quantity: 320500 }]);
    const size = docs.size;
    await assert.rejects(saveBillingRecords(db, "invoices", [createInvoice("INV-OVER", [["roll", "roll", 1, 8500]])], true, null, actor), /Insufficient stock/);
    await assert.rejects(saveBillingRecords(db, "invoices", [invoice], true, null, actor), /already exists/);
    assert.equal(docs.get(productPath).stock, 289.5);
    assert.equal(docs.size, size);
    const changedProduct = docs.get(productPath);
    docs.set(productPath, { ...changedProduct, inventory: { ...changedProduct.inventory,
      sellingUnits: changedProduct.inventory.sellingUnits.map(option => option.id === "meter" ? { ...option, rate: 35 } : option),
    } });
    const saved = result.saved[0];
    const forged = { ...saved, items: saved.items.map((line, index) => index ? line : { ...line, price: 29 }) };
    await assert.rejects(saveBillingRecords(db, "invoices", [{ type: "set", id: saved.id, value: forged }], true, null, actor), /saved invoice rate/);
    const stale = createInvoice("INV-DRAFT-RATE", [["meter", "m", 12.75, 30]]);
    await assert.rejects(saveBillingRecords(db, "invoices", [stale], true, null, actor),
      error => error.status === 409 && error.rateChange.current === 35);
    const updated = { ...result.saved[0], items: result.saved[0].items.map((line, index) => index ? line : { ...line, qty: 20.5 }) };
    await saveBillingRecords(db, "invoices", [{ type: "set", id: invoice.id, value: updated }], true, null, actor);
    assert.equal(docs.get(productPath).stock, 284.5);
    assert.deepEqual([...docs.values()].filter(row => row.before !== undefined).map(row => row.change), [610, -320.5, -5]);
    assert.equal(docs.get("camCrewInvoices/INV-MIXED").items[0].price, 30);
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
    assert.equal(docs.get(serviceRef.path).billingInvoiceId, linked.id);
    assert.equal(docs.get(draftRef.path).revision, 5);
    assert.equal(docs.get(draftRef.path).draft, null);
    assert.equal(docs.get(productPath).stock, 59.75);
    await assert.rejects(saveBillingRecords(db, "invoices", [linked], true, draft, actor), /already has an invoice/);
    assert.equal(docs.get(productPath).stock, 59.75);
    await assert.rejects(saveBillingRecords(db, "invoices", [{ type: "delete", id: linked.id }], true, null, actor), /Linked service invoices/);
    const product = docs.get(productPath);
    docs.set(productPath, { ...product, inventory: { ...product.inventory,
      sellingUnits: product.inventory.sellingUnits.map(option => option.id === "roll" ? { ...option, factor: 350 } : option),
    } });
    const deletion = { type: "delete", id: invoice.id, value: { inventoryAllocations: [{ id: "cable", quantity: 999 }] } };
    await saveBillingRecords(db, "invoices", [deletion], true, null, actor);
    assert.equal(docs.has("camCrewInvoices/" + invoice.id), false);
    assert.equal(docs.get(productPath).stock, 385.25);
    await saveBillingRecords(db, "invoices", [deletion], true, null, actor);
    assert.equal(docs.get(productPath).stock, 385.25);
    assert.deepEqual([...docs.values()].filter(row => row.type === "invoice_restore").map(row => [row.reference, row.change]), [[invoice.id, 325.5]]);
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
  } finally { hook.deregister(); }
});
