"use strict";

// The connectivity of each named reference is used only to attach the conventional name.
const Spectroscopy = (() => {
  const reference = [
    ["正丁烷", 4, []], ["2-甲基丙烷", 3, [1]],
    ["正戊烷", 5, []], ["2-甲基丁烷", 4, [1]], ["2,2-二甲基丙烷", 3, [1,1]],
    ["正己烷", 6, []], ["2-甲基戊烷", 5, [1]], ["3-甲基戊烷", 5, [2]],
    ["2,2-二甲基丁烷", 4, [1,1]], ["2,3-二甲基丁烷", 4, [1,2]],
    ["正庚烷", 7, []], ["2-甲基己烷", 6, [1]], ["3-甲基己烷", 6, [2]],
    ["3-乙基戊烷", 5, [2,5]], ["2,2-二甲基戊烷", 5, [1,1]],
    ["2,3-二甲基戊烷", 5, [1,2]], ["2,4-二甲基戊烷", 5, [1,3]],
    ["3,3-二甲基戊烷", 5, [2,2]], ["2,2,3-三甲基丁烷", 4, [1,1,2]],
    ["正辛烷", 8, []], ["2-甲基庚烷", 7, [1]], ["3-甲基庚烷", 7, [2]],
    ["4-甲基庚烷", 7, [3]], ["3-乙基己烷", 6, [2,6]],
    ["2,2-二甲基己烷", 6, [1,1]], ["2,3-二甲基己烷", 6, [1,2]],
    ["2,4-二甲基己烷", 6, [1,3]], ["2,5-二甲基己烷", 6, [1,4]],
    ["3,3-二甲基己烷", 6, [2,2]], ["3,4-二甲基己烷", 6, [2,3]],
    ["3-乙基-2-甲基戊烷", 5, [2,5,1]], ["3-乙基-3-甲基戊烷", 5, [2,5,2]],
    ["2,2,3-三甲基戊烷", 5, [1,1,2]], ["2,2,4-三甲基戊烷", 5, [1,1,3]],
    ["2,3,3-三甲基戊烷", 5, [1,2,2]], ["2,3,4-三甲基戊烷", 5, [1,2,3]],
    ["2,2,3,3-四甲基丁烷", 4, [1,1,2,2]], ["正壬烷", 9, []], ["正癸烷", 10, []]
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

  const carbonTypes = ["", "CH₃", "CH₂", "CH", "C"];

  // A path records the number of bonded carbons at each vertex. Identical
  // fragments read from opposite directions share a single key.
  function fragments(graph) {
    const found = new Map();
    function visit(path) {
      const node = path[path.length - 1];
      if (path.length > 1 && path[0] < node) {
        const code = path.map(i => graph[i].length).join("");
        const reverse = [...code].reverse().join("");
        const key = code < reverse ? code : reverse;
        if (!found.has(key)) found.set(key, []);
        found.get(key).push(path);
      }
      if (path.length < 4) {
        for (const next of graph[node]) {
          if (next !== path[path.length - 2]) visit([...path, next]);
        }
      }
    }
    graph.forEach((_, node) => visit([node]));
    return found;
  }

  function longestChain(graph) {
    let best = [];
    function walk(path) {
      const last = path[path.length - 1];
      if (path.length > best.length) best = path;
      for (const next of graph[last]) {
        if (next !== path[path.length - 2]) walk([...path, next]);
      }
    }
    graph.forEach((neighbors, node) => { if (neighbors.length === 1) walk([node]); });
    return best;
  }

  function condensed(graph, chain) {
    function branch(node, parent) {
      const children = graph[node].filter(i => i !== parent && !chain.includes(i));
      const sideChains = children.map(i => "(" + branch(i, node) + ")").sort();
      return carbonTypes[graph[node].length] + sideChains.join("");
    }
    return chain.map(i => branch(i, -1)).join("");
  }

  function describe(graph) {
    const grouped = new Map();
    codes(graph).forEach((code, i) => {
      if (!grouped.has(code)) grouped.set(code, []);
      grouped.get(code).push(i);
    });
    const groups = [...grouped.values()];
    const degree = groups.map(group => graph[group[0]].length);
    const chain = longestChain(graph);
    const formula = condensed(graph, chain);
    const code = canonicalKey(graph);
    return {
      name: names.get(code) || formula, graph, groups, code, chain, formula, fragments: fragments(graph),
      peaks: groups.length,
      dept90: degree.filter(d => d === 3).length,
      positive: degree.filter(d => d === 1 || d === 3).length,
      negative: degree.filter(d => d === 2).length
    };
  }

  function generateCandidates(n) {
    if (!Number.isInteger(n) || n < 4 || n > 10) throw new RangeError("支持 C4 至 C10 的无环饱和烷烃");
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
    const conflicts = experiments.flatMap(experiment => experiment.keys).filter(key => {
      if (evidence[key] == null) return false;
      if (key === "peaks") return !possiblePeakCounts(candidate, evidence).includes(evidence.peaks);
      return candidate[key] !== evidence[key];
    });
    for (const [key, present] of Object.entries(evidence.links || {})) {
      if (candidate.fragments.has(key) !== present) conflicts.push(key);
    }
    return conflicts;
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
  function fragmentLabel(key) {
    return [...key].map(d => carbonTypes[d]).join("–");
  }

  function bestFragments(candidates) {
    if (candidates.length < 2) return [];
    const counts = new Map();
    for (const c of candidates) {
      for (const key of c.fragments.keys()) counts.set(key, (counts.get(key) || 0) + 1);
    }
    return [...counts].filter(([, count]) => count < candidates.length).map(([key, yes]) => ({
      key, yes, no: candidates.length - yes, worst: Math.max(yes, candidates.length - yes)
    })).sort((a, b) => a.worst - b.worst || a.key.length - b.key.length || a.key.localeCompare(b.key));
  }

  // If evidence conflicts, count exactly how many constraints each skeleton
  // violates. Ties give all minimal repairs by number of withdrawn readings.
  function diagnose(candidates, evidence) {
    const rows = candidates.map(candidate => ({candidate, conflicts: mismatches(candidate, evidence)}));
    const min = Math.min(...rows.map(row => row.conflicts.length));
    const matches = rows.filter(row => !row.conflicts.length).map(row => row.candidate);
    const repairs = new Map();
    if (min > 0) {
      for (const row of rows.filter(row => row.conflicts.length === min)) {
        const key = row.conflicts.join("/");
        if (!repairs.has(key)) repairs.set(key, { keys: row.conflicts, candidates: [] });
        repairs.get(key).candidates.push(row.candidate);
      }
    }
    return { rows, matches, repairs: [...repairs.values()] };
  }

  // D(S) = 1 + min_f max(D(S with f), D(S without f)).
  // This is a decision tree for ideal, error-free fragment queries. A locally
  // balanced split need not yield the best downstream decisions.
  function decisionTree(candidates) {
    if (candidates.length > 14) return null;
    const queries = bestFragments(candidates).map(({key}) => ({
      key, mask: candidates.reduce((m,c,i)=> c.fragments.has(key) ? m | (1<<i) : m,0)
    }));
    const memo = new Map();
    function solve(mask) {
      if (memo.has(mask)) return memo.get(mask);
      const items = candidates.filter((_,i)=> (mask & (1<<i)) !== 0);
      let best = {items, depth:items.length < 2 ? 0 : Infinity};
      const seen = new Set();
      for (const q of queries) {
        const yes = mask & q.mask, no = mask ^ yes;
        if (!yes || !no || seen.has(yes)) continue;
        seen.add(yes);
        seen.add(no);
        const left = solve(yes), right = solve(no);
        const depth = 1 + Math.max(left.depth,right.depth);
        const worst = Math.max(left.items.length,right.items.length);
        if (depth < best.depth || (depth === best.depth && worst < best.worst)) {
          best = {items,depth,worst,key:q.key,yes:left,no:right};
        }
      }
      memo.set(mask,best);
      return best;
    }
    return solve((1<<candidates.length)-1);
  }

  // Table 2, Fulmer et al., Organometallics 2010, DOI 10.1021/om100106e.
  // In order from a terminal carbon to the center of the straight chain.
  const shifts = {
    5: {thf:[14.18,23.00,34.87], chloroform:[14.08,22.38,34.16]},
    6: {thf:[14.22,23.33,32.34], chloroform:[14.14,22.70,31.64]}
  };

  return { generateCandidates, describe, canonicalKey, rootedCode, possiblePeakCounts, mismatches,
    nextExperiments, bestFragments, fragmentLabel, diagnose, carbonTypes, decisionTree, shifts };
})();
if (typeof module !== "undefined" && module.exports) module.exports = Spectroscopy;
