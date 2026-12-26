/* Small real matrices, row-major storage. No dependencies. */
function makeQMath() {
  "use strict";
  const vec = n => new Float64Array(n);
  function dot(a, b) {
    let t = 0;
    for (let i = 0; i < a.length; i++) t += a[i] * b[i];
    return t;
  }
  const norm = v => Math.sqrt(dot(v, v));
  function unit(v) {
    const d = norm(v);
    if (d < 1e-18 || !Number.isFinite(d)) throw new RangeError("向量无法归一化");
    return v.map(x => x / d);
  }
  function eye(n) {
    const a = vec(n * n);
    for (let i = 0; i < n; i++) a[i * n + i] = 1;
    return a;
  }
  function transpose(a, rows, cols = rows) {
    const t = vec(a.length);
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) t[j * rows + i] = a[i * cols + j];
    return t;
  }
  // A: r×k, B: k×c.
  function mul(a, b, r, k = r, c = r) {
    const out = vec(r * c);
    for (let i = 0; i < r; i++) {
      for (let t = 0; t < k; t++) {
        const f = a[i * k + t];
        if (!f) continue;
        for (let j = 0; j < c; j++) out[i * c + j] += f * b[t * c + j];
      }
    }
    return out;
  }
  function project(a, u, n, k = n) {
    return mul(transpose(u, n, k), mul(a, u, n, n, k), k, n, k);
  }
  const back = (d, u, n) => mul(mul(u, d, n), transpose(u, n), n);
  function outer(x, y = x) {
    const a = vec(x.length * y.length);
    for (let i = 0; i < x.length; i++) for (let j = 0; j < y.length; j++) a[i * y.length + j] = x[i] * y[j];
    return a;
  }
  function submatrix(a, n, ids) {
    const k = ids.length, b = vec(k * k);
    for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) b[i * k + j] = a[ids[i] * n + ids[j]];
    return b;
  }
  function residual(a, x, value) {
    const y = mul(a, x, x.length, x.length, 1);
    return norm(y.map((yi, i) => yi - value * x[i]));
  }
  // Cyclic Jacobi rotations. Smallest eigenvalue first, normalised column vectors.
  function eig(input, n, tol = 2e-14) {
    if (!Number.isInteger(n) || n <= 0 || input.length !== n * n) throw new RangeError("矩阵维度不一致");
    const a = Float64Array.from(input), u = eye(n);
    let sweep = 0;
    for (; sweep < 70; sweep++) {
      let changed = false;
      for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
        const i = p * n, j = q * n, b = a[i + q];
        if (Math.abs(b) <= tol) continue;
        changed = true;
        const tau = (a[j + q] - a[i + p]) / (2 * b);
        const t = (tau < 0 ? -1 : 1) / (Math.abs(tau) + Math.sqrt(1 + tau * tau));
        const c = 1 / Math.sqrt(1 + t * t), s = c * t;
        a[i + p] -= t * b;
        a[j + q] += t * b;
        a[i + q] = a[j + p] = 0;
        for (let r = 0; r < n; r++) {
          const h = r * n;
          if (r !== p && r !== q) {
            const x = a[h + p], y = a[h + q];
            a[h + p] = a[i + r] = c * x - s * y;
            a[h + q] = a[j + r] = s * x + c * y;
          }
          const x = u[h + p], y = u[h + q];
          u[h + p] = c * x - s * y;
          u[h + q] = s * x + c * y;
        }
      }
      if (!changed) break;
    }
    if (sweep === 70) throw new Error("Jacobi 旋转未收敛");
    const order = Array.from({length: n}, (_, i) => i).sort((p, q) => a[p*n+p] - a[q*n+q]);
    const values = order.map(i => a[i*n+i]);
    const vectors = order.map(i => Float64Array.from(order, (_, r) => u[r*n+i]));
    return {values, vectors, sweep};
  }
  return {vec, dot, norm, unit, eye, transpose, mul, project, back, outer, submatrix, residual, eig};
}
const QMath = makeQMath();
if (typeof module !== "undefined") module.exports = QMath;
