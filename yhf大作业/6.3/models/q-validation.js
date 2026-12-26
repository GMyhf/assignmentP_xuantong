/* A paired trial generator. Hidden labels and deletion counts never enter
   QRaman.identify. The CLI and browser use the same stream and scoring rule. */
const QValidation=(()=>{
  "use strict";
  const N=typeof module==="undefined"?QNuclear:require("./q-nuclear.js");
  const R=typeof module==="undefined"?QRaman:require("./q-raman.js");
  // HD: independent computed positions, Swansea thesis table 2.2.
  // H2 and D2: measured line centers from Jennings et al. (1986).
  const library={H2:R.samples.A.peaks,HD:[267.080,443.092,616.096,785.000,948.822,1106.725],D2:R.samples.B.peaks};
  const holdout=20270511;
  const defaults={seed:holdout,drop:25,noise:1,offset:0};
  const ids=mask=>N.isotopologues.filter((_,i)=>mask&(1<<i));
  const hidden=c=>!!c.mask && c.kept.some((count,i)=>!count && (c.mask&(1<<i)));
  const round=x=>Number(x.toFixed(8));
  function scenarios(seed=holdout,drop=25,noise=1,offset=0) {
    if (!Number.isInteger(seed)||seed<1||seed>4294967295 ||
        !Number.isInteger(drop)||drop<0||drop>100 ||
        !Number.isFinite(noise)||noise<0||noise>10 ||
        !Number.isFinite(offset)||Math.abs(offset)>10) throw new RangeError("模拟参数超出范围");
    let x=seed;
    const rand=()=>{x^=x<<13;x^=x>>>17;x^=x<<5;return (x>>>0)/4294967296;};
    const uniform=()=>100+rand()*1500;
    const cases=[];
    for (let mask=1;mask<=7;mask++) for (let i=0;i<100;i++) {
      const peaks=[uniform()],kept=[0,0,0];
      N.isotopologues.forEach((id,j)=>{
        if (mask&(1<<j)) for (const z of library[id]) if (rand()>=drop/100) {
          peaks.push(z+(2*rand()-1)*noise+offset);
          kept[j]++;
        }
      });
      cases.push({mask,kept,peaks:peaks.sort((a,b)=>a-b)});
    }
    for (let i=0;i<300;i++) cases.push({mask:0,kept:[0,0,0],peaks:Array.from({length:6},uniform).sort((a,b)=>a-b)});
    return cases;
  }
  function testCase(model,c) {
    const {systems,tolerance,consistency,absolute}=model;
    const r=R.identify(systems,c.peaks,tolerance,consistency,absolute);
    const mask=r.accepted?r.best.mask:0;
    const outcome=c.mask===0 ? (mask?"falsePositive":"negativeRejected") :
      !mask?"abstain":mask===c.mask?"correct":"wrong";
    return {mask,outcome};
  }
  function counts() {
    return {correct:0,wrong:0,abstain:0,falsePositive:0,negativeRejected:0};
  }
  function stress(systems,tests,tolerance,consistency=true,absolute=false) {
    const model={systems,tolerance,consistency,absolute};
    const totals=counts();
    let counterexample=null,nullExample=null;
    for (const c of tests) {
      const {mask,outcome}=testCase(model,c);
      totals[outcome]++;
      if (outcome==="falsePositive" && !nullExample) nullExample={peaks:c.peaks.map(round),mask};
      if (outcome==="wrong" && !counterexample) {
        counterexample={peaks:c.peaks.map(round),truth:c.mask,mask,kept:c.kept};
      }
    }
    return {tolerance,unit:absolute?"cm-1":"%",consistency,...totals,counterexample,nullExample};
  }
  // The caller chooses how much work to do per frame. A canceled dialog can
  // drop this object without leaving a running worker or a timer behind.
  function paired(tests,baseline,current) {
    const rows=[],a=counts(),b=counts(),both={newOnly:0,oldOnly:0,eitherHidden:0};
    function advance(budget=40) {
      if (!Number.isInteger(budget)||budget<1) throw new RangeError("批次大小须为正整数");
      const stop=Math.min(tests.length,rows.length+budget);
      while (rows.length<stop) {
        const c=tests[rows.length], old=testCase(baseline,c), now=testCase(current,c);
        a[old.outcome]++;b[now.outcome]++;
        if (hidden(c)) both.eitherHidden++;
        if (now.outcome==="correct"&&old.outcome!=="correct") both.newOnly++;
        if (old.outcome==="correct"&&now.outcome!=="correct") both.oldOnly++;
        rows.push({number:rows.length+1,...c,old,now});
      }
      return rows.length===tests.length;
    }
    return {rows,a,b,both,advance};
  }
  return {defaults,holdout,scenarios,stress,paired,ids,hidden};
})();
if (typeof module!=="undefined") module.exports=QValidation;
