"use strict";
const test=require("node:test"), assert=require("node:assert/strict");
const R=require("../models/q-raman.js"), N=require("../models/q-nuclear.js");
const B=require("../tools/quantum-benchmark.cjs");
const p=N.potentials("polar"),systems=Object.fromEntries(N.isotopologues.map(id=>[id,N.isotope(p,id)]));
const trial=(key,tol=2.5,guard=true)=>R.identify(systems,R.samples[key].peaks,tol,guard);
test("input supports a single CSV column, pasted lists and UTF-8 BOM",()=>{
  for (const str of ["\uFEFFshift_cm-1\r\n354.373\r\n587.027\n","587.027,354.373","587.027，354.373",
      "587.027 3.54373e2","峰位\n354.373\n587.027"]) assert.deepEqual(R.parse(str),[354.373,587.027]);
});
test("duplicates, wrong units, empty strings, improper values and excess rows are rejected",()=>{
  for (const input of ["",".","1e8","400 nm","=1+200","354,354","-354","81","null","Infinity","1".repeat(8200),null]) {
    assert.throws(()=>R.parse(input));
  }
  assert.throws(()=>R.validate([NaN]));assert.throws(()=>R.validate(Array.from({length:31},(_,i)=>200+i)));
  assert.throws(()=>R.identify(systems,[243],6));
});
test("alignment agrees with an exhaustive recursive search on small ambiguous spectra",()=>{
  function enumerate(o,l,t,i=0,j=0) {
    if(i===o.length) return R.penalties.missing*(l.length-j);
    if(j===l.length) return R.penalties.spurious*(o.length-i);
    const a=(o[i]-l[j].shift)/o[i];
    return Math.min(
      enumerate(o,l,t,i+1,j)+R.penalties.spurious,
      enumerate(o,l,t,i,j+1)+R.penalties.missing,
      Math.abs(a)<=t ? enumerate(o,l,t,i+1,j+1)+(a/t)**2:Infinity
    );
  }
  for (const obs of [[],[120,122,124],[200,203,211],[150,201,276,385]]) {
    for (const predicted of [[],[121],[121,121.5,122,122.5],[198,204,206,209,212]]) {
      const lines=predicted.map(shift=>({shift})),fit=R.align(obs,lines,.035);
      assert.ok(Math.abs(fit.cost-enumerate(obs,lines,.035))<1e-12);
      assert.equal(fit.pairs.length+fit.unmatched.length,obs.length);
      assert.equal(fit.pairs.length+fit.absent.length,lines.length);
      assert.equal(new Set(fit.pairs.map(r=>r.index)).size,fit.pairs.length);
      assert.equal(new Set(fit.pairs.map(r=>r.shift)).size,fit.pairs.length);
    }
  }
});
test("not a greedy nearest-neighbour match when two observations compete",()=>{
  const lines=[{shift:200},{shift:205}],fit=R.align([203,205],lines,.025);
  assert.equal(fit.pairs.length,2);
  assert.deepEqual(fit.pairs.map(r=>r.shift),[200,205]);
});
test("two independent full and partial pure-gas tables recover H2 and D2",()=>{
  for (const [k,id] of [["A","H2"],["B","D2"]]) {
    for(const fit of [trial(k),R.identify(systems,B.external[id])]) {
      assert.equal(fit.accepted,true);assert.deepEqual(fit.best.species,[id]);
      assert.equal(fit.best.unmatched.length,0);
      assert.equal(fit.models.length,8);
      assert.deepEqual(fit.best.pairs.map(x=>x.j),fit.obs.map((_,i)=>i));
    }
  }
});
test("synthetic combination skips a decoy and two missing D2 peaks",()=>{
  const fit=trial("C");
  assert.equal(fit.accepted,true);assert.deepEqual(fit.best.species,["H2","D2"]);
  assert.deepEqual(fit.best.unmatched.map(i=>fit.obs[i]),[703.2]);
  assert.deepEqual(fit.best.absent.filter(l=>l.id==="D2").map(p=>p.j),[2,5]);
  assert.equal(fit.best.pairs.length,8);
  assert.ok(Math.abs(fit.best.rmse-5.363)<.001);
});
test("abstention for a lone peak, too tight a tolerance and empty model",()=>{
  assert.equal(trial("D").accepted,false);assert.equal(trial("A",.25).accepted,false);
  const none=R.identify(systems,[101,110,112,129]);assert.equal(none.best.mask,0);assert.equal(none.accepted,false);
});
test("relative-residual consistency catches E but F remains a documented false positive",()=>{
  assert.equal(trial("E",2.5,false).accepted,true);
  const e=trial("E");assert.equal(e.accepted,false);assert.ok(e.scatter>.0075);
  const f=trial("F");assert.equal(f.accepted,true);assert.deepEqual(f.best.species,["H2","HD"]);
  assert.deepEqual(R.samples.F.truth,[]);
});
test("held-out noise controls and missed detections are counted explicitly",()=>{
  const samples=B.scenarios(20270101),base=B.stress(systems,samples,2.5,false),guard=B.stress(systems,samples,2.5,true);
  assert.equal(samples.length,1000);
  assert.deepEqual([base.correct,base.wrong,base.abstain,base.falsePositive],[622,1,77,5]);
  assert.deepEqual([guard.correct,guard.wrong,guard.abstain,guard.falsePositive],[600,1,99,1]);
});
