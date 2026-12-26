"use strict";
const QuantumLab = (() => {
  const {id,icon,fixed:f,pct,options,tabs,bindTabs,setTab,readout,sliderFill,stage,clamp,requireRange}=UI;
  const E=QElectron,N=QNuclear,H=QPrecision,B=QPanels,C=QCharts, P=Plot, {BOHR,EV,CM}=E;
  const views=Object.entries(B.labels);
  const fieldOptions=[["left","条件概率"],["total","单电子概率"],["g","成键 σg"],["u","反键 σu"],["ion","H₂⁺"]];
  const curves=[["energy","相对能量"],["same","同侧概率"],["spin","自旋平方"],["natural","占据数"]];
  const isotopes=N.isotopologues.map(k=>[k,N.isotopes[k].label]);
  const defaults={view:"cloud",r:1.9,basis:"polar",spectral:"dboc",compare:true,method:"fci",field:"left",pitch:24,roll:-10,iso:15,
    curve:"energy",isotope:"H2",v:1,shape:"probability",initial:0,final:2,width:85,time:0,speed:1,
    branch:"S0",otherBand:null,sample:"C",peaks:[],chosen:6,tolerance:2.5,windowMode:"auto",consistency:true};
  const questions={
    cloud:"把 H–H 键慢慢拉开，两个电子会留在同一边吗？",
    bond:"沿同一条断键路径，哪种电子结构方法能同时保住能量和自旋？",
    vib:"换成氘之后，质量和势能修正分别怎样影响振动基频？",
    photo:"电离只带走一个电子，为什么光电子谱上有一串峰？",
    packet:"突然电离之后，原子核还能回到原来的振动分布吗？",
    raman:"只给出一组拉曼峰位，能判断样品中有哪些氢同位素分子吗？"
  };
  let s,q,job,fc,trace,guide,observer,unsubscribe,active=false,frame=0,playId=0,last=0,direction=1;
  const isElectron=view=>view==="cloud" || view==="bond";
  const molecular=()=>isElectron(s.view);
  const modelKey=state=>isElectron(state.view)||state.spectral==="linked"?state.basis:state.spectral;
  const comparing=()=>s.compare && (s.field==="left" || s.field==="total");
  const needsScan=()=>!job.ready && s.view!=="cloud";
  const system=()=>job.systems?.[s.isotope];
  function validate(input) {
    if (!input || typeof input!=="object") throw new Error("缺少量子实验参数。");
    const result={};
    const allowed={view:Object.keys(B.labels),basis:E.names,field:fieldOptions.map(x=>x[0]),method:E.methods,
      curve:curves.map(x=>x[0]),isotope:N.isotopologues,shape:["probability","wave"],speed:[.25,1,3]};
    for (const [key,values] of Object.entries(allowed)) {
      if (!values.includes(input[key])) throw new Error("量子实验选项无效。");
      result[key]=input[key];
    }
    for (const [key,a,b,integral] of [["r",.38,4.2],["pitch",-68,68],["roll",-42,42],["iso",5,35,true],
        ["v",0,11,true],["initial",0,3,true],["final",0,15,true],["width",20,250,true],["time",0,240]]) {
      result[key]=requireRange(input[key],a,b,integral);
    }
    // Old notebooks used a single AO basis for all views.
    result.spectral=input.spectral===undefined?"linked":input.spectral;
    result.compare=input.compare===undefined?false:input.compare;
    if (result.compare) result.method="fci";
    if (![...H.keys,"linked"].includes(result.spectral)||typeof result.compare!=="boolean") {
      throw new Error("未知的势能来源或电子云显示模式。");
    }
    QRamanView.validate(input,result);
    return result;
  }
  function setModels() {
    q=E.solve(s.basis,s.r/BOHR);
    job=QRun.request(modelKey(s));
    setFC();
  }
  function setFC() {
    trace=null; fc=job.ready?N.transitions(system(),s.initial):null;
    if (fc) {
      s.final=Math.min(s.final,fc.lines.length-1);
      s.v=Math.min(s.v,system().neutral.states.length-1);
    }
  }
  function progress() {
    const el=id("q-progress");
    if (!el) return;
    el.classList.toggle("q-done",job.ready);
    el.textContent=job.error?"扫描失败":(job.ready ? job.total+" 点" : job.progress+" / "+job.total);
    if (H.isTable(job.key)) {
      el.title="Python 预计算电子势能，当前设备求解核能级";
      if (!job.error) el.textContent=job.ready?"预计算 · "+job.total+" 点":"求解核能级";
    } else el.title="实时电子势能扫描";
    if (needsScan() && id("q-wait")) {
      id("q-wait").value=job.progress;
      id("q-wait-note").textContent=job.error||"已计算 "+job.progress+" / "+job.total+" 个核间距";
    }
  }
  function init(state=defaults) {
    active=true;s=validate(state);
    UI.title("氢分子的量子化学",questions[s.view]);
    setModels();
    id("actions").innerHTML=`<button id="q-inspect" class="light">${icon("grid",16)}计算过程</button>
      <button id="q-outputs" class="light">${icon("download",16)}导出数据</button>`;
    id("q-inspect").onclick=()=>{
      pause();
      if (s.view==="raman" && job.ready) QRamanView.inspect(s,job);
      else if (H.isTable(job.key)) B.precision(s);
      else B.inspect(q,s);
    };
    id("q-outputs").onclick=()=>{pause();B.outputs(s,q,job,fc);};
    id("work").innerHTML=`<section id="q-guide" aria-label="三分钟演示" hidden></section>
      <div class="grid-main q-main"><div class="q-host">${stage(views,s.view,'<span id="q-progress"></span>')}</div>
      <aside id="q-controls" class="card side"></aside></div>
      <div class="grid-lower q-lower"><section class="card" id="q-findings"></section><section class="card" id="q-audit"></section></div>`;
    id("stage").classList.add("q-stage");
    UI.zoom(()=>schedule());
    bindTabs("views",view=>{if(view!==s.view){pause();s.view=view;mount();}});
    unsubscribe=QRun.subscribe(done=>{
      if (!active) return;
      if (done===job) {
        progress();
        if (done.ready) {
          setFC();
          if (s.view!=="cloud") mount(); else {updateControls();draw(false);}
        }
      }
      if (done.ready||done.error) audit();
    });
    for (const key of [...H.keys,...E.names]) QRun.request(key);
    guide=QGuide.create(defaults,snapshot,next=>{
      pause();s=validate(next);setModels();mount();
    });
    observer=Plot.watch(id("visual"),()=>schedule());
    mount();
  }
  function switchBasis(value) {
    if (modelKey(s)===value) return;
    pause();
    if (H.isTable(value)) {
      if (molecular()) {s.view="vib";s.isotope="H2";}
      s.spectral=value;
    } else {
      s.basis=value;
      if (!molecular()) s.spectral="linked";
    }
    setModels();mount();
  }
  function heading(title) {
    return `<div class="card-heading"><h2>${title}</h2><button class="text-button" id="q-reset">${icon("undo",14)}复位</button></div>`;
  }
  function slider(name,text,value,min,max,step,unit) {
    return `<label class="q-slider" for="q-${name}"><span>${text}<output id="q-${name}-num">${value} ${unit}</output></span>
      <input id="q-${name}" type="range" value="${value}" min="${min}" max="${max}" step="${step}"></label>`;
  }
  function player(text) {
    return `<button class="primary" id="q-play" data-label="${text}">${icon("play",15)}${text}</button>`;
  }
  function select(name,label,choices,value) {
    return `<label class="form-field">${label}<select id="q-${name}">${options(choices,value)}</select></label>`;
  }
  function controls() {
    if (needsScan()) return heading("势能扫描")+`<p class="note">正在计算电子势能曲线和同位素能级。扫描完成后将显示当前实验。</p>`;
    const shared=`${slider("r","核间距 R",s.r,.38,4.2,.001,"Å")}
      <div class="q-shortcuts"><button class="light" data-r=".74">近平衡</button>
        <button class="light" id="q-cf" data-r="cf">CF 点</button>
        <button class="light" data-r="1.9">拉伸</button><button class="light" data-r="3">解离区</button></div>`;
    const isoTabs=tabs("q-isotopes",isotopes,s.isotope);
    const initial=select("initial","中性初态 v",Array.from({length:4},(_,v)=>[v,"v = "+v]),s.initial);
    if (s.view==="raman") return QRamanView.controls(s,job);
    if (s.view==="cloud") return heading("观察电子分布")+shared+
      `<div class="q-field-group"><label for="q-field">显示内容</label>${select("field","",fieldOptions,s.field)}</div>
       <div id="q-method-box">${tabs("q-method",[...E.methods.map(k=>[k,B.methodName(k)]),["compare","双图"]],comparing()?"compare":s.method)}</div>
       ${slider("iso","等值面阈值",s.iso,5,35,1,"")}
       <div id="q-insight" class="q-insight"></div>
       <div class="q-buttons">${player("播放拉伸")}<button class="light" id="q-next">看断键曲线 ${icon("arrow",15)}</button></div>`;
    if (s.view==="bond") return heading("比较三种算法")+shared+
      `<div class="q-field-group"><label for="q-curve">纵轴</label>${select("curve","",curves,s.curve)}</div>
       <div id="q-insight" class="q-insight"></div>
       <p class="q-info" id="q-cf-note"></p>
       <div class="q-buttons">${player("播放拉伸")}<button class="light" id="q-next">计算振动 ${icon("arrow",15)}</button></div>`;
    if (s.view==="vib") return heading("更换同位素")+isoTabs+
      select("v","振动量子数",system().neutral.states.slice(0,12).map(a=>[a.v,"v = "+a.v+"   ·   "+f((a.e-system().neutral.min.energy)*EV,4)+" eV"]),s.v)+
      tabs("q-shape",[["probability","概率密度 |χ|²"],["wave","波函数 χ"]],s.shape)+
      `<div id="q-insight" class="q-insight"></div>
       <p class="q-info" id="q-v-note"></p>
       <button class="primary" id="q-next">电离一个电子 ${icon("arrow",15)}</button>`;
    if (s.view==="photo") return heading("光电子振动谱")+isoTabs+`<div class="pair">${initial}
      ${select("final","离子末态 v′",fc.lines.map(a=>[a.v,"v′ = "+a.v]),s.final)}</div>
      ${slider("width","高斯半高全宽",s.width,20,250,1,"meV")}
      <div id="q-insight" class="q-insight"></div><p class="q-info" id="q-ph-note"></p>
      <div class="q-buttons"><button class="light" id="q-strong">选最强峰</button><button id="q-next" class="primary">播放波包 ${icon("arrow",15)}</button></div>`;
    return heading("电离后的振动")+isoTabs+`<div class="pair">${initial}${select("speed","播放速度",[[.25,"0.25 ×"],[1,"1 ×"],[3,"3 ×"]],s.speed)}</div>
      ${slider("time","时间",s.time,0,240,.1,"fs")}
      <div class="q-buttons">${player("播放波包")}<button class="light" id="q-origin">回到 0 fs</button></div>
      <div class="q-insight" id="q-insight"></div>
      <button class="light" id="q-next">用拉曼峰鉴谱 ${icon("arrow",15)}</button>`;
  }

  function display() {
    if (needsScan()) return `<div class="q-wait"><h2>求解分子势能曲线</h2><progress id="q-wait" max="${job.total}"></progress><p id="q-wait-note"></p></div>`;
    const chart='<div id="q-plot" class="chart"></div>';
    const helper=text=>`<div class="stage-hint">${icon("cross",15)}${text}</div>`;
    const extra='<div id="q-subplot" class="chart"></div>';
    const legend='<div id="q-legend" class="legend"></div>';
    if (s.view==="cloud") return legend+`<div class="q-scene" id="q-scene">
      <div class="q-pane" id="q-ref-pane" hidden><canvas id="q-space-ref" tabindex="0" role="img"></canvas></div>
      <div class="q-pane"><canvas id="q-space" tabindex="0" role="img"></canvas></div></div>
      <div class="q-canvas-hint"><div class="stage-hint">${icon("move",15)}拖动旋转 · 双击复位</div><button id="q-view-reset">重置视角</button></div>`;
    if (s.view==="bond") return legend+chart+helper("在图中拖动竖线，比较同一键长的结果");
    if (s.view==="raman") return legend+chart+helper(s.branch==="Q1"?"分段横轴 · 点选观测峰查看配对":"点击上排观测峰查看指认，连线表示一对一匹配");
    if (s.view==="vib") return legend+chart+helper("点击水平能级切换振动态，曲线按峰值缩放");
    if (s.view==="photo") return legend+chart+
      `<div class="legend q-secondary">${P.key(P.teal,"中性 χᵥ")}${P.key(P.peach,"离子 χᵥ′")}<span>阴影为缩放的乘积</span></div>`+extra+helper("点选上方谱线，观察波函数重叠");
    return legend+chart+extra+helper("在下图拖动时间，观察波包在空间中的分布");
  }
  function mount() {
    if (job.key!==modelKey(s)) {
      job=QRun.request(modelKey(s));
      setFC();
    }
    const choices=molecular()?E.names:["dboc","ecg",...E.names.slice().reverse()];
    UI.cases(choices.map(k=>[k,(molecular()||H.isTable(k)?"":"FCI · ")+B.basisName(k)]),job.key,switchBasis);
    id("case").setAttribute("aria-label",molecular()?"氢原子基组":"选择势能模型");
    id("question").textContent=questions[s.view];
    id("q-inspect").innerHTML=icon("grid",16)+(s.view==="raman"?"匹配过程":H.isTable(job.key)?"精度对照":"计算过程");
    setTab("views",s.view);
    id("stage").dataset.mode=s.view;
    id("visual").innerHTML=display();
    id("q-controls").innerHTML=controls();
    id("readouts").replaceChildren();
    id("readouts").hidden=needsScan();
    id("save").disabled=needsScan();
    id("q-reset").onclick=()=>{
      pause(); const view=s.view; s={...defaults,view};setModels();mount();
    };
    progress(); audit();
    id("q-findings").innerHTML=B.lower(s,q,job,fc);
    if (needsScan()) return;
    for (const el of id("q-controls").querySelectorAll('input[type="range"]')) sliderFill(el);
    id("q-next").onclick=()=>{
      pause(); const from=s.view;
      s.view=views[(views.findIndex(x=>x[0]===from)+1)%views.length][0];
      if (from==="vib") {s.initial=Math.min(3,s.v);setFC();s.final=fc.strongest.v;}
      mount();
      if (from==="photo" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) play();
      if (window.innerWidth<=820) id("stage").scrollIntoView({block:"start"});
    };
    if (s.view==="raman") {
      QRamanView.bind(s,job,mount,()=>draw(false));
      draw(false);
      return;
    }
    if (molecular()) {
      id("q-r").oninput=e=>{pause();move(Number(e.target.value),true);};
      id("q-r").onchange=()=>draw(false);
      for (const b of document.querySelectorAll("[data-r]")) b.onclick=()=>{
        pause();move(b.dataset.r==="cf"?job.p.cf*BOHR:Number(b.dataset.r));
      };
    } else {
      bindTabs("q-isotopes",key=>{
        pause();s.isotope=key;setFC();mount();
      });
    }
    if (id("q-play")) id("q-play").onclick=()=>playId?pause():play();
    if (s.view==="cloud") {
      const reset=()=>{s.pitch=defaults.pitch;s.roll=defaults.roll;draw(false);};
      for (const name of ["q-space","q-space-ref"]) QScene.bind(id(name),(dx,dy,fast)=>{
        s.pitch=clamp(s.pitch+dx,-68,68);s.roll=clamp(s.roll+dy,-42,42);schedule(fast);
      },reset);
      id("q-view-reset").onclick=reset;
      bindTabs("q-method",m=>{s.compare=m==="compare";s.method=s.compare?"fci":m;draw(false);});
      id("q-field").onchange=e=>{s.field=e.target.value;draw(false);};
      id("q-iso").oninput=e=>{s.iso=Number(e.target.value);sliderFill(e.target);schedule(true);};
      id("q-iso").onchange=()=>draw(false);
    } else if (s.view==="bond") {
      id("q-curve").onchange=e=>{s.curve=e.target.value;draw(false);};
    } else if (s.view==="vib") {
      id("q-v").onchange=e=>{s.v=Number(e.target.value);draw(false);};
      bindTabs("q-shape",v=>{s.shape=v;draw(false);});
    } else {
      id("q-initial").onchange=e=>{
        pause(); s.initial=Number(e.target.value);setFC();s.final=fc.strongest.v;mount();
      };
      if (s.view==="photo") {
        id("q-width").oninput=e=>{s.width=Number(e.target.value);sliderFill(e.target);draw(false);};
        id("q-final").onchange=e=>{s.final=Number(e.target.value);draw(false);};
        id("q-strong").onclick=()=>{s.final=fc.strongest.v;draw(false);};
      } else {
        id("q-speed").onchange=e=>{s.speed=Number(e.target.value);};
        id("q-origin").onclick=()=>{pause();s.time=0;draw(false);};
        id("q-time").oninput=e=>{pause();s.time=Number(e.target.value);schedule();};
      }
    }
    draw(false);
  }
  function audit() {
    if (s.view==="raman" && job.ready) return;
    id("q-audit").innerHTML=B.audit(s);
    for (const el of id("q-audit").querySelectorAll("[data-basis]")) el.onclick=()=>switchBasis(el.dataset.basis);
    id("q-precision").onclick=()=>{pause();B.precision(s);};
    id("q-accuracy").onclick=()=>{pause();B.accuracy(s,job);};
  }
  function schedule(fast=false) {
    if (frame) cancelAnimationFrame(frame);
    frame=requestAnimationFrame(()=>{frame=0;draw(fast);});
  }
  function move(x,fast=false) {
    const r=Number(f(clamp(x,.38,4.2),3));
    if (s.r!==r) {s.r=r;q=E.solve(s.basis,r/BOHR);}
    if (fast) schedule(true); else draw(false);
  }
  function updateControls() {
    if (molecular()) {
      id("q-r").value=s.r;sliderFill(id("q-r"));
      id("q-r-num").textContent=f(s.r,3)+" Å";
      id("q-cf").disabled=!job.ready;
      for (const el of document.querySelectorAll("[data-r]")) {
        const val=el.dataset.r==="cf"?(job.ready?job.p.cf*BOHR:-1):Number(el.dataset.r);
        el.setAttribute("aria-pressed",String(Math.abs(val-s.r)<.0006));
      }
    }
    if (s.view==="cloud") {
      const enabled=s.field==="left"||s.field==="total";
      for (const b of id("q-method").querySelectorAll("button")) {
        b.disabled=!enabled;
        b.setAttribute("aria-pressed",String((enabled?(comparing()?"compare":s.method):s.field==="ion"?"":"fci")===b.dataset.key));
      }
      id("q-iso-num").textContent=f(s.iso/1000,3)+" a₀⁻³";
    } else if (s.view==="vib") id("q-v").value=s.v;
    else if (s.view==="photo") {
      id("q-final").value=s.final; id("q-width-num").textContent=s.width+" meV";
    } else if (s.view==="packet") {
      id("q-time").value=s.time;sliderFill(id("q-time"));id("q-time-num").textContent=f(s.time,1)+" fs";
    }
  }
  function fields(...arr) {
    id("readouts").innerHTML=arr.map(row=>readout(...row)).join("");
  }
  function legend(...items) {
    const value=items.join("");
    if (id("q-legend").dataset.previous!==value) {
      id("q-legend").innerHTML=value; id("q-legend").dataset.previous=value;
    }
  }
  function insight(head,text,extra="") {
    id("q-insight").innerHTML=`<h3>${head}</h3>${extra}<p>${text}</p>`;
  }

  function drawCloud(fast) {
    const pair=comparing();
    id("q-scene").classList.toggle("q-pair",pair);
    id("q-ref-pane").hidden=!pair;
    if (pair) {
      const left=s.field==="left", same=left?q.fci.same:.5;
      legend(`<strong>${B.modeName(s)} · 同一视角</strong>`,
        P.key(P.teal,"概率等值面","solid"),P.key(P.peach,"原子核","circle"));
      QScene.paint(id("q-space-ref"),q,{...s,method:"rhf"},fast);
      QScene.paint(id("q-space"),q,{...s,method:"fci"},fast);
      const note=left ? "给定一个电子在左边，RHF 预测另一个电子仍有一半概率在左边，FCI 给出 <b>"+pct(same,2)+"</b>。" :
        "两种方法都让单个电子在左右两侧各占一半。切换到条件概率，就能检验它们对电子关联的预测。";
      insight(left?"两个电子会落在同一侧吗？":"单个电子的分布仍然对称",note);
      fields(["RHF "+(left?"同侧":"左侧"),"50.00%"],["FCI "+(left?"同侧":"左侧"),pct(same,2)],
        ["FCI 降低能量",f(q.correlation*EV,3),"eV"]);
      return;
    }
    const spec=QExport.field(q,s.field,s.method), orbit=spec.orbital;
    const p=B.count(s,q), energy=q[s.method].energy;
    legend(`<strong>${B.type(s)} · ${B.modeName(s)}</strong>`,
      ...(orbit?[P.key(P.blue,"正相位","solid"),P.key(P.peach,"负相位","solid")]:
        [P.key(P.teal,"概率等值面","solid"),P.key(P.peach,"原子核","circle")]));
    QScene.paint(id("q-space"),q,s,fast);
    if (orbit) {
      const g=orbit.sym===0;
      insight(g?"成键轨道 σg":"反键轨道 σu",g?
        "沿键轴看，两核之间的波函数相位相同。拉长键后，对应的自然占据数逐渐接近 1。":
        "中垂面是这个轨道的节点。两侧颜色表示波函数相位相反，概率密度始终非负。");
      fields(["轨道占据数",f(orbit.occupation,4),"e⁻"],["振幅 |λ|",f(Math.abs(orbit.amplitude),4)],["FCI 总能量",f(q.fci.energy,5),"Eₕ"]);
    } else if (s.field==="ion") {
      insight("只剩一个电子","H₂⁺ 只需解单电子方程。两侧概率各占一半。切换到电离谱，可以看到移走电子后分子如何振动。");
      fields(["H₂⁺ 总能量",f(q.ion,5),"Eₕ"],["垂直电离能",f((q.ion-q.fci.energy)*EV,3),"eV"],["核间距",f(s.r,3),"Å"]);
    } else if (s.field==="left") {
      insight("已知第一个电子在左侧",`第二个电子出现在右侧的概率为 <b>${pct(1-p,2)}</b>。${s.method==="rhf"?"共用同一空间轨道，拉长键也不会改变这个比例。":"试着切换到 RHF，比较相同核间距下的结果。"}`,
        `<div class="q-bar" role="img" aria-label="左侧 ${pct(p,2)}，右侧 ${pct(1-p,2)}"><span style="width:${p*100}%"></span></div>`);
      fields([B.methodName(s.method)+" 同侧概率",pct(p,2)],["异侧概率",pct(1-p,2)],["总能量",f(energy,5),"Eₕ"]);
    } else {
      insight("左右各占一半","单电子概率看起来对称。要检验两个电子是否互相避开，请切换到条件概率。");
      fields(["左侧概率","50.00%"],["右侧概率","50.00%"],["总能量",f(energy,5),"Eₕ"]);
    }
  }
  function drawBond() {
    legend(C.legend(s.curve));
    C.dissociation(id("q-plot"),job.p,s,q,x=>{pause();move(x,true);});
    const cf=job.p.cf*BOHR, broken=q.uhf.s2>1e-6;
    const messages={
      energy:["以两个孤立 H 原子为零点","FCI 相比 RHF 降低 "+f(q.correlation*EV,3)+" eV。零点所用孤立原子与分子采用相同基组。"],
      same:["同侧事件在解离时如何变化？","RHF 全程保持 50%。此处 FCI 降到 "+pct(q.fci.same,2)+"，可回到电子云页查看条件分布。"],
      spin:[broken?"自旋对称性已破缺":"当前解保留自旋对称性","UHF 给出 ⟨S²⟩ = "+f(q.uhf.s2,4)+" ℏ²。纯单重态取零，纯三重态为 2 ℏ²。"],
      natural:["一个空间轨道够用吗？","拉长后，成键与反键自然轨道各自的占据数趋于 1。只保留一个双占据轨道将漏掉这一变化。"]
    };
    insight(...messages[s.curve]);
    id("q-cf-note").textContent="CF 点约在 "+f(cf,3)+" Å。这里用 RHF 能量对奇对称轨道权重的初始斜率过零定位。";
    if (s.curve==="energy") fields(...E.methods.map(k=>[B.methodName(k)+" 相对能量",f((q[k].energy-2*q.atom)*EV,3),"eV"]));
    else if (s.curve==="same") fields(["RHF 同侧","50.00%"],["UHF 同侧",pct(q.uhf.same,2)],["FCI 同侧",pct(q.fci.same,2)]);
    else if (s.curve==="spin") fields(["RHF ⟨S²⟩","0"],["UHF ⟨S²⟩",f(q.uhf.s2,4)],["FCI ⟨S²⟩","0"]);
    else {
      const {sigmaG,sigmaU}=E.compact(q);
      fields(["σg 占据数",f(sigmaG,4)],["σu 占据数",f(sigmaU,4)],["其余轨道合计",f(Math.abs(2-sigmaG-sigmaU),4)]);
    }
  }
  function drawVib(sys) {
    const {neutral:a,ref}=sys, v=a.states[s.v];
    legend(P.key(P.blue,ref.label+" 势能"),P.key(P.lime,"v = "+s.v),P.key(P.teal,s.shape==="wave"?"波函数":"概率密度"));
    C.vib(id("q-plot"),sys,s,value=>{s.v=value;schedule();});
    insight("振动基频偏差 "+B.sign(sys.difference,2)+" cm⁻¹",
      "实验能级差为 "+f(ref.gap,5)+" cm⁻¹。当前选中态有 "+v.nodes+" 个节点，平均核间距 "+f(v.mean*BOHR,3)+" Å。");
    id("q-v-note").textContent="约化质量 "+f(ref.mu,3)+" mₑ。"+(s.v>3?"电离实验初态限于 v = 0 至 3，继续时将取 v = 3。":"继续后将用选中的 v = "+s.v+" 作为电离初态。");
    fields(["基频 ν̃₀₁",f(a.gap,2),"cm⁻¹"],["零点能",f(a.zpe*EV,4),"eV"],["解离能 D₀",f(a.d0*EV,3),"eV"]);
  }
  function drawPhoto(sys) {
    const current=fc.lines[s.final];
    legend(P.key(P.peach,"FC 因子"),P.key(P.blue,"高斯展宽"),P.key(P.lime,"当前跃迁"));
    C.photo(id("q-plot"),fc,s,v=>{s.final=v;schedule();});
    C.overlap(id("q-subplot"),fc,s);
    insight("最强跃迁为 "+s.initial+" → "+fc.strongest.v,
      "当前振动波函数的重叠积分为 "+B.sign(current.amplitude,4)+"。保留 "+fc.lines.length+" 个离子束缚态，合计覆盖 "+pct(fc.captured,2)+"。");
    id("q-ph-note").textContent=s.isotope==="H2"?
      "NIST 的 0 → 0 电离能为 15.42593 eV。当前模型偏差 "+B.sign(sys.ie-N.benchmark.ionization,4)+" eV。":
      "改变同位素后，核波函数发生改变。当前 0 → 0 电离能已包含零点能之差。";
    fields(["选中束缚能",f(current.ev,4),"eV"],["FC 因子",f(current.weight,5)],["0 → 0 电离能",f(sys.ie,4),"eV"]);
  }
  function drawPacket(sys) {
    const w=N.packet(fc,s.time);
    if (!trace) trace=Array.from({length:961},(_,i)=>[i*.25,N.packet(fc,i*.25,false).survival]);
    legend(P.key(P.peach,"电离前","dashed"),P.key(P.teal,sys.ref.label+"⁺ 波包"),P.key(P.lime,"平均核间距"));
    C.moving(id("q-plot"),fc,w);
    C.history(id("q-subplot"),trace,s,t=>{pause();s.time=Number(f(t,1));schedule();});
    insight("最初的分布还能回来吗？","投影到所取离子束缚态的概率为 "+pct(fc.captured,2)+"。图中归一后的波包与 0 fs 波包的重叠模平方为 "+f(w.survival,4)+"。");
    fields(["平均核间距",f(w.mean*BOHR,3),"Å"],["标准差",f(w.sigma*BOHR,3),"Å"],["返回概率",pct(w.survival,2)]);
  }
  function draw(fast=false) {
    if (!active || needsScan()) return;
    updateControls();
    if (s.view==="cloud") drawCloud(fast);
    else if (s.view==="bond") drawBond();
    else if (s.view==="vib") drawVib(system());
    else if (s.view==="photo") drawPhoto(system());
    else if (s.view==="packet") drawPacket(system());
    else QRamanView.draw(s,job,()=>schedule());
    if (molecular()) id("q-findings").innerHTML=B.lower(s,q,job,fc);
  }

  function pause() {
    if (!playId) return;
    cancelAnimationFrame(playId);
    playId=0;
    const button=id("q-play");
    if (button) button.innerHTML=icon("play",15)+button.dataset.label;
    if (active && !needsScan()) draw(false);
  }
  function play() {
    if (playId || needsScan()) return;
    const button=id("q-play");
    button.innerHTML=icon("pause",15)+"暂停";
    if (s.view==="packet" && s.time>=240) s.time=0;
    direction=s.r>=3.9?-1:1; last=performance.now();
    function tick(now) {
      if (!active || !playId) return;
      if (id("modal").open || document.hidden) {pause();return;}
      const dt=Math.min(140,now-last);
      if (dt>=32) {
        last=now;
        if (s.view==="packet") {
          s.time=Math.min(240,s.time+dt*.011*s.speed);
          draw(false);
          if (s.time>=240) {pause();return;}
        } else {
          let r=s.r+direction*dt*.00046;
          if (r>=4.2 || (direction===-1 && r<=.6)) {r=r>=4.2?4.2:.6;direction=-direction;}
          s.r=Number(f(r,3));q=E.solve(s.basis,s.r/BOHR);draw(true);
        }
      }
      playId=requestAnimationFrame(tick);
    }
    playId=requestAnimationFrame(tick);
  }
  function summary() {
    if (s.view==="raman") return QRamanView.summary(s,job);
    const facts=[[molecular()?"基组":"势能模型",B.basisName(job.key)],["实验视图",B.labels[s.view]]];
    let headline,result;
    if (molecular()) {
      headline="H₂ · R = "+f(s.r,3)+" Å";
      result="FCI 同侧概率 "+pct(q.fci.same,3)+"，UHF 自旋平方 "+f(q.uhf.s2,5)+" ℏ²。";
      facts.push(["核间距 / Å",f(s.r,3)],...E.methods.map(k=>[B.methodName(k)+" / Eₕ",f(q[k].energy,8)]),
        ["同侧概率 · FCI",pct(q.fci.same,3)],["自旋平方 · UHF",f(q.uhf.s2,6)]);
      if (s.view==="cloud") facts.push(["显示场",(comparing()?"RHF 与 FCI":B.type(s))+" · "+B.modeName(s)],["等值面 / a₀⁻³",f(s.iso/1000,3)]);
      else facts.push(["CF 点 / Å",f(job.p.cf*BOHR,4)],["纵轴",curves.find(row=>row[0]===s.curve)[1]]);
    } else {
      const sys=system();
      headline=sys.ref.label+" · "+B.labels[s.view];
      facts.push(["分子",sys.ref.label],["基频 / cm⁻¹",f(sys.neutral.gap,3)],["实验 / cm⁻¹",f(sys.ref.gap,5)],
        ["0 → 0 电离能 / eV",f(sys.ie,5)]);
      if (s.view==="vib") {
        result="振动基频相对实验值偏差 "+B.sign(sys.difference,3)+" cm⁻¹。";
        facts.push(["选中振动态",String(s.v)],["节点",String(sys.neutral.states[s.v].nodes)]);
      } else {
        facts.push(["初态",String(s.initial)],["投影概率",pct(fc.captured,3)]);
        if (s.view==="photo") {
          const current=fc.lines[s.final];
          result=s.initial+" → "+s.final+" 的 FC 因子为 "+f(current.weight,6)+"。";
          facts.push(["末态",String(s.final)],["展宽 / meV",String(s.width)],["FC 因子",f(current.weight,7)],["束缚能 / eV",f(current.ev,5)]);
        } else {
          const w=N.packet(fc,s.time);
          result=f(s.time,1)+" fs 的返回概率为 "+pct(w.survival,3)+"。";
          facts.push(["时间 / fs",f(s.time,3)],["平均核间距 / Å",f(w.mean*BOHR,5)],["返回概率",pct(w.survival,4)]);
        }
      }
    }
    return {title:"量子化学 · "+B.labels[s.view],headline,result,facts};
  }
  function dispose() {
    active=false;
    pause();observer?.(); unsubscribe?.();
    if (frame) cancelAnimationFrame(frame);
    frame=0; id("save").disabled=false;
  }
  const prepare=state=>QRun.ready(modelKey(state));
  const snapshot=()=>({...s,peaks:[...s.peaks],otherBand:s.otherBand?{...s.otherBand,peaks:[...s.otherBand.peaks]}:null});
  const beforeLeave=()=>guide?.prior()||snapshot();
  return {init,validate,prepare,snapshot,beforeLeave,summary,dispose,pause,method:B.method};
})();
