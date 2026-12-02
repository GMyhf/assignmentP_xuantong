"use strict";

// The connectivity of each named reference is used only to attach the conventional name.
const Spectroscopy = (() => {
  const reference = [
    ["正丁烷", 4, []], ["2-甲基丙烷", 3, [1]],
    ["正戊烷", 5, []], ["2-甲基丁烷", 4, [1]], ["2,2-二甲基丙烷", 3, [1,1]],
    ["正己烷", 6, []], ["2-甲基戊烷", 5, [1]], ["3-甲基戊烷", 5, [2]],
    ["2,2-二甲基丁烷", 4, [1,1]], ["2,3-二甲基丁烷", 4, [1,2]]
  ];

  function extend(graph, parent) {
    const result = graph.map(neighbors => [...neighbors]);
    result[parent].push(graph.length);
    result.push([parent]);
    return result;
  }

  function rootedCode(graph, node, parent = -1) {
    const children = graph[node].filter(n => n !== parent)
      .map(n => rootedCode(graph, n, node)).sort();
    return "(" + children.join("") + ")";
  }

  function codes(graph) {
    return graph.map((_, i) => rootedCode(graph, i));
  }

  function canonicalKey(graph) {
    return codes(graph).sort()[0];
  }

  const names = new Map(reference.map(([name, chainSize, branches]) => {
    let graph = [[]];
    for (let i = 1; i < chainSize; i++) graph = extend(graph, i - 1);
    for (const parent of branches) graph = extend(graph, parent);
    return [canonicalKey(graph), name];
  }));

  function describe(graph) {
    const grouped = new Map();
    codes(graph).forEach((code, i) => {
      if (!grouped.has(code)) grouped.set(code, []);
      grouped.get(code).push(i);
    });
    const groups = [...grouped.values()];
    const degree = groups.map(group => graph[group[0]].length);
    return {
      name: names.get(canonicalKey(graph)), graph, groups,
      peaks: groups.length,
      dept90: degree.filter(d => d === 3).length,
      positive: degree.filter(d => d === 1 || d === 3).length,
      negative: degree.filter(d => d === 2).length
    };
  }

  function generateCandidates(n) {
    if (!Number.isInteger(n) || n < 4 || n > 6) throw new RangeError("支持 C4 至 C6 的无环饱和烷烃");
    let trees = [[[]]];
    for (let size = 2; size <= n; size++) {
      const next = new Map();
      for (const tree of trees) tree.forEach((neighbors, i) => {
        if (neighbors.length < 4) {
          const candidate = extend(tree, i);
          next.set(canonicalKey(candidate), candidate);
        }
      });
      trees = [...next.values()];
    }
    return trees.map(describe);
  }
  const experiments = [
    { name: "宽带去耦 ¹³C", keys: ["peaks"] },
    { name: "DEPT-90", keys: ["dept90"] },
    { name: "DEPT-135", keys: ["positive", "negative"] }
  ];

  function possiblePeakCounts(candidate, evidence) {
    const hasQuaternary = candidate.groups.some(group => candidate.graph[group[0]].length === 4);
    if (evidence.allowMissingQuaternary && hasQuaternary) return [candidate.peaks, candidate.peaks - 1];
    return [candidate.peaks];
  }

  function mismatches(candidate, evidence) {
    return experiments.flatMap(experiment => experiment.keys).filter(key => {
      if (evidence[key] == null) return false;
      if (key === "peaks") return !possiblePeakCounts(candidate, evidence).includes(evidence.peaks);
      return candidate[key] !== evidence[key];
    });
  }

  // Choose the experiment with the smallest remaining group in the worst case.
  // A single DEPT-135 acquisition provides both positive and negative counts.
  function nextExperiments(candidates, evidence) {
    if (candidates.length < 2) return [];
    const options = experiments.filter(experiment => experiment.keys.some(key => evidence[key] == null))
      .map(experiment => {
        const partitions = new Map();
        for (const candidate of candidates) {
          // A quaternary-bearing candidate can be compatible with two broadband readings.
          const readings = experiment.keys[0] === "peaks"
            ? possiblePeakCounts(candidate, evidence).map(String)
            : [experiment.keys.map(key => candidate[key]).join("/")];
          for (const reading of readings) {
            partitions.set(reading, 1 + (partitions.get(reading) || 0));
          }
        }
        const worst = Math.max(...partitions.values());
        return { ...experiment, worst, partitions };
      });
    const best = Math.min(...options.map(option => option.worst));
    return options.filter(option => option.worst === best && best < candidates.length);
  }
  return {generateCandidates, describe, canonicalKey, rootedCode, possiblePeakCounts, mismatches, nextExperiments};
})();
if (typeof module !== "undefined" && module.exports) module.exports = Spectroscopy;
