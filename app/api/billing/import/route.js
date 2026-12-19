import { SERIES } from "@/lib/invoiceNumbers";
import { INVALID_JSON, readRequestJson } from "@/lib/requestJson";
import { NextResponse } from "next/server";
import { getBillingDb } from "@/lib/firebaseAdminBilling";
import { getBillingAdminContext } from "@/lib/billingServerAuth";
import { writeAdminAuditLog } from "@/lib/adminAudit";
import {
  SECTION_COLLECTIONS,
  SETTINGS_DOC_PATH,
  assertPlainObject,
  assertValidRecordId,
} from "@/lib/billingFirestoreModel";

export const runtime = "nodejs";
const reply = (body, status = 200) => NextResponse.json(body, {
  status,
  headers: { "Cache-Control": "no-store" },
});

export async function POST(request) {
  const context = await getBillingAdminContext(request);
  if (!context) return reply({ error: "Login required." }, 401);
  if (context.role !== "superadmin") return reply({ error: "Super Admin access required." }, 403);

  try {
    const payload = await readRequestJson(request);
    if (payload === INVALID_JSON) return reply({ error: "Invalid JSON body." }, 400);
    const state = payload?.state;
    if (!state || typeof state !== "object" || Array.isArray(state)) {
      return reply({ error: "Invalid import state." }, 400);
    }
    assertPlainObject(state);

    const total = ["invoices", "customers", "products"].reduce((sum, section) => {
      if (!Array.isArray(state[section])) throw new Error(`Invalid ${section} array.`);
      return sum + state[section].length;
    }, 0);
    if (total > 400) {
      return reply({ error: "Import supports up to 400 records. Contact a developer for a larger migration." }, 413);
    }

    // Historical import preserves snapshots and is limited to initial setup.
    const db = getBillingDb();
    assertPlainObject(state.settings || {});
    const marker = db.doc("camCrewConfig/initialImport");
    const imported = await db.runTransaction(async transaction => {
      const checks = await Promise.all([...Object.values(SECTION_COLLECTIONS), SERIES, "camCrewInvoiceSubmissions"].map(name => transaction.get(db.collection(name).limit(1))));
      const [settings, priorImport] = await Promise.all([transaction.get(db.doc(SETTINGS_DOC_PATH)), transaction.get(marker)]);
      if (checks.some(snapshot => !snapshot.empty) || settings.exists || priorImport.exists) return false;
    for (const [section, collectionName] of Object.entries(SECTION_COLLECTIONS)) {
      const seen = new Set();
      for (const record of state[section]) {
        assertPlainObject(record);
        const id = String(record.id || "");
        assertValidRecordId(id);
        if (seen.has(id)) throw new Error(`Duplicate ${section} ID: ${id}`);
        seen.add(id);
        transaction.create(db.collection(collectionName).doc(id), record);
      }
    }
      transaction.create(db.doc(SETTINGS_DOC_PATH), state.settings || {});
      transaction.create(marker, { importedAt: new Date().toISOString() });
      return true;
    });
    if (!imported) return reply({ error: "Firebase already contains billing data. Import was stopped to prevent overwriting it." }, 409);
    await writeAdminAuditLog(context, { action: "billing.imported", module: "billing", details: `Imported ${total} billing records.` });
    return reply({ success: true, imported: total });
  } catch (error) {
    console.error("Billing import failed:", error);
    if (/ALREADY_EXISTS|already exists/i.test(error.message || "")) {
      return reply({ error: "Another import has already been completed." }, 409);
    }
    if (/Invalid|Duplicate|too large/.test(String(error.message))) {
      return reply({ error: error.message }, 400);
    }
    return reply({ error: "Firebase import failed. No import was confirmed." }, 503);
  }
}

