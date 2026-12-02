// The previews use the same textbook models as the corresponding experiments.
(() => {
  const line = (id, points) => {
    document.getElementById(id).setAttribute("d", points.map(([x, y], i) =>
      (i ? "L" : "M") + x.toFixed(2) + " " + y.toFixed(2)).join(" "));
  };
  const xs = Array.from({length: 201}, (_, i) => i / 200);
  const a = t => Math.exp(-t);
  const b = t => (Math.exp(-0.22 * t) - a(t)) / 0.78;
  for (const [id, concentration] of [["kin-a", a], ["kin-b", b], ["kin-c", t => 1 - a(t) - b(t)]]) {
    line(id, xs.map(x => [20 + 234 * x, 115 - 97 * concentration(x * 12)]));
  }
  const mixing = x => x === 0 || x === 1 ? 0 :
    x * Math.log(x) + (1 - x) * Math.log(1 - x) + 2.8 * x * (1 - x);
  const potential = x => [20 + 234 * x, 40 - 1060 * mixing(x)];
  line("phase-g", xs.map(potential));
  const left = xs.slice(0, 101).reduce((best, x) => mixing(x) < mixing(best) ? x : best);
  line("phase-tie", [potential(left), potential(1 - left)]);
})();
