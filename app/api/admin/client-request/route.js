import { applyServiceWorkUpdate, workSnapshot } from "@/lib/serviceWorkUpdates";
import { GET as listServiceRequests, DELETE as deleteServiceRequest } from "../client-requests/route.js";
import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { getCurrentBillingAdminContext } from "@/lib/billingServerAuth";
import { hasAdminPermission } from "@/lib/adminPermissions";
import { writeAdminAuditLog } from "@/lib/adminAudit";
import { getBillingDb } from "@/lib/firebaseAdminBilling";
import { uploadBillingRequestPhoto } from "@/lib/billingRequestStorage";
import { checkRequestUpload, finishRequestUpload, prepareRequestUpload } from "@/lib/serviceRequestRecovery";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const COLLECTION = "billingClientRequests";
const SERVICE_TYPES = new Set([
  "CCTV Installation", "CCTV Repair", "Maintenance / AMC",
  "Access Control", "Smart Automation", "Other Service",
]);

async function requireAdmin(action) {
  const context = await getCurrentBillingAdminContext();
  if (!context) return null;
  if (!hasAdminPermission(context, "service", action)) return false;
  return context;
}

function reply(value, status = 200) {
  return NextResponse.json(value, {
    status, headers: { "Cache-Control": "no-store" },
  });
}

function asText(value, max) {
  return String(value ?? "").trim().slice(0, max);
}

// Admin New Service supports JSON as well as private Cloudinary photo attachments.
// PATCH accepts JSON/form fields only. Never accept client-supplied image URLs or IDs.
const MAX_PHOTOS = 3;
const MAX_IMAGE_BYTES = 1_200_000;
const MAX_MULTIPART_BYTES = 4_200_000;

function httpError(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function identifyPhoto(bytes) {
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) {
    return { mimeType: "image/jpeg", ext: "jpg" };
  }
  if (bytes.length >= 8 &&
    bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    return { mimeType: "image/png", ext: "png" };
  }
  if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" &&
      bytes.toString("ascii", 8, 12) === "WEBP") {
    return { mimeType: "image/webp", ext: "webp" };
  }
  return null;
}

async function readBody(request, { allowImages = false } = {}) {
  const type = String(request.headers.get("content-type") || "").toLowerCase();
  const declaredSize = Number(request.headers.get("content-length") || 0);
  const limit = allowImages ? MAX_MULTIPART_BYTES : 64 * 1024;
  if (declaredSize > limit) throw httpError("Request is too large.", 413);

  const origin = request.headers.get("origin");
  if (origin) {
    let validOrigin = false;
    try { validOrigin = new URL(origin).origin === new URL(request.url).origin; }
    catch { validOrigin = false; }
    if (!validOrigin) throw httpError("Request origin is not allowed.", 403);
  }

  let body;
  let images = [];
  if (type.includes("multipart/form-data")) {
    const data = await request.formData();
    images = data.getAll("images");
    if (images.length && !allowImages) {
      throw httpError("Photo attachments are only supported when creating a service.");
    }
    if (images.length > MAX_PHOTOS) {
      throw httpError("Attach no more than 3 photos.");
    }
    for (const [key, value] of data.entries()) {
      if (value && typeof value.arrayBuffer === "function" && key !== "images") {
        throw httpError("Unexpected file attachment field. Use images.");
      }
    }
    for (const file of images) {
      if (!file || typeof file.arrayBuffer !== "function") {
        throw httpError("Invalid photo attachment.");
      }
      if (file.size < 1 || file.size > MAX_IMAGE_BYTES) {
        throw httpError("Each photo must be smaller than 1.2 MB.", 413);
      }
    }
    body = Object.fromEntries(
      [...data.entries()]
        .filter(([, value]) => !value || typeof value.arrayBuffer !== "function")
        .map(([key, value]) => [key, String(value)])
    );
  } else if (type.includes("application/x-www-form-urlencoded")) {
    const raw = await request.text();
    if (raw.length > 64 * 1024) throw httpError("Request is too large.", 413);
    body = Object.fromEntries(new URLSearchParams(raw));
  } else if (type.includes("application/json") || type.includes("text/plain") || !type) {
    const raw = await request.text();
    if (raw.length > 64 * 1024) throw httpError("Request is too large.", 413);
    try { body = JSON.parse(raw); }
    catch { throw httpError("Invalid JSON body. Check the request payload."); }
  } else {
    throw httpError("Unsupported request format. Send JSON or multipart/form-data.", 415);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw httpError("Invalid request payload.");
  }
  return { body, images };
}

export async function GET(request) {
  return listServiceRequests(request);
}

export async function POST(request) {
  const admin = await requireAdmin("create");
  if (!admin) return reply({ error: admin === false ? "Service create permission required." : "Admin login required." }, admin === false ? 403 : 401);
  try {
    const { body, images } = await readBody(request, { allowImages: true });
    const name = asText(body.name, 100);
    const phone = asText(body.phone, 20);
    const email = asText(body.email, 150);
    const serviceType = asText(body.serviceType, 60);
    const city = asText(body.city, 120);
    const address = asText(body.address, 300);
    const description = asText(body.description, 2000);
    const preferredDate = asText(body.preferredDate, 10);
    const phoneDigits = phone.replace(/\D/g, "");

    if (name.length < 2) return reply({ error: "Enter customer name." }, 400);
    if (!/^[+\d ()-]+$/.test(phone) || phoneDigits.length < 10 || phoneDigits.length > 13) {
      return reply({ error: "Enter a valid phone number." }, 400);
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reply({ error: "Invalid email." }, 400);
    if (!SERVICE_TYPES.has(serviceType)) return reply({ error: "Choose a valid service." }, 400);
    if (city.length < 2) return reply({ error: "Enter locality or city." }, 400);
    if (description.length < 10) return reply({ error: "Enter at least 10 characters for the message." }, 400);
    if (preferredDate) {
      const date = new Date(`${preferredDate}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(preferredDate) ||
          Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== preferredDate) {
        return reply({ error: "Enter a valid preferred date." }, 400);
      }
    }

    // Validate magic bytes instead of trusting filename or browser MIME labels.
    const checkedPhotos = [];
    for (const photo of images) {
      const bytes = Buffer.from(await photo.arrayBuffer());
      if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) {
        return reply({ error: "Each photo must be smaller than 1.2 MB." }, 413);
      }
      const type = identifyPhoto(bytes);
      if (!type) return reply({ error: "Only JPEG, PNG and WebP photos are supported." }, 400);
      checkedPhotos.push({ bytes, ...type });
    }

    const db = getBillingDb();
    const ref = db.collection(COLLECTION).doc();
    const reference = `SR-${ref.id.slice(0, 10).toUpperCase()}`;
    const upload = await prepareRequestUpload(db, ref, checkedPhotos.length);
    const savedPhotos = [];
    try {
      for (const [index, photo] of checkedPhotos.entries()) {
        const uploaded = await uploadBillingRequestPhoto({
          requestId: ref.id, bytes: photo.bytes, photoId: upload.photoIds[index],
        });
        savedPhotos.push({
          storageProvider: "cloudinary",
          publicId: uploaded.public_id,
          format: String(uploaded.format || photo.ext).toLowerCase(),
          version: Number(uploaded.version || 0),
          contentType: photo.mimeType,
          size: Number(uploaded.bytes || photo.bytes.length),
        });
      }

      const record = {
        reference, name, phone, email, serviceType, city, address, description,
        preferredDate: preferredDate || null,
        status: "new", source: "admin_entry", consentToContact: false,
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
    await writeAdminAuditLog(admin, { action: "service.created", module: "service", targetId: ref.id, details: `Created service request ${reference}.` });
    if (!hasAdminPermission(admin, "service", "view")) return reply({ success: true, id: ref.id }, 201);
    return reply({ success: true, id: ref.id, reference, imageCount: savedPhotos.length }, 201);
  } catch (error) {
    if (error?.status) return reply({ error: error.message }, error.status);
    console.error("Admin service request POST failed:", error?.code, error?.message);
    return reply({ error: "Could not save the service request or its photos. Check Cloudinary configuration." }, 503);
  }
}

export async function PATCH(request) {
  const admin = await requireAdmin("update");

  if (!admin) {
    return reply({
      error: admin === false
        ? "Service update permission required."
        : "Admin login required.",
    }, admin === false ? 403 : 401);
  }

  const canView = hasAdminPermission(admin, "service", "view");
  const rejectChange = (message, status) => canView
    ? httpError(message, status)
    : httpError("Could not apply the service request change.");

  try {
    const { body } = await readBody(request);

    const id = asText(body.id, 128);
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(id)) {
      return reply({ error: "Invalid service request ID." }, 400);
    }
    const db = getBillingDb();
    const docRef = db.collection(COLLECTION).doc(id);
    const changedBy = {
      id: asText(admin.id, 128), name: asText(admin.name, 100) || "Admin",
      email: asText(admin.email, 150), role: asText(admin.role, 30),
    };

    const result = await applyServiceWorkUpdate({
      db, docRef, body, changedBy,
      rejectChange: rejectChange,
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
    });
  } catch (error) {
    if (error?.status) {
      return reply({ error: error.message }, error.status);
    }

    console.error(
      "Admin service request PATCH failed:",
      error?.code,
      error?.message
    );

    return reply({ error: "Could not update service status." }, 503);
  }
}

export async function DELETE(request) {
  return deleteServiceRequest(request);
}
