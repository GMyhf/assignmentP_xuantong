"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const F=require("../models/field.js");
const T=require("../models/thermodynamics.js");
const Checks=require("../models/checks.js");
const p={T:420,x:.4,omega:10000,ratio:0,seed:2026};
const close=(a,b,eps=1e-11)=>assert.ok(Math.abs(a-b)<eps,`${a} vs ${b}`);

test("pure endpoints and unperturbed uniform fields remain constant",()=>{
  for (const x of [0,1,.3,.5]) {
    const kind=(x===0||x===1)?"droplet":"flat";
    const f=F.create({...p,x,kind},12);
    const s=f.run(500);
    assert.ok(f.values.every(v=>v===x));
    close(s.energy,T.freeEnergy(p.T,p.omega,x));
    assert.equal(s.deviation,0);
    assert.equal(s.steps,500);
  }
});
test("free energy equals thermodynamic bulk average plus independent periodic gradient sum",()=>{
  const n=18, spec={...p,ratio:.18,kind:"droplet"};
  const f=F.create(spec,n);
  const values=f.values;
  let bulk=0, penalty=0;
  for(let j=0;j<n;j++) for(let i=0;i<n;i++) {
    const x=values[j*n+i];
    bulk+=T.freeEnergy(spec.T,spec.omega,x,spec.omega*spec.ratio);
    for(const [dx,dy] of [[1,0],[0,1],[-1,0],[0,-1]]) {
      const y=values[((j+dy+n)%n)*n+(i+dx+n)%n];
      penalty+=(x-y)**2;
    }
  }
  const expected=(bulk+penalty*spec.omega*F.kappa/4)/(n*n);
  close(f.stats().energy,expected,2e-10);
});
test("bounds, conservation and discrete energy descent hold at every checked step for stiff cases",()=>{
  const cases=[[100,14000,.20,.35],[100,14000,-.2,.7],[1200,4000,0,.5],[450,10000,.18,.001],
    [210,12000,-.16,.999],[600,14000,.17,.3],[420,10000,0,.4]];
  for (const [T,omega,ratio,x] of cases) for(const kind of ["noise","droplet"]) {
    const f=F.create({T,omega,ratio,x,kind},20);
    let previous=f.stats();
    close(previous.mean,x);
    for (let i=0;i<250;i++) {
      const now=f.run(1);
      close(now.mean,x);
      assert.ok(now.min>0 && now.max<1);
      assert.ok(now.energy<=previous.energy+2.1e-10);
      assert.ok(now.time>previous.time);
      previous=now;
    }
  }
});
test("identical seed snapshots replay exactly regardless of scheduling",()=>{
  const a=F.create(p,32),b=F.create(p,32),c=F.create({...p,seed:2025},32);
  assert.notDeepEqual(a.values,c.values);
  a.run(420);
  for (const chunk of [20,4,96,100,200]) b.run(chunk);
  assert.deepEqual(a.values,b.values);
  assert.deepEqual(a.stats(),b.stats());
});
test("the 80 × 80 unstable example amplifies small fluctuations",()=>{
  const f=F.create(p);
  const s=f.run(1200);
  assert.equal(f.n,80);
  assert.ok(s.deviation>15*f.startSD);
  close(s.mean,.4);
  assert.ok(s.energy<s.startEnergy);
  assert.ok(s.min<.12&&s.max>.9);
});
test("metastable control with the same overall composition has two size-dependent outcomes",()=>{
  const areas=[];
  for(const radius of [0,1,9.2]) {
    const f=F.create({...p,T:450,x:.18,kind:radius?"droplet":"noise",radius:radius||undefined});
    const before=F.centralCluster(f.values,f.n,.5).area;
    const s=f.run(1800);
    close(s.mean,.18);
    assert.ok(s.energy<s.startEnergy);
    const after=F.centralCluster(f.values,f.n,.5).area;
    areas.push([before,after]);
    if (!radius) assert.ok(s.deviation<.001 && s.deviation<f.startSD);
    if (radius===9.2) assert.ok(s.deviation>.14 && s.deviation>f.startSD);
  }
  assert.deepEqual(areas,[[0,0],[4,0],[268,276]]);
});
test("flood fill uses four neighbours, wraps both edges, counts only the central component",()=>{
  const v=Float64Array.from([
    0,0,1,0,0,
    0,0,1,0,0,
    1,1,1,0,1,
    0,0,0,1,0,
    0,0,1,0,0
  ]);
  const info=F.centralCluster(v,5,.5);
  assert.equal(info.area,7);
  close(Math.PI*info.radius**2,7);
  assert.equal(F.centralCluster(v.map(x=>1-x),5,.5,false).area,7);
  assert.equal(F.centralCluster(v,5,1).area,0);
});
test("linearized predictions agree with one full nonlinear solver step for 40 axial modes",()=>{
  for (const cfg of [p,{...p,ratio:.18},{...p,T:720,x:.67}]) {
    const rates=F.dispersion(cfg);
    assert.equal(rates.length,40);
    for(const {mode} of rates) {
      const result=F.probe(cfg,mode);
      close(result.rate,result.observed,1e-7);
    }
  }
});
test("selective growth is distinct from thermodynamic instability in a finite box",()=>{
  const rates=F.dispersion(p);
  assert.equal(rates.filter(r=>r.rate>0).length,13);
  assert.equal(rates.reduce((a,b)=>a.rate>b.rate?a:b).mode,9);
  assert.ok(rates[17].rate<0);
  const near={...p,T:T.criticalTemperature(p.omega)-.01,x:.5};
  assert.ok(T.curvature(near.T,near.omega,.5)<0);
  assert.ok(F.dispersion(near).every(r=>r.rate<0));
  assert.deepEqual(F.dispersion({...p,x:0}),[]);
});
test("invalid solver settings, step counts and Fourier indices are rejected",()=>{
  for (const bad of [{T:0},{omega:0},{ratio:.21},{x:-.01},{x:1.1},{seed:1.5},{kind:"missing"},
    {kind:"wave",mode:0},{kind:"wave",mode:41},{kind:"droplet",radius:-3}]) {
    assert.throws(()=>F.create({...p,...bad}),RangeError);
  }
  for (const n of [2,1000,21.5]) assert.throws(()=>F.create(p,n),RangeError);
  const f=F.create(p);
  assert.throws(()=>f.run(-1),RangeError);
  assert.throws(()=>f.run(1.2),RangeError);
  assert.throws(()=>F.probe({...p,x:0},2),RangeError);
  assert.throws(()=>F.centralCluster([1,2],3,.4),RangeError);
});
test("embedded cross-lab diagnostics all report valid comparisons",()=>{
  const cases=Checks.run();
  assert.equal(cases.length,17);
  assert.deepEqual(cases.filter(r=>!r.pass),[]);
});
