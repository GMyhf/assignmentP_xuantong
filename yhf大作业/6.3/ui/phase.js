"use strict";

const PhaseLab = (() => {
  const {id, fixed, compact, icon, pct, readout, clamp} = UI;
  const TH=Thermodynamics, PF=PhaseField, PC=PhaseCharts;
  const views=[["map","相图与相场"],["free","自由能"],["compare","扰动对照"]];
  const stateNames={stable:"稳定单相",critical:"临界点",binodal:"共存边界",spinodal:"失稳边界",metastable:"亚稳区",unstable:"失稳区"};
  const notes={
    unstable:"自由能曲率为负，足够长波的微扰会自发放大。试试改变温度，再看分相纹理。",
    stable:"该总组成在两相区外。有限尺寸下，已有液滴的消失可能需要较长时间。",
    critical:"共存组成和失稳边界在这里相遇。均相曲率为零，有限波长微扰还要付出界面能。",
    metastable:"均匀相局部稳定，两相混合的自由能更低。比较小扰动和预置液滴，检验初始条件的影响。",
    binodal:"这一端刚到两相区。按杠杆规则，另一相的平衡比例为零。",
    spinodal:"均相自由能曲率为零。跨过此线进入失稳区后，足够长的波才会放大。"
  };
  const presets={
    unstable:["失稳区 · 自发分相",420,.4,0,"map",1200],
    droplet:["亚稳区 · 成核对照",450,.18,0,"compare",1800],
    size:["亚稳区 · 液滴大小",450,.18,0,"compare",1800],
    regular:["正规溶液 · 公切线",450,.4,0,"free",0],
    asymmetric:["非对称 · 公切线",450,.4,.18,"free",0],
    above:["高温 · 稳定单相",720,.48,0,"map",0],
    critical:["临界点 · 两线相遇",TH.criticalTemperature(10000),.5,0,"map",0]
  };
  const fields=[
    ["x","B 的摩尔分数",0,1,.001,"",v=>fixed(v,3)],
    ["T","温度",100,1200,1,"K",v=>compact(v,2)],
    ["omega","相互作用参数 Ω",4000,14000,100,"kJ/mol",v=>fixed(v/1000,1)],
    ["ratio","非对称系数 L / Ω",-.2,.2,.01,"",v=>(v>0?"+":"")+fixed(v,2)]
  ];
  const maxSteps=8000;
  let state, r, control, drop, running=false, frame=0, stopWatch=null, finish=0, hull=null;
  const smallControl=()=>state.view==="compare" && state.small;
  const controlName=()=>smallControl()?"小液滴":"随机微扰";
  const dropletArea=f=>PF.centralCluster(f.values,f.n,r.xc,state.x<=r.xc).area;
  function trial(radius) {
    const field=PF.create({...state,kind:radius?"droplet":"noise",radius:radius||undefined});
    field.startArea=dropletArea(field);
    return field;
  }
  function preset(key) {
    const [,T,x,ratio,view,steps]=presets[key];
    return {key,T,omega:10000,ratio,x,view,steps,mode:9,seed:2026,small:key==="size",radius:9.2};
  }
  function validate(s) {
    if (!s || !views.some(([k])=>k===s.view) || !(s.key==="custom"||Object.hasOwn(presets,s.key))) {
      throw Error("相场记录无效。");
    }
    const out={key:s.key,view:s.view,seed:UI.requireRange(s.seed,0,4294967295,true),
      steps:UI.requireRange(s.steps,0,maxSteps,true),mode:UI.requireRange(s.mode,1,40,true)};
    for (const [k,,min,max] of fields) out[k]=UI.requireRange(s[k],min,max);
    out.small=s.small===true;
    out.radius=UI.requireRange(s.radius??9.2,1,16);
    return out;
  }
  function selectMenu() {
    const items=Object.entries(presets).map(([k,v])=>[k,v[0]]);
    if (state.key==="custom") items.push(["custom","自定义条件"]);
    UI.cases(items,state.key,value=>{if (value!=="custom") init(null,value);});
  }
  function pause() {
    running=false;
    cancelAnimationFrame(frame);
    updateButtons();
  }
  function dispose() {
    pause();
    stopWatch?.(); stopWatch=null;
  }
  function init(saved,key="unstable") {
    dispose();
    state=saved?validate(saved):preset(key);
    const target=state.steps;
    state.steps=0;
    UI.title("相平衡与分相动力学","同一温度、同一总组成，微小波动和一滴新相会走向相同的结果吗？");
    selectMenu();
    id("actions").innerHTML=`<button class="light" id="field-export">${icon("download",16)}导出数据</button>`;
    id("field-export").onclick=exportDialog;
    id("work").innerHTML=`<div class="grid-main phase-grid">
      ${UI.stage(views,state.view)}
      <section class="card side phase-side">
        <header class="card-heading"><h2>${icon("tune",19)}热力学条件</h2>
          <button class="link" id="critical">移至临界点 ${icon("cross",14)}</button></header>
        <div id="phase-sliders">
          ${fields.map(([k,name,a,b,step,unit])=>`<div class="phase-input">
            <div class="between"><label for="p-${k}">${name}</label>
              <div><input type="number" step="any" id="v-${k}" aria-label="输入${name}${unit}" min="${k==="omega"?a/1000:a}" max="${k==="omega"?b/1000:b}"><small>${unit}</small></div></div>
            <input id="p-${k}" type="range" min="${a}" max="${b}" step="${step}">
            </div>`).join("")}
        </div>
        <div id="phase-summary" class="note"></div>
        <section id="seed-controls" hidden>
          <label class="form-field inline-field">左侧初场<select id="control-kind">${UI.options([["noise","随机微扰"],["small","小液滴 · 1 格"]],state.small?"small":"noise")}</select></label>
          <div class="between"><label for="drop-radius">右侧液滴半径</label><b id="radius-value"></b></div>
          <input id="drop-radius" type="range" min="1" max="16" step=".1" value="${state.radius}">
        </section>
        <div class="pair"><button class="light" id="to-binodal">共存边界</button><button class="light" id="to-spinodal">失稳边界</button></div>
      </section>
    </div>
    <div class="grid-lower">
      <section class="card" id="equilibrium"></section>
      <section class="card" id="mass-report"></section>
    </div>
    <details class="card methods" id="stability">
      <summary>曲率为负时，为什么有些扰动仍会衰减？</summary>
      <div id="probe-copy"></div>
    </details>`;
    id("critical").onclick=()=>setParams({T:r.tc,x:r.xc});
    id("drop-radius").oninput=e=>setParams({radius:Number(e.target.value)});
    id("control-kind").onchange=e=>{
      setParams({small:e.target.value==="small"});
      paintStage();
    };
    for (const k of ["binodal","spinodal"]) {
      id("to-"+k).onclick=()=>{
        if (!r[k]) return;
        const [a,b]=r[k];
        const current=state.x;
        setParams({x:Math.abs(current-a)<1e-12 ? b : Math.abs(current-b)<1e-12 ? a : current>r.xc ? b : a});
      };
    }
    for (const [k,,a,b] of fields) {
      const slider=id("p-"+k), input=id("v-"+k);
      slider.oninput=()=>setParams({[k]:Number(slider.value)});
      input.onchange=()=>{
        const v=input.valueAsNumber*(k==="omega"?1000:1);
        if (!Number.isFinite(v) || v<a || v>b) {
          UI.toast("请把数值设在 "+input.min+" 至 "+input.max+" 之间。");
          syncControls();return;
        }
        setParams({[k]:+fixed(v,6)});
      };
      input.onkeydown=e=>{if (e.key==="Enter") input.blur();};
    }
    id("stability").ontoggle=()=>{if (id("stability")?.open) probeUI();};
    UI.bindTabs("views",view=>{
      pause();
      const oldSmall=smallControl();
      state.view=view;
      if (smallControl()!==oldSmall) {
        control=trial(smallControl()?1:0);
        control.run(state.steps);
      }
      if (view==="compare"&&!drop) {
        drop=trial(state.radius);
        drop.run(state.steps);
      }
      if (view!=="compare") drop=null;
      paintStage();
      equilibriumPanel();
    });
    UI.zoom(drawChart);
    resetFields();
    paintStage(); syncControls(); equilibriumPanel();
    if (target>0) {
      // A saved snapshot must be fully restored before a report can be captured.
      if (saved || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        advance(target);drawLive();
      } else runTo(target);
    }
  }

  function setParams(patch) {
    pause();
    Object.assign(state,patch);
    if (state.key!=="custom") {state.key="custom";selectMenu();}
    resetFields();
    drawChart(); drawLive(); syncControls(); equilibriumPanel();
    if (id("stability").open) probeUI();
  }
  function syncControls() {
    id("radius-value").textContent=fixed(state.radius,1)+" 格";
    UI.sliderFill(id("drop-radius"));
    for (const [k,,,,,unit,format] of fields) {
      const slider=id("p-"+k),input=id("v-"+k);
      slider.value=state[k];
      UI.sliderFill(slider);
      input.value=format(state[k]).replace(/^\+/,"");
      input.title=`${compact(state[k]/(k==="omega"?1000:1),10)} ${unit}`;
    }
    id("phase-summary").innerHTML=`<div class="between"><b>${stateNames[r.state]}</b>
        <span>临界温度 ${fixed(r.tc,1)} K</span></div><p>${notes[r.state]}</p>`;
    for (const k of ["binodal","spinodal"]) {
      const b=id("to-"+k);
      b.disabled=r.regime!=="below";
      b.title=b.disabled?"低于临界温度时才有两个边界点":"重复点击可切换到另一端";
    }
  }
  function resetFields() {
    r=TH.analyze(state.T,state.omega,state.x,state.ratio*state.omega);
    state.steps=0;
    control=trial(smallControl()?1:0);
    drop=state.view==="compare"?trial(state.radius):null;
    if (id("mass-report")) id("mass-report").dataset.mode="";
  }
  function advance(steps) {
    try {
      control.run(steps);
      if (drop) drop.run(steps);
      state.steps+=steps;
    } catch (err) {
      pause(); UI.toast(err.message);
      // Rewind both trials if one advanced farther than the other.
      const safe=state.steps;
      resetFields();
      if (safe) {control.run(safe);drop?.run(safe);state.steps=safe;}
    }
  }
  function runTo(target) {
    if (state.view==="free" || state.x===0 || state.x===1) return;
    finish=Math.min(target,maxSteps);
    running=true;
    updateButtons();
    const tick=()=>{
      if (!running) return;
      if (state.steps>=finish) {pause();return;}
      advance(Math.min(drop?24:42,finish-state.steps));
      drawLive();
      if (running && state.steps<finish) frame=requestAnimationFrame(tick);
      else pause();
    };
    frame=requestAnimationFrame(tick);
  }
  function updateButtons() {
    const play=id("play-field");
    if (!play || !state) return;
    play.innerHTML=running?icon("pause",15)+"暂停":icon("play",15)+(state.steps===maxSteps?"重播":state.steps?"继续":"演化");
    play.disabled=state.x===0||state.x===1;
    id("step-field").disabled=play.disabled||state.steps===maxSteps;
    id("restart-field").disabled=!state.steps&&!running;
  }
  function specimen(code,title) {
    return `<div class="specimen">
      <div class="field-cap">${title}</div>
      <canvas class="field" aria-label="${title}的二维 B 组成分布" id="field-${code}" width="240" height="240"></canvas>
      <div class="field-caption" id="sd-${code}"></div>
    </div>`;
  }
  function legend() {
    return `<div class="color-scale"><span>0</span><i style="background:linear-gradient(90deg,${PC.palette.join(",")})"></i><span>1</span> 局部 x</div>`;
  }
  function paintStage() {
    id("seed-controls").hidden=state.view!=="compare";
    stopWatch?.(); stopWatch=null;
    const {key,blue,peach,lime,violet}=Plot;
    let content="";
    hull=null;
    if (state.view==="free") {
      content=`<div class="legend">${key(blue,"均相自由能")}${key(lime,"公切线")}${key(peach,"拐点","solid")}${key(violet,"离散凸包端点","circle")}</div>
        <div id="phase-chart" class="chart"></div>
        <p class="stage-hint">${icon("move",15)} 拖动改变总组成。阴影面积内两条线的纵向差值表示分相带来的自由能降低。</p>`;
    } else {
      content=state.view==="map"?
        `<div class="between phase-legends"><div class="legend">${key(blue,"共存线")}${key(peach,"失稳线","dashed")}${key(lime,"系线")}</div>${legend()}</div>
          <div class="map-grid"><div id="phase-chart" class="chart"></div>${specimen("noise","随机微扰")}</div>`:
        `<div class="between phase-legends"><span class="small">同一平均组成 · 相同随机种子</span>${legend()}</div>
          <div class="compare-grid">${specimen("noise",smallControl()?"小液滴 · 1 格":"随机微扰")}${specimen("drop","预置液滴")}</div>`;
      content+=`<div class="transport">
        <div class="row"><button class="dark-primary" id="play-field"></button>
        <button class="dark-outline" id="step-field">+200 步</button>
        <button class="square" id="restart-field" title="返回初始条件" aria-label="返回初始条件">${icon("undo",17)}</button></div>
        <span class="step-count" id="step-label"></span></div>`;
    }
    id("visual").innerHTML=content;
    if (id("play-field")) {
      id("play-field").onclick=()=>{
        if (running) {pause();return;}
        if (state.steps>=maxSteps) resetFields();
        runTo(maxSteps);
      };
      id("step-field").onclick=()=>{pause();advance(Math.min(200,maxSteps-state.steps));drawLive();};
      id("restart-field").onclick=()=>{pause();resetFields();drawLive();};
    }
    if (id("phase-chart")) {
      stopWatch=Plot.watch(id("phase-chart"),drawChart);
      drawChart();
    }
    drawLive();
  }
  function drawChart() {
    const update=(x,T)=>setParams({x,T});
    if (!id("phase-chart")) return;
    if (state.view==="map") PC.phaseMap(state,r,update);
    if (state.view==="free") hull=PC.freeEnergy(state,r,update);
  }

  const pairText=pair=>pair?pair.map(v=>fixed(v,4)).join(" / "):"—";
  const gain=()=>Math.max(0,r.homogeneous-r.equilibrium);
  const slope=()=>{
    if (r.regime!=="below") return null;
    const [a,b]=r.binodal;
    const g=x=>TH.freeEnergy(state.T,state.omega,x,state.omega*state.ratio);
    return (g(b)-g(a))/(b-a);
  };
  const short=v=>Math.abs(v)<1e-12?0:v;
  function drawLive() {
    const a=control.stats(), b=state.view==="compare"?drop.stats():null;
    const free=state.view==="free";
    if (!free) {
      PC.paintCells(id("field-noise"),control);
      id("sd-noise").textContent=`σₓ  ${fixed(control.startSD,4)} → ${fixed(a.deviation,4)}`;
      if (b) {
        const cap=id("field-drop").previousElementSibling;
        cap.textContent="预置液滴 · "+fixed(state.radius,1)+" 格";
        id("field-drop").setAttribute("aria-label",cap.textContent+"，二维 B 组成分布");
        PC.paintCells(id("field-drop"),drop);
        id("sd-drop").textContent=`σₓ  ${fixed(drop.startSD,4)} → ${fixed(b.deviation,4)}`;
      }
      id("step-label").textContent=`${state.steps} 步　τ = ${fixed(a.time,2)}`;
      updateButtons();
    }
    id("readouts").innerHTML=readout("均相判定",stateNames[r.state])+
      (b?readout(controlName()+" · 能量变化",fixed(short(a.energy-a.startEnergy),2),"J/mol")+
      readout("液滴 · 能量变化",fixed(short(b.energy-b.startEnergy),2),"J/mol"):
      readout("平衡 β 相占比",r.fractions?pct(r.fractions[1]):"—")+
      readout("平衡自由能降低",fixed(gain(),2),"J/mol"));
    const heading=text=>`<header class="card-heading"><h2>${icon("shield",19)}${text}</h2></header>`;
    if (free) {
      id("mass-report").dataset.mode="free";
      const m=slope();
      let body="";
      if (m===null) {
        body=`<p class="note">${r.regime==="critical"?"临界温度下两个切点合一。":"温度超过临界点，自由能曲线为凸。"}无需用两相连线替代均相曲线。</p>`;
      } else {
        const [a0,b0]=r.binodal;
        const deriv=v=>TH.slope(state.T,state.omega,v,state.omega*state.ratio);
        const show=value=>fixed(short(value/1000),6)+" kJ/mol";
        body=UI.table(["求解方法","结果"],[
          ["左端 / 右端导数",fixed(short(deriv(a0)/1000),6)+" / "+fixed(short(deriv(b0)/1000),6)+" kJ/mol"],
          ["两切点连线斜率",show(m)],["连续公切线法",pairText(r.binodal)],["500 段下凸包法",pairText(hull)]])+
          `<p class="muted small">紫色圆圈来自独立的离散凸包法。接近临界点时，有限网格可能无法分辨窄小的共存区。</p>`;
      }
      id("mass-report").innerHTML=heading("公切线的独立核对")+body;
      return;
    }
    const matrix=[["无量纲时间 τ",s=>fixed(s.time,3)],["组成均值",s=>fixed(s.mean,7)],
      ["均值绝对偏差",s=>Math.abs(s.mean-state.x).toExponential(1)],
      ["局部组成范围",s=>fixed(s.min,3)+" – "+fixed(s.max,3)],
      ["能量变化 (J/mol)",s=>fixed(short(s.energy-s.startEnergy),4)]];
    const stats=b?[a,b]:[a];
    const rows=matrix.map(([k,format])=>[k,...stats.map(format)]);
    if (b) {
      const area=f=>f.startArea+" → "+dropletArea(f);
      rows.push(["中心连通域 (格)",smallControl()?area(control):"—",area(drop)]);
    }
    const note=b?"用临界组成作阈值，统计中心液滴连成一片的格点数。0 表示中心不再越过阈值。两组能量变化分别以各自初场为参照，步长可不同。":
      "拖动相图上的白点可改动温度和组成，初场会随之重置。σₓ 是局部组成的标准差。";
    const markup=heading("物料守恒与能量")+UI.table(b?["检查项",controlName(),"预置液滴"]:["检查项","随机微扰"],rows)+`<p class="muted small">${note}</p>`;
    if (id("mass-report").dataset.mode!==state.view || !id("mass-report").querySelector("tbody")) {
      id("mass-report").dataset.mode=state.view;
      id("mass-report").innerHTML=markup;
    } else {
      const trs=id("mass-report").querySelectorAll("tbody tr");
      // Keep the diagnostic panel still while an experiment is running.
      rows.forEach((values,i)=>values.forEach((v,j)=>{
        const cell=trs[i]?.children[j];if (cell && cell.textContent!==v) cell.textContent=v;
      }));
    }
  }
  function equilibriumPanel() {
    const [a,b]=r.fractions || [];
    const fractions=r.fractions?`<div class="fractions">
      <div class="between"><b>α　${pct(a)}</b><b>β　${pct(b)}</b></div>
      <div class="stack"><i style="width:${a*100}%;background:#5073dd"></i><i style="width:${b*100}%;background:#43c5ad"></i></div>
      <p class="muted small">按杠杆规则，α 为贫 B 相，β 为富 B 相。有限相场的面积比例可能与平衡预测不同。</p></div>`:
      `<p class="note">该条件下只有一个平衡组成，不能用两个不同的端点计算相比例。</p>`;
    id("equilibrium").innerHTML=`<header class="card-heading"><h2>${icon("layers",19)}平衡态预测</h2>
        <span class="pill">x<sub>c</sub> = ${fixed(r.xc,4)}</span></header>${fractions}
      ${UI.table(["判据","当前值"],[
        ["共存组成 xα / xβ",pairText(r.binodal)],["失稳边界 xₛ₁ / xₛ₂",pairText(r.spinodal)],
        ["均相曲率 g″",Number.isFinite(r.curvature)?fixed(short(r.curvature/1000),4)+" kJ/mol":"+∞（端点）"]
      ])}`;
  }
  function probeUI() {
    const el=id("probe-copy");
    const sequence=PF.dispersion(state);
    if (!sequence.length) {el.innerHTML='<p class="note">纯组分无法施加均值不变的正、负组成扰动。请选择 0 和 1 之间的组成。</p>';return;}
    const positive=sequence.filter(p=>p.rate>0);
    const fastest=sequence.reduce((a,b)=>a.rate>b.rate?a:b);
    const verdict=positive.length?`轴向正弦模式中，m = 1 至 ${positive.at(-1).mode} 会增长，m = ${fastest.mode} 最快。`:
      "在当前有限网格上，没有增长的轴向正弦模式。";
    el.innerHTML=`<div class="probe-grid">
      <div class="analysis-copy"><p>在 80 × 80 格点上加入沿水平方向的余弦扰动。每行放入 <b>m</b> 个完整周期，独立推进一步，并把结果投影回同一波形。</p>
        <div class="equation">s = −4x(1−x) q [ g″(x)/Ω + κq ]<br>q = 4 sin²(πm/80)，κ = ${PF.kappa}</div>
        <p class="small muted">短波的界面能代价更大。这里只检验小振幅的初始增长率，长时间演化还受非线性影响。</p>
        <p class="note">${verdict}</p></div>
      <div class="analysis-copy">
        <div class="between"><label for="mode"><b>每行周期数 m</b></label><output id="m-value" class="pill"></output></div>
        <input id="mode" type="range" min="1" max="40" step="1" value="${state.mode}">
        <div id="probe-values"></div>
        <div class="row"><button class="light" data-mode="${fastest.mode}">${positive.length?"最快增长":"最慢衰减"}</button>
          <button class="light" data-mode="18">短波示例 · 18 周期</button></div>
      </div>
    </div>`;
    const refresh=()=>{
      const p=PF.probe(state,state.mode);
      id("mode").value=state.mode;UI.sliderFill(id("mode"));
      id("m-value").textContent=`${state.mode} 周期 · ${fixed(p.wavelength,2)} 格 / 周期`;
      id("probe-values").innerHTML=UI.table(["验证项","无量纲结果"],[
        ["线性理论预测",fixed(p.rate,9)],["独立数值推进一步",fixed(p.observed,9)],
        ["绝对误差",p.error.toExponential(2)],["扰动趋势",p.rate>1e-12?"放大":p.rate< -1e-12?"衰减":"中性"]
      ]);
    };
    id("mode").oninput=e=>{state.mode=Number(e.target.value);refresh();};
    el.querySelectorAll("[data-mode]").forEach(b=>b.onclick=()=>{state.mode=Number(b.dataset.mode);refresh();});
    refresh();
  }

  function exportDialog() {
    pause();
    const b=UI.dialog("导出计算数据",`<p>CSV 在本地生成。自由能表含 501 个组成点。相场表的每一行是一个原始格点，横纵坐标均从 0 开始。</p>
      <div class="row">
        <button class="light" data-csv="g">${icon("download",15)}自由能曲线</button>
        <button class="light" data-csv="${smallControl()?"small":"noise"}">${icon("download",15)}${controlName()}相场</button>
        ${state.view==="compare"?`<button class="light" data-csv="drop">${icon("download",15)}预置液滴相场</button>`:""}
        <button class="light" data-csv="modes" ${state.x===0||state.x===1?"disabled":""}>${icon("download",15)}40 组波长检验</button>
      </div>`);
    b.querySelectorAll("[data-csv]").forEach(button=>button.onclick=()=>{
      const type=button.dataset.csv;
      const {T,omega,ratio,x,steps,seed}=state, L=ratio*omega;
      const conditions=[T,omega,ratio,x];
      let rows,headers;
      if (type==="g") {
        headers=["x_B","g_J_mol","envelope_J_mol"];
        rows=TH.sampleCurve(T,omega,500,L).map(p=>{
          let value=p.g;
          if (r.regime==="below") {
            const [a,c]=r.binodal;
            if (p.x>a && p.x<c) value=TH.freeEnergy(T,omega,a,L)+slope()*(p.x-a);
          }
          return [p.x,p.g,value];
        });
      } else if (type==="modes") {
        headers=["cycles","wavelength_cells","linear_rate","one_step_rate","abs_error"];
        rows=PF.dispersion(state).map(v=>{
          const p=PF.probe(state,v.mode);
          return [v.mode,v.wavelength,v.rate,p.observed,p.error];
        });
      } else {
        const field=type==="drop"?drop:control;
        const {time}=field.stats();
        headers=["kind","radius","seed","steps","time","col","row","x_B"];
        rows=Array.from(field.values,(v,i)=>[type,type==="drop"?state.radius:type==="small"?1:0,seed,steps,time,i%field.n,Math.floor(i/field.n),v]);
      }
      const csv=[["T_K","omega_J_mol","L_over_omega","overall_x",...headers],
        ...rows.map(row=>[...conditions,...row])].map(row=>row.join(",")).join("\r\n");
      UI.download("phase-"+type+".csv","\ufeff"+csv,"text/csv;charset=utf-8");
    });
  }

  function summary() {
    const {T,omega,ratio,x,steps,seed}=state;
    const facts=[["温度",compact(T,8)+" K"],["总体组成 x",compact(x,9)],["Ω",compact(omega/1000,5)+" kJ/mol"],
      ["L / Ω",String(ratio)],["均相判定",stateNames[r.state]],["临界点",`${fixed(r.tc,4)} K，x = ${fixed(r.xc,5)}`],
      ["共存组成",pairText(r.binodal)],["失稳边界",pairText(r.spinodal)],
      ["平衡 β 相比例",r.fractions?pct(r.fractions[1],3):"—"],["平衡自由能降低",fixed(gain(),6)+" J/mol"],
      ["公切线斜率",slope()===null?"—":fixed(short(slope()/1000),6)+" kJ/mol"]];
    if (state.view!=="free") {
      facts.push(["步数",String(steps)],["种子",String(seed)],["模型","80 × 80 周期边界，κ = 0.52"]);
      function add(title,field) {
        const s=field.stats();
        facts.push([title+" · 无量纲时间",fixed(s.time,5)],[title+" · 组成偏差",Math.abs(s.mean-x).toExponential(2)],
          [title+" · 组成标准差",fixed(field.startSD,6)+" → "+fixed(s.deviation,6)],
          [title+" · 能量变化",fixed(short(s.energy-s.startEnergy),5)+" J/mol"]);
      }
      add(controlName(),control);
      if (state.view==="compare") {
        add("预置液滴",drop);
        facts.push(["右侧初始半径",fixed(state.radius,1)+" 格"],["右侧中心连通格点",drop.startArea+" → "+dropletArea(drop)]);
        if (smallControl()) facts.push(["左侧初始半径","1 格"],["左侧中心连通格点",control.startArea+" → "+dropletArea(control)]);
      }
    }
    if (x>0 && x<1) {
      const p=PF.probe(state,state.mode);
      facts.push(["轴向周期数",String(p.mode)],["理论与一步数值增长率",fixed(p.rate,8)+" / "+fixed(p.observed,8)]);
    }
    const compare=state.view==="compare";
    const f=field=>fixed(field.startSD,4)+" → "+fixed(field.stats().deviation,4);
    return {title:`${compact(T,2)} K · ${stateNames[r.state]}${compare?"扰动对照":""}`,
      headline:`总组成 ${compact(x,4)}，${stateNames[r.state]}${r.fractions?"，平衡 β 相占 "+pct(r.fractions[1]):""}`,
      result:compare?`经 ${steps} 步，无量纲模拟中${controlName()}组的组成标准差 ${f(control)}，预置液滴组 ${f(drop)}。`:
        `与均相相比，平衡分相可降低 ${fixed(gain(),3)} J/mol 的自由能。相场时间与长度均为无量纲量。`,facts};
  }
  const method=`<h3>把相平衡与分相过程分开检验</h3>
    <div class="equation">g(x) = RT [ x ln x + (1−x) ln(1−x) ] + [ Ω + L(2x−1) ] x(1−x)</div>
    <p>x 是 B 的摩尔分数。L = 0 给出对称正规溶液。调整 L/Ω 可以让临界组成和公切线斜率一起变化。参数为教学设置，未拟合具体材料。</p>
    <h3>平衡态允许两种组成共存吗？</h3>
    <p>公切线两端的斜率和截距分别相等。对给定斜率，在左右两个凸区间分别二分找切点，再用截距之差确定斜率。对称模型可化简为一次求根。用离散下凸包独立核对这两个切点。</p>
    <p>共存区内用杠杆规则求相比例。失稳边界满足 g″ = 0。共存线与失稳线之间，均匀态可以局部稳定，同时具有更低的两相平衡自由能。</p>
    <h3>同一自由能如何导出二维图案？</h3>
    <div class="equation">F/Ω = ⟨ g(c)/Ω + κ |∇c|²/2 ⟩<br>μ = g′(c)/Ω − κ∇²c<br>∂c/∂τ = ∇·[4c(1−c) ∇μ]</div>
    <p>80 × 80 周期格点，格距为 1，κ = 0.52。每个面一次计算通量，在相邻单元中作等量反向更新。数值步越界或自由能上升超过容差时，减半步长重试。图像显示采用固定色标，统计使用原始格点。</p>
    <p>两组初场共享随机扰动，液滴组加入平滑圆斑并校正平均组成。系统只在初始时加入随机扰动，后续无持续热噪声。此对照用于检验对有限初始扰动的敏感性，不能给出真实成核率、粒径或实验时间。</p>
    <p>“液滴大小”对照中，圆斑半径是初始化双曲正切函数的参数。用广度优先搜索，从中心格点向四邻延伸，统计在临界组成另一侧的连通域面积，跨边界也连通。这是一种形态指标。只有几格宽的小液滴受离散分辨率影响大，不能据此推断真实临界核半径。</p>
    <p>每次改变热力学条件都会回到第 0 步。打开页底的波长实验可以测量单个模式的初始增长率。每轮最多运行 ${maxSteps} 步。</p>
    <p class="small"><a target="_blank" rel="noreferrer" href="https://pages.nist.gov/pfhub/benchmarks/benchmark1.ipynb/">NIST PFHub 相场方程 ↗</a>　<a target="_blank" rel="noreferrer" href="https://ocw.mit.edu/courses/10-626-electrochemical-energy-systems-spring-2014/44f585f1fafca125ca338f3d72560a08_MIT10_626S14_S11lec38.pdf">MIT 线性稳定性分析 ↗</a></p>`;
  return {init,validate,summary,method,pause,dispose,snapshot:()=>structuredClone(state)};
})();
