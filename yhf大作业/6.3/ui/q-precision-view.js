"use strict";
// A reader can reproduce the error decomposition by addition. The reference
// terms below never enter the eigenvalue calculation or the peak alignment.
const QPrecisionView=(()=>{
  const {id,dialog,tabs,bindTabs,table,fixed:f}=UI;
  const P=QPrecision,N=QNuclear;
  const signed=(n,d=5)=>(n>0?"+":"")+f(n,d);
  const stages=["两个氢原子的轨道积","再允许中心沿键轴移动","再引入显式的电子间距","同时描述极化和电子相关"];
  function energy() {
    const rows=P.source.stages.map(([size,energy],i)=>[
      stages[i],size,f(energy,10),signed(1e6*(energy-N.benchmark.energy),3)
    ]);
    return `<p>在 R = 1.4011 a₀ 处，按顺序扩大同一个变分空间。每次保留原来的基函数，观察总能量是否继续下降。</p>
      ${table(["新增的自由度","维数","总能量 / Eₕ","误差 / μEₕ"],rows,"q-table")}
      <p class="note">前两行限制电子的横向分布。把 r₁₂ 写入指数后，两个电子可以随彼此的位置共同改变分布。能量下降能检验变分计算，光谱仍要单独检查。</p>
      <p>参照 <a target="_blank" rel="noreferrer" href="https://arxiv.org/pdf/1007.0322">Pachucki 的 H₂ 定核能量 ↗</a>。H₂⁺ 另用 ${P.source.ionSize} 个单电子函数求解，在 R = 2 a₀ 处比
      <a target="_blank" rel="noreferrer" href="https://arxiv.org/pdf/2107.01228">高精度参考值 ↗</a> 高 ${f((P.source.ionPoint-N.benchmark.ionAtTwo)*1e6,3)} μEₕ。两者均计入核间排斥。</p>`;
  }
  function errors(isotope) {
    const bo=QRun.get("ecg")?.systems?.[isotope], ad=QRun.get("dboc")?.systems?.[isotope];
    if (!bo||!ad) return "<p>求解两套核能级后即可显示对照。</p>";
    const ref=bo.ref, e=P.errors(bo,ad);
    const lines=[
      ["定核基频",bo.neutral.gap,ref.bo,e.bo],
      ["对角绝热修正",e.correction,ref.adiabatic,e.delta],
      ["修正后基频",ad.neutral.gap,ref.bo+ref.adiabatic,e.bo+e.delta],
      ["与实测基频比较",ad.neutral.gap,ref.gap,e.total]
    ];
    const data=[["定核计算偏差",e.bo],["修正量偏差",e.delta],["参考理论与实验的差距",e.omitted]];
    return `<p>${ref.label} 的 J = 0 基频，单位为 cm⁻¹。前三行与同层次的理论计算比较，最后一行对照实验。</p>
      ${table(["项目","本次计算","论文对照","差值"],lines.map(([k,y,t,d])=>[k,f(y,5),f(t,5),signed(d)]),"q-table")}
      <div class="q-sum" aria-label="基频总误差的三项分解">${data.map(([k,v])=>`<div><small>${k}</small><b>${signed(v)}</b></div>`).join("")}
        <div><small>合计</small><b>${signed(e.total)}</b></div></div>
      <p>最后一项含尚未计算的物理效应。论文列出的非绝热贡献为 ${signed(ref.nonadiabatic)} cm⁻¹，另有相对论及量子电动力学效应。本程序没有将文献修正量加到输出中。</p>
      <p class="muted">来源为 <a target="_blank" rel="noreferrer" href="https://arxiv.org/pdf/1304.6390">Dickenson 等表 II ↗</a>。差值按未舍入结果求和。显示末位用于查算，不能作为精度保证。</p>`;
  }
  function workflow() {
    return `<h3>第一步 · 固定两个原子核</h3>
      <p>在 266 个核间距上，Python 分别计算 H₂ 和 H₂⁺ 的基态势能。中性分子使用显式相关高斯函数（ECG），每项形如 exp[−a|r₁−uR|² − b|r₂−vR|² − c|r₁−r₂|²]。投影到交换对称、空间反演为偶的子空间，再解 Hc = ESc。</p>
      <h3>第二步 · 让电子随核位置变化</h3>
      <p>对本征方程和归一条件求导，得到随 R 变化的波函数导数。由此构造对角绝热修正（DBOC）的分子 K(R)。两个体系的势能与 K 保存在本地表内。桌面端运行 <code>python tools/precision.py --check</code> 可用独立的位移重叠积分复查。</p>
      <h3>第三步 · 在浏览器求核运动</h3>
      <p>选“ECG 定核”时用 U(R)。选“ECG + 核修正”时，使用 U(R) + K(R)/(2μ)，μ 为所选核的约化质量。浏览器以同一套差分程序求能级、谱线和振动波包。表中不含这些结果。</p>
      <p class="note">电子云和断键使用现场求解的三套原子轨道基组。ECG 在光谱相关视图单独提供，切回 FCI 就能在相同核网格上对照。</p>`;
  }
  function open(s) {
    let isotope=["bond","cloud","raman"].includes(s.view)?"H2":s.isotope;
    const body=dialog("从电子能量到实验误差",`${tabs("q-prec-tabs",[["errors","误差分解"],["energy","基函数对照"],["workflow","计算步骤"]],"errors")}
      <div id="q-prec-content"></div>`,true);
    const host=body.querySelector("#q-prec-content");
    function show(key) {
      if (key==="errors") {
        host.innerHTML=tabs("q-prec-iso",N.isotopologues.map(id=>[id,N.isotopes[id].label]),isotope)+
          '<div id="q-prec-errors">'+errors(isotope)+'</div>';
        bindTabs("q-prec-iso",value=>{isotope=value;id("q-prec-errors").innerHTML=errors(value);});
        Promise.all(P.keys.map(QRun.ready)).then(()=>{
          if (host.isConnected && host.querySelector("#q-prec-errors")) id("q-prec-errors").innerHTML=errors(isotope);
        }).catch(()=>{if(host.isConnected) host.textContent="核能级求解失败，请检查势能文件。";});
      } else host.innerHTML=key==="energy"?energy():workflow();
    }
    bindTabs("q-prec-tabs",show);show("errors");
  }
  return {open};
})();
