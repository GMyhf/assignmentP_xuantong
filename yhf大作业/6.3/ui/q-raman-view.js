"use strict";
const QRamanView = (() => {
  const R=QRaman,N=QNuclear, {id,icon,fixed:f,options,table,dialog,escape}=UI;
  const colors={H2:Plot.lime,HD:Plot.blue,D2:Plot.teal};
  const {label,line,dot,ink,muted,peach,lime}=Plot;
  const band=s=>R.branchData(s.branch);
  const vib=s=>s.branch==="Q1";
  const peaks=s=>s.sample==="custom"?s.peaks:band(s).samples[s.sample].peaks;
  const current=s=>({branch:s.branch,sample:s.sample,peaks:[...s.peaks],chosen:s.chosen});
  function validateBand(s) {
    const branch=s.branch===undefined?"S0":s.branch;
    const {samples}=R.branchData(branch);
    if (![...Object.keys(samples),"custom"].includes(s.sample)) throw new Error("未知的拉曼样本。");
    const record={sample:s.sample,branch,peaks:s.sample==="custom"?R.validate(s.peaks,branch):[]};
    record.chosen=UI.requireRange(s.chosen,0,peaks(record).length-1,true);
    return record;
  }
  function swap(s) {
    const before=current(s);
    const backup=vib(s)?{branch:"S0",sample:"C",chosen:6,peaks:[]}:
      {branch:"Q1",sample:s.sample==="G"?"QG":"QHD",chosen:0,peaks:[]};
    Object.assign(s,s.otherBand||backup);
    s.otherBand=before;
  }
  const observed=s=>s.sample==="C"||s.sample==="G"?"合成":s.sample==="custom"?"输入":s.sample==="E"||s.sample==="F"?"随机":"实测";
  const absolute=(s,job)=>s.windowMode==="auto"?QPrecision.isTable(job.key):s.windowMode==="absolute";
  const fit=(s,job)=>R.identify(job.systems,peaks(s),s.tolerance,s.consistency,absolute(s,job),s.branch);
  const unit=(s,job)=>absolute(s,job)?" cm⁻¹":"%";
  const text=s=>s.sample==="custom"?"自定义样本":band(s).samples[s.sample].label;
  function validate(input,out) {
    Object.assign(out,validateBand(input));
    out.otherBand=input.otherBand==null?null:validateBand(input.otherBand);
    if (out.otherBand?.branch===out.branch) throw new Error("两份峰表需要对应不同的拉曼支。");
    if (typeof input.consistency!=="boolean") throw new Error("无效的相对偏差复核选项。");
    out.windowMode=input.windowMode===undefined?"relative":input.windowMode;
    if (!["auto","relative","absolute"].includes(out.windowMode)) throw new Error("未知的容差单位。");
    Object.assign(out,{tolerance:UI.requireRange(input.tolerance,.25,5),consistency:input.consistency});

  }
  function controls(s,job) {
    const samples=Object.entries(band(s).samples).map(([k,v])=>[k,v.label]);
    if (s.sample==="custom") samples.push(["custom","自定义样本"]);
    return `<div class="card-heading"><h2>拉曼鉴谱</h2><button class="text-button" id="q-reset">${icon("undo",14)}复位</button></div>
      ${UI.tabs("q-branch",[["S0","S₀ · 转动"],["Q1","Q₁ · 振动"]],s.branch)}
      <div class="q-source"><select aria-label="待识别拉曼样本" id="q-sample">${options(samples,s.sample)}</select>
      <button class="light" id="q-edit">${icon("upload",15)}输入峰位</button></div>
      <div class="q-slider q-window"><select id="q-unit" aria-label="匹配容差模式">${options([
        ["auto","自动 · "+(absolute(s,job)?"绝对容差":"相对容差")],["absolute","绝对容差 · cm⁻¹"],["relative","相对容差 · %"]],s.windowMode)}</select>
        <output id="q-tolerance-num" for="q-tolerance"></output>
        <input aria-label="匹配容差" id="q-tolerance" type="range" min=".25" max="5" step=".25" value="${s.tolerance}"></div>
      <label class="form-field">检查一条观测峰<select id="q-chosen">${options(peaks(s).map((v,i)=>[i,(i+1)+"   ·   "+f(v,3)+" cm⁻¹"]),s.chosen)}</select></label>
      <label class="q-consistency"><input type="checkbox" id="q-consistency" ${s.consistency?"checked":""}>复核相对偏差的一致性</label>
      <div class="q-insight" id="q-insight"></div>
      <p id="q-assignment" class="q-info"></p>
      <div class="q-buttons"><button class="light" id="q-delete-peak" ${peaks(s).length===1?"disabled":""}>移除此峰</button>
      <button class="primary" id="q-reveal">依据与来源</button></div>
      <div class="q-buttons q-links"><button ${vib(s)?"hidden":""} id="q-trials" class="text-button">现场盲测 ${icon("arrow",14)}</button>
      <button ${vib(s)?"":"hidden"} id="q-band-g" class="text-button">对照 G 补测 ${icon("arrow",14)}</button>
      <button id="q-next" class="text-button">回到电子云 ${icon("arrow",14)}</button></div>`;
  }
  function edit(s,load) {
    const pane=dialog("输入拉曼峰位",`<p>使用 ${vib(s)?"v = 0 → 1 振动 Q₁ 支":"v = 0 纯转动 S₀ 支"}，J = 0 至 5。输入 1 至 30 个位移，范围 ${band(s).lo} 至 ${band(s).hi} cm⁻¹。每行一个数，也可用空格或逗号分开。</p>
      <label class="form-field">位移 / cm⁻¹<textarea id="q-raw" rows="7" maxlength="8192">${peaks(s).join("\n")}</textarea></label>
      <label class="form-field">也可导入单列 CSV 或文本文件<input type="file" accept=".txt,.csv" id="q-file"></label>
      <p class="bad" id="q-error" role="alert" hidden></p>
      <div class="dialog-actions"><button id="q-download-peaks" class="light">${icon("download",15)}导出峰表</button>
        <button class="primary" id="q-fit">开始鉴谱</button></div>`);
    const fail=err=>{id("q-error").hidden=false;id("q-error").textContent=err.message;};
    id("q-file").onchange=async e=>{
      const file=e.target.files[0];
      if (!file) return;
      const input=id("q-raw");
      try {
        if (file.size>8192) throw new Error("请使用小于 8 KB 的单列峰表。");
        const content=await file.text();
        if (!input.isConnected || !pane.contains(input)) return;
        input.value=R.parse(content,s.branch).join("\n");id("q-error").hidden=true;
      } catch (err) {if(input.isConnected) fail(err);}
    };
    id("q-fit").onclick=()=>{
      try {
        const values=R.parse(id("q-raw").value,s.branch);
        id("modal").close();load(values);
      } catch (err) {fail(err);}
    };
    id("q-download-peaks").onclick=()=>{
      try {
        const data=R.parse(id("q-raw").value,s.branch);
        UI.download("raman-peaks.csv","shift_cm-1\r\n"+data.join("\r\n")+"\r\n","text/csv;charset=utf-8");
      } catch (err) {fail(err);}
    };
  }
  function explain(s,result) {
    const source={
      A:"样本 A 是 H₂ 的四条实测 S 支位移，来自表 I。",
      B:"样本 B 是 D₂ 的六条实测 S 支位移，来自表 II。",
      C:"样本 C 取样本 A 的四条 H₂ 峰和样本 B 中四条 D₂ 峰，去掉 D₂ 的 S(2) 和 S(5)，再加入 703.200 cm⁻¹ 的人为杂峰。它是用于测试的合成峰表。",
      D:"样本 D 只保留样本 A 的第一条峰。按约定，一个峰不足以认定成分。",
      E:"这六个数来自均匀随机分布。使用 6-31G(d,p) 和 2.5% 相对容差，关闭相对偏差复核会误判，打开后将拒绝给出成分。",
      F:"这六个数也来自均匀随机分布。6-31G(d,p) 在 2.5% 相对容差下即使开启复核也会误报。切换到 ECG + 核修正和 2.5 cm⁻¹ 绝对容差，可以看到结果改变。",
      G:"合成源含 H₂ 和 D₂。随机删峰碰巧删去了全部 H₂ 峰，只剩六条带扰动的 D₂ 峰和一条杂峰。现存证据无法区分混合源与单一 D₂ 源。",
      QH:"样本 H 是 H₂ 的四条 Q₁ 实测位移，来自表 I。",
      QHD:"样本 I 是 HD 的四条 Q₁ 实测位移，来自表 IV。",
      QD:"样本 J 是 D₂ 的四条 Q₁ 实测位移，来自表 II。",
      QG:"把 H₂ 和 D₂ 各四条 Q₁ 实测位移合并，模拟对照 G 在另一段光谱的补测。两个波段来自不同构造过程，不能当作同一瓶气体的实测结果。",
      QM:"把 H₂、HD、D₂ 各四条 Q₁ 实测位移合并得到的十二峰模拟混谱。",
      custom:"当前峰表来自手动编辑或文件导入，成分未知。"
    };
    dialog("如何从峰位判断成分",`<p class="note">${source[s.sample]}</p>
      <h3>先预测峰位，再与输入匹配</h3>
      <p>按当前选择的势能模型加 J(J+1)/(2μR²)，${vib(s)?"对 J = 0 至 5，取相同 J 下 v = 0 到 1 的能量差，得到各分子 6 条 Q₁ 位移。":"对 J = 0 至 7 求最低振动态。取 J → J + 2 的能量差，得到各分子 6 条 S₀ 位移。"}没有用实测峰位拟合势能。</p>
      <p>枚举三个分子的全部八种子集，包括空模型。每个子集按位移排序，用动态规划在“配对、漏掉理论峰、跳过观测峰”三种操作之间选总代价最小的路径，保证一个峰只用一次。</p>
      <p>配对代价为 [(观测 − 预测) / 窗宽]²。${result.absolute?"当前窗宽固定为 "+f(s.tolerance,2)+" cm⁻¹。":"当前窗宽为观测位移的 "+f(s.tolerance,2)+"%。"}超出窗宽不配对。每漏一个理论峰加 0.08，每跳过一个观测峰加 1，每多一个分子种类加 0.6。</p>
      <p>每种成分至少要有两峰支持，总覆盖率须达到 60%，最优代价须比次优低至少 0.25。这些是可复查的教学判据，不代表统计置信水平。只处理峰位，不估计含量，也没有校准仪器。</p>
      <p>同一势能曲线的键长偏差往往会让多条转动位移同向偏移。开启复核时，若所配峰位的相对残差总体标准差超过 0.75 个百分点，则保留连线供检查并拒绝给出成分。本次标准差为 ${result.scatter===null?"未定义":f(100*result.scatter,3)+" 个百分点"}。</p>
      <p>自动模式下，FCI 使用相对容差，以容纳系统性的转动常数偏差。ECG 使用绝对容差，与本项目的加性模拟噪声相对应。可手动固定单位，分别检验模型和窗宽的作用。</p>
      <h3>本次判断</h3><p>${result.reason||("模型给出的组合为 "+R.name(result.best.species)+"。")} 当前匹配 ${result.best.pairs.length} / ${result.obs.length}，与次优的代价差为 ${f(result.margin,3)}。</p>
      <p class="muted">Q₁ 实测值取自 <a href="https://escholarship.org/content/qt517011q3/qt517011q3_noSplash_da52df8e5a86803e35e8eb2135462cd4.pdf#page=29" target="_blank" rel="noreferrer">Veirs 与 Rosenblatt 表 I、II、IV ↗</a> 中各自的前四行。S₀ 实测数据取自 <a href="https://doi.org/10.1364/AO.25.000284" target="_blank" rel="noreferrer">Jennings、Weber 和 Brault，1986 ↗</a>。容差应包含基组带来的偏差。原论文给出的测量不确定度远小于本模型的典型偏差。</p>`,true);
  }
  function bind(s,job,mount,draw) {
    function load(values) {s.sample="custom";s.peaks=values;s.chosen=0;mount();}
    UI.bindTabs("q-branch",key=>{if(key!==s.branch) {swap(s);mount();}});
    id("q-band-g").onclick=()=>{
      s.sample="QG";s.peaks=[];s.chosen=0;mount();
    };
    id("q-sample").onchange=e=>{s.sample=e.target.value;s.chosen=0;s.peaks=[];mount();};
    id("q-edit").onclick=()=>edit(s,load);
    id("q-unit").onchange=e=>{s.windowMode=e.target.value;draw();};
    id("q-tolerance").oninput=e=>{s.tolerance=Number(e.target.value);UI.sliderFill(e.target);draw();};
    id("q-chosen").onchange=e=>{s.chosen=Number(e.target.value);draw();};
    id("q-delete-peak").onclick=()=>load(peaks(s).filter((_,i)=>i!==s.chosen));
    id("q-consistency").onchange=e=>{s.consistency=e.target.checked;draw();};
    id("q-trials").onclick=()=>QTrials.open({key:job.key,systems:job.systems,
      tolerance:s.tolerance,consistency:s.consistency,absolute:absolute(s,job)},load);
    id("q-reveal").onclick=()=>explain(s,fit(s,job));
  }

  function plot(el,s,result,pick) {
    const g=Plot.graph(el,{x:[100,1600],y:[-.26,3.27],xlabel:"拉曼位移 / cm⁻¹",ylabel:"转动 S 支",
      yTicks:[0,1,2,3],left:44,right:15,top:34,bottom:43,
      yFormat:y=>["D₂","HD","H₂",observed(s)][y]});
    const row=id=>2-N.isotopologues.indexOf(id);
    const best=result.best;
    let svg="";
    for (const p of best.pairs) {
      const h=p.index===s.chosen;
      const x=g.px(p.obs), y=g.py(3)+12, xx=g.px(p.shift), yy=g.py(row(p.id))-13;
      const color=colors[p.id];
      svg+=`<path d="M${x} ${y} C ${x} ${(y+yy)/2} ${xx} ${(y+yy)/2} ${xx} ${yy}" stroke="${color}" stroke-width="${h?2.4:1.3}" fill="none" stroke-opacity="${h?1:.58}" stroke-dasharray="${h?"":"3 4"}"/>`;
    }
    for (const p of result.all) {
      const matched=best.pairs.find(x=>p.id===x.id&&p.j===x.j);
      const x=g.px(p.shift),y=g.py(row(p.id)),color=matched?colors[p.id]:"#7588a3";
      svg+=line(x,y-13,x,y+3,color,matched?3:1.7);
      if (g.w>470 || matched) svg+=label(x,y+18,g.w<470?p.j:"S("+p.j+")",color);
    }
    result.obs.forEach((val,i)=>{
      const p=best.pairs.find(r=>r.index===i), x=g.px(val),y=g.py(3);
      const color=p?colors[p.id]:peach;
      svg+=line(x,y-8,x,y+15,color,i===s.chosen?4:2.3);
      if (i===s.chosen) svg+=dot(x,y,color,5,ink,1.4);
    });
    const cursor=g.px(result.obs[s.chosen]);
    const tx=Math.max(127,Math.min(g.r-29,cursor));
    svg+=line(cursor,g.py(3)-12,tx,22,muted,1)+label(tx,15,f(result.obs[s.chosen],3),ink,"middle",12,650);
    g.draw(svg,"比较输入峰与三种分子的预测转动拉曼位移，连线为动态规划得到的一对一指认");
    g.pick(shift=>{
      const near=result.obs.reduce((k,v,i)=>Math.abs(v-shift)<Math.abs(result.obs[k]-shift)?i:k,0);
      pick(near);
    });
  }
  function assignment(result,i) {
    const p=result.best.pairs.find(x=>x.index===i);
    return p?[f(p.obs,3),N.isotopes[p.id].label+" "+R.branchData(result.branch).symbol+"("+p.j+")",f(p.shift,3),QPanels.sign(p.diff,3)]:
      [f(result.obs[i],3),"未配对","—","—"];
  }
  function draw(s,job,drawAgain) {
    const result=fit(s,job);
    const {best,accepted}=result;
    id("q-tolerance-num").textContent=f(s.tolerance,2)+unit(s,job);
    id("q-chosen").value=s.chosen;
    id("q-legend").innerHTML=Plot.key(Plot.lime,"H₂")+Plot.key(Plot.blue,"HD")+Plot.key(Plot.teal,"D₂")+
      Plot.key(peach,"未配对","solid")+Plot.key("#7588a3","其余预测");
    (vib(s)?QBand.plot:plot)(id("q-plot"),s,result,i=>{s.chosen=i;drawAgain();},colors);
    const [,name,value,diff]=assignment(result,s.chosen);
    const negative=s.sample==="E"||s.sample==="F";
    const error=s.sample==="G"&&accepted?"H₂ 峰已全部缺失。切到 Q₁ 支，选择“对照 G 补测”再检查一次。":
      s.sample==="QG"&&accepted?"另一段谱可以提供补充证据。这张峰表由两种纯气体的实测峰合成。":negative && accepted?"该组只有随机峰，当前模型给出了假阳性。请用另一种证据复核。":"";
    id("q-insight").innerHTML=`<h3>${accepted?"候选组合 · "+R.name(best.species):"证据不足"}</h3><p>${error||result.reason||
      "模型保留 "+best.pairs.length+" 条指认，跳过 "+best.unmatched.length+" 个观测峰。切换势能和容差可检查结论是否稳定。"}</p>`;
    id("q-assignment").textContent=value==="—"?"选中的峰没有配对，可能是杂峰，也可能超出当前的预测误差范围。":
      "当前峰对应 "+name+"，计算值 "+value+" cm⁻¹，观测减计算为 "+diff+" cm⁻¹。";
    id("readouts").innerHTML=UI.readout("匹配峰数",best.pairs.length+" / "+result.obs.length)+
      UI.readout("匹配 RMSE",best.rmse===null?"—":f(best.rmse,2),"cm⁻¹")+UI.readout("与次优代价差",f(result.margin,3));
    id("q-findings").innerHTML=`<div class="card-heading"><h2>观测峰逐条指认</h2><span class="pill">${text(s)}</span></div>
      ${table(["观测","指认","计算","观测 − 计算"],result.obs.map((_,i)=>assignment(result,i)),"q-table q-scrolled")}
      <p class="q-foot">单位为 cm⁻¹。${vib(s)?"Q(J) 表示 J 不变，v 从 0 到 1。三段横轴分别标尺，未配对峰只按最近谱区显示。":"S(J) 表示在 v = 0 内从 J 跃迁到 J + 2。"}线高只标记位置。</p>`;
    id("q-audit").innerHTML=`<div class="card-heading"><h2>八种组合的代价</h2><span class="pill">越小越好</span></div>
      ${table(["候选","匹配","未配对","总代价"],result.models.map(m=>[
        R.name(m.species),m.pairs.length,m.unmatched.length,f(m.score,3)]),"q-table")}
      <p class="q-foot">比较时同时计入配对残差、漏峰、杂峰和成分数量。空模型允许全部峰都无法指认。分数只用于这个教学模型内的排序。</p>`;
  }
function inspect(s,job) {
    const result=fit(s,job), obs=result.obs;
    dialog("峰位匹配的动态规划",`<p>格子 D(i, j) 存放前 i 个观测峰与前 j 个预测峰的最低配对代价。选中方格查看三个候选操作，沿绿色路径回放全局最优解。</p>
      <div class="q-dp-toolbar"><select aria-label="查看候选组合的最优路径" id="q-dp-model">${options(result.models.map((m,i)=>[i,R.name(m.species)]),0)}</select>
      <button class="light" id="q-dp-prev">${icon("prev",14)}上一步</button><button class="light" id="q-dp-next">下一步${icon("next",14)}</button></div>
      <div class="scroll-table" id="q-dp-grid"></div><div class="note" id="q-dp-read"></div><p id="q-dp-score" class="muted"></p>`,true);
    const grid=id("q-dp-grid");
    function renderGrid() {
      const model=result.models[Number(id("q-dp-model").value)];
      const lines=result.all.filter(l=>model.species.includes(l.id)), tau=result.window;
      const {trace:{dp,width,back,path},cost}=R.align(obs,lines,tau,true,result.absolute);
      const cells=new Set([0,...path.map(p=>p.i*width+p.j)]);
      const ordered=[...cells], max=ordered.length-1;
      const rows=[];
      for(let i=0;i<=obs.length;i++) {
        const row=["<b>"+i+"</b>"];
        for(let j=0;j<=lines.length;j++) {
          const k=i*width+j;
          row.push(`<button type="button" data-dpcell="${k}" class="${cells.has(k)?"q-onpath":""}" aria-label="第 ${i} 行，第 ${j} 列">${f(dp[k],2)}</button>`);
        }
        rows.push(row);
      }
      grid.innerHTML=table(["i / j",...Array.from({length:width},(_,i)=>i)],rows,"q-dp-table");
      const node=grid.querySelector(".q-dp-table");
      let pos=max;
      function select(k) {
        const i=Math.floor(k/width),j=k%width, action=back[k];
        const index=ordered.indexOf(k);
        if(index>=0) pos=index;
        for(const b of node.querySelectorAll("button")) b.setAttribute("aria-pressed",String(Number(b.dataset.dpcell)===k));
        const b=node.querySelector(`[data-dpcell="${k}"]`);
        const rect=b.getBoundingClientRect(), box=node.getBoundingClientRect();
        if (rect.left<box.left || rect.right>box.right) node.scrollLeft+=rect.left-box.left-box.width/2;
        if (rect.top<box.top+31 || rect.bottom>box.bottom) node.scrollTop+=rect.top-box.top-box.height/2;
        const pair=lines[j-1], loss=i&&j?R.loss(obs[i-1],pair.shift,tau,result.absolute):Infinity;
        const choices=[i?dp[k-width]+1:Infinity,j?dp[k-1]+.08:Infinity,
          Number.isFinite(loss)?dp[k-width-1]+loss:Infinity];
        const describe=(v,index)=>`<span class="${index+1===action?"q-optimal":""}">${["跳过观测","漏掉预测","一对一配对"][index]} ${Number.isFinite(v)?f(v,4):"不可选"}</span>`;
        id("q-dp-read").innerHTML=`<b>D(${i}, ${j}) = ${f(dp[k],5)}　${index<0?"路径之外":"第 "+index+" / "+max+" 步"}</b>
          <p>观测 ${i?f(obs[i-1],3):"空"} · 预测 ${j?N.isotopes[pair.id].label+" "+band(s).symbol+"("+pair.j+")　"+f(pair.shift,3):"空"}　cm⁻¹</p>
          <div class="q-dp-choices">${choices.map(describe).join("")}</div>`;
        id("q-dp-prev").disabled=pos===0;
        id("q-dp-next").disabled=pos===max;
      }
      id("q-dp-prev").onclick=()=>select(ordered[Math.max(0,pos-1)]);
      id("q-dp-next").onclick=()=>select(ordered[Math.min(max,pos+1)]);
      node.onclick=e=>{const el=e.target.closest("[data-dpcell]");if(el)select(Number(el.dataset.dpcell));};
      id("q-dp-score").textContent="末格 "+f(cost,4)+" 加上 "+model.species.length+" 种成分的惩罚 "+f(model.species.length*.6,2)+"，总代价为 "+f(model.score,4)+"。";
      select(ordered[max]);
    }
    id("q-dp-model").onchange=renderGrid;
    renderGrid();
  }

  function summary(s,job) {
    const r=fit(s,job);
    return {title:"量子化学 · "+band(s).label+" 拉曼鉴谱",headline:text(s)+" · "+(r.accepted?R.name(r.best.species):"证据不足"),
      result:r.reason||("匹配 "+r.best.pairs.length+" 个峰，未配对 "+r.best.unmatched.length+" 个峰。"),
      facts:[["势能模型",QPanels.basisName(job.key)],["样本",text(s)],["容差",f(s.tolerance,2)+unit(s,job)],["峰位 / cm⁻¹",r.obs.join(", ")],
        ["判断",r.accepted?R.name(r.best.species):"证据不足"],["偏差复核",s.consistency?"开":"关"],
        ["相对残差标准差",r.scatter===null?"无":UI.pct(r.scatter,4)],["代价差",f(r.margin,5)]]};
  }
  function exportRows(s,job) {
    const result=fit(s,job);
    return QExport.csv(["model","branch","sample","accepted","tolerance","unit","consistency","observed_cm-1","species","J","predicted_cm-1","observed_minus_calc_cm-1"],
      result.obs.map((v,i)=>{
        const p=result.best.pairs.find(x=>x.index===i);
        return [job.key,s.branch,s.sample,result.accepted,s.tolerance,result.absolute?"cm-1":"%",s.consistency,v,p?.id||"",p?.j??"",p?.shift??"",p?.diff??""];
      }));
  }
  return {validate,controls,bind,draw,inspect,summary,exportRows};
})();
