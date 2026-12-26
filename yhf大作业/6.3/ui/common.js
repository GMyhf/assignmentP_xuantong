"use strict";

const UI = (() => {
  const id = name => document.getElementById(name);
  const escape = value => String(value).replace(/[&<>"']/g, char =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  const fixed = (value, places = 2) => Number(value).toFixed(places);
  const compact = (value, places = 3) => String(Number(fixed(value, places)));
  const pct = (value, places = 1) => fixed(value * 100, places) + "%";
  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
  const icons = {
    activity: "M2 13h5l3-9 4 16 3-10 2 3h3",
    molecule: "M12 2.7 20 7v10l-8 4.3L4 17V7z M7.5 9v6 M10 6.8l2-1.1 4.5 2.5 M11 17.4l1 .6 4.5-2.5",
    layers: "m3 8 9-5 9 5-9 5z M3 12l9 5 9-5 M3 16l9 5 9-5",
    book: "M5 3h14v18H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm-2 15a2 2 0 0 1 2-2h14M8 3v13",
    help: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM9 9a3 3 0 1 1 5 2.2c-1.5 1.2-2 1.2-2 2.8M12 17h.01",
    bookmark: "M6 3h12v18l-6-4-6 4z M9 9h6M12 6v6",
    tune: "M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zM13 15h4v4h-4z",
    upload: "M12 16V3m-5 5 5-5 5 5 M4 14v6h16v-6",
    download: "M12 3v13m-5-5 5 5 5-5 M4 16v5h16v-5",
    arrow: "M4 12h16m-6-6 6 6-6 6",
    chevron: "m6 9 6 6 6-6",
    next: "m9 5 7 7-7 7",
    prev: "m15 5-7 7 7 7",
    play: "M7 4v16l13-8z",
    pause: "M7 5v14m10-14v14",
    undo: "M4 11a8.5 8.5 0 1 1 2 7M4 4v7h7",
    zoom: "M3 9V3h6M15 3h6v6M21 15v6h-6M9 21H3v-6",
    closezoom: "M9 3v6H3M21 9h-6V3M15 21v-6h6M3 15h6v6",
    cross: "M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0ZM12 2v5m0 10v5M2 12h5m10 0h5M12 12h.01",
    flask: "M8 3h8M10 3v6l-6 10a1.3 1.3 0 0 0 1.2 2h13.6a1.3 1.3 0 0 0 1.2-2L14 9V3M8 14h8",
    clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l3 2",
    plus: "M5 12h14M12 5v14",
    x: "M6 6l12 12M6 18 18 6",
    check: "m5 12 4 4L19 6",
    shield: "M12 2 4 5v6c0 5 4 9 8 11 4-2 8-6 8-11V5zM8.5 11.5l2.5 2.5 4.5-5",
    tip: "M9 18h6M10 21h4M9 15c0-2-4-3-4-7a7 7 0 0 1 14 0c0 4-4 5-4 7z",
    trash: "M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
    grid: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
    wave: "M2 12h3l1-4 3 11 3-16 3 18 3-13 1 4h3",
    filter: "M3 5h18l-7 8v6l-4 2v-8z",
    move: "M12 3v18M3 12h18m-4-4 4 4-4 4M7 8l-4 4 4 4m1-9 4-4 4 4M8 17l4 4 4-4",
    atom: "M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM3 11c0-4 6-9 11-8m7 10c0 4-6 9-11 8M4 17l2 3 3-2M20 7l-2-3-3 2",
    print: "M7 8V3h10v5M7 18H3V8h18v10h-4M7 14h10v7H7zM17 11h1"
  };

  function icon(name, size = 18) {
    return `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[name]}"/></svg>`;
  }
  document.querySelectorAll("[data-icon]").forEach(node => { node.outerHTML = icon(node.dataset.icon); });

  function options(items, selected) {
    return items.map(([value, label]) => `<option value="${escape(value)}"${String(value) === String(selected) ? " selected" : ""}>${escape(label)}</option>`).join("");
  }
  function cases(items, selected, onChange) {
    id("cases").innerHTML = `<label class="case-select">${icon("layers")}<select id="case" aria-label="选择实验案例">${options(items, selected)}</select>${icon("chevron", 15)}</label>`;
    id("case").onchange = e => onChange(e.target.value);
  }
  function tabs(name, items, value) {
    return `<div class="seg" id="${name}">${items.map(([key, label]) =>
      `<button data-key="${key}" type="button" aria-pressed="${key === value}">${label}</button>`).join("")}</div>`;
  }
  function setTab(name, value) {
    id(name).querySelectorAll("[data-key]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.key === value)));
  }
  function bindTabs(name, onChange) {
    id(name).onclick = e => {
      const b = e.target.closest("button[data-key]");
      if (!b || b.disabled) return;
      setTab(name, b.dataset.key);
      onChange(b.dataset.key);
    };
  }
  function stage(items, value, heading = "") {
    return `<section class="stage" id="stage">
      <div class="stage-bar">${tabs("views", items, value)}
        <div class="stage-tools">${heading}<button class="square" id="expand" aria-label="放大图表" title="放大图表">${icon("zoom")}</button></div>
      </div>
      <div id="visual"></div>
      <div class="readouts" id="readouts"></div>
    </section>`;
  }
  function zoom(redraw = () => {}) {
    const dialog = id("zoom"), stage = id("stage"), parent = stage.parentElement;
    const button = id("expand");
    function sync(open) {
      button.innerHTML = icon(open ? "closezoom" : "zoom");
      button.setAttribute("aria-label", open ? "还原图表" : "放大图表");
      button.title = button.getAttribute("aria-label");
      redraw();
    }
    button.onclick = () => {
      if (dialog.open) { dialog.close(); return; }
      dialog.append(stage);
      dialog.showModal();
      sync(true);
    };
    dialog.onclose = () => {
      if (!dialog.contains(stage)) return;
      if (!parent.isConnected) { dialog.replaceChildren(); return; }
      parent.prepend(stage);
      sync(false);
      button.focus({ preventScroll: true });
    };
  }
  function readout(label, value, unit = "") {
    return `<div><span>${label}</span><strong>${value}${unit ? `<small> ${unit}</small>` : ""}</strong></div>`;
  }
  function title(name, question) {
    document.title = name + " · 析微";
    id("title").textContent = name;
    id("question").textContent = question;
    id("actions").replaceChildren();
  }

  function dialog(titleText, content, wide = false) {
    id("dialog-title").textContent = titleText;
    id("dialog-body").innerHTML = content;
    const el = id("modal");
    el.classList.toggle("wide", wide);
    if (!el.open) el.showModal();
    el.scrollTop = 0;
    return id("dialog-body");
  }
  let toastTimer;
  function toast(message) {
    clearTimeout(toastTimer);
    id("toast").textContent = message;
    id("toast").hidden = false;
    toastTimer = setTimeout(() => { id("toast").hidden = true; }, 3100);
  }

  function download(name, content, mime = "text/plain;charset=utf-8") {
    const blob = new Blob([content], { type: mime });
    const a = document.createElement("a");
    a.download = name;
    a.href = URL.createObjectURL(blob);
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  function table(headers, rows, className = "") {
    const cells = (tag, values) => values.map(v => `<${tag}>${v}</${tag}>`).join("");
    return `<div class="scroll-table ${className}"><table><thead><tr>${cells("th", headers)}</tr></thead>
      <tbody>${rows.map(row => `<tr>${cells("td", row)}</tr>`).join("")}</tbody></table></div>`;
  }
  function sliderFill(element) {
    const rate = (Number(element.value) - Number(element.min)) / (Number(element.max) - Number(element.min));
    element.style.setProperty("--pct", (rate * 100) + "%");
  }
  function requireRange(value, min, max, integer = false) {
    if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
      throw new Error("记录中的参数超出范围。");
    }
    return value;
  }
  return { id, escape, fixed, compact, pct, clamp, icon, options, cases, tabs, bindTabs, setTab, stage,
    zoom, readout, title, dialog, toast, download, table, sliderFill, requireRange };
})();
