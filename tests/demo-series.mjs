import { SERIES, seriesKey } from "../lib/invoiceNumbers.js";

// Synthetic projects only. Never reset or overwrite an existing series.
export async function seedDemoSeries(db, year = "2026", high = 24, prefix = "INV") {
  if (!/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || "") ||
      !db.projectId.startsWith("demo-") || !Number.isSafeInteger(high) || high < 24) throw new Error("Unsafe numbering fixture");
  const ref = db.collection(SERIES).doc(seriesKey(prefix, year));
  const batch = db.batch();
  batch.create(ref, { prefix, year, high });
  batch.create(ref.collection("issued").doc(String(high)), { number: high, opening: true });
  await batch.commit();
}
