/* Two-electron Born–Oppenheimer solver. Atomic units unless explicitly named. */
function makeQElectron() {
  "use strict";
  const M = typeof module === "undefined" ? QMath : require("./q-math.js");
  const G = typeof module === "undefined" ? QGaussian : require("./q-gaussian.js");
  const {vec, dot, unit, norm, mul, outer, eig, submatrix, project, back, residual} = M;
  const BOHR = .529177210544, EV = 27.211386245981, CM = 219474.6313632;
  const methods = ["rhf","uhf","fci"];
  const parity = ["σg","σu","πᵧ","πᵧ","πz","πz"];
  const idx = n => Array.from({length:n}, (_,i) => i);
  const matvec = (a,x) => mul(a,x,x.length,x.length,1);
  const quad = (a,x) => dot(x,matvec(a,x));
  function expand(x,ids,n) {
    const y = vec(n);
    ids.forEach((p,i) => { y[p] = x[i]; });
    return y;
  }
  function lowest(a, ids, n) {
    const {values,vectors} = eig(submatrix(a,n,ids),ids.length);
    return {value:values[0], x:expand(vectors[0],ids,n)};
  }
  // Construct an S-orthonormal basis, with separate x/y/z reflection bits.
  // Mixing degenerate pi_y/ pi_z functions across blocks would lose the labels.
  function orthogonal(ao,S) {
    const n = ao.length, m = n/2, raw = vec(n*n), labels = [];
    for (let k = 0; k < n; k++) {
      const i = k%m, odd = k >= m, axis = ao[i].axis;
      raw[i*n+k] = Math.SQRT1_2;
      raw[(m+i)*n+k] = Math.SQRT1_2 * ((axis === 0) !== odd ? -1 : 1);
      labels.push(Number(odd) + (axis > 0 ? 2*axis : 0));
    }
    const block = label => idx(n).filter(i=>labels[i] === label);
    const metric = project(S,raw,n), w = vec(n*n);
    let lo = Infinity, hi = -Infinity;
    for (const label of new Set(labels)) {
      const ids = block(label), {values,vectors} = eig(submatrix(metric,n,ids),ids.length);
      lo = Math.min(lo,values[0]); hi = Math.max(hi,values.at(-1));
      if (lo < 1e-9) throw new RangeError("重叠矩阵接近奇异，核间距过小");
      values.forEach((s,k) => {
        const a = vectors[k];
        ids.forEach((i,p)=>ids.forEach((j,q)=>{w[i*n+j] += a[p]*a[q]/Math.sqrt(s);}));
      });
    }
    return {u:mul(raw,w,n),labels,even:block(0),odd:block(1),condition:hi/lo};
  }
  // Four successive, one-index contractions cost O(n^5), rather than n^8.
  function transform(eri,u,n) {
    let a = eri, b = vec(eri.length), c = vec(eri.length);
    for (let stride = 1; stride < eri.length; stride *= n) {
      b.fill(0);
      for (let base = 0; base < a.length; base += stride*n) {
        for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
          const f = u[i*n+j];
          if (f === 0) continue;
          const p = base + i*stride, q = base + j*stride;
          for (let k = 0; k < stride; k++) b[q+k] += f*a[p+k];
        }
      }
      a = b;
      b = c;
      c = a;
    }
    return a;
  }
  function setup(key,r) {
    const ao = G.integrals(key,r);
    const {n,S,H,L,eri} = ao, sym = orthogonal(ao.ao,S), {u} = sym;
    return {...sym,n,r,key,ao,h:project(H,u,n),l:project(L,u,n),g:transform(eri,u,n)};
  }
  function atomEnergy(data) {
    const {n,ao} = data, ids = idx(n/2);
    const {values,vectors} = eig(submatrix(ao.S,n,ids),n/2);
    const u = vec(n*n/4);
    values.forEach((v,j) => ids.forEach(i=>{u[i*ids.length+j]=vectors[j][i]/Math.sqrt(v);}));
    return eig(project(submatrix(ao.atomH,n,ids),u,n/2),n/2).values[0];
  }
  // Evaluate J(x) and K(x) as matrices in a specified target subspace.
  function jk(data,x,ids,other) {
    const {n,g} = data, nn=n*n, j=vec(nn), k=vec(nn);
    for (const i of ids) for (const b of ids) {
      let y = 0, z = 0;
      for (const c of other) for (const d of other) {
        const w = x[c]*x[d];
        y += w * g[(i*n+b)*nn+c*n+d];
        z += w * g[(i*n+c)*nn+b*n+d];
      }
      j[i*n+b]=y; k[i*n+b]=z;
    }
    return {j,k};
  }
  function damp(a,b,w=.72) {
    const sign = dot(a,b)<0 ? -1 : 1;
    return unit(a.map((x,i)=>(1-w)*x+w*sign*b[i]));
  }
  function restricted(data) {
    const {h,even,n,r} = data, core = lowest(h,even,n), history=[];
    let x = core.x;
    for (let iter=0; iter<160; iter++) {
      const {j,k} = jk(data,x,even,even);
      const f = h.map((v,i)=>v+2*j[i]-k[i]);
      const error = residual(f,x,quad(f,x));
      const energy = 2*quad(h,x)+quad(j,x)+1/r;
      history.push({energy,error});
      if (error < 3e-11) return {x,energy,history,error,ion:core.value+1/r,ionVector:core.x};
      x = damp(x,lowest(f,even,n).x);
    }
    throw new Error("RHF 未收敛");
  }

  // A reflected UHF pair. a = sqrt(1-t)u + sqrt(t)v, b = reflected a.
  // u is sigma-even, v sigma-odd. For fixed u,v the energy is quadratic
  // in t. Minimise t exactly, then relax both directions independently.
  function unrestricted(data,rhf) {
    const {n,r,even,odd,h,l} = data;
    let u = rhf.x;
    const j0 = jk(data,u,odd,even);
    const curvature = lowest(h.map((hij,i)=>hij+j0.j[i]-2*j0.k[i]),odd,n);
    const slope = 2*(curvature.value - (rhf.energy - 1/r - quad(h,u)));
    if (slope >= -1e-10) {
      return {a:u,b:u,energy:rhf.energy,t:0,s2:0,same:.5,error:rhf.error,iterations:0,slope};
    }
    let v = curvature.x;
    for (let iter=1; iter<=180; iter++) {
      const eu = jk(data,u,even,even).j, ov=jk(data,v,odd,odd).j;
      const ev = jk(data,v,even,odd), ou=jk(data,u,odd,even);
      const hu=quad(h,u), hv=quad(h,v), ju=quad(eu,u), jv=quad(ov,v);
      const cross=2*quad(ev.j,u)-4*quad(ev.k,u);
      const c1=2*(hv-hu-ju)+cross, c2=ju+jv-cross;
      const t = Math.min(1,Math.max(0,-c1/(2*c2)));
      const fe = h.map((z,i)=>z+(1-t)*eu[i]+t*(ev.j[i]-2*ev.k[i]));
      const fo = h.map((z,i)=>z+t*ov[i]+(1-t)*(ou.j[i]-2*ou.k[i]));
      const error = Math.max(residual(fe,u,quad(fe,u)),residual(fo,v,quad(fo,v)));
      if (error < 3e-10) {
        const energy = 2*hu+ju+t*(c1+t*c2)+1/r;
        const evenPart = Math.sqrt(1-t), oddPart = Math.sqrt(t);
        const a=u.map((x,i)=>evenPart*x+oddPart*v[i]), b=u.map((x,i)=>evenPart*x-oddPart*v[i]);
        const p=quad(l,a), q=quad(l,b);
        return {a:p>=q?a:b,b:p>=q?b:a,energy,t,s2:1-dot(a,b)**2,
          same:Math.max(0,p*q+(1-p)*(1-q)),iterations:iter,error,slope};
      }
      u=damp(u,lowest(fe,even,n).x,.65);
      v=damp(v,lowest(fo,odd,n).x,.65);
    }
    throw new Error("UHF 未收敛");
  }
  // Two opposite spins. Project the ordered product Hamiltonian on the
  // exchange-symmetric and totally even sector before diagonalising.
  function configuration(data) {
    const {n,r,labels,h,g,l} = data, space=[];
    for (let i=0;i<n;i++) for (let j=i;j<n;j++) if (labels[i]===labels[j]) space.push([i,j]);
    const d=space.length, a=vec(d*d);
    function element(i,j,p,q) {
      return (j===q ? h[i*n+p]:0)+(i===p ? h[j*n+q]:0)+g[(i*n+p)*n*n+j*n+q];
    }
    for (let i=0;i<d;i++) for (let j=0;j<=i;j++) {
      const [p,q] = space[i], [s,t] = space[j];
      const w = Math.sqrt((p===q ? 2:1)*(s===t ? 2:1));
      a[i*d+j] = a[j*d+i] = (element(p,q,s,t)+element(p,q,t,s))/w;
    }
    const {values,vectors,sweep} = eig(a,d), c = vec(n*n), ground = vectors[0];
    space.forEach(([i,j],k)=>{c[i*n+j]=c[j*n+i]=ground[k]*(i===j ? 1 : Math.SQRT1_2);});
    const dm=mul(c,c,n), partial=project(l,c,n), p=dot(dm,l);
    const same=Math.max(0,Math.min(1,1-2*p+2*dot(l,partial)));
    const error=residual(a,ground,values[0]);
    return {space,matrix:a,d,c,dm,partial,p,same,ground,error,sweep,energy:values[0]+1/r};
  }
  function solve(key,r) {
    const data=setup(key,r), rhf=restricted(data), uhf=unrestricted(data,rhf), fci=configuration(data);
    const atom=atomEnergy(data);
    return {data,rhf,uhf,fci,ion:rhf.ion,atom,correlation:rhf.energy-fci.energy};
  }
  function compact(q) {
    const natural=orbitals(q);
    return {r:q.data.r,rhf:q.rhf.energy,uhf:q.uhf.energy,fci:q.fci.energy,ion:q.ion,
      sigmaG:natural.find(o=>o.sym===0).occupation,sigmaU:natural.find(o=>o.sym===1).occupation,
      same:q.fci.same,uhfSame:q.uhf.same,s2:q.uhf.s2,slope:q.uhf.slope,
      ciResidual:q.fci.error,scfResidual:Math.max(q.rhf.error,q.uhf.error),atom:q.atom};
  }
  function orbitals(q) {
    const {n,u,labels} = q.data, list=[];
    for (const label of new Set(labels)) {
      const ids=idx(n).filter(i=>labels[i]===label);
      const {values,vectors}=eig(submatrix(q.fci.c,n,ids),ids.length);
      values.forEach((v,k)=>{
        let coeff=matvec(u,expand(vectors[k],ids,n));
        const peak=coeff.reduce((a,b)=>Math.abs(a)>Math.abs(b)?a:b);
        if (peak<0) coeff=coeff.map(x=>-x);
        list.push({label:parity[label],sym:label,occupation:2*v*v,amplitude:v,coeff});
      });
    }
    return list.sort((a,b)=>b.occupation-a.occupation);
  }
  // Per-electron probability. Conditioning on an unlabelled electron on
  // the left requires averaging both spin assignments for the UHF product.
  function density(q, method, left=false) {
    const {n,u,l}=q.data;
    let d;
    if (method==="ion") d=outer(q.rhf.ionVector);
    else if (method==="rhf") d=outer(q.rhf.x);
    else if (method==="uhf") {
      const {a,b}=q.uhf, x=outer(a), y=outer(b);
      const p=left ? quad(l,a) : .5, s=left ? quad(l,b) : .5;
      d=x.map((z,i)=>(s*z+p*y[i])/(p+s));
    } else if (method==="fci") {
      d=left ? q.fci.partial.map(x=>x/q.fci.p) : q.fci.dm;
    } else throw new RangeError("未知电子结构方法");
    return back(d,u,n);
  }
  // Real basis amplitudes. Density has units a0^-3, orbital a0^-3/2.
  function sampler(q,coeff) {
    const {ao:{ao},n}=q.data, temp=vec(n);
    if (coeff.length!==n && coeff.length!==n*n) throw new RangeError("轨道维数错误");
    return (x,y,z)=>{
      G.evaluate(ao,x,y,z,temp);
      if (coeff.length===n) return dot(temp,coeff);
      let v=0;
      for (let i=0;i<n;i++) for (let j=0;j<n;j++) v+=temp[i]*coeff[i*n+j]*temp[j];
      return Math.max(0,v);
    };
  }
  return {BOHR,EV,CM,methods,sets:G.sets,names:G.names,setup,atomEnergy,solve,compact,orbitals,density,sampler};
}
const QElectron = makeQElectron();
if (typeof module !== "undefined") module.exports = QElectron;
