"use strict";

const KineticsLab = (() => {
  const {id, pct, fixed, compact, icon, readout, requireRange, escape} = UI;
  const K = Kinetics;
  const presets = {
    noisy: ["带噪双解", 1, 0.10, 0.03, 2026, "constant"],
    ideal: ["无噪声基准", 1, 0.10, 0, 2026, "constant"],
    weak: ["低浓度误差", 1, 0.10, 0.03, 2026, "low"],
    hard: ["快慢难辨", 0.60, 0.45, 0.05, 3, "constant"],
    equal: ["两步同速", 0.50, 0.50, 0, 2026, "constant"]
  };
  const experiments = [["A","反应物 A"], ["B","中间体 B"], ["C","产物 C"]];
  const views = [["traces","浓度曲线"], ["information","取样收益"], ["map","拟合热图"]];
  const objectives = [["pair","区分两条曲线"], ["orderGain","判断快慢顺序"], ["gain","估计全部速率"]];
  const controls = `<div class="grid-main kinetics-grid">
    ${UI.stage(views, "traces", '<span class="reaction">A <i>⟶<sup>k₁</sup></i> B <i>⟶<sup>k₂</sup></i> C</span>')}
    <section class="card side design-side">
      <div class="card-heading"><h2>${icon("cross",20)}设计补测</h2><button class="text-button" id="settings">${icon("tune",16)}实验条件</button></div>
      <div>${UI.tabs("channels", experiments, "A")}</div>
      <div class="between target-row"><label for="goal-select">取样目标</label><select id="goal-select">${UI.options(objectives,"pair")}</select></div>
      <div class="time-picker">
        <div class="between"><label for="time" class="small muted">补测时刻</label><button class="link" id="recommended"></button></div>
        <div class="time-display"><input id="time" type="number" min="0" step="any" aria-label="补测时刻，分钟"><span>min</span></div>
        <input id="time-slider" type="range" min="0" step="any" aria-label="调节补测时刻">
        <div class="between small muted"><span>0</span><span id="last-time"></span></div>
      </div>
      <div id="predictions"></div>
      <div class="note" id="advice" aria-live="polite"></div>
      <button id="measure" class="primary full"></button>
    </section>
    </div>
    <div id="fit-alert" role="status" hidden></div>
    <div class="grid-lower kinetics-lower">
      <section class="card">
        <div class="card-heading"><h2>快慢顺序的证据</h2><button class="link" id="candidates">查看候选 ${icon("next",15)}</button></div>
        <div id="weights"></div>
        <div id="fit-line" class="between"></div>
      </section>
      <section class="card">
        <div class="card-heading"><h2>测量记录</h2>
          <div class="row"><button class="link" id="raw">原始读数</button><button class="text-button" id="csv">${icon("download",15)} CSV</button></div>
        </div>
        <div id="measured"></div>
      </section>
    </div>
    <details class="card methods"><summary>两条曲线为什么重合？如何验证取样结论？</summary><div id="diagnostics"></div></details>`;
  let state, base, fit, plan, pair, data, extras, diagnosis, stopWatching;
  const allReadings = () => extras.concat(state.readings);
  function example(key) {
    const [, k1, k2, sigma, seed, mode] = presets[key];
    return { key, k1, k2, duration: 15, seed, mode, sigma, channel:"A", objective:"pair",
      readings:[], source:"", t:null, view:"traces" };
  }
  function validate(input) {
    const s = structuredClone(input);
    if (!Object.hasOwn(presets, s.key) && !["custom","import"].includes(s.key)) throw new Error("案例名称无效。");
    if (!["low","constant"].includes(s.mode) || !experiments.some(([k]) => k === s.channel)
        || !objectives.some(([k]) => k === s.objective) || !views.some(([k]) => k === s.view)) {
      throw new Error("实验设置无效。");
    }
    for (const k of [s.k1,s.k2]) {
      requireRange(k, .05, 2);
      if (Math.abs(20 * k - Math.round(20 * k)) > 1e-9) throw new Error("速率步长为 0.05。");
    }
    requireRange(s.seed, 0, 0xffffffff, true);
    requireRange(s.sigma, 0, 0.20);
    if (typeof s.source !== "string" || Boolean(s.source) !== (s.key === "import")) throw new Error("数据来源无效。");
    if (s.source) {
      const parsed = Readings.parse(s.source);
      s.duration = parsed.duration;
      if (parsed.data.length + parsed.extras.length + (s.readings?.length||0) > 512) throw new Error("记录读数过多。");
    }
    else requireRange(s.duration, 1, 60);
    if (s.t !== null) requireRange(s.t, 0, s.duration);
    if (!Array.isArray(s.readings) || s.readings.length > 24) throw new Error("补测读数无效。");
    for (const r of s.readings) {
      if (!experiments.some(([k]) => k === r.channel)) throw new Error("补测物质无效。");
      requireRange(r.t, 0, s.duration);
      requireRange(r.observed, -5, 5);
    }
    s.readings = s.readings.map(({t,channel,observed},i) =>
      s.source ? {t,channel,observed} : K.measure(s,t,channel,i));
    return Object.fromEntries(Object.keys(example("noisy")).map(k=>[k,s[k]]));
  }
  function init(saved) {
    state = saved ? validate(saved) : example("noisy");
    UI.title("哪一步反应更慢？","产物曲线完全重合。换一种测量，看看能否分清两步反应的快慢。");
    id("actions").innerHTML = `<button class="light" id="import">${icon("upload",16)}导入数据</button>`;
    id("work").innerHTML = controls;
    UI.bindTabs("views", view => { state.view = view; showView(); });
    UI.bindTabs("channels", channel => { state.channel = channel; computePlan(true); showView(); });
    id("goal-select").onchange = event => {
      state.objective = event.target.value;
      if (suggestion() !== null) state.t = suggestion();
      state.view = state.objective === "pair" ? "traces" : "information";
      showView();
    };
    id("recommended").onclick = () => { const t = suggestion(); if (t !== null) chooseTime(t); };
    id("time-slider").oninput = e => chooseTime(e.target.valueAsNumber);
    id("time").onchange = e => {
      if (e.target.value !== "" && e.target.validity.valid) chooseTime(e.target.valueAsNumber);
      else { UI.toast("请在观测窗口内选择时间。"); renderTime(); }
    };
    id("measure").onclick = takeSample;
    id("settings").onclick = settingsDialog;
    id("import").onclick = importDialog;
    id("raw").onclick = rawDialog;
    id("csv").onclick = () => UI.download("kinetics.csv", Readings.encode(data, allReadings()), "text/csv;charset=utf-8");
    id("candidates").onclick = candidatesDialog;
    UI.zoom(draw);
    prepare();
    stopWatching = Plot.watch(id("stage"), draw);
  }

  function prepare() {
    const items = Object.entries(presets).map(([key, row]) => [key, row[0]]);
    items.push(["failure","反例 · 产物减少"]);
    const failure=state.source===Readings.counterexample;
    if (!Object.hasOwn(presets, state.key) && !failure) items.unshift([state.key, state.source ? "已导入数据" : "自定义条件"]);
    UI.cases(items, failure ? "failure" : state.key, key => {
      if (key==="failure") {
        state=validate({...example("noisy"),key:"import",source:Readings.counterexample,channel:"C",sigma:.01});
        prepare();return;
      }
      if (!Object.hasOwn(presets, key)) return;
      state = example(key);
      prepare();
    });
    if (state.source) {
      const parsed = Readings.parse(state.source);
      data = parsed.data;
      extras = parsed.extras;
    } else {
      data = K.simulate(state.k1, state.k2, state.duration, 25, state.sigma, state.seed, state.mode);
      extras = [];
    }
    base = K.fitProduct(data, state.sigma, state.mode);
    UI.setTab("channels",state.channel);
    id("goal-select").value = state.objective;
    id("time").max = id("time-slider").max = state.duration;
    id("last-time").textContent = compact(state.duration,4) + " min";
    refit(state.t === null);
  }
  function refit(recommend = false) {
    fit = K.updateFit(base, allReadings(), state.sigma);
    diagnosis = K.assess(fit.best,data,allReadings(),state.sigma,state.mode);
    // Simulated rates always lie on the grid. Only imported data need this check.
    diagnosis.grid = state.source ? K.offGrid(fit.rows,data,allReadings(),state.sigma,state.mode) : null;
    computePlan(recommend);
    renderEvidence();
    showView();
  }
  function computePlan(useBest) {
    const {fast,slow} = base.best;
    pair = K.design(slow, fast, state.duration, state.sigma, state.mode, state.channel);
    plan = ExperimentDesign.scan(fit.rows, state.channel, state.sigma, state.mode, state.duration, pair?.t ?? null);
    if (useBest) state.t = suggestion() ?? state.t ?? state.duration / 2;
  }
  function suggestion() {
    return state.objective === "pair" ? pair?.t ?? null : plan[state.objective]?.t ?? null;
  }
  function readingsAt(t) {
    return K.separation(base.best.slow, base.best.fast, t, state.sigma, state.mode, state.channel);
  }
  function chooseTime(value) {
    state.t = UI.clamp(value, 0, state.duration);
    renderTime();
    if (state.view !== "map") draw();
  }
  function renderTime() {
    const {t, channel, objective} = state;
    const point = readingsAt(t);
    const info = plan.evaluate(t);
    const recommended = suggestion();
    id("time").value = compact(t, t < .01 && t > 0 ? 7 : 4);
    id("time").style.width = Math.max(2,id("time").value.length + .6)+"ch";
    id("time-slider").value = t;
    UI.sliderFill(id("time-slider"));
    id("recommended").disabled = recommended === null;
    id("recommended").textContent = recommended === null ? "无区分时刻" :
      "用推荐值 " + compact(recommended, 4) + " min";
    const estimate = (label, mean, sd, color) => `<div class="prediction">
      <div><i style="background:${color}"></i>${label}</div>
      <strong>${pct(mean)}${sd > 0 ? `<small> ± ${pct(sd)}</small>` : ""}</strong>
    </div>`;
    id("predictions").innerHTML = `<div class="between small muted"><span>${channel} 的两种预测</span><span>占初始 A 的比例</span></div>` +
      estimate("第一步快", point.fastMean, point.fastSD, "#b0de68") +
      estimate("第一步慢", point.slowMean, point.slowSD, "#71a7ef");
    let text;
    if (objective === "pair") {
      if (channel === "C") text = "交换速率后，C 在任何时刻都相同。再测 C 仍可约束速率数值。";
      else if (!pair) text = "最优的两个速率相等。可改用“估计全部速率”检查其他候选。";
      else {
        const ratio = point.score / pair.score;
        text = `两条预测相差 <b>${fixed(Math.abs(point.fastMean-point.slowMean)*100,1)} 个百分点</b>。当前区分指标达到窗口内最大值的 ${pct(ratio,0)}。`;
      }
    } else {
      const aim = objective === "gain" ? "速率对" : "快慢顺序";
      text = `关于${aim}的预计信息增益为 <b>${fixed(info[objective],3)} bit</b>。`;
      text += recommended !== null ? `时间网格中最高为 ${fixed(plan[objective][objective],3)} bit。` : "当前网格中，这项补测没有额外收益。";
    }
    id("advice").innerHTML = text;
    const full = state.readings.length >= 24 || data.length + allReadings().length >= 512;
    id("measure").disabled = full;
    id("measure").innerHTML = full ? "已达到本轮读数上限" :
      `${icon("flask",18)}${state.source ? "录入" : "模拟"}补测 ${channel} <span>·</span> ${compact(t, state.duration < 1 ? 5 : 2)} min`;
    id("readouts").innerHTML = readout("相容速率组合", `${fit.accepted.length}<small> / 1,600</small>`) +
      readout("顺序信息增益", fixed(info.orderGain,3), "bit") +
      readout("速率信息增益", fixed(info.gain,3), "bit");
  }
  function showView() {
    UI.setTab("views",state.view);
    const {key, channel, view} = state;
    let legend = "", hint = "";
    if (view === "traces") {
      if (channel !== "C") {
        legend += Plot.key(Plot.lime, channel + " · 第一步快") + Plot.key(Plot.blue, channel + " · 第一步慢");
      }
      legend += Plot.key("#d2d9eb", "C 拟合", "dashed") + Plot.key("#dee5f4", "C 读数", "circle");
      if (allReadings().some(r => r.channel === channel || r.channel==="C")) legend += Plot.key(Plot.peach,"补测读数", "solid");
      hint = "拖动竖线选择时间。曲线使用初始 C 拟合的两种速率顺序。";
    } else if (view === "information") {
      legend = Plot.key(Plot.lime, "速率对") + Plot.key(Plot.blue, "快慢顺序", "dashed");
      hint = "曲线按全部候选的当前权重计算，补测后会更新。";
    } else {
      legend = Plot.key(Plot.lime,"相容组合","solid") + Plot.key(Plot.peach,"最优解","circle");
      hint = "每格代表一组有序速率，颜色越亮拟合越好。点击格点查看残差。";
    }
    id("visual").innerHTML = `<div class="legend">${legend}</div><div class="chart" id="kin-chart"></div>
      <p class="stage-hint" id="chart-hint">${icon("move",15)} ${hint}</p>`;
    renderTime();
    draw();
  }
  function draw() {
    const el = id("kin-chart");
    if (!el || !el.clientWidth) return;
    const { t, duration, channel, view } = state;
    if (view === "map") { drawMap(el); return; }
    const {lime, blue, peach, ink, dot, graph, axisValues} = Plot;
    const xTicks = axisValues(0, duration, el.clientWidth < 430 ? 4 : 6);
    const common = { x: [0, duration], xlabel: "时间 / min", xTicks, xFormat: v => compact(v, duration < .1 ? 6 : 2) };
    const relevant = allReadings().filter(r => r.channel === channel || r.channel === "C");
    const values = data.concat(relevant).map(r => r.observed);
    const ymax = Math.max(1, ...values), ymin = Math.min(0, ...values);
    let plot, svg = "";
    if (view === "traces") {
      plot = graph(el,{...common, ylabel:"相对浓度", y:[ymin - .02, ymax + .02],
        yTicks: ymax <= 1.1 && ymin >= -.12 ? axisValues(0,1,5) : undefined,
        yFormat: v => compact(v, 2)});
      const ts = axisValues(0,duration,260);
      if (channel !== "C") {
        const sample = ts.map(readingsAt);
        const quick = sample.map(p => [p.t,p.fastMean]);
        const slow = sample.map(p => [p.t,p.slowMean]);
        svg += `<defs><linearGradient id="gap" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#85b6fd" stop-opacity=".20"/><stop offset="1" stop-color="#adfaa6" stop-opacity=".045"/></linearGradient></defs>`;
        svg += plot.curve(quick.concat([...slow].reverse()), "none", 0, "", "url(#gap)");
        svg += plot.curve(quick, lime, 2.8) + plot.curve(slow, blue, 2.8);
      }
      const c = ts.map(time => [time,K.concentrations(base.best.slow,base.best.fast,time).c]);
      svg += plot.curve(c, "#dde4f2", 1.8, "5 6");
      for (const p of data) svg += dot(plot.px(p.t), plot.py(p.observed), "#17243b", data.length > 120 ? 1.5 : 3.2, ink, 1.4);
      for (const p of relevant) {
        const x = plot.px(p.t), y = plot.py(p.observed);
        svg += p.channel==="C" && channel!=="C" ? dot(x,y,peach,4.8) :
          `<rect x="${x-4.5}" y="${y-4.5}" width="9" height="9" rx="1.5" fill="${peach}" stroke="#111b2d"/>`;
      }
    } else {
      plot = graph(el, { ...common, y:[0, Math.max(.05,(plan.gain?.gain || 0) * 1.09)], ylabel:"信息增益 / bit" });
      for (const [key,color] of [["gain",lime],["orderGain",blue]]) {
        const points = plan.points.map(p => [p.t,p[key]]);
        svg += plot.curve(points, color, 2.6, key === "gain" ? "" : "6 5");
        if (plan[key]) svg += dot(plot.px(plan[key].t), plot.py(plan[key][key]),color,4);
      }
    }
    const rec = suggestion();
    if (rec !== null && Math.abs(rec - t) / duration > .015) {
      svg += Plot.line(plot.px(rec), plot.top, plot.px(rec), plot.b, "#8797ff", 1.5, "2 4");
      svg += Plot.label(plot.px(rec),plot.top+12,"荐","#bcc7ff");
    }
    svg += plot.cursor(t, compact(t, duration < 1 ? 5 : 2) + " min");
    const a = readingsAt(t), info = plan.evaluate(t);
    const marks = view === "information" ? [[info.gain,lime],[info.orderGain,blue]]
      : channel === "C" ? [[a.fastMean,ink]] : [[a.fastMean,lime],[a.slowMean,blue]];
    for (const [value, color] of marks) svg += dot(plot.px(t),plot.py(value),color,5.6,"#101c30",2);
    plot.draw(svg, view === "traces" ? "C 的观测与拟合，以及各速率顺序的浓度预测" : "取样时间与两种目标的预计信息增益");
    plot.pick(time => chooseTime(time));
  }

  function drawMap(el) {
    const plot = Plot.graph(el, { x:[.025,2.025], y:[.025,2.025],
      xlabel:"第一步 k₁ / min⁻¹", ylabel:"第二步 k₂ / min⁻¹", xTicks:[.05,.5,1,1.5,2], yTicks:[.05,.5,1,1.5,2] });
    const cellWidth = (plot.r - plot.l) / 40, cellHeight = (plot.b - plot.top) / 40;
    const reference = Math.max(1e-5, state.sigma ** 2);
    const colors = ["#1f2d43", "#263857", "#334b77", "#436a99","#548fbb","#78c0d2"];
    let cells = "";
    for (const row of fit.rows) {
      const scaled = Math.max(0, row.score - fit.best.score) / reference;
      const index = Math.max(0, 5 - Math.floor(Math.log2(1 + scaled / 5)));
      const color = row.score <= fit.limit ? Plot.lime : colors[index];
      const x = plot.px(row.k1), y = plot.py(row.k2);
      cells += `<rect x="${x-cellWidth/2}" y="${y-cellHeight/2}" width="${cellWidth-.35}" height="${cellHeight-.35}" fill="${color}"/>`;
    }
    cells += Plot.line(plot.l,plot.b,plot.r,plot.top,"#d5e5ff77",1,"3 4");
    for (const row of fit.rows.filter(r => r.score === fit.best.score)) {
      cells += Plot.dot(plot.px(row.k1),plot.py(row.k2),"none",Math.max(5,cellHeight),Plot.peach,2);
    }
    plot.draw(cells,"横坐标为第一步速率，纵坐标为第二步速率。沿对角线成对的候选表示顺序仍不确定。");
    plot.pick((a,b) => {
      const k1 = UI.clamp(Math.round(a * 20),1,40) / 20, k2 = UI.clamp(Math.round(b * 20),1,40) / 20;
      const row = fit.rows.find(r => r.k1 === k1 && r.k2 === k2);
      const rmse = Math.sqrt(row.sse / (data.length + allReadings().length));
      id("chart-hint").textContent = `k₁ = ${fixed(k1)}，k₂ = ${fixed(k2)} min⁻¹　RMSE = ${fixed(rmse,5)}　${row.score <= fit.limit ? "落在容差内" : "超出容差"}`;
    });
  }

  function orderDescription() {
    const kinds = new Set(fit.accepted.map(r => r.k1 > r.k2 ? "第一步快" : r.k1 < r.k2 ? "第一步慢" : "两步同速"));
    if (kinds.size === 1) return "当前容差内的候选均为" + [...kinds][0] + "。";
    if (!allReadings().some(r => r.channel !== "C")) return "只测 C 时，交换两步速率不会改变预测。两种顺序仍然相容。";
    return "容差内的候选仍支持多种顺序，可以再补测一次。";
  }
  function renderEvidence() {
    const { order } = fit;
    const {rmse}=diagnosis;
    const warning=id("fit-alert");
    warning.hidden=!flagged();
    const issue=diagnosticText();
    warning.innerHTML=warning.hidden?"":`<div>${icon("tip",20)}<b>先检查模型与读数</b></div><p>${issue} 这里只比较给定模型内的候选，候选少也可能拟合很差。</p>`;
    const {k1,k2}=fit.best;
    const mirror=k1!==k2&&fit.rows.some(row=>row.k1===k2&&row.k2===k1&&Math.abs(row.score-fit.best.score)<1e-19);
    const bestText=mirror?`${fixed(k1)}、${fixed(k2)} min⁻¹（可交换）`:
      `k₁ = ${fixed(k1)}，k₂ = ${fixed(k2)} min⁻¹`;
    id("fit-line").innerHTML=`<div><span>当前最佳速率</span><strong>${bestText}</strong></div>
      <div><span>联合 RMSE</span><strong>${fixed(rmse,5)}</strong></div>`;
    const shares = [["fast","第一步快","#485ddb"], ["equal","同速","#bdc5d3"], ["slow","第一步慢","#27998b"]];
    id("weights").innerHTML = `<div class="between odds">${shares.map(([k,name,color]) =>
      `<span><i style="background:${color}"></i>${name} <b>${pct(order[k])}</b></span>`).join("")}</div>
      <div class="stack">${shares.map(([k,,color]) => `<i style="width:${100*order[k]}%;background:${color}"></i>`).join("")}</div>
      <p>${orderDescription()}</p>
      <p class="small muted">权重基于 40 × 40 等先验速率网格。${state.sigma === 0 ? "无噪声时对并列最佳解等权。" : "噪声模型采用" + (state.mode === "low" ? "低浓度附加误差" : "恒定标准差") + "，基线 σ = " + pct(state.sigma) + "。"}</p>`;
    const total = allReadings();
    const head = `<p class="small muted">${state.source ? "导入" : "模拟"} · ${data.length} 个 C 读数　初始候选 ${base.accepted.length} → 当前 ${fit.accepted.length} 组</p>`;
    if (total.length === 0) {
      id("measured").innerHTML = head + `<div class="empty-line">${icon("flask",20)}<p>先在图上选一个时刻。补测后，这里会列出读数，左侧权重也会随之更新。</p></div>`;
    } else {
      const rows = [...total].reverse().map((r,i) => [
        r.channel, compact(r.t,5), fixed(r.observed,5), i < state.readings.length ? (state.source ? "手动录入" : "模拟补测") : "表格导入"
      ]);
      id("measured").innerHTML = head + UI.table(["物质","时间 / min","读数 / [A]₀","来源"],rows,"short") +
        (state.readings.length ? `<button class="link" id="undo">${icon("undo",14)}撤销上次补测</button>` : "");
      if (id("undo")) id("undo").onclick = () => { state.readings.pop(); refit(); };
    }
    const {slow,fast} = base.best;
    const compare = ["constant","low"].map(mode => {
      const d = K.design(slow,fast,state.duration,state.sigma || .03,mode,"A");
      return [mode === "constant" ? "恒定噪声" : "低浓度额外噪声", d ? fixed(d.t,3) : "无差别",
        d ? pct(d.fastMean) + " / " + pct(d.slowMean) : "相等", d ? fixed(d.score) : "0"];
    });
    id("diagnostics").innerHTML = `<p>只用 C 的最佳无序速率对为 ${fixed(slow)}、${fixed(fast)} min⁻¹。起始时只有 A，两步均为不可逆一级反应。积分可得</p>
      <p class="equation">C(t) / A₀ = 1 − [k₂ exp(−k₁t) − k₁ exp(−k₂t)] / (k₂ − k₁)</p>
      <p>互换 k₁、k₂ 后分子和分母同时变号，C 保持不变。两速率相等时取极限 1 − (1 + kt) exp(−kt)。</p>
      <p>固定上述同一对速率，比较两种仪器的 A 取样时刻。这里的基线 σ 为 ${pct(state.sigma || .03)}${state.sigma === 0 ? "，用于单独的含噪对照" : ""}。</p>
      ${UI.table(["仪器假设","最佳时刻 / min","A 的预测 · 快 / 慢","区分指标"],compare)}
      <p class="small muted">曲线区分指标等于两种预测的绝对差除以两个标准差的平方和开根。无噪声时用绝对差。信息增益按 65 档读数估算，详见实验原理。</p>`;
  }

  function append(r) {
    const before = fit.accepted.length;
    state.readings.push(r);
    refit();
    UI.toast(`${r.channel} 读数为 ${fixed(r.observed,4)}，相容组合 ${before} → ${fit.accepted.length}`);
  }
  function takeSample() {
    if (!state.source) {
      append(K.measure(state, state.t, state.channel, state.readings.length));
      return;
    }
    UI.dialog("录入补测读数",`<p>在 ${compact(state.t,5)} min 测量 ${state.channel}。输入以初始 A 浓度归一的读数。</p>
      <form id="manual" class="form-stack"><label class="form-field">相对浓度<input type="number" min="-5" max="5" step="any" id="observed" required></label>
      <button class="primary" type="submit">加入联合拟合</button></form>`);
    id("manual").onsubmit = event => {
      event.preventDefault();
      id("modal").close();
      append({ channel:state.channel, t:state.t, observed:id("observed").valueAsNumber });
    };
  }
  function noiseForm(sigma,mode) {
    return `<div class="pair"><label class="form-field">基线噪声 σ (%)<input id="sigma" type="number" min="0" max="20" step="any" value="${compact(100*sigma,6)}" required></label>
      <label class="form-field">仪器模型<select id="noise">${UI.options([["constant","恒定绝对噪声"],["low","低浓度额外噪声"]],mode)}</select></label></div>`;
  }
  function settingsDialog() {
    if (state.source) { importDialog(); return; }
    const number = (name, text, value, min, max, step) =>
      `<label class="form-field">${text}<input type="number" id="${name}" value="${value}" min="${min}" max="${max}" step="${step}" required></label>`;
    UI.dialog("模拟条件",`<form id="parameters" class="form-stack">
      <p>给定两步模拟速率，程序在窗口内等间隔测量 C 25 次。拟合阶段仅读取观测值及仪器设定。</p>
      <div class="pair">${number("k1","A → B · k₁ (min⁻¹)",state.k1,.05,2,.05)}${number("k2","B → C · k₂ (min⁻¹)",state.k2,.05,2,.05)}</div>
      ${noiseForm(state.sigma,state.mode)}
      <div class="pair">${number("duration","时间窗口 (min)",state.duration,1,60,"any")}${number("seed","随机种子",state.seed,0,4294967295,1)}</div>
      <p class="small muted">相同种子可以复现本轮。重新生成会清空这一轮补测，已保存的记录可随时恢复。</p>
      <button class="primary full" type="submit">重新生成并拟合</button></form>`);
    id("parameters").onsubmit = event => {
      event.preventDefault();
      const read = key => id(key).valueAsNumber;
      state = validate({...state, key:"custom", k1:read("k1"), k2:read("k2"), duration:read("duration"),
        seed:read("seed"), mode:id("noise").value, sigma:read("sigma")/100, readings:[], t:null});
      id("modal").close();
      prepare();
    };
  }
  function importDialog() {
    UI.dialog("导入浓度读数",`<form id="paste" class="form-stack">
      <p>时间单位为 min，A、B、C 均除以 [A]₀。表头为 <code>time,C</code> 或 <code>time,A,B,C</code>，接受逗号或制表符，缺测单元格留空。C 至少需要三个不同时间点。</p>
      <div class="between"><input id="file" type="file" accept=".csv,.tsv,.txt" aria-label="选择读数文件"><button class="link" type="button" id="use-example">填入示例</button></div>
      <textarea id="source" required spellcheck="false" class="mono" rows="7" aria-label="粘贴读数表" placeholder="time,C&#10;0,0&#10;1,0.038&#10;3,0.185">${escape(state.source)}</textarea>
      ${noiseForm(state.source ? state.sigma : .01, state.source ? state.mode : "constant")}
      <p class="small muted">示例由教学用模拟读数组成。导入后可手动追加 A、B 或 C 的实测值。同一轮最多 512 个读数。</p>
      <p class="bad" id="error" role="alert" hidden></p>
      <button class="primary full">导入并拟合</button></form>`);
    id("use-example").onclick = () => { id("source").value = Readings.example; id("sigma").value = 1; id("noise").value = "constant"; };
    const error = message => { id("error").hidden = false; id("error").textContent = message; };
    const source = id("source");
    id("file").onchange = async event => {
      const file = event.target.files[0];
      if (!file) return;
      if (file.size > 300000) { error("文件超过 300 KB，请先缩减读数。"); return; }
      try { source.value = await file.text(); }
      catch { if (source.isConnected) error("无法读取文件，可直接粘贴数据。"); }
    };
    id("paste").onsubmit = event => {
      event.preventDefault();
      try {
        state = validate({...example("noisy"), key:"import", source:source.value,
          mode:id("noise").value, sigma:id("sigma").valueAsNumber/100});
        id("modal").close();
        prepare();
      } catch (err) { error(err.message); }
    };
  }
  const flagged = () => diagnosis.badPoint || diagnosis.badTrend || !!diagnosis.grid?.beyond;
  function diagnosticText() {
    const {badPoint,badTrend,worst,decrease,grid}=diagnosis;
    if (badTrend) return `C 从 ${compact(decrease.from,5)} 到 ${compact(decrease.to,5)} min 下降了 ${fixed(100*decrease.drop,2)} 个百分点，超过设定噪声下的筛查阈值。不可逆串联模型要求 d[C]/dt = k₂[B] ≥ 0。`;
    const productOnly=!allReadings().some(r=>r.channel!=="C");
    const continuous=!grid ? "" : productOnly ? `速率 ${compact(grid.k1,4)}、${compact(grid.k2,4)} min⁻¹（可交换）` :
      `k₁ = ${compact(grid.k1,4)}、k₂ = ${compact(grid.k2,4)} min⁻¹`;
    const coarse=grid?.beyond ? `不限于网格时，${continuous} 的 −2 ln L 比网格最优低 ${fixed(grid.drop,1)}，超过显示容差 4。实际速率可能落在 0.05 的格点之间，或超出 0.05 至 2.00 的范围，候选数与权重不宜直接采用。` : "";
    if (badPoint) {
      const deviation=state.sigma===0 ? "与无噪声预测不一致" : `偏离预测 ${fixed(Math.abs(worst.z),1)} 个标准差`;
      return `${compact(worst.t,5)} min 的 ${worst.channel} 读数${deviation}。请检查单位、误差设定和速率网格范围。${coarse}`;
    }
    if (coarse) return coarse;
    return "本次没有读数触发偏差提示。";
  }
  function rawDialog() {
    const rows=diagnosis.residuals;
    const normalized=state.sigma>0;
    UI.dialog("原始读数与联合拟合残差",`<p>${diagnosticText()}</p>
      <div class="residual-panel"><div class="legend">${Plot.key(Plot.lime,"A","solid")}${Plot.key(Plot.blue,"B","solid")}${Plot.key(Plot.peach,"C","solid")}
      ${normalized?Plot.key(Plot.muted,"±2 个测量标准差","dashed"):""}</div><div id="residual-chart" class="chart"></div></div>
      <p class="small muted">残差为观测值减去当前联合最优预测。归一化残差除以该点的测量标准差。${state.source ? state.source===Readings.counterexample?"本例为故意构造的模型失配数据。":"数据来自导入表格。" : "模拟种子为 "+state.seed+"。"}</p>` +
      UI.table(["时间 / min","物质","读数","预测","残差","残差 / σ"],rows.map(r=>[
        compact(r.t,5),r.channel,fixed(r.observed,5),fixed(r.predicted,5),fixed(r.residual,5),
        r.z===null?"—":Math.abs(r.z)>4?`<b class="bad">${fixed(r.z,2)}</b>`:fixed(r.z,2)
      ])),true);
    const magnitude=r=>normalized?r.z:r.residual;
    const limit=Math.max(normalized?2.5:.01,...rows.map(r=>Math.abs(magnitude(r))))*1.09;
    const plot=Plot.graph(id("residual-chart"),{x:[0,state.duration],y:[-limit,limit],left:46,
      xlabel:"时间 / min",ylabel:normalized?"残差 / σ":"浓度残差",yFormat:v=>compact(v,4)});
    const shade={A:Plot.lime,B:Plot.blue,C:Plot.peach};
    let content=normalized?[-2,2].map(y=>Plot.line(plot.l,plot.py(y),plot.r,plot.py(y),Plot.muted,1,"4 6")).join(""):"";
    for (const q of rows) content+=Plot.dot(plot.px(q.t),plot.py(magnitude(q)),shade[q.channel],4);
    plot.draw(content,"联合拟合残差随时间的分布");
  }
  function candidatesDialog() {
    UI.dialog("相容的速率组合",`<p>共 ${fit.accepted.length} 组。${state.sigma === 0 ? "保留误差最小的并列组合。" : "保留 −2 对数似然与最优值之差不超过 4 的组合。"}权重按全部 1,600 组归一。</p>` +
      UI.table(["k₁ / min⁻¹","k₂ / min⁻¹","RMSE","网格权重"],fit.accepted.map(r =>
        [fixed(r.k1),fixed(r.k2),fixed(Math.sqrt(r.sse/(data.length + allReadings().length)),5),pct(r.weight,3)])), true);
  }

  const method = `<h3>假设与可辨识性</h3>
    <p>封闭、等体积的 A → B → C 串联反应，初始只有 A。两步均为不可逆一级反应。只测 C 的解析式对 k₁、k₂ 对称，所以再多的 C 点也无法单独区分相同速率对的两种顺序。等速点只有一种顺序。</p>
    <h3>从读数反推速率</h3><p>两步速率在 0.05 到 2.00 min⁻¹ 内每隔 0.05 取值。每种顺序先验相同。噪声为独立高斯误差，标准差为 σ 或 σ√[1+9(1−μ)⁴]，其中 μ 是模型预测。后者用来考察低信号变差的影响。热图用完整似然打分，Δ(−2 ln L) ≤ 4 作为显示容差。无噪声时仅保留残差平方和最小的并列解。此阈值未作置信水平校准。</p>
    <h3>三种取样目标</h3>
    <ol><li>区分两条曲线。固定初始 C 拟合的最优速率对，用两条预测之差除以合并标准差。恒定噪声下最优 t = ln(k快 / k慢) / (k快 − k慢)，超出窗口时取端点。</li>
    <li>判断快慢顺序。计算一次读数对“第一步更快、同速、第一步更慢”三个类别的平均信息增益。继续测 C 可能改变同速候选的权重。</li>
    <li>估计全部速率。比较一次补测能使有序速率对的不确定性平均减少多少，单位为 bit。把所有参数的预测分布按网格权重混合，计算混合熵减去条件熵。</li></ol>
    <p>后两项把预测读数按 1/64 量化成 65 档，两端合并尾部。搜索 121 个等距时刻及双曲线推荐点，若有并列优先靠近该点。拟合使用原始读数。该建议依赖网格、先验与噪声模型。</p>
    <h3>少量候选也可能全部不合适</h3>
    <p>“反例 · 产物减少”是构造的教学读数。任一绝对残差超过预计标准差的 4 倍，或先后两次 C 读数的下降超过两点差值标准差上界的 4 倍，页面就提示复核。无噪声时用 10⁻⁷ 的数值阈值。导入数据时，另从网格最优出发连续优化两个速率，若 −2 ln L 还能再降 4 以上，也会提示。这里只做异常筛查，未作多重检验校正。参数超出网格、误差估计偏小、模型不合适都可能触发提示。</p>
    <p><a href="https://peverati.github.io/pchem1/14_Kinetics.html#consecutive-reactions" target="_blank" rel="noreferrer">串联反应的解析推导 ↗</a></p>`;
  function summary() {
    const { t, channel, mode, sigma } = state;
    const info = plan.evaluate(t);
    const s = state.source ? (state.source===Readings.counterexample?"构造的模型失配反例":"导入表格") : `模拟 k₁ = ${state.k1}，k₂ = ${state.k2} min⁻¹，种子 ${state.seed}`;
    return {
      title:"串联反应 · " + (presets[state.key]?.[0] || (state.source ? "导入读数" : "自定义条件")),
      headline: `${base.accepted.length} → ${fit.accepted.length} 组相容速率`,
      result: orderDescription() + (flagged() ? diagnosticText() : ""),
      facts:[
        ["观测",s + "，" + data.length + " 个 C 读数"],
        ["仪器",(mode === "low" ? "低浓度附加误差" : "恒定绝对噪声") + "，σ = " + pct(sigma,2)],
        ["观测窗口",state.duration+" min"],
        ["初始 C 速率对",fixed(base.best.fast)+" / "+fixed(base.best.slow)+" min⁻¹"+(base.best.fast===base.best.slow?"":"（可交换）")],
        ["网格内最佳组合之一",fixed(fit.best.k1)+" / "+fixed(fit.best.k2)+" min⁻¹"],
        ["联合 RMSE",fixed(diagnosis.rmse,6)],["读数诊断",diagnosticText()],
        ["顺序权重","第一步快 " + pct(fit.order.fast) + "，同速 " + pct(fit.order.equal) + "，第一步慢 " + pct(fit.order.slow)],
        ["下一次取样",`${channel} · ${compact(t,5)} min，时刻对应速率信息增益 ${fixed(info.gain,4)} bit`],
        ...allReadings().map(r => ["附加读数", `${r.channel} / [A]₀ = ${fixed(r.observed,6)}，t = ${compact(r.t,5)} min`])
      ]
    };
  }
  return { init, validate, summary, method, snapshot: () => structuredClone(state),
    dispose: () => stopWatching?.() };
})();
