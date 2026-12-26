"use strict";

// Offline end-to-end checks using an isolated headless Edge/Chromium profile.
// No npm packages. Run with Node >= 22.15 (built-in WebSocket and fetch).
const path=require("node:path");
const fs=require("node:fs");
const os=require("node:os");
const {spawn}=require("node:child_process");
const {pathToFileURL}=require("node:url");
const assert=require("node:assert/strict");
const {setTimeout:delay}=require("node:timers/promises");
const root=path.resolve(__dirname,"..");
const artifacts=process.argv.includes("--screens");
const quick=process.argv.includes("--quick");
const quantumOnly=process.argv.includes("--quantum");
const single=process.argv.includes("--single");
const shots=path.join(root,"docs");
const candidates=[
  process.env.BROWSER_PATH,
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "/usr/bin/chromium","/usr/bin/google-chrome","/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
];
const executable=candidates.find(p=>p&&fs.existsSync(p));
if (!executable) throw Error("请用 BROWSER_PATH 指定本机 Edge 或 Chromium 可执行文件。");
const entry=pathToFileURL(path.join(root,single?"portable.html":"index.html")).href;
const temp=fs.realpathSync(os.tmpdir());
const profile=fs.mkdtempSync(path.join(temp,"xiwei-check-"));
const browser=spawn(executable,[
  "--headless=new","--disable-gpu","--no-first-run","--no-default-browser-check","--disable-extensions",
  "--disable-background-networking","--disable-sync","--remote-debugging-port=0","--remote-debugging-address=127.0.0.1",
  "--user-data-dir="+profile,"about:blank"
],{windowsHide:true,stdio:["ignore","ignore","pipe"]});
let browserLog="";
browser.stderr.on("data",b=>{browserLog=(browserLog+b.toString()).slice(-2000);});
let socket,seq=0;
const events=[], failures=[], pending=new Map();
function send(method,params={}) {
  const id=++seq;
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{pending.delete(id);reject(Error(method+" timed out"));},20000);
    pending.set(id,{resolve,reject,timer});
    socket.send(JSON.stringify({id,method,params}));
  });
}
async function connect() {
  let target;
  const portFile=path.join(profile,"DevToolsActivePort");
  for (let i=0;i<180&&!target;i++) {
    if (browser.exitCode!==null && i>60) throw Error("Edge exited before startup ("+browser.exitCode+") "+browserLog);
    if (fs.existsSync(portFile)) {
      try {
        const port=Number(fs.readFileSync(portFile,"utf8").split("\n")[0]);
        const pages=await (await fetch("http://127.0.0.1:"+port+"/json/list")).json();
        target=pages.find(e=>e.type==="page" && e.url==="about:blank");
      } catch {}
    }
    if (!target) await delay(100);
  }
  if (!target) throw Error("Headless browser did not become ready. "+browserLog);
  socket=new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject;});
  socket.onmessage=({data})=>{
    const m=JSON.parse(data);
    const waiter=pending.get(m.id);
    if (waiter) {
      clearTimeout(waiter.timer);pending.delete(m.id);
      if (m.error) waiter.reject(Error(m.error.message));else waiter.resolve(m.result);
    } else if (m.method==="Runtime.exceptionThrown") {
      const d=m.params.exceptionDetails;
      failures.push(d.exception?.description||d.text+" at "+d.url+":"+d.lineNumber);
    } else if (m.method==="Runtime.consoleAPICalled" && m.params.type==="error") {
      failures.push(m.params.args.map(a=>a.value??a.description).join(" "));
    } else if (m.method==="Log.entryAdded" && m.params.entry.level==="error") {
      failures.push(m.params.entry.text+" "+(m.params.entry.url||""));
    } else if (m.method==="Network.requestWillBeSent" && /^https?:/i.test(m.params.request.url)) {
      failures.push("Unexpected network request "+m.params.request.url);
    } else if (m.method==="Page.loadEventFired") events.push("load");
  };
  await Promise.all(["Page","Runtime","Network","Log"].map(domain=>send(domain+".enable")));
  console.log((await send("Browser.getVersion")).product,single?"portable.html":"index.html");
}
async function evaluate(expression) {
  const {result,exceptionDetails}=await send("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});
  if (exceptionDetails) throw Error((exceptionDetails.exception?.description||exceptionDetails.text)+" in "+expression.slice(0,160));
  return result.value;
}
const check=async (formula,desc)=>{
  const ok=await evaluate(formula);
  assert.ok(ok,desc+" failed: "+formula);
};
async function waitFor(expression) {
  for (let i=0;i<300;i++) {
    if (failures.length) throw Error(failures[0]);
    if (await evaluate(expression)) return;
    await delay(40);
  }
  throw Error("Timed out waiting for "+expression);
}
const render=()=>evaluate("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))");
const click=async selector=>{
  await evaluate(`(()=>{const b=document.querySelector(${JSON.stringify(selector)});if (!b || b.disabled) throw Error('Unable to click '+${JSON.stringify(selector)});b.click();return true})()`);
};
const change=(selector,value,kind="change")=>evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event("${kind}",{bubbles:true}));return true})()`);
const view=key=>click(`#views [data-key="${key}"]`);
const size=(width,height=900)=>send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false});
async function open(lab) {
  const count=events.length;
  await send("Page.navigate",{url:entry+"?test="+(++seq)+"#"+lab});
  for(let i=0;i<220 && count===events.length;i++) await delay(30);
  await waitFor(`document.querySelector('[aria-current="page"]')?.dataset.lab==="${lab}" && !!document.getElementById("stage")`);
  await render();
}
async function shot(name,required=artifacts) {
  if (!required) return;
  if (name!=="error") await waitFor("!document.querySelector('#toast:not([hidden])')");
  const {cssContentSize:box}=await send("Page.getLayoutMetrics");
  const {data}=await send("Page.captureScreenshot",{format:"png",captureBeyondViewport:true,
    clip:{x:0,y:0,width:Math.ceil(box.width),height:Math.ceil(box.height),scale:1}});
  fs.mkdirSync(shots,{recursive:true});
  fs.writeFileSync(path.join(shots,name+".png"),Buffer.from(data,"base64"));
}
async function figure(name,selector="#stage") {
  if (!artifacts) return;
  await render();
  const box=await evaluate(`(()=>{
    const b=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return {x:Math.floor(b.left+window.scrollX),y:Math.floor(b.top+window.scrollY),width:Math.ceil(b.width),height:Math.ceil(b.height)};
  })()`);
  const {data}=await send("Page.captureScreenshot",{format:"png",captureBeyondViewport:true,clip:{...box,scale:1}});
  fs.mkdirSync(path.join(shots,"figures"),{recursive:true});
  fs.writeFileSync(path.join(shots,"figures",name+".png"),Buffer.from(data,"base64"));
}
async function layout(note) {
  await render();
  const issues=await evaluate(`(()=>{
    const issues=[];
    const width=document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth>width+1) issues.push("page "+document.documentElement.scrollWidth+" / "+width);
    for (const el of document.querySelectorAll(".stage,.card,.readouts>div,.page-title,.bar,.seg,button,#phase-sliders")) {
      if (!el.clientWidth || el.closest("dialog:not([open])") || el.closest(".scroll-table")) continue;
      const b=el.getBoundingClientRect();
      if (b.right>window.innerWidth+1||b.left< -1 || el.scrollWidth>el.clientWidth+3) {
        issues.push((el.id || el.className)+" "+el.scrollWidth+" / "+el.clientWidth+" at "+b.x.toFixed(0)+" "+b.right.toFixed(0));
      }
    }
    if (document.querySelector("#work").innerText.match(/NaN|undefined|\\[object Object\\]/)) issues.push("invalid value");
    if (document.querySelector("#visual svg[role=img]")?.outerHTML.match(/NaN|Infinity/)) issues.push("nonfinite SVG");
    return issues;
  })()`);
  if (issues.length) { console.log("LAYOUT",note,issues); failures.push(note+" "+issues.join(", ")); }
}
async function mouse(selector,from,to) {
  const rect=await evaluate(`document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().toJSON()`);
  const pos=p=>({x:rect.x+p[0]*rect.width,y:rect.y+p[1]*rect.height});
  await send("Input.dispatchMouseEvent",{type:"mousePressed",button:"left",buttons:1,clickCount:1,...pos(from)});
  await send("Input.dispatchMouseEvent",{type:"mouseMoved",button:"left",buttons:1,...pos(to)});
  await send("Input.dispatchMouseEvent",{type:"mouseReleased",button:"left",clickCount:1,...pos(to)});
  await render();
}
async function save(title) {
  await click("#save");
  await change("#record-name",title);
  await change("#record-note","自测 <em>无标签</em>");
  await click("#commit-note");
  await check("!document.querySelector('#modal').open","close save dialog");
}
async function zoom() {
  await click("#expand");await render();
  await check("document.querySelector('#zoom').open && !!document.querySelector('#zoom #stage')","zoom chart");
  await click("#expand");await render();
  await waitFor("!!document.querySelector('#work #stage')");
}

async function quantumTest() {
  await view("cloud");
  await check("QElectron.names.every(k=>QRun.get(k).p.rows.length===266)","three independent BO scans");
  await check("document.querySelector('#readouts').innerText.includes('14.45%')","conditional probability");
  await check("QuantumLab.snapshot().compare && document.querySelector('#q-space-ref').ariaLabel.includes('rhf_left')","paired electron distributions");
  await check("Math.abs(document.querySelector('#q-space').clientWidth-document.querySelector('#q-space-ref').clientWidth)<=1","common projection scale");
  await mouse("#q-space-ref",[.30,.52],[.43,.44]);
  await check("QuantumLab.snapshot().pitch>25","3D rotation with pointer capture");
  await click("#q-view-reset");
  await click("#q-method [data-key=rhf]");
  await check("document.querySelector('#readouts').innerText.includes('50.00%')","RHF conditional distribution");
  await click("#q-method [data-key=fci]");
  await change("#q-field","u");
  await check("document.querySelector('#q-space').ariaLabel.includes('sigma_u')","signed natural orbital");
  await figure("quantum-orbital");
  await change("#q-field","ion");
  await check("document.querySelector('#readouts').innerText.includes('垂直')","ion ground state");
  await change("#q-field","left");
  await click("[data-r='3']");
  await check("document.querySelector('#readouts').innerText.includes('1.48%')","dissociation limit");
  await click("#q-play");await delay(190);await click("#q-play");
  await check("QuantumLab.snapshot().r>3","stretch animation");
  await click("#q-cf");
  await check("Math.abs(QuantumLab.snapshot().r-1.206)<.001","CF crossing from stability matrix");
  await change("#case","sto");
  await check("QuantumLab.snapshot().basis==='sto' && document.querySelector('#q-progress').classList.contains('q-done')","cached basis");
  await click("#q-reset");
  await click("#q-inspect");
  await check("document.querySelectorAll('.q-cell').length===256","16x16 symmetry-adapted singlet block");
  await click("[data-m='17']");
  await check("document.querySelector('#q-selected').innerText.includes('行 2')","matrix element inspection");
  await click("#q-detail [data-key=ao]");await click("#q-block [data-key=L]");
  await check("document.querySelectorAll('.q-cell').length===100","half-space matrix");
  await click("#q-detail [data-key=scf]");await click("#q-detail [data-key=natural]");
  await check("document.querySelector('#q-detail-body').innerText.includes('2.00000000')","orbital occupation trace");
  await click("#modal .modal-head button");
  await click("#q-accuracy");
  await check("document.querySelector('#q-mesh').innerText.includes('3200')","grid refinement");
  await click("#modal .modal-head button");
  await view("bond");await render();
  await figure("quantum-bond");
  await mouse("#q-plot",[.38,.5],[.76,.42]);
  await check("QuantumLab.snapshot().r>3","bond plot drag");
  for (const c of ["same","spin","natural"]) {
    await change("#q-curve",c);await layout("bond "+c);
  }
  await view("vib");
  await check("document.querySelector('#readouts').innerText.includes('4162.15')","adiabatic fundamental");
  await click("#q-inspect");
  await check("document.querySelector('#q-prec-errors').innerText.includes('0.98511')","H2 error budget");
  await figure("quantum-precision","#modal");
  await click("#q-prec-iso [data-key=HD]");
  await check("document.querySelector('#q-prec-errors').innerText.includes('0.75063')","HD error budget");
  await click("#q-prec-tabs [data-key=energy]");
  await check("document.querySelector('#q-prec-content').innerText.includes('478')","variational stages");
  await click("#q-prec-tabs [data-key=workflow]");
  await click("#modal .modal-head button");
  await change("#case","ecg");
  await check("document.querySelector('#readouts').innerText.includes('4163.55')","fixed-nuclei potential");
  await change("#case","polar");
  await check("document.querySelector('#readouts').innerText.includes('4248.27')","H2 vibrational fundamental");
  await click("#q-isotopes [data-key=D2]");
  await check("document.querySelector('#readouts').innerText.includes('3057.41')","D2 isotope shift");
  await change("#case","dboc");
  await check("document.querySelector('#readouts').innerText.includes('2994.01')","corrected D2 vibrational fundamental");
  await click("#q-accuracy");
  await check("document.querySelector('#q-mesh').innerText.includes('2994.01')","D2 mass-dependent mesh");
  await click("#modal .modal-head button");
  await change("#q-v",3);await click("#q-shape [data-key=wave]");
  await figure("quantum-vib");
  await click("#q-next");
  await check("QuantumLab.snapshot().initial===3 && QuantumLab.snapshot().isotope==='D2'","initial-state transfer");
  await click("#q-reset");
  await check("document.querySelector('#readouts').innerText.includes('15.4254')","ionization potential");
  await figure("quantum-photo");
  await shot("quantum-spectrum");
  await mouse("#q-plot",[.52,.4],[.26,.4]);
  await change("#q-width",155,"input");await click("#q-strong");
  await check("QuantumLab.snapshot().final===2 && QuantumLab.snapshot().width===155","select strongest stick");
  await click("#q-next");await delay(240);
  await evaluate("QuantumLab.pause();true");
  await check("QuantumLab.snapshot().time>0","projected vibronic packet playback");
  await click("#q-origin");
  await check("document.querySelector('#readouts').innerText.includes('100.00%')","packet at zero time");
  await change("#q-time",8.2,"input");await render();
  await figure("quantum-packet");
  await save("packet");
  await click("#q-reset");await click("#notes");await click("[data-open=restore]");
  await check("QuantumLab.snapshot().view==='packet' && QuantumLab.snapshot().time===8.2","wavepacket record restores");
  await click("#q-outputs");
  await check("document.querySelectorAll('[data-out]').length===9","nine data products");
  await click("#modal .modal-head button");
await view("raman");
  await check("document.querySelector('#q-insight').innerText.includes('H₂ + D₂') && document.querySelector('#readouts').innerText.includes('8 / 9')","identify a synthetic isotopic mixture");
  await figure("quantum-raman");
  await shot("quantum-raman");
await click("#q-inspect");
  await check("document.querySelectorAll('.q-dp-table [data-dpcell]').length===130","10 by 13 alignment grid");
  await click("#q-dp-prev");
  await check("!document.querySelector('#q-dp-next').disabled","DP backtracking");
  await click("#q-dp-next");
  await click('[data-dpcell="2"]');
  await check("document.querySelector('#q-dp-read').innerText.includes('D(0, 2)')","DP candidate comparison");
  await change("#q-dp-model",1);await click("#modal .modal-head button");
  await click("#q-trials");
  await waitFor("!!document.querySelector('#q-trial-use')");
  await check("document.querySelector('#q-trial-report').innerText.includes('668 / 700') && document.querySelector('#q-trial-report').innerText.includes('603 / 700')","paired trials");
  await figure("quantum-trials","#modal");
  await figure("quantum-paired",".q-trial-cards");
  await check(`(()=>{
    const state=QuantumLab.snapshot();
    for (const k of ["spectral","windowMode","compare","branch","otherBand"]) delete state[k];
    const v=QuantumLab.validate(state);
    return v.spectral==="linked" && v.windowMode==="relative" && !v.compare
      && v.otherBand===null && v.branch==="S0";})()`,"old records retain original defaults");
  await evaluate(`(()=>{
    const click=HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click=function(){
      HTMLAnchorElement.prototype.click=click;
      fetch(this.href).then(r=>r.text()).then(text=>{window.trialCSV=text;});
    };
    return true;})()`);
  await click("#q-trial-export");
  await waitFor("!!window.trialCSV");
  await check(`(()=>{
    const [header,...rows]=window.trialCSV.trim().split(/\\r?\\n/);
    const totals=new Map();
    for (const line of rows) {
      const outcome=line.split(",").at(-1);
      totals.set(outcome,1+(totals.get(outcome)||0));
    }
    return rows.length===1000 && header.includes("current_outcome")
      && rows.every((r,i)=>r.startsWith((i+1)+",20270511,25,1,0,"))
      && totals.get('"correct"')===668 && totals.get('"wrong"')===2
      && totals.get('"abstain"')===30 && totals.get('"negativeRejected"')===300;
  })()`,"all rows of paired trial CSV reproduce the report");
  await click("#q-trial-next");
  await check("document.querySelector('#q-trial-page').innerText==='2 / 2'","inspect second misclassification");
  await click("#q-trial-use");
  await check("QuantumLab.snapshot().sample==='custom' && QuantumLab.snapshot().peaks.length>2","recover simulated failure");
  await click("#q-trials");await change("#q-trial-drop",100,"input");
  await click("#q-trial-run");
  await waitFor("!!document.querySelector('#q-trial-use')");
  await check("document.querySelector('#q-trial-report').innerText.includes('拒答 700')","complete dropout");
  await size(360,800);await layout("trials mobile");
  await click("#modal .modal-head button");await size(1440);
  await change("#q-sample","F");
  await check("document.querySelector('#q-insight').innerText.includes('证据不足') && document.querySelector('#q-tolerance-num').innerText.includes('cm⁻¹')","absolute window rejects old false positive");
  await change("#q-sample","G");
  await check("document.querySelector('#q-insight').innerText.includes('全部缺失')","hidden source limitation");
  await click("#q-branch [data-key=Q1]");
  await check("QuantumLab.snapshot().sample==='QG' && QuantumLab.summary().headline.includes('H₂ + D₂')","independent Q1 evidence for G");
  await change("#q-sample","QHD");
  await check("QuantumLab.summary().headline.includes('HD') && document.querySelector('#readouts').innerText.includes('4 / 4')","HD Q1 measured lines");
  await change("#q-sample","QM");await change("#q-chosen",5);
  await check("document.querySelector('#readouts').innerText.includes('12 / 12')","three-group Q1 example");
  await figure("quantum-qbranch");
  await size(320,840);await layout("Q1 mobile");await size(1440);await render();
  await click("#q-inspect");
  await check("document.querySelectorAll('.q-dp-table [data-dpcell]').length===247","Q1 DP grid");
  await click("#modal .modal-head button");
  await click("#q-edit");await change("#q-raw","354 587");await click("#q-fit");
  await check("!document.querySelector('#q-error').hidden","wrong branch warning");
  await change("#q-raw","3632.2 3628.4 3620.6");await click("#q-fit");
  await click("#q-branch [data-key=S0]");
  await check("QuantumLab.snapshot().sample==='G'","preserve S0 sample");
  await click("#q-branch [data-key=Q1]");
  await check("QuantumLab.snapshot().peaks.length===3 && QuantumLab.summary().headline.includes('HD')","preserve custom Q1 peaks");
  await click("#q-branch [data-key=S0]");
  await change("#case","polar");
  await change("#q-sample","E");
  await check("document.querySelector('#q-insight').innerText.includes('证据不足')","residual consistency gate");
  await click("#q-consistency");
  await check("document.querySelector('#q-insight').innerText.includes('假阳性')","gate disabled negative control");
  await click("#q-consistency");await change("#q-sample","F");
  await check("document.querySelector('#q-insight').innerText.includes('假阳性')","retained false match");

  await change("#case","dboc");
  await change("#q-unit","relative");
  await check("document.querySelector('#q-tolerance-num').innerText.includes('%')","manual tolerance mode");
  await change("#q-unit","auto");
  await change("#q-sample","A");
  await check("document.querySelector('#q-insight').innerText.includes('H₂')","hydrogen measurements");
  await change("#q-sample","B");
  await check("document.querySelector('#q-insight').innerText.includes('D₂')","deuterium measurements");
  await change("#q-sample","D");
  await check("document.querySelector('#q-insight').innerText.includes('证据不足')","single-line abstention");
  await click("#q-edit");await change("#q-raw","1,1");
  await click("#q-fit");
  await check("!document.querySelector('#q-error').hidden","bad input warning");
  await change("#q-raw","shift_cm-1\n414.648\n179.068\n297.533");
  await click("#q-fit");
  await check("QuantumLab.snapshot().sample==='custom' && QuantumLab.snapshot().peaks[0]===179.068","import and sort");
  await save("custom spectrum");await click("#q-reset");
  await click("#notes");await click("[data-open=restore]");
  await check("QuantumLab.snapshot().peaks.length===3 && QuantumLab.summary().headline.includes('D₂')","restored user peak set");
  const personal=await evaluate("JSON.stringify(QuantumLab.snapshot())");
  await click("#q-guide-start");await render();
  await check("QuantumLab.snapshot().field==='total' && QuantumLab.snapshot().r===3","guided start");
  await click("#q-guide-next");
  await click("[data-r='.74']");await click("#q-guide-repeat");
  await check("QuantumLab.snapshot().r===3","restore step");
  await click("#q-guide-prev");
  for(let i=1;i<10;i++){
    await click("#q-guide-next");
    await check("!document.querySelector('#q-guide').hidden","active guided route");
    if(i===4) {await size(320,800);await layout("guide 320");await size(1440);}
  }
  await check("QuantumLab.snapshot().sample==='F' && document.querySelector('#q-insight').innerText.includes('证据不足')","guide ends on a counterexample");
  await click("#q-guide-next");
  assert.equal(await evaluate("JSON.stringify(QuantumLab.snapshot())"),personal,"restore the original imported spectrum");
  await click("#q-guide-start");await click("#q-guide-exit");
  assert.equal(await evaluate("JSON.stringify(QuantumLab.snapshot())"),personal,"immediate cancel");
  await click("#q-guide-start");
  await click("[data-lab=kinetics]");
  await waitFor("document.querySelector('[aria-current=page]')?.dataset.lab==='kinetics'");
  await click("[data-lab=quantum]");
  await waitFor("document.querySelector('[aria-current=page]')?.dataset.lab==='quantum'");
  assert.equal(await evaluate("JSON.stringify(QuantumLab.snapshot())"),personal,"navigation during demo");
  await change("#case","polar");await click("#q-delete-peak");await change("#q-tolerance",.25,"input");
  await check("QuantumLab.snapshot().peaks.length===2 && QuantumLab.summary().headline.includes('证据不足')","filter and abstain");
  await click("#q-reveal");await click("#modal .modal-head button");

  await view("cloud");await click("#help");
  await check("document.querySelector('#dialog-body').innerText.includes('Pachucki')","quantum reference notes");
  await click("#modal .modal-head button");
  console.log("quantum: 3D, SCF, matrices, dissociation, nuclear states, ionization, wavepacket and restore OK");
}

async function quantumImportTest() {
  // Export a real packet, navigate to a fresh (non-quantum) document and
  // restore before any quantum scan has run. Exercise the worker fallback.
  await view("packet");await change("#case","dboc");await change("#q-time",8.2,"input");await render();
  await evaluate(`window.savedDownloads=[];
    HTMLAnchorElement.prototype.click=function(){
      if (this.download && this.href.startsWith('blob:')) {
        const item={name:this.download};window.savedDownloads.push(item);
        fetch(this.href).then(r=>r.text()).then(s=>{item.text=s;});
      }
    };true`);
  await click("#save");await change("#record-name","cold packet");await click("#quick-json");
  await waitFor("window.savedDownloads[0]?.text");
  const json=await evaluate("window.savedDownloads[0].text");
  assert.equal(JSON.parse(json).state.time,8.2);
  await click("#modal .modal-head button");
  await click("#q-outputs");
  for (let i=0;i<9;i++) await click(`[data-out="${i}"]`);
  await waitFor("window.savedDownloads.length===10 && window.savedDownloads.every(x=>x.text?.length>20)");
  await check(`(()=>{const rows=window.savedDownloads.slice(1);
    const cube=rows.find(x=>x.name.endsWith(".cube")),mat=rows.find(x=>x.name.endsWith(".json"));
    return cube.text.split("\\n").length>3000 && JSON.parse(mat.text).fci.dimension===16 &&
      rows.filter(x=>x.name.endsWith(".csv")).length===7 &&
      rows.find(x=>x.name.includes("dboc-scan")).text.includes("K_neutral") &&
      rows.find(x=>x.name.includes("timeline")).text.split("\\n").length>=962;})()`,"actual data exports");
  await click("#modal .modal-head button");
  await open("kinetics");
  await check("!QRun.get('polar')","no previous scan in fresh document");
  await evaluate("window.Worker=undefined;true");
  await click("#notes");
  await evaluate(`(()=>{const input=document.querySelector('#load-json');const bag=new DataTransfer();
    bag.items.add(new File([${JSON.stringify(json)}],"packet.json",{type:"application/json"}));
    input.files=bag.files;input.dispatchEvent(new Event("change"));return true;})()`);
  await waitFor('document.querySelector("#record-name")?.value==="cold packet"');
  await check("QuantumLab.snapshot().time===8.2 && document.querySelector('#readouts').innerText.includes('1.719')","cold restore with local scheduler");
  await click("#modal .modal-head button");
  await view("cloud");
  console.log("quantum: data files, cold JSON import and non-worker fallback OK");
}

async function kineticsTest() {
  await check("Math.abs(KineticsLab.snapshot().t-2.55842788)<1e-6","analytic optimum");
  await mouse("#kin-chart",[.28,.5],[.7,.51]);
  await check("KineticsLab.snapshot().t>9","dragging time axis");
  await click("#recommended");
  await change("#goal-select","gain");
  await check("KineticsLab.snapshot().t===1 && KineticsLab.snapshot().view==='information'","full rate design");
  await shot("sampling");
  await figure("sampling");
  await change("#goal-select","pair");
  await click("#measure");
  await check("KineticsLab.snapshot().readings.length===1 && document.querySelector('#weights').innerText.includes('均为第一步快')","joint A update");
  await save("kinetics-one");
  await click('#channels [data-key="B"]');
  await click("#measure");
  await check("KineticsLab.snapshot().readings.length===2","joint B update");
  await click("#undo");
  await click('#channels [data-key="C"]');
  await check("document.querySelector('#recommended').disabled","C cannot distinguish a rate swap");
  await click("#measure");
  await view("map");
  await mouse("#kin-chart",[.52,.7],[.32,.43]);
  await check("document.querySelector('#chart-hint').innerText.includes('RMSE')","heatmap pointer to model");
  await save("kinetics-two");
  await click("#notes");
  await evaluate("document.querySelectorAll('.for-compare')[0].click();document.querySelectorAll('.for-compare')[1].click()");
  await check("!!document.querySelector('#compare-records .changed') && !document.querySelector('.record em')","compare records and escape text");
  await click(".record:nth-last-child(1) [data-open=restore]");
  await check("KineticsLab.snapshot().readings.length===1 && KineticsLab.snapshot().channel==='A'","restore first record");
  await change("#case","weak");
  await check("Math.abs(KineticsLab.snapshot().t-1.143)<.001","heteroscedastic optimum");
  await change("#case","hard");await click("#measure");
  await check("document.querySelector('#weights').innerText.includes('多种顺序')","ambiguous fit");
  await change("#case","failure");
  await check("document.querySelector('#fit-alert').innerText.includes('26.60')","detect decreasing C despite a narrow candidate set");
  await click("#raw");await render();
  await check("!!document.querySelector('#residual-chart svg') && !!document.querySelector('#modal .bad')","flag large residuals");
  await shot("residuals");
  await figure("residuals",".residual-panel");
  await click("#modal .modal-head button");
  await change("#case","equal");
  await check("document.querySelector('#recommended').disabled && document.querySelector('#readouts').textContent.includes('0.000')","equal rates");
  await click("#settings");
  await change("#k1","1.2");await change("#k2",".2");
  await click("#parameters button");
  await check("KineticsLab.snapshot().k1===1.2","custom simulation");
  await click("#import");await change("#source","time,C\n0,no\n1,.2\n2,.4");
  await click("#paste .primary");
  await check("!document.querySelector('#error').hidden","invalid file error");
  await click("#use-example");await click("#paste .primary");
  await check("KineticsLab.snapshot().key==='import'","valid imported data");
  await click("#measure");await change("#observed","0.12");await click("#manual button");
  await check("KineticsLab.snapshot().readings[0].observed===.12","manual concentration");
  await click("#raw");
  await check("document.querySelectorAll('#modal tbody tr').length===11","raw and residuals");
  await click("#modal .modal-head button");
  console.log("kinetics: pointer, posterior, remeasure, undo, two designs, import and notebook OK");
}
async function spectroscopyTest() {
  await check("document.querySelectorAll('.model').length===2 && document.querySelector('#fragment').value==='12'","C7 matched pair");
  await click("#start-interview");
  for (const key of ["carbon","dept90","dept135"]) await click('[data-assay="'+key+'"]');
  await click("#interview-tip");
  await check("document.querySelector('#dialog-body').innerText.includes('CH₃–CH₂')","unknown sample hint");
  await change("#ask-path","12");await click("#ask");
  await check("!!document.querySelector('.solved')","identify the unknown");
  await click("#use-unknown");
  await check("!!document.querySelector('.single-model')","transfer evidence");
  await change("#case","seven");
  const before=await evaluate("document.querySelector('#mol-1').toDataURL().slice(-8000)");
  await mouse("#mol-1",[.35,.5],[.65,.55]);
  assert.notEqual(await evaluate("document.querySelector('#mol-1').toDataURL().slice(-8000)"),before);
  await click("#groups-0 button");
  await check("document.querySelector('#found-0').textContent.includes('连接')","adjacency inspection");
  await click("#reset-angle");await click("#link-yes");
  await check("document.querySelector('.model h3').textContent==='3-乙基戊烷'","fragment present");
  await click("[data-remove]");await click("#link-no");
  await check("document.querySelector('.model h3').textContent==='2,4-二甲基戊烷'","fragment absent");
  await change("#case","six");
  await check("document.querySelectorAll('.model').length===2","four-peak hexane");
  await change("#case","weak");
  await check("document.querySelectorAll('.model').length===2","weak carbon");
  await click("#weak-carbon");
  await check("document.querySelectorAll('.model').length===1","complete carbon");
  await change("#case","conflict");
  await check("!!document.querySelector('.conflict-screen')","conflict");
  await click("[data-repair]");
  await check("!!document.querySelector('.model')","minimum withdrawal");
  await change("#case","ten");
  await click("#next-model");
  await check("SpectroscopyLab.snapshot().offset===2","pagination");
  await view("table");
  await check("document.querySelectorAll('#visual tbody tr').length===75","C10 table");
  await change("#carbon-number",8);await change("#ev-peaks",7);
  await change("#ev-dept90",2);await change("#ev-positive",5);await change("#ev-negative",2);
  await check("document.querySelectorAll('.model').length===2","custom C8");
  await view("reference");
  await check("document.querySelector('#spectrum').textContent.includes('32.34')","hexane THF reference");
  await click('#solvent [data-key="chloroform"]');
  await click('#reference-n [data-key="5"]');
  await click('[data-peak="2"]');
  await check("document.querySelector('#assignment').textContent.includes('C3') && document.querySelector('#readouts').textContent.includes('34.16')","pentane assignment");
  await shot("spectrum");
  await save("literature");
  await click("#notes");await click("[data-open=restore]");
  await check("SpectroscopyLab.snapshot().solvent==='chloroform' && SpectroscopyLab.snapshot().signal===2","reference restore");
  await click("#reference-start");
  await check("SpectroscopyLab.snapshot().n===5 && SpectroscopyLab.snapshot().peaks===3","use reference data");
  console.log("spectroscopy: rotation, groups, both C7 outcomes, custom evidence, repairs, references OK");
}

async function phaseTest() {
  await check("document.querySelector('#sd-noise').textContent.includes('0.2433')","evolved field");
  await mouse("#phase-chart",[.55,.4],[.33,.61]);
  await check("PhaseLab.snapshot().steps===0 && PhaseLab.snapshot().x<.35","phase pointer and reset");
  await click("#step-field");
  await check("PhaseLab.snapshot().steps===200","manual step");
  await click("#restart-field");
  await click("#to-spinodal");
  await check("document.querySelector('#phase-summary b').textContent==='失稳边界'","spinodal point");
  await click("#to-binodal");
  await check("document.querySelector('#phase-summary b').textContent==='共存边界'","binodal point");
  await click("#critical");
  await check("document.querySelector('#phase-summary b').textContent==='临界点'","critical point");
  await change("#case","asymmetric");
  await check("document.querySelector('#mass-report').innerText.includes('0.346') && document.querySelector('#equilibrium').innerText.includes('0.1668')","asymmetric tangent");
  await render();await shot("tangent");
  await figure("tangent");
  await view("map");
  await check("document.querySelector('#mass-report').innerText.includes('物料')","panel updates");
  await change("#p-x","0","input");
  await check("document.querySelector('#play-field').disabled","pure component");
  await change("#case","droplet");
  await waitFor("PhaseLab.snapshot().steps===1800");
  await check("document.querySelector('#phase-summary b').textContent==='亚稳区'","metastable state");
  await check("document.querySelector('#sd-noise').textContent.includes('0.000') && document.querySelector('#sd-drop').textContent.includes('0.14')","nuclei vs noise");
  await shot("nucleation");
  await change("#case","size");
  await waitFor("PhaseLab.snapshot().steps===1800");
  await check("document.querySelector('#mass-report').innerText.includes('268 → 276') && document.querySelector('#mass-report').innerText.includes('4 → 0')","finite droplet control");
  await shot("size");
  await figure("size");
  await change("#drop-radius",4,"input");
  await check("PhaseLab.snapshot().steps===0 && PhaseLab.snapshot().radius===4","initial radii");
  await change("#control-kind","noise");
  await check("!PhaseLab.snapshot().small","return to control");
  await click("#step-field");
  await click("#play-field");await waitFor("PhaseLab.snapshot().steps>215");
  await click("#play-field");
  const steps=await evaluate("PhaseLab.snapshot().steps");
  await save("droplet");
  await click("#restart-field");
  await click("#notes");await click("[data-open=restore]");
  assert.equal(await evaluate("PhaseLab.snapshot().steps"),steps);
  await change("#case","unstable");await click("#stability summary");
  await waitFor("!!document.querySelector('#mode')");
  await check("document.querySelector('#probe-values').innerText.includes('放大')","growth");
  await click('[data-mode="18"]');
  await check("document.querySelector('#probe-values').innerText.includes('衰减')","damping");
  await click('[data-lab="spectroscopy"]');await waitFor("!!document.querySelector('#fragment')");
  await click('[data-lab="phase"]');await waitFor("!!document.querySelector('#phase-chart')");
  await check("PhaseLab.snapshot().mode===18","return to preserved lab state");
  console.log("phase: manual and automatic evolution, tangent, boundary values, snapshot and linear response OK");
}
async function sharedTest() {
  await click("#checks");
  await waitFor("document.querySelector('#dialog-body h3')?.innerText.includes('17 / 17')");
  await click("#modal .modal-head button");
  await click('[data-lab="kinetics"]');await waitFor("!!document.querySelector('#measure')");
  await click("#help");await check("document.querySelector('#dialog-body').textContent.includes('先验')","method");
  await click("#modal .modal-head button");
  await evaluate(`window.files=[];
    HTMLAnchorElement.prototype.click=function(){
      if (this.download && this.href.startsWith('blob:')) {
        const item={name:this.download};
        window.files.push(item);
        fetch(this.href).then(res=>res.text()).then(text=>item.text=text);
      }
    };true`);
  await click("#csv");await waitFor("window.files[0]?.text");
  await check("Readings.parse(window.files[0].text).data.length===25","CSV export roundtrip");
  await save("export");
  await click("#notes");await click('[data-open="report"]');
  await waitFor("window.files[1]?.text");
  await check(`(async()=>{
    const html=window.files[1].text;
    if (!html.includes("&lt;em&gt;") || html.includes("<em>")) return false;
    const doc=new DOMParser().parseFromString(html,"text/html");
    const img=new Image();
    img.src=doc.querySelector("img").src;
    await img.decode();
    return img.width>200 && img.height>90;
  })()`,"portable report and SVG decode");
  await click('[data-open="json"]');await waitFor("window.files[2]?.text");
  const restoreText=source=>evaluate(`(()=>{const input=document.querySelector('#load-json');const transfer=new DataTransfer();
    transfer.items.add(new File([${source}],"export.json",{type:"application/json"}));
    input.files=transfer.files; input.dispatchEvent(new Event("change"));return true;})()`);
  await restoreText('"{}"');
  await waitFor("!document.querySelector('#record-error').hidden");
  await restoreText('window.files[2].text');
  await waitFor('document.querySelector("#record-name")?.value==="export"');
  await check('document.querySelector("#record-note").value.includes("<em>")',"JSON import");
  await click("#modal .modal-head button");
  console.log("shared: model checks, CSV and JSON roundtrips, HTML report, images and notes OK");
}

async function printReport() {
  const url=pathToFileURL(path.join(shots,"report.html")).href;
  await size(1140,1290);
  await send("Page.navigate",{url});
  await waitFor("document.querySelectorAll('.paper').length===15 && document.readyState==='complete'");
  await evaluate("Promise.all([...document.images].map(img=>img.decode())).then(()=>document.fonts.ready).then(()=>true)");
  await send("Emulation.setEmulatedMedia",{media:"print"});
  await render();
  const gaps=await evaluate(`Array.from(document.querySelectorAll(".paper"),p=>{
    const last=[...p.querySelector(".copy").children].reverse().find(el=>!el.hidden);
    return Math.round(p.querySelector("footer").getBoundingClientRect().top-last.getBoundingClientRect().bottom);
  })`);
  console.log("Gap above page footers (px)",gaps);
  assert.ok(gaps.every(v=>v>=6),"Content touches a footer");
  assert.deepEqual(failures,[]);
  const pdf=await send("Page.printToPDF",{printBackground:true,displayHeaderFooter:false,preferCSSPageSize:true,
    marginTop:0,marginRight:0,marginBottom:0,marginLeft:0});
  const out=path.join(root,"output","pdf");
  fs.mkdirSync(out,{recursive:true});
  fs.writeFileSync(path.join(out,"XiweiLab-6.3.pdf"),Buffer.from(pdf.data,"base64"));
  await send("Emulation.setEmulatedMedia",{media:"screen"});
  await change("#student","姓名测试","input");await change("#school","化学专业","input");
  await change("#repo","https://example.org/demo","input");await change("#revision","6.3-demo","input");
  await change("#personal","复核了半径不同的两种初场。","input");
  await check("document.querySelector('.paper').innerText.includes('姓名测试') && document.querySelector('.paper').innerText.includes('6.3-demo')","report fields");
  await check("document.querySelector('.paper:last-child').innerText.includes('复核了半径')","editable reflection");
  await check("document.querySelector('#status').dataset.state==='ok'","custom report fits");
await evaluate(`window.mdFiles={};HTMLAnchorElement.prototype.click=function(){
    const name=this.download;
    fetch(this.href).then(r=>r.text()).then(text=>{window.mdFiles[name]=text;});
  };true`);
  await click("#source");await click("#readme");
  await waitFor('Object.keys(window.mdFiles).length===2');
  await check(`(()=>{const report=window.mdFiles["XiweiLab-6.3.md"],readme=window.mdFiles["README.md"];
    return report.includes("姓名测试") && report.includes("复核了半径") &&
      report.split("data:image/png;base64,").length===14 && !report.includes("](figures/") &&
      readme.includes("姓名测试") && readme.includes("复核了半径") && readme.includes("docs/quantum.md") &&
      readme.includes("6.3-demo") && readme.includes("<https://example.org/demo>");})()`,"customised Markdown and README");
  await change("#personal","实际核对表格中的误差并重跑了光谱指认。".repeat(9).slice(0,180),"input");
  await check("document.querySelector('#status').dataset.state==='ok'","longer contribution statement fits");

  console.log("PDF created and local editing verified.");
}

async function main() {
  await connect();
  if (process.argv.includes("--pdf")) { await printReport(); return; }
  for (const lab of quantumOnly?["quantum"]:["kinetics","spectroscopy","phase","quantum"]) {
    await size(1440);
    await open(lab);
    if (lab==="quantum") await waitFor("[...QElectron.names,...QPrecision.keys].every(key=>QRun.get(key)?.ready)");
    if (lab==="phase") await waitFor("PhaseLab.snapshot().steps===1200");
    await shot(lab);
    if (lab!=="kinetics") await figure(lab);
    await layout(lab+" 1440");
    const states={quantum:["bond","vib","photo","packet","raman","cloud"],kinetics: ["information","map","traces"],spectroscopy:["table","reference","models"],phase:["free","compare","map"]};
    console.log(lab,await evaluate('document.querySelector("#readouts").innerText.replace(/\\n/g," ")'));
    for (const w of quick?[390]:[1280,1024,840,768,390,360,320]) {
      await size(w,w>=800?760:840);
      await layout(lab+" "+w);
      if (w===390) await shot(lab+"-small");
      if (!quick && [390,840,320].includes(w)) {
        for (const v of states[lab]) {await view(v);await layout(lab+" "+w+" "+v);}
      }
    }
    await size(1440);
    await render();
    if (quick) continue;
    await zoom();
    if (lab==="quantum") { await quantumTest(); await quantumImportTest(); }
    if (lab==="kinetics") await kineticsTest();
    if (lab==="spectroscopy") await spectroscopyTest();
    if (lab==="phase") await phaseTest();
    assert.deepEqual(failures,[]);
  }
  if (!quick && !quantumOnly) await sharedTest();
  assert.deepEqual(failures,[]);
  console.log("All browser checks passed.");
}

async function closeBrowser() {
  if (socket?.readyState===1) {
    try {await send("Browser.close");}catch {}
    socket.close();
  }
  // The Edge launcher can finish before its browser process releases the profile.
  await delay(1400);
  for (let i=0;i<30&&browser.exitCode===null;i++) await delay(100);
  if (browser.exitCode===null) browser.kill();
  for (const w of pending.values()) clearTimeout(w.timer);
  // Exclusively remove the temporary profile just created by this test.
  if (fs.existsSync(profile) && fs.realpathSync(profile)===profile && path.dirname(profile)===temp &&
      /^xiwei-check-[a-zA-Z0-9]{6}$/.test(path.basename(profile))) {
    try {fs.rmSync(profile,{recursive:true,force:true,maxRetries:8,retryDelay:220});}
    catch (err) {console.warn("Could not clean the test profile:",err.message);}
  }
}

main().catch(async err=>{
  console.error(err.message,failures,err.stack);
  if (socket?.readyState===1&&artifacts) await shot("error",true).catch(()=>{});
  process.exitCode=1;
}).finally(closeBrowser);
