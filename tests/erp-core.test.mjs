import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { ROLES } from "../lib/adminRoles.js";
import { createAdminSession, readAdminSession } from "../lib/adminSession.js";
import { hasAdminPermission, normalizeAdminPermissions } from "../lib/adminPermissions.js";
import { catalogSnapshot, invoiceLineAmounts, linePaise, validateHsn } from "../lib/billingItems.js";
import { businessDate, equipmentStatus } from "../lib/serviceWorkCatalog.js";
import { csvCell } from "../lib/csv.js";

const secret = "local-test-session-key-used-only-in-tests";

function legacyToken(role, id, issuedAt = Math.floor(Date.now() / 1000)) {
  const data = Buffer.from(JSON.stringify({
    role, id, email: "test@example.test", sessionVersion: 1, iat: issuedAt, exp: issuedAt + 3600,
  })).toString("base64url");
  const payload = `v2.${data}`;
  return payload + "." + createHmac("sha256", secret).update(payload).digest("hex");
}

test("legacy restricted and primary sessions retain their authorization level", async () => {
  assert.equal((await readAdminSession(legacyToken("sub_admin", "staff-1"), secret)).role, ROLES.ADMIN);
  assert.equal((await readAdminSession(legacyToken("super_admin", "super-admin"), secret)).role, ROLES.SUPER_ADMIN);
  assert.equal(await readAdminSession(legacyToken("super_admin", "staff-1"), secret), null);
});

test("unsupported, expired, and improperly signed sessions are rejected", async () => {
  await assert.rejects(createAdminSession(secret, { role: "manager", id: "staff" }));
  await assert.rejects(createAdminSession(secret, { role: ROLES.SUPER_ADMIN, id: "staff" }));
  assert.equal(await readAdminSession(legacyToken("manager", "staff"), secret), null);
  assert.equal(await readAdminSession(legacyToken("admin", "staff", 1), secret), null);
  const token = await createAdminSession(secret, { role: ROLES.ADMIN, id: "staff" });
  assert.equal((await readAdminSession(token, secret)).role, ROLES.ADMIN);
  assert.equal(await readAdminSession(token, secret + "-other"), null);
});

test("missing permissions deny access and write-only grants stay isolated", () => {
  const permissions = normalizeAdminPermissions({ service: { update: true }, reports: { view: "true" } });
  assert.equal(hasAdminPermission({ role: ROLES.ADMIN, permissions }, "service", "update"), true);
  assert.equal(hasAdminPermission({ role: ROLES.ADMIN, permissions }, "service", "view"), false);
  assert.equal(hasAdminPermission({ role: ROLES.ADMIN, permissions }, "reports", "view"), false);
  assert.equal(normalizeAdminPermissions(undefined).dashboard.view, false);
  assert.equal(normalizeAdminPermissions({ reports: { view: true } }).reports.export, false);
  assert.equal(normalizeAdminPermissions({ service: { view: true } }).workshop.view, false);
  assert.equal(hasAdminPermission({ role: ROLES.SUPER_ADMIN }, "reports", "export"), true);
});

test("measured quantities retain precision and non-GST and historical totals remain distinct", () => {
  assert.equal(linePaise("75.5", "25", 0, "m").amount, 188750);
  assert.equal(linePaise("12.75", "20", 0, "ft").amount, 25500);
  assert.equal(linePaise("2.5", "500", 0, "hour").amount, 125000);
  assert.equal(linePaise("4", "2500", 0, "nos").amount, 1000000);
  assert.throws(() => linePaise("0", "25", 0, "m"));
  assert.throws(() => linePaise("1.25", "25", 0, "nos"));
  const line = { qty: 2, price: 100, discount: 5, gst: 18 };
  assert.equal(invoiceLineAmounts(line).total, 195);
  assert.equal(invoiceLineAmounts(line, true).total, 230.1);
});

test("catalogue HSN/SAC is copied as a leading-zero string", () => {
  const product = { id: "P1", hsnSac: "001234", unit: "m" };
  const item = catalogSnapshot(product);
  product.hsnSac = "777";
  assert.equal(item.hsnSac, "001234");
  assert.equal(validateHsn(item.hsnSac), "001234");
  assert.equal(catalogSnapshot({ id: "P2" }).hsnSac, "");
});

test("custody due dates follow the Kolkata business day", () => {
  const today = businessDate(Date.parse("2026-12-11T18:31:00Z"));
  assert.equal(today, "2026-12-12");
  assert.equal(equipmentStatus("2026-12-12", false, today), "Due Today");
  assert.equal(equipmentStatus("2026-12-11", false, today), "Overdue");
  assert.equal(equipmentStatus("2026-12-11", true, today), "Returned");
});

test("CSV encodes formula-like text and preserves numeric values", () => {
  assert.equal(csvCell("  =1+1"), "\"'  =1+1\"");
  assert.equal(csvCell("@SUM(A1)"), "\"'@SUM(A1)\"");
  assert.equal(csvCell(-12.5), "\"-12.5\"");
  assert.equal(csvCell('A "quoted" value'), '"A ""quoted"" value"');
});
