/* Position-only, order-preserving alignment of rotational Raman peaks.
   Indicators here are teaching loss functions, not posterior probabilities. */
const QRaman = (() => {
  "use strict";
  const N=typeof module==="undefined"?QNuclear:require("./q-nuclear.js");
  const ids=N.isotopologues;
  // A and B: Jennings, Weber & Brault, Appl. Opt. 25 (1986), Tables I–II.
  // C is constructed from subsets of the measured lines plus one decoy.
  const samples={
    A:{label:"样本 A · 实测",peaks:[354.373,587.027,814.419,1034.671],truth:["H2"]},
    B:{label:"样本 B · 实测",peaks:[179.068,297.533,414.648,529.900,642.806,752.923],truth:["D2"]},
    C:{label:"样本 C · 合成混谱",peaks:[179.068,297.533,354.373,529.900,587.027,642.806,703.200,814.419,1034.671],truth:["H2","D2"]},
    D:{label:"样本 D · 单峰",peaks:[354.373],truth:[]},
    // Negative controls drawn by tools/quantum-benchmark.cjs, seed 20261219.
    E:{label:"对照 E · 随机峰",peaks:[180.256677,357.502408,357.702887,746.935984,1229.305821,1446.800177],truth:[]},
    F:{label:"对照 F · 随机峰",peaks:[184.449846,480.894649,615.672824,784.174369,816.466542,1023.998266],truth:[]},
    // The source contains H2 but every one of its lines was dropped. One
    // unrelated peak survives. This exposes a limit of exact set recovery.
    G:{label:"对照 G · 整组漏峰",peaks:[179.200099,297.901363,413.899486,529.192064,564.931555,643.069633,753.012785],truth:["H2","D2"]}
  };
  // Veirs and Rosenblatt (1986), Tables I, II, IV. First four measured
  // Q1 transitions for each gas. Mixtures below are constructed, not measured.
  const qSamples={
    QH:{label:"样本 H · 实测 Q₁",peaks:[4161.200,4155.281,4143.493,4125.903],truth:["H2"]},
    QHD:{label:"样本 I · 实测 Q₁",peaks:[3632.2,3628.4,3620.6,3609.2],truth:["HD"]},
    QD:{label:"样本 J · 实测 Q₁",peaks:[2993.6,2991.5,2987.2,2981.0],truth:["D2"]}
  };
  for (const item of Object.values(qSamples)) item.peaks.sort((a,b)=>a-b);
  qSamples.QG={label:"对照 G · 模拟补测",truth:["H2","D2"],
    peaks:[...qSamples.QH.peaks,...qSamples.QD.peaks].sort((a,b)=>a-b)};
  qSamples.QM={label:"三组分 · 合成 Q₁",truth:["H2","HD","D2"],
    peaks:[...qSamples.QG.peaks,...qSamples.QHD.peaks].sort((a,b)=>a-b)};
  function branchData(branch="S0") {
    if (branch==="S0") return {samples,lo:100,hi:1600,field:"shifts",label:"S₀",symbol:"S"};
    if (branch==="Q1") return {samples:qSamples,lo:2800,hi:4300,field:"qBranch",label:"Q₁",symbol:"Q"};
    throw new RangeError("未知的拉曼支");
  }
  const penalties={spurious:1,missing:.08,component:.6,minMargin:.25,minFraction:.60,maxScatter:.0075};
  function validate(peaks,branch="S0") {
    const {lo,hi}=branchData(branch);
    if (!Array.isArray(peaks) || !peaks.length || peaks.length>30) throw new RangeError("请输入 1 至 30 个峰位。");
    if (peaks.some(x=>!Number.isFinite(x)||x<lo||x>hi)) throw new RangeError("峰位必须在 "+lo+" 至 "+hi+" cm⁻¹ 之间。");
    const sorted=peaks.slice().sort((a,b)=>a-b);
    if (new Set(sorted).size!==peaks.length) throw new RangeError("同一个峰位只能出现一次。");
    return sorted;
  }
  function parse(raw,branch="S0") {
    if (typeof raw!=="string" || raw.length>8192) throw new Error("请输入一列简短的拉曼位移。");
    let tokens=raw.replace(/^\uFEFF/,"").trim().replace(/^(?:shift_cm-1|raman_shift_cm-1|峰位)\s*[\r\n]+/i,"")
      .split(/[\s,，;；]+/u);
    if (tokens.some(t=>!/^\+?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(t))) {
      throw new Error("只接受数字峰位，用换行、空格或逗号分隔。可选列名为 shift_cm-1。");
    }
    return validate(tokens.map(Number),branch);
  }
  function predictions(systems,branch="S0") {
    const {field}=branchData(branch);
    return ids.flatMap(id=>systems[id].rotation[field].map((shift,j)=>({id,j,shift})))
      .sort((a,b)=>a.shift-b.shift);
  }
  // Single source of the match score, shared with the step-through UI.
  // An absolute window is in cm^-1, a relative window is a fraction here.
  function loss(observation,shift,tolerance,absolute=false) {
    const residual=(observation-shift)/(absolute?1:observation);
    return Math.abs(residual)<=tolerance ? (residual/tolerance)**2 : Infinity;
  }
  // D[i,j] minimises the loss for two prefixes. Every observed or calculated
  // line can be used at most once. Ties favour a match, then a missed line.
  function align(obs,lines,tolerance,explain=false,absolute=false) {
    const m=obs.length,n=lines.length,w=n+1;
    const dp=new Float64Array((m+1)*w),back=new Uint8Array(dp.length);
    const {spurious,missing}=penalties;
    for (let i=1;i<=m;i++) {dp[i*w]=i*spurious;back[i*w]=1;}
    for (let j=1;j<=n;j++) {dp[j]=j*missing;back[j]=2;}
    for (let i=1;i<=m;i++) for (let j=1;j<=n;j++) {
      const index=i*w+j;
      const match=dp[index-w-1]+loss(obs[i-1],lines[j-1].shift,tolerance,absolute);
      const found=dp[index-1]+missing, extra=dp[index-w]+spurious;
      dp[index]=Math.min(match,found,extra);
      back[index]=dp[index]===match ? 3 : dp[index]===found ? 2 : 1;
    }
    let i=m,j=n,err2=0;
    const pairs=[],unmatched=[],absent=[],path=[];
    while (i||j) {
      const action=back[i*w+j];
      if (explain) path.push({i,j,action,cost:dp[i*w+j]});
      if (action===3) {
        --i; --j;
        const line=lines[j], diff=obs[i]-line.shift;
        pairs.push({index:i,obs:obs[i],...line,diff});
        err2+=diff*diff;
      } else if (action===2) absent.push(lines[--j]);
      else unmatched.push(--i);
    }
    const result={cost:dp[m*w+n],pairs:pairs.reverse(),unmatched:unmatched.reverse(),
      absent:absent.reverse(),rmse:pairs.length?Math.sqrt(err2/pairs.length):null};
    if (explain) result.trace={dp,back,width:w,path:path.reverse()};
    return result;
  }
  function identify(systems,peaks,tolerance=2.5,consistency=true,absolute=false,branch="S0") {
    if (typeof absolute!=="boolean" || typeof consistency!=="boolean") throw new RangeError("未知的匹配规则");
    if (!Number.isFinite(tolerance)||tolerance<.25||tolerance>5) throw new RangeError("匹配容差超出范围");
    const window=absolute?tolerance:tolerance/100;
    const obs=validate(peaks,branch), all=predictions(systems,branch), models=[];
    for (let mask=0;mask<(1<<ids.length);mask++) {
      const species=ids.filter((_,k)=>mask&(1<<k));
      const lines=all.filter(line=>species.includes(line.id));
      const fit=align(obs,lines,window,false,absolute);
      models.push({...fit,species,mask,score:fit.cost+penalties.component*species.length});
    }
    models.sort((a,b)=>a.score-b.score||a.species.length-b.species.length||a.mask-b.mask);
    const best=models[0], margin=models[1].score-best.score, fraction=best.pairs.length/obs.length;
    const sparse=best.species.some(id=>best.pairs.filter(p=>p.id===id).length<2);
    // A smooth error in the bond length predominantly changes the rotational
    // scale for all three isotopologues. Accidental matches can have wildly
    // different relative residuals. This is a diagnostic, not a fit.
    const errors=best.pairs.map(p=>p.diff/p.obs);
    const mean=errors.reduce((a,b)=>a+b,0)/(errors.length||1);
    const scatter=errors.length?Math.sqrt(errors.reduce((z,x)=>z+(x-mean)**2,0)/errors.length):null;
    let reason="";
    if (obs.length<2) reason="一个峰不足以确定成分，请补充同一转动支的其他峰。";
    else if (!best.species.length) reason="所有成分组合的代价均未优于空模型。";
    else if (sparse) reason="至少有一种候选分子只得到一个峰的支持。";
    else if (fraction<penalties.minFraction) reason="已匹配的峰少于观测峰的 60%。";
    else if (margin<penalties.minMargin) reason="前两名代价相差不到 0.25，证据不足。";
    else if (consistency && scatter>penalties.maxScatter) reason="各峰相对残差的标准差超过 0.75 个百分点，匹配可能是巧合。";
    return {branch,obs,all,models,best,margin,fraction,reason,accepted:!reason,window,absolute,tolerance,tolerancePct:absolute?null:tolerance,scatter};
  }
  const name=ids=>ids.length?ids.map(id=>N.isotopes[id].label).join(" + "):"空模型";
  return {samples,qSamples,branchData,penalties,parse,validate,predictions,loss,align,identify,name};
})();
if (typeof module!=="undefined") module.exports=QRaman;
