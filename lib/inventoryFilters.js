import { quoteCsvText } from "./csv.js";

import { inventoryStatus } from "./inventoryUnits.js";

const normalize = value => String(value ?? "").trim().toLowerCase();
const matches = (values, query) => values.some(value => normalize(value).includes(query));

// Older products have only a category name. Never equate a deleted ID with
// a newly created category just because the display names happen to match.
export function inventoryCategories(categories, products) {
  const options = new Map();
  const byName = new Map();
  for (const item of categories) {
    const key = "id:" + item.id;
    options.set(key, { key, name: item.name, inactive: item.active === false });
    byName.set(normalize(item.name), key);
  }
  function resolve(item) {
    const name = String(item?.category || "").trim();
    const key = item?.categoryId ? "id:" + item.categoryId :
      byName.get(normalize(name)) || (name ? "name:" + normalize(name) : "none");
    return options.get(key) || { key, name: name || (item?.categoryId ? "Deleted category" : "Uncategorised") };
  }
  for (const product of products) {
    const entry = resolve(product);
    options.set(entry.key, entry);
  }
  return { resolve, options: [...options.values()].sort((a, b) => a.name.localeCompare(b.name)) };
}

export function stockCandidates(products, categories, category, search, archived = false) {
  const query = normalize(search);
  const { resolve } = inventoryCategories(categories, products);
  return products.filter(product => (product.isActive === false) === archived && inventoryStatus(product) !== "Not tracked" &&
    (!category || resolve(product).key === category) &&
    matches([product.name, product.number, product.barcode, product.sku], query));
}

export function visibleSelection(rows, visible, createRow) {
  const selected = new Set(rows.map(row => row.product.id));
  const additions = [];
  for (const product of visible) {
    if (selected.has(product.id)) continue;
    selected.add(product.id);
    additions.push(createRow(product));
  }
  return [...rows, ...additions];
}

export function movementMatcher(categories, products, params) {
  const { resolve } = inventoryCategories(categories, products);
  const catalogue = new Map(products.map(product => [product.id, product]));
  const query = normalize(params.get("search"));
  const filter = params.get("category");
  return item => {
    const product = catalogue.get(item.productId);
    const category = resolve(item.categoryId || item.category ? item : product);
    if (filter && category.key !== filter) return null;
    if (query && !matches([item.id, item.productId, item.name, item.number, item.reason, item.remarks,
      item.actorId, item.actorName, item.reference, item.transactionId, product?.name, product?.number], query)) return null;
    return { ...item, category: category.name, categoryKey: category.key };
  };
}

export function historyCsv(rows) {
  const escape = value => {
    const text = String(value ?? "");
    const safe = typeof value === "string" && /^\s*[=+@-]/.test(text) ? "'" + text : text;
    return quoteCsvText(safe);
  };
  return rows.map(row => row.map(escape).join(",")).join("\r\n");
}
