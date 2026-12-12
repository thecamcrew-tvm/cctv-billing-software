// Server-only Cloudinary helper for The Cam Crew_TVM service request photos.
// Only cloud image bytes are uploaded. Firestore remains the request database.
// IMPORTANT: Never expose CLOUDINARY_API_SECRET in client-side code.
import "server-only";
import { v2 as cloudinary } from "cloudinary";
import { randomUUID } from "node:crypto";

function getCloudinary() {
  const cloud_name = String(process.env.CLOUDINARY_CLOUD_NAME || "").trim();
  const api_key = String(process.env.CLOUDINARY_API_KEY || "").trim();
  const api_secret = String(process.env.CLOUDINARY_API_SECRET || "").trim();
  if (!cloud_name || !api_key || !api_secret) {
    throw new Error("Configure CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET on the server.");
  }
  cloudinary.config({ cloud_name, api_key, api_secret, secure: true });
  return cloudinary;
}

export function isRequestPhotoId(requestId, publicId) {
  return /^[A-Za-z0-9_-]{1,128}$/.test(requestId) &&
    typeof publicId === "string" &&
    publicId.startsWith(`client-service-requests/${requestId}/`) &&
    /^client-service-requests\/[A-Za-z0-9_-]{1,128}\/[A-Za-z0-9_-]+$/.test(publicId);
}

export async function uploadBillingRequestPhoto({ requestId, bytes, photoId = randomUUID() }) {
  const publicId = `client-service-requests/${requestId}/${photoId}`;
  if (!isRequestPhotoId(requestId, publicId)) throw new Error("Invalid request photo ID.");
  const client = getCloudinary();
  return new Promise((resolve, reject) => {
    const stream = client.uploader.upload_stream(
      {
        resource_type: "image",
        type: "authenticated", // Originals AND derived images require signatures.
        public_id: publicId,
        timeout: 15000,
        overwrite: false,
        unique_filename: false,
      },
      (error, result) => {
        if (error) return reject(error);
        if (result?.public_id !== publicId || !result?.format) {
          return reject(new Error("Cloudinary did not return image details."));
        }
        resolve(result);
      }
    );
    stream.on("error", reject);
    stream.end(bytes);
  });
}

export async function deleteBillingRequestPhoto(publicId) {
  if (!isRequestPhotoId(String(publicId || "").split("/")[1] || "", publicId)) return;
  return getCloudinary().uploader.destroy(publicId, {
    resource_type: "image", type: "authenticated", invalidate: true, timeout: 15000,
  });
}

export function getSignedBillingRequestPhotoUrl({ publicId, format, version }) {
  const normalizedId = String(publicId || "");
  const normalizedFormat = String(format || "").toLowerCase();
  if (!/^client-service-requests\/[A-Za-z0-9_-]{1,128}\/[A-Za-z0-9_-]+$/.test(normalizedId)) {
    throw new Error("Invalid Cloudinary image identifier.");
  }
  if (!/^(jpg|jpeg|png|webp)$/.test(normalizedFormat)) {
    throw new Error("Invalid Cloudinary photo format.");
  }
  return getCloudinary().url(normalizedId, {
    secure: true,
    resource_type: "image",
    type: "authenticated",
    sign_url: true,
    format: normalizedFormat,
    ...(Number.isInteger(Number(version)) && Number(version) > 0 ? { version: Number(version) } : {}),
  });
}