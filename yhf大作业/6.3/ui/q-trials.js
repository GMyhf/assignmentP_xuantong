"use strict";
const QTrials=(()=>{
  const {id,dialog,icon,table,fixed:f,download}=UI;
  const V=QValidation,R=QRaman;
  const label=mask=>mask?R.name(V.ids(mask)):"未指认";
  const truth=mask=>mask?label(mask):"纯随机峰";
  const modelName=m=>QPanels.basisName(m.key)+" · "+f(m.tolerance,2)+(m.absolute?" cm⁻¹":"%")+(m.consistency?"":" · 关闭复核");
  const parameters=[
    ["drop","漏峰比例 / %",0,100,1],["noise","随机扰动 / ±cm⁻¹",0,10,.25],
    ["offset","零点偏移 / cm⁻¹",-10,10,.25],["seed","随机种子",1,4294967295,1]
  ];
  function output(data,settings,models) {
    const cols=["id","seed","drop_pct","noise_halfwidth_cm-1","offset_cm-1","source","kept_H2","kept_HD","kept_D2",
      "peaks_cm-1","old_model","old_assignment","old_outcome","current_model","current_assignment","current_outcome"];
    return QExport.csv(cols,data.rows.map(c=>[
      c.number,settings.seed,settings.drop,settings.noise,settings.offset,truth(c.mask),...c.kept,c.peaks.join(" "),
      modelName(models[0]),label(c.old.mask),c.old.outcome,modelName(models[1]),label(c.now.mask),c.now.outcome
    ]));
  }
  function bars(t) {
    return `<div class="q-trial-bar" aria-hidden="true"><i style="width:${100*t.correct/700}%"></i><i style="width:${100*t.wrong/700}%"></i></div>`;
  }
  function results(data,settings,models,load) {
    const {a,b,both,rows}=data;
    const choices=[
      ["本次误判",x=>x.now.outcome==="wrong"],
      ["本次误报",x=>x.now.outcome==="falsePositive"],
      ["本次拒答",x=>x.now.outcome==="abstain"],
      ["新增正确",x=>x.now.outcome==="correct"&&x.old.outcome!=="correct"],
      ["原来正确",x=>x.old.outcome==="correct"&&x.now.outcome!=="correct"],
      ["旧版误报",x=>x.old.outcome==="falsePositive"],
      ["所有样本",()=>true]
    ].map(([name,fn])=>[name,rows.filter(fn)]).filter(([,items])=>items.length);
    const help=`700 组有目标成分的合成样本中，${both.newOnly} 组只有当前设置判断正确，${both.oldOnly} 组只有对照设置判断正确。${both.eitherHidden} 组至少一种成分的峰完全缺失。`;
    id("q-trial-report").innerHTML=`
      <div class="q-trial-cards">${[a,b].map((x,i)=>`<div>
        <small>${i?"当前":"对照"}　${modelName(models[i])}</small>
        <h3>${x.correct} / 700 <span>正确识别</span></h3>${bars(x)}
        <div class="q-trial-counts"><span>误判 ${x.wrong}</span><span>拒答 ${x.abstain}</span><span>随机误报 ${x.falsePositive} / 300</span></div></div>`).join("")}</div>
      <p>${help}</p>
      <div class="q-trial-pick"><select id="q-trial-filter" aria-label="按结果筛选">${UI.options(choices.map(([k,v],i)=>[i,k+" · "+v.length]),0)}</select>
        <button class="light" id="q-trial-prev" aria-label="上一个样本">${icon("prev",14)}</button>
        <span id="q-trial-page"></span><button class="light" id="q-trial-next" aria-label="下一个样本">${icon("next",14)}</button></div>
      <div class="q-trial-example" id="q-trial-example"></div>
      <div class="dialog-actions"><button id="q-trial-export" class="light">${icon("download",15)}导出全部 CSV</button>
      <button id="q-trial-use" class="primary">载入这组峰 ${icon("arrow",15)}</button></div>`;
    let index=0;
    function show() {
      const items=choices[Number(id("q-trial-filter").value)][1],c=items[index];
      id("q-trial-page").textContent=(index+1)+" / "+items.length;
      id("q-trial-prev").disabled=index===0;
      id("q-trial-next").disabled=index===items.length-1;
      id("q-trial-example").innerHTML=table(["编号","模拟来源","对照判断","当前判断"],[
        [c.number,truth(c.mask),label(c.old.mask),label(c.now.mask)]],"q-table")+
        `<p>${c.mask?"保留峰数　H₂ / HD / D₂ = "+c.kept.join(" / ")+"，另加 1 条杂峰。":"6 条独立随机峰。"}${V.hidden(c)?"有成分的峰已全部丢失。":""}</p>
        <p class="q-trial-peaks">${c.peaks.map(x=>f(x,3)).join("　")} cm⁻¹</p>`;
      id("q-trial-use").onclick=()=>{id("modal").close();load([...c.peaks]);};
    }
    id("q-trial-filter").onchange=()=>{index=0;show();};
    id("q-trial-prev").onclick=()=>{index--;show();};
    id("q-trial-next").onclick=()=>{index++;show();};
    id("q-trial-export").onclick=()=>download("raman-validation-"+settings.seed+".csv",output(data,settings,models),"text/csv;charset=utf-8");
    show();
  }
  function open(current,load) {
    const body=dialog("同一批峰，两种模型",`<p>每个组合生成 100 组峰，共 700 组。参考峰随机删除后加入均匀扰动和整体偏移，再加一条杂峰。另生成 300 组纯随机峰。识别器只接收峰位，按删峰前的成分评分。</p>
      <form id="q-trial-form"><div class="q-trial-inputs">${parameters.map(([k,label,lo,hi,step])=>`<label class="form-field">${label}
        <input id="q-trial-${k}" name="${k}" type="number" required min="${lo}" max="${hi}" step="${step}" value="${V.defaults[k]}"></label>`).join("")}</div>
      <div class="q-trial-go"><span class="muted" id="q-trial-progress" role="status"></span>
      <button type="submit" id="q-trial-run" class="primary">${icon("play",15)}重新模拟</button></div></form>
      <div id="q-trial-report"></div>
      <p class="muted">H₂ 与 D₂ 的中心峰来自 Jennings 等的实测表。HD 取自 <a href="https://cronfa.swan.ac.uk/Record/cronfa42680/Download/0042680-02082018162513.pdf#page=34" target="_blank" rel="noreferrer">独立理论计算 ↗</a>。这里的成功率只适用于设定的模拟条件。</p>`,true);
    const form=id("q-trial-form"),go=id("q-trial-run"),status=id("q-trial-progress");
    let epoch=0;
    const alive=t=>t===epoch && form.isConnected && id("modal").open && body.contains(form);
    function pending() {
      epoch++;
      status.textContent="参数已改变，重新模拟可更新结果。";
      id("q-trial-report").replaceChildren();
      go.disabled=false;
    }
    async function run(event) {
      event?.preventDefault();
      const tag=++epoch;
      go.disabled=true;
      id("q-trial-report").replaceChildren();
      status.textContent="正在准备两种势能的转动谱…";
      try {
        const settings=Object.fromEntries(Array.from(new FormData(form),([k,v])=>[k,Number(v)]));
        await QRun.ready("polar");
        if (!alive(tag)) return;
        const models=[{key:"polar",systems:QRun.get("polar").systems,tolerance:2.5,consistency:true,absolute:false},current];
        const tests=V.scenarios(settings.seed,settings.drop,settings.noise,settings.offset);
        const data=V.paired(tests,...models);
        while (alive(tag)) {
          if (data.advance(40)) {
            status.textContent="已用相同输入完成 1,000 组对照";
            results(data,settings,models,load);
            break;
          }
          status.textContent=`已完成 ${data.rows.length} / 1,000 组`;
          await new Promise(requestAnimationFrame);
        }
      } catch (e) {if (alive(tag)) status.textContent=e.message;}
      finally {if (alive(tag)) go.disabled=false;}
    }
    form.oninput=pending;
    form.onsubmit=run;
    run();
  }
  return {open,output};
})();
