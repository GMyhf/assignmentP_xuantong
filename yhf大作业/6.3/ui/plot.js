"use strict";

const Plot = (() => {
  const { clamp, compact } = UI;
  const ink = "#e7ebf8", muted = "#a7b3c9";
  const lime = "#c6f685", blue = "#82baff", peach = "#ffab82", violet = "#b8a3ff", teal = "#56dfc7";
  const point = v => Number(v).toFixed(2);
  function line(x1, y1, x2, y2, stroke, width = 1, dash = "") {
    return `<line x1="${point(x1)}" y1="${point(y1)}" x2="${point(x2)}" y2="${point(y2)}"
      stroke="${stroke}" stroke-width="${width}" stroke-dasharray="${dash}"/>`;
  }
  function label(x, y, text, color = muted, anchor = "middle", size = 11, weight = 450) {
    return `<text x="${point(x)}" y="${point(y)}" text-anchor="${anchor}" font-size="${size}" font-weight="${weight}" fill="${color}">${UI.escape(text)}</text>`;
  }
  function dot(x, y, fill, radius = 4, border = "#141e31", width = 1.8) {
    return `<circle cx="${point(x)}" cy="${point(y)}" r="${radius}" fill="${fill}" stroke="${border}" stroke-width="${width}"/>`;
  }
  function path(coords, stroke, width = 2, dash = "", fill = "none") {
    if (!coords.length) return "";
    const d = coords.map(([x, y], i) => (i ? "L" : "M") + point(x) + "," + point(y)).join(" ");
    return `<path d="${d}" stroke="${stroke}" fill="${fill}" stroke-width="${width}" stroke-dasharray="${dash}" stroke-linejoin="round" stroke-linecap="round"/>`;
  }
  const axisValues = (min, max, n) => Array.from({length:n+1}, (_, i) => min + (max - min) * i / n);
  function ticks(min, max, count = 5) {
    const raw = (max - min) / count;
    const scale = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 1.5, 2, 2.5, 3, 4, 5, 10].find(v => v * scale >= raw - raw * 1e-12) * scale;
    const values = [];
    for (let i = Math.ceil(min / step - 1e-10); i * step <= max + step * 1e-10; i++) values.push(i * step);
    return values;
  }

  function graph(el, {x, y, xlabel, ylabel, xTicks, yTicks, left, top = 32, bottom = 42, right = 22, minHeight = 180,
      xFormat = v => compact(v, 3), yFormat = v => compact(v, 3)}) {
    const w = Math.max(el.clientWidth, 220), h = Math.max(el.clientHeight, minHeight);
    const l = left ?? (w < 450 ? 38 : 49), r = w - right, b = h - bottom;
    const px = value => l + (value - x[0]) / (x[1] - x[0]) * (r - l);
    const py = value => b - (value - y[0]) / (y[1] - y[0]) * (b - top);
    const map = ([a, v]) => [px(a), py(v)];
    const xs = xTicks || ticks(...x, w < 440 ? 4 : 7);
    const ys = yTicks || ticks(...y, 5);
    let grid = "";
    for (const a of xs) {
      grid += line(px(a), top, px(a), b, "#2a374d", 1, "2 5");
      grid += label(px(a), b + 17, xFormat(a));
    }
    for (const v of ys) {
      grid += line(l, py(v), r, py(v), v === 0 ? "#526079" : "#2d3950");
      grid += label(l - 9, py(v) + 4, yFormat(v), muted, "end");
    }
    grid += label(l, 15, ylabel, muted, "start", 11);
    grid += label((l + r) / 2, h - 3, xlabel, muted, "middle", 11);
    function draw(content, description) {
      el.innerHTML = `<svg viewBox="0 0 ${w} ${h}" width="100%" height="100%" role="img" aria-label="${UI.escape(description)}">${grid}${content}</svg>`;
    }
    function pick(fn) {
      function update(event) {
        const rect = el.getBoundingClientRect();
        const fx = clamp(((event.clientX - rect.left) * w / rect.width - l) / (r - l), 0, 1);
        const fy = clamp((b - (event.clientY - rect.top) * h / rect.height) / (b - top), 0, 1);
        fn(x[0] + fx * (x[1] - x[0]), y[0] + fy * (y[1] - y[0]));
      }
      el.classList.add("interactive");
      el.onpointerdown = e => {
        if (e.button !== 0) return;
        el.setPointerCapture(e.pointerId);
        update(e);
      };
      el.onpointermove = e => { if (el.hasPointerCapture(e.pointerId)) update(e); };
      el.onpointerup = e => { if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId); };
    }
    function curve(points, ...styles) { return path(points.map(map), ...styles); }
    function cursor(value, text, color = ink) {
      const width = Math.max(68, text.length * 7 + 20);
      // Leave room for the y-axis title on a narrow phone or at t ≈ 0.
      const titleWidth = [...ylabel].reduce((s,c)=>s+(c.charCodeAt(0)>127?12:7),0);
      const x = Math.min(w-width/2-1,Math.max(px(value),l+titleWidth+12+width/2));
      const leader = Math.abs(x-px(value))>width/2-4 ?
        line(px(value),top-5,x,20,color,1) : "";
      return leader + line(px(value), top - 5, px(value), b, color, 1.3, "4 4") +
        `<rect x="${x - width / 2}" y="0" width="${width}" height="23" rx="6" fill="${color}"/>` +
        label(x, 15.5, text, "#142136", "middle", 11.5, 700);
    }
    return { w, h, l, r, b, top, px, py, map, draw, curve, pick, cursor };
  }
  function key(color, name, type = "line") {
    return `<span class="legend-item"><i class="key ${type}" style="--key:${color}"></i>${name}</span>`;
  }
  function watch(el, draw) {
    let width = -1, height = -1;
    const observer = new ResizeObserver(([entry]) => {
      const current = entry.contentRect;
      if (width === current.width && height === current.height) return;
      width = current.width;
      height = current.height;
      if (el.isConnected && width > 0) draw();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }
  return { ink, muted, lime, blue, peach, violet, teal, line, label, dot, path, ticks, key, axisValues, graph, watch };
})();
