import { initializeApp, applicationDefault } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { reconcileProductNumbers } from "../lib/productNumberRegistry.js";

const [mode, projectId, ...extra] = process.argv.slice(2);
const host = process.env.FIRESTORE_EMULATOR_HOST;
const emulator = mode === "--emulator" && /^demo-[a-z0-9-]+$/.test(projectId || "") && /^(127\.0\.0\.1|localhost):\d+$/.test(host || "");
const cloud = mode === "--cloud-read-only" && /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId || "") && !host;
if (extra.length || (!emulator && !cloud)) {
  console.error("Usage: node scripts/reconcile-product-numbers.mjs --emulator demo-PROJECT (loopback FIRESTORE_EMULATOR_HOST), or --cloud-read-only PROJECT (approved read-only ADC).");
  process.exit(2);
}

const db = getFirestore(initializeApp({ projectId, ...(cloud ? { credential: applicationDefault() } : {}) }));
try {
  const report = await db.runTransaction(async transaction => {
    const [products, claims] = await Promise.all([
      transaction.get(db.collection("camCrewProducts").select("id", "number", "name", "stock", "allocatedStock", "price", "salePrice", "purchasePrice")),
      transaction.get(db.collection("camCrewProductNumberRegistry").select("number", "productId")),
    ]);
    const records = snapshot => snapshot.docs.map(doc => ({ id: doc.id, data: doc.data() }));
    return reconcileProductNumbers(records(products), records(claims));
  }, { readOnly: true });
  console.log(JSON.stringify({ projectId, ...report }, null, 2));
} catch (error) {
  console.error("Dry run failed:", error.code ?? error.name);
  process.exitCode = 1;
} finally {
  await db.terminate();
}
