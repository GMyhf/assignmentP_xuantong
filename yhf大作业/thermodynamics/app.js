"use strict";

(() => {
  const { analyze, phaseBounds, freeEnergy, sampleCurve, lowerHull, criticalPoint } = Thermodynamics;
  const byId = id => document.getElementById(id);
  const compare = typeof location !== "undefined" && new URLSearchParams(location.search).get("case") === "compare";
  const model = { temperature: 450, interaction: 10, composition: 0.4, asymmetry: compare ? 0.18 : 0 };
  const teal = "#007768", blue = "#225783", orange = "#ae481e", ink = "#253935";
  const stateText = {
    stable: ["稳定均相", "该总组成的均相已达到最低自由能。"],
    metastable: ["亚稳均相 · 平衡时分为两相", "小幅组成波动会提高自由能，但分成下列两相可降低总自由能。"],
    unstable: ["不稳定均相 · 平衡时分为两相", "自由能曲率为负，微小的组成波动即可降低自由能。"],
    binodal: ["共存边界", "均相接触公切线。此处第二相的平衡比例恰好为零。"],
    spinodal: ["失稳边界 · 平衡时分为两相", "此处均相自由能的二阶导数为零，处在亚稳与不稳定组成之间。"],
    critical: ["临界点", "两支共存线与两支失稳线会合，两相组成相同。"]
  };
  function pretty(value) {
    return Number(value.toPrecision(6)).toString();
  }
  function axis(min, max, count) {
    return Array.from({ length: count + 1 }, (_, i) => min + (max - min) * i / count);
  }
  function svgTag(name, attrs, children = "") {
    const props = Object.entries(attrs).map(([k, v]) => `${k}="${v}"`).join(" ");
    return `<${name} ${props}>${children}</${name}>`;
  }
  function plotBase(ymin, ymax, yUnit, yTicks) {
    const left = 70, right = 502, top = 30, bottom = 277;
    const px = x => left + x * (right - left);
    const py = y => bottom - (y - ymin) * (bottom - top) / (ymax - ymin);
    const line = (x1, y1, x2, y2, style) => svgTag("line", { x1, y1, x2, y2, ...style });
    const label = (x, y, s, anchor = "middle") =>
      svgTag("text", { x, y, fill: ink, "font-size": 12, "text-anchor": anchor }, s);
    let axes = label(left, 16, yUnit, "start");
    for (const y of yTicks) {
      axes += line(left, py(y), right, py(y), { stroke: "#dce6e2" });
      axes += label(left - 6, py(y) + 4, Number(y.toFixed(2)).toString(), "end");
    }
    axes += line(left, top, left, bottom, { stroke: ink }) + line(left, bottom, right, bottom, { stroke: ink });
    for (const x of axis(0, 1, 5)) {
      axes += line(px(x), bottom, px(x), bottom + 4, { stroke: ink });
      axes += label(px(x), bottom + 19, x.toFixed(1));
    }
    axes += label((left + right) / 2, bottom + 43, "B 的摩尔分数 x");
    function path(points, color, width, dash = "") {
      const d = points.map(([x,y], i) => `${i ? "L" : "M"}${px(x).toFixed(3)},${py(y).toFixed(3)}`).join(" ");
      return svgTag("path", { d, fill: "none", stroke: color, "stroke-width": width, "stroke-dasharray": dash });
    }
    function dot(x, y, color, r, fill = color) {
      return svgTag("circle", { cx: px(x), cy: py(y), r, fill, stroke: color, "stroke-width": 1.6 });
    }
    function diamond(x, y) {
      const cx = px(x), cy = py(y), r = 5.4;
      return svgTag("path", { d: `M${cx},${cy-r}l${r},${r}l-${r},${r}l-${r},-${r}z`, fill: orange, stroke: "#fff" });
    }
    return { axes, path, dot, diamond };
  }

  function energyChart(T, omega, L, x, result) {
    const points = sampleCurve(T, omega, 400, L);
    const gValues = points.map(p => p.g / 1000);
    const min = Math.min(...gValues, result.equilibrium / 1000);
    const max = Math.max(...gValues, result.homogeneous / 1000);
    const pad = Math.max(0.005, (max - min) * 0.08);
    const p = plotBase(min - pad, max + pad, "ΔG 混合（kJ/mol）", axis(min, max, 4));
    const coords = curve => curve.map(({x, g}) => [x, g / 1000]);
    let drawing = p.axes + p.path(coords(points), blue, 3) + p.path(coords(lowerHull(points)), "#748b84", 1.8, "2 4");
    if (result.regime === "below") {
      const [a, b] = result.binodal;
      const ga = freeEnergy(T, omega, a, L) / 1000, gb = freeEnergy(T, omega, b, L) / 1000;
      drawing += p.path([[a, ga], [b, gb]], orange, 2.5) + p.dot(a, ga, orange, 3) + p.dot(b, gb, orange, 3);
    }
    drawing += p.dot(x, result.equilibrium / 1000, ink, 7, "#fff") + p.diamond(x, result.homogeneous / 1000);
    byId("free-chart").innerHTML = drawing;
  }

  // Sweep temperatures independently of the free-energy sampling grid.
  // A quadratic temperature mesh resolves the sharp turn near Tc.
  let diagram = null;
  function phaseChart(T, omega, L, x, result) {
    const tc = result.tc, min = 100, max = Math.ceil(Math.max(tc * 1.13, T * 1.08) / 50) * 50;
    if (!diagram || diagram.omega !== omega || diagram.L !== L) {
      const bounds = axis(0, 1, 128).map(q => {
        const temp = tc - (tc - min) * (1 - q) ** 2;
        return { temp, ...phaseBounds(temp, omega, L) };
      });
      diagram = { omega, L, bounds };
    }
    const p = plotBase(min, max, "温度（K）", axis(min, max, 4));
    let drawing = p.axes;
    for (const [name, color, dash] of [["binodal", teal, ""], ["spinodal", blue, "6 4"]]) {
      for (const side of [0, 1]) {
        drawing += p.path(diagram.bounds.map(r => [r[name][side], r.temp]), color, 2.5, dash);
      }
    }
    if (result.fractions) {
      const [a, b] = result.binodal;
      drawing += p.path([[a, T], [b, T]], orange, 1.8) + p.dot(a, T, orange, 3) + p.dot(b, T, orange, 3);
    }
    drawing += p.dot(result.xc, tc, ink, 4) + p.diamond(x, T);
    byId("phase-chart").innerHTML = drawing;
  }

  function render() {
    const { temperature: T, interaction, composition: x } = model;
    const omega = interaction * 1000, L = model.asymmetry * omega;
    const r = analyze(T, omega, x, L);
    byId("phase-status").textContent = stateText[r.state][0];
    byId("explanation").textContent = stateText[r.state][1];
    const formatComposition = value => value < 1 && value > 0.999999 ? "1 − " + pretty(1-value) : pretty(value);
    const interval = ends => ends ? ends.map(formatComposition).join(" / ") : "无";
    const props = [
      ["临界温度 Tc", pretty(r.tc) + " K"], ["临界组成 xc", pretty(r.xc)], ["共存组成 xα / xβ", interval(r.binodal)],
      ["失稳边界组成", interval(r.spinodal)],
      ["平衡相比例（摩尔）", r.fractions ? "α " + pretty(100*r.fractions[0]) + "% · β " + pretty(100*r.fractions[1]) + "%" : "均相 100%"],
      ["均相 ΔG", pretty(r.homogeneous / 1000) + " kJ/mol"], ["平衡 ΔG", pretty(r.equilibrium / 1000) + " kJ/mol"],
      ["均相自由能曲率", Number.isFinite(r.curvature) ? pretty(r.curvature / 1000) + " kJ/mol" : "+∞（端点极限）"]
    ];
    if (r.regime === "below") {
      const [a,b] = r.binodal;
      const mu = L === 0 ? 0 : (freeEnergy(T,omega,b,L)-freeEnergy(T,omega,a,L))/(b-a);
      props.push(["公切线斜率", pretty(mu/1000) + " kJ/mol"]);
    }
    byId("metrics").innerHTML = props.map(([key, val]) => `<div><dt>${key}</dt><dd>${val}</dd></div>`).join("");
    energyChart(T, omega, L, x, r);
    phaseChart(T, omega, L, x, r);
  }

  function sync() {
    byId("input-error").hidden = true;
    for (const [key, value] of Object.entries(model)) {
      byId(key).value = String(value);
      byId(key + "-slider").value = value;
      byId(key).removeAttribute("aria-invalid");
    }
    render();
  }
  for (const key of Object.keys(model)) {
    const input = byId(key), slider = byId(key + "-slider");
    slider.addEventListener("input", () => { model[key] = Number(slider.value); sync(); });
    input.addEventListener("change", () => {
      if (!Number.isFinite(input.valueAsNumber) || !input.validity.valid) {
        const error = byId("input-error");
        error.textContent = `请输入 ${input.min} 至 ${input.max} 的数值。图表保留最近一次有效输入。`;
        error.hidden = false;
        input.setAttribute("aria-invalid", "true");
        return;
      }
      model[key] = input.valueAsNumber;
      sync();
    });
  }
  function preset(T, x) {
    model.temperature = T; model.composition = x;
    sync();
  }
  const critical = () => criticalPoint(model.interaction * 1000, model.interaction * 1000 * model.asymmetry);
  byId("preset-low").onclick = () => preset(0.75 * critical().tc, 0.4);
  byId("preset-meta").onclick = () => {
    const T = 0.75 * critical().tc, omega = model.interaction*1000, r = phaseBounds(T, omega, omega*model.asymmetry);
    preset(T, (r.binodal[0] + r.spinodal[0]) / 2);
  };
  byId("preset-critical").onclick = () => { const c = critical(); preset(c.tc, c.xc); };
  byId("preset-high").onclick = () => preset(1.2 * critical().tc, critical().xc);
  byId("preset-asymmetric").onclick = () => { model.asymmetry = 0.18; sync(); };
  byId("preset-symmetric").onclick = () => { model.asymmetry = 0; sync(); };
  sync();
})();
