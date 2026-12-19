import { createHash } from "node:crypto";

export const SERIES = "camCrewInvoiceSeries";
const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const conflict = message => Object.assign(new Error(message), { status: 409 });

export function seriesKey(prefix, year) {
  return digest([prefix, year]);
}

export function formatInvoiceId(prefix, year, number) {
  return prefix + "-" + year + "-" + String(number).padStart(3, "0");
}

// A reviewed opening reservation is mandatory, including for a new fiscal series.
// Independent immutable reservations detect a missing or rolled-back counter.
export async function readSeries(db, tx, prefix, year) {
  const key = seriesKey(prefix, year);
  const ref = db.collection(SERIES).doc(key);
  const issued = db.collection(SERIES + "/" + key + "/issued");
  const [counter, latest] = await Promise.all([
    tx.get(ref), tx.get(issued.orderBy("number", "desc").limit(1)),
  ]);
  const state = counter.data();
  const head = latest.docs[0];
  if (!state || state.prefix !== prefix || state.year !== year ||
      !Number.isSafeInteger(state.high) || state.high < 24 || state.high >= Number.MAX_SAFE_INTEGER ||
      head?.id !== String(state.high) || head.data().number !== state.high) {
    throw conflict("Invoice numbering needs verification for this prefix and year. No invoice was issued.");
  }
  return { ref, issued, high: state.high };
}

export async function currentPrefix(db, tx) {
  const settings = (await tx.get(db.collection("camCrewConfig").doc("businessSettings"))).data();
  return String(settings?.invoicePrefix || "INV").trim() || "INV";
}

// Rebuild this plan on each Firestore retry. Stage writes only after all reads.
export async function planInvoiceNumbers(db, tx, input, actor) {
  const prefix = await currentPrefix(db, tx);
  const series = new Map();
  const reservations = [];
  const operations = [];
  for (const op of input) {
    if (op.type !== "create") {
      operations.push(op);
      continue;
    }
    const date = op.value.date;
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
      throw Object.assign(new Error("Invalid invoice date."), { status: 400 });
    }
    const year = date.slice(0, 4);
    if (!series.has(year)) series.set(year, await readSeries(db, tx, prefix, year));
    const counter = series.get(year);
    const number = ++counter.high;
    if (!Number.isSafeInteger(number)) throw conflict("Invoice number limit reached.");
    const id = formatInvoiceId(prefix, year, number);
    const receipt = db.collection("camCrewInvoiceSubmissions").doc(digest([actor.id, op.id]));
    if ((await tx.get(receipt)).exists) throw conflict("This submission already exists. Check the invoice list before retrying.");
    const claim = counter.issued.doc(String(number));
    reservations.push({ receipt, claim, number, id });
    operations.push({ ...op, id, value: { ...op.value, id } });
  }
  return {
    operations,
    commit() {
      for (const { receipt, claim, number, id } of reservations) {
        tx.create(receipt, { id });
        tx.create(claim, { number, id });
      }
      for (const counter of series.values()) tx.update(counter.ref, { high: counter.high });
    },
  };
}
