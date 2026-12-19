import "server-only";
import { randomUUID } from "node:crypto";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { deleteBillingRequestPhoto, isRequestPhotoId } from "@/lib/billingRequestStorage";

import { EQUIPMENT_COLLECTION } from "@/lib/serviceWorkUpdates";
import { writeAdminAuditLog } from "@/lib/adminAudit";

const JOBS = "billingClientRequestAssetJobs";
const REQUESTS = "billingClientRequests";
const LEASE_MS = 20 * 60 * 1000;
const DELETE_RETRY_MS = 60 * 1000;
const TOMBSTONE_MS = 30 * 24 * 60 * 60 * 1000;
const BATCH_SIZE = 100;

function jobRef(db, id) {
  return db.collection(JOBS).doc(id);
}

export async function prepareRequestUpload(db, request, photoCount) {
  if (!photoCount) return null;
  const photoIds = Array.from({ length: photoCount }, () => randomUUID());
  const job = jobRef(db, request.id);
  await job.create({
    kind: "upload",
    publicIds: photoIds.map((id) => `client-service-requests/${request.id}/${id}`),
    dueAt: Timestamp.fromMillis(Date.now() + LEASE_MS),
  });
  return { job, photoIds };
}

export async function checkRequestUpload(transaction, upload) {
  if (!upload) return;
  const snapshot = await transaction.get(upload.job);
  const data = snapshot.data();
  if (data?.kind !== "upload" || data.dueAt.toMillis() <= Date.now()) {
    throw Object.assign(new Error("Photo submission expired. Please try again."), { status: 409, isPublicError: true });
  }
}

export function finishRequestUpload(transaction, upload) {
  if (upload) transaction.delete(upload.job);
}

async function removePhotos(requestId, publicIds) {
  let failedPhotoCount = 0;
  const removedIds = [];
  for (const publicId of new Set(publicIds)) {
    if (!isRequestPhotoId(requestId, publicId)) {
      failedPhotoCount++;
      continue;
    }
    try {
      const result = await deleteBillingRequestPhoto(publicId);
      if (!["ok", "not found"].includes(result?.result)) throw new Error("Photo deletion rejected");
      removedIds.push(publicId);
    } catch {
      failedPhotoCount++;
    }
  }
  return { failedPhotoCount, removedPhotoCount: removedIds.length, removedIds };
}

async function removeBatch(db, request, name) {
  const snapshot = await request.collection(name).limit(BATCH_SIZE).get();
  if (!snapshot.empty) {
    const batch = db.batch();
    for (const doc of snapshot.docs) batch.delete(doc.ref);
    await batch.commit();
  }
  return snapshot.size;
}

// Recheck queued work before touching history or media, and before final removal.
function verifyDeletionTarget(record, pending) {
  const request = record.data();
  if (!request?.deletingAt || request.billingInvoiceId || request.billingDraftActive) {
    throw new Error("Missing deletion marker or protected billing link");
  }
  const owned = new Set((Array.isArray(request.images) ? request.images : [])
    .filter(image => image?.storageProvider === "cloudinary").map(image => image.publicId));
  if (!Array.isArray(pending.publicIds) ||
      pending.publicIds.some(id => !owned.has(id) || !isRequestPhotoId(record.id, id))) {
    throw new Error("Unverified deletion job images");
  }
}

async function finishDeletion(db, request, job, publicIds, lease) {
  const removedHistory = await removeBatch(db, request, "statusHistory");
  const removedNotes = await removeBatch(db, request, "privateNotes");
  const removedEquipment = await removeBatch(db, request, EQUIPMENT_COLLECTION);
  if ([removedHistory, removedNotes, removedEquipment].includes(BATCH_SIZE)) {
    return { pending: true, removedHistory, removedNotes, removedPhotoCount: 0, failedPhotoCount: 0 };
  }

  const { removedIds, ...photos } = await removePhotos(request.id, publicIds.slice(0, 3));
  const removed = new Set(removedIds);

  const pendingCleanup = await db.runTransaction(async (transaction) => {
    const [record, pending] = await Promise.all([transaction.get(request), transaction.get(job)]);
    const data = pending.data();
    if (data?.kind !== "delete" || data.lease !== lease) return true;
    verifyDeletionTarget(record, data);
    const remaining = data.publicIds.filter((id) => !removed.has(id));
    if (remaining.length) {
      transaction.update(job, { publicIds: remaining });
      return true;
    }
    transaction.delete(request);
    transaction.set(job, {
      kind: "deleted",
      expiresAt: Timestamp.fromMillis(Date.now() + TOMBSTONE_MS),
    });
    return false;
  });
  return { pending: pendingCleanup, removedHistory, removedNotes, ...photos };
}

const DELETE_WINDOW_MS = 10_000;

function deletionError(message, code) {
  return Object.assign(new Error(message), { status: 409, code });
}

async function hasEquipmentInCustody(transaction, request, data) {
  if (data.activeEquipmentCount > 0) return true;
  const active = await transaction.get(request.collection(EQUIPMENT_COLLECTION).where("state", "==", "at_workshop").limit(1));
  return !active.empty;
}

export async function scheduleServiceDeletion(db, request) {
  const job = jobRef(db, request.id);
  const token = randomUUID();
  return db.runTransaction(async (transaction) => {
    const [record, pending] = await Promise.all([transaction.get(request), transaction.get(job)]);
    const existing = pending.data();
    if (!record.exists) return null;
    const data = record.data();
    if (data.billingInvoiceId || data.billingDraftActive) {
      throw deletionError("Keep this service request while a linked invoice or draft exists.", "billing_link_exists");
    }
    if (data.deletingAt) {
      if (existing?.kind === "delete" && existing.undoUntil?.toMillis() > Date.now()) {
        return { token: existing.token, deadline: existing.undoUntil.toMillis(), scheduled: false };
      }
      throw deletionError("Permanent deletion is pending cleanup.", "deletion_started");
    }
    if (existing) throw deletionError("A recovery job already exists for this request.", "deletion_conflict");

    if (await hasEquipmentInCustody(transaction, request, data)) {
      throw deletionError("Return all collected equipment before deleting this service request.", "equipment_in_custody");
    }

    const images = Array.isArray(data.images) ? data.images : [];
    const publicIds = [...new Set(images.filter((image) => image?.storageProvider === "cloudinary").map((image) => image.publicId))];
    if (publicIds.some((id) => !isRequestPhotoId(request.id, id))) {
      throw deletionError("A request photo could not be verified for safe deletion.", "invalid_photo_owner");
    }
    const now = Date.now();
    const deadline = now + DELETE_WINDOW_MS;
    const undoUntil = Timestamp.fromMillis(deadline);
    transaction.update(request, { deletingAt: Timestamp.fromMillis(now) });
    transaction.set(job, { kind: "delete", publicIds, token, undoUntil, dueAt: undoUntil });
    return { token, deadline, scheduled: true };
  });
}

export async function undoServiceDeletion(db, request, token) {
  const job = jobRef(db, request.id);
  return db.runTransaction(async (transaction) => {
    const [record, pending] = await Promise.all([transaction.get(request), transaction.get(job)]);
    const data = pending.data();
    if (!record.data()?.deletingAt || data?.kind !== "delete" || data.token !== token ||
        data.lease || !(data.undoUntil?.toMillis() > Date.now())) {
      throw deletionError("The Undo window has expired or the request is no longer pending deletion.", "undo_unavailable");
    }
    transaction.update(request, { deletingAt: FieldValue.delete() });
    transaction.delete(job);
    return true;
  });
}

async function processServiceDeletion(db, request, job) {
  const lease = randomUUID();
  const claimed = await db.runTransaction(async (transaction) => {
    const [record, pending] = await Promise.all([transaction.get(request), transaction.get(job)]);
    const data = pending.data();
    const now = Date.now();
    if (data?.kind !== "delete" || data.dueAt.toMillis() > now || data.undoUntil?.toMillis() > now) return null;
    verifyDeletionTarget(record, data);
    if (record.exists && await hasEquipmentInCustody(transaction, request, record.data())) {
      transaction.update(job, { retryNeeded: true, dueAt: Timestamp.fromMillis(now + LEASE_MS) });
      return { custodyBlocked: true };
    }
    transaction.update(job, { lease, dueAt: Timestamp.fromMillis(now + LEASE_MS) });
    return data;
  });
  if (!claimed) return null;
  if (claimed.custodyBlocked) {
    await auditCleanup(request.id, "service.deletion_cleanup_failed", "Cleanup paused because equipment remains in custody.");
    return { pending: true };
  }

  let failed = false;
  try {
    const result = await finishDeletion(db, request, job, claimed.publicIds, lease);
    failed = result.failedPhotoCount > 0;
    if (!result.pending) await auditCleanup(request.id, "service.deleted", "Service request cleanup completed.");
    else if (failed) await auditCleanup(request.id, "service.deletion_cleanup_failed", "Request photo cleanup will be retried.");
    return result;
  } catch {
    failed = true;
    await auditCleanup(request.id, "service.deletion_cleanup_failed", "Request cleanup will be retried.");
    throw new Error("Request cleanup requires retry");
  } finally {
    await db.runTransaction(async (transaction) => {
      const current = await transaction.get(job);
      if (current.data()?.lease === lease) {
        transaction.update(job, {
          lease: FieldValue.delete(),
          retryNeeded: failed,
          dueAt: Timestamp.fromMillis(Date.now() + DELETE_RETRY_MS),
        });
      }
    });
  }
}

function auditCleanup(id, action, details) {
  return writeAdminAuditLog({ id: "service-recovery", name: "Service recovery worker", role: "system" },
    { action, module: "service", targetId: id, details });
}


export async function recoverServiceAssets(db) {
  const jobs = await db.collection(JOBS).where("dueAt", "<=", Timestamp.now()).orderBy("dueAt").limit(4).get();
  const results = { completed: 0, pending: 0, failed: 0 };

  await Promise.all(jobs.docs.map(async (job) => {
    try {
      const request = db.collection(REQUESTS).doc(job.id);
      if (job.data().kind === "delete") {
        const result = await processServiceDeletion(db, request, job.ref);
        if (result) results[result.pending ? "pending" : "completed"]++;
        return;
      }

      const cleanup = await db.runTransaction(async (transaction) => {
        const [record, entry] = await Promise.all([transaction.get(request), transaction.get(job.ref)]);
        const data = entry.data();
        if (!data || !["upload", "cleanup"].includes(data.kind) || data.dueAt.toMillis() > Date.now()) return null;
        if (record.exists) {
          transaction.delete(job.ref);
          return null;
        }
        transaction.update(job.ref, { kind: "cleanup", dueAt: Timestamp.fromMillis(Date.now() + LEASE_MS) });
        return { publicIds: data.publicIds, swept: data.swept === true };
      });
      if (!cleanup) return;
      const result = await removePhotos(job.id, cleanup.publicIds);
      if (result.failedPhotoCount) {
        results.pending++;
      } else if (!cleanup.swept) {
        // Recheck after another lease interval in case an interrupted upload
        // finished on the provider after the first deletion attempt.
        await job.ref.update({ swept: true });
        results.pending++;
      } else {
        await job.ref.delete();
        results.completed++;
      }
    } catch {
      results.failed++;
    }
  }));
  return results;
}

