"use strict";

// Run with --write to refresh the small demonstration files. By default
// the command only reads expected results and checks the live calculation.
const fs=require("node:fs"), path=require("node:path"),assert=require("node:assert/strict");
const K=require("../models/kinetics.js"), D=require("../models/design.js"), R=require("../models/readings.js");
const S=require("../models/spectroscopy.js"), T=require("../models/thermodynamics.js"), F=require("../models/field.js");
const root=path.resolve(__dirname,"../examples");
const writing=process.argv.includes("--write");
const rounded=x=>{
  assert.ok(Number.isFinite(x));
  const value=Number(x.toFixed(8));
  return value===0?0:value;
};
const conditions={T:450,x:.18,omega:10000,ratio:0,seed:2026};
const observations=K.simulate(1,.1,15,25,.03,2026);
function kinetics() {
  const first=K.fitProduct(observations,.03);
  const fit=K.updateFit(first,[],.03);
  const pair=K.design(.1,1,15,.03);
  const changes=["A","B","C"].map(channel=>{
    const model=D.scan(fit.rows,channel,.03,"constant",15,channel==="C"?null:pair.t);
    return {channel,minute:rounded(model.gain.t),gain:rounded(model.gain.gain),order:rounded(model.gain.orderGain)};
  });
  const reading=K.measure({k1:1,k2:.1,sigma:.03,seed:2026,mode:"constant"},pair.t,"A",0);
  const joint=K.updateFit(first,[reading],.03);
  const {data}=R.parse(R.counterexample);
  const bad=K.updateFit(K.fitProduct(data,.01),[],.01);
  const {decrease,rmse}=K.assess(bad.best,data,[],.01,"constant");
  return {recommended:changes,pairMinute:rounded(pair.t),sampleA:rounded(reading.observed),
    accepted:[fit.accepted.length,joint.accepted.length],
    badModel:{accepted:bad.accepted.length,drop:decrease.drop,rmse:rounded(rmse)}};
}
function spectroscopy() {
  const bySize=[4,5,6,7,8,9,10].map(n=>{
    const a=S.generateCandidates(n);
    const counts=a.map(c=>[c.peaks,c.dept90,c.positive,c.negative].join("/"));
    const fragments=a.map(c=>[...c.fragments.keys()].sort().join("/"));
    return {n,skeletons:a.length,distinctReadings:new Set(counts).size,distinctPathSets:new Set(fragments).size};
  });
  const c=S.generateCandidates(7);
  const measured={peaks:3,dept90:1,positive:2,negative:1};
  const {matches}=S.diagnose(c,measured);
  const q=S.decisionTree(matches);
  return {bySize,seven:{measured,question:S.fragmentLabel(q.key),yes:q.yes.items[0].name,no:q.no.items[0].name}};
}
function phase() {
  const seeds=[0,1,9.2].map(radius=>{
    const f=F.create({...conditions,kind:radius?"droplet":"noise",radius:radius||undefined});
    const count=()=>F.centralCluster(f.values,f.n,.5).area;
    const start=count(),stats=f.run(1800);
    assert.ok(Math.abs(stats.mean-.18)<1e-12 && stats.energy<stats.startEnergy);
    return {radius,area:[start,count()],sd:[rounded(f.startSD),rounded(stats.deviation)],
      deltaEnergy:rounded(stats.energy-stats.startEnergy),time:rounded(stats.time)};
  });
  const tangent=[0,1800].map(L=>{
    const r=T.analyze(450,10000,.4,L);
    const [a,b]=r.binodal;
    const g=x=>T.freeEnergy(450,10000,x,L);
    return {L,a:rounded(a),b:rounded(b),slope:rounded((g(b)-g(a))/(b-a)),beta:rounded(r.fractions[1])};
  });
  const params={...conditions,T:420,x:.4};
  const measured=F.dispersion(params).map(({mode})=>F.probe(params,mode));
  const best=measured.reduce((a,b)=>a.rate>b.rate?a:b);
  const wave={growing:measured.filter(v=>v.rate>0).length,fastest:best.mode,
    rate9:rounded(measured[8].observed),rate18:rounded(measured[17].observed)};
  assert.ok(measured.every(v=>v.error<1e-7));
  return {conditions,steps:1800,seeds,tangent,wave};
}
const result={kinetics:kinetics(),spectroscopy:spectroscopy(),phase:phase(),
  quantum:require("./quantum-benchmark.cjs").benchmark(writing)};
if(writing) {
  fs.mkdirSync(root,{recursive:true});
  fs.writeFileSync(path.join(root,"readings.csv"),R.example+"\n");
  fs.writeFileSync(path.join(root,"counterexample.csv"),R.counterexample+"\n");
  fs.writeFileSync(path.join(root,"seed-2026.csv"),"time,C\n"+observations.map(({t,observed})=>t+","+observed).join("\n")+"\n");
  fs.writeFileSync(path.join(root,"results.json"),JSON.stringify(result,null,2)+"\n");
}
function compare(a,b) {
  if (typeof a==="number" && !Number.isInteger(a)) {
    assert.ok(Math.abs(a-b)<2e-6,`${a} differs from ${b}`);return;
  }
  if (a && typeof a==="object") {
    assert.deepEqual(Object.keys(a),Object.keys(b));
    for(const k of Object.keys(a)) compare(a[k],b[k]);
  } else assert.equal(a,b);
}
compare(result,JSON.parse(fs.readFileSync(path.join(root,"results.json"),"utf8")));
console.table(result.kinetics.recommended);
console.table(result.spectroscopy.bySize);
console.log(result.phase.wave);
console.log("H2 / polar",result.quantum.bases.polar.rotations.H2);
console.log("Four demonstrations reproduced.");
