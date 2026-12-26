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

  function predict(k1, k2, t, channel) {
    if (channel === "A") return Math.exp(-k1 * t);
    const state = concentrations(k1, k2, t);
    if (channel === "B") return state.b;
    if (channel === "C") return state.c;
    throw new RangeError("请选择 A、B 或 C。");
  }

  function updateFit(productFit, readings, sigma) {
    if (!Number.isFinite(sigma) || sigma < 0) throw new RangeError("噪声必须为非负数。");
    for (const r of readings) {
      if (!Number.isFinite(r.t) || r.t < 0 || !Number.isFinite(r.observed)) throw new RangeError("补测数值无效。");
    }
    // Score the entire grid again. An initially poor fit can become competitive.
    const rows = [];
    for (const pair of productFit.fits) {
      const { slow, fast } = pair;
      const orders = slow === fast ? [[fast, slow]] : [[fast, slow], [slow, fast]];
      for (const [k1, k2] of orders) {
        let { score, sse } = pair;
        for (const { t, channel, observed } of readings) {
          const mean = predict(k1, k2, t, channel);
          score += loss(observed, mean, sigma, productFit.mode);
          sse += (mean - observed) ** 2;
        }
        rows.push({ k1, k2, score, sse });
      }
    }
    rows.sort((a, b) => a.score - b.score);
    const best = rows[0];
    const limit = best.score + 4 * sigma ** 2 + 1e-22;
    const accepted = rows.filter(r => r.score <= limit);
    let total = 0;
    for (const row of rows) {
      row.weight = sigma**2 === 0 ? Number(row.score <= limit) : Math.exp((best.score - row.score) / (2 * sigma ** 2));
      total += row.weight;
    }
    const order = { fast: 0, equal: 0, slow: 0 };
    for (const row of rows) {
      row.weight /= total;
      order[row.k1 > row.k2 ? "fast" : row.k1 < row.k2 ? "slow" : "equal"] += row.weight;
    }
    return { best, rows, accepted, order, limit };
  }

  function refitWithA(productFit, t, reading, sigma) {
    const joint = updateFit(productFit, [{ channel: "A", t, observed: reading }], sigma);
    const plain = ({k1, k2, sse}) => ({k1, k2, sse});
    return { best: plain(joint.best), accepted: joint.accepted.map(plain) };
  }

  // Distinguish a clear winner on the grid from a model that fits the data.
  // With irreversible A→B→C and no C loss, dC/dt=k₂[B] cannot be negative.
  function assess(best, product, extra, sigma, mode) {
    const rows=product.map(r=>({...r,channel:"C"})).concat(extra);
    const sorted=rows.filter(r=>r.channel==="C").sort((a,b)=>a.t-b.t);
    let earlier=null, decrease=null, index=0;
    for(const r of sorted) {
      while(index<sorted.length && sorted[index].t<r.t) {
        const p=sorted[index++];
        if (!earlier || p.observed>earlier.observed) earlier=p;
      }
      if (!earlier) continue;
      const drop=earlier.observed-r.observed;
      if (drop>(decrease?.drop??0)) decrease={from:earlier.t,to:r.t,drop};
    }
    const residuals=rows.map(({channel,t,observed})=>{
      const predicted=predict(best.k1,best.k2,t,channel);
      const residual=observed-predicted;
      const sd=sigma*noiseScale(predicted,mode);
      return {channel,t,observed,predicted,residual,sd,z:sd===0?null:residual/sd};
    });
    const magnitude=r=>Math.abs(r.z??r.residual);
    const worst=residuals.reduce((a,b)=>magnitude(a)>=magnitude(b)?a:b);
    const rmse=Math.sqrt(residuals.reduce((s,r)=>s+r.residual**2,0)/residuals.length);
    const badPoint=magnitude(worst)>(sigma===0?1e-7:4);
    // The model's largest possible reading SD bounds the SD of a difference.
    const maxPairSD=Math.SQRT2*sigma*noiseScale(0,mode);
    const badTrend=!!decrease && decrease.drop>Math.max(1e-7,4*maxPairSD);
    return {worst,rmse,badPoint,badTrend,decrease,residuals};
  }

  // Rates in imported data need not lie on the 0.05 grid. Refine the best grid
  // pair of each order in log space, and report how much −2 ln L still drops.
  // A drop above the display cutoff means the grid optimum itself is outside
  // the tolerance region of the continuous fit.
  function offGrid(rows, product, extra, sigma, mode) {
    if (!(sigma > 0)) return null;
    const readings = product.map(r => ({ ...r, channel: "C" })).concat(extra);
    const score = (k1, k2) => readings.reduce((sum, { t, channel, observed }) =>
      sum + loss(observed, predict(k1, k2, t, channel), sigma, mode), 0) / sigma ** 2;
    const starts = [rows.find(r => r.k1 >= r.k2), rows.find(r => r.k1 <= r.k2)];
    const low = Math.log(0.001), high = Math.log(50);
    let best = null;
    for (const start of starts) {
      let x = Math.log(start.k1), y = Math.log(start.k2), value = score(start.k1, start.k2);
      for (let step = 0.4; step > 1e-5;) {
        let next = null;
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
          const u = Math.min(high, Math.max(low, x + i * step)), v = Math.min(high, Math.max(low, y + j * step));
          const s = score(Math.exp(u), Math.exp(v));
          if (s < (next?.s ?? value) - 1e-9) next = { u, v, s };
        }
        if (next) { x = next.u; y = next.v; value = next.s; }
        else step /= 2;
      }
      if (!best || value < best.value) best = { k1: Math.exp(x), k2: Math.exp(y), value };
    }
    const drop = score(rows[0].k1, rows[0].k2) - best.value;
    return { k1: best.k1, k2: best.k2, drop, beyond: drop > 4 };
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

  function separation(slow, fast, t, sigma, mode, channel) {
    const fastMean = predict(fast, slow, t, channel);
    const slowMean = predict(slow, fast, t, channel);
    const fastSD = sigma * noiseScale(fastMean, mode);
    const slowSD = sigma * noiseScale(slowMean, mode);
    const gap = Math.abs(slowMean - fastMean);
    const score = sigma === 0 ? gap : gap / Math.hypot(fastSD, slowSD);
    return { t, fastMean, slowMean, fastSD, slowSD, score };
  }

  function design(slow, fast, duration, sigma, mode = "constant", channel = "A") {
    const absoluteOptimum = optimalTime(slow, fast, duration);
    if (absoluteOptimum === null || channel === "C") return null;
    const evaluate = t => separation(slow, fast, t, sigma, mode, channel);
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

  function measure(settings, t, channel, index) {
    const { k1, k2, sigma, seed, mode } = settings;
    const mean = predict(k1, k2, t, channel);
    const gaussian = noiseGenerator((seed ^ 0x9e3779b9) >>> 0);
    // Use the same pseudorandom quantile for the same trial number when comparing designs.
    for (let i = 0; i < index; i++) gaussian();
    return { t, channel, observed: mean + sigma * noiseScale(mean, mode) * gaussian() };
  }

  function sampleA(k1, slow, fast, t, sigma, seed, mode = "constant") {
    const measured = measure({ k1, k2: slow, sigma, seed, mode }, t, "A", 0).observed;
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

  return { concentrations, noiseScale, design, simulate, fitProduct, refitWithA, optimalTime, sampleA,
    separation, predict, updateFit, measure, assess, offGrid };
})();

if (typeof module !== "undefined" && module.exports) module.exports = Kinetics;
