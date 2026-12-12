import test from "node:test";
import assert from "node:assert/strict";
import { legacyProductNumber, productNumberKey, reconcileProductNumbers } from "../lib/productNumberRegistry.js";

const product = (id, number, fields = {}) => ({ id, data: { name: id, number, ...fields } });
const claim = (number, productId) => ({ id: productNumberKey(number), data: { number, productId } });

test("legacy normalization preserves leading zeros, folds case and trims only outer whitespace", () => {
  assert.equal(legacyProductNumber("  000Ab C  "), "000ab c");
  for (const number of [null, undefined, 42, "", "   ", "A".repeat(101)]) assert.equal(legacyProductNumber(number), null);
  assert.notEqual(productNumberKey("007"), productNumberKey("7"));
});

test("reconciliation classifies missing, empty, invalid and differently formatted duplicates", () => {
  const result = reconcileProductNumbers([
    product("one", " Ab09 "), product("two", "ab09"), product("three", "ab09"),
    product("missing"), product("empty", "  "), product("numeric", 9),
    product("invalid-stock", "008", { stock: -1 }), product("valid", "009"),
  ], []);
  const duplicate = result.issues.find(issue => issue.kind === "duplicate_number");
  assert.deepEqual([duplicate.exactDuplicate, duplicate.caseVariant, duplicate.whitespaceVariant], [true, true, true]);
  for (const kind of ["missing_number", "empty_number", "invalid_number", "invalid_record"]) {
    assert.ok(result.issues.some(issue => issue.kind === kind));
  }
  assert.deepEqual(result.proposedClaims.map(row => row.number), ["009"]);
});

test("registry reconciliation reserves old claims, detects conflicting claims and skips already seeded claims", () => {
  const products = [product("owner", "003"), product("conflict", "004"), product("clean", "005")];
  const registry = [claim("003", "owner"), claim("004", "former"), claim("old-003", "owner"),
    { id: "broken", data: { number: null, productId: "owner" } }];
  const before = JSON.stringify({ products, registry });
  const first = reconcileProductNumbers(products, registry);
  assert.deepEqual(first.issues.map(issue => issue.kind).sort(), ["invalid_claim", "registry_conflict", "reserved_number", "reserved_number"]);
  assert.deepEqual(first, reconcileProductNumbers(products, registry));
  assert.equal(JSON.stringify({ products, registry }), before);

  // Simulate separately approved create-only claim seeding.
  const seed = first.proposedClaims.map(({ id, ...data }) => ({ id, data }));
  assert.equal(seed.length, 1);
  const rerun = reconcileProductNumbers(products, [...registry, ...seed]);
  assert.deepEqual(rerun.proposedClaims, []);
  assert.deepEqual(rerun.issues, first.issues);
});
