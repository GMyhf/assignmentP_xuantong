"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const N=require("../models/q-nuclear.js"),E=require("../models/q-electron.js");
const M=require("../models/q-math.js"),X=require("../models/q-export.js");
const near=(a,b,t=1e-10)=>assert.ok(Math.abs(a-b)<=t,`${a} vs ${b}, tol=${t}`);
const p=N.potentials("polar");
const systems=Object.fromEntries(N.isotopologues.map(id=>[id,N.isotope(p,id)]));
const h=systems.H2;

test("nonuniform knots include both boundaries and no duplicate joins",()=>{
  assert.equal(p.rows.length,266);
  for (const m of [1,2,4]) {
    const x=N.knots(m);assert.equal(x.length,265*m+1);
    assert.equal(x[0],.3);assert.equal(x.at(-1),16);
    assert.ok(x.every((v,i)=>!i||v>x[i-1]));
  }
  assert.throws(()=>N.knots(3));
});
test("natural cubic reproduces linear curves, interpolates all nodes, and rejects extrapolation",()=>{
  const fn=N.spline([0,.4,1.8,3],[1,1.8,4.6,7]);
  for(let i=0;i<=300;i++) near(fn(i*.01),1+i*.02,1e-14);
  for (const row of p.rows) for (const k of ["fci","ion","uhf","rhf"]) near(p[k].v(row.r),row[k],2e-14);
  assert.throws(()=>fn(-.01));assert.throws(()=>fn(NaN));
  assert.throws(()=>N.spline([0,1,1],[1,2,3]));
  assert.throws(()=>N.spline([0,1,2],[1,Infinity,3]));
});
test("minima and spin instability are verified against fresh single-point solves",()=>{
  for (const k of ["fci","ion"]) {
    const {r,energy}=p[k].min;
    const actual=E.compact(E.solve("polar",r))[k];
    near(energy,actual,3e-8);
    for (const sign of [-1,1]) assert.ok(E.compact(E.solve("polar",r+sign*.003))[k]>actual);
  }
  near(E.solve("polar",p.cf).uhf.slope,0,1e-7);
  near(p.cf*E.BOHR,1.206267,1e-6);
});
test("Sturm counts and inverse iteration reproduce the finite-difference particle in a box",()=>{
  const n=160,mu=2.5;
  const box=N.hamiltonian({lo:0,hi:1,fci:{v:()=>0}},"fci",mu,n);
  const {diag,off}=box,computed=N.energies(box,0,500,8);
  for (let j=1;j<=8;j++) {
    const exact=n*n/mu*(1-Math.cos(j*Math.PI/n));
    near(computed[j-1],exact,8e-12);
    assert.equal(N.sturm(diag,off,exact-.001),j-1);
    assert.equal(N.sturm(diag,off,exact+.001),j);
    const state=N.stateVector(box,computed[j-1],j-1);
    near(Math.abs(state.psi[3]),Math.sqrt(2/n)*Math.abs(Math.sin(4*j*Math.PI/n)),1e-10);
  }
});
test("orthogonality, discrete nodes, residuals and dissociation threshold",()=>{
  for (const sys of Object.values(systems)) for (const a of [sys.neutral,sys.ion]) {
    a.states.forEach(({psi,e,residual,nodes},i)=>{
      assert.equal(nodes,i);assert.ok(residual<1e-10 && e<a.limit);
      if (i>0) assert.ok(e>a.states[i-1].e);
      for(let j=0;j<=i;j++) near(M.dot(psi,a.states[j].psi),Number(i===j),2e-10);
    });
    near(a.zpe+a.d0,a.limit-a.min.energy,1e-14);
  }
});
test("H2, HD and D2 share one potential but have different anharmonic spacings",()=>{
  const [a,b,c]=Object.values(systems).map(s=>s.neutral);
  assert.equal(a.min,c.min);
  assert.ok(a.gap>b.gap && b.gap>c.gap && a.zpe>b.zpe && b.zpe>c.zpe);
  near(a.gap,4248.274748,.00002);near(b.gap,3708.86590,.00002);near(c.gap,3057.40617,.00002);
  assert.ok(a.gap/c.gap>1.3 && a.gap/c.gap<Math.sqrt(2));
  assert.ok((a.states[2].e-a.states[1].e)*N.CM<a.gap);
});
test("ionization energy uses two vibrational ground energies and differs from the vertical gap",()=>{
  near(h.ie,15.4004884,1e-7);
  const electronic=(p.ion.min.energy-p.fci.min.energy)*N.EV;
  near(electronic+(h.ion.zpe-h.neutral.zpe)*N.EV,h.ie,1e-12);
  assert.ok((p.ion.v(p.fci.min.r)-p.fci.min.energy)*N.EV>h.ie);
});
test("Richardson error is small compared with model error, with a denser potential as a control",()=>{
  const coarse=N.spectrum(p,"fci",h.ref.mu,800,2);
  const fine=N.spectrum(p,"fci",h.ref.mu,3200,2);
  const refined=N.potentials("polar",N.scan("polar",2));
  const dense=N.spectrum(refined,"fci",h.ref.mu,3200,2);
  near(h.neutral.gap,fine.gap,.001);
  near(fine.gap,dense.gap,.00005);
  assert.ok(Math.abs(fine.gap-h.ref.gap)>80);
  assert.ok(Math.abs(coarse.gap-fine.gap)<Math.abs(coarse.fineGap-fine.gap)/100);
});
test("lower electronic energy does not imply a smaller fundamental error",()=>{
  const a=N.potentials("split");
  const sys=N.isotope(a,"H2");
  assert.ok(a.fci.min.energy>p.fci.min.energy);
  assert.ok(Math.abs(sys.difference)<Math.abs(h.difference));
  assert.ok(sys.difference<0 && h.difference>0);
});

test("Franck–Condon factors obey the finite-subspace bound for all 12 starting states",()=>{
  for (const system of Object.values(systems)) for (let v=0;v<=3;v++) {
    const fc=N.transitions(system,v);
    assert.ok(fc.captured>0 && fc.captured<=1+1e-10);
    assert.ok(fc.lines.every(l=>l.weight>=0 && l.weight<=1));
    near(fc.lines.reduce((z,l)=>z+l.weight,0),fc.captured);
    near(fc.strongest.weight,Math.max(...fc.lines.map(l=>l.weight)));
    near(fc.lines[0].ev,system.ie-(system.neutral.states[v].e-system.neutral.states[0].e)*E.EV,1e-12);
  }
  const a=N.transitions(h);
  near(a.captured,.98347267,1e-8);assert.equal(a.strongest.v,1);
});
test("spectrum area preserves raw truncated sum across instrument widths",()=>{
  const t=N.transitions(h);
  for (const width of [.02,.085,.25]) {
    const y=N.broaden(t,width,4000);
    const dx=y[1][0]-y[0][0];
    near(dx*y.reduce((s,p)=>s+p[1],0),t.captured,3e-9);
  }
});
test("packet evolution conserves norm, agrees with the direct autocorrelation and is time-reversal symmetric",()=>{
  for(const system of Object.values(systems)) {
    const fc=N.transitions(system), base=N.packet(fc,0);
    near(base.survival,1);
    for (const t of [0,1,8.2,123,240]) {
      const a=N.packet(fc,t),b=N.packet(fc,-t);
      near(a.sum,1,1e-11);near(a.survival,b.survival);near(a.mean,b.mean);
      near(a.survival,N.packet(fc,t,false).survival);
      assert.ok(a.survival>=0 && a.survival<=1+1e-12 && a.sigma>0);
      if(!t) continue;
      let re=0,im=0;
      for(const l of fc.lines) {
        const phase=system.ion.states[l.v].e*t/N.FS;
        re+=l.weight*Math.cos(phase);im+=l.weight*Math.sin(phase);
      }
      near(a.survival,(re**2+im**2)/fc.captured**2,1e-10);
    }
  }
});
test("centrifugal shifts are positive, isotope ordered and non-rigid",()=>{
  const [a,b,c]=Object.values(systems).map(s=>s.rotation);
  for (let j=0;j<6;j++) {
    assert.ok(a.shifts[j]>b.shifts[j]&&b.shifts[j]>c.shifts[j]);
    near(a.shifts[j],(a.levels[j+2]-a.levels[j])*N.CM);
  }
  for(const data of [a,b,c]) {
    assert.ok(data.levels.every((x,i)=>!i||x>data.levels[i-1]));
    assert.ok(data.shifts[5]/26<data.shifts[0]/6);
  }
  near(a.shifts[0],357.324902,.0001);
});
test("data products include grid vectors, corrections, raw factors and time trace",()=>{
  const fc=N.transitions(h);
  const rows=s=>s.trim().split(/\r?\n/);
  assert.equal(rows(X.curves(p)).length,267);
  assert.equal(rows(X.wave(fc,2,0)).length,1600);
  assert.equal(rows(X.lines(fc)).length,17);
  assert.ok(rows(X.levels(systems)).length>80);
  assert.equal(rows(X.dynamics(fc,1,.25)).length,6);
  assert.throws(()=>X.dynamics(fc,1,0));
  assert.ok(X.lines(fc).includes("Wacks"));
});
test("grid, branch and spectrum validation fail on unphysical or out-of-range inputs",()=>{
  assert.throws(()=>N.isotope(p,"bad"));assert.throws(()=>N.spectrum(p,"ion",1,257));
  assert.throws(()=>N.hamiltonian(p,"fci",1,10));assert.throws(()=>N.hamiltonian(p,"fci",1,400,-1));
  assert.throws(()=>N.spectrum(p,"other",1,1600));assert.throws(()=>N.transitions(h,21));
  assert.throws(()=>N.packet(N.transitions(h),Infinity));assert.throws(()=>N.broaden(N.transitions(h),0));
});
