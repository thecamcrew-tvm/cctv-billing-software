import { initializeApp } from "firebase-admin/app";
import { getFirestore, Timestamp, GeoPoint } from "firebase-admin/firestore";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

const [project, directory, ...extra] = process.argv.slice(2);
const host = process.env.FIRESTORE_EMULATOR_HOST;
if (!/^demo-[a-z0-9-]+$/.test(project || "") ||
    !/^(127\.0\.0\.1|localhost):[0-9]+$/.test(host || "") ||
    !directory || extra.length || process.env.GOOGLE_APPLICATION_CREDENTIALS) {
  throw new Error("Restore requires a demo project and loopback FIRESTORE_EMULATOR_HOST.");
}
const payload = await readFile(resolve(directory,"firestore-backup.json"),"utf8");
const manifest = JSON.parse(await readFile(resolve(directory,"backup-manifest.json"),"utf8"));
const hash = createHash("sha256").update(payload).digest("hex");
const backup = JSON.parse(payload);
if (hash !== manifest.sha256 || backup.version !== 1 ||
    backup.project !== "cam-crew-da27f" || manifest.project !== backup.project ||
    !Array.isArray(backup.records) || backup.records.length !== manifest.documentCount) {
  throw new Error("Backup integrity validation failed.");
}
const db = getFirestore(initializeApp({projectId:project}));
function decode(a) {
  switch(a[0]) {
    case "scalar": return a[1];
    case "number": return Number(a[1]);
    case "bigint": return BigInt(a[1]);
    case "timestamp": return new Timestamp(a[1],a[2]);
    case "geo": return new GeoPoint(a[1],a[2]);
    case "ref": return db.doc(a[1]);
    case "bytes": return Buffer.from(a[1],"base64");
    case "array": return a[1].map(decode);
    case "map": return Object.fromEntries(a[1].map(([k,v])=>[k,decode(v)]));
    default: throw new Error("Unknown encoded value");
  }
}
try {
  const seen = new Set();
  const rows = backup.records.map(r=>{
    if (typeof r.path !== "string" || r.path.split("/").length % 2 ||
        r.path.split("/").some(x=>!x) || seen.has(r.path) || r.data[0]!=="map")
      throw new Error("Invalid or duplicate document path");
    seen.add(r.path);
    return {ref:db.doc(r.path),data:decode(r.data)};
  });
  if ((await db.listCollections()).length) throw new Error("Use a fresh empty emulator database.");
  for(let i=0;i<rows.length;i+=200) {
    const batch=db.batch();
    for(const row of rows.slice(i,i+200)) batch.create(row.ref,row.data);
    await batch.commit();
  }
  for(const row of rows) {
    const snap=await row.ref.get();
    if(!snap.exists || !isDeepStrictEqual(snap.data(),row.data))
      throw new Error("Restore verification mismatch: "+row.ref.path);
  }
  const actual=new Set();
  async function walk(c) {
    for(const ref of await c.listDocuments()) {
      if((await ref.get()).exists) actual.add(ref.path);
      for(const child of await ref.listCollections()) await walk(child);
    }
  }
  for(const c of await db.listCollections()) await walk(c);
  if(actual.size!==seen.size || [...actual].some(x=>!seen.has(x)))
    throw new Error("Restored document set differs.");
  const report={status:"PASS",project,host,documentCount:actual.size,sha256:hash,verifiedAt:new Date().toISOString()};
  await writeFile(resolve(directory,"backup-verification.json"),JSON.stringify(report,null,2),{flag:"wx"});
  console.log(JSON.stringify(report,null,2));
} finally {await db.terminate();}
