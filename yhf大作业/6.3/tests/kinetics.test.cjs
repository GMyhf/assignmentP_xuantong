"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { concentrations, noiseScale, design, simulate, fitProduct, refitWithA, optimalTime, sampleA } = require("../models/kinetics.js");

function near(actual, expected, tolerance = 1e-10) {
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} differs from ${expected}`);
}

test("C is invariant to exchange; all species satisfy material balance", () => {
  for (const [k1, k2] of [[0.1, 1], [2, 1.99], [1, 1], [1 + 1e-12, 1]]) {
    for (const t of [0, 1e-5, 0.1, 1, 15, 60]) {
      const { a, b, c } = concentrations(k1, k2, t);
      assert.equal(c, concentrations(k2, k1, t).c);
      assert.ok([a, b, c].every(value => value >= 0 && value <= 1));
      near(a + b + c, 1);
    }
  }
});

test("equal-rate limit and half-life match closed-form results", () => {
  const { a, b, c } = concentrations(1, 1, Math.log(2));
  near(a, 0.5);
  near(b, Math.log(2) / 2);
  near(c, 1 - (1 + Math.log(2)) / 2);
  near(concentrations(1, 1 + 1e-12, Math.log(2)).c, c);
});

test("analytical solution agrees with independent midpoint integration of the rate equations", () => {
  let a = 1, b = 0, c = 0;
  const k1 = 0.85, k2 = 0.35, h = 0.0005;
  for (let i = 0; i < 10000; i++) {
    const midA = a - h * k1 * a / 2;
    const midB = b + h * (k1 * a - k2 * b) / 2;
    a -= h * k1 * midA;
    b += h * (k1 * midA - k2 * midB);
    c += h * k2 * midB;
  }
  const exact = concentrations(k1, k2, 5);
  near(a, exact.a, 1e-8);
  near(b, exact.b, 1e-8);
  near(c, exact.c, 1e-8);
});

test("noiseless fits recover both orders, equal rates only once", () => {
  const fits = (a, b) => fitProduct(simulate(a, b, 15, 25, 0, 0), 0).accepted;
  assert.deepEqual(fits(1, 0.1), [{ k1: 1, k2: 0.1, rmse: 0 }, { k1: 0.1, k2: 1, rmse: 0 }]);
  assert.deepEqual(fits(0.5, 0.5), [{ k1: 0.5, k2: 0.5, rmse: 0 }]);
});

test("noisy samples are reproducible and accepted fits keep every mirror pair", () => {
  const generate = seed => simulate(1, 0.1, 15, 25, 0.03, seed);
  const samples = generate(2026);
  assert.deepEqual(samples, generate(2026));
  assert.notDeepEqual(samples, generate(2027));
  const { accepted, limit } = fitProduct(samples, 0.03);
  // Verify completeness and exclusivity by directly scanning the full ordered grid.
  const pairs = new Set(accepted.map(row => row.k1 + "|" + row.k2));
  for (let i = 1; i <= 40; i++) {
    for (let j = 1; j <= 40; j++) {
      const a = i / 20, b = j / 20;
      const sse = samples.reduce((s, p) => s + (concentrations(a, b, p.t).c - p.observed) ** 2, 0);
      assert.equal(pairs.has(a + "|" + b), sse <= limit);
    }
  }
});

test("sampling design matches the analytic maximum and handles a short window and equal rates", () => {
  const t = optimalTime(0.1, 1, 15);
  near(t, Math.log(10) / 0.9);
  near(Math.exp(-t), 0.07742636826811268);
  near(Math.exp(-0.1 * t), 0.774263682681127);
  assert.equal(optimalTime(0.1, 1, 1), 1);
  assert.equal(optimalTime(1, 1, 15), null);
  near(optimalTime(1, 1 + 1e-12, 10), 1);
});

test("extra A reading recovers the correct noiseless ordering and includes seeded noise", () => {
  const t = optimalTime(0.1, 1, 15);
  assert.equal(sampleA(1, 0.1, 1, t, 0, 11).closer, "fast");
  assert.equal(sampleA(0.1, 0.1, 1, t, 0, 11).closer, "slow");
  assert.equal(sampleA(1, 1, 1, t, 0, 11).closer, null);
  assert.equal(sampleA(1, 0.1, 1, t, 0.03, 11).measured, sampleA(1, 0.1, 1, t, 0.03, 11).measured);
  assert.notEqual(sampleA(1, 0.1, 1, t, 0.03, 11).measured, sampleA(1, 0.1, 1, t, 0.03, 12).measured);
});

test("invalid settings are rejected", () => {
  assert.throws(() => concentrations(0, 1, 2), RangeError);
  assert.throws(() => simulate(1, 1, 15, 1, 0, 11), RangeError);
  assert.throws(() => simulate(1, 1, 15, 25, -1, 0), RangeError);
  assert.throws(() => simulate(1, 1, 15, 25, 0, -1), RangeError);
  assert.throws(() => optimalTime(2, 1, 15), RangeError);
});

test("joint C and A fit resolves the noiseless symmetry over the full grid", () => {
  const fit = fitProduct(simulate(1, 0.1, 15, 25, 0, 2026), 0);
  const t = optimalTime(0.1, 1, 15);
  const joint = refitWithA(fit, t, Math.exp(-t), 0);
  assert.deepEqual(joint.accepted, [{ k1: 1, k2: 0.1, sse: 0 }]);
});

test("low-signal noise has the declared floor and scales both product and reactant readings", () => {
  near(noiseScale(1, "low"), 1);
  near(noiseScale(0, "low"), Math.sqrt(10));
  const fixed = simulate(1, 0.1, 15, 25, .03, 2026);
  const low = simulate(1, 0.1, 15, 25, .03, 2026, "low");
  fixed.forEach(({ t, observed }, i) => {
    const mean = concentrations(1, .1, t).c;
    near(low[i].observed - mean, (observed - mean) * Math.sqrt(1 + 9 * (1 - mean) ** 4));
  });
  const t = 2;
  const a = sampleA(1, .1, 1, t, .03, 2026);
  const b = sampleA(1, .1, 1, t, .03, 2026, "low");
  near(b.measured - Math.exp(-t), (a.measured - Math.exp(-t)) * Math.sqrt(1 + 9 * (1 - Math.exp(-t)) ** 4));
  assert.deepEqual(simulate(1, .1, 15, 25, 0, 2026, "low"), simulate(1, .1, 15, 25, 0, 2026));
});

test("standardized sampling design matches dense independent search, endpoints and zero-noise limit", () => {
  for (const [slow, fast, end] of [[.1, 1, 15], [1.95, 2, 60], [.05, .1, 1]]) {
    const result = design(slow, fast, end, .03, "low");
    let bestScore = 0;
    for (let i = 0; i <= 30000; i++) {
      const t = end * i / 30000, a = Math.exp(-fast * t), b = Math.exp(-slow * t);
      bestScore = Math.max(bestScore, (b - a) / (.03 * Math.sqrt(2 + 9 * (1-a) ** 4 + 9 * (1-b) ** 4)));
    }
    near(result.score, bestScore, 1e-5);
  }
  near(design(.1, 1, 15, 0, "low").t, optimalTime(.1, 1, 15));
  assert.equal(design(1, 1, 15, .03, "low"), null);
  assert.ok(design(.1, 1, 15, .03, "low").t < design(.1, 1, 15, .03).t);
});

test("weighted product and joint fits agree with direct Gaussian likelihood on all ordered models", () => {
  const sigma = .03, samples = simulate(1, .1, 15, 25, sigma, 2026, "low");
  const fit = fitProduct(samples, sigma, "low");
  const d = design(fit.best.slow, fit.best.fast, 15, sigma, "low");
  const reading = sampleA(1, fit.best.slow, fit.best.fast, d.t, sigma, 2026, "low").measured;
  function twiceNLL(y, mu) {
    const variance = sigma ** 2 * (1 + 9 * (1 - mu) ** 4);
    return Math.log(2 * Math.PI * variance) + (y - mu) ** 2 / variance;
  }
  const all = [];
  for (let i = 1; i <= 40; i++) {
    for (let j = 1; j <= 40; j++) {
      const k1 = i / 20, k2 = j / 20;
      const c = samples.reduce((sum, p) => sum + twiceNLL(p.observed, concentrations(k1, k2, p.t).c), 0);
      all.push({ k1, k2, c, combined: c + twiceNLL(reading, Math.exp(-k1 * d.t)) });
    }
  }
  const pair = r => [r.k1, r.k2].join(",");
  for (const [key, accepted] of [["c", fit.accepted], ["combined", refitWithA(fit, d.t, reading, sigma).accepted]]) {
    const threshold = Math.min(...all.map(r => r[key])) + 4;
    assert.deepEqual(new Set(accepted.map(pair)), new Set(all.filter(r => r[key] <= threshold).map(pair)));
  }
});
