const {spawn}=require("child_process"),fs=require("fs");
const chrome=spawn("C:/Program Files/Google/Chrome/Application/chrome.exe",["--headless=new","--no-first-run","--disable-background-networking","--host-resolver-rules=MAP localhost 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1","--user-data-dir="+fs.mkdtempSync(require("os").tmpdir()+"/erpqa"),"--remote-debugging-pipe"],{stdio:["ignore","ignore","ignore","pipe","pipe"]});
let buf="",i=0,callbacks={},sessionId;
chrome.stdio[4].on("data",d=>{buf+=d;while(buf.includes("\0")){const n=buf.indexOf("\0"),m=JSON.parse(buf.slice(0,n));buf=buf.slice(n+1);callbacks[m.id]?.(m.result||m.error)}});
const call=(method,params={})=>new Promise(r=>{callbacks[++i]=r;chrome.stdio[3].write(JSON.stringify({method,params,id:i,sessionId})+"\0")});
(async()=>{
const {targetId}=await call("Target.createTarget",{url:"about:blank"});
sessionId=(await call("Target.attachToTarget",{targetId,flatten:true})).sessionId;
await call("Network.enable");
await call("Network.setBlockedURLs",{urls:["*/api/*","https://*"]});
for(const path of ["/","/client-request","/admin/login","/admin/logout","/bill","/admin/dashboard"]){
await call("Page.navigate",{url:"http://127.0.0.1:18766"+path});
await new Promise(r=>setTimeout(r,1150));
for(const width of [360,390,768,1024,1440,1920]){
await call("Emulation.setDeviceMetricsOverride",{width,height:850,deviceScaleFactor:1,mobile:false});
await new Promise(r=>setTimeout(r,250));
const {result}=await call("Runtime.evaluate",{expression:'[location.pathname,document.documentElement.scrollWidth,document.body.innerText.slice(0,45),[...document.links].filter(a=>a.hash&&!document.getElementById(a.hash.slice(1))).map(a=>a.hash),document.querySelectorAll("h1").length]',returnByValue:true});
console.log(path,width,JSON.stringify(result?.value));
if(width===360||result?.value[1]>width)fs.writeFileSync("audit25/"+(path.slice(1).replace("/","-")||"home")+width+".png",Buffer.from((await call("Page.captureScreenshot")).data,"base64"));
}}
})().finally(()=>call("Browser.close"));
