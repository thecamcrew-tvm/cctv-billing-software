import { notFound, redirect } from "next/navigation";
import { getCurrentBillingAdminContext } from "@/lib/billingServerAuth";
import { hasAdminPermission } from "@/lib/adminPermissions";
import { assertValidRecordId, SECTION_COLLECTIONS, SETTINGS_DOC_PATH } from "@/lib/billingFirestoreModel";
import { getBillingDb } from "@/lib/firebaseAdminBilling";
import { catalogueResponse, invoiceResponse } from "@/lib/inventoryVisibility";
import BillClient from "./BillClient";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function BillPage({ searchParams }) {
  const context = await getCurrentBillingAdminContext();
  if (!context) redirect("/admin/login");
  const id = (await searchParams).invoice;
  const canPrint = hasAdminPermission(context, "invoices", "print");
  const canCreate = hasAdminPermission(context, "newInvoice", "create") || hasAdminPermission(context, "invoices", "create");
  if (id === undefined) {
    if (!canPrint && !canCreate) redirect("/admin/dashboard?access=denied");
    return <BillClient standalone canEdit={false} canPrint={canPrint || canCreate} />;
  }
  if (!canPrint && !hasAdminPermission(context, "invoices", "view")) redirect("/admin/dashboard?access=denied");
  try { assertValidRecordId(id); } catch { notFound(); }

  const canEdit = hasAdminPermission(context, "invoices", "update");
  const db = getBillingDb();
  const invoiceSnapshot = await db.collection(SECTION_COLLECTIONS.invoices).doc(id).get();
  if (!invoiceSnapshot.exists) notFound();
  const invoice = { ...invoiceSnapshot.data(), id };
  const [settingsDoc, catalogue, customer, customerCatalogue] = await Promise.all([
    db.doc(SETTINGS_DOC_PATH).get(),
    canEdit && (canCreate || hasAdminPermission(context, "products", "view"))
      ? db.collection(SECTION_COLLECTIONS.products).get() : null,
    typeof invoice.customerId === "string" && invoice.customerId && !/[\\/]/.test(invoice.customerId) && ![".", ".."].includes(invoice.customerId)
      && !canEdit ? db.collection(SECTION_COLLECTIONS.customers).doc(invoice.customerId).get() : null,
    canEdit ? db.collection(SECTION_COLLECTIONS.customers).get() : null,
  ]);
  const settings = settingsDoc.data() || {};
  const fields = ["invoiceBranding", "company", "subtitle", "address", "phone", "email", "notes"];
  if (canPrint || canCreate) fields.push("bankAccountName", "bankName", "bankAccountNumber", "bankIfsc", "bankBranch", "bankUpiId");
  const serializable = value => JSON.parse(JSON.stringify(value));
  return <BillClient standalone canEdit={canEdit} canPrint={canPrint} invoice={serializable(invoiceResponse(invoice, context))}
    customers={serializable(customerCatalogue?.docs.map(doc => ({ ...doc.data(), id: doc.id })) ||
      (customer?.exists ? [{ ...customer.data(), id: customer.id }] : []))}
    products={serializable(catalogue?.docs.map(doc => catalogueResponse({ ...doc.data(), id: doc.id }, context)) || [])}
    settings={serializable(Object.fromEntries(fields.filter(key => settings[key] !== undefined).map(key => [key, settings[key]])))} />;
}
