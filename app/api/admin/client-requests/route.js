import { applyServiceWorkUpdate, formatServiceEquipmentEvent, getCollectedEquipment, workSnapshot } from "@/lib/serviceWorkUpdates";

import { NextResponse } from "next/server";
import {
  FieldPath,
  FieldValue,
  Timestamp,
} from "firebase-admin/firestore";
import { getCurrentBillingAdminContext } from "@/lib/billingServerAuth";
import { hasAdminPermission, hasAnyAdminPermission } from "@/lib/adminPermissions";
import { SECTION_COLLECTIONS } from "@/lib/billingFirestoreModel";
import { writeAdminAuditLog } from "@/lib/adminAudit";
import { getBillingDb } from "@/lib/firebaseAdminBilling";
import { uploadBillingRequestPhoto } from "@/lib/billingRequestStorage";
import { checkRequestUpload, finishRequestUpload, prepareRequestUpload, scheduleServiceDeletion, undoServiceDeletion } from "@/lib/serviceRequestRecovery";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const COLLECTION = "billingClientRequests";

const PROGRESS_STAGES = new Set([
  "Inspection Started",
  "Work Started",
  "Awaiting Delivery",
]);

const STATUSES = new Set([
  "new",
  "in_progress",
  "completed",
  "cancelled",
]);

const PRIORITIES = new Set([
  "low",
  "normal",
  "high",
  "urgent",
]);

const SERVICE_TYPES = new Set([
  "CCTV Installation",
  "CCTV Repair",
  "Maintenance / AMC",
  "Access Control",
  "Smart Automation",
  "Other Service",
]);

const MAX_PHOTOS = 3;
const MAX_IMAGE_BYTES = 1_200_000;
const MAX_MULTIPART_BYTES = 4_200_000;

async function requireAdmin(action) {
  const context = await getCurrentBillingAdminContext();

  if (!context) return null;

  if (!hasAdminPermission(context, "service", action)) {
    return false;
  }

  return context;
}

function reply(value, status = 200) {
  return NextResponse.json(value, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function asText(value, max) {
  return String(value ?? "").trim().slice(0, max);
}

function asIso(value) {
  if (value && typeof value.toDate === "function") {
    return value.toDate().toISOString();
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  return null;
}

function httpError(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function writeRequestError(canView, message, status) {
  return canView
    ? httpError(message, status)
    : httpError("Could not apply the service request change.");
}

function identifyPhoto(bytes) {
  if (
    bytes.length >= 3 &&
    bytes[0] === 255 &&
    bytes[1] === 216 &&
    bytes[2] === 255
  ) {
    return { mimeType: "image/jpeg", ext: "jpg" };
  }

  if (
    bytes.length >= 8 &&
    bytes.subarray(0, 8).equals(
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
    )
  ) {
    return { mimeType: "image/png", ext: "png" };
  }

  if (
    bytes.length >= 12 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  ) {
    return { mimeType: "image/webp", ext: "webp" };
  }

  return null;
}

async function readBody(request, { allowImages = false } = {}) {
  const type = String(
    request.headers.get("content-type") || ""
  ).toLowerCase();

  const declaredSize = Number(
    request.headers.get("content-length") || 0
  );

  const limit = allowImages
    ? MAX_MULTIPART_BYTES
    : 64 * 1024;

  if (declaredSize > limit) {
    throw httpError("Request is too large.", 413);
  }

  // Preserve Origin / CSRF protection.
  // Supports reverse proxies.
  const origin = request.headers.get("origin");

  if (origin) {
    let validOrigin = false;

    try {
      const requestUrl = new URL(request.url);

      const forwardedHost = request.headers
        .get("x-forwarded-host")
        ?.split(",")[0]
        .trim();

      const forwardedProto = request.headers
        .get("x-forwarded-proto")
        ?.split(",")[0]
        .trim()
        .toLowerCase();

      const host =
        forwardedHost ||
        request.headers.get("host") ||
        requestUrl.host;

      const protocol =
        forwardedProto === "http" ||
        forwardedProto === "https"
          ? forwardedProto
          : requestUrl.protocol.replace(":", "");

      const expectedOrigin = new URL(
        `${protocol}://${host}`
      ).origin;

      const suppliedOrigin = new URL(origin);

      validOrigin =
        ["http:", "https:"].includes(
          suppliedOrigin.protocol
        ) &&
        suppliedOrigin.origin === expectedOrigin;
    } catch {
      validOrigin = false;
    }

    if (!validOrigin) {
      throw httpError(
        "Request origin is not allowed.",
        403
      );
    }
  }

  let body;
  let images = [];

  if (type.includes("multipart/form-data")) {
    const data = await request.formData();

    images = data.getAll("images");

    if (images.length && !allowImages) {
      throw httpError(
        "Photo attachments are only supported when creating a service."
      );
    }

    if (images.length > MAX_PHOTOS) {
      throw httpError("Attach no more than 3 photos.");
    }

    for (const [key, value] of data.entries()) {
      if (
        value &&
        typeof value.arrayBuffer === "function" &&
        key !== "images"
      ) {
        throw httpError(
          "Unexpected file attachment field. Use images."
        );
      }
    }

    for (const file of images) {
      if (
        !file ||
        typeof file.arrayBuffer !== "function"
      ) {
        throw httpError("Invalid photo attachment.");
      }

      if (
        file.size < 1 ||
        file.size > MAX_IMAGE_BYTES
      ) {
        throw httpError(
          "Each photo must be smaller than 1.2 MB.",
          413
        );
      }
    }

    body = Object.fromEntries(
      [...data.entries()]
        .filter(
          ([, value]) =>
            !value ||
            typeof value.arrayBuffer !== "function"
        )
        .map(([key, value]) => [
          key,
          String(value),
        ])
    );
  } else if (
    type.includes("application/x-www-form-urlencoded")
  ) {
    const raw = await request.text();

    if (raw.length > 64 * 1024) {
      throw httpError("Request is too large.", 413);
    }

    body = Object.fromEntries(
      new URLSearchParams(raw)
    );
  } else if (
    type.includes("application/json") ||
    type.includes("text/plain") ||
    !type
  ) {
    const raw = await request.text();

    if (raw.length > 64 * 1024) {
      throw httpError("Request is too large.", 413);
    }

    try {
      body = JSON.parse(raw);
    } catch {
      throw httpError(
        "Invalid JSON body. Check the request payload."
      );
    }
  } else {
    throw httpError(
      "Unsupported request format. Send JSON or multipart/form-data.",
      415
    );
  }

  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body)
  ) {
    throw httpError("Invalid request payload.");
  }

  return { body, images };
}

function validRequestId(id) {
  return /^[A-Za-z0-9_-]{8,128}$/.test(id);
}

function getAdminIdentity(admin) {
  return {
    id: asText(admin.id, 128),
    name: asText(admin.name, 100) || "Admin",
    email: asText(admin.email, 150),
    role: asText(admin.role, 30),
  };
}

function formatHistory(historyDoc) {
  const history = historyDoc.data();

  return {
    id: historyDoc.id,
    type: history.type || "status",
    status: STATUSES.has(history.status)
      ? history.status
      : "new",
    progressStage: asText(history.progressStage, 120),
    workCategory: asText(history.workCategory, 40),
    workProgress: asText(history.workProgress, 60),
    customWorkProgress: asText(history.customWorkProgress, 120),
    previousStatus: STATUSES.has(history.previousStatus) ? history.previousStatus : null,
    equipment: formatServiceEquipmentEvent(history),
    description: asText(history.description, 2000),
    changedAt: asIso(history.changedAt),
    changedBy: {
      id: asText(history.changedBy?.id, 128),
      name: asText(history.changedBy?.name, 100),
      email: asText(history.changedBy?.email, 150),
      role: asText(history.changedBy?.role, 30),
    },
  };
}

function formatPrivateNote(noteDoc) {
  const note = noteDoc.data();

  return {
    id: noteDoc.id,
    note: asText(note.note, 2000),
    createdAt: asIso(note.createdAt),
    createdBy: {
      id: asText(note.createdBy?.id, 128),
      name: asText(note.createdBy?.name, 100),
      email: asText(note.createdBy?.email, 150),
      role: asText(note.createdBy?.role, 30),
    },
  };
}

async function getPrivateNotes(docRef) {
  const snapshot = await docRef
    .collection("privateNotes")
    .orderBy("createdAt", "desc")
    .limit(50)
    .get();

  return snapshot.docs.map(formatPrivateNote);
}

async function getStatusHistory(docRef) {
  const snapshot = await docRef
    .collection("statusHistory")
    .orderBy("changedAt", "desc")
    .limit(50)
    .get();

  return snapshot.docs.map(formatHistory);
}

function parseFollowUp(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  if (typeof value !== "string") {
    throw httpError("Invalid follow-up date and time.");
  }

  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) {
    throw httpError("Invalid follow-up date and time.");
  }

  return Timestamp.fromDate(date);
}

// ==========================================================
// GET — LOAD SERVICE REQUESTS, HISTORY AND PRIVATE NOTES
// ==========================================================

function formatRequest(doc, admin, linkedInvoice) {
  const data = doc.data();
  const mayViewInvoice = hasAdminPermission(admin, "invoices", "view");
  const maySeeBilling = mayViewInvoice || hasAnyAdminPermission(admin, [["newInvoice", "create"], ["invoices", "create"]]);
  return {
    id: doc.id,
    name: asText(data.name, 100),
    phone: asText(data.phone, 20),
    email: asText(data.email, 150),
    serviceType: asText(data.serviceType, 60),
    city: asText(data.city, 120),
    address: asText(data.address, 300),
    description: asText(data.description, 2000),
    reference: asText(data.reference, 40),
    ...(maySeeBilling ? { billingState: data.billingInvoiceId ? "invoice" : data.billingDraftActive ? "draft" : "none" } : {}),
    ...(mayViewInvoice && data.billingInvoiceId ? { linkedInvoiceId: asText(data.billingInvoiceId, 180) } : {}),
    ...(mayViewInvoice && linkedInvoice ? { billingPaymentStatus: linkedInvoice.status } : {}),

    images: (
      Array.isArray(data.images)
        ? data.images
        : []
    )
      .slice(0, 3)
      .map((image, index) =>
        image?.storageProvider === "cloudinary" &&
        image?.publicId
          ? {
              index,
              url:
                `/api/admin/client-requests/image?requestId=${encodeURIComponent(doc.id)}&index=${index}`,
            }
          : null
      )
      .filter(Boolean),

    preferredDate: asText(data.preferredDate, 10),

    status: STATUSES.has(data.status)
      ? data.status
      : "new",

    ...workSnapshot(data),

    priority: PRIORITIES.has(data.priority)
      ? data.priority
      : "normal",

    assignedTechnician: asText(
      data.assignedTechnician,
      100
    ),

    followUpAt: asIso(data.followUpAt),

    source: asText(data.source, 40) || "public_website",
    createdAt: asIso(data.createdAt),
    updatedAt: asIso(data.updatedAt),
  };
}

async function readLinkedInvoices(db, requests, admin, details = false) {
  if (!hasAdminPermission(admin, "invoices", "view")) return new Map();
  const ids = new Set(requests.map((doc) => doc.get("billingInvoiceId"))
    .filter((id) => typeof id === "string" && id.length <= 180 && id !== "." && id !== ".." && !id.includes("/")));
  if (!ids.size) return new Map();
  const fields = details ? ["status", "date", "total", "paidAmount", "invoiceCreatedAt", "invoiceCreatedBy"] : ["status"];
  const refs = [...ids].map((id) => db.collection(SECTION_COLLECTIONS.invoices).doc(id));
  const invoices = await db.getAll(...refs, { fieldMask: fields });
  return new Map(invoices.filter((doc) => doc.exists).map((doc) => [doc.id, { id: doc.id, ...doc.data() }]));
}

function pageCursor(doc) {
  const createdAt = doc.get("createdAt");
  const value = createdAt instanceof Timestamp
    ? { seconds: createdAt.seconds, nanoseconds: createdAt.nanoseconds }
    : createdAt;
  return Buffer.from(JSON.stringify([value, doc.id])).toString("base64url");
}

function readCursor(token) {
  try {
    if (!/^[A-Za-z0-9_-]{1,8192}$/.test(token)) throw new Error();
    const decoded = JSON.parse(Buffer.from(token, "base64url").toString("utf8"));
    if (!Array.isArray(decoded) || decoded.length !== 2) throw new Error();
    const [value, id] = decoded;
    if (typeof id !== "string" || !id || id.includes("/") || id === "." || id === ".." || Buffer.byteLength(id) > 1500) {
      throw new Error();
    }
    if (value && Number.isInteger(value.seconds) && Number.isInteger(value.nanoseconds)) {
      return [new Timestamp(value.seconds, value.nanoseconds), id];
    }
    if (value === null || typeof value === "string" || typeof value === "boolean" || Number.isFinite(value)) {
      return [value, id];
    }
  } catch {
    throw httpError("Invalid request cursor.");
  }
  throw httpError("Invalid request cursor.");
}

export async function GET(request) {
  const admin = await requireAdmin("view");

  if (!admin) {
    return reply(
      {
        error:
          admin === false
            ? "Service view permission required."
            : "Admin login required.",
      },
      admin === false ? 403 : 401
    );
  }

  try {
    const params = new URL(request.url).searchParams;
    const db = getBillingDb();
    const collection = db.collection(COLLECTION);
    const detailId = params.get("id");
    const mode = params.get("mode");

    if (detailId !== null) {
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(detailId)) throw httpError("Invalid service request ID.");
      const doc = await collection.doc(detailId).get();
      if (!doc.exists || doc.data().deletingAt) throw httpError("Service request not found.", 404);

      const equipmentAfter = params.get("equipmentAfter");
      const details = formatRequest(doc, admin);
      const equipmentPage = details.hasCollectedEquipment || equipmentAfter !== null
        ? getCollectedEquipment(doc.ref, equipmentAfter)
        : { equipment: [], nextEquipmentCursor: null };

      if (equipmentAfter !== null) {
        return reply({ success: true, request: { ...details, ...await equipmentPage } });
      }

      const [statusHistory, privateNotes, collected, linked] = await Promise.all([
        getStatusHistory(doc.ref),
        params.get("include") === "notes" ? getPrivateNotes(doc.ref) : [],
        equipmentPage,
        readLinkedInvoices(db, [doc], admin, true),
      ]);
      const billingInvoice = linked.get(doc.get("billingInvoiceId"));
      return reply({ success: true, request: {
        ...details, statusHistory, privateNotes, ...collected,
        ...(billingInvoice ? { billingInvoice } : {}),
        latestEquipmentReturnedAt: details.latestEquipmentReturnedAt ||
          collected.equipment.find((item) => item.state === "returned" && item.returnedAt)?.returnedAt || null,
        usedProgressStages: [...new Set(statusHistory.map((entry) => entry.progressStage).filter((stage) => PROGRESS_STAGES.has(stage)))],
      } });
    }

    const ordered = collection.orderBy("createdAt", "desc").orderBy(FieldPath.documentId(), "desc");
    if (mode === "notifications") {
      const snapshot = await ordered
        .select("status", "name", "serviceType", "description", "createdAt", "deletingAt")
        .limit(200)
        .get();
      const fresh = snapshot.docs.filter((doc) => {
        const { status, deletingAt } = doc.data();
        return !deletingAt && (!STATUSES.has(status) || status === "new");
      });
      return reply({ success: true, count: fresh.length, requests: fresh.slice(0, 5).map((doc) => ({
        id: doc.id,
        name: asText(doc.get("name"), 100),
        serviceType: asText(doc.get("serviceType"), 60),
        description: asText(doc.get("description"), 120),
        createdAt: asIso(doc.get("createdAt")),
      })) });
    }
    if (mode !== null) throw httpError("Invalid request mode.");

    const rawLimit = params.get("limit") ?? "25";
    if (!/^(?:[1-9]|[1-4][0-9]|50)$/.test(rawLimit)) throw httpError("Limit must be between 1 and 50.");
    const limit = Number(rawLimit);
    const cursor = params.get("cursor");
    const query = cursor === null ? ordered : ordered.startAfter(...readCursor(cursor));
    const snapshot = await query.limit(limit + 1).get();
    const docs = snapshot.docs.slice(0, limit);
    const nextCursor = snapshot.docs.length > limit ? pageCursor(docs.at(-1)) : null;
    const visible = docs.filter((doc) => !doc.data().deletingAt);
    const linked = await readLinkedInvoices(db, visible, admin);
    return reply({
      success: true,
      requests: visible.map((doc) => formatRequest(doc, admin, linked.get(doc.get("billingInvoiceId")))),
      nextCursor,
    });
  } catch (error) {
    if (error?.status) return reply({ error: error.message }, error.status);
    console.error("Admin service request GET failed:", error?.code, error?.message);
    return reply({ error: "Unable to load requests. Check Firestore access permissions." }, 503);
  }
}

// ==========================================================
// POST — CREATE ADMIN SERVICE REQUEST
// ==========================================================

export async function POST(request) {
  const admin = await requireAdmin("create");

  if (!admin) {
    return reply(
      {
        error:
          admin === false
            ? "Service create permission required."
            : "Admin login required.",
      },
      admin === false ? 403 : 401
    );
  }

  try {
    const { body, images } = await readBody(
      request,
      { allowImages: true }
    );

    const name = asText(body.name, 100);
    const phone = asText(body.phone, 20);
    const email = asText(body.email, 150);
    const serviceType = asText(body.serviceType, 60);
    const city = asText(body.city, 120);
    const address = asText(body.address, 300);
    const description = asText(body.description, 2000);
    const preferredDate = asText(body.preferredDate, 10);

    const phoneDigits = phone.replace(/\D/g, "");

    if (name.length < 2) {
      return reply(
        { error: "Enter customer name." },
        400
      );
    }

    if (
      !/^[+\d ()-]+$/.test(phone) ||
      phoneDigits.length < 10 ||
      phoneDigits.length > 13
    ) {
      return reply(
        { error: "Enter a valid phone number." },
        400
      );
    }

    if (
      email &&
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ) {
      return reply({ error: "Invalid email." }, 400);
    }

    if (!SERVICE_TYPES.has(serviceType)) {
      return reply(
        { error: "Choose a valid service." },
        400
      );
    }

    if (city.length < 2) {
      return reply(
        { error: "Enter locality or city." },
        400
      );
    }

    if (description.length < 10) {
      return reply(
        {
          error:
            "Enter at least 10 characters for the message.",
        },
        400
      );
    }

    if (preferredDate) {
      const date = new Date(
        `${preferredDate}T00:00:00Z`
      );

      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(preferredDate) ||
        Number.isNaN(date.getTime()) ||
        date.toISOString().slice(0, 10) !== preferredDate
      ) {
        return reply(
          { error: "Enter a valid preferred date." },
          400
        );
      }
    }

    const checkedPhotos = [];

    for (const photo of images) {
      const bytes = Buffer.from(
        await photo.arrayBuffer()
      );

      if (
        !bytes.length ||
        bytes.length > MAX_IMAGE_BYTES
      ) {
        return reply(
          {
            error:
              "Each photo must be smaller than 1.2 MB.",
          },
          413
        );
      }

      const type = identifyPhoto(bytes);

      if (!type) {
        return reply(
          {
            error:
              "Only JPEG, PNG and WebP photos are supported.",
          },
          400
        );
      }

      checkedPhotos.push({
        bytes,
        ...type,
      });
    }

    const db = getBillingDb();
    const ref = db.collection(COLLECTION).doc();

    const reference =
      `SR-${ref.id.slice(0, 10).toUpperCase()}`;

    const upload = await prepareRequestUpload(db, ref, checkedPhotos.length);
    const savedPhotos = [];

    try {
      for (const [index, photo] of checkedPhotos.entries()) {
        const uploaded =
          await uploadBillingRequestPhoto({
            requestId: ref.id,
            bytes: photo.bytes, photoId: upload.photoIds[index],
          });

        savedPhotos.push({
          storageProvider: "cloudinary",
          publicId: uploaded.public_id,
          format: String(
            uploaded.format || photo.ext
          ).toLowerCase(),
          version: Number(uploaded.version || 0),
          contentType: photo.mimeType,
          size: Number(
            uploaded.bytes || photo.bytes.length
          ),
        });
      }

      const record = {
        reference,
        name,
        phone,
        email,
        serviceType,
        city,
        address,
        description,
        preferredDate: preferredDate || null,

        status: "new",
        progressStage: "",

        priority: "normal",
        assignedTechnician: "",
        followUpAt: null,

        source: "admin_entry",
        consentToContact: false,
        images: savedPhotos,

        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      };

      await db.runTransaction(async (transaction) => {
        await checkRequestUpload(transaction, upload);
        transaction.create(ref, record);
        finishRequestUpload(transaction, upload);
      });
    } catch (error) {
      // A lost acknowledgement can still mean the record and its images were committed.
      const saved = await ref.get().catch(() => null);
      if (!saved?.exists) throw error;
    }

    await writeAdminAuditLog(admin, {
      action: "service.created",
      module: "service",
      targetId: ref.id,
      details: `Created service request ${reference}.`,
    });

    if (!hasAdminPermission(admin, "service", "view")) {
      return reply({ success: true, id: ref.id }, 201);
    }

    return reply(
      {
        success: true,
        id: ref.id,
        reference,
        imageCount: savedPhotos.length,
      },
      201
    );
  } catch (error) {
    if (error?.status) {
      return reply(
        { error: error.message },
        error.status
      );
    }

    console.error(
      "Admin service request POST failed:",
      error?.code,
      error?.message
    );

    return reply(
      {
        error:
          "Could not save the service request or its photos. Check Cloudinary configuration.",
      },
      503
    );
  }
}

// ==========================================================
// PATCH — STATUS, STAGE, PRIVATE NOTES AND SERVICE DETAILS
// ==========================================================

export async function PATCH(request) {
  const admin = await requireAdmin("update");

  if (!admin) {
    return reply(
      {
        error:
          admin === false
            ? "Service update permission required."
            : "Admin login required.",
      },
      admin === false ? 403 : 401
    );
  }

  const canView = hasAdminPermission(admin, "service", "view");

  try {
    const { body } = await readBody(request);

    const id = asText(body.id, 128);

    if (!validRequestId(id)) {
      return reply(
        { error: "Invalid service request ID." },
        400
      );
    }

    const db = getBillingDb();

    const docRef = db
      .collection(COLLECTION)
      .doc(id);

    const changedBy = getAdminIdentity(admin);
    const action = asText(body.action, 40);
    const requestSnapshot =
      action === "add_note" || action === "update_details"
        ? await docRef.get()
        : null;

    if (requestSnapshot && (!requestSnapshot.exists || requestSnapshot.data()?.deletingAt)) {
      throw writeRequestError(canView, "Service request not found.", 404);
    }

    // ------------------------------------------------------
    // ACTION 1: ADD PRIVATE ADMIN NOTE
    // ------------------------------------------------------

    if (action === "add_note") {
      const note = asText(body.note, 2000);

      if (!note) {
        return reply(
          { error: "Enter a note before saving." },
          400
        );
      }

      if (String(body.note ?? "").trim().length > 2000) {
        return reply(
          { error: "Note cannot exceed 2000 characters." },
          400
        );
      }

      const noteRef = docRef
        .collection("privateNotes")
        .doc();



      await db.runTransaction(async (transaction) => {
        const record = await transaction.get(docRef);
        if (!record.exists || record.data()?.deletingAt) {
          throw writeRequestError(canView, "Service request not found.", 404);
        }
        transaction.set(noteRef, { note, createdAt: FieldValue.serverTimestamp(), createdBy: changedBy });
        transaction.update(docRef, { updatedAt: FieldValue.serverTimestamp() });
      });

      await writeAdminAuditLog(admin, {
        action: "service.private_note_added",
        module: "service",
        targetId: id,
        details:
          `Added a private admin note to service request ${requestSnapshot.data()?.reference || id}.`,
      });

      if (!canView) {
        return reply({ success: true, id });
      }

      const savedNote = await noteRef.get();

      return reply({
        success: true,
        note: formatPrivateNote(savedNote),
        privateNotes: await getPrivateNotes(docRef),
      });
    }

    // ------------------------------------------------------
    // ACTION 2: UPDATE PRIORITY / TECHNICIAN / FOLLOW-UP
    // ------------------------------------------------------

    if (action === "update_details") {
      const updates = {};

      if (Object.hasOwn(body, "priority")) {
        const priority = asText(body.priority, 20);

        if (!PRIORITIES.has(priority)) {
          return reply(
            { error: "Choose a valid priority." },
            400
          );
        }

        updates.priority = priority;
      }

      if (Object.hasOwn(body, "assignedTechnician")) {
        const technician = asText(
          body.assignedTechnician,
          100
        );

        if (
          String(body.assignedTechnician ?? "").trim().length > 100
        ) {
          return reply(
            {
              error:
                "Technician name cannot exceed 100 characters.",
            },
            400
          );
        }

        updates.assignedTechnician = technician;
      }

      if (Object.hasOwn(body, "followUpAt")) {
        updates.followUpAt = parseFollowUp(
          body.followUpAt
        );
      }

      if (!Object.keys(updates).length) {
        return reply(
          { error: "No service details were provided." },
          400
        );
      }

      updates.updatedAt = FieldValue.serverTimestamp();

      await db.runTransaction(async (transaction) => {
        const record = await transaction.get(docRef);
        if (!record.exists || record.data()?.deletingAt) {
          throw writeRequestError(canView, "Service request not found.", 404);
        }
        transaction.update(docRef, updates);
      });

      const detailLabels = [];

      if (Object.hasOwn(updates, "priority")) {
        detailLabels.push(
          `priority: ${updates.priority}`
        );
      }

      if (Object.hasOwn(updates, "assignedTechnician")) {
        detailLabels.push(
          `technician: ${updates.assignedTechnician || "Unassigned"}`
        );
      }

      if (Object.hasOwn(updates, "followUpAt")) {
        detailLabels.push(
          `follow-up: ${
            updates.followUpAt
              ? updates.followUpAt.toDate().toISOString()
              : "Cleared"
          }`
        );
      }

      await writeAdminAuditLog(admin, {
        action: "service.details_updated",
        module: "service",
        targetId: id,
        details:
          `Updated service request ${requestSnapshot.data()?.reference || id}: ${detailLabels.join(", ")}.`,
      });

      if (!canView) {
        return reply({ success: true, id });
      }

      const updatedSnapshot = await docRef.get();
      const updatedData = updatedSnapshot.data() || {};

      return reply({
        success: true,
        id,
        priority: PRIORITIES.has(updatedData.priority)
          ? updatedData.priority
          : "normal",
        assignedTechnician: asText(
          updatedData.assignedTechnician,
          100
        ),
        followUpAt: asIso(updatedData.followUpAt),
      });
    }

    // ------------------------------------------------------
    // ACTION 3: EXISTING STATUS / PROGRESS UPDATE
    // ------------------------------------------------------

    const result = await applyServiceWorkUpdate({
      db, docRef, body, changedBy,
      rejectChange: (message, status) => writeRequestError(canView, message, status),
    });

    if (!result.replay) {
      await writeAdminAuditLog(admin, {
        action: result.auditAction,
        module: "service",
        targetId: id,
        details: result.auditDetails,
      });
    }

    if (!canView) return reply({ success: true, id });

    return reply({
      success: true,
      id,
      status: result.status,
      ...workSnapshot(result.returnedEquipment
        ? { ...result, latestEquipmentReturnedAt: (await docRef.get()).data()?.latestEquipmentReturnedAt }
        : result),
      historyId: result.historyId,
      statusHistory: await getStatusHistory(docRef),
    });
  } catch (error) {
    if (error?.status) {
      return reply(
        { error: error.message },
        error.status
      );
    }

    console.error(
      "Admin service request PATCH failed:",
      error?.code,
      error?.message
    );

    return reply(
      {
        error:
          "Could not update the service request.",
      },
      503
    );
  }
}

// DELETE schedules removal. An Undo command cancels the same pending job.
export async function DELETE(request) {
  const admin = await requireAdmin("delete");
  if (!admin) {
    return reply({ error: admin === false ? "Service delete permission required." : "Admin login required." }, admin === false ? 403 : 401);
  }

  const canView = hasAdminPermission(admin, "service", "view");
  try {
    const { body } = await readBody(request);
    const { id, action = "schedule", token } = body;
    if (typeof id !== "string" || !validRequestId(id)) return reply({ error: "Invalid service request ID." }, 400);
    if (!["schedule", "undo"].includes(action) ||
        (action === "undo" && (typeof token !== "string" || !/^[0-9a-f-]{36}$/.test(token)))) {
      return reply({ error: "Invalid deletion action." }, 400);
    }

    const db = getBillingDb();
    const record = db.collection(COLLECTION).doc(id);
    if (action === "undo") {
      await undoServiceDeletion(db, record, token);
      await writeAdminAuditLog(admin, {
        action: "service.deletion_undone", module: "service", targetId: id,
        details: "Pending service request deletion cancelled.",
      });
      return reply({ success: true, id });
    }

    const result = await scheduleServiceDeletion(db, record);
    if (!result) return canView
      ? reply({ error: "Service request not found. Refresh the list." }, 404)
      : reply({ error: "Could not apply the service request change." }, 400);

    if (result.scheduled) {
      await writeAdminAuditLog(admin, {
        action: "service.deletion_pending", module: "service", targetId: id,
        details: "Service request deletion scheduled with a ten-second Undo window.",
      });
    }
    return reply({
      success: true, id, pending: true, token: result.token,
      deadline: result.deadline, serverNow: Date.now(),
    }, 202);
  } catch (error) {
    if (error?.status) {
      if (!canView && error.status === 409) {
        return reply({ error: "Could not apply the service request change." }, 400);
      }
      return reply({ error: error.message }, error.status);
    }
    console.error("Admin service request DELETE failed:", error?.code);
    return reply({ error: "Could not apply the deletion request. Please retry." }, 503);
  }
}
