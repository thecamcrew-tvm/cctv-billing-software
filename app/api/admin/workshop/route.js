import { FieldPath } from "firebase-admin/firestore";
import { NextResponse } from "next/server";
import { hasAdminPermission } from "@/lib/adminPermissions";
import { getBillingAdminContext } from "@/lib/billingServerAuth";
import { getBillingDb } from "@/lib/firebaseAdminBilling";
import { EQUIPMENT_COLLECTION } from "@/lib/serviceWorkUpdates";

export const runtime = "nodejs";
const PAGE_SIZE = 25;
const reply = (data, status = 200) => NextResponse.json(data, {
  status, headers: { "Cache-Control": "private, no-store" },
});

export async function GET(request) {
  const admin = await getBillingAdminContext(request);
  if (!admin) return reply({ error: "Login required." }, 401);
  if (!hasAdminPermission(admin, "workshop", "view") || !hasAdminPermission(admin, "service", "view")) {
    return reply({ error: "Workshop and Service view permissions are required." }, 403);
  }
  const cursor = new URL(request.url).searchParams.get("cursor");
  if (cursor !== null && !/^billingClientRequests\/[\w-]{1,128}\/collectedEquipment\/[\w-]{1,128}$/.test(cursor)) {
    return reply({ error: "Invalid workshop cursor." }, 400);
  }
  try {
    const db = getBillingDb();
    let query = db.collectionGroup(EQUIPMENT_COLLECTION).orderBy(FieldPath.documentId());
    if (cursor) query = query.startAfter(db.doc(cursor));
    const snapshot = await query.select("productDetails", "collectedOn", "expectedReturnDate", "state").limit(PAGE_SIZE + 1).get();
    const page = snapshot.docs.slice(0, PAGE_SIZE);
    const parentRefs = new Map();
    for (const item of page) {
      const ref = item.ref.parent.parent;
      if (ref?.parent.path === "billingClientRequests") parentRefs.set(ref.path, ref);
    }
    const parents = parentRefs.size ? await db.getAll(...parentRefs.values(), {
      fieldMask: ["reference", "name", "deletingAt"],
    }) : [];
    const services = new Map(parents.filter((doc) => doc.exists && !doc.get("deletingAt")).map((doc) => [doc.ref.path, doc]));
    const equipment = page.flatMap((item) => {
      const service = services.get(item.ref.parent.parent?.path);
      if (!service) return [];
      return [{
        id: item.id, serviceId: service.id, reference: service.get("reference") || service.id,
        name: service.get("name") || "", ...item.data(),
      }];
    });
    return reply({ equipment, nextCursor: snapshot.size > PAGE_SIZE ? page.at(-1).ref.path : null });
  } catch (error) {
    console.error("Workshop list failed:", error?.code);
    return reply({ error: "Workshop records could not be loaded." }, 503);
  }
}
