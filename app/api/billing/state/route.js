import { currentPrefix, readSeries, formatInvoiceId } from "@/lib/invoiceNumbers";
import { INVALID_JSON, readRequestJson } from "@/lib/requestJson";
import { brandingVisibility } from "@/lib/invoiceBranding";
import { recordedPayment } from "@/lib/invoicePayment";
import { saveCustomers } from "@/lib/customerWrites";
import { catalogueResponse, invoiceResponse } from "@/lib/inventoryVisibility";
import { defaultSellingOption, inventoryStatus, sellingOptions } from "@/lib/inventoryUnits";
import { configuredSellingRate, paise, unitSnapshot } from "@/lib/billingItems";
import { spreadInvoiceDiscount } from "@/lib/smartBilling";
import { discountLimit } from "@/components/billingDiscountLimit";
import { saveBillingRecords } from "@/lib/billingRecordWrites";
import { SERVICE_REQUEST_COLLECTION, serviceDraftKey, validServiceInvoiceId } from "@/lib/serviceInvoice";
import { NextResponse } from "next/server";
import { getBillingDb } from "@/lib/firebaseAdminBilling";
import { getBillingAdminContext } from "@/lib/billingServerAuth";
import { hasAdminPermission, hasAnyAdminPermission } from "@/lib/adminPermissions";
import { writeAdminAuditLog } from "@/lib/adminAudit";
import {
  SECTION_COLLECTIONS,
  SETTINGS_DOC_PATH,
  assertPlainObject,
  assertValidRecordId,
  readBillingState,
} from "@/lib/billingFirestoreModel";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const NO_CACHE = { "Cache-Control": "private, no-store" };
const json = (data, status = 200) => NextResponse.json(data, { status, headers: NO_CACHE });

function visibleState(state, context) {
  const invoiceView = hasAdminPermission(context, "invoices", "view");
  const invoicePrint = hasAdminPermission(context, "invoices", "print");
  const fullInvoices = invoiceView || invoicePrint;
  const dashboard = hasAdminPermission(context, "dashboard", "view");
  const paymentView = hasAdminPermission(context, "payments", "view");
  const reportView = hasAdminPermission(context, "reports", "view");
  const invoiceCreation = hasAdminPermission(context, "newInvoice", "create") || hasAdminPermission(context, "invoices", "create");
  const fullCustomers = hasAdminPermission(context, "customers", "view") || invoiceCreation || invoiceView || invoicePrint;
  const fullProducts = hasAdminPermission(context, "products", "view") || invoiceCreation;
  const customersVisible = fullCustomers || dashboard || reportView;
  const productsVisible = fullProducts || dashboard || reportView;
  const settingsVisible = hasAdminPermission(context, "settings", "view");

  let invoices = [];
  if (fullInvoices) invoices = state.invoices.map((item) => invoiceResponse(item, context));
  else if (dashboard || paymentView || reportView) {
    invoices = state.invoices.map((item) => ({
      id: item.id, paidAmount: recordedPayment(item), date: item.date, createdAt: item.createdAt, total: item.total, status: item.status || item.paymentDetails?.status || item.payment?.status,
      customerName: item.customerName, method: item.method || item.paymentDetails?.method || item.payment?.method,
    }));
  } else if (invoiceCreation) invoices = state.invoices.map((item) => ({ id: item.id }));

  let settings = {};
  if (settingsVisible) settings = state.settings;
  else if (invoiceCreation || invoicePrint) {
    const allowed = ["invoiceBranding", "company", "subtitle", "address", "phone", "email", "invoicePrefix", "notes", "bankAccountName", "bankName", "bankAccountNumber", "bankIfsc", "bankBranch", "bankUpiId"];
    settings = Object.fromEntries(allowed.filter((key) => state.settings?.[key] !== undefined).map((key) => [key, state.settings[key]]));
  } else if (invoiceView) {
    const allowed = ["invoiceBranding", "company", "subtitle", "address", "phone", "email", "notes"];
    settings = Object.fromEntries(allowed.filter((key) => state.settings?.[key] !== undefined).map((key) => [key, state.settings[key]]));
  } else if (dashboard) {
    settings = { company: state.settings?.company, subtitle: state.settings?.subtitle };
  }

  return {
    invoices,
    ...(customersVisible && state.customerCount != null && { customerCount: state.customerCount }),
    ...(productsVisible && state.productCount != null && { productCount: state.productCount }),
    customers: customersVisible
      ? (fullCustomers ? state.customers : state.customers.map((item) => ({ id: item.id })))
      : [],
    ...(dashboard && hasAnyAdminPermission(context, [["products", "view"], ["inventory", "view"]]) ? {
      inventorySummary: state.products.reduce((summary, product) => {
        const status = inventoryStatus(product);
        if (Object.hasOwn(summary, status)) summary[status]++;
        return summary;
      }, { "In stock": 0, "Low stock": 0, "Out of stock": 0 }),
    } : {}),
    products: productsVisible
      ? (fullProducts ? state.products.map((item) => catalogueResponse(item, context)) : state.products.map((item) => ({ id: item.id })))
      : [],
    settings,
  };
}

export async function GET(request) {
  const context = await getBillingAdminContext(request);
  if (!context) return json({ error: "Login required." }, 401);
  const allowed = hasAnyAdminPermission(context, [
    ["dashboard", "view"], ["service", "view"], ["newInvoice", "view"], ["newInvoice", "create"], ["invoices", "create"],
    ["invoices", "view"], ["invoices", "print"], ["customers", "view"], ["products", "view"], ["payments", "view"],
    ["reports", "view"], ["settings", "view"],
  ]);
  if (!allowed) return json({ error: "You do not have permission to access billing data." }, 403);
  try {
    const can = (module, action = "view") => hasAdminPermission(context, module, action);
    const create = can("newInvoice", "create") || can("invoices", "create");
    const year = request.nextUrl?.searchParams.get("invoiceYear");
    if (year != null) {
      if (!create) return json({ error: "Invoice creation permission required." }, 403);
      if (!/^\d{4}$/.test(year)) return json({ error: "Invalid invoice year." }, 400);
      const db = getBillingDb();
      const suggestion = await db.runTransaction(async tx => {
        const prefix = await currentPrefix(db, tx);
        const { high } = await readSeries(db, tx, prefix, year);
        return formatInvoiceId(prefix, year, high + 1);
      }).catch(error => {
        if (error.status === 409) return null;
        throw error;
      });
      return json({ suggestion });
    }
    const invoices = can("invoices") || can("invoices", "print");
    const summary = can("dashboard") || can("reports");
    const overview = can("dashboard") && request.nextUrl?.searchParams.get("view") === "overview";
    const state = await readBillingState({
      invoices: invoices && !overview ? true : summary || can("payments") ? ["date", "createdAt", "total", "status", "customerName", "method", "payment.method", "paymentDetails.method", "payment.status", "paymentDetails.status",
        "paidAmount", "amountPaid", "payment.paidAmount", "payment.amountPaid", "paymentDetails.paidAmount", "paymentDetails.amountPaid"] : create ? [] : false,
      customers: overview ? "count" : can("customers") || invoices || create ? true : summary ? "count" : false,
      products: !overview && (can("products") || create) ? true
        : can("dashboard") && (can("inventory") || can("products"))
          ? ["inventory.minimumStock", "stock", "productType", "category"]
          : summary ? "count" : false,
      settings: can("settings") || create || invoices || can("dashboard"),
    });
    return json({ state: visibleState(state, context) });
  } catch (error) {
    console.error("Billing Firestore read failed:", error);
    return json({ error: "Could not load billing data from Firebase. Check server credentials and Firestore setup." }, 503);
  }
}

export async function POST(request) {
  const context = await getBillingAdminContext(request);
  if (!context) return json({ error: "Login required." }, 401);
  try {
    const body = await readRequestJson(request);
    if (body === INVALID_JSON) return json({ error: "Invalid JSON body." }, 400);
    const section = body?.section;
    const db = getBillingDb();

    // Validate requested amounts without disclosing cost-derived ceilings.
    // The write transaction independently resolves the product and purchase cost.
    if (section === "discountLimits") {
      const editing = Boolean(body.invoiceId);
      const permitted = editing ? hasAdminPermission(context, "invoices", "update")
        : hasAnyAdminPermission(context, [["newInvoice", "create"], ["invoices", "create"]]);
      if (!permitted) return json({ error: "Invoice permission required." }, 403);
      if (!Array.isArray(body.lines) || !body.lines.length || body.lines.length > 100) {
        return json({ error: "Invalid discount request." }, 400);
      }
      let originals = [];
      if (editing) {
        assertValidRecordId(body.invoiceId);
        const invoice = await db.collection(SECTION_COLLECTIONS.invoices).doc(body.invoiceId).get();
        if (!invoice.exists) return json({ error: "Invoice unavailable." }, 404);
        originals = invoice.get("items") || [];
      }
      const ids = [...new Set(body.lines.map(line => line.productId))];
      ids.forEach(id => assertValidRecordId(id));
      const docs = await db.getAll(...ids.map(id => db.collection(SECTION_COLLECTIONS.products).doc(id)));
      const products = new Map(docs.map(doc => [doc.id, doc.data()]));
      const limits = body.lines.map(line => {
        const product = products.get(line.productId);
        const saved = originals.find((item, i) => (item.lineId || "legacy-" + i) === line.lineId &&
          item.productId === line.productId && (item.sellingUnitId || "") === (line.sellingUnitId || ""));
        const option = sellingOptions(product).find(unit => unit.id === line.sellingUnitId);
        if (!saved && (!product || (line.sellingUnitId ? !option : defaultSellingOption(product)))) return null;
        const price = saved ? saved.price : configuredSellingRate(product, option);
        if (price == null || Number(line.price) !== Number(price)) return null;
        return discountLimit({ ...saved, ...unitSnapshot(saved || option || product), price, qty: line.qty,
          sellingUnitId: line.sellingUnitId }, saved?.purchasePrice !== undefined ? null : product);
      });
      const remaining = limits.map((limit, i) => {
        const discount = paise(body.lines[i].discount || 0, "Discount");
        return !limit || limit.below ? -1 : limit.maximum - discount;
      });
      const shares = remaining.some(value => value < 0) ? null :
        spreadInvoiceDiscount(body.overallPaise ?? 0, remaining);
      return json({ limits: remaining.map((amount, index) => ({
        valid: amount >= 0, share: shares?.[index] ?? null,
      })) });
    }

    if (section === "settings") {
      if (!hasAdminPermission(context, "settings", "update")) return json({ error: "You do not have permission to update settings." }, 403);
      assertPlainObject(body.value);
      const settingsRef = db.doc(SETTINGS_DOC_PATH);
      await db.runTransaction(async tx => {
        const current = (await tx.get(settingsRef)).data() || {};
        const invoiceBranding = brandingVisibility(context.role === "superadmin" && body.value.invoiceBranding
          ? body.value : current);
        tx.set(settingsRef, { ...body.value, invoiceBranding });
      });
      await writeAdminAuditLog(context, { action: "settings.updated", module: "settings", details: "Updated business settings." });
      return json({ success: true });
    }

    const collectionName = SECTION_COLLECTIONS[section];
    if (!collectionName) return json({ error: "Unknown billing section." }, 400);
    const operations = body?.operations;
    if (!Array.isArray(operations) || operations.length > 100) return json({ error: "Operations must be an array of at most 100 changes." }, 400);

    for (const op of operations) {
      const statusChange = section === "products" && ["archive", "restore"].includes(op?.type);
      if (!op || (!statusChange && !["create", "set", "delete"].includes(op.type))) return json({ error: "Invalid operation." }, 400);
      assertValidRecordId(op.id);
      if (!statusChange && op.type !== "delete") {
        assertPlainObject(op.value);
        if (String(op.value.id) !== op.id) return json({ error: "Record ID must match document ID." }, 400);
      }
      let permitted = false;
      if (section === "invoices") {
        permitted = op.type === "create"
          ? hasAdminPermission(context, "newInvoice", "create") || hasAdminPermission(context, "invoices", "create")
          : op.type === "set"
            ? hasAdminPermission(context, "invoices", "update") || hasAdminPermission(context, "payments", "update")
            : hasAdminPermission(context, "invoices", "delete");
      } else if (section === "customers") {
        permitted = op.type === "create"
          ? hasAdminPermission(context, "customers", "create") || hasAdminPermission(context, "newInvoice", "create") || hasAdminPermission(context, "invoices", "create")
          : hasAdminPermission(context, "customers", op.type === "set" ? "update" : "delete");
      } else if (section === "products") {
        permitted = hasAdminPermission(context, "products", op.type === "create" ? "create" : op.type === "set" ? "update" : "delete");
      }
      if (!permitted) return json({ error: `You do not have permission to ${op.type} ${section}.` }, 403);
    }

    let result = {};
    const draftRevision = body?.draftRevision;
    const serviceId = body?.serviceRequestId;
    if (serviceId !== undefined && (!validServiceInvoiceId(serviceId) || draftRevision === undefined)) {
      return json({ error: "A service request ID and its draft revision are required." }, 400);
    }
    if (serviceId && !hasAdminPermission(context, "service", "view")) {
      return json({ error: "Service view permission required." }, 403);
    }
    if (draftRevision !== undefined && (section !== "invoices" || operations.length !== 1 ||
      operations[0].type !== "create" || !Number.isSafeInteger(draftRevision) || draftRevision < 0)) {
      return json({ error: "Invalid draft revision for invoice creation." }, 400);
    }
    if (operations.length && (section === "products" || section === "invoices")) {
      const draft = draftRevision === undefined ? null : {
        ref: db.collection("camCrewInvoiceDrafts").doc(serviceId ? serviceDraftKey(serviceId) : context.id),
        revision: draftRevision,
        ...(serviceId ? { serviceRef: db.collection(SERVICE_REQUEST_COLLECTION).doc(serviceId), actor: context } : {}),
      };
      result = await saveBillingRecords(db, section, operations, hasAdminPermission(context, "invoices", "update"), draft, context);
      // Use committed IDs for both permission filtering and audit references.
      if (section === "invoices") {
        let index = 0;
        for (const op of operations) {
          if (op.type !== "delete") op.id = result.saved[index++].id;
        }
      }
      const invoiceCreation = hasAnyAdminPermission(context, [["newInvoice", "create"], ["invoices", "create"]]);
      if (section === "invoices" && !hasAnyAdminPermission(context, [["invoices", "view"], ["invoices", "print"]])) {
        const created = new Set(operations.filter((op) => op.type === "create").map((op) => op.id));
        result.saved = result.saved.filter((record) => created.has(String(record.id)));
        if (!result.saved.length) delete result.saved;
      }
      if (result.saved) result.saved = result.saved.map((record) => section === "products" ? catalogueResponse(record, context) : invoiceResponse(record, context));
      if (!hasAdminPermission(context, "products", "view") && !invoiceCreation) {
        delete result.adjustedStock;
        if (section === "products") delete result.saved;
      }
    } else if (operations.length) {
      result = await saveCustomers(db, operations);
    }
    if (operations.length) {
      const action = operations.length === 1 && ["archive", "restore"].includes(operations[0].type)
        ? "products." + (operations[0].type === "archive" ? "archived" : "restored")
        : operations.some((op) => op.type === "delete") ? `${section}.deleted` : operations.some((op) => op.type === "set") ? `${section}.updated` : `${section}.created`;
      const changedIds = operations.map((op) => op.id);
      const visibleIds = changedIds.slice(0, 12).join(", ");
      await writeAdminAuditLog(context, {
        action,
        module: section,
        targetId: operations.length === 1 ? operations[0].id : "",
        details: `${operations.length} record operation(s) saved. IDs: ${visibleIds}${changedIds.length > 12 ? ", ..." : ""}`,
      });
    }
    return json({ success: true, ...result });
  } catch (error) {
    if (error?.status) return json({ error: error.message, ...(error.rateChange ? { rateChange: error.rateChange } : {}) }, error.status);
    console.error("Billing Firestore write failed:", error);
    if (String(error.code) === "6" || /ALREADY_EXISTS|already exists/i.test(error.message || "")) return json({ error: "This record already exists. Refresh and try again." }, 409);
    if (/Invalid|too large|required/.test(String(error.message))) return json({ error: error.message }, 400);
    return json({ error: "Could not save to Firebase. Verify server credentials and database availability." }, 503);
  }
}
