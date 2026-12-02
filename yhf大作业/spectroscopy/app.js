"use strict";
(() => {
  const get = id => document.getElementById(id);
  const labels = {peaks: "¹³C 总峰", dept90: "DEPT-90", positive: "135 正峰", negative: "135 负峰"};
  const keys = Object.keys(labels);
  const letter = i => String.fromCharCode(65 + i);
  const types = ["", "CH₃", "CH₂", "CH", "季碳"];
  const colors = ["#156454", "#9e561e", "#505789", "#754768", "#426a27", "#4e6771"];

  function skeleton(candidate) {
    const {graph, groups} = candidate;
    let chain = [];
    function visit(node, path) {
      const next = [...path, node];
      if (next.length > chain.length) chain = next;
      for (const neighbor of graph[node]) {
        if (neighbor !== path[path.length - 1]) visit(neighbor, next);
      }
    }
    graph.forEach((_, i) => visit(i, []));
    const pts = new Map();
    chain.forEach((node, i) => {
      const x = 28 + i * 264 / (chain.length - 1);
      pts.set(node, [x, 72]);
      const branches = graph[node].filter(n => !chain.includes(n));
      branches.forEach((n, j) => pts.set(n, [x, j ? 118 : 26]));
    });
    const edges = graph.flatMap((neighbors, a) => neighbors.filter(b => b > a).map(b => {
      const [x1,y1] = pts.get(a), [x2,y2] = pts.get(b);
      return '<line x1="'+x1+'" y1="'+y1+'" x2="'+x2+'" y2="'+y2+'" stroke="#7a8881" stroke-width="2"/>';
    }));
    const circles = groups.flatMap((nodes, i) => nodes.map(n => {
      const [x,y] = pts.get(n);
      return '<circle cx="'+x+'" cy="'+y+'" r="14" fill="'+colors[i]+'"/><text x="'+x+'" y="'+(y+5)+'" text-anchor="middle" fill="white" font-size="14">'+letter(i)+'</text>';
    }));
    return '<svg viewBox="0 0 320 146" role="img" aria-label="'+candidate.name+'的碳骨架，字母标出碳环境">'+edges.join("")+circles.join("")+'</svg>';
  }

  function needsMissingPeak(candidate, evidence) {
    return evidence.allowMissingQuaternary && evidence.peaks != null && candidate.peaks !== evidence.peaks
      && Spectroscopy.possiblePeakCounts(candidate, evidence).includes(evidence.peaks);
  }

  function missingReason(candidate, evidence) {
    const group = candidate.groups.findIndex(nodes => candidate.graph[nodes[0]].length === 4);
    return "依赖漏峰假设：季碳 "+letter(group)+" 未检出时，理想 "+candidate.peaks+" 峰可观测为 "+evidence.peaks+" 峰。";
  }

  function card(candidate, evidence) {
    const groups = candidate.groups.map((group, i) => letter(i)+" · "+types[candidate.graph[group[0]].length]+" × "+group.length);
    const condition = needsMissingPeak(candidate, evidence) ? '<p class="weak-peak">'+missingReason(candidate,evidence)+'</p>'
      : (evidence.allowMissingQuaternary ? '<p>全部已填读数与理想峰数相符。</p>' : '');
    return '<article class="molecule"><h3>'+candidate.name+'</h3>'+skeleton(candidate)+'<p>'+groups.join("　")+'</p>'+condition+'</article>';
  }

  function render() {
    const n = Number(get("carbon-count").value);
    const all = Spectroscopy.generateCandidates(n);
    const evidence = Object.fromEntries(keys.map(key => [key,get(key).value === "" ? null : Number(get(key).value)]));
    evidence.allowMissingQuaternary = get("missing-quaternary").checked;
    get("hexane-reference").hidden = n !== 6 || evidence.peaks !== 3;
    const remaining = all.filter(c => Spectroscopy.mismatches(c,evidence).length === 0);
    get("result").textContent = "保留 "+remaining.length+" / "+all.length+" 个候选";
    const conditionalCount = remaining.filter(c => needsMissingPeak(c, evidence)).length;
    get("match-summary").textContent = evidence.allowMissingQuaternary
      ? "与全部已填理想峰数相符 "+(remaining.length-conditionalCount)+" 个，依赖弱季碳漏检 "+conditionalCount+" 个。" : "";
    get("structures").innerHTML = remaining.map(c => card(c, evidence)).join("") || "<p>现有证据与所有候选均有冲突，可在下方核对各项读数。</p>";
    const options = Spectroscopy.nextExperiments(remaining, evidence);
    let advice = "所有已支持的实验都不能继续缩小当前候选范围。";
    if (!remaining.length) advice = "检查峰数、实验条件及分子式，或撤回一条证据。";
    if (remaining.length === 1) advice = conditionalCount
      ? "在限定的烷烃中，唯一相容的候选依赖一个季碳漏检。可复测宽带碳谱核实这项假设。"
      : "给定分子式、观测假设和建模范围，当前证据留下一个候选。";
    if (options.length) {
      advice = options.map(o => '<p><strong>'+o.name+'</strong>　最坏情况下剩 '+o.worst+' 个候选。'+
        [...o.partitions].map(([reading,count]) => "读数 "+reading+" → "+count+" 个").join("，")+"。</p>").join("");
    }
    if (evidence.allowMissingQuaternary && options.some(o => o.keys.includes("peaks"))) {
      advice += "<p>同一结构的季碳可能检出或漏检，因此一个候选可以同时计入两种读数。推荐按人数最多的读数组计算。</p>";
    }
    get("recommendation").innerHTML = advice;
    get("all").innerHTML = all.map(c => {
      const mismatch = Spectroscopy.mismatches(c,evidence);
      let info = '<strong class="structure-state">保留</strong>';
      if (mismatch.length) {
        info = mismatch.map(k => {
          const allowed = k === "peaks" ? Spectroscopy.possiblePeakCounts(c,evidence).join(" 或 ") : c[k];
          return labels[k]+" 预计 "+allowed+"，实测 "+evidence[k];
        }).join("、");
      } else if (needsMissingPeak(c,evidence)) info = missingReason(c,evidence);
      else if (evidence.allowMissingQuaternary) info = "保留 · 已填读数完全匹配";
      return '<tr><th scope="row">'+c.name+'</th><td>'+c.peaks+'</td><td>'+c.dept90+'</td><td>'+c.positive+' / '+c.negative+'</td><td>'+info+'</td></tr>';
    }).join("");
  }
  for (const key of keys) {
    const select = get(key);
    select.add(new Option("未测", ""));
    for (let count = 0; count <= 6; count++) select.add(new Option(String(count), String(count)));
    select.addEventListener("change", render);
  }
  function clearEvidence() {for (const key of keys) get(key).value = "";}
  function example(weakPeak) {
    clearEvidence();
    get("carbon-count").value="6";
    get("peaks").value=weakPeak ? "3" : "4";
    get("missing-quaternary").checked=weakPeak;
    render();
  }
  get("example").addEventListener("click",() => example(false));
  get("compare").addEventListener("click",() => example(true));
  get("missing-quaternary").addEventListener("change",render);
  get("clear").addEventListener("click",()=>{clearEvidence();render();});
  get("carbon-count").addEventListener("change",()=>{clearEvidence();render();});
  example(new URLSearchParams(location.search).get("case") === "compare");
})();

