/* Nonuniform electronic scan → cubic spline → tridiagonal nuclear problem.
   J=0 reduced radial functions are stored as sqrt(dr)*chi(r), so ordinary
   dot products approximate overlap integrals. Eigenvalues are in hartree. */
function makeQNuclear() {
  "use strict";
  const Q = typeof module === "undefined" ? QElectron : require("./q-electron.js");
  const {vec,dot,unit} = typeof module === "undefined" ? QMath : require("./q-math.js");
  const {EV,CM,BOHR} = Q;
  const FS = .024188843265864;
  const mH = 1836.152673426, mD = 3670.482967655;
  // Experiment and older Morse-model calculations are deliberately separate.
  const isotopes = {
    H2:{label:"H₂",mu:mH/2,bo:4163.40350,adiabatic:-1.40284,nonadiabatic:-.83649,gap:4161.16632,unc:.00018,wacks:[.0922,.1751,.1959,.1700,.1275]},
    HD:{label:"HD",mu:mH*mD/(mH+mD),bo:3633.71956,adiabatic:-.93259,nonadiabatic:-.62872,gap:3632.16054,unc:.00024,wacks:[.0647,.1416,.1788,.1721,.1408]},
    D2:{label:"D₂",mu:mD/2,bo:2994.44084,adiabatic:-.52150,nonadiabatic:-.30447,gap:2993.61713,unc:.00017,wacks:[.0354,.0950,.1434,.1611,.1507]}
  };
  const benchmark = {r:1.4011,energy:-1.1744759314002167,ionization:15.42593,ionAtTwo:-.602634214494946};
  const isotopologues = Object.keys(isotopes);
  function knots(refine=1) {
    if (![1,2,4].includes(refine)) throw new RangeError("不支持的势能取样密度");
    const xs=[.3];
    for (const [end,step] of [[3,.02],[6,.05],[10,.1],[16,.2]]) {
      const start=xs.at(-1), total=Math.round((end-start)/step)*refine;
      for (let i=1; i<=total; i++) xs.push(start+(end-start)*i/total);
    }
    return xs;
  }
  function scan(key,refine=1) {
    return knots(refine).map(r=>Q.compact(Q.solve(key,r)));
  }
  // Natural endpoints. Solve for second derivatives using a Thomas sweep.
  function spline(xs,ys) {
    const n=xs.length, diag=vec(n), rhs=vec(n), m=vec(n);
    if (n!==ys.length || n<3) throw new RangeError("样条需要至少三个对应的数据点");
    for (let i=0; i<n; i++) if (!Number.isFinite(xs[i]) || !Number.isFinite(ys[i]) || (i && xs[i]<=xs[i-1])) {
      throw new RangeError("样条自变量须严格递增，数据须有限");
    }
    for (let i=1;i<n-1;i++) {
      const a=xs[i]-xs[i-1], b=xs[i+1]-xs[i];
      const f=1/(2*(a+b)-a*diag[i-1]);
      diag[i]=b*f;
      rhs[i]=(6*((ys[i+1]-ys[i])/b-(ys[i]-ys[i-1])/a)-a*rhs[i-1])*f;
    }
    for (let i=n-2;i>0;i--) m[i]=rhs[i]-diag[i]*m[i+1];
    function evaluate(x) {
      if (!(x>=xs[0] && x<=xs[n-1])) throw new RangeError("禁止在扫描区间外外推势能");
      let i=0,j=n-1;
      while (j-i>1) {
        const k=(i+j)>>1;
        if (xs[k]<=x) i=k; else j=k;
      }
      const h=xs[j]-xs[i], a=(xs[j]-x)/h, b=1-a;
      return a*ys[i]+b*ys[j]+((a*a*a-a)*m[i]+(b*b*b-b)*m[j])*h*h/6;
    }
    return evaluate;
  }
  function minimum(rows,field,potential) {
    let k=0;
    for (let i=1;i<rows.length;i++) if (rows[i][field]<rows[k][field]) k=i;
    if (k===0 || k===rows.length-1) throw new RangeError("扫描区间没有覆盖势阱");
    let lo=rows[k-1].r, hi=rows[k+1].r;
    for (let i=0;i<45;i++) {
      const mid1=(lo*2+hi)/3, mid2=(lo+hi*2)/3;
      if (potential(mid1)<potential(mid2)) hi=mid2; else lo=mid1;
    }
    const r=(lo+hi)/2;
    return {r,energy:potential(r)};
  }
  function surface(rows,field,limit) {
    const v=spline(rows.map(p=>p.r),rows.map(p=>p[field]));
    return {v,min:minimum(rows,field,v),limit};
  }
  function potentials(key,rows=scan(key)) {
    const xs=rows.map(v=>v.r), atom=rows[0].atom;
    const result={key,rows,lo:xs[0],hi:xs.at(-1),atom};
    for (const field of ["fci","ion","rhf","uhf"]) {
      result[field]=surface(rows,field,field==="ion"?atom:2*atom);
    }
    const slope=spline(xs,rows.map(v=>v.slope));
    let lo=xs[0],hi=xs.at(-1);
    if (slope(lo)<=0 || slope(hi)>=0) throw new RangeError("未夹住自旋不稳定点");
    for (let i=0;i<40;i++) {
      const x=(lo+hi)/2;
      if (slope(x)>0) lo=x; else hi=x;
    }
    result.cf=(lo+hi)/2;
    return result;
  }
  function hamiltonian(p,field,mu,intervals,J=0) {
    if (p.mu!==undefined && p.mu!==mu) throw new RangeError("势能与同位素质量不一致");
    if (!Number.isInteger(J) || J<0 || J>7) throw new RangeError("转动量子数不在 0 至 7 内");
    if (!Number.isInteger(intervals) || intervals<80 || intervals>16000 || !Number.isFinite(mu) || mu<=0) {
      throw new RangeError("核质量或离散数超出允许范围");
    }
    const step=(p.hi-p.lo)/intervals, off=-.5/(mu*step*step), xs=vec(intervals-1);
    const diag=vec(xs.length);
    for (let i=0;i<xs.length;i++) {
      xs[i]=p.lo+(i+1)*step;
      diag[i]=p[field].v(xs[i])+J*(J+1)/(2*mu*xs[i]**2)-2*off;
    }
    return {diag,off,step,xs,mu,intervals,J};
  }
  // Count negative pivots in LDL^T(H - eI), without forming eigenvectors.
  function sturm(diag,off,e) {
    let count=0, p=1;
    const b=off*off;
    for (let i=0;i<diag.length;i++) {
      p=diag[i]-e-(i ? b/p : 0);
      if (Math.abs(p)<1e-24) p=-1e-24;
      if (p<0) count++;
    }
    return count;
  }
  function energies(h,min,limit,cap) {
    const {diag,off}=h, high=limit-1e-8;
    const count=Math.min(cap,sturm(diag,off,high)), result=[];
    for (let k=0;k<count;k++) {
      let lo=result.at(-1) ?? (min-1e-5), hi=high;
      for (let i=0;i<48 && hi-lo>1e-14;i++) {
        const mid=(lo+hi)/2;
        if (sturm(diag,off,mid)>k) hi=mid; else lo=mid;
      }
      result.push((lo+hi)/2);
    }
    return result;
  }

  function stateVector(h,energy,index) {
    const {diag,off,xs}=h, n=diag.length, inv=vec(n), shift=energy+2e-10;
    let x=vec(n);
    for (let i=0;i<n;i++) {
      let denominator=diag[i]-shift-(i ? off*off*inv[i-1] : 0);
      if (Math.abs(denominator)<1e-17) denominator=denominator<0?-1e-17:1e-17;
      inv[i]=1/denominator;
      x[i]=Math.sin((i+1)*.73205+index)+Math.cos(.037*i);
    }
    for (let m=0;m<4;m++) {
      for (let i=1;i<n;i++) x[i]-=off*x[i-1]*inv[i-1];
      for (let i=n-1;i>=0;i--) x[i]=inv[i]*(x[i]-(i===n-1?0:off*x[i+1]));
      x=unit(x);
    }
    let max=0,mean=0,mean2=0,nodes=0,sign=0,err2=0;
    for (let i=0;i<n;i++) {
      const d=(diag[i]-energy)*x[i]+off*((x[i-1]||0)+(x[i+1]||0));
      err2+=d*d;
      max=Math.max(max,Math.abs(x[i]));
      mean+=x[i]**2*xs[i];
      mean2+=x[i]**2*xs[i]**2;
    }
    for (const y of x) if (Math.abs(y)>max*1e-7) {
      if (sign && sign!==Math.sign(y)) nodes++;
      sign=Math.sign(y);
    }
    if (nodes!==index || !(err2<1e-16)) throw new Error("振动态节点或残差检验失败");
    if (sign<0) x=x.map(a=>-a);
    return {psi:x,nodes,mean,sigma:Math.sqrt(Math.max(0,mean2-mean*mean)),residual:Math.sqrt(err2)};
  }
  // Fine and half-resolution energy differences remove the leading O(h²)
  // error. Wavefunctions and residuals always refer to the fine grid.
  function spectrum(p,field,mu,intervals=1600,cap=16) {
    if (intervals%2 || !["fci","neutral","ion"].includes(field) || !Number.isInteger(cap) || cap<2 || cap>40) {
      throw new RangeError("无效的能级设置");
    }
    const {min,limit}=p[field], h=hamiltonian(p,field,mu,intervals);
    const coarse=energies(hamiltonian(p,field,mu,intervals/2),min.energy,limit,cap);
    const fine=energies(h,min.energy,limit,cap);
    const states=[];
    for (let v=0;v<Math.min(fine.length,coarse.length);v++) {
      const e=fine[v]+(fine[v]-coarse[v])/3;
      if (e>=limit-1e-8) break;
      states.push({v,e,fine:fine[v],coarse:coarse[v],...stateVector(h,fine[v],v)});
    }
    if (states.length<2) throw new Error("束缚态不足，无法计算能级差");
    const gap=(states[1].e-states[0].e)*CM;
    const fineGap=(states[1].fine-states[0].fine)*CM;
    return {field,states,h,min,limit,gap,fineGap,zpe:states[0].e-min.energy,d0:limit-states[0].e};
  }
  // S0 connects J to J+2 within v=0. Q1 keeps J while changing v.
  function rotational(p,mu,intervals,e0,e1) {
    const levels=[e0],excited=[e1];
    const field=p.neutral?"neutral":"fci";
    const first=(n,J)=>energies(hamiltonian(p,field,mu,n,J),p[field].min.energy,p[field].limit,J<=5?2:1);
    for (let j=1;j<=7;j++) {
      const fine=first(intervals,j),coarse=first(intervals/2,j);
      if (fine.length!==(j<=5?2:1)||coarse.length!==fine.length) throw new Error("没有找到所需的转动态");
      levels.push((4*fine[0]-coarse[0])/3);
      if (j<=5) excited.push((4*fine[1]-coarse[1])/3);
    }
    const shifts=levels.slice(2).map((e,j)=>(e-levels[j])*CM);
    const qBranch=excited.map((e,j)=>(e-levels[j])*CM);
    return {levels,shifts,excited,qBranch};
  }
  function isotope(p,id,intervals=1600) {
    if (!isotopologues.includes(id)) throw new RangeError("未知同位素");
    const ref=isotopes[id], neutral=spectrum(p,p.neutral?"neutral":"fci",ref.mu,intervals), ion=spectrum(p,"ion",ref.mu,intervals);
    const ie=(ion.states[0].e-neutral.states[0].e)*EV;
    const rotation=rotational(p,ref.mu,intervals,neutral.states[0].e,neutral.states[1].e);
    return {key:p.key,id,ref,neutral,ion,ie,rotation,difference:neutral.gap-ref.gap};
  }
  function transitions(system,initial=0) {
    const {neutral,ion}=system, state=neutral.states[initial];
    if (!Number.isInteger(initial) || !state) throw new RangeError("初始振动态不存在");
    let captured=0, strongest=null;
    const lines=ion.states.map(final=>{
      const amplitude=dot(state.psi,final.psi), weight=amplitude*amplitude;
      captured+=weight;
      const line={v:final.v,ev:(final.e-state.e)*EV,amplitude,weight};
      if (!strongest || weight>strongest.weight) strongest=line;
      return line;
    });
    return {lines,captured,strongest,initial,system};
  }
  // Each Gaussian integrates to its original stick weight (per eV).
  function broaden(fc,fwhm,samples=720) {
    if (!(fwhm>=.005 && fwhm<=1) || !Number.isInteger(samples) || samples<2 || samples>100000) {
      throw new RangeError("展宽或谱图采样数超出范围");
    }
    const sigma=fwhm/Math.sqrt(8*Math.log(2)), pad=Math.max(.13,6*sigma);
    const lo=fc.lines[0].ev-pad, hi=fc.lines.at(-1).ev+pad;
    const step=(hi-lo)/(samples-1), scale=1/(sigma*Math.sqrt(2*Math.PI));
    return Array.from({length:samples},(_,i)=>{
      const x=lo+i*step;
      let value=0;
      for (const line of fc.lines) value+=line.weight*Math.exp(-.5*((x-line.ev)/sigma)**2);
      return [x,scale*value];
    });
  }
  // A sudden, coherent projection. This is explicitly conditional on the
  // retained bound subspace. The original FC stick probabilities stay raw.
  function packet(fc,fs,withDensity=true) {
    if (!Number.isFinite(fs)) throw new RangeError("时间须为有限数值");
    const {ion}=fc.system, {xs}=ion.h, n=xs.length;
    const re=withDensity?vec(n):null, im=withDensity?vec(n):null;
    let cr=0,ci=0;
    for (const {v,amplitude,weight} of fc.lines) {
      const angle=(ion.states[v].e-ion.states[0].e)*fs/FS, c=Math.cos(angle), s=-Math.sin(angle);
      cr+=weight*c; ci+=weight*s;
      if (!withDensity) continue;
      const basis=ion.states[v].psi, a=amplitude/Math.sqrt(fc.captured);
      for (let i=0;i<n;i++) {re[i]+=a*c*basis[i];im[i]+=a*s*basis[i];}
    }
    const survival=(cr*cr+ci*ci)/(fc.captured**2);
    if (!withDensity) return {fs,survival};
    const probability=vec(n);
    let sum=0, mean=0, second=0;
    for (let i=0;i<n;i++) {
      const p=re[i]**2+im[i]**2;
      probability[i]=p; sum+=p; mean+=p*xs[i]; second+=p*xs[i]*xs[i];
    }
    return {fs,survival,probability,sum,mean,sigma:Math.sqrt(Math.max(0,second-mean*mean))};
  }
  return {BOHR,CM,EV,FS,isotopes,isotopologues,benchmark,knots,scan,spline,surface,potentials,
    hamiltonian,sturm,energies,stateVector,spectrum,isotope,transitions,broaden,packet};
}
const QNuclear = makeQNuclear();
if (typeof module !== "undefined") module.exports = QNuclear;
