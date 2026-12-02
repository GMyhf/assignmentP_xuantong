"use strict";

// Concentrations are fractions of the initial A concentration, and time is in minutes.
const Kinetics = (() => {
  const rates = Array.from({ length: 40 }, (_, i) => (i + 1) / 20);

  function concentrations(k1, k2, t) {
    if (![k1, k2, t].every(Number.isFinite) || k1 <= 0 || k2 <= 0 || t < 0) {
      throw new RangeError("速率须为正数，时间须为非负数。");
    }
    const slow = Math.min(k1, k2);
    const delta = Math.abs(k1 - k2);
    const remaining = Math.exp(-slow * t);
    // Factor out the slower exponential; expm1 is accurate for nearly equal rates.
    const dividedDifference = remaining * (delta === 0 ? t : -Math.expm1(-delta * t) / delta);
    const a = Math.exp(-k1 * t);
    const b = k1 * dividedDifference;
    // Use a symmetric expression so swapping rates yields numerically identical C traces.
    const c = Math.max(0, -Math.expm1(-slow * t) - slow * dividedDifference);
    return { a, b, c };
  }

  function noiseGenerator(seed) {
    if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) {
      throw new RangeError("种子须为 32 位无符号整数。");
    }
    let state = seed >>> 0;
    function uniform() {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      return (state + 0.5) / 4294967296;
    }
    return () => Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform());
  }

  // Independent base noise and a low-signal term with SD 3σ(1−μ)².
  function noiseScale(mean, mode) {
    if (mode === "low") return Math.hypot(1, 3 * (1 - mean) ** 2);
    if (mode === "constant") return 1;
    throw new RangeError("未知读数噪声模型。");
  }

  function loss(observed, mean, sigma, mode) {
    const residual = observed - mean;
    if (sigma === 0 || mode === "constant") return residual ** 2;
    const f = noiseScale(mean, mode);
    // σ² times twice the negative log likelihood, apart from a common constant.
    return (residual / f) ** 2 + 2 * sigma ** 2 * Math.log(f);
  }

  function simulate(k1, k2, duration, count, sigma, seed, mode = "constant") {
    if (!Number.isInteger(count) || count < 2 || !Number.isFinite(duration) || duration <= 0 ||
        !Number.isFinite(sigma) || sigma < 0) throw new RangeError("采样参数无效。");
    const gaussian = noiseGenerator(seed);
    return Array.from({ length: count }, (_, i) => {
      const t = i * duration / (count - 1);
      const mean = concentrations(k1, k2, t).c;
      return { t, observed: mean + sigma * noiseScale(mean, mode) * gaussian() };
    });
  }

  function fitProduct(samples, sigma, mode = "constant") {
    if (!samples.length || !Number.isFinite(sigma) || sigma < 0) throw new RangeError("拟合参数无效。");
    const fits = [];
    // A C-only fit depends on the unordered pair. Store both assignments on output.
    for (const slow of rates) {
      for (const fast of rates) {
        if (fast < slow) continue;
        let sse = 0, score = 0;
        for (const { t, observed } of samples) {
          const mean = concentrations(slow, fast, t).c;
          sse += (mean - observed) ** 2;
          score += loss(observed, mean, sigma, mode);
        }
        fits.push({ slow, fast, sse, score });
      }
    }
    fits.sort((left, right) => left.score - right.score);
    const best = fits[0];
    // Display criterion only, with a small numerical allowance in the noiseless case.
    const limit = best.score + 4 * sigma ** 2 + 1e-22;
    const accepted = [];
    for (const { slow, fast, sse, score } of fits) {
      if (score > limit) break;
      const rmse = Math.sqrt(sse / samples.length);
      accepted.push({ k1: fast, k2: slow, rmse });
      if (fast !== slow) accepted.push({ k1: slow, k2: fast, rmse });
    }
    return { best, accepted, limit, fits, mode };
  }

  function refitWithA(productFit, t, reading, sigma) {
    // Include the whole grid: a candidate outside the C-only display can win after a new reading.
    const scores = [];
    for (const { slow, fast, sse, score } of productFit.fits) {
      const orders = slow === fast ? [[slow, fast]] : [[slow, fast], [fast, slow]];
      for (const [k1, k2] of orders) {
        const mean = Math.exp(-k1 * t);
        scores.push({ row: { k1, k2, sse: sse + (mean - reading) ** 2 },
          score: score + loss(reading, mean, sigma, productFit.mode) });
      }
    }
    let best = scores[0];
    for (const row of scores) if (row.score < best.score) best = row;
    const limit = best.score + 4 * sigma ** 2 + 1e-22;
    const accepted = scores.filter(row => row.score <= limit).map(item => item.row);
    return { best: best.row, accepted };
  }

  function optimalTime(slow, fast, duration) {
    if (slow <= 0 || fast < slow || duration <= 0 || ![slow, fast, duration].every(Number.isFinite)) {
      throw new RangeError("时间或速率范围无效。");
    }
    if (slow === fast) return null;
    // The time is the unique root of log(fast/slow) - (fast-slow)*t, clipped to the window.
    const slope = fast - slow;
    const logRatio = Math.log1p(slope / slow);
    if (logRatio >= slope * duration) return duration;
    let low = 0;
    let high = duration;
    for (let i = 0; i < 55; i++) {
      const mid = (low + high) / 2;
      if (logRatio > slope * mid) low = mid;
      else high = mid;
    }
    return (low + high) / 2;
  }

  function design(slow, fast, duration, sigma, mode = "constant") {
    const absoluteOptimum = optimalTime(slow, fast, duration);
    if (absoluteOptimum === null) return null;
    function evaluate(t) {
      const fastMean = Math.exp(-fast * t), slowMean = Math.exp(-slow * t);
      const fastSD = sigma * noiseScale(fastMean, mode);
      const slowSD = sigma * noiseScale(slowMean, mode);
      const gap = slowMean - fastMean;
      const score = sigma === 0 ? gap : gap / Math.hypot(fastSD, slowSD);
      return { t, fastMean, slowMean, fastSD, slowSD, score };
    }
    if (mode === "constant" || sigma === 0) return evaluate(absoluteOptimum);
    const count = 1024, step = duration / count;
    let best = evaluate(0);
    for (let i = 1; i <= count; i++) {
      const option = evaluate(i * step);
      if (option.score > best.score) best = option;
    }
    let low = Math.max(0, best.t - step), high = Math.min(duration, best.t + step);
    for (let i = 0; i < 45; i++) {
      const a = (2 * low + high) / 3, b = (low + 2 * high) / 3;
      if (evaluate(a).score < evaluate(b).score) low = a;
      else high = b;
    }
    const refined = evaluate((low + high) / 2);
    return refined.score > best.score ? refined : best;
  }

  function sampleA(k1, slow, fast, t, sigma, seed, mode = "constant") {
    // A uses a separate stream from the C observations; do not clip Gaussian measurements.
    const mean = Math.exp(-k1 * t);
    const measured = mean + sigma * noiseScale(mean, mode) * noiseGenerator((seed ^ 0x9e3779b9) >>> 0)();
    const fastPrediction = Math.exp(-fast * t);
    const slowPrediction = Math.exp(-slow * t);
    const fastError = Math.abs(measured - fastPrediction);
    const slowError = Math.abs(measured - slowPrediction);
    let closer = null;
    const fastLoss = loss(measured, fastPrediction, sigma, mode), slowLoss = loss(measured, slowPrediction, sigma, mode);
    if (Math.abs(fastLoss - slowLoss) > 1e-15) closer = fastLoss < slowLoss ? "fast" : "slow";
    return { measured, fastPrediction, slowPrediction, fastError, slowError, closer,
      fastSD: sigma * noiseScale(fastPrediction, mode), slowSD: sigma * noiseScale(slowPrediction, mode) };
  }

  return { concentrations, noiseScale, design, simulate, fitProduct, refitWithA, optimalTime, sampleA };
})();

if (typeof module !== "undefined" && module.exports) module.exports = Kinetics;
