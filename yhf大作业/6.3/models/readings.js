"use strict";

const Readings = (() => {
  const numberPattern = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
  const example = [
    "time,C", "0,0", "0.4,0.008", "0.85,0.022", "1.6,0.079",
    "2.2,0.113", "3.4,0.221", "5.7,0.363", "8.5,0.526", "12,0.672", "15,0.756"
  ].join("\n");
  // Deliberate model failure: the product falls much faster than 1% noise explains.
  const counterexample = [
    "time,C", "0,0.002", "1,0.038", "2,0.103", "3,0.194", "5,0.318",
    "7,0.456", "9,0.538", "11,0.439", "13,0.368", "15,0.272"
  ].join("\n");

  function parse(source) {
    if (typeof source !== "string" || source.length > 100000) throw new RangeError("请提供 100,000 字符以内的读数表。");
    const lines = source.replace(/^\uFEFF/, "").split(/\r\n?|\n/);
    const data = [], extras = [];
    let columns = null, separator;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
      if (columns === null) {
        separator = line.includes("\t") ? "\t" : ",";
        columns = line.split(separator).map(field => field.trim().replace(/^"([^"]*)"$/, "$1").toUpperCase());
        if (!["TIME", "T", "时间", "TIME_MIN"].includes(columns[0]) ||
            !columns.includes("C") || columns.slice(1).some(c => !["A", "B", "C"].includes(c)) ||
            new Set(columns).size !== columns.length) {
          throw new Error("首行应为 time,C 或 time,A,B,C。时间在第一列，列名不能重复。");
        }
        continue;
      }
      const fields = line.split(separator).map(field => field.trim().replace(/^"([^"]*)"$/, "$1"));
      const fail = msg => { throw new Error("第 " + (i + 1) + " 行，" + msg); };
      if (fields.length !== columns.length) fail("列数与表头不一致。");
      if (!numberPattern.test(fields[0])) fail("时间需要填写数值。");
      const t = Number(fields[0]);
      if (!Number.isFinite(t) || t < 0 || t > 10000) fail("时间范围为 0 至 10,000 min。");
      if (fields.slice(1).every(v => !v)) fail("请至少填写一个读数。");
      for (let j = 1; j < fields.length; j++) {
        if (fields[j] === "") continue;
        const observed = Number(fields[j]);
        if (!numberPattern.test(fields[j]) || !Number.isFinite(observed) || Math.abs(observed) > 5) {
          fail("请填写相对初始浓度的数值，1 表示 100%。仅允许 −5 到 5。");
        }
        const channel = columns[j];
        if (channel === "C") data.push({ t, observed });
        else extras.push({ t, channel, observed });
        if (data.length + extras.length > 512) fail("最多支持 512 个读数。");
      }
    }
    if (new Set(data.map(r => r.t)).size < 3) throw new Error("至少需要三个不同时刻的 C 读数。");
    const duration = Math.max(...data.map(r => r.t), ...extras.map(r => r.t));
    if (duration < 0.001) throw new Error("观测窗口至少为 0.001 min。");
    data.sort((a, b) => a.t - b.t);
    return { data, extras, duration };
  }

  function encode(data, extras) {
    const table = ["time,A,B,C"];
    for (const {t, observed} of data) table.push([t, "", "", observed].join(","));
    for (const {t, channel, observed} of extras) {
      table.push([t, ...["A", "B", "C"].map(c => c === channel ? observed : "")].join(","));
    }
    return table.join("\r\n") + "\r\n";
  }

  return { parse, encode, example, counterexample };
})();
if (typeof module === "object") module.exports = Readings;
