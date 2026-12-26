"use strict";

const SpectroscopyLab = (() => {
  const {id, fixed, icon, options, escape, readout, clamp} = UI;
  const S = Spectroscopy;
  const layouts = [["models","碳骨架"],["table","证据表"],["reference","文献碳谱"]];
  const presets = {
    seven:["七碳 · 同峰数之谜",7,3,1,2,1],
    six:["六碳 · 四组信号",6,4,null,null,null],
    weak:["六碳 · 漏检季碳",6,3,null,null,null,true],
    eight:["八碳 · 寻找相邻碳",8,7,2,5,2],
    conflict:["六碳 · 证据冲突",6,3,1,1,2],
    ten:["十碳 · 全部骨架",10,null,null,null,null]
  };
  const counts = {peaks:"¹³C 总峰数",dept90:"DEPT-90",positive:"135° 正峰",negative:"135° 负峰"};
  const alphabet = i=>String.fromCharCode(65+i);
  const sub = n=>[...String(n)].map(i=>"₀₁₂₃₄₅₆₇₈₉"[i]).join("");
  const formula = n=>"C"+sub(n)+"H"+sub(2*n+2);
  const library = new Map();
  const candidates = n=>{
    if (!library.has(n)) library.set(n,S.generateCandidates(n));
    return library.get(n);
  };
  const fragmentKeys = n=>[...new Set(candidates(n).flatMap(c=>[...c.fragments.keys()]))]
    .sort((a,b)=>a.length-b.length||a.localeCompare(b));
  const label = k=>counts[k]||S.fragmentLabel(k);
  let state, result, experiments, tree, choices, suggested;
  let mounted=[], cleanup=null;
  function preset(key) {
    const [,n,peaks,dept90,positive,negative,weak=false] = presets[key];
    return {key,n,peaks,dept90,positive,negative,allowMissingQuaternary:weak,links:{},
      view:"models",offset:0,reference:6,solvent:"thf",signal:1,fragment:""};
  }
  function validate(s) {
    if (!s || !(Object.hasOwn(presets,s.key)||s.key==="custom") || !layouts.some(x=>x[0]===s.view) ||
        ![5,6].includes(s.reference) || !["thf","chloroform"].includes(s.solvent) ||
        typeof s.allowMissingQuaternary!=="boolean" || !s.links || Array.isArray(s.links) ||
        typeof s.links!=="object") throw Error("谱学记录无效。");
    const n=UI.requireRange(s.n,4,10,true);
    const out={key:s.key,n,view:s.view,offset:UI.requireRange(s.offset,0,74,true),reference:s.reference,
      solvent:s.solvent,signal:UI.requireRange(s.signal,0,2,true),links:{},allowMissingQuaternary:s.allowMissingQuaternary};
    for (const key in counts) out[key]=s[key]===null ? null : UI.requireRange(s[key],0,n,true);
    const keys=fragmentKeys(n);
    for (const [key,v] of Object.entries(s.links)) {
      if (!keys.includes(key)||typeof v!=="boolean") throw Error("连接证据无效。");
      out.links[key]=v;
    }
    out.fragment=keys.includes(s.fragment)?s.fragment:"";
    return out;
  }
  function dispose() {
    mounted.forEach(item=>item.dispose());
    mounted=[];
    cleanup?.(); cleanup=null;
  }
  function caseMenu() {
    const list=Object.entries(presets).map(([k,v])=>[k,v[0]]);
    if (state.key==="custom") list.push(["custom","自定义证据"]);
    UI.cases(list,state.key,k=> { if (k!=="custom") init(preset(k)); });
  }
  function init(saved) {
    dispose();
    state=saved?validate(saved):preset("seven");
    UI.title("碳谱与结构推断","两种烷烃给出相同的碳谱和 DEPT 峰数。再确认哪条碳碳连接，才能区分它们？");
    caseMenu();
    id("actions").innerHTML=`<button id="start-interview" class="light">${icon("flask",16)}盲样挑战</button>
      <button id="spectra-csv" class="light">${icon("download",16)}导出候选</button>`;
    id("start-interview").onclick=unknownDialog;
    id("spectra-csv").onclick=exportTable;
    id("work").innerHTML=`
      <div class="grid-main spectral-grid">
        ${UI.stage(layouts,state.view)}
        <section class="card side evidence" id="evidence-panel">
          <header class="card-heading"><h2>${icon("filter",19)}筛选证据</h2>
            <button id="clear" class="text-button">${icon("undo",15)}清空条件</button></header>
          <label class="form-field inline-field">烷烃分子式<select id="carbon-number">
            ${options([4,5,6,7,8,9,10].map(n=>[n,formula(n)]),state.n)}</select></label>
          <div class="pair" id="peak-counts"></div>
          <label class="check-line"><input id="weak-carbon" type="checkbox" ${state.allowMissingQuaternary?"checked":""}>允许宽带碳谱漏检一组季碳信号</label>
          <div id="connections"></div>
          <div id="query"></div>
        </section>
        <section class="card side" id="reference-info" hidden></section>
      </div>
      <div class="grid-lower" id="spectral-analysis">
        <section class="card" id="decision"></section>
        <section class="card" id="reason"></section>
      </div>`;
    id("clear").onclick=()=>changeFormula(state.n);
    id("carbon-number").onchange=e=>changeFormula(Number(e.target.value));
    id("weak-carbon").onchange=e=>{state.allowMissingQuaternary=e.target.checked;changed();};
    UI.bindTabs("views",v=>{state.view=v;paintStage();});
    UI.zoom(()=>mounted.forEach(m=>m.render()));
    renderCounts();
    calculate();
  }
  function renderCounts() {
    const values=[["","未测"],...Array.from({length:state.n+1},(_,i)=>[i,i+" 个"])];
    id("peak-counts").innerHTML=Object.entries(counts).map(([key,text])=>
      `<label class="form-field">${text}<select id="ev-${key}">${options(values,state[key]??"")}</select></label>`).join("");
    for (const key in counts) id("ev-"+key).onchange=e=>{
      state[key]=e.target.value===""?null:Number(e.target.value);
      changed();
    };
  }
  function changeFormula(n) {
    const {reference,solvent,signal}=state;
    init({...preset("ten"),key:"custom",n,reference,solvent,signal});
  }
  function changed() {
    state.key="custom";
    state.offset=0; state.fragment="";
    if (state.view==="reference") state.view="models";
    caseMenu(); calculate();
  }
  function calculate() {
    result=S.diagnose(candidates(state.n),state);
    experiments=S.nextExperiments(result.matches,state);
    tree=S.decisionTree(result.matches);
    choices=S.bestFragments(result.matches);
    suggested=tree?.key || choices[0]?.key;
    if (!state.fragment || !choices.some(f=>f.key===state.fragment)) state.fragment=suggested||"";
    state.offset=clamp(state.offset,0,Math.max(0,Math.floor((result.matches.length-1)/2)*2));
    paintStage(); paintQuery(); paintDecision(); paintReason();
  }
  function remove(keys) {
    for (const key of keys) {
      if (Object.hasOwn(counts,key)) state[key]=null;
      else delete state.links[key];
    }
    renderCounts(); changed();
  }
  function jumpTo(index) {
    state.view="models";
    state.offset=Math.floor(index/2)*2;
    paintStage();
    if (!id("zoom").open) id("stage").scrollIntoView({block:"nearest"});
  }
  function paintStage() {
    dispose();
    UI.setTab("views",state.view);
    const ref=state.view==="reference";
    id("reference-info").hidden=!ref;
    id("evidence-panel").hidden=ref;
    id("spectral-analysis").hidden=ref;
    id("spectra-csv").innerHTML=icon("download",16)+(ref?"导出峰位":"导出候选");
    id("question").textContent=ref?"换一种溶剂后，碳谱位移和等价碳分组分别发生了什么变化？":
      "两种烷烃给出相同的碳谱和 DEPT 峰数。再确认哪条碳碳连接，才能区分它们？";
    const {matches}=result;
    id("readouts").innerHTML=readout("生成骨架",result.rows.length,"种")+
      readout("满足证据",matches.length,"种")+
      readout("已排除",result.rows.length-matches.length,"种");
    if (state.view==="reference") { referenceStage();return; }
    if (state.view==="table") { tableStage();return; }
    if (!matches.length) {
      const repair=result.repairs[0];
      id("visual").innerHTML=`<div class="conflict-screen">${icon("filter",34)}
        <h2>没有同时满足所有读数的骨架</h2>
        <p>至少需要复核 ${repair.keys.length} 项证据。证据表标出了每个骨架与读数的冲突。</p>
        <button class="dark-outline" id="show-conflicts">查看冲突 ${icon("next",15)}</button></div>`;
      id("show-conflicts").onclick=()=>{state.view="table";paintStage();};
      return;
    }
    const windowItems=matches.slice(state.offset,state.offset+2);
    const colorLegend=S.carbonTypes.slice(1).map((v,i)=>Plot.key(Molecule.colors[i+1],v==="C"?"季碳":v,"solid")).join("");
    const pager=matches.length>2?`<div class="model-pages">
        <button id="prev-model" class="square" aria-label="上一组" ${state.offset===0?"disabled":""}>${icon("prev",16)}</button>
        <span>${Math.floor(state.offset/2)+1} / ${Math.ceil(matches.length/2)}</span>
        <button id="next-model" class="square" aria-label="下一组" ${state.offset+2>=matches.length?"disabled":""}>${icon("next",16)}</button></div>`:"";
    id("visual").innerHTML=`<div class="between model-toolbar"><div class="legend">${colorLegend}</div>${pager}</div>
      <div class="models ${windowItems.length===1?"single-model":""}">${windowItems.map((c,i)=>`
      <div class="model">
        <h3>${escape(c.name)}</h3>
        <canvas class="molecule" id="mol-${i}"></canvas>
        <div class="group-tags" id="groups-${i}">${c.groups.map((g,k)=>`<button data-g="${k}" aria-pressed="false"
          title="第 ${alphabet(k)} 组，${g.length} 个等价碳"><b style="color:${Molecule.colors[c.graph[g[0]].length]}">${alphabet(k)}</b>${S.carbonTypes[c.graph[g[0]].length]} × ${g.length}</button>`).join("")}</div>
        <p class="fragment-found" id="found-${i}"></p>
      </div>`).join("")}</div>
      <div class="between stage-hint"><span>${icon("move",15)} 拖动旋转，点字母选中等价碳。每个结构独立编号。</span>
        <button class="square" id="reset-angle" title="恢复视角" aria-label="恢复视角">${icon("undo",16)}</button></div>`;
    if (pager) {
      id("prev-model").onclick=()=>jumpTo(state.offset-2);
      id("next-model").onclick=()=>jumpTo(state.offset+2);
    }
    windowItems.forEach((c,i)=>{
      const buttons=id("groups-"+i).querySelectorAll("button");
      let active=null;
      const show=g=>{
        active=(g===active?null:g);
        buttons.forEach((b,k)=>b.setAttribute("aria-pressed",String(active===k)));
        const info=id("found-"+i);
        const frag=state.fragment || Object.keys(state.links).find(key=>state.links[key]);
        mounted[i].highlight(active,active===null?frag:null);
        if (active!==null) {
          const group=c.groups[active], atom=group[0];
          const neighbors=c.graph[atom].map(v=>S.carbonTypes[c.graph[v].length]);
          info.textContent=`${alphabet(active)} 组每个碳连接 ${neighbors.join("、")}`;
        } else if (frag) {
          const times=c.fragments.get(frag)?.length || 0;
          info.innerHTML=`<span class="${times?"has-path":""}">${times?"含有":"不含"} ${S.fragmentLabel(frag)}${times>1?" × "+times:""}</span>`;
        } else {
          info.textContent=c.peaks!==state.peaks && state.peaks!=null ? "须漏检一组季碳信号" : `理想 ¹³C 谱有 ${c.peaks} 组信号`;
        }
      };
      mounted.push(Molecule.mount(id("mol-"+i),c,show));
      buttons.forEach((b,k)=>b.onclick=()=>show(k));
      show(null);
    });
    id("reset-angle").onclick=()=>mounted.forEach(m=>m.reset());
  }

  function tableStage() {
    const {matches,rows}=result;
    const sorted=rows.slice().sort((a,b)=>a.conflicts.length-b.conflicts.length);
    id("visual").innerHTML=`<div class="dark-table">${UI.table(["碳骨架","¹³C","90°","135° +","135° −","核对结果"],sorted.map(({candidate:c,conflicts:f})=>{
      const index=matches.indexOf(c);
      const name=index>=0 ? `<button class="table-link" data-candidate="${index}">${escape(c.name)}</button>`:escape(c.name);
      const reason=f.length ? f.map(label).join("、")+" 不符" : (state.peaks!==null&&state.peaks!==c.peaks?"须漏检季碳":"满足");
      return [name,...Object.keys(counts).map(k=>f.includes(k)?`<b class="mismatch">${c[k]}</b>`:c[k]),
        `<span class="${f.length?"":"has-path"}">${reason}</span>`];
    }))}</div><p class="stage-hint">按冲突数排序。表中列出完整理想峰数，点选符合的名称可返回结构。</p>`;
    id("visual").querySelectorAll("[data-candidate]").forEach(b=>b.onclick=()=>jumpTo(Number(b.dataset.candidate)));
  }

  function referenceStage() {
    const n=state.reference, data=S.shifts[n][state.solvent];
    const c=candidates(n).find(o=>o.chain.length===n);
    const groups=data.map((_,i)=>c.groups.findIndex(g=>g.includes(c.chain[i])));
    const locs=groups.map(g=>c.groups[g].map(i=>c.chain.indexOf(i)+1).sort((a,b)=>a-b).map(i=>"C"+i).join("、"));
    const {thf,chloroform}=S.shifts[n];
    id("reference-info").innerHTML=`<header class="card-heading"><h2>${icon("wave",20)}文献峰位</h2>
        <span class="pill">${formula(n)}</span></header>
      <p>${c.name}的 ¹³C 化学位移 <span class="muted small">δ / ppm</span></p>
      ${UI.table(["碳位","THF-d₈","CDCl₃"],data.map((_,i)=>[`<button data-label="${i}" class="link">${locs[i]}</button>`,fixed(thf[i]),fixed(chloroform[i])]))}
      <div id="shift-diff" class="note"></div>
      <p class="small muted">数值来自 Fulmer 等 2010 年论文的表 2。两种溶剂中各有三组位移，这里只画出相应的碳谱峰位。<a target="_blank" rel="noreferrer" href="https://doi.org/10.1021/om100106e">查看原文 ↗</a></p>
      <button id="reference-start" class="primary full">用这 3 组信号开始新筛选</button>
      <button id="back-evidence" class="link">返回先前的筛选条件 ${icon("arrow",15)}</button>`;
    id("reference-start").onclick=()=>init({...preset("weak"),key:"custom",n,reference:n,solvent:state.solvent,
      signal:state.signal,allowMissingQuaternary:false});
    id("back-evidence").onclick=()=>{state.view="models";paintStage();};
    id("visual").innerHTML=`
      <div class="reference-tools">
        ${UI.tabs("reference-n",[["5","正戊烷"],["6","正己烷"]],String(n))}
        ${UI.tabs("solvent",[["thf","THF-d₈"],["chloroform","CDCl₃"]],state.solvent)}
      </div>
      <div class="reference-grid"><div class="chart" id="spectrum"></div>
        <div class="reference-mol"><canvas class="molecule" id="reference-model"></canvas>
          <p class="fragment-found" id="assignment"></p></div></div>
      <div class="group-tags shift-tags">${data.map((p,i)=>`<button data-peak="${i}">${alphabet(groups[i])}　${fixed(p)} ppm</button>`).join("")}</div>
      <p class="stage-hint">点选谱线或碳球，查看位移对应的碳原子。等高棒线仅标峰位，不代表峰强。</p>`;
    UI.bindTabs("reference-n",value=>{state.reference=Number(value);paintStage();});
    UI.bindTabs("solvent",value=>{state.solvent=value;paintStage();});
    const select=k=>{if (k>=0 && k<3) {state.signal=k;draw();}};
    const m=Molecule.mount(id("reference-model"),c,group=>select(groups.indexOf(group)));
    mounted.push(m);
    function draw() {
      const area=id("spectrum");
      if (!area) return;
      const graph=Plot.graph(area,{x:[40,8],y:[0,1.22],xlabel:"δ(¹³C) / ppm",ylabel:"宽带去耦 ¹³C",
        xTicks:[40,35,30,25,20,15,10],yTicks:[0],yFormat:()=>"",left:15,right:14});
      const {px,py,b}=graph;
      const art=data.map((p,i)=>{
        const selected=i===state.signal;
        const color=selected?Plot.lime:Plot.blue;
        return (selected ? `<rect x="${px(p)-13}" y="${py(1.04)}" width="26" height="${b-py(1.04)}" rx="5" fill="#c6f68513"/>`:"")+
          Plot.line(px(p),py(1),px(p),b,color,selected?3:1.8)+Plot.label(px(p),py(1)-12,fixed(p),color,"middle",12,600);
      }).join("");
      graph.draw(art,`${c.name}在 ${state.solvent==="thf"?"THF-d₈":"CDCl₃"} 中的碳谱文献峰位，${data.join("、")} ppm`);
      graph.pick(ppm=>{
        const best=data.reduce((a,p,i)=>Math.abs(p-ppm)<Math.abs(data[a]-ppm)?i:a,0);
        if (state.signal!==best) select(best);
      });
      const g=groups[state.signal], group=c.groups[g];
      m.highlight(g);
      const loc=locs[state.signal];
      const delta=thf[state.signal]-chloroform[state.signal];
      id("shift-diff").innerHTML=`<b>${loc}</b> 在 THF-d₈ 中的位移比在 CDCl₃ 中高 <b>${fixed(delta)} ppm</b>。两种溶剂下，该组均包含 ${group.length} 个碳。`;
      id("reference-info").querySelectorAll("tbody tr").forEach((el,i)=>el.classList.toggle("selected-peak",i===state.signal));
      const read=id("readouts").children[1]?.querySelector("strong");
      if (read) read.innerHTML=fixed(data[state.signal])+"<small> ppm</small>";
      id("assignment").textContent=`${loc}　${alphabet(g)} 组 · ${S.carbonTypes[c.graph[group[0]].length]}`;
      id("visual").querySelectorAll("[data-peak]").forEach((b,i)=>b.setAttribute("aria-pressed",String(i===state.signal)));
    }
    id("visual").querySelectorAll("[data-peak]").forEach((b,i)=>b.onclick=()=>select(i));
    id("reference-info").querySelectorAll("[data-label]").forEach((b,i)=>b.onclick=()=>select(i));
    cleanup=Plot.watch(id("spectrum"),draw);
    draw();
    id("readouts").innerHTML=readout("对照样品",c.name)+readout("选中峰位",fixed(data[state.signal]),"ppm")+
      readout("数据来源","表 2","Fulmer 等");

  }

  function paintQuery() {
    const entries=Object.entries(state.links);
    const el=id("connections");
    el.hidden=entries.length===0;
    el.innerHTML=entries.map(([k,v])=>
      `<button class="chip" data-remove="${k}" title="撤回这项证据">${v?"含":"不含"} ${S.fragmentLabel(k)} ${icon("x",13)}</button>`).join("");
    el.querySelectorAll("button").forEach(b=>b.onclick=()=>remove([b.dataset.remove]));
    const q=id("query");
    if (result.repairs.length) {
      q.innerHTML=`<h3>先复核冲突读数</h3>
        <p>下列任一方案都能恢复候选，撤回的证据最少。</p>
        ${result.repairs.map((r,i)=>`<button class="light" data-repair="${i}">撤回 ${r.keys.map(label).join("、")} · 剩 ${r.candidates.length} 种</button>`).join("")}`;
      q.querySelectorAll("[data-repair]").forEach(b=>b.onclick=()=>remove(result.repairs[b.dataset.repair].keys));
      return;
    }
    if (!choices.length) {
      q.innerHTML=`<div class="row"><span class="pill good">${result.matches.length===1?"模型内唯一":"片段已用尽"}</span></div>
        <h3>${escape(result.matches.map(c=>c.name).join("、"))}</h3>
        <p>${state.peaks!==null&&state.peaks!==result.matches[0].peaks?"这个结果依赖漏检一组季碳信号的假设。":"结论限于给定分子式的无环烷烃和理想碳环境模型。"}</p>
        <button class="link" id="review-table">查看所有排除依据 ${icon("arrow",15)}</button>`;
      id("review-table").onclick=()=>{state.view="table";paintStage();};
      return;
    }
    const choice=choices.find(f=>f.key===state.fragment);
    q.innerHTML=`<div class="between"><h3>加入连接证据</h3><span class="pill">${choice.key===suggested?"推荐片段":"自选片段"}</span></div>
      <select id="fragment" aria-label="要确认的碳链片段">${options(choices.map(f=>[f.key,S.fragmentLabel(f.key)+(f.key===suggested?"　推荐":"")]),choice.key)}</select>
      <div class="pair"><button class="primary" id="link-yes">有 · 剩 ${choice.yes} 种</button>
        <button class="light" id="link-no">无 · 剩 ${choice.no} 种</button></div>
      <p>两端方向等价。只有独立证据能排除该片段时才选“无”。</p>`;
    id("fragment").onchange=e=>{ state.fragment=e.target.value;state.view="models";paintQuery();paintStage(); };
    function answer(v) { state.links[state.fragment]=v;state.view="models";changed(); }
    id("link-yes").onclick=()=>answer(true);
    id("link-no").onclick=()=>answer(false);
  }
  function printTree(node) {
    if (!node.key) return `<span>${node.items.map(c=>escape(c.name)).join(" / ")}</span>`;
    return `<div class="tree-node"><strong>${S.fragmentLabel(node.key)} ？</strong>
      <div><span>有</span>${printTree(node.yes)}</div>
      <div><span>无</span>${printTree(node.no)}</div></div>`;
  }
  function paintDecision() {
    let advice="";
    if (!result.matches.length) {
      advice=`<p>找不到同时满足这些条件的碳树。先检查峰数、峰相位与季碳的可见性。</p>`;
    } else if (result.matches.length===1) {
      const single=result.matches[0];
      const keys=[...Object.keys(counts).filter(k=>state[k]!=null),...Object.keys(state.links)];
      const changes=keys.map(key=>{
        const without={...state,links:{...state.links}};
        if (Object.hasOwn(counts,key)) without[key]=null;
        else delete without.links[key];
        return [label(key),S.diagnose(candidates(state.n),without).matches.length];
      });
      advice=`<p class="note">${escape(single.name)} 满足全部条件。每次只撤回一项证据，观察哪些替代结构可能重新出现。</p>
        ${UI.table(["单独撤回","剩余候选"],changes.map(([k,n])=>[k,`${n} 种${n>1?'　<span class="pill warn">关键</span>':""}`]))}`;
    } else {
      const first=experiments[0];
      const text=first?
        `先做 <b>${experiments.map(a=>a.name).join(" 或 ")}</b>，最不利的读数组合也只剩 <b>${first.worst}</b> 种。`:
        "仅凭剩余的常规峰数读数，无法保证继续缩小候选范围。";
      const plan=tree?.key ? `对于这些候选，若每次能确认一条片段是否存在，最坏情况下 <b>${tree.depth} 问</b>就能区分。`:
        "当前按单次划分后最大候选数最少的规则推荐。缩小到 14 种以内可精确求解整棵决策树。";
      advice=`<p>${text}</p><p class="note">${plan}</p>
        ${tree?.key?`<details class="decision-path" ${result.matches.length<=3?"open":""}><summary>查看最少追问方案</summary>${printTree(tree)}</details>`:""}
        ${first?`<details class="decision-path"><summary>查看 ${first.name} 的预测分组</summary>
        ${UI.table(["读数","相容骨架数"],[...first.partitions.entries()])}</details>`:""}`;
    }
    id("decision").innerHTML=`<header class="card-heading"><h2>${icon("tip",19)}${result.matches.length===1?"哪条证据起了作用？":"下一步怎么测？"}</h2></header>
        <div class="analysis-copy">${advice}</div>`;
  }
  function paintReason() {
    const button="查看文献碳谱";
    id("reason").innerHTML=`<header class="card-heading"><h2>${icon("molecule",19)}从骨架读出信号</h2>
        <button class="link" id="to-reference">${button} ${icon("arrow",15)}</button></header>
      <div class="analysis-copy">
        <p>每个字母代表一组在图上等价的碳。比如 <b>A　CH₃ × 4</b> 表示四个甲基碳在模型中只贡献一组信号。</p>
        ${UI.table(["碳类型","¹³C","DEPT-90","DEPT-135"],[["CH₃","有","—","正"],["CH₂","有","—","负"],["CH","有","有","正"],["季碳","有","—","—"]])}
        <p class="muted small">球棍图仅示意碳骨架，省略氢。理想峰数按图对称性计算，未区分立体化学、意外重叠或动态效应。文献页另列正戊烷、正己烷的实测位移。<a target="_blank" rel="noreferrer" href="https://doi.org/10.1021/om100106e">Fulmer 等，表 2 ↗</a></p>
      </div>`;
    id("to-reference").onclick=()=>{
      state.view=state.view==="reference"?"models":"reference";
      paintStage();
      id("stage").scrollIntoView({block:"nearest"});
    };
  }

function unknownDialog() {
    let n=state.n, number=7, round=UnknownSample.make(candidates(n),number);
    let showTip=false;
    const draw=()=>{
      const {history,matches,available,paths,finished,tip,evidence,depth}=round.status();
      const last=history.at(-1);
      const results=history.slice().reverse().map((s,i)=>[history.length-i,s.name,s.answer,
        `${s.before} → ${s.after}${s.before===s.after?'　<span class="pill warn">未缩小</span>':""}`]);
      const line=last?`上一次确认了 <b>${last.name}　${last.answer}</b>。`:"当前只知道分子式。";
      const prompt=finished?`<div class="solved"><span class="pill good">已确定</span>
        <h2>${escape(matches[0].name)}</h2><p>共用 ${history.length} 项证据，其中 ${history.filter(h=>h.before===h.after).length} 项没有排除新的骨架。</p></div>`:
        `<div class="analysis-copy">
          <p>${line}请选择下一项证据，尽量少做无效测量。</p>
          ${available.length?`<div class="row">${available.map(e=>`<button class="light" data-assay="${e.key}">测 ${e.name}</button>`).join("")}</div>`:""}
          <div class="between unknown-query"><select id="ask-path" aria-label="选择要确认的片段">
            ${options(paths.slice().sort((a,b)=>a.key.length-b.key.length||a.key.localeCompare(b.key)).map(f=>[f.key,S.fragmentLabel(f.key)]),"")}</select>
            <button id="ask" class="primary">确认片段</button></div>
          <div><button class="link" id="interview-tip">${icon("tip",16)}${showTip?"收起提示":"看看哪一项最能缩小范围"}</button>
            ${showTip && tip?`<p class="note">若只考虑下一次，<b>${tip.name}</b> 是最稳妥的选项之一，最坏情况下剩下 ${tip.worst} 种。${depth?"若只允许询问片段，按最优策略最多再问 "+depth+" 次。":""}</p>`:""}</div>
        </div>`;
      const body=UI.dialog("盲样挑战",`<div class="between wrap-line">
          <div class="row unknown-input">
            <select id="blind-n" aria-label="盲样分子式">${options([4,5,6,7,8,9,10].map(v=>[v,formula(v)]),n)}</select>
            <label>样品编号 <input type="number" id="blind-seed" min="1" max="9999" step="1" value="${number}" required></label>
            <button class="light" id="draw-unknown">重新开题</button>
          </div>
          <span class="pill">${candidates(n).length} 种 → ${matches.length} 种</span></div>
          ${prompt}
          ${results.length?UI.table(["步骤","证据","结果","候选数"],results,"short"):""}
          ${!finished?`<details><summary>查看还符合的 ${matches.length} 种骨架</summary>
            <p class="unknown-names small muted">${matches.map(c=>escape(c.name)).join("、")}</p></details>`:""}
          <p class="small muted">同一分子式和编号会得到相同的模拟样品。假设宽带与 DEPT 峰完整，另可独立确认片段是否存在。一次 DEPT-135 同时得到正、负峰数。每项证据记一步，仅用于比较提问策略。</p>
          <div class="dialog-actions"><button id="next-unknown" class="light">换一份盲样</button>
          <button class="primary" id="use-unknown">${finished?"在工作台查看结构":"把当前证据带入工作台"} ${icon("arrow",15)}</button></div>`,true);
      function ask(key) {
        round.query(key);
        showTip=false;
        draw();
      }
      body.querySelectorAll("[data-assay]").forEach(b=>b.onclick=()=>ask(b.dataset.assay));
      if (!finished) {
        id("ask").onclick=()=>ask(id("ask-path").value);
        id("interview-tip").onclick=()=>{showTip=!showTip;draw();};
      }
      const reset=seed=>{
        number=seed;n=Number(id("blind-n").value);
        round=UnknownSample.make(candidates(n),number);
        showTip=false;draw();
      };
      id("draw-unknown").onclick=()=>{if (id("blind-seed").reportValidity()) reset(id("blind-seed").valueAsNumber);};
      id("next-unknown").onclick=()=>reset(number%9999+1);
      id("use-unknown").onclick=()=>{
        id("modal").close();
        init({...preset("ten"),key:"custom",n,...evidence});
        id("stage").scrollIntoView({block:"nearest"});
      };
    };
    draw();
  }

  function exportTable() {
    const quote=s=>'"'+String(s).replaceAll('"','""')+'"';
    if (state.view==="reference") {
      const n=state.reference;
      const v=S.shifts[n];
      const rows=[["chain_length","positions","THF-d8_ppm","CDCl3_ppm","DOI"], ...v.thf.map((value,i)=>[
        n,[...new Set([i+1,n-i])].join("/"),fixed(value),fixed(v.chloroform[i]),"10.1021/om100106e"
      ])];
      UI.download("C"+n+"-reference.csv",rows.map(r=>r.map(quote).join(",")).join("\r\n"),"text/csv;charset=utf-8");
      return;
    }
    const rows=[["分子式","名称或缩写","缩写结构式","碳谱组数","DEPT-90","DEPT-135正","DEPT-135负","冲突证据","2至4碳片段"],
      ...result.rows.map(({candidate:c,conflicts})=>[formula(state.n),c.name,c.formula,c.peaks,c.dept90,c.positive,c.negative,
        conflicts.map(label).join(" / ")||"无",[...c.fragments.keys()].sort().map(S.fragmentLabel).join(" / ")])];
    UI.download("C"+state.n+"-candidates.csv","\ufeff"+rows.map(r=>r.map(quote).join(",")).join("\r\n"),"text/csv;charset=utf-8");
  }
  function summary() {
    const count=result.matches.length;
    const ref=state.view==="reference";
    const facts=[["分子式",formula(state.n)],...Object.keys(counts).map(k=>[label(k),state[k]===null?"未测":String(state[k])]),
      ["允许漏检一组季碳",state.allowMissingQuaternary?"是":"否"],
      ...Object.entries(state.links).map(([k,v])=>[S.fragmentLabel(k),v?"含有":"不含"]),
      ["生成骨架",String(result.rows.length)],["剩余候选",String(count)],
      ["相容骨架",result.matches.map(c=>c.name).join("、")||"无"]];
    if (tree?.key) facts.push(["最坏情况下所需片段问题",String(tree.depth)]);
    if (suggested) facts.push(["推荐的下一条连接",S.fragmentLabel(suggested)]);
    if (ref) {
      const data=S.shifts[state.reference][state.solvent];
      const n=state.reference, name=n===5?"正戊烷":"正己烷", i=state.signal;
      const location=[...new Set([i+1,n-i])].map(v=>"C"+v).join("、");
      const difference=S.shifts[n].thf[i]-S.shifts[n].chloroform[i];
      facts.length=0;
      facts.push(["独立文献对照",formula(state.reference)+" · "+(state.solvent==="thf"?"THF-d₈":"CDCl₃")],
        ["峰位",data.map(p=>fixed(p)).join("、")+" ppm"],["选中位置",fixed(data[state.signal])+" ppm"],
        ["对应碳位",location],["THF-d₈ 相对 CDCl₃ 的位移差",fixed(difference)+" ppm"],
        ["数据来源","Fulmer 等，Organometallics (2010)，表 2，doi.org/10.1021/om100106e"]);
      return {title:name+" · 文献峰位",headline:location+" 对应 "+fixed(data[i])+" ppm",
        result:`两种溶剂下都有三组碳信号。选中的碳在 THF-d₈ 中比 CDCl₃ 中高 ${fixed(difference)} ppm，棒高仅作示意。`,facts};
    }
    return {title:formula(state.n)+" · 碳谱与结构推断",
      headline:`${result.rows.length} 种碳骨架中有 ${count} 种与给定证据相容`,
      result:!count?`至少复核 ${result.repairs[0].keys.length} 项约束才能恢复候选。`:
        (count===1 ? "模型内唯一候选为 "+result.matches[0].name+"。" : `可继续确认是否含有 ${S.fragmentLabel(suggested)} 片段。`)+
        "峰数基于拓扑等价，不含立体化学和峰重叠。",facts};
  }
  const method=`
    <h3>图的对称性决定了什么？</h3>
    <p>无环饱和烷烃的碳骨架是一棵最大度数为 4 的树。从单个碳开始，在每个未满价的碳上逐个增加叶子。取各节点作为根，递归给子树编码，排序后加一对括号。所有根编码中字典序最小的字符串为去重键。</p>
    <p>同一骨架中，两个节点的有根树编码相同，说明存在一个图自同构能把它们互换。按编码分组，得到拓扑碳环境。碳的度数决定它是 CH₃、CH₂、CH 还是季碳。</p>
    <h3>峰数相同仍然可以分辨结构</h3>
    <p>先按宽带碳谱与 DEPT 筛选。允许漏检时，有季碳的候选可对应两种宽带读数。DEPT-135 的正、负峰作为一次实验的联合结果。若都不符合，就枚举各骨架的冲突集，列出撤回项数最少的全部方案。</p>
    <p>额外的连接证据来自已独立确认的 2 至 4 碳路径。以各碳的度数为标签，正反序列视为同一片段。碳碳相关实验可以提供相邻信息，缺少交叉峰本身不足以排除一条连接。</p>
    <div class="equation">D(S) = 1 + min<sub>f</sub> max{ D(S 有 f), D(S 无 f) }</div>
    <p>候选不超过 14 种时，用位掩码表示集合、用记忆化搜索求最少追问的最坏深度。单个候选无需提问。这里假设每次都能准确回答一个片段问题，现实中的不同片段未必同样容易验证。</p>
    <h3>读图边界</h3>
    <p>选择“七碳 · 同峰数之谜”，比较两种结构中甲基的邻居。字母仅在各自结构内有效。球棍图采用四面体格点，角度可自由旋转，未经能量优化。拓扑分组可忽略非对映异位等效应，不能直接替代实测谱图。</p>
    <p class="small"><a target="_blank" rel="noreferrer" href="https://sites.duke.edu/nmrcenter/2023/01/05/distortionless-enhancement-by-polarization-transfer-dept/">DEPT 读谱 ↗</a>　<a target="_blank" rel="noreferrer" href="https://imserc.northwestern.edu/guide/eNMR/eNMR1D/inad1.html">INADEQUATE 连接信息 ↗</a>　<a target="_blank" rel="noreferrer" href="https://doi.org/10.1021/om100106e">文献峰位 ↗</a></p>`;
  return {init,validate,summary,method,snapshot:()=>structuredClone(state),dispose};
})();
