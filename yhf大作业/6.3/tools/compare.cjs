"use strict";

// Optional side-by-side comparison with the previous local project (read only).
// Example: node tools/compare.cjs ..  (from the 6.3 directory).
const path=require("node:path");
const fs=require("node:fs");
const assert=require("node:assert/strict");
const dir=path.resolve(process.argv[2]??path.join(__dirname,"../.."));
const labs=["kinetics","spectroscopy","thermodynamics"];
const paths=labs.map(name=>path.join(dir,name,"core.js"));
if (!paths.every(name=>fs.existsSync(name))) {
  console.error("找不到旧版的三个 core.js。请给出旧版项目根目录。独立复现新版案例可用 node tools/replay.cjs。");
  process.exitCode=1;
} else {
  const earlier=paths.map(name=>require(name));
  const current=labs.map(name=>require("../models/"+name+".js"));
  function run([K,S,T]) {
    const kinetics=["constant","low"].map(mode=>{
      const data=K.simulate(1,.1,15,25,.03,2026,mode);
      const fit=K.fitProduct(data,.03,mode);
      const {slow,fast}=fit.best;
      const opt=K.design(slow,fast,15,.03,mode);
      const {measured}=K.sampleA(1,slow,fast,opt.t,.03,2026,mode);
      const after=K.refitWithA(fit,opt.t,measured,.03);
      return {mode,slow,fast,t:opt.t,measured,before:fit.accepted.length,after:after.accepted.length};
    });
    const assignments=[4,5,6].map(n=>S.generateCandidates(n).map(c=>[c.name,c.peaks,c.dept90,c.positive,c.negative]));
    const six=S.generateCandidates(6);
    const missing=[false,true].map(allowMissingQuaternary=>six.filter(c=>
      S.mismatches(c,{peaks:3,allowMissingQuaternary}).length===0).map(c=>c.name));
    const phases=[0,1800].map(L=>{
      const r=T.analyze(450,10000,.4,L);
      const [a,b]=r.binodal;
      const g=x=>T.freeEnergy(450,10000,x,L);
      return {L,a,b,slope:(g(b)-g(a))/(b-a),beta:r.fractions[1],state:r.state};
    });
    return {kinetics,assignments,missing,phases};
  }
  const baseline=run(earlier), result=run(current);
  assert.deepEqual(result,baseline);
  console.table(result.kinetics);
  console.table(result.phases);
  console.log("C6 three-signal fits with and without possible quaternary loss",result.missing);
  let comparisons=0;
  for (const omega of [4000,8500,10000,14000]) for(const q of [-.2,-.14,0,.18,.2]) {
    for (const T of [100,300,450,600,850,1200]) for(const x of [0,.09,.18,.37,.5,.83,1]) {
      assert.deepEqual(earlier[2].analyze(T,omega,x,omega*q),current[2].analyze(T,omega,x,omega*q));
      comparisons++;
    }
  }
  for(const a of [.05,.1,.6,1,2]) for(const b of [.05,.1,.6,1,2]) for(const t of [0,.01,.5,2,7,15,60]) {
    assert.deepEqual(earlier[0].concentrations(a,b,t),current[0].concentrations(a,b,t));
  }
  console.log("Same outputs for 175 concentration triples, 10 C4-C6 assignments and "+comparisons+" thermodynamic states.");
}
