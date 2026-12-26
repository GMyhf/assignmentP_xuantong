"use strict";
const test=require("node:test"), assert=require("node:assert/strict");
const M=require("../models/q-math.js"), G=require("../models/q-gaussian.js");
const E=require("../models/q-electron.js"), X=require("../models/q-export.js");
const near=(a,b,t=2e-10)=>assert.ok(Math.abs(a-b)<=t,`${a} ≠ ${b} (tolerance ${t})`);
const point=(R,key="polar")=>E.solve(key,R/E.BOHR);
const spin=point(1.9);

test("Jacobi rotations preserve repeated roots, eigenvectors and residuals",()=>{
  const a=[2,1,1,1,2,1,1,1,2],d=M.eig(a,3);
  [1,1,4].forEach((v,i)=>{
    near(d.values[i],v,1e-13);
    near(M.residual(a,d.vectors[i],v),0,1e-13);
    d.vectors.forEach((w,j)=>near(M.dot(w,d.vectors[i]),Number(i===j),1e-13));
  });
  assert.throws(()=>M.eig(a,4));
  assert.throws(()=>M.unit(new Float64Array(5)));
});
test("Boys integrals agree with independent composite Simpson quadrature on both sides of 32",()=>{
  const n=4096;
  for (const t of [0,1e-14,.013,.5,5,20,31.999,32,32.001,75,220]) {
    const ys=G.boys(t,4);
    for (let k=0;k<5;k++) {
      let total=0;
      for (let i=0;i<=n;i++) {
        const x=i/n, w=i===0||i===n?1:i%2?4:2;
        total+=w*x**(2*k)*Math.exp(-t*x*x);
      }
      near(ys[k],total/(3*n),2e-13);
    }
  }
  assert.throws(()=>G.boys(-1,2));assert.throws(()=>G.boys(2,5));assert.throws(()=>G.boys(NaN,0));
});
test("basis names and nuclear distances reject invalid values",()=>{
  for (const r of [0,.17,-1,NaN,Infinity,"1.3",76]) assert.throws(()=>E.solve("sto",r));
  for (const id of ["none","__proto__","constructor",null]) assert.throws(()=>E.solve(id,1.5));
});
test("normalised s and p primitives, same-centre kinetic integral and AO mirror relation",()=>{
  const {ao:{S,T,L,ao},n}=spin.data;
  for (let i=0;i<n;i++) {
    near(S[i*n+i],1,2e-14);
    if (ao[i].axis>=0) near(T[i*n+i],2.75,2e-13);
    for (let j=0;j<n;j++) {
      const phase=(ao[i].axis===0?-1:1)*(ao[j].axis===0?-1:1);
      const a=(i+n/2)%n,b=(j+n/2)%n;
      near(L[i*n+j]+phase*L[a*n+b],S[i*n+j],1e-13);
    }
  }
});
test("eightfold ERI symmetry and transverse selection rules",()=>{
  const {ao:{eri,ao},n}=spin.data;
  function val(i,j,k,l) {return eri[((i*n+j)*n+k)*n+l];}
  for (let i=0;i<n;i++) for (let j=0;j<n;j++) for (let k=0;k<n;k++) for (let l=0;l<n;l++) {
    const a=val(i,j,k,l);
    assert.equal(a,val(j,i,k,l));assert.equal(a,val(k,l,i,j));assert.equal(a,val(i,j,l,k));
    for (const axis of [1,2]) if ([i,j,k,l].filter(v=>ao[v].axis===axis).length%2) near(a,0,2e-15);
  }
});
test("Löwdin factors give UᵀSU=I and separate the three reflection bits",()=>{
  const {u,n,ao,h,labels}=spin.data;
  const check=M.project(ao.S,u,n),id=M.eye(n);
  check.forEach((x,i)=>near(x,id[i],3e-13));
  for (let i=0;i<n;i++) for (let j=0;j<n;j++) if (labels[i]!==labels[j]) near(h[i*n+j],0,1e-13);
});
test("one four-index transformed ERI matches a direct contraction",()=>{
  const {u,n,ao,g}=spin.data;
  for (const [i,j,k,l] of [[0,1,5,6],[3,3,4,4],[5,2,0,7],[1,1,1,1]]) {
    let value=0;
    for (let a=0;a<n;a++) for (let b=0;b<n;b++) for (let c=0;c<n;c++) for (let d=0;d<n;d++)
      value+=ao.eri[((a*n+b)*n+c)*n+d]*u[a*n+i]*u[b*n+j]*u[c*n+k]*u[d*n+l];
    near(value,g[((i*n+j)*n+k)*n+l],5e-13);
  }
});
test("minimal-basis H₂ energies at R=0.74 Å",()=>{
  const q=point(.74,"sto");
  near(q.rhf.energy,-1.1167593074,5e-9);
  near(q.fci.energy,-1.1372838345,5e-9);
  near(q.atom,-.4665818496,5e-9);
  near(q.data.ao.eri[0],.7746059439,5e-9);
  near(q.uhf.s2,0);
});
test("reference limit, basis dimensions and variational improvement for nested 6-31G bases",()=>{
  const [sto,split,polar]=E.names.map(key=>E.solve(key,1.4011));
  assert.deepEqual([sto,split,polar].map(x=>[x.data.n,x.fci.d]),[[2,2],[4,6],[10,16]]);
  near(polar.fci.energy,-1.165151296949724,4e-12);
  assert.ok(polar.fci.energy> -1.1744759314002167);
  assert.ok(polar.fci.energy<split.fci.energy);
  near(split.atom,polar.atom,1e-13);
});
test("RHF ≥ UHF ≥ FCI and all orbital residuals converge across the stretch",()=>{
  for (const key of E.names) for (const R of [.38,.74,1.1,1.2063,1.21,1.5,2,3,4.2]) {
    const q=point(R,key);
    assert.ok(q.rhf.energy>=q.uhf.energy-1e-10 && q.uhf.energy>=q.fci.energy-1e-10);
    assert.ok(q.fci.error<1e-10 && q.rhf.error<1e-9 && q.uhf.error<1e-9);
    assert.ok(q.fci.same>=0 && q.fci.same<=.5);
  }
});
test("RHF instability and mirrored UHF spin contamination",()=>{
  const low=point(1.19), high=point(1.23);
  assert.ok(low.uhf.slope>0&&high.uhf.slope<0);
  near(low.rhf.energy,low.uhf.energy);
  assert.ok(high.uhf.s2>0 && high.uhf.energy<high.rhf.energy);
  near(spin.uhf.s2,1-M.dot(spin.uhf.a,spin.uhf.b)**2,1e-15);
  near(spin.uhf.s2,4*spin.uhf.t*(1-spin.uhf.t),1e-12);
});
test("large distance gives the same-basis neutral asymptote but RHF retains spurious ionic weight",()=>{
  for(const key of E.names) {
    const q=point(8,key);
    near(q.fci.energy,2*q.atom,3e-8);near(q.uhf.energy,2*q.atom,3e-8);
    assert.ok(q.rhf.energy>q.fci.energy+.2 && q.fci.same<1e-6 && q.uhf.s2>.999);
    const [a,b]=E.orbitals(q);near(a.occupation,1,.0005);near(b.occupation,1,.0005);
  }
});

test("natural-orbital occupations add to two and reconstruct the correlated pair",()=>{
  const {n,ao,u}=spin.data, os=E.orbitals(spin), target=M.back(spin.fci.c,u,n), sum=M.vec(n*n);
  near(os.reduce((a,o)=>a+o.occupation,0),2,1e-12);
  for (const o of os) {
    near(M.dot(M.outer(o.coeff),ao.S),1,1e-12);
    M.outer(o.coeff).forEach((v,i)=>{sum[i]+=v*o.amplitude;});
  }
  sum.forEach((v,i)=>near(v,target[i],1e-12));
});
test("conditional probability from the AO trace equals the pair integral",()=>{
  const {ao}=spin.data;
  for (const k of ["rhf","uhf","fci","ion"]) {
    const p=E.density(spin,k);
    near(M.dot(p,ao.S),1,1e-12);
    near(M.dot(p,ao.L),.5,1e-12);
    if (k!=="ion") {
      const c=E.density(spin,k,true);
      near(M.dot(c,ao.S),1,1e-12);
      near(M.dot(c,ao.L),k==="rhf" ? .5 : spin[k].same,1e-12);
    }
  }
  assert.throws(()=>E.density(spin,"bad"));
});
test("density is cylindrical, odd natural orbital has an exact central node",()=>{
  const f=E.sampler(spin,E.density(spin,"fci",true));
  const g=E.sampler(spin,X.field(spin,"u","rhf").coeff);
  near(f(1,1,0),f(1,.6,.8),1e-14);
  near(g(1,0,0),-g(-1,0,0),1e-14);
  near(g(0,1,0),0,1e-15);
  assert.ok(f(1,0,0)>f(-1,0,0));
});
test("matrix and signed volumetric exports can be parsed independently",()=>{
  const matrix=JSON.parse(X.matrix(spin));
  near(matrix.fci.energy,spin.fci.energy);
  assert.equal(matrix.eri.length,10**4);
  const rows=X.cube(spin,"u","fci",.5).trim().split("\n");
  const dimensions=rows.slice(3,6).map(r=>Number(r.trim().split(/\s+/)[0]));
  const data=rows.slice(8).join(" ").trim().split(/\s+/).map(Number);
  assert.equal(data.length,dimensions.reduce((a,b)=>a*b));
  assert.ok(Math.min(...data)<0 && Math.max(...data)>0);
  assert.ok(data.every(Number.isFinite));
  assert.throws(()=>X.cube(spin,"u","fci",.001));
});
test("integrating the exported conditional density recovers its probability",()=>{
  const rows=X.cube(spin,"left","fci",.2).trim().split("\n");
  const [nx,ny,nz]=rows.slice(3,6).map(r=>Number(r.trim().split(/\s+/)[0]));
  let total=0, left=0, index=0;
  for (const line of rows.slice(8)) for (const value of line.trim().split(/\s+/)) {
    const i=Math.floor(index++/(ny*nz)),p=Number(value)*.2**3;
    total+=p;
    if (i<(nx-1)/2) left+=p;
    else if (i===(nx-1)/2) left+=p/2;
  }
  near(total,1,2e-4);near(left,spin.fci.same,.0007);
});
