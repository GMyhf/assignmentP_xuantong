"use strict";

// Finite-volume Cahn–Hilliard dynamics on a periodic square. Length and
// time are dimensionless. g is the same molar free energy as in the phase
// diagram, divided by Ω. Face fluxes are applied to BOTH cells exactly once.
const PhaseField = (() => {
  const thermo = typeof module === "object" ? require("./thermodynamics.js") : Thermodynamics;
  const kappa = 0.52;
  const size = 80;

  function randomSource(seed) {
    let state = seed >>> 0;
    return () => {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      return (state + 0.5) / 4294967296;
    };
  }

  function initialize(n, mean, kind, seed, critical, mode, radius) {
    const random = randomSource(seed);
    const values = new Float64Array(n * n);
    if (mean === 0 || mean === 1 || kind === "flat") return values.fill(mean);
    if (kind === "wave") {
      const amplitude = Math.min(1e-5,0.001*mean,0.001*(1-mean));
      for (let i=0;i<values.length;i++) {
        values[i] = mean + amplitude*Math.cos(2*Math.PI*mode*(i%n)/n);
      }
      return values;
    }
    const addB = mean <= critical;
    let total = 0;
    let low = Infinity, high = -Infinity;
    for (let i = 0; i < values.length; i++) {
      const x = (i % n + 0.5) / n - 0.5;
      const y = (Math.floor(i / n) + 0.5) / n - 0.5;
      let perturbation = 0.045 * (random() - 0.5);
      if (kind === "droplet") {
        const disk = 0.5 * (1 - Math.tanh((Math.hypot(x, y) * n - radius) / 1.4));
        perturbation += (addB ? 0.90 - mean : 0.10 - mean) * disk;
      }
      values[i] = perturbation;
      total += perturbation;
      low = Math.min(low, perturbation);
      high = Math.max(high, perturbation);
    }
    const average = total / values.length;
    const scale = Math.min(1, 0.94 * mean / (average - low), 0.94 * (1 - mean) / (high - average));
    for (let i = 0; i < values.length; i++) values[i] = mean + scale * (values[i] - average);
    return values;
  }

  function create({ T, omega, ratio, x, kind = "noise", seed = 2026, mode = 1, radius }, n = size) {
    if (radius===undefined) radius=.115*n;
    if (!["noise", "droplet", "flat", "wave"].includes(kind) || !Number.isInteger(seed) ||
        !Number.isInteger(n) || n < 8 || n > 192 ||
        (kind==="droplet" && (!Number.isFinite(radius) || radius<=0 || radius>n/3)) ||
        (kind==="wave" && (!Number.isInteger(mode) || mode<1 || mode>n/2))) {
      throw new RangeError("无效的初场、波数或格点数");
    }
    const equilibrium = thermo.analyze(T, omega, x, ratio * omega);
    let cells = initialize(n, x, kind, seed, equilibrium.xc, mode, radius);
    const count = n * n;
    let scratch = new Float64Array(count);
    const logit = new Float64Array(count);
    const potential = new Float64Array(count);
    const delta = new Float64Array(count);
    const right = new Int32Array(count), down = new Int32Array(count);
    const left = new Int32Array(count), up = new Int32Array(count);
    for (let i = 0; i < count; i++) {
      right[i] = (i + 1) % n ? i + 1 : i + 1 - n;
      down[i] = (i + n) % count;
      left[right[i]] = i;
      up[down[i]] = i;
    }
    const theta = thermo.R * T / omega;
    const maxStep = Math.min(0.043, 0.21 / (8 * kappa + 4 * theta));
    let dt = maxStep;
    let steps = 0, time = 0;
    let energy = energyOf(cells);
    const startEnergy = energy;
    const startSD = stats().deviation;
    const uniform = x === 0 || x === 1 || kind === "flat";

    function energyOf(field) {
      let sum = 0;
      for (let i = 0; i < count; i++) {
        const c = field[i];
        const dx = field[right[i]] - c, dy = field[down[i]] - c;
        if (c > 0 && c < 1) {
          sum += theta * (c * Math.log(c) + (1 - c) * Math.log1p(-c))
            + c * (1 - c) * (1 + ratio * (2 * c - 1));
        }
        sum += 0.5 * kappa * (dx * dx + dy * dy);
      }
      return sum * omega / count;
    }

    function flux(i, j) {
      // A positive logit mean tends to 4c(1−c) for identical neighbours.
      const d = logit[j] - logit[i];
      const mobility = Math.abs(d) < 1e-10
        ? 4 * cells[i] * (1 - cells[i]) : 4 * (cells[j] - cells[i]) / d;
      const transfer = mobility * (potential[j] - potential[i]);
      delta[i] += transfer;
      delta[j] -= transfer;
    }

    function advance() {
      if (uniform) { steps++; time += dt; return; }
      for (let i = 0; i < count; i++) {
        const c = cells[i];
        const laplace = cells[left[i]] + cells[right[i]] + cells[up[i]] + cells[down[i]] - 4 * c;
        logit[i] = Math.log(c / (1 - c));
        potential[i] = theta * logit[i] + 1 - 2 * c + ratio * (6 * c * (1 - c) - 1) - kappa * laplace;
      }
      delta.fill(0);
      for (let i = 0; i < count; i++) {
        flux(i, right[i]);
        flux(i, down[i]);
      }
      // Reject a step if it leaves the open interval or increases energy.
      // Post-step clipping would break material balance, so retry at half dt.
      for (let attempt = 0; attempt < 28; attempt++) {
        let valid = true;
        for (let i = 0; i < count; i++) {
          const v = cells[i] + dt * delta[i];
          if (!(v > 0 && v < 1)) { valid = false; break; }
          scratch[i] = v;
        }
        const nextEnergy = valid ? energyOf(scratch) : Infinity;
        if (nextEnergy <= energy + 2e-10) {
          [cells, scratch] = [scratch, cells];
          energy = nextEnergy;
          steps++;
          time += dt;
          dt = Math.min(maxStep, dt * 1.03);
          return;
        }
        dt /= 2;
      }
      throw new Error("步长已过小。已保留最后一次满足守恒和能量条件的状态。");
    }

    function stats() {
      let sum = 0, sumSquares = 0, min = 1, max = 0;
      for (const c of cells) {
        sum += c;
        sumSquares += (c - x) ** 2;
        min = Math.min(min, c);
        max = Math.max(max, c);
      }
      return { steps, time, energy, startEnergy, mean: sum / count, min, max,
        deviation: Math.sqrt(sumSquares / count) };
    }

    function run(amount) {
      if (!Number.isInteger(amount) || amount < 0) throw new RangeError("步数须为非负整数");
      for (let i = 0; i < amount; i++) advance();
      return stats();
    }

    return { n, startSD, stats, run, get values() { return cells; } };
  }
  // Four-neighbour flood fill on the periodic grid. Only count the domain
  // containing the centre cell. This thresholded area is a morphology
  // diagnostic, not a thermodynamic phase fraction or a fitted interface.
  function centralCluster(values,n,threshold,above=true) {
    if (values.length!==n*n || !Number.isInteger(n) || n<1 || !Number.isFinite(threshold)) {
      throw new RangeError("连通域的格点或阈值无效。");
    }
    const seen = new Uint8Array(values.length);
    const queue = new Int32Array(values.length);
    let head = 0, tail = 0;
    function push(i) {
      if (seen[i]) return;
      seen[i] = 1;
      if (above ? values[i]>threshold : values[i]<threshold) queue[tail++]=i;
    }
    push(Math.floor(n/2)*(n+1));
    while (head<tail) {
      const i=queue[head++];
      push(i%n ? i-1 : i+n-1);
      push((i+1)%n ? i+1 : i-n+1);
      push((i+n)%values.length);
      push((i-n+values.length)%values.length);
    }
    return {area:tail,radius:Math.sqrt(tail/Math.PI)};
  }

  // Linearize the discrete dynamics around the mean for an axial Fourier
  // mode. The finite difference Laplacian has eigenvalue -4 sin²(πm/n).
  function dispersion({T,omega,ratio,x}, n=size) {
    if (x===0 || x===1) return [];
    const gpp = thermo.curvature(T,omega,x,omega*ratio)/omega;
    return Array.from({length:Math.floor(n/2)},(_,j)=>{
      const mode=j+1;
      const q=4*Math.sin(Math.PI*mode/n)**2;
      const rate= -4*x*(1-x)*q*(gpp + kappa*q);
      return {mode, rate, wavelength:n/mode};
    });
  }
  function probe(params,mode,n=size) {
    const {x}=params;
    const prediction=dispersion(params,n)[mode-1];
    if (!prediction) throw new RangeError("初始组分须在 0 和 1 之间，波数须在网格范围内。");
    const f=create({...params,kind:"wave",mode},n);
    const signal=Float64Array.from({length:n},(_,i)=>Math.cos(2*Math.PI*mode*i/n));
    const projection=()=>f.values.reduce((s,c,i)=>s+(c-x)*signal[i%n],0);
    const start=projection();
    const step=f.run(1);
    const observed=(projection()/start-1)/step.time;
    return {...prediction,observed,error:Math.abs(prediction.rate-observed)};
  }
  return { create, centralCluster, dispersion, probe, kappa, size };
})();
if (typeof module === "object") module.exports = PhaseField;
