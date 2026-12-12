
import { NextResponse } from "next/server";
import {
  FieldValue,
  Timestamp,
} from "firebase-admin/firestore";
import { createHash } from "node:crypto";
import { isIP } from "node:net";

import { getBillingDb } from "@/lib/firebaseAdminBilling";

import {
  uploadBillingRequestPhoto,
  deleteBillingRequestPhoto,
} from "@/lib/billingRequestStorage";

import { checkRequestUpload, finishRequestUpload, prepareRequestUpload } from "@/lib/serviceRequestRecovery";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// ==========================================================
// CONFIGURATION
// ==========================================================

const COLLECTION = "billingClientRequests";

const RATE_LIMIT_COLLECTION =
  "billingClientRequestRateLimits";

const DUPLICATE_COLLECTION =
  "billingClientRequestDuplicates";

const MAX_IMAGES = 3;
const MAX_IMAGE_BYTES = 1_200_000;
const MAX_MULTIPART_BYTES = 4_200_000;
const MAX_JSON_BYTES = 12_000;

const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

const DUPLICATE_WINDOW_MS = 5 * 60 * 1000;
const PROCESSING_WINDOW_MS = 15 * 60 * 1000;

const TYPES = new Set([
  "CCTV Installation",
  "CCTV Repair",
  "Maintenance / AMC",
  "Access Control",
  "Smart Automation",
  "Other Service",
]);

// ==========================================================
// COMMON HELPERS
// ==========================================================

function httpError(message, status = 400) {
  return Object.assign(new Error(message), {
    status,
    isPublicError: true,
  });
}

function reject(error, status = 400, headers = {}) {
  return NextResponse.json(
    {
      success: false,
      error,
    },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
        ...headers,
      },
    }
  );
}

function successResponse(reference, imageCount) {
  return NextResponse.json(
    {
      success: true,
      reference,
      imageCount,
    },
    {
      status: 201,
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
}

function hash(value) {
  return createHash("sha256")
    .update(value)
    .digest("hex");
}

function timestampToMillis(value) {
  if (value && typeof value.toMillis === "function") {
    return value.toMillis();
  }

  return 0;
}

// ==========================================================
// TRUSTED CLIENT IP — VERCEL
// ==========================================================

function getClientIp(request) {
  if (process.env.VERCEL === "1") {
    const ip = request.headers
      .get("x-vercel-forwarded-for")
      ?.split(",")[0]
      ?.trim();

    if (ip && isIP(ip)) {
      // Normalize IPv6 representations.
      if (isIP(ip) === 6) {
        return new URL(`http://[${ip}]/`)
          .hostname
          .slice(1, -1);
      }

      return ip;
    }

    throw httpError(
      "Unable to verify request connection. Please try again.",
      503
    );
  }

  // Local development.
  if (process.env.NODE_ENV === "development") {
    return "127.0.0.1";
  }

  throw httpError(
    "Request connection verification is unavailable.",
    503
  );
}

// ==========================================================
// PERSISTENT RATE LIMITING
// Maximum 5 requests within any 15-minute window.
// ==========================================================

async function enforceRateLimit(db, request) {
  const ip = getClientIp(request);

  const key = hash(`service-request-ip:${ip}`);

  const rateRef = db
    .collection(RATE_LIMIT_COLLECTION)
    .doc(key);

  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(rateRef);

    const now = Date.now();
    const cutoff = now - RATE_LIMIT_WINDOW_MS;

    const existing = snapshot.exists
      ? snapshot.data()
      : {};

    const attempts = (
      Array.isArray(existing.attempts)
        ? existing.attempts
        : []
    )
      .map(timestampToMillis)
      .filter(
        (time) => time > cutoff && time <= now
      )
      .sort((a, b) => a - b);

    if (attempts.length >= RATE_LIMIT_MAX) {
      const retryAfter = Math.max(
        1,
        Math.ceil(
          (
            attempts[0] +
            RATE_LIMIT_WINDOW_MS -
            now
          ) / 1000
        )
      );

      const error = httpError(
        "Too many service requests. Please try again later.",
        429
      );

      error.retryAfter = retryAfter;

      throw error;
    }

    attempts.push(now);

    transaction.set(rateRef, {
      count: attempts.length,

      attempts: attempts.map((time) =>
        Timestamp.fromMillis(time)
      ),

      windowStartedAt: Timestamp.fromMillis(
        attempts[0]
      ),

      expiresAt: Timestamp.fromMillis(
        now + RATE_LIMIT_WINDOW_MS
      ),

      updatedAt: FieldValue.serverTimestamp(),
    });
  });
}

// ==========================================================
// DUPLICATE SUBMISSION FINGERPRINT
// ==========================================================

function normalizeFingerprintText(value) {
  return String(value ?? "")
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function createSubmissionFingerprint(fields, images) {
  const imageHashes = images
    .map((image) => hash(image.bytes))
    .sort();

  const normalized = {
    name: normalizeFingerprintText(fields.name),
    phone: fields.phoneDigits,
    email: normalizeFingerprintText(fields.email),
    serviceType: fields.serviceType,
    city: normalizeFingerprintText(fields.city),
    address: normalizeFingerprintText(fields.address),
    preferredDate: fields.preferredDate || "",
    description: normalizeFingerprintText(
      fields.description
    ),
    images: imageHashes,
  };

  return hash(JSON.stringify(normalized));
}

// ==========================================================
// RESERVE SUBMISSION
// Prevent simultaneous duplicate requests.
// ==========================================================

async function reserveSubmission(
  db,
  fingerprint,
  requestId
) {
  const duplicateRef = db
    .collection(DUPLICATE_COLLECTION)
    .doc(fingerprint);

  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(
      duplicateRef
    );

    const now = Date.now();

    if (snapshot.exists) {
      const existing = snapshot.data();

      const expiresAt = timestampToMillis(
        existing.expiresAt
      );

      if (expiresAt > now) {
        throw httpError(
          "An identical service request has already been submitted or is being processed. Please wait before trying again.",
          409
        );
      }
    }

    transaction.set(duplicateRef, {
      requestId,
      state: "processing",

      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),

      expiresAt: Timestamp.fromMillis(
        now + PROCESSING_WINDOW_MS
      ),
    });
  });

  return duplicateRef;
}

// ==========================================================
// RELEASE FAILED SUBMISSION RESERVATION
// ==========================================================

async function releaseSubmission(
  db,
  duplicateRef,
  requestId
) {
  if (!duplicateRef) return;

  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(
      duplicateRef
    );

    if (!snapshot.exists) return;

    const data = snapshot.data();

    if (
      data.requestId === requestId &&
      data.state === "processing"
    ) {
      transaction.delete(duplicateRef);
    }
  });
}

// ==========================================================
// ORIGIN / CSRF PROTECTION
// ==========================================================

function isAllowedRequestOrigin(request, origin) {
  // Preserve non-browser client compatibility.
  if (!origin) return true;

  try {
    const suppliedOrigin = new URL(origin);

    if (
      !["http:", "https:"].includes(
        suppliedOrigin.protocol
      )
    ) {
      return false;
    }

    const requestUrl = new URL(request.url);

    const forwardedHost = request.headers
      .get("x-forwarded-host")
      ?.split(",")[0]
      ?.trim();

    const forwardedProto = request.headers
      .get("x-forwarded-proto")
      ?.split(",")[0]
      ?.trim()
      ?.toLowerCase();

    const host =
      forwardedHost ||
      request.headers.get("host");

    const allowedOrigins = new Set([
      requestUrl.origin,
    ]);

    if (host) {
      const protocol =
        forwardedProto === "http" ||
        forwardedProto === "https"
          ? forwardedProto
          : requestUrl.protocol.replace(":", "");

      const forwardedOrigin = new URL(
        `${protocol}://${host}`
      ).origin;

      allowedOrigins.add(forwardedOrigin);
    }

    return allowedOrigins.has(
      suppliedOrigin.origin
    );
  } catch {
    return false;
  }
}

// ==========================================================
// IMAGE SIGNATURE VALIDATION
// ==========================================================

function sniffImageType(bytes) {
  // JPEG
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return {
      mimeType: "image/jpeg",
      ext: "jpg",
    };
  }

  // PNG
  if (
    bytes.length >= 8 &&
    bytes
      .subarray(0, 8)
      .equals(
        Buffer.from([
          137, 80, 78, 71, 13, 10, 26, 10,
        ])
      )
  ) {
    return {
      mimeType: "image/png",
      ext: "png",
    };
  }

  // WebP
  if (
    bytes.length >= 12 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  ) {
    return {
      mimeType: "image/webp",
      ext: "webp",
    };
  }

  return null;
}

// ==========================================================
// ACTUAL REQUEST SIZE VALIDATION
// ==========================================================

async function readLimitedBody(
  request,
  maxBytes,
  errorMessage
) {
  const sizeHeader = request.headers.get(
    "content-length"
  );

  if (sizeHeader !== null) {
    if (!/^\d+$/.test(sizeHeader)) {
      throw httpError(
        "Invalid request size.",
        400
      );
    }

    const declaredSize = Number(sizeHeader);

    if (
      !Number.isSafeInteger(declaredSize) ||
      declaredSize < 0
    ) {
      throw httpError(
        "Invalid request size.",
        400
      );
    }

    if (declaredSize > maxBytes) {
      throw httpError(errorMessage, 413);
    }
  }

  if (!request.body) {
    return Buffer.alloc(0);
  }

  const reader = request.body.getReader();

  const chunks = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      if (!value) continue;

      totalBytes += value.byteLength;

      if (totalBytes > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // Preserve the original size-limit error.
        }

        throw httpError(errorMessage, 413);
      }

      chunks.push(Buffer.from(value));
    }

    return Buffer.concat(chunks, totalBytes);
  } finally {
    reader.releaseLock();
  }
}

// ==========================================================
// READ JSON OR MULTIPART FORM DATA
// ==========================================================

async function readPayload(request) {
  const originalType =
    request.headers.get("content-type") || "";

  const type = originalType.toLowerCase();

  // --------------------------------------------------------
  // MULTIPART FORM DATA
  // --------------------------------------------------------

  if (type.includes("multipart/form-data")) {
    const raw = await readLimitedBody(
      request,
      MAX_MULTIPART_BYTES,
      "Request is too large. Try smaller images."
    );

    let data;

    try {
      const parsedRequest = new Request(
        request.url,
        {
          method: "POST",

          headers: {
            "Content-Type": originalType,
          },

          body: raw,
        }
      );

      data = await parsedRequest.formData();
    } catch {
      throw httpError(
        "Invalid multipart form data.",
        400
      );
    }

    const images = data.getAll("images");

    if (images.length > MAX_IMAGES) {
      throw httpError(
        "Attach no more than 3 photos.",
        400
      );
    }

    // Reject unexpected file attachment fields.
    for (const [key, value] of data.entries()) {
      if (
        value &&
        typeof value.arrayBuffer === "function" &&
        key !== "images"
      ) {
        throw httpError(
          "Unexpected file attachment field.",
          400
        );
      }
    }

    const fields = [
      "name",
      "phone",
      "email",
      "serviceType",
      "city",
      "address",
      "preferredDate",
      "description",
      "consent",
      "website",
    ];

    const body = Object.fromEntries(
      fields.map((key) => [
        key,
        String(data.get(key) ?? ""),
      ])
    );

    body.consent = body.consent === "true";

    for (const file of images) {
      if (
        !file ||
        typeof file.arrayBuffer !== "function"
      ) {
        throw httpError(
          "Invalid photo attachment.",
          400
        );
      }

      if (
        file.size <= 0 ||
        file.size > MAX_IMAGE_BYTES
      ) {
        throw httpError(
          "Each photo must be less than 1.2 MB. Try another photo.",
          413
        );
      }
    }

    return {
      body,
      images,
    };
  }

  // --------------------------------------------------------
  // JSON PAYLOAD
  // --------------------------------------------------------

  if (!type.includes("application/json")) {
    throw httpError(
      "Use JSON or multipart/form-data.",
      415
    );
  }

  const raw = await readLimitedBody(
    request,
    MAX_JSON_BYTES,
    "Request is too large."
  );

  let body;

  try {
    body = JSON.parse(raw.toString("utf8"));
  } catch {
    throw httpError(
      "Invalid request format.",
      400
    );
  }

  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body)
  ) {
    throw httpError(
      "Invalid form data.",
      400
    );
  }

  return {
    body,
    images: [],
  };
}

// ==========================================================
// CLOUDINARY CLEANUP
// ==========================================================

async function cleanupUploadedPhotos(publicIds) {
  for (const publicId of new Set(publicIds)) {
    try {
      const result =
        await deleteBillingRequestPhoto(publicId);

      if (
        !result ||
        !["ok", "not found"].includes(result.result)
      ) {
        console.error(
          "Cloudinary photo cleanup returned an unexpected result:",
          publicId,
          result?.result
        );
      }
    } catch (cleanupError) {
      console.error(
        "Cloudinary service photo cleanup failed:",
        publicId,
        cleanupError?.message
      );
    }
  }
}

// ==========================================================
// POST — PUBLIC CUSTOMER SERVICE REQUEST
// ==========================================================

export async function POST(request) {
  try {
    // ------------------------------------------------------
    // 1. Origin / CSRF protection
    // ------------------------------------------------------

    const origin = request.headers.get("origin");

    if (!isAllowedRequestOrigin(request, origin)) {
      return reject(
        "Request origin is not allowed.",
        403
      );
    }

    // ------------------------------------------------------
    // 2. Persistent rate limiting
    // ------------------------------------------------------

    const db = getBillingDb();

    await enforceRateLimit(db, request);

    // ------------------------------------------------------
    // 3. Read submitted form data
    // ------------------------------------------------------

    const { body, images } =
      await readPayload(request);

    // ------------------------------------------------------
    // Validate field types and lengths before applying any normalization.
    const limits = {
      name: 100, phone: 20, email: 150, serviceType: 60,
      city: 120, address: 300, preferredDate: 10, description: 2000, website: 200,
    };
    const fields = {};
    for (const [field, limit] of Object.entries(limits)) {
      const value = body[field];
      if (value != null && typeof value !== "string") {
        return reject(`Enter a valid ${field === "serviceType" ? "service type" : field === "preferredDate" ? "preferred date" : field}.`);
      }
      const trimmed = value?.trim() || "";
      if (trimmed.length > limit) {
        return reject(`The ${field === "serviceType" ? "service type" : field === "preferredDate" ? "preferred date" : field} is too long.`);
      }
      fields[field] = trimmed;
    }

    if (fields.website) {
      return NextResponse.json(
        { success: true, reference: "Submitted" },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    const { name, phone, email, serviceType, city, address, description, preferredDate } = fields;
    const phoneDigits = phone.replace(/\D/g, "");

    // ------------------------------------------------------
    // 6. Validate form fields
    // ------------------------------------------------------

    if (name.length < 2 || name.length > 100) {
      return reject("Enter your full name.");
    }

    if (
      phoneDigits.length < 10 ||
      phoneDigits.length > 13 ||
      !/^[+\d ()-]+$/.test(phone)
    ) {
      return reject(
        "Enter a valid contact phone number."
      );
    }

    if (
      email &&
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ) {
      return reject(
        "Enter a valid email address."
      );
    }

    if (!TYPES.has(serviceType)) {
      return reject("Choose a service type.");
    }

    if (city.length < 2) {
      return reject(
        "Enter your city or locality."
      );
    }

    if (description.length < 10) {
      return reject(
        "Describe your service requirement (at least 10 characters)."
      );
    }

    if (preferredDate) {
      const date = new Date(
        `${preferredDate}T00:00:00Z`
      );

      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(
          preferredDate
        ) ||
        !Number.isFinite(date.getTime()) ||
        date.toISOString().slice(0, 10) !==
          preferredDate
      ) {
        return reject(
          "Enter a valid preferred date."
        );
      }
    }

    if (body.consent !== true) {
      return reject(
        "You must consent to being contacted."
      );
    }

    // ------------------------------------------------------
    // 7. Validate image content
    // ------------------------------------------------------

    const checkedImages = [];

    for (const file of images) {
      const bytes = Buffer.from(
        await file.arrayBuffer()
      );

      if (
        bytes.length > MAX_IMAGE_BYTES ||
        bytes.length === 0
      ) {
        return reject(
          "Photo exceeds the upload size limit.",
          413
        );
      }

      const type = sniffImageType(bytes);

      if (!type) {
        return reject(
          "Only JPEG, PNG, and WebP photos are supported."
        );
      }

      checkedImages.push({
        bytes,
        mimeType: type.mimeType,
        ext: type.ext,
      });
    }

    // ------------------------------------------------------
    // 8. Prepare Firestore request
    // ------------------------------------------------------

    const ref = db
      .collection(COLLECTION)
      .doc();

    const reference = `SR-${ref.id
      .slice(0, 10)
      .toUpperCase()}`;

    const uploadedPublicIds = [];
    const photoMetadata = [];

    let duplicateRef = null;
    let commitAttempted = false;

    // ------------------------------------------------------
    // 9. Generate duplicate submission fingerprint
    // ------------------------------------------------------

    const fingerprint =
      createSubmissionFingerprint(
        {
          name,
          phoneDigits,
          email,
          serviceType,
          city,
          address,
          preferredDate,
          description,
        },
        checkedImages
      );

    try {
      // ----------------------------------------------------
      // 10. Reserve submission
      // ----------------------------------------------------

      duplicateRef = await reserveSubmission(
        db,
        fingerprint,
        ref.id
      );

      // ----------------------------------------------------
      // 11. Upload photos to Cloudinary
      // ----------------------------------------------------

      const upload = await prepareRequestUpload(db, ref, checkedImages.length);
      for (const [index, image] of checkedImages.entries()) {
        const uploaded =
          await uploadBillingRequestPhoto({
            requestId: ref.id,
            bytes: image.bytes,
            photoId: upload.photoIds[index],
          });

        uploadedPublicIds.push(
          uploaded.public_id
        );

        photoMetadata.push({
          storageProvider: "cloudinary",

          publicId: uploaded.public_id,

          format: String(
            uploaded.format || image.ext
          ).toLowerCase(),

          version: Number(
            uploaded.version || 0
          ),

          contentType: image.mimeType,

          size: Number(
            uploaded.bytes ||
              image.bytes.length
          ),
        });
      }

      // ----------------------------------------------------
      // 12. Prepare initial status history
      // ----------------------------------------------------

      const historyRef = ref
        .collection("statusHistory")
        .doc();

      // ----------------------------------------------------
      // 13. Save request and history atomically
      // ----------------------------------------------------

      commitAttempted = true;

      await db.runTransaction(
        async (transaction) => {
          const reservation =
            await transaction.get(
              duplicateRef
            );

          const reservationData =
            reservation.data();

          if (
            !reservation.exists ||
            reservationData?.requestId !==
              ref.id ||
            reservationData?.state !==
              "processing" ||
            timestampToMillis(
              reservationData.expiresAt
            ) <= Date.now()
          ) {
            throw httpError(
              "Submission session expired. Please try again.",
              409
            );
          }

          await checkRequestUpload(transaction, upload);

          // Main service request document.
          transaction.create(ref, {
            reference,

            name,
            phone,
            email,
            serviceType,
            city,
            address,

            preferredDate:
              preferredDate || null,

            description,
            consentToContact: true,

            // Admin-compatible default fields.
            status: "new",
            progressStage: "",
            priority: "normal",
            assignedTechnician: "",
            followUpAt: null,

            source: "public_website",

            images: photoMetadata,

            createdAt:
              FieldValue.serverTimestamp(),

            updatedAt:
              FieldValue.serverTimestamp(),
          });

          // Initial status history.
          transaction.create(historyRef, {
            type: "status",

            status: "new",

            progressStage: "",

            description:
              "Service request submitted through the public website.",

            changedAt:
              FieldValue.serverTimestamp(),

            changedBy: {
              id: "",
              name: "Customer",
              email: "",
              role: "customer",
            },
          });

          // Complete duplicate reservation.
          transaction.update(duplicateRef, {
            requestId: ref.id,
            reference,
            state: "completed",

            updatedAt:
              FieldValue.serverTimestamp(),

            expiresAt: Timestamp.fromMillis(
              Date.now() +
                DUPLICATE_WINDOW_MS
            ),
          });
          finishRequestUpload(transaction, upload);
        }
      );

      // ----------------------------------------------------
      // 14. Successful response
      // ----------------------------------------------------

      return successResponse(
        reference,
        photoMetadata.length
      );
    } catch (error) {
      // ----------------------------------------------------
      // 15. Verify uncertain Firestore commit results
      // ----------------------------------------------------

      let safeToCleanup = !commitAttempted;

      if (commitAttempted) {
        try {
          const savedRequest = await ref.get();

          if (savedRequest.exists) {
            const savedData =
              savedRequest.data() || {};

            return successResponse(
              savedData.reference || reference,

              Array.isArray(savedData.images)
                ? savedData.images.length
                : photoMetadata.length
            );
          }

          // Only clean up after a definitive
          // application-level transaction rejection.
          safeToCleanup =
            error?.isPublicError === true &&
            error?.status === 409;
        } catch (verificationError) {
          safeToCleanup = false;

          console.error(
            "Service request commit verification failed:",
            ref.id,
            verificationError?.message
          );
        }
      }

      // ----------------------------------------------------
      // 16. Clean up failed submissions
      // ----------------------------------------------------

      if (safeToCleanup) {
        await cleanupUploadedPhotos(
          uploadedPublicIds
        );

        if (duplicateRef) {
          try {
            await releaseSubmission(
              db,
              duplicateRef,
              ref.id
            );
          } catch (cleanupError) {
            console.error(
              "Duplicate submission cleanup failed:",
              cleanupError?.message
            );
          }
        }
      } else {
        // Retain photos when commit status is uncertain.
        // This prevents deleting successfully saved photos.
        console.error(
          "Service request requires commit reconciliation:",
          ref.id
        );
      }

      throw error;
    }
  } catch (error) {
    // ------------------------------------------------------
    // 17. Error handling
    // ------------------------------------------------------

    if (
      error?.isPublicError === true &&
      error?.status === 429
    ) {
      return reject(
        error.message,
        429,
        {
          "Retry-After": String(
            error.retryAfter || 900
          ),
        }
      );
    }

    if (
      error?.isPublicError === true &&
      Number.isInteger(error?.status) &&
      error.status >= 400 &&
      error.status <= 599
    ) {
      return reject(
        error.message,
        error.status
      );
    }

    console.error(
      "Client service request submission failed:",
      error?.code,
      error?.message
    );

    return reject(
      "Service request could not be saved. Try again or call our team.",
      503
    );
  }
}
