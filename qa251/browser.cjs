let exceptions=0, hydration=0;
const {spawn}=require("child_process"),fs=require("fs");
const chrome=spawn("C:/Program Files/Google/Chrome/Application/chrome.exe",["--headless=new","--no-first-run","--disable-background-networking","--host-resolver-rules=MAP localhost 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1","--user-data-dir="+fs.mkdtempSync(require("os").tmpdir()+"/erpqa"),"--remote-debugging-pipe"],{stdio:["ignore","ignore","ignore","pipe","pipe"]});
let buf="",i=0,callbacks={},sessionId;
chrome.stdio[4].on("data",d=>{buf+=d;while(buf.includes("\0")){const n=buf.indexOf("\0"),m=JSON.parse(buf.slice(0,n));buf=buf.slice(n+1);if(m.method==="Runtime.exceptionThrown")exceptions++;
if(m.method==="Runtime.consoleAPICalled" && /hydration|react error #(418|423|425)/i.test(JSON.stringify(m.params)))hydration++;
callbacks[m.id]?.(m.result||m.error)}});
const call=(method,params={})=>new Promise(r=>{callbacks[++i]=r;chrome.stdio[3].write(JSON.stringify({method,params,id:i,sessionId})+"\0")});
const {Firestore}=require("firebase-admin/firestore"),crypto=require("crypto");
process.env.FIRESTORE_EMULATOR_HOST="127.0.0.1:18765";
const projectId="demo-hotfix-"+Date.now(), secret=crypto.randomBytes(32).toString("hex");
const db=new Firestore({projectId});
const url="http://127.0.0.1:18766";
const server=spawn(process.execPath,["node_modules/next/dist/bin/next","start","-H","127.0.0.1","-p","18766"],{stdio:"inherit",env:{...process.env,ADMIN_SESSION_SECRET:secret,FIREBASE_PROJECT_ID:projectId,FIREBASE_CLIENT_EMAIL:"fixture@demo.invalid",FIREBASE_PRIVATE_KEY:crypto.generateKeyPairSync("rsa",{modulusLength:2048}).privateKey.export({type:"pkcs8",format:"pem"})}});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
const {targetId}=await call("Target.createTarget",{url:"about:blank"});
sessionId=(await call("Target.attachToTarget",{targetId,flatten:true})).sessionId;
await call("Network.enable");await call("Runtime.enable");

await call("Network.setBlockedURLs",{urls:["https://*","*/api/cron/*","*/api/client-requests*"]});
const {createAdminSession,ADMIN_SESSION_COOKIE}=await import("../lib/adminSession.js");
const session=async(role,id)=>call("Network.setCookie",{url,name:ADMIN_SESSION_COOKIE,value:await createAdminSession(secret,{role,id,name:"Fixture"})});
await db.doc("camCrewSubAdmins/qa").set({isActive:true,sessionVersion:0,permissions:{customers:{view:true},dashboard:{view:true}}});
await db.doc("camCrewCustomers/c").set({name:"QA Customer",address:"Fixture Lane Alpha"});
const items=Array.from({length:65},(_,i)=>({name:"Cable test "+i,qty:1,unit:"m",price:20,amount:20,hsnSac:"001234",discount:0,lineId:"line"+i}));
await db.doc("camCrewInvoices/fixture").set({customerId:"c",customerName:"QA Customer",items,date:"2026-12-15",total:1300,status:"Pending",method:""});
const run=async expression=>(await call("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true})).result?.value;
const go=async path=>{await call("Page.navigate",{url:url+path});await wait(1600)};
const size=async width=>{await call("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:false});await wait(130)};
const click=async label=>{const found=await run('(()=>{let b=[...document.querySelectorAll("button,a")].find(e=>[e.innerText.trim(),e.getAttribute("title"),e.getAttribute("aria-label"),e.textContent.trim()].includes('+JSON.stringify(label)+'));if(b)b.click();return !!b})()');await wait(370);return found};
const fill=async value=>run(`(()=>{const el=document.querySelector('form input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));return el.value})()`);
const snapshot=async()=>run('document.body.innerText.slice(0,380)');
for(let attempt=0;attempt<50;attempt++){
  try {if((await fetch(url)).ok)break;} catch {}
  await wait(300);
}
await size(360);await go("/");
console.log("mobile login",await run(`JSON.stringify(document.querySelector('a[href="/admin/login"]').getBoundingClientRect())`));
await wait(800);
fs.writeFileSync("qa251/home.png",Buffer.from((await call("Page.captureScreenshot")).data,"base64"));
await size(1440);
await session("admin","qa");await go("/admin/dashboard");
console.log("limited",await snapshot());
console.log("admin settings denied",await run(`fetch("/api/billing/state",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({section:"settings",value:{company:"Denied"}})}).then(r=>r.status)`));
await db.doc("camCrewSubAdmins/qa").update({isActive:false});
console.log("disabled session",await run('fetch("/api/admin/session").then(r=>r.status)'));
await session("superadmin","super-admin");await go("/admin/dashboard");
console.log("super",await snapshot());
for(const label of ["Customers","Settings","Payments","Reports","Service Requests","Workshop","New Invoice"]){
console.log("open",label,await click(label));
for(let attempt=0;attempt<40 && !await run('document.querySelector("main")!==null || document.body.innerText.includes("Logout")');attempt++)await wait(150);
if(label==="Customers")await click("Add Customer");
for(const w of [360,390,768,1024,1440,1920]){
await size(w);
console.log(label,w,await run('[document.documentElement.scrollWidth,document.forms.length,document.querySelectorAll("input").length,document.querySelectorAll("select").length,document.body.innerText.slice(-65)]'));
}
if(label==="Customers" || label==="Settings"){
  await fill("Fixture Update");
  await run(`window.actualFetch=window.fetch;window.attempts=0;window.fetch=async (...args)=>{
    if(args[0]==="/api/billing/state" && args[1]?.method==="POST"){
      window.attempts++; await new Promise(r=>setTimeout(r,800)); throw new Error("Offline fixture");
    } return window.actualFetch(...args)
  };document.forms[0].requestSubmit();document.forms[0].requestSubmit();true`);
  await wait(250);
  console.log(label,"busy",await run('[window.attempts,document.body.innerText.includes("Saving..."),document.body.innerText.includes("saved successfully")]'));
  await wait(900);
  console.log(label,"failure",await run('[window.attempts,document.querySelector("form input")?.value,document.body.innerText.includes("Offline fixture"),document.body.innerText.includes("saved successfully")]'));
  await run("window.fetch=window.actualFetch;true");
}
if(label==="Customers"){
  await click("Save Customer");await wait(600);
  console.log("customer retry",await run('document.body.innerText.includes("Fixture Update") && !document.forms.length'));
  await go("/admin/dashboard");
}
if(label==="Settings"){
console.log("save",await click("Save Business & Bank Details"));await wait(700);console.log(await run('document.body.innerText.slice(-270)'));
await go("/admin/dashboard");await click("Settings");await wait(1200);console.log("settings reloaded",await run('document.querySelector("form input")?.value'));
}
}
await go("/bill?invoice=fixture");await wait(1200);
console.log("bill",await snapshot());
const hasAddress=address=>run(`document.body.innerText.toLowerCase().includes(${JSON.stringify(address.toLowerCase())})`);
console.log("legacy original address",await hasAddress("Fixture Lane Alpha"));
await db.doc("camCrewCustomers/c").update({address:"Fixture Lane Beta"});
await go("/bill?invoice=fixture");await wait(900);
console.log("legacy changed address",await hasAddress("Fixture Lane Beta"));
console.log("runtime exceptions",exceptions,"hydration warnings",hydration);
const pdf=await call("Page.printToPDF",{paperWidth:8.2677,paperHeight:11.6929,preferCSSPageSize:true,printBackground:true});
if(pdf.data){const {PDFDocument}=require("pdf-lib");const doc=await PDFDocument.load(Buffer.from(pdf.data,"base64"));console.log("PDF",doc.getPageCount(),doc.getPage(0).getSize())}
})().finally(async()=>{server.kill();await db.terminate();await call("Browser.close")});
