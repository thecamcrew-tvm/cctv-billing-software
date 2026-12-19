import test from "node:test";
import assert from "node:assert/strict";
import { SERIES, seriesKey, planInvoiceNumbers } from "../lib/invoiceNumbers.js";
import { reviewSeries } from "../scripts/invoice-number-dry-run.mjs";

// Exercise read-before-write, replay and rollback with a shared durable document map.
function fixture(store = new Map()) {
  const db = { collection: name => ({
    doc: id => ({ path: name + "/" + id }),
    orderBy: () => ({ limit: () => ({ latest: name }) }),
  }) };
  const counter = (year = "2026", prefix = "INV") => SERIES + "/" + seriesKey(prefix, year);
  function seed(year = "2026", high = 24, prefix = "INV") {
    const key = counter(year, prefix);
    store.set(key, { year, high, prefix });
    store.set(key + "/issued/" + high, { number: high });
  }
  async function issue(keys, date = "2026-12-31", fail = false) {
    const writes = new Map();
    const snapshot = path => ({ id: path.split("/").at(-1), exists: store.has(path), data: () => store.get(path) });
    const tx = {
      get: async ref => {
        assert.equal(writes.size, 0);
        if (!ref.latest) return snapshot(ref.path);
        return { docs: [...store.keys()].filter(p => p.startsWith(ref.latest + "/"))
          .map(snapshot).sort((a, b) => b.data().number - a.data().number).slice(0, 1) };
      },
      create: (ref, value) => {
        assert(!store.has(ref.path) && !writes.has(ref.path));
        writes.set(ref.path, value);
      },
      update: (ref, value) => writes.set(ref.path, { ...store.get(ref.path), ...value }),
    };
    const input = keys.map(id => ({ id, type: "create", value: { id, date } }));
    const plan = await planInvoiceNumbers(db, tx, input, { id: "admin" });
    plan.commit();
    if (fail) throw Error("aborted");
    for (const [path, value] of writes) store.set(path, value);
    return plan.operations.map(op => op.value.id);
  }
  return { store, issue, seed, counter };
}

test("Permanent reservations survive invoice removal, cancellation and a new writer", async () => {
  const { store, seed, issue } = fixture();
  seed();
  const numbers = await issue(["a", "b", "c"]);
  assert.deepEqual(numbers, ["INV-2026-025", "INV-2026-026", "INV-2026-027"]);
  for (const id of numbers) store.set("camCrewInvoices/" + id, { id });
  store.delete("camCrewInvoices/" + numbers[2]);
  store.get("camCrewInvoices/" + numbers[1]).status = "Cancelled";
  assert.deepEqual(await fixture(store).issue(["d"]), ["INV-2026-028"]);
  await assert.rejects(issue(["c"]), /already exists/);
});

test("Failed allocation leaves neither a counter advance nor a receipt", async () => {
  const { seed, issue, store } = fixture();
  seed();
  await assert.rejects(issue(["retry"], undefined, true), /aborted/);
  assert.equal(store.size, 2);
  assert.deepEqual(await issue(["retry"]), ["INV-2026-025"]);
  await assert.rejects(issue(["retry"]), /already exists/);
});

test("Missing, invalid, lowered or uncorroborated counters block issuance", async () => {
  const { seed, issue, store, counter } = fixture();
  await assert.rejects(issue(["x"]), /verification/);
  seed("2026", 47);
  for (const high of [24, 46, "47", -1, 48, 1.2, Number.MAX_SAFE_INTEGER]) {
    store.get(counter()).high = high;
    await assert.rejects(issue(["x"]), /verification/);
  }
  store.get(counter()).high = 47;
  store.delete(counter() + "/issued/47");
  await assert.rejects(issue(["x"]), /verification/);
});

test("Server prefix and invoice date determine the series, ignoring caller's suggested number", async () => {
  const { seed, issue, store } = fixture();
  seed("2026", 999);
  seed("2027");
  assert.deepEqual(await issue(["INV-2026-001"]), ["INV-2026-1000"]);
  assert.deepEqual(await issue(["x"], "2027-01-01"), ["INV-2027-025"]);
  await assert.rejects(issue(["bad"], "2026-02-30"), /date/);
  store.set("camCrewConfig/businessSettings", { invoicePrefix: " CC-TVM " });
  await assert.rejects(issue(["x2"]), /verification/);
  seed("2026", 67, "CC-TVM");
  assert.deepEqual(await issue(["x2"]), ["CC-TVM-2026-068"]);
});

test("Offline review considers lost and indirect references and cannot authorize a reset", () => {
  const result = reviewSeries({ prefix: "INV", year: "2026", previousHigh: 86, evidence: {
    invoices: ["INV-2026-025"], audit: ["INV-2026-054"], stock: ["INV-2026-068"], documents: ["legacy"],
  } });
  assert.equal(result.observed, 68);
  assert.equal(result.lowerBound, 86);
  assert.equal(result.invalid.length, 1);
  assert(result.missing.includes("archives"));
  assert(result.ownerReviewRequired);
  assert.equal(result.writes, 0);
});
