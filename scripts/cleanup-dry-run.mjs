// Offline only. No database client, credentials, mutation mode or deletion commands.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { inventoryStatus } from "../lib/inventoryUnits.js";

const [dir, ...args] = process.argv.slice(2);
if (!dir || args.length) throw Error("Supply one verified backup directory.");
const load = name => readFileSync(join(dir, name));
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const raw = load("firestore-backup.json");
const backup = JSON.parse(raw);
const manifest = JSON.parse(load("backup-manifest.json"));
const verification = JSON.parse(load("backup-verification.json"));
if (backup.version !== 1 || backup.project !== "cam-crew-da27f" || manifest.project !== backup.project ||
    manifest.sha256 !== hash(raw) || verification.sha256 !== manifest.sha256 ||
    verification.status !== "PASS" || !verification.project.startsWith("demo-") ||
    verification.documentCount !== backup.records.length || manifest.documentCount !== backup.records.length) {
  throw Error("Missing verification or inconsistent backup.");
}
function decode([type, value, nanos]) {
  switch (type) {
    case "map": return Object.fromEntries(value.map(([key, item]) => [key, decode(item)]));
    case "array": return value.map(decode);
    case "number": return Number(value);
    case "timestamp": return value * 1000 + nanos / 1e6;
    case "scalar": case "bigint": case "ref": case "bytes": case "geo": return value;
    default: throw Error("Unknown backup type.");
  }
}
const paths = new Map();
const counts = {};
const groups = new Map();
for (const { path, data } of backup.records) {
  const parts = path.split("/");
  if (paths.has(path) || parts.length % 2 || parts.includes("") || data[0] !== "map") throw Error("Invalid backup path.");
  const id = parts.pop();
  const parent = parts.join("/");
  const group = parts.map((part, i) => i % 2 ? "*" : part).join("/");
  counts[parent] = (counts[parent] || 0) + 1;
  const record = { path, id, group, data: decode(data), links: new Set() };
  paths.set(path, record);
  if (!groups.has(group)) groups.set(group, []);
  groups.get(group).push(record);
}
if (!isDeepStrictEqual(counts, manifest.collectionCounts)) throw Error("Collection count mismatch.");

const requests = "billingClientRequests", jobs = "billingClientRequestAssetJobs";
const customers = "camCrewCustomers", invoices = "camCrewInvoices", products = "camCrewProducts";
const drafts = "camCrewInvoiceDrafts", movements = "camCrewStockMovements", logs = "camCrewAdminActivityLogs";
const payments = "camCrewPayments", registry = "camCrewProductNumberRegistry", categories = "camCrewProductCategories";
const rows = group => groups.get(group) || [];
const issues = [];
function connect(row, collection, id, required = true) {
  if (id == null || id === "") return;
  const path = collection + "/" + id;
  const target = paths.get(path);
  if (!target) {
    if (required) issues.push({ record: row.path, missing: path });
    return;
  }
  row.links.add(path);
  target.links.add(row.path);
}
const phones = new Map();
const digits = value => String(value || "").replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
for (const row of rows(customers)) {
  const phone = digits(row.data.phone);
  if (phone) {
    const key = JSON.stringify([String(row.data.name || "").trim().toLowerCase().replace(/\s+/g, " "), phone]);
    connect(row, "camCrewCustomerContacts", hash(key), false);
    phones.set(phone, [...(phones.get(phone) || []), row.id]);
  }
}
const numbered = new Set();
for (const row of paths.values()) {
  const { group, id, data: d } = row;
  const parts = row.path.split("/");
  if (parts.length > 2) connect(row, parts.slice(0, -3).join("/"), parts.at(-3));
  if (group === logs) {
    for (const target of [customers, invoices, products, requests, "camCrewSubAdmins"]) connect(row, target, d.targetId, false);
    if (d.action?.startsWith("invoices.") && d.targetId) numbered.add(d.targetId);
  }
  if (group === requests) {
    connect(row, invoices, d.billingInvoiceId);
    connect(row, customers, d.customerId);
    for (const possible of phones.get(digits(d.phone)) || []) connect(row, customers, possible);
    connect(row, jobs, id, !!d.deletingAt);
    if (d.deletingAt && paths.get(jobs + "/" + id)?.data.kind !== "delete") issues.push({ deleteMarkerWithoutJob: row.path });
  }
  if (group === jobs && d.kind === "delete") {
    connect(row, requests, id);
    const request = paths.get(requests + "/" + id)?.data;
    if (!request?.deletingAt || !isDeepStrictEqual([...(d.publicIds || [])].sort(),
      (request?.images || []).filter(photo => photo.storageProvider === "cloudinary").map(photo => photo.publicId).sort())) {
      issues.push({ inconsistentJob: row.path });
    }
  }
  if (group === "billingClientRequestDuplicates") connect(row, requests, d.requestId);
  if (group === drafts || group === invoices) {
    const value = group === drafts ? d.draft : d;
    if (group === drafts && id.startsWith("service:")) connect(row, requests, id.slice(8));
    if (!value) continue;
    connect(row, customers, value.customerId ?? value.customerSnapshot?.id ?? value.customer?.id ?? value.customerID);
    connect(row, requests, value.serviceRequestId);
    for (const line of [...(value.items || []), ...(value.inventoryAllocations || [])])
      connect(row, products, line.productId || (value.inventoryAllocations?.includes(line) ? line.id : null));
    for (const payment of value.payments || []) connect(row, payments, payment.id, false);
  }
  if (group === movements || group === registry) connect(row, products, d.productId);
  if (group === movements && String(d.type).startsWith("invoice_")) connect(row, invoices, d.reference);
  if (group === products) connect(row, categories, d.categoryId);
  if (d.invoiceId) connect(row, invoices, d.invoiceId, group !== logs);
}
const balances = [];
const milli = value => Math.round(Number(value) * 1000);
for (const product of rows(products).filter(row => inventoryStatus(row.data) !== "Not tracked")) {
  const history = rows(movements).filter(row => row.data.productId === product.id)
    .sort((a,b) => a.data.createdAt - b.data.createdAt || a.id.localeCompare(b.id));
  let before = 0;
  let valid = history.length > 0;
  for (const { data } of history) {
    if (milli(data.before) !== before || before + milli(data.change) !== milli(data.after) ||
        data.unit !== product.data.unit || !data.createdAt) valid = false;
    before = milli(data.after);
  }
  balances.push({ product: product.path, archived: product.data.isActive === false, movements: history.length,
    computed: before / 1000, stock: product.data.stock, reconciled: valid && before === milli(product.data.stock) });
}

const actions = {
  [requests]: "Hold pending jobs. Review request, attachments, duplicates, equipment and status history together.",
  [jobs]: "Do not run the recovery worker until each job and its parent are reviewed.",
  [customers]: "Retain IDs. Verify contacts, drafts, service matches, invoices and offline history before approval.",
  [invoices]: "Preserve invoice IDs, payments, allocations, service links and movement references together.",
  [payments]: "Preserve with invoices. Check embedded payment fields too.",
  [drafts]: "Retain revisions including empty drafts. Check service and customer links.",
  [movements]: "Keep complete movement chains and retry receipts with current balances.",
  [logs]: "Retain audit evidence including deleted invoice IDs.",
  [registry]: "Retain reserved numbers including references to removed products.",
  [products]: "Keep stock, archive flags, services, prices, selling and purchase units.",
  [categories]: "Keep master categories and product links.",
  "billingClientRequestDuplicates": "Keep with parent service request.",
  "billingClientRequests/*/statusHistory": "Preserve with parent service request and audit trail.",
  "billingClientRequests/*/collectedEquipment": "Keep workshop history. Verify return before any request cleanup.",
  "camCrewCustomerContacts": "Keep duplicate-prevention locks and customer references.",
  "camCrewConfig": "Preserve settings, bank data and numbering prefix.",
  "camCrewSubAdmins": "Keep accounts, roles, credentials and permissions.",
};
const marker = /^(?:(?:test|testing|demo|dummy|fixture|sample)\s*)+$/i;
const review = [];
const summary = [];
for (const group of new Set([...groups.keys(), invoices, payments, categories, requests + "/*/privateNotes"])) {
  const items = rows(group);
  let candidates = 0;
  for (const row of items) {
    const d = row.data;
    const explicit = d.isTest === true || d.testRecord === true;
    const reason = explicit ? "explicit test flag" :
      group === customers && marker.test(String(d.name || "").trim()) ? "test-only customer name" :
      group === requests && marker.test(String(d.description || "").trim()) ? "test-only request description" : null;
    if (reason) {
      candidates++;
      review.push({ path: row.path, reason, directDependencies: [...row.links].sort(),
        imageCount: d.images?.length || 0, disposition: "Hold for owner verification. No deletion approved." });
    }
  }
  summary.push({ collection: group, total: items.length, testCandidates: candidates,
    confirmedGenuine: 0, unclassified: items.length - candidates,
    dependencies: [...new Set(items.flatMap(row => [...row.links].map(path => paths.get(path).group)))].sort(),
    action: actions[group] || "Preserve. No automatic cleanup." });
}
const photos = rows(requests).flatMap(row => row.data.images || []);
const photoDir = join(dir, "..", "photos");
const photoManifest = photos.length ? JSON.parse(readFileSync(join(photoDir,"manifest.json"))) : [];
const verifiedPhotos = photos.filter(photo => {
  const entry = photoManifest.find(item => item.publicId === photo.publicId && item.version === photo.version);
  if (!entry || !/^[a-f0-9]{64}\.(jpg|jpeg|png|webp)$/.test(entry.file)) return false;
  const bytes = readFileSync(join(photoDir,entry.file));
  return bytes.length === photo.size && hash(bytes) === entry.sha256;
}).length;
const prefix = rows("camCrewConfig")[0]?.data.invoicePrefix || "INV";
const series = prefix + "-" + manifest.completedAt.slice(0,4) + "-";
const next = Math.max(24, ...rows(invoices).filter(row => row.id.startsWith(series))
  .map(row => Number(row.id.slice(series.length))).filter(Number.isSafeInteger)) + 1;
const proposedNumber = series + String(next).padStart(3, "0");
console.log(JSON.stringify({
  mode: "OFFLINE READ-ONLY", project: backup.project, snapshot: manifest.completedAt, sha256: manifest.sha256,
  restoreVerified: verification.verifiedAt, consistency: manifest.consistency, documentCount: paths.size,
  approvedDeletes: 0, writes: 0, candidateCount: review.length,
  classification: "Markers are leads only. No document is certified genuine without business confirmation. Preserve every record by default.",
  summary, review, balances, issues,
  service: { pendingDeletion: rows(requests).filter(row => row.data.deletingAt).length,
    overdueJobs: rows(jobs).filter(row => row.data.kind === "delete" && row.data.dueAt <= Date.parse(manifest.completedAt)).length,
    photos: photos.length, verifiedPhotos, inCustody: rows(requests + "/*/collectedEquipment").filter(row => row.data.state === "at_workshop").length },
  activeDrafts: rows(drafts).filter(row => row.data.draft).length,
  embeddedPayments: rows(invoices).filter(({data:d}) => d.paidAmount != null || d.amountPaid != null || d.payment || d.paymentDetails || d.payments?.length).length,
  invoiceEvidence: { proposedNumber, previouslyUsed: numbered.has(proposedNumber), loggedIds: [...numbered].sort(),
    creates: rows(logs).filter(row => row.data.action === "invoices.created").length,
    deletes: rows(logs).filter(row => row.data.action === "invoices.deleted").length },
  nextSteps: ["Keep recovery jobs paused and reconcile invoice numbering with issued copies.",
    "Review candidates and all linked records with the owner. Retain ambiguous and protected data.",
    "Before any approved change pause writers, repeat backup and restore verification, compare scope and abort on drift.",
    "Rehearse approved groups in an isolated emulator. Reconcile balances, invoice totals, IDs, equipment and media again."],
}, null, 2));
