"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {generateCandidates, describe, canonicalKey, possiblePeakCounts, mismatches, nextExperiments} = require("../models/spectroscopy.js");

test("generates every C4–C6 carbon skeleton once and obeys valence", () => {
  for (const [n, count] of [[4,2],[5,3],[6,5]]) {
    const list = generateCandidates(n);
    assert.equal(list.length,count);
    assert.equal(new Set(list.map(c=>canonicalKey(c.graph))).size,count);
    for (const c of list) {
      assert.ok(c.name);
      assert.equal(c.graph.length,n);
      assert.equal(c.graph.reduce((sum,row)=>sum+row.length,0),2*(n-1));
      assert.ok(c.graph.every(row=>row.length>0 && row.length<=4));
    }
  }
});

test("rooted-tree grouping agrees with all adjacency-preserving permutations", () => {
  for (const n of [4,5,6]) for (const c of generateCandidates(n)) {
    const orbits = c.graph.map(() => new Set());
    function permute(order, unused) {
      if (!unused.length) {
        if (c.graph.every((neighbors,i)=>neighbors.every(j=>c.graph[order[i]].includes(order[j])))) {
          order.forEach((node,i)=>orbits[i].add(node));
        }
        return;
      }
      for (const node of unused) permute([...order,node], unused.filter(i=>i!==node));
    }
    permute([], Array.from({length:n},(_,i)=>i));
    for (const group of c.groups) for (const i of group) assert.deepEqual(orbits[i],new Set(group));
    const reversed = [...c.graph].reverse().map(row=>row.map(i=>n-1-i));
    assert.equal(canonicalKey(reversed),canonicalKey(c.graph));
    assert.equal(describe(reversed).name,c.name);
  }
});

test("all five hexane fingerprints match hand assignments", () => {
  const expected = {
    "正己烷":[3,0,1,2], "2-甲基戊烷":[5,1,3,2], "3-甲基戊烷":[4,1,3,1],
    "2,2-二甲基丁烷":[4,0,2,1], "2,3-二甲基丁烷":[2,1,2,0]
  };
  for (const c of generateCandidates(6)) assert.deepEqual([c.peaks,c.dept90,c.positive,c.negative],expected[c.name]);
});

test("unmeasured, observed zero and inconsistent evidence stay distinct", () => {
  const candidates = generateCandidates(6);
  const filter = e => candidates.filter(c=>mismatches(c,e).length===0);
  assert.equal(filter({peaks:4, dept90:null}).length,2);
  assert.deepEqual(filter({peaks:4, dept90:0}).map(c=>c.name),["2,2-二甲基丁烷"]);
  assert.deepEqual(filter({peaks:4, dept90:1}).map(c=>c.name),["3-甲基戊烷"]);
  assert.equal(filter({peaks:4, dept90:2}).length,0);
});

test("both optimal follow-up experiments resolve the four-signal pair", () => {
  const e={peaks:4};
  const candidates=generateCandidates(6).filter(c=>!mismatches(c,e).length);
  const options=nextExperiments(candidates,e);
  assert.deepEqual(options.map(o=>o.name),["DEPT-90","DEPT-135"]);
  assert.ok(options.every(o=>o.worst===1));
  assert.deepEqual([...options[1].partitions.keys()].sort(),["2/1","3/1"]);
  assert.deepEqual(nextExperiments([],e),[]);
  assert.deepEqual(nextExperiments([candidates[0]],e),[]);
  assert.deepEqual(nextExperiments([candidates[0],candidates[0]],e),[]);
});

test("unsupported carbon counts are rejected", () => {
  for (const n of [0,3,11,4.5,NaN]) assert.throws(()=>generateCandidates(n), RangeError);
});

test("three observed broadband peaks give one exact and one conditional hexane candidate", () => {
  const candidates = generateCandidates(6);
  const strict = {peaks:3};
  const uncertain = {...strict, allowMissingQuaternary:true};
  const filter = e => candidates.filter(c => !mismatches(c,e).length);
  assert.deepEqual(filter(strict).map(c => c.name), ["正己烷"]);
  const survivors = filter(uncertain);
  assert.deepEqual(survivors.map(c => c.name).sort(), ["正己烷","2,2-二甲基丁烷"].sort());
  assert.equal(survivors.filter(c => c.peaks === 3).length,1);
  assert.deepEqual(filter({...uncertain, positive:2, negative:1}).map(c => c.name),["2,2-二甲基丁烷"]);
  assert.equal(filter({...uncertain, positive:2, negative:2}).length,0);
  assert.deepEqual(nextExperiments(survivors,uncertain).map(o => o.name),["DEPT-135"]);
});

test("only quaternary environments allow one missing broadband peak", () => {
  const model = {allowMissingQuaternary:true};
  for (const n of [4,5,6]) for (const c of generateCandidates(n)) {
    const expectedWeak = ["2,2-二甲基丙烷", "2,2-二甲基丁烷"].includes(c.name);
    assert.deepEqual(possiblePeakCounts(c,{}),[c.peaks]);
    assert.deepEqual(possiblePeakCounts(c,model), expectedWeak ? [c.peaks,c.peaks-1] : [c.peaks]);
    assert.deepEqual(mismatches(c,{...model,peaks:c.peaks}),[]);
    assert.deepEqual(mismatches(c,{...model,peaks:c.peaks-2}),["peaks"]);
    assert.deepEqual(mismatches(c,{...model,dept90:c.dept90+1}),["dept90"]);
  }
});

test("overlapping possible readings remove the ideal broadband recommendation", () => {
  const evidence = {dept90:0};
  const candidates = generateCandidates(6).filter(c => !mismatches(c,evidence).length);
  const ideal = nextExperiments(candidates,evidence);
  assert.deepEqual(ideal.map(o => o.name),["宽带去耦 ¹³C","DEPT-135"]);
  const robust = nextExperiments(candidates,{...evidence, allowMissingQuaternary:true});
  assert.deepEqual(robust.map(o => o.name),["DEPT-135"]);
  assert.deepEqual([...robust[0].partitions.keys()].sort(),["1/2","2/1"]);
  assert.equal(robust[0].worst,1);
});
