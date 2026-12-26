"use strict";

const Notebook = (() => {
  const {id, icon, dialog, escape} = UI;
  const prefix = "xiwei.notebook.v1.";
  const volatile = new Map();
  const titles = {quantum:"量子化学", kinetics:"反应动力学", spectroscopy:"有机谱学", phase:"相平衡"};
  const format = "xiwei-experiment-v1";
  const dates = stamp => new Date(stamp).toLocaleString("zh-CN",{hour12:false});

  function list() {
    const entries = new Map();
    try {
      for (let i=0; i<localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key?.startsWith(prefix)) continue;
        try {
          const record = JSON.parse(localStorage.getItem(key));
          if (record?.format === format && prefix+record.id === key && Object.hasOwn(titles,record.lab)) {
            entries.set(record.id,record);
          }
        } catch { /* A malformed entry cannot prevent reading the rest. */ }
      }
    } catch { /* Some browsers disallow persistence for file URLs. */ }
    for (const [key,value] of volatile) entries.set(key,value);
    return [...entries.values()].sort((a,b) => b.stamp-a.stamp);
  }
  function updateCounter() { id("count").textContent = list().length; }
  window.addEventListener("storage", updateCounter);
  updateCounter();

  function capture() {
    const figures = [];
    const targets = id("visual").querySelectorAll("svg[role=img], canvas");
    for (const el of targets) {
      if (!el.clientWidth || el.closest("[hidden]")) continue;
      const label = el.getAttribute("aria-label") || "实验图形";
      if (el.tagName.toLowerCase() === "canvas") {
        figures.push({ label, src:el.toDataURL("image/png") });
      } else {
        const clone = el.cloneNode(true);
        clone.setAttribute("width", el.clientWidth);
        clone.setAttribute("height", el.clientHeight);
        clone.setAttribute("xmlns","http://www.w3.org/2000/svg");
        clone.setAttribute("font-family","Microsoft YaHei, sans-serif");
        const bytes = unescape(encodeURIComponent(new XMLSerializer().serializeToString(clone)));
        figures.push({label,src:"data:image/svg+xml;base64,"+btoa(bytes)});
      }
    }
    return figures;
  }
  function save(lab, app) {
    app.pause?.();
    const record = { format, lab, id:crypto.randomUUID(), stamp:Date.now(), state:app.snapshot(),
      ...app.summary(), note:"", figures:capture() };
    dialog("保存实验记录",`<p class="note"><b>${escape(record.headline)}</b><br>${escape(record.result)}</p>
      <label class="form-field">记录名称<input type="text" id="record-name" maxlength="80" value="${escape(record.title)}"></label>
      <label class="form-field">我的判断与依据<textarea id="record-note" rows="4" maxlength="3000" placeholder="哪条观测改变了你的判断？还有哪些解释说得通？"></textarea></label>
      <p class="small muted">记录包含当前参数、读数和图表。导出 JSON 后，可以在另一台设备载入并继续实验。</p>
      <div class="dialog-actions"><button class="light" id="quick-json">${icon("download",16)}导出 JSON</button><button class="primary" id="commit-note">${icon("check",16)}写入记录本</button></div>`);
    function read() {
      record.note = id("record-note").value.trim();
      record.title = id("record-name").value.trim() || record.title;
      return record;
    }
    id("quick-json").onclick = () => exportJSON(read());
    id("commit-note").onclick = () => {
      read();
      try {
        localStorage.setItem(prefix+record.id,JSON.stringify(record));
        UI.toast("已写入实验记录");
      } catch {
        volatile.set(record.id,record);
        UI.toast("浏览器存储不可用，已暂存本页。请在关闭前导出 JSON。");
      }
      id("modal").close();
      updateCounter();
    };
  }
  function exportJSON(record) {
    const {format, lab, state, title, note} = record;
    UI.download(lab+"-experiment.json",JSON.stringify({format,lab,state,title,note},null,2),"application/json");
  }
  function facts(record) {
    return UI.table(["项目","记录值"],record.facts.map(row=>row.map(escape)));
  }
  function figureTags(record) {
    return (record.figures || []).filter(f => /^data:image\/(png|svg\+xml);base64,[a-zA-Z0-9+/=]+$/.test(f.src)).map(f =>
      `<figure><img src="${f.src}" alt="${escape(f.label)}"><figcaption>${escape(f.label)}</figcaption></figure>`).join("");
  }
  function exportReport(record) {
    const file = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
      <title>${escape(record.title)}</title>
      <style>body{font:15px/1.7 "Microsoft YaHei",sans-serif;max-width:850px;margin:32px auto;padding:0 18px;color:#142236}h1{font-size:26px}
      h2{font-size:19px}p,td,th,h1{overflow-wrap:anywhere}figure{margin:18px 0;break-inside:avoid}img{box-sizing:border-box;display:block;max-width:100%;max-height:440px;margin:auto;background:#111b2d;padding:14px;border-radius:10px}
      table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid #ced7e1;padding:6px 10px;text-align:left}tr,h2{break-inside:avoid}th:first-child,td:first-child{width:27%}figcaption,small{color:#506277}
      figcaption{text-align:center;font-size:12px}.note{white-space:pre-wrap}button{float:right;padding:8px 13px;border:1px solid #d3dbea;border-radius:8px;background:white}
      @media print{body{margin:0;font-size:11pt}button{display:none}img{print-color-adjust:exact;-webkit-print-color-adjust:exact}h2{break-after:avoid}}@page{size:A4;margin:16mm}</style>
      <body><button onclick="window.print()">打印 / 另存 PDF</button><small>析微 · ${titles[record.lab]}　${escape(dates(record.stamp))}</small>
      <h1>${escape(record.title)}</h1><h2>${escape(record.headline)}</h2><p>${escape(record.result)}</p>
      ${figureTags(record)}<h2>条件与结果</h2>${facts(record)}
      ${record.note ? `<h2>我的判断与依据</h2><p class="note">${escape(record.note)}</p>` : ""}
      <p><small>本页按记录时的模型和输入生成。完整精度的复现实验可从记录本另存为 JSON。</small></p></body></html>`;
    UI.download(record.lab+"-report.html",file,"text/html;charset=utf-8");
  }
  function compare(a,b) {
    const collect = record => {
      const items = new Map();
      for (const [key,value] of record.facts) {
        const prior = items.get(key);
        items.set(key, prior ? prior + " · " + value : value);
      }
      return items;
    };
    const x = collect(a), y = collect(b);
    const keys = new Set([...x.keys(), ...y.keys()]);
    const comparisons = [...keys].map(key => {
      const changed = x.get(key) !== y.get(key);
      return [changed ? `<b class="changed">${escape(key)}</b>` : escape(key),
        escape(x.get(key) ?? "—"), escape(y.get(key) ?? "—")];
    });
    return UI.table(["条件 / 结果",escape(a.title),escape(b.title)], comparisons, "comparison");
  }

  function browse(restore,labs) {
    const records = list();
    const card = (record,i) => `<article class="record" data-index="${i}">
      <div class="between"><small>${escape(dates(record.stamp))} · ${titles[record.lab]}${volatile.has(record.id) ? " · 本页暂存" : ""}</small>
      <label><input type="checkbox" class="for-compare"> 对比</label></div>
      <h3>${escape(record.title)}</h3>
      <p>${escape(record.headline)}</p>${record.note ? `<p class="personal">${escape(record.note)}</p>` : ""}
      <div class="row"><button data-open="restore" class="primary">恢复实验</button><button data-open="report" class="light">导出报告</button>
      <button data-open="json" class="light">导出 JSON</button><button data-open="delete" class="square" aria-label="删除该记录">${icon("trash",16)}</button></div></article>`;
    const body = dialog("实验记录",`<div class="between wrap-line">
      <label class="button light">${icon("upload",16)}载入 JSON<input id="load-json" type="file" accept=".json" class="file-input"></label>
      <span class="small muted">勾选同一实验的两条记录，即可并排核对条件。</span></div>
      <p id="record-error" hidden class="bad" role="alert"></p>
      <div id="compare-records" hidden></div>
      ${records.length ? records.map(card).join("") : '<p class="note">还没有记录。在实验页选择“保存记录”，就能写下判断、恢复现场或导出报告。</p>'}`,true);
    const error = text => { id("record-error").hidden = !text; id("record-error").textContent = text; };
    id("load-json").onchange = async e => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        if (f.size > 1000000) throw new Error("实验记录过大。");
        const item = JSON.parse(await f.text());
        if (!e.target.isConnected) return;
        if (item?.format !== format || !Object.hasOwn(labs,item.lab)) throw new Error("请选择由析微导出的实验 JSON。");
        const valid = labs[item.lab].validate(item.state);
        if (labs[item.lab].prepare) {
          const input=e.target;
          const status=document.createElement("p");
          status.setAttribute("role","status");
          status.textContent="正在复算记录中的模型…";
          input.disabled=true;
          id("record-error").before(status);
          try { await labs[item.lab].prepare(valid); }
          finally { input.disabled=false;status.remove(); }
          if (!input.isConnected || !id("modal").open) return;
        }
        restore(item.lab,valid);
        if (item.note || item.title) {
          save(item.lab,labs[item.lab]);
          id("record-name").value = String(item.title || "").slice(0,80);
          id("record-note").value = String(item.note || "").slice(0,3000);
          id("dialog-title").textContent = "已恢复实验 · 可保存到本机";
        } else UI.toast("已恢复实验");
      } catch (err) {
        if (e.target.isConnected) error("载入失败，请检查 JSON 文件及实验参数。");
      }
    };
    body.querySelectorAll(".record").forEach((el,i) => {
      const rec = records[i];
      el.querySelector(".for-compare").onchange = event => {
        const selected = [...body.querySelectorAll(".for-compare:checked")].map(c=>records[c.closest(".record").dataset.index]);
        if (selected.length > 2 || new Set(selected.map(r=>r.lab)).size > 1) {
          event.target.checked = false;
          error("请选择同一实验下的两条记录。");
          return;
        }
        error("");
        id("compare-records").hidden = selected.length !== 2;
        if (selected.length === 2) {
          id("compare-records").innerHTML = compare(...selected);
          id("modal").scrollTop = 0;
        }
      };
      el.onclick = event => {
        const action = event.target.closest("button")?.dataset.open;
        if (action === "restore") {
          try { restore(rec.lab,rec.state); }
          catch { error("这条记录的参数无效。"); }
        }
        if (action === "json") exportJSON(rec);
        if (action === "report") exportReport(rec);
        if (action === "delete" && confirm("删除记录“" + rec.title + "”？")) {
          if (!volatile.delete(rec.id)) {
            try { localStorage.removeItem(prefix+rec.id); }
            catch { error("暂时无法移除记录。"); return; }
          }
          updateCounter();
          browse(restore,labs);
        }
      };
    });
  }
  return {save,browse};
})();
