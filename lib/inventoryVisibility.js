const catalogueFields = ["id", "number", "name", "category", "categoryId", "productType", "sku", "barcode", "brand", "model",
  "hsnSac", "hsn", "unit", "customUnit", "price", "salePrice", "stock", "allocatedStock", "schemaVersion", "isActive"];
const invoiceLineFields = ["lineId", "productId", "number", "name", "unit", "customUnit", "hsnSac", "hsn", "qty", "price",
  "isService", "discount", "amount", "total", "gst", "taxAmount", "cgst", "sgst", "igst", "sellingUnitId", "conversionFactor", "quantityPrecision"];
const pick = (record, fields) => Object.fromEntries(fields.filter((key) => Object.hasOwn(record, key)).map((key) => [key, record[key]]));

export function catalogueResponse(record, context) {
  if (context?.role === "superadmin") return record;
  const visible = pick(record, catalogueFields);
  if (visible.salePrice !== null && visible.salePrice !== undefined && visible.salePrice !== "") visible.price = visible.salePrice;
  if (record.inventory) {
    const inventory = record.inventory;
    visible.inventory = {
      purchase: pick(inventory.purchase || {}, ["unit", "customUnit", "factor"]),
      minimumStock: inventory.minimumStock, defaultId: inventory.defaultId,
      sellingUnits: (inventory.sellingUnits || []).map(row => pick(row, ["id", "unit", "customUnit", "factor", "rate", "active", "precision"])),
    };
  }
  return { ...visible, costRestricted: true };
}

export function invoiceResponse(record, context) {
  if (!context || context.role === "superadmin" || !Array.isArray(record.items)) return record;
  return { ...record, items: record.items.map((item) => pick(item, invoiceLineFields)) };
}
