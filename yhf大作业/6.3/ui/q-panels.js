"use strict";
const QPanels = (() => {
  const {fixed:f,compact,pct,dialog,icon,tabs,bindTabs,id,table,download,escape}=UI;
  const Q=QElectron,N=QNuclear,X=QExport;
  const {EV,BOHR}=Q;
  const sign=(x,d=2)=>(x>0?"+":"")+f(x,d);
  const labels={cloud:"电子云",bond:"断键",vib:"同位素",photo:"电离谱",packet:"波包",raman:"鉴谱"};
  const basisName=key=>QPrecision.labels[key]||Q.sets[key].label;
  const methodName=method=>method.toUpperCase();
  const count=(s,q)=>s.method==="rhf" ? .5 : q[s.method].same;
  const modeName=s=>({left:"条件概率",total:"每电子概率",g:"成键自然轨道",u:"反键自然轨道",ion:"H₂⁺ 概率"})[s.field];
  const type=s=>s.field==="ion"?"单电子":s.field==="g"||s.field==="u"?"FCI":methodName(s.method);
  function mechanism(q) {
    return table(["方法","总能量 / Eₕ","同侧概率","⟨S²⟩ / ℏ²"],Q.methods.map(k=>[
      "<b>"+methodName(k)+"</b>",f(q[k].energy,7),pct(k==="rhf" ? .5 : q[k].same,2),f(k==="uhf"?q.uhf.s2:0,4)
    ]),"q-table");
  }
  function lower(s,q,job,fc) {
    if (s.view==="cloud" || s.view==="bond") {
      return `<div class="card-heading"><h2>同一键长，三种电子结构</h2><span class="pill">${f(s.r,3)} Å</span></div>
        ${mechanism(q)}
        <p class="q-foot">${q.uhf.slope<0 ?
        "允许两种自旋占据不同空间轨道后，UHF 降低了 "+f((q.rhf.energy-q.uhf.energy)*EV,3)+" eV。它混入了三重态成分，因此 ⟨S²⟩ 大于零。" :
        "此处 UHF 与 RHF 给出重合的解。拉长至 CF 点以后，可观察自旋对称性何时开始破缺。"}
        总能量包含核间排斥。表内为中性 H₂，左右区域按键中垂面划分。</p>`;
    }
    if (!job.ready) return "<h2>计算振动能级</h2><p class='q-foot'>正在生成中性分子和离子的势能曲线。</p>";
    if (s.view==="vib") {
      return `<div class="card-heading"><h2>同位素位移与实验值</h2><span class="pill">J = 0</span></div>
        ${table(["分子","计算 / cm⁻¹","实验 / cm⁻¹","差值 / cm⁻¹"],Object.values(job.systems).map(sys=>[
          "<b>"+sys.ref.label+"</b>",f(sys.neutral.gap,2),f(sys.ref.gap,5),sign(sys.difference)]),"q-table")}
        <p class="q-foot">${job.key==="dboc"?"电子定核曲线共用，动能和绝热修正都随核质量变化。":"势能曲线不变，只改约化质量。"}实验值来自 Dickenson 等的表 II，比较的是 v = 0 到 1 的能级差。同核分子的这一跃迁没有通常的电偶极红外强度。</p>`;
    }
    if (s.view==="photo") {
      const ref=fc.system.ref.wacks;
      return `<div class="card-heading"><h2>前五条振动跃迁</h2><span class="pill">v = ${s.initial}</span></div>
      ${table(["v′","束缚能 / eV","FC 因子",s.initial?"重叠积分":"Wacks 计算值"],fc.lines.slice(0,5).map(l=>[
        l.v,f(l.ev,4),f(l.weight,5),s.initial?sign(l.amplitude,5):f(ref[l.v],4)]),"q-table")}
      <p class="q-foot">${s.initial?"积分有符号，整体相位可任意改变。谱线强度使用模平方。":"Wacks 在 1964 年用 Morse 势给出对照计算。两套势能曲线的形状不同，最大棒高所在的跃迁可以不同。"}</p>`;
    }
    const systems=Object.values(job.systems);
    return `<div class="card-heading"><h2>同位素如何改变拍频</h2></div>
      ${table(["离子","ΔE₀₁ / cm⁻¹","两态周期 / fs","保留概率"],systems.map(sys=>[
        sys.ref.label+"⁺",f(sys.ion.gap,2),f(2*Math.PI*N.FS*N.CM/sys.ion.gap,2),pct(N.transitions(sys,s.initial).captured,2)]),"q-table")}
      <p class="q-foot">两态周期由 2πℏ / ΔE₀₁ 得到。实际波包叠加多个振动态，能级间隔随 v′ 改变，返回概率的各次峰高也会不同。当前图形对保留的束缚态子空间归一。</p>`;
  }
  function audit(s) {
    const id=s.view==="cloud"||s.view==="bond"?"H2":s.isotope;
    const active=(s.view==="cloud"||s.view==="bond"||s.spectral==="linked")?s.basis:s.spectral;
    const rows=[...Q.names,...QPrecision.keys].map(k=>{
      const job=QRun.get(k), sys=job?.systems?.[id];
      const b=`<button class="text-button q-basis-jump" data-basis="${k}" aria-pressed="${active===k}">${basisName(k)}</button>`;
      if (!sys) return [b,job?.error?"失败":"计算中","…","…"];
      return [b,sign(1000*(job.point-N.benchmark.energy),k==="ecg"||k==="dboc"?4:3),sign(sys.difference,2),f(sys.ie,4)];
    });
    return `<div class="card-heading"><h2>哪种模型更接近实验？</h2><span class="pill">${N.isotopes[id].label}</span></div>
      ${table(["势能模型","ΔE / mEₕ","Δν̃ / cm⁻¹","电离能 / eV"],rows,"q-table")}
      <p class="q-foot">ΔE 比较 R = 1.4011 a₀ 的定核能量，Δν̃ 对照实验基频。ECG 两行共用定核势能。${id==="H2" ? "NIST 给出 H₂ 电离能 15.42593 eV。" : "NIST 的 H₂ 电离能不能用于该同位素。"}</p>
      <div class="q-audit-links"><button class="text-button q-link" id="q-precision">精度对照 ${icon("arrow",15)}</button>
      <button class="text-button q-link" id="q-accuracy">检查网格 ${icon("arrow",15)}</button></div>`;
  }
  function accuracy(s,job) {
    if (!job.ready) {UI.toast("势能曲线计算完成后即可比较。"); return;}
    const iso=["cloud","bond"].includes(s.view)?"H2":s.isotope;
    const sys=job.systems[iso], ref=sys.ref;
    const body=dialog("网格加密能消除多少误差？",`<p>势能模型 ${basisName(job.key)}，分子 ${ref.label}，实验基频 ${f(ref.gap,5)} cm⁻¹。保持势能的 ${job.total} 个采样点不变，只改变核运动方程的差分间隔。</p>
      <div id="q-mesh"></div>
      <p class="note">两次步长的结果用 (4Eₕ − E₂ₕ) / 3 外推，这里的 h 表示网格步长。对照末两行变化量与最后一列，可判断继续加密核网格能否解释实验偏差。电子基组、势能插值与固定核近似仍会带来误差。</p>
      <p class="muted">能量基准采用 Pachucki 的非相对论定核总能量 ${N.benchmark.energy} Eₕ。当前电子方法在该点得到 ${f(job.point,10)} Eₕ。参照来源和不确定度见“实验原理”。</p>`,true);
    const mount=body.querySelector("#q-mesh");
    const rows=[800,1600,3200].map(n=>{
      const spec=n===1600?sys.neutral:N.spectrum(job.byIsotope?.[iso]||job.p,sys.neutral.field,ref.mu,n,2);
      return [n,f(spec.h.step,7),f(spec.fineGap,5),f(spec.gap,5),sign(spec.gap-ref.gap,5)];
    });
    mount.innerHTML=table(["区间数","步长 / a₀","差分 / cm⁻¹","外推 / cm⁻¹","外推 − 实验"],rows);
  }

  function inspect(q,s) {
    const {data:d,fci}=q, {n,ao,condition}=d;
    dialog("从原子轨道到基态能量",`<p>中性 H₂ · ${basisName(s.basis)} · 当前 R = ${f(s.r,3)} Å。${n} 个空间基函数，${d.ao.quartetCount} 次原始高斯四中心积分，${fci.d} 个全对称单重态组态。</p>
      ${tabs("q-detail",[["ci","组态矩阵"],["ao","积分"],["scf","自洽迭代"],["natural","自然轨道"]],"ci")}
      <div id="q-detail-body"></div>
      <div class="dialog-actions"><button id="q-matrix-save" class="light">${icon("download",16)}完整矩阵 JSON</button></div>`,true);
    const pane=id("q-detail-body");
    function matrix(a,k,names,kind) {
      const scale=Math.max(...a.map(Math.abs));
      const block=Array.from(a,(value,i)=>{
        const color=value>=0?"47,85,207":"218,83,43";
        const title=names[Math.floor(i/k)]+" × "+names[i%k]+"  "+f(value,7);
        return `<button type="button" class="q-cell" data-m="${i}" title="${escape(title)}" aria-label="${escape(title)}"
          style="background:rgba(${color},${.04+.9*Math.sqrt(Math.abs(value)/(scale||1))})"></button>`;
      }).join("");
      id("q-heat").innerHTML=`<div class="q-heatmap" style="--n:${k}">${block}</div><div class="q-entry"><p>${kind}</p>
        <p id="q-selected"></p><p class="muted">蓝色为正，橙色为负。点选任一方格读取矩阵元。颜色按绝对值的平方根缩放。</p></div>`;
      function select(i) {
        const row=Math.floor(i/k),col=i%k;
        const cells=id("q-heat").querySelectorAll("[data-m]");
        for (const el of cells) el.classList.toggle("picked",Number(el.dataset.m)===i);
        id("q-selected").innerHTML=`<b>行 ${row+1} · ${names[row]}<br>列 ${col+1} · ${names[col]}</b><br><code>${f(a[i],10)}</code>`;
      }
      id("q-heat").onclick=e=>{ const b=e.target.closest("[data-m]");if(b)select(Number(b.dataset.m)); };
      select(0);
    }
    function show(tab) {
      if (tab==="ci") {
        pane.innerHTML=`<div id="q-heat"></div><p class="note">H 的最低本征值加核间排斥 1/R 得到 ${f(fci.energy,9)} Eₕ。Jacobi 旋转扫过 ${fci.sweep} 轮，残差 ‖Hc − Ec‖ = ${fci.error.toExponential(2)} Eₕ。组态标签引用正交化后的基函数，编号从 1 开始。</p>`;
        matrix(fci.matrix,fci.d,fci.space.map(([i,j])=>"("+[i+1,j+1].join(", ")+")"),"电子哈密顿量 / Eₕ");
      } else if (tab==="ao") {
        pane.innerHTML=`${tabs("q-block",[["S","重叠"],["T","动能"],["V","核吸引"],["L","左半空间"]],"S")}
          <div id="q-heat"></div><p class="note">A、B 分别是左、右核。S 的条件数为 ${f(condition,2)}。在三个反射对称性标签相同的子空间内做对称正交化，得到 UᵀSU = I。完整的双电子积分存储在导出文件中。</p>`;
        const apply=name=>matrix(ao[name],n,ao.ao.map(x=>x.label),name+((name==="V"||name==="T")?" / Eₕ":" · 无量纲"));
        bindTabs("q-block",apply); apply("S");
      } else if (tab==="scf") {
        pane.innerHTML=`<p>RHF 从单电子基态开始，按轨道残差收敛。UHF 让 α、β 轨道互为镜像，通过奇对称分量优化判断自旋破缺。</p>
          ${table(["RHF 步数","总能量 / Eₕ","轨道残差"],q.rhf.history.map((r,i)=>[i+1,f(r.energy,10),r.error.toExponential(3)]),"q-scrolled")}
          <p class="note">UHF 初始斜率为 ${sign(q.uhf.slope,6)} Eₕ，${q.uhf.iterations ? "已迭代 "+q.uhf.iterations+" 次，奇分量权重为 "+pct(q.uhf.t,3) : "在该方向稳定，沿用 RHF 解"}。</p>`;
      } else {
        const os=Q.orbitals(q);
        pane.innerHTML=`<p>对实对称双电子系数矩阵 C 对角化，得到 C = W diag(λ) Wᵀ。空间自然轨道占据数 nᵢ = 2λᵢ²，总和为 ${f(os.reduce((a,v)=>a+v.occupation,0),8)}。</p>
          ${table(["编号","对称性","组态振幅 λ","占据数"],os.map((o,i)=>[i+1,o.label,sign(o.amplitude,8),f(o.occupation,8)]))}
          <p class="q-foot">轨道整体正负号由相位约定决定。大键长下两条主要 σ 轨道各占据接近一个电子。</p>`;
      }
    }
    bindTabs("q-detail",show);show("ci");
    id("q-matrix-save").onclick=()=>download("H2-"+s.basis+"-"+s.r+"A.json",X.matrix(q),"application/json");
  }
  function outputs(s,q,job,fc) {
    const name="H2-"+s.basis+"-"+s.r+"A";
    const items=[
      ["场数据 · Gaussian Cube",name+"-"+X.field(q,s.field,s.method).tag+".cube",()=>X.cube(q,s.field,s.method)],
      ["积分与组态矩阵 · JSON",name+"-matrix.json",()=>X.matrix(q)]
    ];
    if (job.ready) {
      const sys=fc.system, prefix=sys.id+"-"+job.key+"-v"+s.initial;
      items.push(["拉曼峰位与指认 · CSV",job.key+"-raman-"+s.branch+"-"+s.sample+".csv",()=>QRamanView.exportRows(s,job)]);
      items.push(["势能曲线 · CSV",sys.id+"-"+job.key+"-scan.csv",()=>X.curves(job.byIsotope?.[sys.id]||job.p)],
        ["三种同位素能级 · CSV",job.key+"-levels.csv",()=>X.levels(job.systems)],
        ["电离跃迁 · CSV",prefix+"-lines.csv",()=>X.lines(fc)],
        ["高斯展宽谱 · CSV",prefix+"-"+s.width+"meV.csv",()=>X.csv(["binding_eV","intensity_per_eV"],N.broaden(fc,s.width/1000,2400))],
        ["核波函数与波包 · CSV",prefix+"-vp"+s.final+"-"+s.time+"fs.csv",()=>X.wave(fc,s.final,s.time)],
        ["波包动力学 · CSV",prefix+"-timeline.csv",()=>X.dynamics(fc)]);
    }
    dialog("导出本次计算",`<p>场和矩阵来自 ${basisName(s.basis)}，R = ${f(s.r,3)} Å，显示 ${modeName(s)}${s.compare&&["total","left"].includes(s.field)?"中的 FCI 场":""}。谱学使用 ${basisName(job.key)}，${N.isotopes[s.isotope].label}，v = ${s.initial}，v′ = ${s.final}。${QPrecision.isTable(job.key)?"电子势能由 Python 预先计算，核能级由浏览器求解。":""}</p>
      <div class="q-files">${items.map(([label],i)=>`<button class="light" data-out="${i}">${icon("download",16)}${label}</button>`).join("")}</div>
      <p class="muted">${job.ready?"谱线 CSV 保留原始因子，展宽谱按面积归一到这些因子之和。Cube 坐标用玻尔半径，概率场按单电子归一。":"势能还在计算，完成后重新打开此窗口可导出能级和谱图。"}</p>`);
    for (const button of document.querySelectorAll("[data-out]")) button.onclick=()=>{
      const [,filename,content]=items[Number(button.dataset.out)];
      download(filename,content(),filename.endsWith(".csv")?"text/csv;charset=utf-8":filename.endsWith(".json")?"application/json":"text/plain");
    };
  }

  const method=`<h3>拉长 H–H 键时，两个电子会去哪里？</h3>
    <p>这里研究的是 H₂ 中的 H–H 共价键。使用玻恩–奥本海默近似，沿 x 轴放置两个核。先固定核间距 R，计算电子能量与核间排斥，再让原子核在所得势能上振动。长度与能量在内部使用 a₀ 和 Eₕ。</p>
    <h3>电子云和断键</h3>
    <p>RHF 让自旋相反的电子共用一个空间轨道。UHF 允许它们占据互为镜像的不同轨道。CF 点是此处的 RHF 解对自旋破缺开始不稳定的键长。UHF 的 ⟨S²⟩ = 1 − |⟨α|β⟩|²，以 ℏ² 为单位。</p>
    <p>FCI 在所选有限基组的全对称单重态空间内对角化。σg 和 σu 面板显示各对称性占据最多的自然轨道，蓝色与橙色表示相反相位。切换到条件概率时，先限制第一个电子位于 x &lt; 0，显示另一个电子的位置概率。中垂面左侧的积分等于两电子同侧的概率。RHF 给出 1/2，FCI 在解离时趋于零。</p>
    <p>拖动旋转，双击复位。中间亮面对应标注的概率密度，内外淡层为 3.5 倍和 0.2 倍阈值。核的位置用小球标示。积分取解析结果，半空间概率与显示阈值无关。</p>
    <h3>同位素、光电子谱和波包</h3>
    <p>三种 FCI 基组在浏览器内实时求解。ECG 改用 Python 预计算的显式相关高斯势能，核修正选项另加 K(R)/(2μ)。K 由电子波函数随核坐标的变化求出。五个选项均由浏览器计算光谱，精度对照中列有各项误差。</p>
    <p>给定核约化质量 μ，在 R ∈ [0.3,16] a₀ 上以 1600 个区间离散 −χ″/(2μ) + Vχ = Eχ。端点 χ = 0，J = 0。用 Sturm 计数、二分和逆迭代找能级，按双网格外推能量。图中振动曲线为平移并缩放后的形状。</p>
    <p>电离到单电子离子的棒高为 |⟨χᵥ′⁺|χᵥ⟩|²。图中蓝线将各高斯分量的峰高缩放到对应棒高。导出的展宽谱则按面积归一。仅保留每条曲线最低的至多 16 个阈下态，不包含转动、电子跃迁矩、连续态和实验噪声。波包假定瞬时相干投影，在保留的离子态中归一后按各自能量演化。</p>
    <h3>拉曼鉴谱</h3>
    <p>加入 J(J+1)/(2μR²) 离心势，在 v = 0 上求 J → J + 2 的 S₀ 拉曼位移。Q₁ 支则在 J 不变时令 v 从 0 升到 1，三个分子分别显示刻度。两支独立评分，输入表可分别保存。对 H₂、HD 和 D₂ 的全部八种成分组合做峰位匹配。用动态规划处理漏峰和杂峰，点击“依据与来源”可查看评分与拒绝条件。S₀ 实测峰取自 <a href="https://doi.org/10.1364/AO.25.000284" target="_blank" rel="noreferrer">Jennings 等，表 I 与 II ↗</a>。Q₁ 的三种气体取自 <a href="https://escholarship.org/content/qt517011q3/qt517011q3_noSplash_da52df8e5a86803e35e8eb2135462cd4.pdf#page=29" target="_blank" rel="noreferrer">Veirs 和 Rosenblatt，表 I、II、IV ↗</a>。</p>
    <h3>可查验的参照</h3>
    <p><a target="_blank" rel="noreferrer" href="https://www.basissetexchange.org/">Basis Set Exchange ↗</a> 提供氢的高斯基组。
      <a target="_blank" rel="noreferrer" href="https://arxiv.org/abs/1007.0322">Pachucki 的定核能量 ↗</a> 用于单点检验。
      <a target="_blank" rel="noreferrer" href="https://arxiv.org/pdf/1304.6390">Dickenson 等，表 II ↗</a> 给出 H₂、HD、D₂ 的 J = 0 实验能级差，所报不确定度依次为 0.00018、0.00024、0.00017 cm⁻¹。</p>
    <p><a target="_blank" rel="noreferrer" href="https://webbook.nist.gov/cgi/cbook.cgi?ID=C1333740&amp;Mask=20">NIST WebBook ↗</a> 给出 H₂ 电离能。
      <a target="_blank" rel="noreferrer" href="https://pmc.ncbi.nlm.nih.gov/articles/PMC6592387/">Wacks，表 2–4 ↗</a> 给出历史 Morse 模型计算结果。</p>`;
  return {sign,labels,basisName,methodName,count,modeName,type,lower,audit,accuracy,inspect,outputs,method,precision:QPrecisionView.open};
})();
