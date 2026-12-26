"use strict";

// Expected information from a single concentration reading. Posterior
// probabilities come from the full ordered grid, before the display cutoff.
const ExperimentDesign = (() => {
  const K = typeof module === "object" ? require("./kinetics.js") : Kinetics;
  const intervals = 64;
  const levels = intervals + 1;

  // Standard normal CDF, Abramowitz & Stegun 26.2.17. The tails outside
  // the first and last thresholds are included in the two outer bins.
  function normalCDF(z) {
    if (z === 0) return 0.5;
    const a = Math.abs(z);
    if (a > 8) return z < 0 ? 0 : 1;
    const t = 1 / (1 + 0.2316419 * a);
    const poly = t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 +
      t * (-1.821255978 + t * 1.330274429))));
    const q = 0.3989422804014327 * Math.exp(-a * a / 2) * poly;
    return z < 0 ? q : 1 - q;
  }

  function entropy(histogram) {
    let total = 0;
    for (const p of histogram) if (p > 0) total -= p * Math.log2(p);
    return total;
  }

  // For A, all hypotheses with one k₁ have the same predictive density.
  // For C, both orders of the same pair share it. B uses ordered pairs.
  function compress(rows, channel) {
    const groups = new Map();
    let mass = 0;
    for (const { k1, k2, weight } of rows) {
      if (weight === 0) continue;
      const key = channel === "A" ? k1 : channel === "C"
        ? Math.min(k1, k2) + "," + Math.max(k1, k2) : k1 + "," + k2;
      if (!groups.has(key)) groups.set(key, { k1, k2, weight: 0, order: [0, 0, 0] });
      const group = groups.get(key);
      group.weight += weight;
      group.order[k1 > k2 ? 0 : k1 < k2 ? 1 : 2] += weight;
      mass += weight;
    }
    if (!(mass > 0)) throw new RangeError("候选权重总和为零。");
    return [...groups.values()];
  }

  function distribution(mean, sd, out = new Float64Array(levels)) {
    if (sd === 0) {
      out.fill(0);
      out[Math.round(mean * intervals)] = 1;
      return out;
    }
    let previous = 0;
    for (let i = 0; i < intervals; i++) {
      const cdf = normalCDF(((i + 0.5) / intervals - mean) / sd);
      out[i] = Math.max(0, cdf - previous);
      previous = cdf;
    }
    out[intervals] = 1 - previous;
    return out;
  }

  function makeEvaluator(rows, channel, sigma, mode) {
    const groups = compress(rows, channel);
    const weights = [0, 1, 2].map(i => groups.reduce((sum, g) => sum + g.order[i], 0));
    const histogram = new Float64Array(levels);
    const mixture = new Float64Array(levels);
    const conditional = weights.map(() => new Float64Array(levels));
    return t => {
      mixture.fill(0);
      for (const series of conditional) series.fill(0);
      let noiseEntropy = 0;
      for (const g of groups) {
        const mean = K.predict(g.k1, g.k2, t, channel);
        distribution(mean, sigma * K.noiseScale(mean, mode), histogram);
        for (let j = 0; j < levels; j++) {
          const p = histogram[j];
          if (p === 0) continue;
          mixture[j] += p * g.weight;
          for (let i = 0; i < 3; i++) conditional[i][j] += p * g.order[i];
          noiseEntropy -= g.weight * p * Math.log2(p);
        }
      }
      const H = entropy(mixture);
      let within = 0;
      weights.forEach((w, i) => {
        if (w > 0) {
          for (let j = 0; j < levels; j++) conditional[i][j] /= w;
          within += w * entropy(conditional[i]);
        }
      });
      const gain = H - noiseEntropy;
      const orderGain = H - within;
      return { t, gain: gain < 1e-11 ? 0 : gain, orderGain: orderGain < 1e-11 ? 0 : orderGain };
    };
  }

  function scan(rows, channel, sigma, mode, end, reference = null) {
    const evaluate = makeEvaluator(rows, channel, sigma, mode);
    const times = Array.from({ length: 121 }, (_, i) => i * end / 120);
    if (reference !== null && !times.includes(reference)) times.push(reference);
    const points = times.sort((a, b) => a - b).map(evaluate);
    function optimum(key) {
      const max = Math.max(...points.map(p => p[key]));
      if (max === 0) return null;
      const tied = points.filter(p => max - p[key] < 1e-10);
      if (reference === null) return tied[0];
      return tied.reduce((a, b) => Math.abs(a.t - reference) < Math.abs(b.t - reference) ? a : b);
    }
    return { points, evaluate, gain: optimum("gain"), orderGain: optimum("orderGain") };
  }

  return { normalCDF, distribution, entropy, makeEvaluator, scan, intervals };
})();
if (typeof module === "object") module.exports = ExperimentDesign;
