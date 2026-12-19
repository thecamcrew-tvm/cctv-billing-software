import { planInvoiceNumbers } from "./invoiceNumbers.js";
import { invoicePayment, recordedPayment } from "./invoicePayment.js";
import { legacyProductNumber, productNumberKey } from "./productNumberRegistry.js";
import { baseQuantityMilli, costForSellingUnit, defaultSellingOption, inventoryConfiguration, normalizedProductNumber, sameConversion, sellingOptions } from "@/lib/inventoryUnits";
import { isDeepStrictEqual } from "node:util";
import { SECTION_COLLECTIONS, assertValidRecordId } from "@/lib/billingFirestoreModel";
import { productPurchasePrice, isServiceProduct, lineDiscountError, productPricingError, purchaseBasis } from "@/components/billingDiscountLimit";
import { BILLING_PAYMENT_METHODS, isBillingDate } from "@/lib/smartBilling";
import { FieldValue } from "firebase-admin/firestore";
import { serviceInvoiceEligible } from "@/lib/serviceInvoice";
import { invoiceResponse } from "@/lib/inventoryVisibility";
import { configuredSellingRate, invalidBilling, isTaxableHistory, linePaise, paise, quantityMilli, storedHsn, unitLabel, unitSnapshot, validateHsn, validateUnit } from "@/lib/billingItems";

const paymentFields = ["status", "method", "paidAmount"];

function applyPayment(invoice, input) {
  const total = paise(invoice.total, "Invoice total");
  const amount = recordedPayment(input) ?? 0;
  const received = paise(amount, "Amount received");
  if (!received && total && input.status !== "Pending") throw invalidBilling("Enter the amount received.");
  if (received > total) throw invalidBilling("Amount received exceeds the invoice total.");
  const payment = invoicePayment({ total: invoice.total, paidAmount: received / 100 });
  if (!["Pending", "Partially Paid", "Paid"].includes(input.status) ||
      (received ? !BILLING_PAYMENT_METHODS.includes(input.method) : total && input.method !== "")) {
    throw invalidBilling("Invalid invoice payment details.");
  }
  return { ...invoice, status: payment.status, method: received ? input.method : "", paidAmount: payment.paidAmount };
}
const productRef = (db, id) => db.collection(SECTION_COLLECTIONS.products).doc(id);
const sameUnit = (left, right) => isDeepStrictEqual(unitSnapshot(left), unitSnapshot(right));

function stock(record) {
  return record?.stock === "" || record?.stock == null ? null : record.stock;
}

function normalizedProduct(value, prior, expectedStock, hasHistory) {
  const fields = value.unit === undefined ? unitSnapshot(prior || value) : validateUnit(value);
  const hsnSac = value.hsnSac === undefined ? storedHsn(prior || value) : validateHsn(value.hsnSac);
  if (prior && !isDeepStrictEqual(stock(prior), expectedStock ?? null)) throw invalidBilling("Stock changed. Refresh Products and try again.", 409);
  const tracked = prior && (prior.allocatedStock > 0 || stock(prior) !== null || hasHistory);
  if (tracked && !sameUnit(fields, prior)) throw invalidBilling("Cannot change the base unit of a product with stock or movement history. Create a separate product.", 409);
  if ((tracked || prior?.inventory) && isServiceProduct(value) !== isServiceProduct(prior)) {
    throw invalidBilling("An inventory product cannot be converted to a service.", 409);
  }
  const inventory = inventoryConfiguration({ ...fields, inventory: value.inventory ?? prior?.inventory }, fields.unit,
    prior && sameUnit(fields, prior) ? prior.inventory : null);
  if (inventory && isServiceProduct(value) && !prior?.inventory) throw invalidBilling("Services cannot have inventory units.");
  if (prior && value.openingStock != null) throw invalidBilling("Opening stock can only be recorded at creation.");
  if (tracked) {
    if (prior.inventory && (!sameConversion(inventory.purchase, prior.inventory.purchase) ||
        prior.inventory.sellingUnits.some(old => !sameConversion(old, inventory.sellingUnits.find(row => row.id === old.id))))) {
      throw invalidBilling("Existing inventory conversions are locked. Add a new unit or deactivate an old unit.", 409);
    }
  }
  if (prior && stock(prior) !== stock(value)) {
    throw invalidBilling("Use Stock Adjustment to change the available balance.", 409);
  }
  if (value.productType !== undefined && !["", "product", "service"].includes(value.productType)) throw invalidBilling("Invalid product type.");
  if (inventory && value.openingUnit != null && !["base", "purchase"].includes(value.openingUnit)) {
    throw invalidBilling("Invalid opening stock unit.");
  }
  const opening = !prior && inventory && value.openingStock != null && !isServiceProduct(value)
    ? baseQuantityMilli(value.openingStock, value.openingUnit === "purchase" ? inventory.purchase : fields, fields.unit, true) / 1000
    : null;
  const allocatedStock = prior?.allocatedStock || 0;
  if (allocatedStock && (!sameUnit(fields, prior) || isServiceProduct(value) || stock(value) === null)) {
    throw invalidBilling("Stock is allocated to invoices. Keep the current inventory unit and stock tracking.", 409);
  }
  if (typeof value.name !== "string" || !value.name.trim() || typeof value.number !== "string" || !value.number.trim()) throw invalidBilling("Product name and number are required.");
  const normalized = {
    ...Object.fromEntries(["category", "sku", "barcode", "brand", "model"].map((key) => [key, String(value[key] ?? prior?.[key] ?? "").trim().slice(0, 150)])),
    categoryId: typeof value.categoryId === "string" ? value.categoryId : prior?.categoryId || "",
    id: value.id, number: value.number.trim(), name: value.name.trim(), ...fields, hsnSac, allocatedStock,
    ...(value.productType || prior?.productType ? { productType: value.productType || prior.productType } : {}),
    ...(inventory ? { schemaVersion: 2, inventory } : {}),
    price: paise(value.price, "Unit rate") / 100,
    salePrice: value.salePrice == null || value.salePrice === "" ? null : paise(value.salePrice, "Sale price") / 100,
    purchasePrice: value.purchasePrice == null || value.purchasePrice === "" ? null : paise(value.purchasePrice, "Purchase price") / 100,
    stock: isServiceProduct(value) ? null : opening ?? (stock(value) === null ? null : quantityMilli(stock(value), fields.unit, true) / 1000),
  };
  const pricing = record => [record.price, record.salePrice ?? null, productPurchasePrice(record),
    record.inventory?.purchase, record.inventory?.sellingUnits, record.inventory?.defaultId];
  if (!prior || !isDeepStrictEqual(pricing(prior), pricing(normalized))) {
    const error = productPricingError(normalized);
    if (error) throw invalidBilling(error);
  }
  if (inventory && prior?.inventory) {
    const previous = prior.inventory;
    normalized.inventory = {
      ...previous, ...inventory,
      purchase: { ...previous.purchase, ...inventory.purchase },
      sellingUnits: inventory.sellingUnits.map(row => ({
        ...previous.sellingUnits.find(old => old.id === row.id), ...row,
      })),
    };
  }
  return { ...prior, ...normalized };
}

function invoiceItems(value, prior, products) {
  if (!Array.isArray(value.items) || !value.items.length || value.items.length > 100) throw invalidBilling("An invoice requires 1–100 items.");
  const allocations = new Map();
  let total = 0;
  const lineIds = new Set();
  const priorLines = new Map((prior?.items || []).map((item, index) => [item.lineId || `legacy-${index}`, item]));
  const items = value.items.map((line, index) => {
    if (!line || typeof line.name !== "string" || !line.name.trim() || line.name.length > 500) throw invalidBilling("Enter a valid item description.");
    const product = products.get(line.productId);
    const lineId = line.lineId ?? (prior?.items?.[index] && !prior.items[index].lineId ? `legacy-${index}` : `line-${index}`);
    assertValidRecordId(lineId);
    if (lineIds.has(lineId)) throw invalidBilling("Duplicate invoice item identifier.");
    lineIds.add(lineId);
    const fields = validateUnit(line);
    const hsnSac = validateHsn(line.hsnSac);
    const original = priorLines.get(lineId);
    const saved = original && (original.productId || "") === (line.productId || "") &&
      storedHsn(original) === hsnSac && (original.sellingUnitId || "") === (line.sellingUnitId || "") &&
      sameUnit(original, fields) ? original : null;
    if (!saved && product?.isActive === false) throw invalidBilling("This item is archived. Select an active product.", 409);
    if (!product && !saved) throw invalidBilling("Select a catalogue product or service with a configured rate.", 409);
    if (!product && line.productId && prior?.inventoryAllocations?.some(entry => entry.id === line.productId)) {
      throw invalidBilling("A product with allocated stock no longer exists.", 409);
    }
    if (product && !saved && hsnSac !== storedHsn(product)) throw invalidBilling("A selected product’s HSN/SAC changed. Select it again.", 409);
    const isService = saved?.isService ?? (!product || isServiceProduct(product));
    let selected;
    if (line.sellingUnitId) {
      selected = saved?.conversionFactor !== undefined
        ? { ...fields, id: line.sellingUnitId, factor: saved.conversionFactor, precision: saved.quantityPrecision }
        : sellingOptions(product).find((unit) => unit.id === line.sellingUnitId && sameUnit(unit, fields));
      if (!selected) throw invalidBilling("Choose an active selling unit for this item.");
    } else if (product?.inventory && !saved && defaultSellingOption(product)) {
      throw invalidBilling("Select the product's selling unit.");
    }
    if (product && !saved && !selected && !sameUnit(fields, product)) {
      throw invalidBilling("Select the catalogue unit for this item.");
    }
    const rate = saved ? paise(saved.price) / 100 : configuredSellingRate(product, selected);
    if (rate === null) throw invalidBilling("Set a valid selling price in Products & Services before billing this item.", 409);
    if (paise(line.price) !== paise(rate)) {
      const error = invalidBilling(saved ? "The saved invoice rate cannot be changed." : `Review the updated catalogue rate for ${product.name} (INR ${rate.toFixed(2)}).`, 409);
      if (!saved) error.rateChange = { lineId, previous: Number(line.price), current: rate, name: product.name };
      throw error;
    }
    if (line.conversionFactor !== undefined && line.conversionFactor !== selected?.factor) {
      throw invalidBilling("The selling unit conversion changed. Select the unit again.", 409);
    }
    const amount = linePaise(line.qty, rate, line.discount ?? 0, fields.unit);
    const consumed = selected && product ? baseQuantityMilli(line.qty, selected, unitSnapshot(product).unit) : null;
    const purchasePrice = saved?.purchasePrice !== undefined ? saved.purchasePrice
      : product && selected ? costForSellingUnit(product, selected) : product ? productPurchasePrice(product) : null;
    const basis = saved?.purchaseBasis ?? (saved?.purchasePrice !== undefined ? null : purchaseBasis(product, selected));
    const unchangedAmounts = saved && Number(saved.qty) === Number(line.qty) && Number(saved.discount || 0) === amount.discount / 100;
    const net = unchangedAmounts && Number.isFinite(saved.amount) ? paise(saved.amount, "Saved amount") : amount.amount;
    const normalized = {
      lineId, productId: line.productId || "",
      number: String((saved || product || line).number || "").trim().slice(0, 100),
      name: String((saved || product || line).name || line.name).trim().slice(0, 500),
      ...fields, hsnSac, ...(selected ? { sellingUnitId: selected.id, conversionFactor: selected.factor, ...(selected.precision === undefined ? {} : { quantityPrecision: selected.precision }) } : {}), qty: Number(line.qty), price: rate,
      purchasePrice, ...(basis ? { purchaseBasis: basis } : {}), isService, discount: amount.discount / 100, amount: net / 100,
    };
    const discountError = !unchangedAmounts && lineDiscountError(normalized, null);
    if (discountError) throw invalidBilling(discountError);
    if (product && !isService && stock(product) !== null && (!prior || Array.isArray(prior.inventoryAllocations))) {
      if (!selected && !sameUnit(fields, product)) throw invalidBilling(`Sell ${product.name} in its stock unit (${unitLabel(product)}).`);
      allocations.set(line.productId, (allocations.get(line.productId) || 0) + (consumed ?? quantityMilli(line.qty, fields.unit)));
    }
    total += net;
    if (!Number.isSafeInteger(total)) throw invalidBilling("Invoice total is too large.");
    return normalized;
  });
  const { gst, gstTotal, cgst, sgst, igst, tax, taxAmount,
    serviceRequestId, serviceReference, sourceType, invoiceCreatedAt, invoiceCreatedBy, ...invoice } = value;
  const metadata = { ...invoice.billMetadata };
  for (const key of ["gst", "gstTotal", "cgst", "sgst", "igst", "tax", "taxAmount", "supplyType", "placeOfSupply", "sellerGstin", "irn", "ackNo", "ackDate", "ewayNo"]) delete metadata[key];
  const charge = Number(prior?.billMetadata?.adjustment ?? 0);
  if (!Number.isFinite(charge)) throw invalidBilling("Invalid invoice adjustment.");
  total += Math.sign(charge) * paise(Math.abs(charge), "Adjustment");
  metadata.adjustment = charge;
  metadata.roundToRupee = false;
  if (!Number.isSafeInteger(total) || total < 0) throw invalidBilling("Invalid invoice total.");
  if (!prior) {
    if (!isBillingDate(invoice.date) || (metadata.dueDate && (!isBillingDate(metadata.dueDate) || metadata.dueDate < invoice.date))) {
      throw invalidBilling("Invalid invoice date or due date.");
    }
  }
  const originalTotal = prior?.items?.length === items.length && items.every(item => {
    const saved = priorLines.get(item.lineId);
    return saved && (saved.productId || "") === item.productId && (saved.sellingUnitId || "") === (item.sellingUnitId || "") &&
      sameUnit(saved, item) && Number(saved.price) === item.price && Number(saved.qty) === item.qty && Number(saved.discount || 0) === item.discount;
  });
  if (prior) {
    for (const field of ["customerId", "customerID", "customer", "paymentDetails", "payment", "paidAmount", "amountPaid"]) {
      if (Object.hasOwn(prior, field)) invoice[field] = prior[field];
      else delete invoice[field];
    }
    // A status-only receipt covers the old total, even if the invoice grows.
    if (recordedPayment(prior) === null && invoicePayment(prior).paidAmount > 0 && !originalTotal)
      invoice.paidAmount = invoicePayment(prior).paidAmount;
    if (prior.customerSnapshot?.id != null) invoice.customerSnapshot = { ...invoice.customerSnapshot, id: prior.customerSnapshot.id };
    else if (invoice.customerSnapshot) delete invoice.customerSnapshot.id;
    if (prior.billMetadata?.termsAndConditions) metadata.termsAndConditions = prior.billMetadata.termsAndConditions;
  } else if (invoice.customerSnapshot) {
    invoice.customerSnapshot = { ...invoice.customerSnapshot, id: invoice.customerId };
  }
  return { ...invoice, ...(prior ? { status: prior.status, method: prior.method ?? "",
    ...(prior.serviceRequestId ? Object.fromEntries(["serviceRequestId", "serviceReference", "sourceType", "invoiceCreatedAt", "invoiceCreatedBy"]
      .filter((field) => prior[field] !== undefined).map((field) => [field, prior[field]])) : {}),
  } : {}),
    billMetadata: metadata, items, total: originalTotal && Number.isFinite(prior.total) ? prior.total : total / 100,
    billingRevision: (prior?.billingRevision || 0) + 1,
    inventoryAllocations: !prior || Array.isArray(prior.inventoryAllocations)
      ? [...allocations].map(([id, quantity]) => ({ id, quantity }))
      : null };
}

export function stockMovement(transaction, db, product, before, after, type, reference, actor, extra = {}) {
  transaction.create(db.collection("camCrewStockMovements").doc(), {
    categoryId: product.categoryId || "", category: product.category || "",
    productId: product.id, number: product.number || "", name: product.name || "", unit: product.unit || "nos",
    before, after, change: (Math.round(after * 1000) - Math.round(before * 1000)) / 1000,
    type, reference, actorId: actor?.id || "", createdAt: FieldValue.serverTimestamp(), ...extra,
  });
}

export async function saveBillingRecords(db, section, input, mayEditInvoices, draft = null, actor = null) {
  if (new Set(input.map((op) => op.id)).size !== input.length) throw invalidBilling("Duplicate record operations.");
  const collection = db.collection(SECTION_COLLECTIONS[section]);
  return db.runTransaction(async (transaction) => {
    let service;
    if (draft?.serviceRef) {
      service = (await transaction.get(draft.serviceRef)).data();
      if (!serviceInvoiceEligible(service)) {
        throw invalidBilling(service?.billingInvoiceId ? "This service request already has an invoice." : "This service request is unavailable for invoicing.", 409);
      }
      if (service.customerId && String(service.customerId) !== String(input[0].value.customerId)) {
        throw invalidBilling("Select the customer already linked to this service request.", 409);
      }
    }
    if (draft) {
      const snapshot = await transaction.get(draft.ref);
      if ((snapshot.get("revision") ?? 0) !== draft.revision) {
        throw invalidBilling("This draft changed in another tab. Reopen it before finalizing.", 409);
      }
    }
    const plan = section === "invoices" && input.some(op => op.type === "create")
      ? await planInvoiceNumbers(db, transaction, input, actor) : null;
    const operations = plan?.operations ?? input;
    for (const op of operations) assertValidRecordId(op.id);
    if (new Set(operations.map(op => op.id)).size !== operations.length) throw invalidBilling("Conflicting invoice operations.");
    const records = await Promise.all(operations.map((op) => transaction.get(collection.doc(op.id))));
    const inputs = operations.map((op, index) => {
      const prior = records[index].data();
      if (op.type === "create" && prior) throw invalidBilling("This record already exists. Refresh and try again.", 409);
      if (["set", "archive", "restore"].includes(op.type) && !prior) throw invalidBilling("Record not found. Refresh and try again.", 404);
      if (section === "invoices" && op.type === "delete" && prior?.serviceRequestId) {
        throw invalidBilling("Linked service invoices must be retained.", 409);
      }
      return { op, prior };
    });
    const products = new Map();
    const changes = new Map();
    if (section === "invoices") {
      const customerIds = new Set();
      const ids = new Set();
      for (const { op, prior } of inputs) {
        if (op.type === "set" && op.value.customerId !== undefined && op.value.customerId !== prior.customerId)
          throw invalidBilling("Invoice customer ID cannot be changed.");
        if (op.type === "create") {
          assertValidRecordId(op.value.customerId);
          customerIds.add(op.value.customerId);
        }
        for (const item of (Array.isArray(op.value?.items) ? op.value.items : []).slice(0, 100)) {
          if (item?.productId) { assertValidRecordId(item.productId); ids.add(item.productId); }
        }
        for (const item of prior?.inventoryAllocations || []) ids.add(item.id);
      }
      if (ids.size > 200) throw invalidBilling("Too many products in one transaction.");
      await Promise.all([
        ...[...ids].map(async (id) => products.set(id, (await transaction.get(productRef(db, id))).data())),
        ...[...customerIds].map(async (id) => {
          const customer = await transaction.get(db.collection(SECTION_COLLECTIONS.customers).doc(id));
          if (!customer.exists) throw invalidBilling("The selected customer no longer exists.", 409);
        }),
      ]);
    }
    const numberClaims = new Map();
    const history = new Set();
    if (section === "products") {
      await Promise.all(inputs.map(async ({ op, prior }) => {
        if (!prior || !["set", "delete"].includes(op.type) || stock(prior) !== null) return;
        if (op.type === "delete" && prior.inventory) return;
        const value = op.value;
        if (op.type === "set" && isServiceProduct(value) === isServiceProduct(prior) && (value.unit === undefined || sameUnit(value, prior)) &&
            (!value.inventory || isDeepStrictEqual(value.inventory, prior.inventory))) return;
        const movements = await transaction.get(db.collection("camCrewStockMovements").where("productId", "==", op.id).limit(1));
        if (movements.docs.length) history.add(op.id);
      }));
      const candidates = inputs.filter(({ op, prior }) => ["create", "set"].includes(op.type) &&
        (!prior || normalizedProductNumber(op.value.number) !== legacyProductNumber(prior.number)));
      if (candidates.length) {
        const existing = await transaction.get(collection.select("number"));
        for (const { op } of candidates) {
          const number = normalizedProductNumber(op.value.number);
          if (numberClaims.has(number) || existing.docs.some(doc => doc.id !== op.id &&
            legacyProductNumber(doc.get("number")) === number)) {
            throw invalidBilling("This product number already exists.", 409);
          }
          const ref = db.collection("camCrewProductNumberRegistry").doc(productNumberKey(number));
          const claim = await transaction.get(ref);
          if (claim.exists && claim.get("productId") !== op.id) throw invalidBilling("This product number is already reserved.", 409);
          numberClaims.set(number, { ref, productId: op.id });
        }
      }
    }
    if (section === "products") {
      await Promise.all(inputs.map(async ({ op, prior }) => {
        if (!["create", "set"].includes(op.type) || !op.value.categoryId || op.value.categoryId === prior?.categoryId) return;
        assertValidRecordId(op.value.categoryId);
        const category = await transaction.get(db.collection("camCrewProductCategories").doc(op.value.categoryId));
        if (!category.exists || category.get("active") !== true || category.get("name") !== op.value.category) {
          throw invalidBilling("Select an active catalogue category.");
        }
      }));
    }
    const saved = [];
    for (const { op, prior } of inputs) {
      let value = op.type === "delete" ? undefined : op.value;
      if (section === "products") {
        if (op.type === "archive" || op.type === "restore") {
          const isActive = op.type === "restore";
          transaction.update(collection.doc(op.id), { isActive });
          saved.push({ ...prior, isActive });
          continue;
        }
        if (op.type === "delete" && prior?.allocatedStock > 0) throw invalidBilling("This product is allocated to invoices.", 409);
        if (op.type === "delete" && prior?.inventory) throw invalidBilling("Retain this inventory product and its stock history.", 409);
        if (op.type === "delete" && (stock(prior) !== null || history.has(op.id))) {
          throw invalidBilling("Archive this product to retain its stock and movement history.", 409);
        }
        if (op.type !== "delete") {
          if (actor && actor.role !== "superadmin") {
            if (value.purchasePrice != null && value.purchasePrice !== "") throw invalidBilling("Purchase-cost permission required.", 403);
            value = { ...value, purchasePrice: productPurchasePrice(prior) };
            if (prior && productPurchasePrice(prior) !== null && value.inventory &&
                !sameConversion(value.inventory.purchase, prior.inventory?.purchase ?? { ...unitSnapshot(prior), factor: 1 })) {
              throw invalidBilling("Purchase unit changes require cost permission.", 403);
            }
          }
          value = normalizedProduct(value, prior, op.expectedStock, history.has(op.id));
          if (op.type === "create" && value.stock !== null) {
            const purchase = value.inventory && op.value.openingUnit === "purchase" && op.value.openingStock != null;
            const selected = purchase ? value.inventory.purchase : value;
            stockMovement(transaction, db, value, 0, value.stock, "opening", op.id, actor, {
              enteredQuantity: Number(op.value.openingStock ?? value.stock), enteredUnit: purchase ? "purchase" : "base",
              selectedUnit: unitSnapshot(selected), conversionFactor: purchase ? selected.factor : 1,
              customUnit: value.customUnit, baseQuantity: value.stock,
            });
          }
        }
      } else if (op.type === "set") {
        const submitted = { ...value };
        const existing = { ...invoiceResponse(prior, actor) };
        for (const field of paymentFields) { delete submitted[field]; delete existing[field]; }
        const paymentOnly = isDeepStrictEqual(submitted, existing) ||
          (!mayEditInvoices && Object.keys(submitted).every((key) => isDeepStrictEqual(submitted[key], existing[key])));
        if (paymentOnly) {
          if (["cancelled", "canceled", "draft"].includes(String(prior.status).trim().toLowerCase())) {
            throw invalidBilling("Invalid payment details.");
          }
          if (op.expectedPaidAmount !== undefined && op.expectedPaidAmount !== invoicePayment(prior).paidAmount)
            throw invalidBilling("Payment changed. Refresh before recording another payment.", 409);
          value = applyPayment(prior, value);
          if (value.paidAmount < invoicePayment(prior).paidAmount) throw invalidBilling("Payment cannot reduce the amount already received.", 409);
          if (actor && prior.serviceRequestId && (value.status !== prior.status || value.method !== (prior.method ?? "") || value.paidAmount !== prior.paidAmount)) {
            transaction.create(db.collection("camCrewAdminActivityLogs").doc(), {
              action: "service.invoicePaymentUpdated", module: "service", targetId: prior.serviceRequestId,
              invoiceId: op.id, actorId: actor.id, actorName: actor.name || "", actorRole: actor.role,
              createdAt: FieldValue.serverTimestamp(),
            });
          }
        } else {
          if (!mayEditInvoices) throw invalidBilling("Payments permission can only update invoice payment amount, status and method.", 403);
          if (isTaxableHistory(prior)) throw invalidBilling("Historical taxable invoices are read-only except for payment updates.", 409);
          if ((value.billingRevision || 0) !== (prior.billingRevision || 0)) throw invalidBilling("Invoice changed. Refresh and try again.", 409);
          value = invoiceItems(value, prior, products);
        }
      } else if (op.type === "create") {
        value = applyPayment(invoiceItems(value, null, products), value);
        if (service) value = { ...value, serviceRequestId: draft.serviceRef.id,
          serviceReference: String(service.reference || draft.serviceRef.id).slice(0, 120), sourceType: "service",
          invoiceCreatedAt: new Date().toISOString(), invoiceCreatedBy: draft.actor.name || draft.actor.id };
      }
      if (section === "invoices" && value) {
        const payment = invoicePayment(value);
        value.billMetadata = { ...value.billMetadata, terms: payment.terms };
        if (recordedPayment(value) !== null && ["Pending", "Paid", "Partially Paid"].includes(value.status)) value.status = payment.status;
      }
      if (section === "invoices" && value?.inventoryAllocations !== prior?.inventoryAllocations) {
        const allocations = new Map();
        for (const entry of prior?.inventoryAllocations || []) allocations.set(entry.id, (allocations.get(entry.id) || 0) - entry.quantity);
        for (const entry of value?.inventoryAllocations || []) allocations.set(entry.id, (allocations.get(entry.id) || 0) + entry.quantity);
        for (const [id, delta] of allocations) {
          if (!delta) continue;
          const entries = changes.get(id) || [];
          entries.push({ delta, reference: op.id, type: op.type === "delete" ? "invoice_restore" : op.type === "create" ? "invoice_sale" : "invoice_edit" });
          changes.set(id, entries);
        }
      }
      const ref = collection.doc(op.id);
      if (op.type === "delete") transaction.delete(ref);
      else if (op.type === "create") transaction.create(ref, value);
      else transaction.set(ref, value);
      if (op.type !== "delete") saved.push(value);
    }
    for (const [number, claim] of numberClaims) transaction.set(claim.ref, { number, productId: claim.productId });
    const adjustedStock = [];
    for (const [id, movements] of changes) {
      const delta = movements.reduce((sum, entry) => sum + entry.delta, 0);
      const product = products.get(id);
      if (!product || stock(product) === null) throw invalidBilling("Inventory product is unavailable.", 409);
      const { unit } = unitSnapshot(product);
      const initial = quantityMilli(product.stock, unit, true);
      const remaining = initial - delta;
      if (remaining < 0) throw invalidBilling(`Insufficient stock for ${product.name}.`, 409);
      quantityMilli(remaining / 1000, unit, true);
      const allocatedStock = (product.allocatedStock || 0) + delta;
      if (allocatedStock < 0) throw invalidBilling("Invoice inventory could not be reconciled.", 409);
      transaction.update(productRef(db, id), { stock: remaining / 1000, allocatedStock });
      let balance = initial;
      for (const movement of movements.sort((a, b) => a.delta - b.delta)) {
        const after = balance - movement.delta;
        stockMovement(transaction, db, { ...product, id }, balance / 1000, after / 1000, movement.type, movement.reference, actor);
        balance = after;
      }
      adjustedStock.push({ id, stock: remaining / 1000, allocatedStock });
    }
    if (draft) transaction.set(draft.ref, { draft: null, revision: draft.revision + 1, updatedAt: new Date() });
    if (service) {
      const invoice = saved[0];
      transaction.update(draft.serviceRef, { billingInvoiceId: invoice.id, billingDraftActive: false });
      transaction.create(db.collection("camCrewAdminActivityLogs").doc(), {
        action: "service.invoiceFinalized", module: "service", targetId: draft.serviceRef.id, invoiceId: invoice.id,
        actorId: draft.actor.id, actorName: draft.actor.name || "", actorRole: draft.actor.role, createdAt: FieldValue.serverTimestamp(),
      });
    }
    plan?.commit();
    return { saved, adjustedStock };
  });
}
