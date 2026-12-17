// Offline by default. Live mode requires local ADC, an exact verified snapshot,
// a list of owner-confirmed test opening IDs and an interactive confirmation.
import { isDeepStrictEqual } from "node:util";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { initializeApp, applicationDefault } from "firebase-admin/app";
import { getFirestore, Timestamp, FieldValue } from "firebase-admin/firestore";
import { planStock, products, movements, archive, marker, opening, stageArchive } from "./stock-history-plan.mjs";

const [directory, mode, ...ids] = process.argv.slice(2);
const project = "cam-crew-da27f";
assert(directory && (!mode || mode === "--apply-confirmed-test-openings"), "Supply a verified snapshot directory");
const read = file => readFileSync(resolve(directory, file));
const raw = read("firestore-backup.json");
const sha256 = createHash("sha256").update(raw).digest("hex");
const backup = JSON.parse(raw);
const manifest = JSON.parse(read("backup-manifest.json"));
const proof = JSON.parse(read("backup-verification.json"));
assert(backup.version === 1 && backup.project === project && manifest.project === project &&
  proof.status === "PASS" && /^demo-/.test(proof.project) && proof.sha256 === sha256 &&
  manifest.sha256 === sha256 && proof.documentCount === backup.records.length &&
  manifest.documentCount === backup.records.length, "Unverified backup");
function decode([type, value, nanos]) {
  switch (type) {
    case "scalar": return value;
    case "number": return Number(value);
    case "timestamp": return new Timestamp(value, nanos);
    case "array": return value.map(decode);
    case "map": return Object.fromEntries(value.map(([k,v]) => [k, decode(v)]));
    default: throw Error("Unsupported snapshot type. Stop for review.");
  }
}
const records = backup.records.map(r => ({path:r.path, data:decode(r.data)}));
const expected = new Map(records.map(r => [r.path, r.data]));
assert.equal(expected.size, records.length);
const balances = planStock(records);
const candidates = balances.filter(b => b.reviewable).map(b => b.history[0].id);
const count = collection => records.filter(r => r.path.startsWith(collection + "/")).length;
const report = { project, database: "(default)", snapshot: manifest.completedAt, sha256,
  mode: "DRY RUN", writes: 0, confirmedTest: 0, products: count(products),
  categories: count("camCrewProductCategories"), invoices: count("camCrewInvoices"),
  payments: count("camCrewPayments"), movements, active: count(movements), archive,
  conditionalPlan: { requiresOwnerConfirmation: candidates, maximumArchived: candidates.length,
    replacementOpenings: candidates.length, projectedActive: count(movements) }, balances };
console.log(JSON.stringify(report, null, 2));

if (mode) {
  assert.equal(sha256, "313548bdc5ef9862e329f13b7fbc75de5be22583f38d3320e61db15cf2a7d75a",
    "Snapshot changed. Repeat review before authorising a new scope.");
  assert(process.stdin.isTTY && process.stdout.isTTY && process.env.FIREBASE_PROJECT_ID === project &&
    !process.env.GOOGLE_APPLICATION_CREDENTIALS && !process.env.FIRESTORE_EMULATOR_HOST &&
    !process.env.CI && !process.env.VERCEL, "Interactive local ADC only");
  assert(ids.length && new Set(ids).size === ids.length && ids.every(id => candidates.includes(id)),
    "Only unique, individually reviewed opening IDs are permitted");
  const prompt = createInterface({input:process.stdin, output:process.stdout});
  try {
    const phrase = ["PAUSED", project, sha256, ...ids].join(" ");
    const answer = await prompt.question("Confirm paused writers and owner-approved test IDs by typing " + phrase + "\n");
    assert.equal(answer, phrase);
  } finally { prompt.close(); }
  const db = getFirestore(initializeApp({projectId:project, credential:applicationDefault()}));
  try {
    const collections = new Set([...expected.keys()].map(path => path.slice(0,path.lastIndexOf("/"))));
    for (const name of [archive, "camCrewMaintenance", "camCrewInvoices", "camCrewPayments",
      "camCrewProductCategories"]) collections.add(name);
    for (const ref of await db.listCollections()) collections.add(ref.id);
    async function verify(tx, after) {
      const actual = new Map();
      for (const name of collections) {
        const result = await tx.get(db.collection(name));
        for (const doc of result.docs) actual.set(doc.ref.path, doc.data());
      }
      if (after) {
        const audit = actual.get(marker);
        assert.equal(audit.sha256, sha256);
        assert.deepEqual(audit.ids, ids);
        actual.delete(marker);
        for (const id of ids) {
          const replacement = actual.get(movements + "/baseline-" + id);
          assert(replacement.createdAt instanceof Timestamp);
          const original = expected.get(movements + "/" + id);
          assert.deepEqual(replacement, opening(expected.get(products + "/" + original.productId),
            original.productId, replacement.createdAt));
          actual.delete(movements + "/baseline-" + id);
          assert(!actual.has(movements + "/" + id));
          actual.set(movements + "/" + id, actual.get(archive + "/" + id));
          actual.delete(archive + "/" + id);
        }
      }
      // Never print private document contents in a failed assertion.
      assert(actual.size === expected.size, "Document count drift");
      for (const [path,data] of expected) assert(isDeepStrictEqual(actual.get(path),data), "Record drift at " + path);
    }
    for (const id of ids) assert.equal((await db.doc(movements + "/" + id).listCollections()).length, 0);
    await db.runTransaction(async tx => {
      await verify(tx, false);
      stageArchive(tx, db, records, ids, sha256, FieldValue.serverTimestamp());
    }, {maxAttempts:1});
    console.log("Committed. Verifying stock and preserved documents.");
    await db.runTransaction(tx => verify(tx, true), {readOnly:true});
    console.log("Verified unchanged balances and protected records.");
  } finally { await db.terminate(); }
}
