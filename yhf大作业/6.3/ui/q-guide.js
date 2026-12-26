"use strict";
// A guided run only switches real controls. Readers can adjust any parameter,
// save a stage to the notebook, then return to their previous experiment.
const QGuide=(()=>{
  const {id,icon}=UI;
  const steps=[
    ["先看单个电子","键长拉到 3 Å。两种算法都给出左右各一半，这能说明两个电子一定分居两侧吗？",
      {view:"cloud",r:3,field:"total"}],
    ["给出一个条件","已知一个电子在左边。比较两幅图中的同侧概率，再把键长拖回平衡附近。",
      {view:"cloud",r:3,field:"left"}],
    ["检查自旋","在断键曲线上向左拖动。找出 UHF 的自旋平方开始偏离单重态零值的位置。",
      {view:"bond",r:3,curve:"spin"}],
    ["从能量到基频","留意下方三种基组的结果。单点能量误差更小，基频误差也一定更小吗？",
      {view:"vib",spectral:"linked",v:1}],
    ["拆开剩余误差","用显式相关高斯势能和核质量修正重新求解。打开“精度对照”，再切换到 D₂ 观察。",
      {view:"vib",v:1}],
    ["预测电离谱","初态取 v = 0。点击谱线检查两条核波函数的重叠，比较最强峰和最低电离阈值。",
      {view:"photo",initial:0,final:2}],
    ["把谱线合成波包","电离后 8.2 fs，返回概率几乎为零。点“回到 0 fs”，观察归一化与演化。",
      {view:"packet",time:8.2}],
    ["反推混合成分","点“匹配过程”，看算法为什么跳过 703.200 cm⁻¹。还能找出哪两条 D₂ 峰缺失吗？",
      {view:"raman",sample:"C",chosen:6}],
    ["挑战一次误判","对照 F 全是随机峰。旧模型在 2.5% 容差下依然给出成分，检查它配上了哪些峰。",
      {view:"raman",sample:"F",chosen:2,spectral:"linked",windowMode:"relative"}],
    ["复核结论","同样的 F 改用绝热修正与绝对容差。点“现场盲测”，载入一组新模型仍判错的样本。",
      {view:"raman",sample:"F",chosen:2}]
  ];
  function create(defaults,read,apply) {
    const host=id("q-guide");
    const start=document.createElement("button");
    start.className="q-guide-start";start.id="q-guide-start";
    start.innerHTML=icon("play",13)+"三分钟演示";
    id("title").append(start);
    let previous=null,position=0;
    function finish() {
      if (!previous) return;
      const original=previous;
      previous=null;
      host.hidden=true;start.hidden=false;
      apply(original);
      start.focus({preventScroll:true});
    }
    function go(index) {
      if (index===steps.length) {finish();return;}
      position=index;
      const [title,info,options]=steps[index];
      const last=index===steps.length-1;
      apply({...defaults,...options});
      host.innerHTML=`<div class="q-guide-copy" aria-live="polite"><h3><span>${index+1} / ${steps.length}</span>${title}</h3><p>${info}</p></div>
        <div class="q-guide-controls"><button class="text-button" id="q-guide-exit">退出并还原</button>
          <button class="light" title="重新加载这一步" aria-label="重新加载这一步" id="q-guide-repeat">${icon("undo",15)}</button>
          <button class="light" id="q-guide-prev" ${index===0?"disabled":""}>上一步</button>
          <button class="primary" id="q-guide-next">${last?"结束演示":"下一步"} ${icon("arrow",14)}</button></div>`;
      id("q-guide-next").onclick=()=>go(position+1);
      id("q-guide-prev").onclick=()=>go(position-1);
      id("q-guide-repeat").onclick=()=>go(position);
      id("q-guide-exit").onclick=finish;
      id("q-guide-next").focus({preventScroll:true});
      if (host.getBoundingClientRect().top<0) host.scrollIntoView({block:"start"});
    }
    start.onclick=()=>{
      previous=read();
      host.hidden=false;start.hidden=true;
      go(0);
    };
    return {prior:()=>previous};
  }
  return {create,steps};
})();
