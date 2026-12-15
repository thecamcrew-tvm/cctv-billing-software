import "server-only";
import { getBillingDb } from "@/lib/firebaseAdminBilling";

export const SECTION_COLLECTIONS = {
  invoices: "camCrewInvoices",
  customers: "camCrewCustomers",
  products: "camCrewProducts",
};
export const SETTINGS_DOC_PATH = "camCrewConfig/businessSettings";

export function assertValidRecordId(id) {
  if (
    typeof id !== "string" ||
    !id.trim() ||
    id.length > 180 ||
    id === "." || id === ".." ||
    id.includes("/") || id.includes("\\")
  ) {
    throw new Error("Invalid record ID.");
  }
}

export function assertPlainObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("An object value is required.");
  }
  // Restrict payload to JSON-serializable data (app state is plain JSON).
  if (JSON.stringify(value).length > 250_000) {
    throw new Error("Record is too large.");
  }
}

export async function readBillingState(fields = { invoices: true, customers: true, products: true, settings: true }) {
  const db = getBillingDb();
  function select(section) {
    const projection = fields[section];
    if (!projection) return { docs: [] };
    const collection = db.collection(SECTION_COLLECTIONS[section]);
    if (projection === "count") {
      return collection.count().get().then(snapshot => ({ docs: [], count: snapshot.data().count }));
    }
    return (projection === true ? collection : collection.select(...projection)).get();
  }
  const [invoicesSnap, customersSnap, productsSnap, settingsSnap] =
    await Promise.all([
      select("invoices"),
      select("customers"),
      select("products"),
      fields.settings ? db.doc(SETTINGS_DOC_PATH).get() : { exists: false },
    ]);

  function records(snapshot) {
    return snapshot.docs.map((doc) => ({ ...doc.data(), id: doc.id }));
  }

  return {
    ...(customersSnap.count != null && { customerCount: customersSnap.count }),
    ...(productsSnap.count != null && { productCount: productsSnap.count }),
    invoices: records(invoicesSnap),
    customers: records(customersSnap),
    products: records(productsSnap),
    settings: settingsSnap.exists ? settingsSnap.data() : {},
  };
}
