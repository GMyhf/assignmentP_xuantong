"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { R, criticalPoint, criticalTemperature, analyze, phaseBounds, freeEnergy, slope, curvature, lowerHull, sampleCurve } = require("./core.js");
const omega = 10000;
const tc = criticalTemperature(omega);
const near = (value, expected, tolerance = 1e-10) =>
  assert.ok(Math.abs(value - expected) <= tolerance, `${value} differs from ${expected}`);

test("critical point merges at x = 1/2; above Tc there is no tie line", () => {
  near(tc, 601.36177521363);
  near(curvature(tc, omega, 0.5), 0);
  const r = analyze(tc, omega, 0.5);
  assert.equal(r.state, "critical");
  assert.deepEqual(r.binodal, [0.5, 0.5]);
  assert.deepEqual(r.spinodal, [0.5, 0.5]);
  assert.equal(r.fractions, null);
  assert.equal(analyze(tc, omega, 0.1).state, "stable");
  for (const x of [0, 0.3, 0.5, 1]) {
    const high = analyze(tc + 1, omega, x);
    assert.equal(high.state, "stable");
    assert.equal(high.binodal, null);
    assert.equal(high.equilibrium, high.homogeneous);
  }
});

test("hand construction yields xα=1/4; tangent is below all uniform free energies", () => {
  const T = omega / (2 * R * Math.log(3));
  const { binodal: [a, b] } = phaseBounds(T, omega);
  near(a, 0.25);
  near(b, 0.75);
  const g = freeEnergy(T, omega, a);
  near(g, freeEnergy(T, omega, b));
  const slope = x => R*T*Math.log(x/(1-x)) + omega*(1-2*x);
  near(slope(a), 0);
  near(slope(b), 0);
  for (const p of sampleCurve(T, omega, 800)) assert.ok(p.g >= g - 1e-10);
});

test("analytic spinodal, phase labels and mass balance at both boundaries", () => {
  const T = 2 * omega * 0.25 * 0.75 / R;
  const { binodal: [a,b], spinodal: [s,u] } = phaseBounds(T, omega);
  near(s, 0.25);
  near(u, 0.75);
  near(curvature(T, omega, s), 0);
  for (const [x, state] of [[a/2,"stable"],[a,"binodal"],[(a+s)/2,"metastable"],[s,"spinodal"],[0.5,"unstable"],[u,"spinodal"],[(u+b)/2,"metastable"],[b,"binodal"],[(1+b)/2,"stable"]]) {
    const r = analyze(T, omega, x);
    assert.equal(r.state, state);
    if (state === "stable") assert.equal(r.fractions, null);
    else {
      const [alpha, beta] = r.fractions;
      near(alpha + beta, 1);
      near(alpha*a + beta*b, x);
      assert.ok(r.equilibrium <= r.homogeneous + 1e-9);
    }
  }
  assert.deepEqual(analyze(T, omega, a).fractions, [1,0]);
  assert.deepEqual(analyze(T, omega, b).fractions, [0,1]);
});

test("sampling hull independently reproduces coexistence within grid resolution", () => {
  for (const T of [150, 300, 450, 550, 590]) {
    const hull = lowerHull(sampleCurve(T, omega, 1600));
    const gap = hull.slice(1).map((p, i) => [hull[i].x, p.x]).sort((a,b) => (b[1]-b[0])-(a[1]-a[0]))[0];
    const roots = phaseBounds(T, omega).binodal;
    near(gap[0], roots[0], 1 / 1600);
    near(gap[1], roots[1], 1 / 1600);
  }
  const convex = sampleCurve(tc*1.1, omega);
  assert.deepEqual(lowerHull(convex), convex);
});

test("a two-phase region narrower than the plotting grid is still classified", () => {
  const T = tc * (1 - 1e-10);
  const r = analyze(T, omega, 0.5);
  assert.equal(r.state, "unstable");
  assert.ok(r.binodal[0] < r.spinodal[0] && r.spinodal[0] < 0.5);
  assert.ok(r.binodal[1] - r.binodal[0] < 1/400);
  near((0.5 - r.binodal[0]) / (0.5*Math.sqrt(3*(tc-T)/T)), 1, 1e-7);
  near(r.fractions[0], 0.5);
});

test("pure endpoints, extreme UI settings and invalid inputs", () => {
  for (const T of [100, 1200]) for (const w of [4000, 14000]) {
    for (const x of [0,1]) {
      assert.equal(freeEnergy(T,w,x), 0);
      assert.equal(analyze(T,w,x).state, "stable");
      assert.equal(curvature(T,w,x), Infinity);
    }
    const r = phaseBounds(T,w);
    if (r.regime === "below") {
      assert.ok(r.binodal[0] > 0 && r.binodal[1] < 1);
      assert.ok(r.binodal[0] < r.spinodal[0]);
    }
  }
  for (const args of [[0,omega,0.5],[400,-2,0.5],[400,omega,NaN],[400,omega,1.001]]) {
    assert.throws(() => analyze(...args), RangeError);
  }
  assert.throws(() => sampleCurve(450,omega,1), RangeError);
});

test("asymmetric coexistence: derivative on both ends equals secant, globally supporting", () => {
  for (const L of [-2000, -600, 1100, 1800, 2000]) {
    const T = 450, x = 0.4;
    const r = analyze(T,omega,x,L);
    const [a,b] = r.binodal, [s,u] = r.spinodal, [alpha,beta] = r.fractions;
    const ga = freeEnergy(T,omega,a,L), gb = freeEnergy(T,omega,b,L);
    const secant = (gb-ga)/(b-a);
    assert.ok(Math.abs(secant)>1);
    near(slope(T,omega,a,L),secant);
    near(slope(T,omega,b,L),secant);
    near(curvature(T,omega,s,L),0);
    near(curvature(T,omega,u,L),0);
    near(alpha*a+beta*b,x);
    near(r.equilibrium,alpha*ga+beta*gb);
    const points = sampleCurve(T,omega,2000,L);
    for (const p of points) assert.ok(p.g >= ga+(p.x-a)*secant-1e-9);
    const hull = lowerHull(points);
    const i = hull.findIndex((p,i) => i>0 && p.x-hull[i-1].x>0.1);
    assert.ok(i>0);
    near(hull[i-1].x,a,1/2000);
    near(hull[i].x,b,1/2000);
    for (const [input,label] of [[a,"binodal"],[b,"binodal"],[s,"spinodal"],[u,"spinodal"],[(a+s)/2,"metastable"],[(s+u)/2,"unstable"]]) {
      assert.equal(analyze(T,omega,input,L).state,label);
    }
  }
});

test("changing the sign of L and swapping A/B mirrors phase bounds and fractions", () => {
  for (const T of [100, 400, 635]) {
    const positive = analyze(T,omega,0.6,1800);
    const negative = analyze(T,omega,0.4,-1800);
    near(positive.tc,negative.tc);
    near(positive.xc,1-negative.xc);
    near(positive.homogeneous,negative.homogeneous);
    near(positive.equilibrium,negative.equilibrium);
    near(positive.fractions[1],negative.fractions[0],1e-9);
    for (const key of ["binodal","spinodal"]) {
      near(positive[key][0],1-negative[key][1],1e-9);
      near(positive[key][1],1-negative[key][0],1e-9);
    }
  }
});

test("asymmetric critical conditions, near-critical gap and model range corners", () => {
  for (const w of [4000,14000]) for (const ratio of [-0.2,0.2]) {
    const L = ratio*w, c = criticalPoint(w,L);
    near(curvature(c.tc,w,c.xc,L),0);
    near(R*c.tc*(2*c.xc-1)/(c.xc*(1-c.xc))**2 - 12*L,0,1e-9);
    const critical = analyze(c.tc,w,c.xc,L);
    assert.equal(critical.state,"critical");
    assert.deepEqual(critical.binodal,[c.xc,c.xc]);
    assert.equal(analyze(1200,w,c.xc,L).regime,"above");
    const below = phaseBounds(c.tc*(1-1e-10),w,L);
    const [a,b] = below.binodal, [s,u] = below.spinodal;
    assert.ok(a<s && s<c.xc && c.xc<u && u<b && b-a<1/400);
    near((c.xc-a)/(c.xc-s),Math.sqrt(3),1e-4);
    near((b-c.xc)/(u-c.xc),Math.sqrt(3),1e-4);
    for (const x of [0,1]) assert.equal(analyze(100,w,x,L).equilibrium,0);
    for (const action of [0.75,1,1.2]) assert.ok(action*c.tc >= 100 && action*c.tc <= 1200);
  }
  for (const ratio of [-.201, .201, Infinity]) assert.throws(() => phaseBounds(350,omega,omega*ratio),RangeError);
});

function loadPage(search) {
  const source = file => fs.readFileSync(path.join(__dirname, file), "utf8");
  const page = source("index.html");
  const elements = new Map();
  for (const match of page.matchAll(/\bid="([^"]+)"/g)) {
    elements.set(match[1], { addEventListener() {}, removeAttribute() {} });
  }
  const ui = id => elements.get(id);
  const globals = { document: { getElementById: ui } };
  if (search) Object.assign(globals,{location:{search},URLSearchParams});
  const context = vm.createContext(globals);
  for (const match of page.matchAll(/<script src="([^"]+)"><\/script>/g)) {
    vm.runInContext(source(match[1]), context);
  }
  return ui;
}

test("page scripts render the default symmetric model and temperature presets", () => {
  const ui = loadPage();
  assert.equal(ui("asymmetry").value,"0");
  assert.match(ui("phase-status").textContent, /^不稳定/);
  for (const [button, state] of [["preset-meta", /^亚稳/], ["preset-critical", /^临界点/], ["preset-high", /^稳定/], ["preset-low", /^不稳定/]]) {
    ui(button).onclick();
    assert.match(ui("phase-status").textContent, state);
    for (const id of ["free-chart", "phase-chart"]) {
      assert.match(ui(id).innerHTML, /<path/);
      assert.doesNotMatch(ui(id).innerHTML, /NaN|Infinity/);
    }
  }
});

test("compare link and model switches keep T and x; critical preset tracks current model", () => {
  const ui = loadPage("?case=compare");
  assert.equal(ui("asymmetry").value,"0.18");
  assert.match(ui("metrics").innerHTML,/0.346124 kJ\/mol/);
  ui("preset-symmetric").onclick();
  assert.equal(ui("asymmetry").value,"0");
  assert.equal(ui("temperature").value,"450");
  assert.equal(ui("composition").value,"0.4");
  ui("preset-asymmetric").onclick();
  ui("preset-critical").onclick();
  near(Number(ui("composition").value),criticalPoint(omega,1800).xc);
  assert.match(ui("phase-status").textContent,/^临界点/);
});
