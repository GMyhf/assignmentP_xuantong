"use strict";

(() => {
  const { id, dialog, icon, escape } = UI;
  const labs = { quantum: QuantumLab, kinetics: KineticsLab, spectroscopy: SpectroscopyLab, phase: PhaseLab };
  const states = new Map();
  const name = () => Object.hasOwn(labs, location.hash.slice(1)) ? location.hash.slice(1) : "quantum";
  let active = null;

  function open(key, snapshot) {
    if (!Object.hasOwn(labs, key)) throw new Error("无法识别实验类型。");
    const next = snapshot ? labs[key].validate(snapshot) : states.get(key);
    if (active) {
      states.set(active, labs[active].beforeLeave?.() ?? labs[active].snapshot());
      labs[active].dispose();
    }
    if (id("zoom").open) {
      id("zoom").onclose=null;
      id("zoom").close();
      id("zoom").replaceChildren();
    }
    if (id("modal").open) id("modal").close();
    document.querySelectorAll("[data-lab]").forEach(link => {
      if (link.dataset.lab === key) link.setAttribute("aria-current","page");
      else link.removeAttribute("aria-current");
    });
    window.scrollTo(0,0);
    active = key;
    labs[key].init(next);
  }
  function restore(key, state) {
    open(key,state);
    if (name() !== key) location.hash = key;
  }
  window.addEventListener("hashchange", () => { if (active !== name()) open(name()); });
  id("save").onclick = () => Notebook.save(active,labs[active]);
  id("notes").onclick = () => Notebook.browse(restore,labs);
  id("help").onclick = () => dialog("实验原理",labs[active].method,true);
  id("about").onclick = () => dialog("析微 · 模型与资料",`
    <p>四个可复现的化学计算实验。每次只改变一个条件，就可以检验一个推断对这个条件有多敏感。</p>
    <h3>量子化学</h3><p>可现场计算三套基组的电子势能，也可使用 Python 预计算的显式相关势能表。五种模型均由浏览器求解核能级并生成光谱。<a target="_blank" rel="noreferrer" href="https://arxiv.org/pdf/1304.6390">振动能级实验值 ↗</a> · <a target="_blank" rel="noreferrer" href="https://webbook.nist.gov/cgi/cbook.cgi?ID=C1333740&amp;Mask=20">NIST 电离能 ↗</a></p>
    <h3>反应动力学</h3><p>模拟或导入浓度序列，在同一网格上比较读数模型、参数与补测目标。<a target="_blank" rel="noreferrer" href="https://peverati.github.io/pchem1/14_Kinetics.html#consecutive-reactions">动力学积分解 ↗</a></p>
    <h3>有机谱学</h3><p>由碳骨架的对称性推导理想信号数，独立的连接信息可再缩小候选。谱线页提供正戊烷与正己烷的文献数据。<a target="_blank" rel="noreferrer" href="https://doi.org/10.1021/om100106e">Fulmer 等，表 2 ↗</a></p>
    <h3>相平衡</h3><p>用同一混合自由能求公切线与二维相场。模拟取无量纲时间和长度，默认参数为教学设定。<a target="_blank" rel="noreferrer" href="https://pages.nist.gov/pfhub/benchmarks/benchmark1.ipynb/">NIST 相场模型 ↗</a></p>
    <p class="note">通过右上角的实验记录导出或恢复参数。数据处理与模拟均在本地运行。点击文献链接时才访问外部网站。</p>`);
  id("checks").onclick = () => {
    dialog("模型自检", '<p id="pending-check">正在计算小规模参照案例…</p>');
    setTimeout(() => {
      if (!id("modal").open || !id("pending-check")) return;
      const rows = Checks.run();
      const passed = rows.filter(r => r.pass).length;
      dialog("模型自检",`<h3>${passed} / ${rows.length} 项对照通过</h3>
        <p class="muted">以下结果由当前浏览器现场计算。完整自动测试、验证方法与模型边界见项目说明。</p>
        ${UI.table(["参照案例","计算结果","核对"],rows.map(r=>[escape(r.name),escape(r.value),
          r.pass ? `<span class="pill good">${icon("check",14)} 通过</span>` : '<span class="bad">请检查</span>']))}`,true);
    },30);
  };
  document.querySelectorAll("dialog").forEach(d => {
    d.addEventListener("click", e => {
      if (e.target !== d) return;
      const rect = d.getBoundingClientRect();
      if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) d.close();
    });
  });
  open(name());
})();
