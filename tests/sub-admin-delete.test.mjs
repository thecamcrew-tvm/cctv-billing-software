import assert from "node:assert/strict";
import test from "node:test";
import * as modules from "node:module";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

test("Sub-Admin DELETE rejects unauthorized, protected and malformed targets and handles repeat deletion atomically", { skip: !modules.registerHooks }, async () => {
  const state = { context: null, db: null };
  globalThis.adminDeleteFixture = state;
  const mock = source => ({ url: "data:text/javascript," + encodeURIComponent(source), shortCircuit: true });
  const hooks = modules.registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "server-only") return mock("export {}");
      if (specifier === "next/server") return mock("export const NextResponse = Response;");
      if (specifier === "@/lib/billingServerAuth") return mock("export const getCurrentBillingAdminContext = () => globalThis.adminDeleteFixture.context;");
      if (specifier === "@/lib/firebaseAdminBilling") return mock("export const getBillingDb = () => globalThis.adminDeleteFixture.db;");
      if (specifier.startsWith("@/")) return next(pathToFileURL(resolve(specifier.slice(2) + ".js")).href, context);
      return next(specifier, context);
    },
  });
  try {
    const { DELETE } = await import("../app/api/admin/sub-admins/[id]/route.js");
    const id = randomUUID();
    const protectedId = randomUUID();
    const accounts = new Map([[id, { name: "Inactive Admin", email: "inactive@example.test", isActive: false, passwordHash: "private" }],
      [protectedId, { role: "super_admin" }]]);
    const audit = [];
    let failAudit = false;
    state.db = {
      collection(name) {
        assert.ok(["camCrewSubAdmins", "camCrewAdminActivityLogs"].includes(name));
        return { doc: id => ({ id, name }) };
      },
      async runTransaction(work) {
        const writes = [];
        const result = await work({
          async get(ref) { return { exists: accounts.has(ref.id), data: () => accounts.get(ref.id) }; },
          delete(ref) { writes.push(() => accounts.delete(ref.id)); },
          create(_ref, entry) {
            if (failAudit) throw new Error("Audit unavailable");
            writes.push(() => audit.push(entry));
          },
        });
        writes.forEach(write => write());
        return result;
      },
    };
    const send = target => DELETE(null, { params: Promise.resolve({ id: target }) });
    assert.equal((await send(id)).status, 401);
    state.context = { role: "admin", id: randomUUID() };
    assert.equal((await send(id)).status, 403);
    state.context = { role: "superadmin", id: "super-admin" };
    assert.equal((await send("super-admin")).status, 403);
    assert.equal((await send(protectedId)).status, 403);
    assert.equal((await send("../invalid")).status, 400);
    failAudit = true;
    assert.equal((await send(id)).status, 503);
    assert.equal(accounts.has(id), true);
    assert.equal(audit.length, 0);
    failAudit = false;
    assert.equal((await send(id)).status, 200);
    assert.equal(accounts.has(id), false);
    assert.equal((await send(id)).status, 404);
    assert.equal(audit.length, 1);
    assert.equal(audit[0].action, "subadmin.deleted");
    assert.equal(audit[0].targetId, id);
    assert.equal(audit[0].targetName, "Inactive Admin");
    assert.equal(audit[0].targetEmail, "inactive@example.test");
    assert.equal(audit[0].actorId, "super-admin");
    assert.equal(audit[0].result, "success");
    assert.ok(audit[0].createdAt);
    assert.equal(JSON.stringify(audit[0]).includes("passwordHash"), false);
  } finally {
    hooks.deregister();
    delete globalThis.adminDeleteFixture;
  }
});

test("Admin JSON keeps the status, payload and no-store header without adding cookies", { skip: !modules.registerHooks }, async () => {
  const hooks = modules.registerHooks({
    resolve(name, context, next) {
      if (name === "server-only") return { url: "data:text/javascript,export{}", shortCircuit: true };
      return next(name === "next/server" ? "next/server.js" : name, context);
    },
  });
  try {
    const { adminJson } = await import("../app/api/admin/json.js?contract");
    for (const status of [undefined, 201, 400, 401, 403, 404, 409, 413, 503]) {
      const payload = status >= 400 ? { error: "Unavailable" } : { success: true };
      const response = adminJson(payload, status);
      assert.equal(response.status, status ?? 200);
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.equal(response.headers.get("set-cookie"), null);
      assert.deepEqual(await response.json(), payload);
    }
  } finally {
    hooks.deregister();
  }
});
