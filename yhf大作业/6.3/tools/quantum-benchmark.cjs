"use strict";
// Quantitative replay and controlled stress tests, including an independent
// publication for H2 and D2. See docs/quantum.md for the provenance.
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
const E=require("../models/q-electron.js"),N=require("../models/q-nuclear.js");
const R=require("../models/q-raman.js"),X=require("../models/q-export.js");
const P=require("../models/q-precision.js");
const root=path.resolve(__dirname,"../examples");
const round=x=>Number(x.toFixed(8));
// Veirs & Rosenblatt (1986), first four S0 transitions from Tables I and II.
const external={H2:[354.365,587.087,814.456,1034.698], D2:[179.108,297.51,414.61,529.81]};
const V=require("../models/q-validation.js");
const seed=20261219,validationSeed=20270101;
const {holdout,stress}=V;
const scenarios=(value=seed)=>V.scenarios(value);
function precisionBenchmark(legacy,writing) {
  const bo=P.systems("ecg"), corrected=P.systems("dboc");
  const systems={};
  for (const id of N.isotopologues) {
    const b=bo[id], a=corrected[id], fc=N.transitions(a);
    const errors=Object.fromEntries(Object.entries(P.errors(b,a)).map(([k,v])=>[k,round(v)]));
    systems[id]={fixedGap:round(b.neutral.gap),correctedGap:round(a.neutral.gap),errors,
      fixedIE:round(b.ie),correctedIE:round(a.ie),strongest:fc.strongest.v,captured:round(fc.captured),
      packet8_2fs:round(N.packet(fc,8.2).survival),shifts:a.rotation.shifts.map(round),qBranch:a.rotation.qBranch.map(round)};
  }
  const examples=Object.fromEntries([...Object.entries(external),
    ...Object.entries(R.samples).map(([k,s])=>[k,s.peaks])].map(([k,peaks])=>{
      const fit=R.identify(corrected,peaks,2.5,true,true);
      return [k,{accepted:fit.accepted,species:fit.accepted?fit.best.species:[],
        matched:fit.best.pairs.length,rmse:fit.best.rmse===null?null:round(fit.best.rmse)}];
    }));
  const vibrational={};
  for (const [name,{peaks,truth}] of Object.entries(R.qSamples)) {
    const fit=R.identify(corrected,peaks,2.5,true,true,"Q1");
    assert.ok(fit.accepted);
    assert.deepEqual(fit.best.species,truth);
    vibrational[name]={species:fit.best.species,matched:fit.best.pairs.length,rmse:round(fit.best.rmse)};
    if (writing) fs.writeFileSync(path.join(root,"raman-"+name+".csv"),"shift_cm-1\n"+peaks.join("\n")+"\n");
  }
  const trials=[seed,validationSeed,holdout].map(value=>{
    const cases=scenarios(value);
    const completelyHidden=cases.filter(V.hidden).length;
    return {seed:value,completelyHidden,legacy:stress(legacy,cases,2.5),
      fixedWindowLegacy:stress(legacy,cases,2.5,true,true),
      relativeCorrected:stress(corrected,cases,2.5),
      fixedWindowBO:stress(bo,cases,2.5,true,true),
      corrected:stress(corrected,cases,2.5,true,true)};
  });
  if (writing) {
    fs.writeFileSync(path.join(root,"ecg-levels.csv"),X.levels(corrected));
    fs.writeFileSync(path.join(root,"ecg-photo.csv"),X.lines(N.transitions(corrected.H2)));
    fs.writeFileSync(path.join(root,"ecg-potential.csv"),X.curves(P.potential("dboc","H2")));
  }
  return {holdout,stages:P.source.stages,ionAtTwo:P.source.ionPoint,systems,examples,vibrational,trials};
}
function benchmark(writing=false) {
  const cases=scenarios(), validation=scenarios(validationSeed);
  const result={seed,validationSeed,conditions:{positive:700,negative:300},bases:{}};
  for (const key of E.names) {
    const p=N.potentials(key), systems=Object.fromEntries(N.isotopologues.map(id=>[id,N.isotope(p,id)]));
    const rotations={};
    for (const [id,sys] of Object.entries(systems)) {
      const fc=N.transitions(sys);
      rotations[id]={gap:round(sys.neutral.gap),error:round(sys.difference),ionization:round(sys.ie),
        transitions:sys.rotation.shifts.map(round),strongest:fc.strongest.v,captured:round(fc.captured),
        packet8_2fs:round(N.packet(fc,8.2).survival)};
    }
    const summarize=peaks=>{
      const r=R.identify(systems,peaks);
      return {accepted:r.accepted,species:r.accepted?r.best.species:[],count:r.best.pairs.length,
        rmse:r.best.rmse===null?null:round(r.best.rmse),margin:round(r.margin)};
    };
    const ref=Object.fromEntries(Object.entries(external).map(([name,peaks])=>[name,summarize(peaks)]));
    const samples=Object.fromEntries(Object.entries(R.samples).map(([id,s])=>[id,summarize(s.peaks)]));
    const a=E.solve(key,3/E.BOHR), point=E.solve(key,N.benchmark.r);
    result.bases[key]={geometries:p.rows.length,cf:round(p.cf*E.BOHR),r_e:round(p.fci.min.r*E.BOHR),
      depth:round((p.fci.limit-p.fci.min.energy)*E.EV),fciAtReference:round(point.fci.energy),
      sameAt3:round(a.fci.same),spinAt3:round(a.uhf.s2),rotations,samples,external:ref,
      baseline:stress(systems,cases,2.5,false),trials:[1,2.5,4].map(tol=>stress(systems,cases,tol)),
      validation:[false,true].map(check=>stress(systems,validation,2.5,check))};
    if (key==="polar") {
      result.precision=precisionBenchmark(systems,writing);
      for (const id of ["H2","D2"]) assert.deepEqual(ref[id].species,[id]);
      for (const id of ["A","B","C","D","E"]) assert.deepEqual(samples[id].species,R.samples[id].truth);
      // Negative control F remains a documented false match at this setting.
      assert.deepEqual(samples.F.species,["H2","HD"]);
      assert.deepEqual(cases[741].peaks.map(x=>Number(x.toFixed(6))),R.samples.E.peaks);
      assert.deepEqual(cases[702].peaks.map(x=>Number(x.toFixed(6))),R.samples.F.peaks);
      if (writing) {
        for (const [name,peaks] of Object.entries({A:R.samples.A.peaks,B:R.samples.B.peaks,C:R.samples.C.peaks,
          "external-hydrogen":external.H2,"external-deuterium":external.D2})) {
          fs.writeFileSync(path.join(root,"raman-"+name+".csv"),"shift_cm-1\n"+peaks.join("\n")+"\n");
        }
        fs.writeFileSync(path.join(root,"quantum-levels.csv"),X.levels(systems));
        fs.writeFileSync(path.join(root,"quantum-photo.csv"),X.lines(N.transitions(systems.H2)));
      }
    }
  }
  return result;
}
if (require.main===module) {
  const r=benchmark();
  for (const [name,data] of Object.entries(r.bases)) {
    console.log(name,data.external);
    console.table([data.baseline,...data.trials,...data.validation].map(({counterexample,nullExample,...x})=>x));
  }
  console.table(r.precision.trials.flatMap(({seed,completelyHidden,...results})=>
    Object.entries(results).map(([model,{correct,wrong,abstain,falsePositive}])=>
     ({seed,model,correct,wrong,abstain,falsePositive,completelyHidden}))));
  console.log("Reproducible failure at 2.5%",r.bases.polar.trials[1].counterexample,r.bases.polar.baseline.nullExample);
}
module.exports={external,scenarios,stress,precisionBenchmark,benchmark};
