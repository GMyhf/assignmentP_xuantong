"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const N=require("../models/q-nuclear.js"), P=require("../models/q-precision.js");
const R=require("../models/q-raman.js"), X=require("../models/q-export.js");
const V=require("../models/q-validation.js"), B=require("../tools/quantum-benchmark.cjs");
const bo=P.systems("ecg"),ad=P.systems("dboc");
const near=(x,y,tol=1e-10)=>assert.ok(Math.abs(x-y)<tol,`${x} versus ${y}`);
const ids=N.isotopologues;

test("the BO table covers every solver knot, with separate response terms",()=>{
  assert.equal(P.source.rows.length,266);
  const knots=N.knots();
  P.source.rows.forEach(([r,e,i,k,m],index)=>{
    near(r,knots[index]);
    assert.ok(e<i && k>0 && m>0);
  });
  const [,e,i,k,m]=P.source.rows.at(-1);
  near(e,-1,2e-6);near(i,-.5,5e-5);
  near(k,1,2e-5);near(m,.5,2e-4);
});
test("the table validator catches nonfinite entries, shifts, missing or invalid rows",()=>{
  for (const breakInput of [d=>d.rows.pop(),d=>d.rows[7][0]=2,d=>d.rows[5][3]=-1,
    d=>d.rows[8].pop(),d=>d.rows[0][4]=NaN,d=>d.r=0]) {
    const copy=structuredClone(P.source);breakInput(copy);
    assert.throws(()=>P.check(copy),RangeError);
  }
  assert.throws(()=>P.potential("polar","H2"));
  assert.throws(()=>P.potential("dboc","custom"));
});
test("nested ECG spaces lower E and respect high-accuracy variational bounds",()=>{
  let prev=Infinity;
  for (const [size,e] of P.source.stages) {
    assert.ok(size>0&&e<prev&&e>N.benchmark.energy);prev=e;
  }
  assert.equal(P.source.stages.at(-1)[0],478);
  near(P.point,N.benchmark.energy,1.1e-5);
  assert.ok(P.source.ionPoint>N.benchmark.ionAtTwo);
  near(P.source.ionPoint,N.benchmark.ionAtTwo,3e-7);
});
test("nuclear mass changes both the kinetic term and only the explicit correction to U",()=>{
  for (const id of ids) {
    const b=P.potential("ecg",id),a=P.potential("dboc",id), mu=N.isotopes[id].mu;
    const knots=N.knots();
    for (let i=0;i<knots.length;i++) {
      const [r,en,ei,k,ki]=P.source.rows[i];
      near(b.neutral.v(r),en);near(b.ion.v(r),ei);
      near(a.neutral.v(r)-b.neutral.v(r),k/(2*mu));
      near(a.ion.v(r)-b.ion.v(r),ki/(2*mu));
    }
    near(a.neutral.limit,-1+.5/mu);
    near(a.ion.limit,-.5+.25/mu);
  }
  assert.throws(()=>N.isotope(P.potential("dboc","HD"),"D2"),RangeError);
});
test("error decomposition closes and the adiabatic contribution agrees with Table II",()=>{
  for (const id of ids) {
    const e=P.errors(bo[id],ad[id]);
    near(e.total,e.bo+e.delta+e.omitted,1e-9);
    assert.ok(Math.abs(e.bo)<.17&&Math.abs(e.delta)<.001&&Math.abs(e.total)<1);
  }
  assert.throws(()=>P.errors(bo.H2,ad.HD));
  assert.throws(()=>P.errors(ad.H2,bo.H2));
});
test("an independent experiment anchors the ionization threshold",()=>{
  near(ad.H2.ie,N.benchmark.ionization,.0006);
  assert.ok(Math.abs(ad.H2.ie-N.benchmark.ionization)<Math.abs(bo.H2.ie-N.benchmark.ionization));
  for (const s of Object.values(ad)) {
    const fc=N.transitions(s);
    assert.equal(fc.strongest.v,s.id==="D2"?3:2);
    assert.ok(fc.captured<1&&fc.captured>.97);
    for (const t of [0,8.2,100,240]) {
      const wave=N.packet(fc,t);near(wave.sum,1,2e-9);
      assert.ok(wave.survival<=1+1e-10);
    }
  }
});
test("mass-corrected states have correct nodes and refinement changes gaps much less than experiment gaps",()=>{
  for (const id of ids) {
    const s=ad[id],p=P.potential("dboc",id);
    for (const spec of [s.neutral,s.ion]) for (const state of spec.states) {
      assert.equal(state.nodes,state.v);assert.ok(state.residual<1e-8);
    }
    const fine=N.spectrum(p,"neutral",s.ref.mu,3200,2);
    near(fine.gap,s.neutral.gap,.003);
  }
});
test("CSV exports preserve the correct model, isotope, BO surface, K and units",()=>{
  const rows=X.curves(P.potential("dboc","HD")).trim().split("\r\n");
  assert.equal(rows.length,267);assert.match(rows[0],/U_BO_Eh.*K_neutral.*mu_me/);
  assert.match(rows[1],/^"dboc","HD"/);
  assert.match(X.levels(ad),/"dboc","D2","neutral"/);
  assert.match(X.lines(N.transitions(ad.HD)),/"dboc","HD"/);
});
test("Q(0) equals the J=0 ground tone and Q positions decrease with J",()=>{
  for (const sys of [...Object.values(bo),...Object.values(ad)]) {
    const {levels,excited,qBranch}=sys.rotation;
    near(qBranch[0],sys.neutral.gap,1e-8);
    assert.equal(qBranch.length,6);
    qBranch.forEach((x,j)=>{
      near(x,(excited[j]-levels[j])*N.CM);
      if(j) assert.ok(x<qBranch[j-1]);
    });
  }
});
test("Q1 and S0 input ranges reject incorrect band assignments and malformed spectra",()=>{
  assert.throws(()=>R.parse("3632.2 3628.4"));
  assert.throws(()=>R.parse("354.373 587.027","Q1"));
  assert.throws(()=>R.parse("3000,3000","Q1"));
  assert.throws(()=>R.parse("3000","Q0"));
  assert.throws(()=>R.identify(ad,[355,588],1,true,"relative"));
  assert.deepEqual(R.parse("shift_cm-1\n3632.2\n3628.4\n","Q1"),[3628.4,3632.2]);
});
test("all Q1 literature subsets are assigned without measuring or fitting a shift",()=>{
  for (const {peaks,truth} of Object.values(R.qSamples)) {
    const fit=R.identify(ad,peaks,2.5,true,true,"Q1");
    assert.ok(fit.accepted && fit.best.rmse<1);
    assert.deepEqual(fit.best.species,truth);
    assert.equal(fit.best.pairs.length,peaks.length);
    for (const id of truth) assert.deepEqual(fit.best.pairs.filter(p=>p.id===id).map(p=>p.j),[3,2,1,0]);
  }
});
test("absolute windows and relative windows price the same residual differently",()=>{
  near(R.loss(200,201,2,true),.25);
  near(R.loss(800,801,2,true),.25);
  near(R.loss(200,201,.01),.25);
  near(R.loss(800,801,.01),.015625);
  assert.equal(R.loss(200,203,2,true),Infinity);
  near(R.loss(200,202,2,true),1);
  const fit=R.identify(ad,R.samples.C.peaks,2.5,true,true);
  const lines=fit.all.filter(p=>fit.best.species.includes(p.id));
  const path=R.align(fit.obs,lines,fit.window,true,fit.absolute);
  near(path.trace.dp.at(-1)+.6*fit.best.species.length,fit.best.score);
  assert.equal(path.trace.path.filter(p=>p.action===3).length,8);
});

test("two independent measured S0 files and retained negative examples",()=>{
  for (const [id,peaks] of Object.entries(B.external)) {
    const fit=R.identify(ad,peaks,2.5,true,true);
    assert.equal(fit.accepted,true);assert.deepEqual(fit.best.species,[id]);
    assert.equal(fit.best.pairs.length,4);assert.ok(fit.best.rmse<.08);
  }
  for (const key of ["D","E","F"]) assert.equal(R.identify(ad,R.samples[key].peaks,2.5,true,true).accepted,false);
});
test("G has no retained hydrogen line and QG supplies separate positive evidence",()=>{
  const g=V.scenarios(20261219).find(c=>c.peaks.map(x=>x.toFixed(6)).join()===R.samples.G.peaks.map(x=>x.toFixed(6)).join());
  assert.ok(g&&V.hidden(g));assert.equal(g.mask,5);assert.deepEqual(g.kept,[0,0,6]);
  const a=R.identify(ad,g.peaks,2.5,true,true),b=R.identify(ad,R.qSamples.QG.peaks,2.5,true,true,"Q1");
  assert.ok(a.accepted&&b.accepted);assert.equal(a.best.mask,4);assert.equal(b.best.mask,5);
});
test("a fresh paired evaluation reports reversals, omissions and false alarms",()=>{
  const p=N.potentials("polar");
  const rules={tolerance:2.5,consistency:true};
  const old={...rules,systems:Object.fromEntries(ids.map(id=>[id,N.isotope(p,id)])),absolute:false};
  const trial=V.paired(V.scenarios(V.holdout),old,{...rules,systems:ad,absolute:true});
  assert.throws(()=>trial.advance(0));
  assert.equal(trial.advance(12),false);assert.equal(trial.rows.length,12);
  assert.equal(trial.advance(1000),true);assert.equal(trial.rows.length,1000);
  assert.deepEqual(trial.a,{correct:603,wrong:2,abstain:95,falsePositive:1,negativeRejected:299});
  assert.deepEqual(trial.b,{correct:668,wrong:2,abstain:30,falsePositive:0,negativeRejected:300});
  assert.equal(trial.both.newOnly-trial.both.oldOnly,trial.b.correct-trial.a.correct);
  assert.equal(trial.both.eitherHidden,2);
  assert.ok(trial.rows.filter(c=>c.now.outcome==="wrong").every(V.hidden));
  assert.equal(trial.advance(),true);assert.equal(trial.rows.length,1000);
});
test("exact reproducibility, impossible identification and independent offset controls",()=>{
  const v=V.scenarios(2026,0,0),w=V.scenarios(2026,0,0,1);
  assert.deepEqual(v,V.scenarios(2026,0,0));
  assert.deepEqual(v.slice(700),w.slice(700));
  assert.ok(v.slice(0,700).every(c=>!V.hidden(c)));
  for(const x of R.samples.A.peaks) assert.ok(w[0].peaks.includes(x+1));
  assert.equal(V.stress(ad,V.scenarios(1,100),2.5,true,true).abstain,700);
  for(const args of [[0],[4294967296],[1,-1],[1,102],[1,12,11],[1,12,1,-12],[3.6]]) {
    assert.throws(()=>V.scenarios(...args),RangeError);
  }
});
