"""Independent numerical validation for XiweiLab's hydrogen experiment.

Run from any directory with Python + NumPy + SciPy and Node on PATH.
No browser or network is required. The ECG table is checked separately by precision.py. The basis parameters
are deliberately transcribed here so the two integral paths are independent.
"""
from __future__ import annotations

import json
import math
import os
import subprocess
from dataclasses import dataclass
from pathlib import Path

os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
import numpy as np
import scipy
from scipy.integrate import quad
from scipy.interpolate import CubicSpline
from scipy.linalg import eigh, eigh_tridiagonal
from scipy.optimize import minimize
from scipy.special import roots_hermite, roots_legendre

ROOT = Path(__file__).resolve().parents[1]
BOHR = 0.529177210544
HARTREE = 27.211386245981
CM = 219474.6313632
M_H, M_D = 1836.152673426, 3670.482967655
MASS = {"H2": M_H / 2, "HD": M_H * M_D / (M_H + M_D), "D2": M_D / 2}
DISTANCES = [0.74, 1.21, 1.90, 3.00]
# The node process supplies targets for comparison, never quadrature nodes,
# AO parameters or a transformed Hamiltonian for the reference calculation.
JS = r"""
const E = require('./models/q-electron.js'), N = require('./models/q-nuclear.js');
const P = require('./models/q-precision.js');
const out = {};
function summary(s) {
  const t=N.transitions(s);
  return {id:s.id,ie:s.ie,gap:s.neutral.gap,raman:s.rotation.shifts,q_band:s.rotation.qBranch,
    energy:s.neutral.states.map(x=>x.e),ion:s.ion.states.map(x=>x.e),
    weights:t.lines.map(x=>x.weight),ret:N.packet(t,8.2).survival};
}
for (const key of P.keys) out[key]=N.isotopologues.map(id=>summary(P.system(key,id)));
for (const key of E.names) {
  const points = JSON.parse(process.argv[1]).map(R => {
    const q = E.solve(key,R / E.BOHR), a = q.data.ao;
    return {...E.compact(q),S:[...a.S],T:[...a.T],V:[...a.V],L:[...a.L],eri:[...a.eri]};
  });
  const p = N.potentials(key);
  const systems = N.isotopologues.map(id=>summary(N.isotope(p,id)));
  out[key]={points,systems,rows:p.rows.map(r=>[r.r,r.fci,r.ion])};
}
process.stdout.write(JSON.stringify(out));
"""

# Quadrature is exact for the low-degree polynomial parts of S and T.
HX, HW = roots_hermite(6)
HW /= math.sqrt(math.pi)
U, UW = roots_legendre(80)
U = (0.5 * U + 0.5) ** 2
UW *= 0.5


@dataclass(frozen=True)
class Primitive:
    x: float
    axis: int
    alpha: float
    coeff: float


def basis(key, r):
    split = [
        [(-1, 18.731137, 0.03349460), (-1, 2.8253937, 0.23472695), (-1, 0.6401217, 0.81375733)],
        [(-1, 0.1612778, 1.0)],
    ]
    if key == "sto":
        split = [[(-1, 3.42525091, 0.15432897), (-1, 0.62391373, 0.53532814), (-1, 0.16885540, 0.44463454)]]
    elif key == "polar":
        split += [[(axis, 1.1, 1.0)] for axis in range(3)]
    orbitals = []
    for center in (-r / 2, r / 2):
        for contraction in split:
            prims = []
            for axis, a, weight in contraction:
                c = weight * (2 * a / math.pi) ** 0.75
                if axis >= 0:
                    c *= math.sqrt(4 * a)
                prims.append(Primitive(center, axis, a, c))
            length = math.sqrt(sum(one_pair(i, j, False)[0] for i in prims for j in prims))
            orbitals.append([Primitive(p.x, p.axis, p.alpha, p.coeff / length) for p in prims])
    return orbitals


def product(a, b):
    p = a.alpha + b.alpha
    center = (a.alpha * a.x + b.alpha * b.x) / p
    scale = a.coeff * b.coeff * (math.pi / p) ** 1.5
    scale *= math.exp(-a.alpha * b.alpha / p * (a.x - b.x) ** 2)
    return p, center, scale


def one_pair(a, b, half=True):
    """Use ∇a·∇b / 2 for T and direct integration over x<0 for L."""
    p, center, weight = product(a, b)
    S, T = [], []
    for dim in range(3):
        coordinate = HX / math.sqrt(p) + (center if dim == 0 else 0)

        def factors(g):
            dx = coordinate - (g.x if dim == 0 else 0)
            polynomial = dx if g.axis == dim else np.ones_like(dx)
            gradient = float(g.axis == dim) - 2 * g.alpha * dx * polynomial
            return polynomial, gradient

        ua, da = factors(a)
        ub, db = factors(b)
        S.append(HW @ (ua * ub))
        T.append(HW @ (da * db))
    kinetic = 0.5 * weight * sum(T[d] * S[(d+1) % 3] * S[(d+2) % 3] for d in range(3))
    left = 0.0
    if half:
        def integrand(y):
            x = y / math.sqrt(p) + center
            return (math.exp(-y*y) / math.sqrt(math.pi)
                    * (x - a.x if a.axis == 0 else 1)
                    * (x - b.x if b.axis == 0 else 1))

        hi = min(12.0, -center * math.sqrt(p))
        if hi > -12.0:
            left = weight * S[1] * S[2] * quad(integrand, -12, hi, epsabs=3e-14, epsrel=3e-14)[0]
    return weight * math.prod(S), kinetic, left


def kernel(a, b, other):
    """Laplace transform of 1/r with Gauss–Legendre quadrature.

    Integrate Gaussian polynomial moments of the two coupled positions.
    This uses neither Boys recursion nor the JS Hermite derivative expansion.
    """
    p, x, base = product(a, b)
    prims = [(a, 0), (b, 0)]
    if isinstance(other, float):  # second position fixed at a nucleus
        y, rho, f1, f2, cross = other, p, 1.0, 0.0, 0.0
    else:
        c, d = other
        q, y, scale = product(c, d)
        base *= scale
        prims.extend([(c, 1), (d, 1)])
        rho = p * q / (p + q)
        f1, f2, cross = q / (p + q), p / (p + q), U / (2 * (p + q))
    means = [x - f1 * U * (x - y), y + f2 * U * (x - y)]
    var = [(1 - f1 * U) / (2 * p), (1 - f2 * U) / (2 * q) if f2 else 0.0]
    factors = [(g, t) for g, t in prims if g.axis >= 0]

    def moment(powers):
        if not powers:
            return 1.0
        (a0, t0), rest = powers[0], powers[1:]
        ans = (means[t0] - a0.x) * moment(rest) if a0.axis == 0 else 0.0
        for i, (b0, t1) in enumerate(rest):
            if a0.axis == b0.axis:
                cov = var[t0] if t0 == t1 else cross
                ans = ans + cov * moment(rest[:i] + rest[i+1:])
        return ans

    values = np.exp(-rho * (x-y)**2 * U) * moment(factors)
    return base * 2 * math.sqrt(rho / math.pi) * (UW @ values)


def integrals(key, r):
    ao = basis(key, r)
    n = len(ao)
    S, T, V, L = np.zeros((4, n, n))
    G = np.zeros((n, n, n, n))
    pairs = []
    for i in range(n):
        for j in range(i+1):
            terms = [(a, b) for a in ao[i] for b in ao[j]]
            pairs.append((i, j, terms))
            S[i, j], T[i, j], L[i, j] = np.sum([one_pair(a, b) for a, b in terms], axis=0)
            V[i, j] = -sum(kernel(a, b, center) for a, b in terms for center in (-r/2, r/2))
            for arr in [S, T, L, V]:
                arr[j, i] = arr[i, j]
    for m, (i, j, ab) in enumerate(pairs):
        for k, l, cd in pairs[:m+1]:
            value = sum(kernel(a, b, other) for a, b in ab for other in cd)
            for u, v in [(i, j), (j, i)]:
                for w, z in [(k, l), (l, k)]:
                    G[u, v, w, z] = G[w, z, u, v] = value
    return S, T, V, L, G


def hartree_fock(h, S, G, restricted):
    """Variational minimisation with analytic gradients. No mirrored constraint."""
    n = len(S)
    core = eigh(h, S)[1][:, 0]
    def objective(x):
        a, b = (x, x) if restricted else np.split(x, 2)
        na, nb = math.sqrt(a @ S @ a), math.sqrt(b @ S @ b)
        a, b = a / na, b / nb
        ja = np.einsum("ijkl,i,j->kl", G, a, a)
        jb = np.einsum("ijkl,i,j->kl", G, b, b)
        energy = a @ h @ a + b @ h @ b + b @ ja @ b
        ga, gb = (h + jb) @ a, (h + ja) @ b
        ga = 2 * (ga - (a @ ga) * S @ a) / na
        gb = 2 * (gb - (b @ gb) * S @ b) / nb
        return energy, ga + gb if restricted else np.r_[ga, gb]

    if restricted:
        start = core
    else:
        # Two localised guesses, one on each atom. The coefficients are
        # independent variables throughout the minimisation.
        start = np.zeros(2*n)
        start[0] = start[n+n//2] = 1
    fit = minimize(objective, start, method="BFGS", jac=True, options={"gtol": 1e-10, "maxiter": 800})
    if np.linalg.norm(fit.jac) > 2e-7:
        raise AssertionError(f"Unconverged reference optimisation: {fit.message}")
    a, b = (fit.x, fit.x) if restricted else np.split(fit.x, 2)
    return fit.fun, 1 - (a @ S @ b)**2 / (a @ S @ a) / (b @ S @ b)


def point(key, r):
    S, T, V, L, G = integrals(key, r)
    h = T+V
    n = len(h)
    # All ordered pairs, no parity or singlet projector, nonorthogonal basis.
    H = np.kron(h, S) + np.kron(S, h) + G.transpose(0, 2, 1, 3).reshape(n*n, n*n)
    e, v = eigh(H, np.kron(S, S), subset_by_index=[0, 0])
    v = v[:, 0]
    same = v @ (np.kron(L, L)+np.kron(S-L, S-L)) @ v
    rhf, _ = hartree_fock(h, S, G, True)
    uhf, s2 = hartree_fock(h, S, G, False)
    return dict(S=S, T=T, V=V, L=L, eri=G, fci=e[0]+1/r, same=same, rhf=rhf+1/r,
                uhf=uhf+1/r, s2=s2, ion=eigh(h, S, eigvals_only=True)[0]+1/r)


def vib(xs, ys, mu, states, angular_momentum=0):
    potential = CubicSpline(xs, ys, bc_type="natural")

    def solve(intervals):
        grid, h = np.linspace(xs[0], xs[-1], intervals+1, retstep=True)
        t = 0.5 / (mu * h*h)
        J = angular_momentum
        d = potential(grid[1:-1]) + 2*t + J*(J+1)/(2*mu*grid[1:-1]**2)
        return eigh_tridiagonal(d, np.full(len(d)-1, -t), select="i", select_range=(0, states-1))

    coarse, _ = solve(800)
    fine, vecs = solve(1600)
    return (4*fine-coarse)/3, vecs


def nuclear(rows, system):
    xs, parent, ion = np.asarray(rows).T
    mass = MASS[system["id"]]
    e, x = vib(xs, parent, mass, len(system["energy"]))
    f, y = vib(xs, ion, mass, len(system["ion"]))
    weights = np.square(x[:, 0] @ y)
    # Direct reconstruction, including the full common phase.
    packet_0 = y @ (y.T @ x[:, 0])
    packet_t = y @ ((y.T @ x[:, 0]) * np.exp(-1j*f*8.2/.024188843265864))
    ret = abs(np.vdot(packet_t, packet_0)/np.vdot(packet_0, packet_0))**2
    angular = np.array([e[:2]] + [vib(xs, parent, mass, 2, j)[0] for j in range(1, 8)])
    levels = angular[:, 0]
    return dict(energy=e, ion=f, weights=weights, ie=(f[0]-e[0])*HARTREE, gap=(e[1]-e[0])*CM,
                ret=ret, raman=CM*(levels[2:]-levels[:-2]), q_band=CM*(angular[:6, 1]-levels[:6]))


def main():
    target = json.loads(subprocess.check_output(["node", "-e", JS, json.dumps(DISTANCES)], cwd=ROOT))
    limits = dict(S=1e-12, T=1e-12, V=1e-12, L=1e-12, eri=1e-12, fci=3e-11, same=3e-9, rhf=3e-10,
                  uhf=3e-10, s2=3e-6, ion=1e-10, energy=1e-10, weights=1e-9, gap=1e-6, ie=1e-9, ret=1e-8,
                  raman=1e-6, q_band=1e-6)
    maxima = {}
    def check(context, js, ref):
        for k, value in ref.items():
            x = np.asarray(js[k]).ravel()
            y = np.asarray(value).ravel()
            assert x.shape == y.shape, (context, k, x.shape, y.shape)
            delta = float(np.max(abs(x-y)))
            assert np.isfinite(delta) and delta < limits[k], (context, k, delta, x[:4], y[:4])
            maxima[k] = max(delta, maxima.get(k, 0))

    print(f"NumPy {np.__version__} / SciPy {scipy.__version__}")
    for key in ["sto", "split", "polar"]:
        data = target[key]
        for R, js in zip(DISTANCES, data["points"], strict=True):
            check((key, R), js, point(key, R/BOHR))
        for sys in data["systems"]:
            check((key, sys["id"]), sys, nuclear(data["rows"], sys))
        print(key, "4 independent electronic geometries and 3 nuclear solves verified.")
    # Reconstruct the effective potentials without calling the JS mass logic.
    data = (ROOT / "models" / "q-surface.js").read_text(encoding="utf8")
    raw, _ = json.JSONDecoder().raw_decode(data.split("const QSurface = ", 1)[1])
    r, bo, ion, k, ki = np.array(raw["rows"]).T
    for key in ("ecg", "dboc"):
        for system in target[key]:
            weight = 1 / (2*MASS[system["id"]]) if key == "dboc" else 0.
            rows = np.column_stack([r, bo+weight*k, ion+weight*ki])
            check((key, system["id"]), system, nuclear(rows, system))
        print(key, "3 mass-dependent spectra verified with independent SciPy eigensolvers.")
    print("Maximum absolute discrepancies")
    print("  ".join(f"{k} {x:.3e}" for k, x in maxima.items()))


if __name__ == "__main__":
    main()
