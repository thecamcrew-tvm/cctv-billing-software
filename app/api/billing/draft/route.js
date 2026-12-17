import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getBillingAdminContext } from "@/lib/billingServerAuth";
import { getBillingDb } from "@/lib/firebaseAdminBilling";
import { hasAdminPermission, hasAnyAdminPermission } from "@/lib/adminPermissions";
import { SERVICE_REQUEST_COLLECTION, serviceDraftKey, serviceInvoiceEligible, validServiceInvoiceId } from "@/lib/serviceInvoice";

export const runtime = "nodejs";
const reply = (body, status = 200) => NextResponse.json(body, {
  status, headers: { "Cache-Control": "private, no-store" },
});

function allowed(admin) {
  return hasAnyAdminPermission(admin, [["newInvoice", "create"], ["invoices", "create"]]);
}

function storedDraft(value) {
  if (!value || !Array.isArray(value.items) || value.items.length > 100 || JSON.stringify(value).length > 100000) return null;
  const draft = Object.fromEntries(["customerId", "date", "partialAmount", "dueDate", "status", "method", "notes", "overallDiscount", "overallMode"]
    .map((field) => [field, String(value[field] ?? "").slice(0, 4000)]));
  draft.items = value.items.filter((item) => item && typeof item === "object" && !Array.isArray(item)).map((item) =>
    Object.fromEntries(["_rowId", "productId", "number", "name", "hsnSac", "unit", "customUnit", "qty", "price", "discount", "isService", "sellingUnitId", "conversionFactor", "quantityPrecision"]
      .filter((field) => ["string", "number", "boolean"].includes(typeof item[field]))
      .map((field) => [field, typeof item[field] === "string" ? item[field].slice(0, 500) : item[field]])));
  return draft;
}

export async function GET(request) {
  const admin = await getBillingAdminContext(request);
  if (!admin || !allowed(admin)) return reply({ error: "Invoice creation permission required." }, admin ? 403 : 401);
  const serviceId = new URL(request.url).searchParams.get("service");
  if (serviceId !== null && !validServiceInvoiceId(serviceId)) return reply({ error: "Invalid service reference." }, 400);
  if (serviceId && !hasAdminPermission(admin, "service", "view")) return reply({ error: "Service view permission required." }, 403);
  try {
    const db = getBillingDb();
    const snapshot = await db.collection("camCrewInvoiceDrafts").doc(serviceId ? serviceDraftKey(serviceId) : admin.id).get();
    let service = null;
    if (serviceId) {
      const record = (await db.collection(SERVICE_REQUEST_COLLECTION).doc(serviceId).get()).data();
      if (!record || record.deletingAt) return reply({ error: "Service request not found." }, 404);
      if (!serviceInvoiceEligible(record) && !(snapshot.get("draft") && !record.billingInvoiceId)) {
        return reply({ error: "This service request is unavailable for invoicing." }, 409);
      }
      service = Object.fromEntries(["reference", "name", "phone", "email", "address", "city", "status", "customerId",
        "assignedTechnician", "serviceType"].map((field) => [field, String(record[field] ?? "").slice(0, 300)]));
      service.id = serviceId;
    }
    return reply({ draft: storedDraft(snapshot.get("draft")), revision: snapshot.get("revision") ?? 0, ...(service ? { service } : {}) });
  } catch {
    return reply({ error: "Invoice draft could not be loaded." }, 503);
  }
}

export async function PUT(request) {
  const admin = await getBillingAdminContext(request);
  if (!admin || !allowed(admin)) return reply({ error: "Invoice creation permission required." }, admin ? 403 : 401);
  const serviceId = new URL(request.url).searchParams.get("service");
  if (serviceId !== null && !validServiceInvoiceId(serviceId)) return reply({ error: "Invalid service reference." }, 400);
  if (serviceId && !hasAdminPermission(admin, "service", "view")) return reply({ error: "Service view permission required." }, 403);
  const body = await request.json().catch(() => null);
  if (!Number.isSafeInteger(body?.revision) || body.revision < 0) return reply({ error: "Invalid draft revision." }, 400);
  const draft = body.draft === null ? null : storedDraft(body.draft);
  if (!draft && body.draft !== null) return reply({ error: "Draft is invalid or too large." }, 400);
  try {
    const db = getBillingDb();
    const ref = db.collection("camCrewInvoiceDrafts").doc(serviceId ? serviceDraftKey(serviceId) : admin.id);
    const serviceRef = serviceId ? db.collection(SERVICE_REQUEST_COLLECTION).doc(serviceId) : null;
    const revision = await db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      const service = serviceRef ? (await transaction.get(serviceRef)).data() : null;
      if (serviceRef && (!service || service.deletingAt || service.billingInvoiceId || (draft && !serviceInvoiceEligible(service)))) return null;
      if (draft?.customerId && !(await transaction.get(db.collection("camCrewCustomers").doc(draft.customerId))).exists) return null;
      const previous = snapshot.get("revision") ?? 0;
      if (previous !== body.revision) return null;
      const next = previous + 1;
      transaction.set(ref, { draft, revision: next, updatedAt: FieldValue.serverTimestamp() });
      if (serviceRef) {
        transaction.update(serviceRef, { billingDraftActive: Boolean(draft) });
        if (draft && !snapshot.get("draft")) transaction.create(db.collection("camCrewAdminActivityLogs").doc(), {
          action: "service.invoiceDraftCreated", module: "service", targetId: serviceId,
          actorId: admin.id, actorName: admin.name || "", actorRole: admin.role, createdAt: FieldValue.serverTimestamp(),
        });
      }
      return next;
    });
    return revision === null
      ? reply({ error: "This draft changed in another tab. Reopen the editor to load the latest version." }, 409)
      : reply({ revision });
  } catch {
    return reply({ error: "Invoice draft could not be saved." }, 503);
  }
}
