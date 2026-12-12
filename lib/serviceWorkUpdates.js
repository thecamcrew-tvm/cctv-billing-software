import "server-only";
import { createHash } from "node:crypto";
import { FieldPath, FieldValue, Timestamp } from "firebase-admin/firestore";
import {
  businessDate, CUSTOM_PROGRESS, CUSTOM_PROGRESS_MAX, DESCRIPTION_MAX, EQUIPMENT_BLOCK_MESSAGE,
  findWorkProgress, PRODUCT_DETAILS_MAX,
} from "@/lib/serviceWorkCatalog";

export const EQUIPMENT_COLLECTION = "collectedEquipment";
const ACTIVE_LIMIT = 25;
const LEGACY_PROGRESS = {
  "Inspection Started": ["inspection", "inspection_started"],
  "Work Started": ["repair", "work_started"],
  "Awaiting Delivery": ["pending", "awaiting_delivery"],
};
const TRANSITIONS = {
  new: ["in_progress", "cancelled"],
  in_progress: ["in_progress", "completed", "cancelled"],
};

function bad(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function requiredText(value, max, label) {
  if (typeof value !== "string") throw bad(label + " is required.");
  if (value.length > max) throw bad(label + " cannot exceed " + max + " characters.");
  const text = value.trim();
  if (!text) throw bad(label + " is required.");
  return text;
}

function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw bad("Enter a valid expected return date.");
  }
  const date = new Date(value + "T00:00:00Z");
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== value || value < "0001-01-01") {
    throw bad("Enter a valid expected return date.");
  }
  return value;
}

function readUpdate(body) {
  if (body.mutationId !== undefined && (typeof body.mutationId !== "string" || !/^[A-Za-z0-9_-]{16,100}$/.test(body.mutationId))) {
    throw bad("Invalid request retry ID.");
  }
  if (body.action === "revise_equipment_return" || body.action === "return_equipment") {
    if (typeof body.equipmentId !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(body.equipmentId)) {
      throw bad("Select the equipment to update.");
    }
    return body.action === "return_equipment"
      ? { action: body.action, equipmentId: body.equipmentId }
      : { action: body.action, equipmentId: body.equipmentId, expectedReturnDate: validDate(body.expectedReturnDate) };
  }

  const { status } = body;
  if (!["in_progress", "completed", "cancelled", "new"].includes(status)) throw bad("Invalid request status.");
  const description = requiredText(body.description, DESCRIPTION_MAX, "Work description");
  const workFields = ["workCategory", "workProgress", "customWorkProgress", "progressStage", "equipmentCollection"];
  if (status !== "in_progress") {
    if (workFields.some((field) => Object.hasOwn(body, field))) throw bad("Work and collection fields apply only to In Progress updates.");
    return { action: "update_status", status, description, workCategory: "", workProgress: "", customWorkProgress: "", progressStage: "" };
  }

  let { workCategory, workProgress } = body;
  if (workCategory === undefined && workProgress === undefined && typeof body.progressStage === "string" &&
      Object.hasOwn(LEGACY_PROGRESS, body.progressStage.trim())) {
    [workCategory, workProgress] = LEGACY_PROGRESS[body.progressStage.trim()];
  }
  const option = findWorkProgress(workCategory, workProgress);
  if (!option) throw bad("Choose a valid work category and progress activity.");
  const customWorkProgress = workProgress === CUSTOM_PROGRESS
    ? requiredText(body.customWorkProgress, CUSTOM_PROGRESS_MAX, "Custom work progress")
    : "";
  let collection = null;
  if (Object.hasOwn(body, "equipmentCollection")) {
    const value = body.equipmentCollection;
    if (!value || typeof value !== "object" || Array.isArray(value)) throw bad("Enter valid equipment collection details.");
    collection = {
      productDetails: requiredText(value.productDetails, PRODUCT_DETAILS_MAX, "Product details"),
      expectedReturnDate: validDate(value.expectedReturnDate),
    };
  }
  return {
    action: "update_status", status, description, workCategory, workProgress, customWorkProgress,
    progressStage: customWorkProgress || option.label, collection,
  };
}

function shortText(value, max) {
  return typeof value === "string" ? value.slice(0, max) : "";
}

export function workSnapshot(data) {
  const workCategory = shortText(data.workCategory, 40);
  const workProgress = shortText(data.workProgress, 60);
  const customWorkProgress = shortText(data.customWorkProgress, CUSTOM_PROGRESS_MAX);
  return {
    workCategory, workProgress, customWorkProgress,
    progressStage: shortText(data.progressStage, CUSTOM_PROGRESS_MAX),
    hasCollectedEquipment: data.hasCollectedEquipment === true,
    activeEquipmentCount: Number.isSafeInteger(data.activeEquipmentCount) && data.activeEquipmentCount > 0 ? data.activeEquipmentCount : 0,
    nextEquipmentReturnDate: shortText(data.nextEquipmentReturnDate, 10),
    latestEquipmentReturnedAt: typeof data.latestEquipmentReturnedAt === "string"
      ? data.latestEquipmentReturnedAt : iso(data.latestEquipmentReturnedAt),
  };
}

export function formatServiceEquipmentEvent(data) {
  const event = data.equipment;
  if (!event || !["collected", "return_date_changed", "returned"].includes(event.action)) return null;
  return {
    action: event.action,
    equipmentId: shortText(event.equipmentId, 128),
    productDetails: shortText(event.productDetails, PRODUCT_DETAILS_MAX),
    expectedReturnDate: shortText(event.expectedReturnDate, 10),
    previousReturnDate: shortText(event.previousReturnDate, 10),
  };
}

function safeStaff(actor) {
  return {
    id: shortText(actor?.id, 128), name: shortText(actor?.name, 100),
    email: shortText(actor?.email, 150), role: shortText(actor?.role, 30),
  };
}

function iso(value) {
  return typeof value?.toDate === "function" ? value.toDate().toISOString() : null;
}

function formatEquipment(doc) {
  const data = doc.data();
  return {
    id: doc.id,
    state: data.state === "returned" ? "returned" : "at_workshop",
    productDetails: shortText(data.productDetails, PRODUCT_DETAILS_MAX),
    expectedReturnDate: shortText(data.expectedReturnDate, 10),
    collectedOn: shortText(data.collectedOn, 10),
    collectedAt: iso(data.collectedAt),
    collectedBy: safeStaff(data.collectedBy),
    returnedAt: iso(data.returnedAt),
    returnedBy: data.returnedBy ? safeStaff(data.returnedBy) : null,
  };
}

function activeEquipment(collection) {
  return collection.where("activeReturnDate", ">=", "0001-01-01").orderBy("activeReturnDate");
}

export async function getCollectedEquipment(docRef, cursor) {
  const equipment = docRef.collection(EQUIPMENT_COLLECTION);
  let ordered = activeEquipment(equipment).orderBy(FieldPath.documentId());
  if (cursor !== null) {
    const parts = /^(\d{4}-\d{2}-\d{2})\/([A-Za-z0-9_-]{8,128})$/.exec(cursor);
    if (!parts) throw bad("Invalid equipment cursor.");
    ordered = ordered.startAfter(validDate(parts[1]), parts[2]);
  }
  const [active, returned] = await Promise.all([
    ordered.limit(ACTIVE_LIMIT + 1).get(),
    cursor === null ? equipment.where("returnedAt", ">", Timestamp.fromMillis(0))
      .orderBy("returnedAt", "desc").limit(10).get() : null,
  ]);
  const docs = active.docs.slice(0, ACTIVE_LIMIT);
  const last = docs.at(-1);
  return {
    equipment: [...docs, ...(returned?.docs || [])].map(formatEquipment),
    nextEquipmentCursor: active.docs.length > ACTIVE_LIMIT ? last.data().activeReturnDate + "/" + last.id : null,
  };
}

export async function applyServiceWorkUpdate({ db, docRef, body, changedBy, rejectChange }) {
  const update = readUpdate(body);
  const history = docRef.collection("statusHistory");
  const fingerprint = createHash("sha256").update(JSON.stringify(update)).digest("hex");
  const retryId = body.mutationId && createHash("sha256")
    .update(JSON.stringify([changedBy.id, body.mutationId])).digest("hex");
  const historyRef = retryId ? history.doc("mutation_" + retryId) : history.doc();
  const equipment = docRef.collection(EQUIPMENT_COLLECTION);
  const equipmentRef = update.equipmentId ? equipment.doc(update.equipmentId)
    : update.collection ? equipment.doc() : null;

  return db.runTransaction(async (transaction) => {
    const record = await transaction.get(docRef);
    if (!record.exists || record.data()?.deletingAt) throw rejectChange("Service request not found.", 404);

    const current = record.data();
    const previousStatus = ["in_progress", "completed", "cancelled"].includes(current.status) ? current.status : "new";
    const previousWork = workSnapshot(current);

    if (retryId) {
      const previous = await transaction.get(historyRef);
      if (previous.exists) {
        if (previous.data().mutationFingerprint !== fingerprint) throw rejectChange("Retry ID was already used for a different update.", 409);
        return { replay: true, historyId: historyRef.id, status: previousStatus, ...previousWork };
      }
    }

    if (previousStatus === "completed" || previousStatus === "cancelled") {
      throw rejectChange("Completed and Cancelled services cannot be updated.");
    }
    const timestamp = FieldValue.serverTimestamp();
    const { latestEquipmentReturnedAt, ...parentWork } = previousWork;
    const parent = { ...parentWork, status: previousStatus };
    let event = null;
    let equipmentWrite = null;
    let description = update.description;
    let type;

    if (update.action === "update_status") {
      if (!TRANSITIONS[previousStatus]?.includes(update.status)) throw rejectChange("This status transition is not allowed.");
      if (update.status !== "in_progress") {
        const active = await transaction.get(activeEquipment(equipment).limit(1));
        if (previousWork.activeEquipmentCount > 0 || !active.empty) throw rejectChange(EQUIPMENT_BLOCK_MESSAGE, 409);
      }
      parent.status = update.status;
      for (const key of ["workCategory", "workProgress", "customWorkProgress", "progressStage"]) parent[key] = update[key];
      type = previousStatus === update.status ? "progress_stage" : "status";

      if (update.collection) {
        const collectedOn = businessDate();
        if (update.collection.expectedReturnDate < collectedOn) throw bad("Expected return date cannot be earlier than the collection date.");
        const { expectedReturnDate, productDetails } = update.collection;
        parent.hasCollectedEquipment = true;
        parent.activeEquipmentCount++;
        parent.nextEquipmentReturnDate = [previousWork.nextEquipmentReturnDate, expectedReturnDate].filter(Boolean).sort()[0];
        equipmentWrite = { productDetails, expectedReturnDate, activeReturnDate: expectedReturnDate,
          state: "at_workshop", collectedOn, collectedAt: timestamp, collectedBy: changedBy };
        event = { action: "collected", equipmentId: equipmentRef.id, productDetails, expectedReturnDate };
      }
    } else {
      const snapshot = await transaction.get(equipmentRef);
      const item = snapshot.data();
      if (!item) throw rejectChange("Collected equipment not found.", 404);
      if (item.state !== "at_workshop") throw rejectChange("This equipment has already been returned.", 409);
      const next = await transaction.get(activeEquipment(equipment).limit(2));
      const otherDate = next.docs.find((doc) => doc.id !== equipmentRef.id)?.data().activeReturnDate || "";
      const previousReturnDate = item.expectedReturnDate;
      const productDetails = item.productDetails;

      if (update.action === "return_equipment") {
        parent.latestEquipmentReturnedAt = timestamp;
        parent.activeEquipmentCount = Math.max(0, previousWork.activeEquipmentCount - 1);
        parent.nextEquipmentReturnDate = otherDate;
        equipmentWrite = { state: "returned", activeReturnDate: null, returnedAt: timestamp, returnedBy: changedBy };
        event = { action: "returned", equipmentId: equipmentRef.id, productDetails, expectedReturnDate: previousReturnDate };
        description = "Product returned to the customer.";
        type = "equipment_returned";
      } else {
        const expectedReturnDate = update.expectedReturnDate;
        if (expectedReturnDate < item.collectedOn) throw rejectChange("Expected return date cannot be earlier than the collection date.");
        if (expectedReturnDate === previousReturnDate) throw rejectChange("Choose a different expected return date.");
        parent.nextEquipmentReturnDate = [otherDate, expectedReturnDate].filter(Boolean).sort()[0];
        equipmentWrite = { expectedReturnDate, activeReturnDate: expectedReturnDate };
        event = { action: "return_date_changed", equipmentId: equipmentRef.id, productDetails, previousReturnDate, expectedReturnDate };
        description = "Expected return date updated.";
        type = "equipment_return_date_changed";
      }
    }

    if (equipmentWrite) {
      if (update.collection) transaction.create(equipmentRef, equipmentWrite);
      else transaction.update(equipmentRef, equipmentWrite);
    }
    transaction.update(docRef, { ...parent, updatedAt: timestamp });
    const historyData = {
      type, previousStatus, status: parent.status, description, changedAt: timestamp, changedBy,
      progressStage: update.action === "update_status" ? parent.progressStage : "",
      ...(update.workCategory ? { workCategory: parent.workCategory, workProgress: parent.workProgress,
        customWorkProgress: parent.customWorkProgress } : {}),
      ...(event ? { equipment: event } : {}),
      ...(retryId ? { mutationFingerprint: fingerprint } : {}),
    };
    transaction.create(historyRef, historyData);
    return {
      ...parent, latestEquipmentReturnedAt, historyId: historyRef.id,
      returnedEquipment: update.action === "return_equipment",
      auditDetails: update.action === "update_status"
        ? previousStatus + " to " + parent.status + (parent.progressStage ? ": " + parent.progressStage : "") + ". " + description + (event ? " Equipment taken to workshop." : "")
        : description,
      auditAction: event?.action === "returned" ? "service.equipment_returned" :
        event?.action === "return_date_changed" ? "service.equipment_return_date_changed" :
          type === "progress_stage" ? "service.progress_stage_updated" : "service.status_updated",
    };
  });
}

