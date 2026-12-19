import { createAdminSession, readAdminSession } from "../lib/adminSession.js";
import * as modules from "node:module";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import test from "node:test";
import { ADMIN_PERMISSION_MODULES, canOpenDashboardPage, hasAdminPermission, normalizeAdminPermissions } from "../lib/adminPermissions.js";
import { ROLES, normalizeStoredAdminRole } from "../lib/adminRoles.js";

test("Navigation parity across roles, modules, actions and malformed grants", () => {
  assert.deepEqual(Object.values(ROLES).sort(), ["admin", "superadmin"]);
  assert.equal(normalizeStoredAdminRole("owner"), null);
  const pages = [...ADMIN_PERMISSION_MODULES.map(m => m.id), "admin-management", "invoice-detail", "new-invoice"];
  for (const page of pages) {
    assert.equal(canOpenDashboardPage({ role: "superadmin" }, page), true);
    for (const admin of [null, {}, { role: "admin" }, { role: "unknown" }]) {
      assert.equal(canOpenDashboardPage(admin, page), false);
    }
  }
  for (const { id, actions } of ADMIN_PERMISSION_MODULES) {
    for (const action of actions) {
      for (const grant of [true, false, 1, "true", null, undefined]) {
        const permissions = normalizeAdminPermissions({ [id]: { [action]: grant } });
        const admin = { role: "admin", permissions };
        assert.equal(hasAdminPermission(admin, id, action), grant === true);
        assert.equal(hasAdminPermission({ role: "unknown", permissions }, id, action), false);
        for (const page of pages) {
          const expected = page === "new-invoice" ? id === "invoices" && action === "create"
            : page !== "workshop" && action === "view" && (page === "invoice-detail" ? "invoices" : page) === id;
          assert.equal(canOpenDashboardPage(admin, page), grant === true && expected, [id, action, page].join("/"));
        }
      }
    }
  }
  for (const view of [true, false]) for (const create of [true, false]) {
    const admin = { role: "admin", permissions: {
      workshop: { view }, service: { view: create }, newInvoice: { view, create }, "admin-management": { view: true },
    } };
    assert.equal(canOpenDashboardPage(admin, "workshop"), view && create);
    assert.equal(canOpenDashboardPage(admin, "new-invoice"), view && create);
    assert.equal(canOpenDashboardPage(admin, "admin-management"), false);
  }
});

const mock = source => ({ url: "data:text/javascript," + encodeURIComponent(source), shortCircuit: true });

test("Write handlers authenticate before parsing and isolate invalid JSON from outages", { skip: !modules.registerHooks }, async t => {
  const hooks = modules.registerHooks({
    resolve(name, context, next) {
      if (name === "server-only") return mock("export {}");
      if (name === "next/server") return next("next/server.js", context);
      if (name === "@/lib/billingServerAuth") return mock(
        "export const getCurrentBillingAdminContext = () => globalThis.securityActor, getBillingAdminContext = getCurrentBillingAdminContext"
      );
      if (name === "@/lib/firebaseAdminBilling") return mock("export function getBillingDb() { throw new Error('fixture outage') }");
      if (name.startsWith("@/")) return next(pathToFileURL(resolve(name.slice(2) + ".js")).href, context);
      return next(name, context);
    },
  });
  try {
    const handlers = [
      (await import("../app/api/admin/sub-admins/route.js")).POST,
      (await import("../app/api/admin/sub-admins/[id]/route.js")).PATCH,
      (await import("../app/api/admin/sub-admins/[id]/reset-password/route.js")).POST,
      (await import("../app/api/billing/import/route.js")).POST,
      (await import("../app/api/billing/state/route.js")).POST,
    ];
    const params = Promise.resolve({ id: "00000000-0000-4000-8000-000000000001" });
    for (const handler of handlers) {
      let parsed = false;
      const request = { json() { parsed = true; throw new SyntaxError("private fixture"); } };
      globalThis.securityActor = null;
      assert.equal((await handler(request, { params })).status, 401);
      if (handler !== handlers.at(-1)) {
        globalThis.securityActor = { role: "admin" };
        assert.equal((await handler(request, { params })).status, 403);
      }
      assert.equal(parsed, false);
      globalThis.securityActor = { role: "superadmin" };
      for (const body of [undefined, "", "{", "   "]) {
        const response = await handler(new Request("https://example.invalid/", { method: "POST", body }), { params });
        assert.equal(response.status, 400);
        assert.deepEqual(await response.json(), { error: "Invalid JSON body." });
      }
    }
    const log = console.error;
    try {
      console.error = () => {};
      await t.test("Import distinguishes missing or malformed state from database failure", async () => {
        const importState = state => handlers[3]({ json: async () => ({ state }) });
        for (const state of [undefined, null, [], "invalid", {}]) {
          assert.equal((await importState(state)).status, 400);
        }
        assert.equal((await importState({ products: [], customers: [], invoices: [] })).status, 503);
      });
      const outage = await handlers.at(-1)({ json: async () => ({ section: "settings" }) });
      assert.equal(outage.status, 503);
      assert.doesNotMatch(JSON.stringify(await outage.json()), /fixture outage/);
    } finally {
      console.error = log;
    }
    const { readRequestJson } = await import("../lib/requestJson.js");
    await assert.rejects(readRequestJson({ json() { throw new Error("unavailable"); } }), /unavailable/);
    assert.equal(await readRequestJson({ json: async () => null }), null);
  } finally {
    delete globalThis.securityActor;
    hooks.deregister();
  }
});

test("Sessions require signed, current, recognized identities", async () => {
  const secret = crypto.randomUUID();
  const identity = { role: "admin", id: "fixture", sessionVersion: 3 };
  const token = await createAdminSession(secret, identity);
  assert.equal((await readAdminSession(token, secret)).sessionVersion, 3);
  assert.equal(await readAdminSession(token, crypto.randomUUID()), null);
  assert.equal(await readAdminSession(token + ".extra", secret), null);
  assert.equal(await readAdminSession(token.slice(0, -1) + (token.endsWith("a") ? "b" : "a"), secret), null);
  await assert.rejects(createAdminSession(secret, { ...identity, role: "owner" }));
  await assert.rejects(createAdminSession(secret, { ...identity, role: "superadmin" }));
  const now = Date.now;
  try {
    Date.now = () => now() + 86400000;
    assert.equal(await readAdminSession(token, secret), null);
  } finally {
    Date.now = now;
  }
});

test("Sub-admin passwords have independent salts and fail closed", { skip: !modules.registerHooks }, async () => {
  const hooks = modules.registerHooks({
    resolve(name, context, next) {
      return name === "server-only" ? mock("export {}") : next(name, context);
    },
  });
  try {
    const { hashSubAdminPassword, verifySubAdminPassword } = await import("../lib/subAdminPasswords.js");
    const password = crypto.randomUUID();
    const first = await hashSubAdminPassword(password);
    assert.notEqual(first, await hashSubAdminPassword(password));
    assert.equal(await verifySubAdminPassword(password, first), true);
    assert.equal(await verifySubAdminPassword("wrong", first), false);
    assert.equal(await verifySubAdminPassword(password, "invalid"), false);
  } finally {
    hooks.deregister();
  }
});
