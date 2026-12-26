"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const K=require("../models/kinetics.js");
const D=require("../models/design.js");
const Readings=require("../models/readings.js");
const near=(a,b,eps=1e-12)=>assert.ok(Math.abs(a-b)<eps,`${a} vs ${b}`);
const params={k1:1,k2:.1,sigma:.03,seed:2026,mode:"constant"};
const series=K.simulate(1,.1,15,25,.03,2026);
const initial=K.fitProduct(series,.03);
const pairs=K.updateFit(initial,[],.03);
const swapped=[{k1:.1,k2:1,weight:.5},{k1:1,k2:.1,weight:.5}];

test("mixture histograms include both Gaussian tails, including low-signal noise",()=>{
  for (const sd of [0,.00001,.03,.2,.63]) {
    for (let i=0;i<=60;i++) {
      const bins=D.distribution(i/60,sd);
      assert.equal(bins.length,65);
      assert.ok(bins.every(p=>p>=0 && p<=1));
      near(bins.reduce((s,v)=>s+v),1);
    }
  }
  near(D.distribution(1,0)[64],1);
  near(D.distribution(.5,0)[32],1);
  near(D.normalCDF(1.96),.97500210485,1e-7);
  near(D.normalCDF(-1),.15865525393,1e-7);
  near(D.entropy([.25,.25,.25,.25]),2);
});
test("noiseless swapped pair gives exactly one bit from A or B and zero from C",()=>{
  for (const ch of ["A","B","C"]) {
    const score=D.makeEvaluator(swapped,ch,0,"constant");
    assert.equal(score(0).gain,0);
    assert.equal(score(2).gain,ch==="C"?0:1);
    assert.equal(score(2).orderGain,score(2).gain);
  }
  assert.equal(D.scan(swapped,"C",.03,"constant",15).gain,null);
});
test("A reveals k1 but does not reveal any variation limited to k2",()=>{
  const rows=[{k1:.4,k2:.1,weight:.5},{k1:.4,k2:.7,weight:.5}];
  near(D.makeEvaluator(rows,"A",.05,"constant")(3).gain,0);
  assert.ok(D.makeEvaluator(rows,"B",.05,"constant")(3).gain>.8);
});
test("C can change equal-rate probability despite the exact exchange symmetry",()=>{
  const rows=[...swapped.map(r=>({...r,weight:.25})),{k1:1,k2:1,weight:.5}];
  const gain=D.makeEvaluator(rows,"C",0,"constant")(3);
  near(gain.gain,1);
  near(gain.orderGain,1);
});
test("all 1,600 pairs are normalized, channel compression agrees with ungrouped mutual information",()=>{
  assert.equal(pairs.rows.length,1600);
  assert.equal(pairs.accepted.length,20);
  near(pairs.rows.reduce((s,p)=>s+p.weight,0),1);
  near(pairs.order.fast,pairs.order.slow);
  for (const ch of ["A","B","C"]) {
    // Independently sum w_i p(y|i) log2(p(y|i)/p(y)) for all ordered grid rows.
    const m=new Float64Array(65);
    const rows=pairs.rows.filter(r=>r.weight>1e-280).map(row=>{
      const mean=K.predict(row.k1,row.k2,1.5,ch);
      const h=D.distribution(mean,.03);
      h.forEach((p,j)=>{m[j]+=p*row.weight;});
      return {w:row.weight,h};
    });
    let total=0;
    for (const {w,h} of rows) h.forEach((p,j)=>{
      if (p && m[j]) total+=w*p*Math.log2(p/m[j]);
    });
    const direct=D.makeEvaluator(pairs.rows,ch,.03,"constant")(1.5);
    near(direct.gain,total,5e-10);
    assert.ok(direct.gain>=direct.orderGain-1e-12);
    assert.ok(direct.gain<=D.entropy(pairs.rows.map(p=>p.weight))+1e-12);
  }
});
test("the best time for identifying the ordered rates differs from separating two curves",()=>{
  const pair=K.design(.1,1,15,.03,"constant","A");
  const scan=D.scan(pairs.rows,"A",.03,"constant",15,pair.t);
  near(pair.t,Math.log(10)/.9);
  near(scan.gain.t,1);
  near(scan.orderGain.t,pair.t);
  near(scan.gain.gain,1.4341974,1e-6);
  assert.ok(scan.gain.gain-scan.evaluate(pair.t).gain>.26);
  assert.equal(scan.points.length,122);
  assert.equal(D.scan(pairs.rows,"A",.03,"constant",15,0).points.length,121);
});
test("sequential updating uses all channels, recomputes scores, and leaves the C fit intact",()=>{
  const times=[2.558427881104495,.5,3,12];
  const readings=["A","B","C","A"].map((c,i)=>K.measure(params,times[i],c,i));
  const f=K.updateFit(initial,readings,.03);
  const reverse=K.updateFit(initial,readings.slice().reverse(),.03);
  near(f.best.score,reverse.best.score);
  near(f.order.fast,reverse.order.fast);
  assert.equal(initial.accepted.length,20);
  const first=K.updateFit(initial,readings.slice(0,1),.03);
  assert.equal(first.accepted.length,8);
  near(first.order.fast,1);
  for (const row of f.rows) {
    const predict=(t,ch)=>{
      const a=Math.exp(-row.k1*t);
      const b=row.k1===row.k2?row.k1*t*a:
        row.k1*(a-Math.exp(-row.k2*t))/(row.k2-row.k1);
      return ch==="A"?a:ch==="B"?b:1-a-b;
    };
    const raw=[...series.map(r=>({...r,channel:"C"})),...readings];
    const sse=raw.reduce((v,r)=>v+(predict(r.t,r.channel)-r.observed)**2,0);
    near(row.sse,sse,3e-13);
  }
});
test("a new joint optimum can lie outside the former display cutoff",()=>{
  const f=K.updateFit(initial,[{channel:"A",t:2,observed:.50}],.03);
  assert.ok(!initial.accepted.some(p=>p.k1===f.best.k1&&p.k2===f.best.k2));
  assert.ok(Number.isFinite(f.best.score));
});
test("the difficult case keeps fast, equal, and slow in the tolerance set",()=>{
  const p={k1:.6,k2:.45,sigma:.05,mode:"constant",seed:3};
  const f=K.fitProduct(K.simulate(.6,.45,15,25,.05,3),.05);
  const t=K.design(f.best.slow,f.best.fast,15,.05).t;
  const updated=K.updateFit(f,[K.measure(p,t,"A",0)],.05);
  assert.deepEqual([f.accepted.length,updated.accepted.length],[53,21]);
  assert.equal(new Set(updated.accepted.map(r=>Math.sign(r.k1-r.k2))).size,3);
  assert.ok(updated.order.slow>.7 && p.k1>p.k2);
});
test("joint re-fit of CSV and TSV honors blanks, comments, Unicode BOM, negative noise and replicates",()=>{
  const input="\ufeff# relative readings\r\n时间\tB\tC\tA\r\n2\t\t.4\t.52\r\n0\t0\t-1e-3\t1\r\n1\t\t.2\t\r\n1\t\t.21\t";
  const r=Readings.parse(input);
  assert.deepEqual(r.data.map(d=>d.t),[0,1,1,2]);
  assert.equal(r.extras.length,3);
  const back=Readings.parse(Readings.encode(r.data,r.extras));
  assert.deepEqual(back,r);
  const demo=Readings.parse(Readings.example);
  assert.equal(demo.duration,15);
  assert.equal(demo.data.length,10);
  assert.equal(Readings.parse('time,C\n0,0\n1,.2\n2,".3"').data[2].observed,.3);
});
test("very few compatible pairs can coexist with strong evidence against the model",()=>{
  const {data}=Readings.parse(Readings.counterexample);
  const f=K.updateFit(K.fitProduct(data,.01),[],.01);
  const checks=K.assess(f.best,data,[],.01,"constant");
  assert.equal(f.accepted.length,4);
  assert.equal(checks.badTrend,true);
  assert.equal(checks.badPoint,true);
  assert.deepEqual(checks.decrease,{from:9,to:15,drop:.266});
  near(checks.rmse,Math.sqrt(f.best.sse/data.length));
  assert.ok(checks.worst.z < -24);
  const goodData=Readings.parse(Readings.example).data;
  const regular=K.assess({k1:1,k2:.1},goodData,[],.01,"constant");
  assert.ok(!regular.badTrend&&!regular.badPoint);

  // Imported rates between grid points must be flagged, not silently snapped.
  const k1=.93,k2=.325,sigma=.01;
  const near93=K.simulate(k1,k2,15,25,sigma,3);
  const extra=[{t:2,channel:"A",observed:K.predict(k1,k2,2,"A")}];
  const fit=K.updateFit(K.fitProduct(near93,sigma),extra,sigma);
  // No accepted pair is within one grid step of the truth, and the residual check stays quiet.
  assert.ok(!fit.accepted.some(r=>Math.abs(r.k1-k1)<.05&&Math.abs(r.k2-k2)<.05));
  const quiet=K.assess(fit.best,near93,extra,sigma,"constant");
  assert.ok(!quiet.badPoint&&!quiet.badTrend);
  const grid=K.offGrid(fit.rows,near93,extra,sigma,"constant");
  assert.ok(grid.beyond);
  near(grid.k1,k1,.05);
  near(grid.k2,k2,.01);
  const g=K.offGrid(K.updateFit(K.fitProduct(goodData,.01),[],.01).rows,goodData,[],.01,"constant");
  assert.ok(g.drop>=0&&!g.beyond);
  assert.equal(K.offGrid(fit.rows,near93,extra,0,"constant"),null);
});
test("same-time C replicates are not a temporal decrease; a later product drop is detected",()=>{
  const list=[{t:1,observed:.4},{t:1,observed:.1},{t:3,observed:.8}];
  const base=K.assess({k1:1,k2:1},list,[],.05,"constant");
  assert.equal(base.decrease,null);
  const extra=[{channel:"C",t:8,observed:.002}];
  const updated=K.assess({k1:1,k2:1},list,extra,.03,"constant");
  assert.ok(updated.badTrend);
  assert.equal(updated.decrease.from,3);
});

test("parser pinpoints invalid times, nonsensical inputs, oversized and incomplete data",()=>{
  for (const row of ["-1,2","1,6","1,-6","1,NaN","1,Inf","1,1e309","1,","2","abc,1","2,=2+2","10001,1"]) {
    assert.throws(()=>Readings.parse("time,C\n0,0\n1,.01\n"+row),/第 4 行/);
  }
  for (const csv of ["","time,A","time,C,C","A,time,C","time,C\n1,.1\n2,.2\n2,.3",
      "time,C\n0,0\n.0001,.2\n.0003,.5","time,C\n"+"2,.2\n".repeat(513),"x".repeat(100001)]) {
    assert.throws(()=>Readings.parse(csv));
  }
});
