"use strict";

// The browser and the Node verification script use the same implementation.
const Thermodynamics = (() => {
  const R = 8.31446261815324; // J mol⁻¹ K⁻¹

  function checkInputs(T, omega, x) {
    if (!Number.isFinite(T) || T <= 0 || !Number.isFinite(omega) || omega <= 0) {
      throw new RangeError("温度与相互作用参数必须是有限正数。");
    }
    if (!Number.isFinite(x) || x < 0 || x > 1) throw new RangeError("组成必须介于 0 和 1。");
  }

  function criticalPoint(omega, L = 0) {
    checkInputs(1, omega, 0);
    if (!Number.isFinite(L) || Math.abs(L) > 0.2 * omega) throw new RangeError("模型要求 |L/Ω| ≤ 0.20。");
    // t = 2xc−1 is the unique stationary point of the spinodal T(x).
    const t = 3 * L / (omega + Math.hypot(omega, Math.sqrt(27) * L));
    return { xc: (1+t)/2, tc: (omega + 3*L*t)*(1-t*t)/(2*R) };
  }

  function criticalTemperature(omega, L = 0) {
    return criticalPoint(omega, L).tc;
  }

  function freeEnergy(T, omega, x, L = 0) {
    checkInputs(T, omega, x);
    if (x === 0 || x === 1) return 0;
    return R * T * (x * Math.log(x) + (1 - x) * Math.log1p(-x)) + (omega + L*(2*x-1)) * x * (1-x);
  }

  function slope(T, omega, x, L = 0) {
    return R*T*(Math.log(x) - Math.log1p(-x)) + omega*(1-2*x) + L*(6*x*(1-x)-1);
  }

  function curvature(T, omega, x, L = 0) {
    checkInputs(T, omega, x);
    if (x === 0 || x === 1) return Infinity;
    return R * T / (x * (1 - x)) - 2 * omega + 6 * L * (1-2*x);
  }

  // For the symmetric solution the common tangent is horizontal. Solve
  // atanh(m)/m - 1 = (Tc - T)/T, where m = 1 - 2x on the left branch.
  function binodalResidual(x, distance) {
    if (x === 0) return Infinity;
    const m = 1 - 2 * x;
    if (m < 0.01) {
      const z = m * m;
      return z * (1 / 3 + z * (1 / 5 + z * (1 / 7 + z / 9))) - distance;
    }
    return (Math.log1p(-x) - Math.log(x)) / (2 * m) - 1 - distance;
  }

  function increasingRoot(f, low, high) {
    for (let i = 0; i < 68; i++) {
      const mid = (low+high)/2;
      if (mid === low || mid === high) break;
      if (f(mid) < 0) low = mid;
      else high = mid;
    }
    return (low+high)/2;
  }

  // Four-point Gauss–Legendre quadrature is used only over very narrow
  // near-critical intervals, to avoid subtracting two large, close energies.
  function integral(f, a, b) {
    const mid = (a+b)/2, half = (b-a)/2;
    const pair = u => f(mid-half*u) + f(mid+half*u);
    return half*(0.347854845137454*pair(0.861136311594053) + 0.652145154862546*pair(0.339981043584856));
  }

  function asymmetricBounds(T, omega, L, tc, xc) {
    // Exact Taylor expansion of R[T − Tspin(x)] about the critical point.
    const offset = R*(T-tc);
    const quadratic = 2*omega + 18*L*(2*xc-1);
    function numerator(x) {
      const y = x-xc;
      return offset + y*y*(quadratic + 12*L*y);
    }
    const s = increasingRoot(x => -numerator(x), 0, xc);
    const u = increasingRoot(numerator, xc, 1);
    const close = tc-T < 1e-5*tc;
    const second = x => numerator(x)/(x*(1-x));
    const derivative = close ? x => integral(second, xc, x) : x => slope(T, omega, x, L);
    const lower = close ? xc-4*(xc-s) : 0;
    const upper = close ? xc+4*(u-xc) : 1;
    function contacts(mu) {
      const residual = x => derivative(x)-mu;
      return [increasingRoot(residual, lower, s), increasingRoot(residual, u, upper)];
    }
    function interceptDifference(mu) {
      const [a,b] = contacts(mu);
      if (close) return -integral(x => (b-x)*second(x), a,b);
      return freeEnergy(T,omega,a,L) - freeEnergy(T,omega,b,L) + mu*(b-a);
    }
    const mu = increasingRoot(interceptDifference, derivative(u), derivative(s));
    return { tc, xc, regime: "below", binodal: contacts(mu), spinodal: [s,u] };
  }

  function phaseBounds(T, omega, L = 0) {
    checkInputs(T, omega, 0);
    const {tc, xc} = criticalPoint(omega, L);
    if (Math.abs(T - tc) <= 4 * Number.EPSILON * tc) {
      return { tc, xc, regime: "critical", binodal: [xc, xc], spinodal: [xc, xc] };
    }
    if (T > tc) return { tc, xc, regime: "above", binodal: null, spinodal: null };
    if (L !== 0) return asymmetricBounds(T, omega, L, tc, xc);
    // Rationalized small root of x(1-x) = RT/(2Ω).
    const spin = (T / tc) / (2 * (1 + Math.sqrt((tc - T) / tc)));
    let lo = 0;
    let hi = spin;
    const distance = (tc - T) / T;
    for (let i = 0; i < 100; i++) {
      const mid = (lo + hi) / 2;
      if (mid === lo || mid === hi) break;
      if (binodalResidual(mid, distance) > 0) lo = mid;
      else hi = mid;
    }
    const left = (hi + lo) / 2;
    return { tc, xc, regime: "below", binodal: [left, 1 - left], spinodal: [spin, 1 - spin] };
  }

  function analyze(T, omega, x, L = 0) {
    checkInputs(T, omega, x);
    const bounds = phaseBounds(T, omega, L);
    let state = bounds.regime === "critical" && Math.abs(x - bounds.xc) <= 1e-14 ? "critical" : "stable";
    let fractions = null;
    const homogeneous = freeEnergy(T, omega, x, L);
    let equilibrium = homogeneous;
    if (bounds.regime === "below" && x > 0 && x < 1) {
      const [a, b] = bounds.binodal;
      const [s, u] = bounds.spinodal;
      const tol = 8 * Number.EPSILON;
      if (Math.abs(x - a) <= tol || Math.abs(x - b) <= tol) state = "binodal";
      else if (Math.abs(x - s) <= tol || Math.abs(x - u) <= tol) state = "spinodal";
      else if (x > s && x < u) state = "unstable";
      else if (x > a && x < b) state = "metastable";
      if (state !== "stable") {
        const beta = Math.min(1, Math.max(0, (x - a) / (b - a)));
        fractions = [1 - beta, beta];
        equilibrium = (1-beta)*freeEnergy(T, omega, a,L) + beta*freeEnergy(T, omega, b,L);
      }
    }
    return { ...bounds, state, homogeneous, equilibrium, fractions, curvature: curvature(T, omega, x,L) };
  }

  // Points arrive in increasing x order. Keep the lower chain, with
  // strictly increasing slopes. Every discarded point is popped once.
  function lowerHull(points) {
    const stack = [];
    for (const p of points) {
      while (stack.length >= 2) {
        const a = stack[stack.length - 2];
        const b = stack[stack.length - 1];
        const cross = (b.x - a.x) * (p.g - b.g) - (b.g - a.g) * (p.x - b.x);
        if (cross > 0) break;
        stack.pop();
      }
      stack.push(p);
    }
    return stack;
  }

  function sampleCurve(T, omega, steps = 400, L = 0) {
    if (!Number.isInteger(steps) || steps < 2) throw new RangeError("网格至少需要两段。");
    return Array.from({ length: steps + 1 }, (_, i) => {
      const x = i / steps;
      return { x, g: freeEnergy(T, omega, x,L) };
    });
  }

  return { R, criticalPoint, criticalTemperature, freeEnergy, slope, curvature, phaseBounds, analyze, lowerHull, sampleCurve };
})();

if (typeof module !== "undefined" && module.exports) module.exports = Thermodynamics;
