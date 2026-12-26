/* Two centres on the x axis. Cartesian s and p only. Lengths in bohr.
   H-only basis data and integral references are in docs/quantum.md. */
function makeQGaussian() {
  "use strict";
  const {vec} = typeof module === "undefined" ? QMath : require("./q-math.js");
  const {PI, sqrt, exp} = Math;
  const split = [
    [[18.7311370, .03349460], [2.8253937, .23472695], [.6401217, .81375733]],
    [[.1612778, 1]]
  ];
  const sets = {
    sto: {label: "STO-3G", s: [[[3.42525091, .15432897], [.62391373, .53532814], [.16885540, .44463454]]]},
    split: {label: "6-31G", s: split},
    polar: {label: "6-31G(d,p)", s: split, p: 1.1}
  };
  const names = Object.keys(sets);
  // F_m(t) = integral_0^1 x^(2m) exp(-t x^2) dx.
  // At small t the upward recurrence subtracts nearly equal numbers. Seed
  // the highest order by a positive series and recurse down instead.
  function boys(t, m, out = vec(m+1)) {
    if (!Number.isFinite(t) || t < 0 || m < 0 || !Number.isInteger(m) || m > 4) throw new RangeError("Boys 函数参数超出范围");
    const et = exp(-t);
    if (t >= 32) {
      out[0] = .5 * sqrt(PI/t);
      for (let i = 1; i <= m; i++) out[i] = ((2*i-1)*out[i-1] - et)/(2*t);
    } else {
      let term = 1/(2*m+1), value = term;
      for (let k = 1; k <= 160; k++) {
        term *= 2*t / (2*m + 2*k + 1);
        value += term;
        if (term < 2e-17 * value) break;
      }
      out[m] = value * et;
      for (let i = m; i > 0; i--) out[i-1] = (2*t*out[i] + et)/(2*i-1);
    }
    return out;
  }
  function basis(key, r) {
    if (!names.includes(key)) throw new RangeError("未知高斯基组");
    if (!(Number.isFinite(r) && r >= .18 && r <= 60)) throw new RangeError("核间距超出计算范围");
    const atoms = [-r/2, r/2], functions = [], spec = sets[key];
    for (const center of atoms) {
      const add = (axis, data, label) => {
        let s = 0;
        for (const [a, x] of data) for (const [b, y] of data) {
          s += x*y * (2 * sqrt(a*b)/(a+b)) ** (axis < 0 ? 1.5 : 2.5);
        }
        const gaussians = data.map(([a, c]) => ({
          a, c: c/sqrt(s) * (2*a/PI)**.75 * (axis < 0 ? 1 : 2*sqrt(a))
        }));
        functions.push({center, axis, gaussians, label: (center < 0 ? "A " : "B ") + label});
      };
      spec.s.forEach((data, i) => add(-1, data, spec.s.length === 1 ? "1s" : ["s₁", "s₂"][i]));
      if (spec.p) for (let axis = 0; axis < 3; axis++) add(axis, [[spec.p, 1]], ["pₓ", "pᵧ", "p_z"][axis]);
    }
    return functions;
  }
  function evaluate(ao, x, y, z, dst = vec(ao.length)) {
    for (let i = 0; i < ao.length; i++) {
      const fn = ao[i], dx = x - fn.center, d2 = dx*dx + y*y + z*z;
      let v = 0;
      for (const g of fn.gaussians) v += g.c * exp(-g.a*d2);
      dst[i] = v * (fn.axis === -1 ? 1 : fn.axis === 0 ? dx : fn.axis === 1 ? y : z);
    }
    return dst;
  }
  // Expansion in derivatives of exp(-p (x-P)^2) with respect to P.
  function hermite(i, j, pa, pb, w) {
    if (i && j) return [pa*pb + w, (pa+pb)*w, w*w];
    if (i || j) return [i ? pa : pb, w];
    return [1];
  }
  // Moment on B raised by two powers. Gaussian displacement has variance w.
  function raised(i, j, pa, pb, w) {
    if (!j) return (i ? pa : 1)*(w+pb*pb) + (i ? 2*pb*w : 0);
    return (i ? pa : 1)*pb*(3*w+pb*pb) + (i ? 3*w*(w+pb*pb) : 0);
  }
  function product(A, B, g, h) {
    const a = g.a, b = h.a, p = a+b, w = .5/p, P = (a*A.center + b*B.center)/p;
    const weight = g.c*h.c * exp(-a*b/p*(A.center-B.center)**2);
    const common = weight * (PI/p)**1.5;
    const E = [], T = [];
    for (let d = 0; d < 3; d++) {
      const pa = d === 0 ? P-A.center : 0, pb = d === 0 ? P-B.center : 0;
      E.push(hermite(A.axis === d, B.axis === d, pa, pb, w));
      T.push(raised(A.axis === d, B.axis === d, pa, pb, w));
    }
    const [X,Y,Z] = E, x = X[0], y = Y[0], z = Z[0];
    const overlap = common*x*y*z;
    const kinetic = b*(B.axis < 0 ? 3 : 5)*overlap - 2*b*b*common*(T[0]*y*z + x*T[1]*z + x*y*T[2]);
    // Half-space integral over x<0. Differentiate the integrated Hermite
    // Gaussian instead of slicing the display pixels to estimate probabilities.
    const half = .5 - P*sqrt(p/PI)*boys(p*P*P, 0)[0];
    const boundary = sqrt(p/PI)*exp(-p*P*P);
    const left = common*y*z*(x*half + boundary*(2*p*P*(X[2] || 0) - (X[1] || 0)));
    const terms = [];
    for (let i = 0; i < X.length; i++) for (let j = 0; j < Y.length; j++) for (let k = 0; k < Z.length; k++) {
      const c = X[i]*Y[j]*Z[k];
      if (c !== 0) terms.push({i,j,k,c, phase:(i+j+k)%2 === 0 ? 1 : -1});
    }
    return {p, P, weight, overlap, kinetic, left, terms,
      order: Number(A.axis >= 0) + Number(B.axis >= 0)};
  }
  // Boys derivatives. Only x can be nonzero because all Gaussian and nuclear
  // centres are collinear. Odd derivatives in either transverse axis vanish.
  function auxiliary(rho, dx, order, work) {
    boys(rho*dx*dx, order, work);
    let f = 1;
    for (let i = 1; i <= order; i++) { f *= -2*rho; work[i] *= f; }
  }
  function coulomb(i, j, k, x, b) {
    if ((j|k)&1) return 0;
    const l = (j+k)/2, s = (j === 4 || k === 4) ? 3 : 1;
    if (i === 0) return s*b[l];
    if (i === 1) return x*b[l+1];
    if (i === 2) return b[l+1] + x*x*b[l+2];
    if (i === 3) return x*(3*b[2] + x*x*b[3]);
    return 3*b[2] + x*x*(6*b[3] + x*x*b[4]);
  }
  function attraction(ab, center, work) {
    const x = ab.P-center;
    auxiliary(ab.p, x, ab.order, work);
    let s = 0;
    for (const a of ab.terms) s += a.c * coulomb(a.i,a.j,a.k,x,work);
    return -2*PI * ab.weight/ab.p * s;
  }
  const repulsionFactor = 2*PI**2.5;
  function repulsion(ab, cd, work) {
    const p = ab.p, q = cd.p, x = ab.P-cd.P;
    auxiliary(p*q/(p+q), x, ab.order+cd.order, work);
    let s = 0;
    for (const a of ab.terms) for (const b of cd.terms) {
      s += a.c*b.c*b.phase*coulomb(a.i+b.i, a.j+b.j, a.k+b.k, x, work);
    }
    return repulsionFactor * ab.weight * cd.weight * s / (p*q*sqrt(p+q));
  }

  // ERI storage is (ij|kl), chemists' ordering. Form each symmetry orbit once.
  function integrals(key, r) {
    const ao = basis(key, r), n = ao.length, nn = n*n;
    const S = vec(nn), L = vec(nn), T = vec(nn), V = vec(nn), H = vec(nn), atomH = vec(nn);
    const eri = vec(nn*nn), pairs = [], work = vec(5);
    let pairCount = 0, quartetCount = 0;
    for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
      const ij = i*n+j, ji = j*n+i, a = ao[i], b = ao[j], products = [];
      let s = 0, l = 0, t = 0, vl = 0, vr = 0;
      for (const g of a.gaussians) for (const h of b.gaussians) {
        const p = product(a,b,g,h);
        s += p.overlap; t += p.kinetic; l += p.left;
        vl += attraction(p, -r/2, work);
        vr += attraction(p, r/2, work);
        products.push(p);
      }
      S[ij] = S[ji] = s;
      L[ij] = L[ji] = l;
      T[ij] = T[ji] = t;
      V[ij] = V[ji] = vl+vr;
      H[ij] = H[ji] = t+vl+vr;
      atomH[ij] = atomH[ji] = t+vl;
      const transverse = axis => axis > 0 ? axis : 0;
      pairs.push({ij,ji,products,mask: transverse(a.axis)^transverse(b.axis)});
      pairCount += products.length;
    }
    for (let p = 0; p < pairs.length; p++) for (let q = 0; q <= p; q++) {
      const a = pairs[p], b = pairs[q];
      if (a.mask !== b.mask) continue;
      let s = 0;
      for (const ab of a.products) for (const cd of b.products) {
        s += repulsion(ab, cd, work);
        quartetCount++;
      }
      for (const x of [a.ij,a.ji]) for (const y of [b.ij,b.ji]) eri[x*nn+y] = eri[y*nn+x] = s;
    }
    return {key, r, ao, n, S, L, T, V, H, atomH, eri, pairCount, quartetCount};
  }
  return {sets, names, boys, basis, integrals, evaluate};
}
const QGaussian = makeQGaussian();
if (typeof module !== "undefined") module.exports = QGaussian;
