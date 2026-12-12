import { FieldPath } from "firebase-admin/firestore";
import { NextResponse } from "next/server";
import { hasAdminPermission } from "@/lib/adminPermissions";
import { getBillingAdminContext } from "@/lib/billingServerAuth";
import { SECTION_COLLECTIONS } from "@/lib/billingFirestoreModel";
import { getBillingDb } from "@/lib/firebaseAdminBilling";

export const runtime = "nodejs";
const sections = [
  ["customers", SECTION_COLLECTIONS.customers, "name", ["name", "phone"]],
  ["products", SECTION_COLLECTIONS.products, "name", ["name", "number", "hsnSac"]],
  ["invoices", SECTION_COLLECTIONS.invoices, "customerName", [FieldPath.documentId(), "customerName"]],
  ["service", "billingClientRequests", "name", ["reference", "name"]],
];
const respond = (body, status = 200) => NextResponse.json(body, {
  status,
  headers: { "Cache-Control": "private, no-store" },
});

export async function GET(request) {
  const admin = await getBillingAdminContext(request);
  if (!admin) return respond({ error: "Login required." }, 401);
  const term = new URL(request.url).searchParams.get("q")?.trim() || "";
  if (term.length < 2 || term.length > 80 || /[\x00-\x1f\x7f]/.test(term)) {
    return respond({ error: "Enter 2 to 80 characters to search." }, 400);
  }
  try {
    const db = getBillingDb();
    const allowed = sections.filter(([module]) => hasAdminPermission(admin, module, "view"));
    const groups = await Promise.all(allowed.map(async ([module, collection, label, fields]) => {
      const results = await Promise.all(fields.map(async (field) => {
        if (typeof field !== "string" && (term.includes("/") || term === "." || term === "..")) return [];
        const snapshot = await db.collection(collection).orderBy(field).startAt(term).endAt(term + "\uf8ff")
          .select(label, ...(module === "service" ? ["deletingAt", "reference"] : [])).limit(8).get();
        return snapshot.docs.filter((doc) => module !== "service" || !doc.get("deletingAt")).map((doc) => ({
          module,
          id: doc.id,
          label: String(doc.get(label) || doc.id).slice(0, 120),
          reference: module === "service" ? doc.get("reference") || doc.id : doc.id,
        }));
      }));
      return [...new Map(results.flat().map((record) => [record.id, record])).values()].slice(0, 8);
    }));
    return respond({ results: groups.flat() });
  } catch (error) {
    console.error("Admin search failed:", error?.code);
    return respond({ error: "Search is temporarily unavailable." }, 503);
  }
}
