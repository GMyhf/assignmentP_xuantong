"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const S=require("../models/spectroscopy.js");
const G=require("../models/geometry.js");
const libs=new Map(Array.from({length:7},(_,i)=>[i+4,S.generateCandidates(i+4)]));
const all=[...libs.values()].flat();
const seven={peaks:3,dept90:1,positive:2,negative:1};
const sig=c=>[c.peaks,c.dept90,c.positive,c.negative].join("/");
const numbers=[2,3,5,9,18,35,75];

test("147 distinct unlabeled alkane trees; degrees, connectivity and hydrogen counts agree",()=>{
  assert.equal(all.length,147);
  assert.deepEqual([...libs.values()].map(a=>a.length),numbers);
  assert.equal(new Set(all.map(c=>c.code)).size,147);
  for (const [n,candidates] of libs) {
    for (const {graph,groups,code} of candidates) {
      const edges=graph.flat().length;
      assert.equal(edges,2*n-2);
      assert.ok(graph.every(a=>a.length>0 && a.length<=4));
      assert.equal(graph.reduce((s,a)=>s+4-a.length,0),2*n+2);
      const seen=new Set([0]);
      for(const i of seen) for(const j of graph[i]) seen.add(j);
      assert.equal(seen.size,n);
      assert.equal(new Set(groups.flat()).size,n);
      const reversed=graph.slice().reverse().map(a=>a.map(i=>n-1-i).reverse());
      assert.equal(S.canonicalKey(reversed),code);
    }
  }
});
test("independent permutation search confirms equivalence classes through C8",()=>{
  // Simultaneously build a bijection and reject it at the first disagreement
  // in adjacency. This does not use the canonical form or rooted encodings.
  for (const c of all.filter(x=>x.graph.length<=8)) {
    const g=c.graph, n=g.length;
    const seen=g.map(()=>new Set()), permutation=[];
    function visit() {
      const i=permutation.length;
      if(i===n) {permutation.forEach((v,j)=>seen[j].add(v));return;}
      for(let j=0;j<n;j++) {
        if(g[j].length!==g[i].length || permutation.includes(j)) continue;
        if(permutation.some((image,k)=>g[i].includes(k)!==g[j].includes(image))) continue;
        permutation.push(j);visit();permutation.pop();
      }
    }
    visit();
    for (const group of c.groups) for (const i of group) assert.deepEqual(seen[i],new Set(group),c.name);
  }
});
test("ideal DEPT and carbon counts can lose information even without missing peaks",()=>{
  const signatureCounts=[...libs.values()].map(list=>new Set(list.map(sig)).size);
  assert.deepEqual(signatureCounts,[2,3,5,8,16,27,41]);
  for (const list of libs.values()) {
    const paths=list.map(c=>[...c.fragments.keys()].sort().join("/"));
    assert.equal(new Set(paths).size,list.length);
  }
});
test("the two C7 candidates are separated by CH3–CH2 in both orientations",()=>{
  const all7=libs.get(7);
  const {matches}=S.diagnose(all7,seven);
  assert.deepEqual(matches.map(c=>c.name),["2,4-二甲基戊烷","3-乙基戊烷"]);
  assert.equal(S.nextExperiments(matches,seven).length,0);
  assert.equal(S.bestFragments(matches)[0].key,"12");
  assert.equal(matches[1].fragments.get("12").length,3);
  assert.equal(S.fragmentLabel("12"),"CH₃–CH₂");
  for (const state of [false,true]) {
    const m=S.diagnose(all7,{...seven,links:{"12":state}}).matches;
    assert.deepEqual(m,[matches[Number(state)]]);
  }
});
test("C8 count collision: a CH2–CH2 bond isolates 2,3-dimethylhexane",()=>{
  const {matches}=S.diagnose(libs.get(8),{peaks:7,dept90:2,positive:5,negative:2});
  assert.deepEqual(matches.map(c=>c.name),["2,3-二甲基己烷","2,4-二甲基己烷"]);
  assert.deepEqual(matches.map(m=>m.fragments.has("22")),[true,false]);
});
test("a shortest-path calculation independently reconstructs all 2–4 atom fragments",()=>{
  for (const {graph,fragments} of all) {
    const alt=new Map();
    for (let start=0;start<graph.length;start++) {
      const q=[[start]], seen=new Set([start]);
      for(const path of q) {
        if(path.length===4) continue;
        for(const v of graph[path.at(-1)]) {
          if(seen.has(v)) continue;
          seen.add(v);
          const p=path.concat(v);q.push(p);
          if(v<=start) continue;
          const a=p.map(i=>graph[i].length);
          const canonical=[a.join(""),a.reverse().join("")].sort()[0];
          alt.set(canonical,(alt.get(canonical)||0)+1);
        }
      }
    }
    assert.deepEqual(alt,new Map([...fragments].map(([k,v])=>[k,v.length])));
  }
});
test("all reported minimum repairs agree with brute-force constraint removal",()=>{
  const evidence={peaks:3,dept90:2,positive:4,negative:2,links:{"12":false,"14":true}};
  const keys=["peaks","dept90","positive","negative","12","14"];
  const candidates=libs.get(7);
  const {matches,repairs}=S.diagnose(candidates,evidence);
  assert.equal(matches.length,0);
  const possible=[];
  for(let mask=0;mask<2**keys.length;mask++) {
    const e=structuredClone(evidence);
    const removed=keys.filter((k,i)=>mask&(1<<i));
    for(const k of removed) { delete e[k];delete e.links[k]; }
    if(candidates.some(c=>!S.mismatches(c,e).length)) possible.push(removed.sort());
  }
  const min=Math.min(...possible.map(p=>p.length));
  const expected=new Set(possible.filter(p=>p.length===min).map(p=>p.join()));
  assert.deepEqual(new Set(repairs.map(r=>r.keys.sort().join())),expected);
});
test("memoized decision tree identifies every leaf and reaches the optimal worst depth",()=>{
  const validate=node=>{
    if (!node.key) {assert.equal(node.items.length,1);return 0;}
    for (const c of node.yes.items) assert.ok(c.fragments.has(node.key));
    for (const c of node.no.items) assert.ok(!c.fragments.has(node.key));
    assert.equal(node.yes.items.length+node.no.items.length,node.items.length);
    return 1+Math.max(validate(node.yes),validate(node.no));
  };
  for (const list of [libs.get(4),libs.get(5),libs.get(6),libs.get(7),libs.get(10).slice(0,14)]) {
    const root=S.decisionTree(list);
    assert.equal(root.depth,validate(root));
    assert.equal(root.depth,Math.ceil(Math.log2(list.length)));
  }
  assert.equal(S.decisionTree(libs.get(8)),null);
  assert.equal(S.decisionTree([]).depth,0);
  assert.equal(S.decisionTree([all[0],all[0]]).depth,Infinity);
});
test("idealized 3D coordinates preserve each C–C length, tetrahedral angle and distinct site",()=>{
  for (const candidate of all) {
    const points=G.embed(candidate);
    const pts=G.turn(points,-1.3,.42,2.27);
    const v=(i,j)=>pts[i].map((x,k)=>x-pts[j][k]);
    for (let i=0;i<pts.length;i++) {
      for (let j=0;j<i;j++) assert.ok(Math.hypot(...v(i,j))>.99);
      const neighbors=candidate.graph[i];
      for(const j of neighbors) {
        const axis=v(j,i);
        assert.ok(Math.abs(Math.hypot(...axis)-1)<1e-12);
        for(const k of neighbors) if (j<k) {
          const other=v(k,i);
          const dot=axis.reduce((s,x,m)=>s+x*other[m],0);
          assert.ok(Math.abs(dot+1/3)<1e-12);
        }
      }
    }
    const projection=G.orientation(candidate);
    for(let i=0;i<pts.length;i++) for(let j=0;j<i;j++) {
      assert.ok(Math.hypot(projection[i][0]-projection[j][0],projection[i][1]-projection[j][1])>.47,candidate.name);
    }
  }
});
test("unknown samples give reproducible evidence, do not leak the answer and tolerate uninformative measurements",()=>{
  const U=require("../models/challenge.js");
  const a=U.make(libs.get(7),7);
  const b=U.make(libs.get(7),7);
  for(const key of ["carbon","dept90","dept135"]) a.query(key);
  const split=a.status();
  assert.deepEqual(split.history.map(h=>h.after),[2,2,2]);
  assert.equal(split.tip.name,"CH₃–CH₂");
  assert.equal(split.depth,1);
  assert.throws(()=>a.query("dept135"));
  assert.throws(()=>a.query("invalid"));
  const first=a.query("12");
  for(const key of ["12","dept135","carbon","dept90"]) if(!b.status().finished) b.query(key);
  assert.equal(first.matches[0].code,b.status().matches[0].code);
  assert.equal(first.finished,true);
  assert.throws(()=>a.query("carbon"));
  assert.throws(()=>U.make(libs.get(7),0));
});
test("all 147 hidden cases are identifiable with the offered fragment strategy",()=>{
  const U=require("../models/challenge.js");
  for(const list of libs.values()) {
    const found=new Set();
    for(let seed=1;seed<=2000 && found.size<list.length;seed++) {
      const index=(Math.imul(seed,2654435761)>>>0)%list.length;
      if (found.has(index)) continue;
      const mystery=U.make(list,seed);
      let status=mystery.status();
      while (!status.finished) {
        const count=status.matches.length;
        status=mystery.query(status.paths[0].key);
        assert.ok(status.matches.length<count);
      }
      assert.equal(status.matches[0].code,list[index].code);
      found.add(index);
    }
    assert.equal(found.size,list.length);
  }
});

test("reference assignments follow the straight chain from terminal sites, preserving solvent columns",()=>{
  assert.deepEqual(S.shifts[6].thf,[14.22,23.33,32.34]);
  assert.deepEqual(S.shifts[5].chloroform,[14.08,22.38,34.16]);
  for (const n of [5,6]) {
    const c=libs.get(n).find(o=>o.chain.length===n);
    for (const data of Object.values(S.shifts[n])) assert.equal(data.length,c.groups.length);
    assert.deepEqual([0,1,2].map(i=>c.groups.find(g=>g.includes(c.chain[i])).length),[2,2,n-4]);
  }
});
