"use strict";

// Small checks that can run without Node. More exhaustive tests live in tests/.
const Checks=(()=>{
  const node=typeof module==="object";
  const K=node?require("./kinetics.js"):Kinetics;
  const D=node?require("./design.js"):ExperimentDesign;
  const S=node?require("./spectroscopy.js"):Spectroscopy;
  const T=node?require("./thermodynamics.js"):Thermodynamics;
  const F=node?require("./field.js"):PhaseField;
  const Q=node?require("./q-electron.js"):QElectron;
  const N=node?require("./q-nuclear.js"):QNuclear;
  const P=node?require("./q-precision.js"):QPrecision;
  const R=node?require("./q-raman.js"):QRaman;
  function run() {
    const rows=[];
    const check=(name,fn)=>{
      try {const [pass,value]=fn(); rows.push({name,pass:!!pass,value});}
      catch (err) {rows.push({name,pass:false,value:err.message});}
    };
    check("串联反应 · 交换速率的最大 C 差异",()=>{
      let error=0;
      for (let i=0;i<=100;i++) {
        const a=K.concentrations(1,.1,i/5),b=K.concentrations(.1,1,i/5);
        error=Math.max(error,Math.abs(a.c-b.c));
      }
      return [error<1e-13,error.toExponential(1)];
    });
    check("无噪声 · 取样点与解析解相符",()=>{
      const t=K.optimalTime(.1,1,15);
      return [Math.abs(t-Math.log(10)/.9)<1e-12,t.toFixed(6)+" min"];
    });
    check("有序速率网格 · 两个等权假设",()=>{
      const pair=[{k1:1,k2:.1,weight:.5},{k1:.1,k2:1,weight:.5}];
      const gain=k=>D.makeEvaluator(pair,k,0,"constant")(2).gain;
      return [gain("A")===1&&gain("C")===0,"测 A 得 "+gain("A")+" bit，测 C 得 "+gain("C")+" bit"];
    });
    check("C₄ 到 C₁₀ · 构造异构体数",()=>{
      const values=[4,5,6,7,8,9,10].map(n=>S.generateCandidates(n).length);
      return [values.join()==="2,3,5,9,18,35,75",values.join("、")];
    });
    check("七碳 · 确认 CH₃–CH₂ 后的候选",()=>{
      const all=S.generateCandidates(7);
      const ev={peaks:3,dept90:1,positive:2,negative:1};
      const a=S.diagnose(all,ev), b=S.diagnose(all,{...ev,links:{"12":true}});
      return [a.matches.length===2&&b.matches.length===1&&b.matches[0].name==="3-乙基戊烷",
        `${a.matches.length} → ${b.matches.length}，${b.matches[0]?.name}`];
    });
    check("正规溶液 · 共存组成与对称性",()=>{
      const [a,b]=T.phaseBounds(450,10000).binodal;
      return [Math.abs(a+b-1)<1e-12&&Math.abs(a-.11125)<1e-5,a.toFixed(6)+" / "+b.toFixed(6)];
    });
    check("非对称溶液 · 公切线的最大斜率差",()=>{
      const [a,b]=T.phaseBounds(450,10000,1800).binodal;
      const g=x=>T.freeEnergy(450,10000,x,1800);
      const m=(g(b)-g(a))/(b-a);
      const e=Math.max(...[a,b].map(x=>Math.abs(T.slope(450,10000,x,1800)-m)));
      return [e<1e-7,e.toExponential(1)+" J/mol"];
    });
    const settings={x:.4,T:420,omega:10000,ratio:0};
    check("二维相场 · 物料偏差与自由能变化",()=>{
      const f=F.create(settings,24),stats=f.run(180);
      const drift=Math.abs(stats.mean-.4);
      return [drift<1e-12&&stats.energy<stats.startEnergy,drift.toExponential(1)+"，"+(stats.energy-stats.startEnergy).toFixed(4)+" J/mol"];
    });
    check("初始增长率 · 长波增长和短波衰减",()=>{
      const a=F.probe(settings,9), b=F.probe(settings,18);
      return [a.observed>0&&b.observed<0&&Math.max(a.error,b.error)<1e-7,
        "m = 9 时 "+a.observed.toFixed(5)+"，m = 18 时 "+b.observed.toFixed(5)];
    });
    check("氢分子 · 0.74 Å 最小基组",()=>{
      const a=Q.solve("sto",.74/Q.BOHR);
      return [Math.abs(a.rhf.energy+1.1167593074)<2e-8&&Math.abs(a.fci.energy+1.1372838345)<2e-8,
        "FCI "+a.fci.energy.toFixed(8)+" Eₕ"];
    });
    check("断键 · 两个电子的同侧概率",()=>{
      const a=Q.solve("polar",3/Q.BOHR);
      return [a.uhf.s2>.99&&a.fci.same<.02&&a.fci.error<1e-10,(100*a.fci.same).toFixed(3)+"%"];
    });
    check("核振动 · 基频次序与波包归一",()=>{
      const p=N.potentials("sto"),systems=N.isotopologues.map(k=>N.isotope(p,k));
      const [h,m,d]=systems.map(x=>x.neutral.gap);
      const prob=N.packet(N.transitions(systems[0]),13).sum;
      return [h>m&&m>d&&Math.abs(1-prob)<1e-9,"H₂ > HD > D₂，范数平方 "+prob.toFixed(7)];
    });
    check("拉曼 · 一对一指认与杂峰",()=>{
      const fit=R.align([200,201,400],[{shift:200.1},{shift:401}],.02);
      return [fit.pairs.length===2&&fit.unmatched[0]===1,"跳过 "+(fit.unmatched[0]===1?"201":"其他")+" cm⁻¹"];
    });
    check("ECG · 变分次序与定核能量",()=>{
      const diff=1e6*(P.point-N.benchmark.energy);
      return [P.source.stages.every((row,i,a)=>!i||row[1]<a[i-1][1])&&diff>0&&diff<15,
        "单点偏差 +"+diff.toFixed(3)+" μEₕ"];
    });
    let systems;
    check("绝热修正 · 三种分子基频",()=>{
      systems=P.systems("dboc");
      const errors=N.isotopologues.map(id=>Math.abs(systems[id].difference));
      return [errors.every(x=>x<1),errors.map(x=>x.toFixed(3)).join(" / ")+" cm⁻¹"];
    });
    check("H₂ · 电离阈值",()=>{
      const ie=systems.H2.ie;
      return [Math.abs(ie-N.benchmark.ionization)<.0006,ie.toFixed(6)+" eV"];
    });
    check("拉曼 · 合成混谱与随机峰",()=>{
      const [c,f]=["C","F"].map(k=>R.identify(systems,R.samples[k].peaks,2.5,true,true));
      return [c.accepted&&c.best.mask===5&&c.best.pairs.length===8&&!f.accepted,
        "C "+c.best.pairs.length+" / 9，F "+(f.accepted?"误报":"拒答")];
    });
    return rows;
  }
  return {run};
})();
if(typeof module==="object") module.exports=Checks;
