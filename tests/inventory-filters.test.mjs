import { csvCell } from "../lib/csv.js";
import test from "node:test";
import assert from "node:assert/strict";
import { inventoryCategories, movementMatcher, stockCandidates, visibleSelection, historyCsv } from "../lib/inventoryFilters.js";

const master = [{ id: "c", name: "Cameras", active: true }, { id: "wire", name: "Cable", active: false }];
const products = [
  { id: "1", name: "Bullet", categoryId: "c", category: "Old name", stock: 0, number: "CAM01" },
  { id: "2", name: "Dome", category: " cameras ", stock: 4, barcode: "9876" },
  { id: "3", name: "Bulk cable", categoryId: "wire", category: "Cable", stock: 75, isActive: false },
  { id: "4", name: "Labour", productType: "service", category: "Cameras", stock: 1 },
  { id: "5", name: "Unknown", category: "Cameras" },
  { id: "6", name: "Supply", categoryId: "gone", category: "Power", stock: 10 },
];
test("master IDs, name-only categories and archived history remain distinguishable", () => {
  const { resolve } = inventoryCategories(master, products);
  assert.equal(resolve(products[0]).name, "Cameras");
  assert.equal(resolve(products[1]).key, "id:c");
  assert.equal(resolve(products[2]).inactive, true);
  assert.equal(resolve(products[5]).name, "Power");
  assert.equal(inventoryCategories([], products).resolve(products[1]).key, "name:cameras");
  const match = movementMatcher(master, products, new URLSearchParams("category=id:wire&search=cab"));
  assert.equal(match({ productId: "3" }).category, "Cable");
  assert.equal(match({ productId: "1", reason: "cab" }), null);
  const all = movementMatcher(master, products, new URLSearchParams());
  assert.equal(all({ productId: "missing" }).category, "Uncategorised");
  assert.equal(all({ productId: "3", category: "Power", categoryId: "gone" }).category, "Power");
});
test("bulk selection keeps existing quantities and selects only visible tracked products once", () => {
  const results = stockCandidates(products, master, "id:c", "");
  assert.deepEqual(results.map(item => item.id), ["1", "2"]);
  assert.deepEqual(stockCandidates(products, master, "id:c", "987"), [products[1]]);
  assert.deepEqual(stockCandidates(products, master, "id:wire", "bulk"), []);
  assert.deepEqual(stockCandidates(products, master, "id:wire", "bulk", true), [products[2]]);
  const rows = [{ product: products[5], quantity: "1" }, { product: products[0], quantity: "2.5" }];
  const add = product => ({ product, quantity: "" });
  const selected = visibleSelection(rows, [...results, ...results], add);
  assert.deepEqual(selected.map(row => row.quantity), ["1", "2.5", ""]);
  assert.deepEqual(visibleSelection(selected, results, add), selected);
});
test("stock CSV preserves commas, quotes and signed numeric changes while escaping spreadsheet formulas", () => {
  assert.equal(historyCsv([['a,"b"', '=SUM(A1)', -5]]), '"a,""b""","\'=SUM(A1)","-5"');
});

test("CSV exports share quoting while retaining independent formula guards", () => {
  const cells = ['00"1,\n\u0d15', "CID001", " =1", -2, null];
  const expected = '"00""1,\n\u0d15","CID001","\' =1","-2",""';
  assert.equal(historyCsv([cells]), expected);
  assert.equal(cells.map(csvCell).join(","), expected);
  assert.equal(csvCell("\uff1d1"), '"\'\uff1d1"');
  assert.equal(historyCsv([["\uff1d1"]]), '"\uff1d1"');
});
