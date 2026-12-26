"""Independent check of the sampling result using only Python's standard library.

Read the exported observations, not the JavaScript model. Solve the 40x40 grid
directly, use erfc for Gaussian bin masses and the KL definition of information.
"""
import csv
import json
import math
from pathlib import Path

EXAMPLES = Path(__file__).resolve().parent.parent / "examples"
SIGMA = 0.03
RATES = [i / 20 for i in range(1, 41)]


def predict(k1, k2, t):
    a = math.exp(-k1 * t)
    if k1 == k2:
        b = a * t * k1
    else:
        b = k1 * (a - math.exp(-k2 * t)) / (k2 - k1)
    return a, b, 1 - a - b


def posterior(data):
    weights = []
    for k1 in RATES:
        for k2 in RATES:
            chi2 = math.fsum(((y - predict(k1, k2, t)[2]) / SIGMA) ** 2 for t, y in data)
            weights.append((k1, k2, chi2))
    best = min(row[2] for row in weights)
    close = sum(score <= best + 4 for _, _, score in weights)
    norm = math.fsum(math.exp((best - score) / 2) for _, _, score in weights)
    rows = [(a, b, math.exp((best - s) / 2) / norm) for a, b, s in weights]
    # Tiny terms are ignored only by this independent check, after normalizing.
    kept = [(a, b, p) for a, b, p in rows if p > 1e-15]
    assert 1 - math.fsum(p for _, _, p in kept) < 2e-13
    return close, kept


def probabilities(mean):
    cdf = [0.0]
    scale = math.sqrt(2) * SIGMA
    for index in range(64):
        threshold = (index + .5) / 64
        cdf.append(.5 * math.erfc((mean - threshold) / scale))
    cdf.append(1.0)
    return [b - a for a, b in zip(cdf, cdf[1:])]


def information(rows, channel, t):
    joint = [(p, probabilities(predict(a, b, t)[channel])) for a, b, p in rows]
    marginal = [sum(p * h[j] for p, h in joint) for j in range(65)]
    return math.fsum(p * v * math.log2(v / marginal[j]) for p, h in joint
                     for j, v in enumerate(h) if v and marginal[j])


def main():
    with (EXAMPLES / "seed-2026.csv").open(encoding="utf-8-sig", newline="") as handle:
        data = [(float(row["time"]), float(row["C"])) for row in csv.DictReader(handle)]
    target = json.loads((EXAMPLES / "results.json").read_text(encoding="utf-8"))["kinetics"]
    close, rows = posterior(data)
    assert close == target["accepted"][0] == 20
    for index, expected in enumerate(target["recommended"]):
        times = [i / 8 for i in range(121)]
        if index != 2:
            times.append(math.log(10) / .9)
        value, t = max((information(rows, index, t), t) for t in times)
        error = abs(value - expected["gain"])
        assert abs(t - expected["minute"]) < 1e-7 and error < 2e-5
        print(f"{'ABC'[index]}  {t:5.3f} min   {value:.9f} bit   |difference| = {error:.2e}")
    print("Independent rate-grid and erfc-based information check passed.")


if __name__ == "__main__":
    main()
