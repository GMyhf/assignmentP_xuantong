"use strict";

(() => {
  const byId = id => document.getElementById(id);
  const fmt = (value, digits = 2) => value.toFixed(digits);
  const percent = value => fmt(100 * value, 1) + "%";
  let experiment;

  function fillTable(id, rows) {
    const fragment = document.createDocumentFragment();
    for (const values of rows) {
      const tr = document.createElement("tr");
      for (const value of values) {
        const cell = document.createElement("td");
        cell.textContent = value;
        tr.appendChild(cell);
      }
      fragment.appendChild(tr);
    }
    byId(id).replaceChildren(fragment);
  }

  function drawPlot(id, series, observations, mark) {
    const canvas = byId(id);
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    const scale = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext("2d");
    ctx.scale(scale, scale);
    const { duration } = experiment;
    const left = 44, top = 27, right = width - 16, bottom = height - 41;
    const minY = Math.min(0, ...observations.map(point => point.observed));
    const maxY = Math.max(1, ...observations.map(point => point.observed));
    const x = t => left + t / duration * (right - left);
    const y = v => bottom - (v - minY) / (maxY - minY) * (bottom - top);
    ctx.font = "12px sans-serif";
    ctx.fillStyle = "#475952";
    ctx.fillText("浓度 / [A]₀", 4, 14);
    ctx.textAlign = "center";
    ctx.fillText("时间 (min)", (left + right) / 2, height - 3);
    for (let i = 0; i <= 4; i++) {
      const value = minY + (maxY - minY) * i / 4;
      ctx.strokeStyle = "#dce1d8";
      ctx.beginPath();
      ctx.moveTo(left, y(value));
      ctx.lineTo(right, y(value));
      ctx.stroke();
      ctx.textAlign = "right";
      ctx.fillText(fmt(value, 2), left - 5, y(value) + 4);
      const t = duration * i / 4;
      ctx.textAlign = "center";
      ctx.fillText(String(Number(fmt(t, 2))), x(t), bottom + 15);
    }
    if (mark !== null) {
      ctx.strokeStyle = "#64766d";
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(x(mark), top);
      ctx.lineTo(x(mark), bottom);
      ctx.stroke();
    }
    series.forEach((valueAt, index) => {
      ctx.strokeStyle = index === 0 ? "#156555" : "#91451c";
      ctx.lineWidth = index === 0 ? 3 : 2;
      ctx.setLineDash(index === 0 ? [] : [6, 7]);
      ctx.beginPath();
      for (let i = 0; i <= 240; i++) {
        const t = duration * i / 240;
        if (i === 0) ctx.moveTo(x(t), y(valueAt(t)));
        else ctx.lineTo(x(t), y(valueAt(t)));
      }
      ctx.stroke();
    });
    ctx.setLineDash([]);
    ctx.fillStyle = "#313d57";
    for (const point of observations) {
      ctx.beginPath();
      ctx.arc(x(point.t), y(point.observed), 3.3, 0, 2 * Math.PI);
      ctx.fill();
    }
  }

  function draw() {
    if (!experiment) return;
    const { slow, fast } = experiment.fit.best;
    drawPlot("product-plot", [
      t => Kinetics.concentrations(fast, slow, t).c,
      t => Kinetics.concentrations(slow, fast, t).c
    ], experiment.samples, null);
    const aPoint = experiment.aReading ? [{ t: experiment.optimum, observed: experiment.aReading.measured }] : [];
    drawPlot("reactant-plot", [t => Math.exp(-fast * t), t => Math.exp(-slow * t)], aPoint, experiment.optimum);
  }

  function run() {
    const read = id => byId(id).valueAsNumber;
    const k1 = read("k1"), k2 = read("k2"), duration = read("duration");
    const sigma = read("sigma") / 100, seed = read("seed");
    const mode = byId("noise-model").value;
    const samples = Kinetics.simulate(k1, k2, duration, 25, sigma, seed, mode);
    const fit = Kinetics.fitProduct(samples, sigma, mode);
    const { slow, fast } = fit.best;
    const chosen = Kinetics.design(slow, fast, duration, sigma, mode);
    const optimum = chosen === null ? null : chosen.t;
    experiment = { k1, k2, duration, sigma, seed, mode, samples, fit, optimum, aReading: null };
    byId("status").textContent = "当前数据：k₁ = " + fmt(k1) + "，k₂ = " + fmt(k2) +
      " min⁻¹，窗口 " + duration + " min，" + (mode === "low" ? "低浓度额外噪声" : "恒定绝对噪声") + "，σ = " + percent(sigma) + "，种子 " + seed + "。";
    byId("fit-description").textContent = slow === fast
      ? "网格拟合的最佳组合是两步均为 " + fmt(fast) + " min⁻¹。交换顺序得到同一组参数。"
      : "最佳组合的两种顺序为 (" + fmt(fast) + ", " + fmt(slow) + ") 与 (" + fmt(slow) + ", " +
        fmt(fast) + ") min⁻¹。两种顺序的 C 预测在所有时刻重合。";
    byId("candidate-summary").textContent = "查看全部 " + fit.accepted.length + " 个可接受的有序组合";
    fillTable("candidates", fit.accepted.map(r => [fmt(r.k1), fmt(r.k2), fmt(r.rmse, 5)]));
    fillTable("observations", samples.map(p => [fmt(p.t, 3), fmt(p.observed, 5),
      fmt(Kinetics.concentrations(fast, slow, p.t).c, 5)]));
    const designText = optimum === null
      ? "最佳组合的两个速率相等。两种顺序给出完全相同的 A 预测，窗口内各时刻的区分力都是零。"
      : "针对上述最佳速率对，建议在 " + fmt(optimum) + " min 取样，" + (sigma === 0 ? "此时无噪声预测相差最大" : "此时按两条预测合并标准差计算的区分指标最大") + "。两组分别剩下初始浓度的 " +
        percent(Math.exp(-fast * optimum)) + " 和 " + percent(Math.exp(-slow * optimum)) + "。";
    byId("design-description").textContent = designText;
    byId("compare-note").textContent = sigma === 0
      ? "本轮无噪声，实际取样按绝对差最大设计。下表假设换用基线 σ = 3% 的仪器，作为单独的对照。"
      : "下表两种仪器均使用当前基线 σ = " + percent(sigma) + "。";
    fillTable("comparison", ["constant", "low"].map(model => {
      const d = Kinetics.design(slow, fast, duration, sigma === 0 ? .03 : sigma, model);
      const name = model === "low" ? "低浓度额外噪声" : "恒定绝对噪声";
      return d ? [name, fmt(d.t, 3), fmt(d.fastMean, 3) + " ± " + fmt(d.fastSD, 3),
        fmt(d.slowMean, 3) + " ± " + fmt(d.slowSD, 3), fmt(d.score, 2)] : [name, "时间无差别", "同速", "同速", "0"];
    }));
    byId("measure").disabled = optimum === null;
    byId("measurement").hidden = true;
    draw();
  }

  function measure() {
    const { k1, sigma, seed, optimum, fit, mode } = experiment;
    if (optimum === null) return;
    const { slow, fast } = fit.best;
    const result = Kinetics.sampleA(k1, slow, fast, optimum, sigma, seed, mode);
    experiment.aReading = result;
    const choice = { fast: "更支持第一步较快的候选", slow: "更支持第一步较慢的候选" };
    let message = "A 的模拟读数为 " + percent(result.measured) + " [A]₀，按所选噪声模型" + (choice[result.closer] || "两组并列") + "。";
    message += " 两种预测的绝对残差分别为 " + percent(result.fastError) + " 和 " + percent(result.slowError) + " [A]₀。";
    if (sigma > 0 && result.slowPrediction - result.fastPrediction <= 2 * (result.fastSD + result.slowSD)) {
      message += " 两个候选各自的 ±2 标准差读数范围重叠，重复实验可能改变判断。";
    }
    if (sigma > 0 && result.fastError > 2 * result.fastSD && result.slowError > 2 * result.slowSD) {
      message += " 本次读数在两组预测各自的 ±2 标准差范围以外。";
    }
    byId("reading-result").textContent = message;
    const joint = Kinetics.refitWithA(fit, optimum, result.measured, sigma);
    const orders = new Set(joint.accepted.map(r => r.k1 === r.k2 ? "两步同速" : r.k1 > r.k2 ? "第一步较快" : "第一步较慢"));
    byId("joint-result").textContent = "把 C 和这一次 A 的读数联合起来，在全部 1,600 个组合中重新比较拟合分数。最佳组合为 (" +
      fmt(joint.best.k1) + ", " + fmt(joint.best.k2) + ") min⁻¹；按同一容差保留 " + joint.accepted.length +
      " 个组合，覆盖的顺序为" + [...orders].join("、") + "。";
    byId("measurement").hidden = false;
    byId("measure").disabled = true;
    draw();
  }

  byId("settings").addEventListener("submit", event => { event.preventDefault(); run(); });
  byId("measure").addEventListener("click", measure);
  window.addEventListener("resize", draw);
  if (new URLSearchParams(window.location.search).get("case") === "compare") {
    byId("sigma").value = "3";
    byId("noise-model").value = "low";
  }
  run();
})();
