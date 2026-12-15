import { initializeApp, applicationDefault } from "firebase-admin/app";
import { getFirestore, Timestamp, GeoPoint, DocumentReference, FieldPath } from "firebase-admin/firestore";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve, relative, isAbsolute } from "node:path";
import { createHash } from "node:crypto";

const PROJECT = "cam-crew-da27f";
const [project, destination, ...extra] = process.argv.slice(2);
if (project !== PROJECT || !destination || extra.length ||
    process.env.FIRESTORE_EMULATOR_HOST || process.env.GOOGLE_APPLICATION_CREDENTIALS) {
  throw new Error("Use the approved production project, local ADC and an external backup directory.");
}
const out = resolve(destination);
const rel = relative(process.cwd(), out);
if (!rel || (!rel.startsWith("..") && !isAbsolute(rel))) {
  throw new Error("Backup must be outside the project directory.");
}
const db = getFirestore(initializeApp({ projectId: PROJECT, credential: applicationDefault() }));
function encode(v) {
  if (v === null || typeof v === "boolean" || typeof v === "string") return ["scalar", v];
  if (typeof v === "number") return ["number", Object.is(v,-0) ? "-0" : String(v)];
  if (typeof v === "bigint") return ["bigint", String(v)];
  if (v instanceof Timestamp) return ["timestamp", v.seconds, v.nanoseconds];
  if (v instanceof GeoPoint) return ["geo", v.latitude, v.longitude];
  if (v instanceof DocumentReference) return ["ref", v.path];
  if (Buffer.isBuffer(v) || v instanceof Uint8Array) return ["bytes", Buffer.from(v).toString("base64")];
  if (Array.isArray(v)) return ["array", v.map(encode)];
  if (v && [Object.prototype, null].includes(Object.getPrototypeOf(v))) {
    return ["map", Object.entries(v).sort(([a],[b])=>a.localeCompare(b)).map(([k,x])=>[k,encode(x)])];
  }
  throw new Error("Unsupported Firestore value; backup aborted.");
}
const records = [];
const startedAt = new Date().toISOString();
try {
  // listDocuments also discovers missing parent documents with subcollections.
  async function walk(collection) {
    for (const ref of await collection.listDocuments()) {
      const snap = await ref.get();
      if (snap.exists) records.push({ path: ref.path, data: encode(snap.data()) });
      for (const child of await ref.listCollections()) await walk(child);
    }
  }
  for (const collection of await db.listCollections()) await walk(collection);
  records.sort((a,b)=>a.path.localeCompare(b.path));
  const payload = JSON.stringify({ version:1, project:PROJECT, records }, null, 2);
  const counts = Object.create(null);
  for (const r of records) {
    const c = r.path.split("/").slice(0,-1).join("/");
    counts[c] = (counts[c] || 0) + 1;
  }
  const manifest = { project:PROJECT, startedAt, completedAt:new Date().toISOString(),
    documentCount:records.length, collectionCounts:counts,
    sha256:createHash("sha256").update(payload).digest("hex"),
    consistency:"non-atomic traversal; pause all writers externally" };
  await mkdir(out, { recursive:false });
  await writeFile(resolve(out,"firestore-backup.json"),payload,{flag:"wx"});
  await writeFile(resolve(out,"backup-manifest.json"),JSON.stringify(manifest,null,2),{flag:"wx"});
  console.log(JSON.stringify({documentCount:records.length, sha256:manifest.sha256, directory:out},null,2));
} finally { await db.terminate(); }
