"""Rebuild the compact Born-Oppenheimer table using floating-center Gaussians.

Atomic units, nuclei at +/-R/2, clamped nuclei. The two-electron basis is
projected onto the gerade spatial singlet. Nonlinear parameters are fixed
across the scan, so moving R never changes the dimension of the problem.
"""
import os
for library in ("OPENBLAS", "OMP", "MKL", "BLIS"):
    os.environ[library + "_NUM_THREADS"] = "1"

import argparse
import json
from pathlib import Path
from itertools import combinations_with_replacement
import numpy as np
from scipy import linalg, special


def primitive(row):
    """Exponent matrix A and linear shift s, exp(-x'Ax + 2R s'x - const)."""
    if len(row) == 2:
        a, u = row
        return [[a]], [a * u]
    a, b, c, u, v = row
    return [[a+c, -c], [-c, b+c]], [a*u, b*v]


def transforms(n):
    """Apply the orthogonal projector only on the ket, since P²=P and PH=HP."""
    for exchange in (False, True) if n == 2 else (False,):
        for sign in (1, -1):
            yield exchange, sign


def coulomb_term(w, d, B, z, charge):
    w = np.asarray(w)
    inv_width = 1 / np.sqrt((B @ w) @ w)
    displacement = abs(z @ w - d)
    rate = displacement * inv_width
    # erf(R*rate)/(R*displacement), with the analytic limit at zero.
    factor = np.divide(charge, displacement, out=np.zeros_like(rate), where=rate != 0)
    constant = np.where(rate == 0, charge * 2 / np.sqrt(np.pi) * inv_width, 0.)
    return rate, factor, constant


class GaussianSpace:
    def __init__(self, rows):
        mats, offsets = zip(*(primitive(row) for row in rows))
        A, s = np.asarray(mats, float), np.asarray(offsets, float)
        n = len(s[0])
        if not np.all(np.linalg.eigvalsh(A) > 0):
            raise ValueError("Exponent matrix must be positive definite")
        self.size = len(rows)
        # Normalize individual Gaussians at their actual centers. The
        # normalization is identical for all symmetry partners of one row.
        norm = np.linalg.det(2*A) ** .75
        center = np.linalg.solve(A, s[..., None])[..., 0]
        # A projected matrix is symmetric. Cache only its upper triangle.
        self.upper = i, j = np.triu_indices(self.size)
        bra, u = A[i], s[i]
        ket, v = zip(*((A[:, ::-1, ::-1] if swap else A,
                       sign * (s[:, ::-1] if swap else s))
                      for swap, sign in transforms(n)))
        ket, v = np.asarray(ket)[:, j], np.asarray(v)[:, j]
        pair = bra + ket
        B = np.linalg.inv(pair)
        z = (B @ (u + v)[..., None])[..., 0]
        self.prefactor = ((norm[i] * norm[j]) / np.linalg.det(pair)**1.5) / len(ket)
        # Positive expression avoiding subtraction of nearly equal exponents.
        dev1 = z - center[i]
        ket_center = (np.linalg.inv(ket) @ v[..., None])[..., 0]
        dev2 = z - ket_center
        grad = (bra @ dev1[..., None])[..., 0]
        self.decay = np.maximum(0., np.sum(grad*(dev1-dev2), axis=-1))
        self.static = 3 * np.trace((bra @ ket) @ B, axis1=-1, axis2=-2)
        self.shift = -2 * np.sum(grad*grad, axis=-1)
        # Overlap derivatives for nuclear motion. The off-diagonal block of
        # the overlap Hessian describes both orientation and bond stretching.
        self.left = 2 * np.sum(grad * center[i], axis=-1)
        self.right = -2 * np.sum(grad * ket_center, axis=-1)
        self.angular = 6 * np.sum(u * (B @ v[..., None])[..., 0], axis=-1)
        self.translation = 6 * np.sum((bra @ B) @ ket, axis=(-2, -1))
        self.drag = -4 * np.sum(grad, axis=-1)**2
        terms = [(w, d, -1) for w in np.eye(n) for d in (-.5, .5)]
        if n == 2:
            terms.append(([1., -1.], 0., 1))
        self.interactions = []
        for w, d, charge in terms:
            rate, factor, constant = coulomb_term(w, d, B, z, charge)
            self.static += constant
            self.interactions.append((rate, factor))

    def matrices(self, r, derivatives=False):
        """Return exact Gaussian integrals, excluding nuclear repulsion."""
        if not 0 < r < np.inf:
            raise ValueError("R must be finite and positive")
        overlap = self.prefactor * np.exp(-r*r*self.decay)
        local = self.static + r*r*self.shift
        if derivatives:
            d_local = 2*r*self.shift
        for rate, factor in self.interactions:
            term = (factor / r) * special.erf(r * rate)
            local += term
            if derivatives:
                d_local += (2/np.sqrt(np.pi)*factor*rate*np.exp(-(r*rate)**2) - term)/r
        S = self.unpack(np.sum(overlap, axis=0))
        H = self.unpack(np.sum(overlap * local, axis=0))
        if not derivatives:
            return H, S

        dH = self.unpack(np.sum(overlap * (d_local - 2*r*self.decay*local), axis=0))
        # D_ij = <basis_i | d basis_j / dR>. D + D.T is dS/dR.
        D = np.empty_like(H)
        D[self.upper] = r*np.sum(overlap*self.right, axis=0)
        D.T[self.upper] = r*np.sum(overlap*self.left, axis=0)
        # K = <grad_R i | grad_R j> + 1/4 <sum grad_e i | sum grad_e j>.
        K = self.unpack(np.sum(overlap * (self.angular + r*r*self.left*self.right
                            + .25*(self.translation + r*r*self.drag)), axis=0))
        return H, S, dH, D, K

    def unpack(self, values):
        matrix = np.empty((self.size, self.size))
        matrix[self.upper] = values
        matrix.T[self.upper] = values
        return matrix

    def adiabatic(self, r):
        """Return U_BO(R) and the numerator of the diagonal correction.

        For a real, normalized state, differentiate Hc = ESc once. Border
        the singular shifted matrix by Sc to enforce d(c.T S c)/dR = 0.
        The last unknown equals -dE_el/dR. Only the wavefunction derivative
        is needed here, so d(1/R)/dR drops out.
        """
        H, S, dH, D, K = self.matrices(r, True)
        e, c = linalg.eigh(H, S, subset_by_index=[0, 0], driver="gvx",
                           check_finite=False)
        e, c = e[0], c[:, 0]
        Sc = S @ c
        bordered = np.empty((self.size+1, self.size+1))
        bordered[:-1, :-1] = H - e*S
        bordered[-1, :-1] = bordered[:-1, -1] = Sc
        bordered[-1, -1] = 0
        rhs = np.r_[((D + D.T)*e - dH) @ c, -c @ D @ c]
        dc = linalg.solve(bordered, rhs, assume_a="sym", check_finite=False)[:-1]
        value = c @ K @ c + 2*dc @ D @ c + dc @ S @ dc
        if not 0 < value < 4 or np.linalg.norm(H @ c - e*Sc) > 5e-8:
            raise ArithmeticError(f"Invalid eigenpair or derivative at R={r}")
        return float(e + 1/r), float(value)

    def energy(self, r):
        H, S = self.matrices(r)
        e = linalg.eigh(H, S, subset_by_index=[0, 0], driver="gvx",
                        eigvals_only=True, check_finite=False)
        return float(e[0] + 1/r)


def hydrogen():
    # Twelve rounded, uncontracted exponents from variational minimization of
    # a single H atom (log-exponent BFGS, initial grid geomspace(.04,3000,12)).
    return [.0531445, .112675, .239644, .527229, 1.21348, 2.94699,
            7.63557, 21.4379, 66.8873, 242.119, 1090.33, 7222.34]


def ion_basis():
    rows = [(a, .5) for a in hydrogen()]
    for k in range(9):
        a = .17 * 2.35**k
        for sign in (-1, 1):
            rows.append((a, .5 + sign * .195 / np.sqrt(a)))
    # A tighter pair of shifts also describes charge polarization far
    # beyond the equilibrium geometry.
    for a in (.1, .264, .76, 2.11, 6.3, 18.9):
        for sign in (-1, 1):
            rows.append((a, .5 + sign * .044 / np.sqrt(a)))
    return rows


def pairs(exponents):
    return combinations_with_replacement(exponents, 2)


def neutral_basis():
    """Nested subspaces let us measure the value of each new family."""
    # Atomic products, with the two electrons on either the same or
    # opposite centers. Exchange and inversion are generated automatically.
    rows = [(a, b, 0., -.5, v) for a, b in pairs(hydrogen()) for v in (-.5, .5)]
    # Polarization: allow one or both centers to float along the bond.
    rows += [(a, b, 0., u, v) for a in (.14, .43, 1.4, 5.1, 18.5)
             for b in (.08, .22, .61, 1.6, 4.6, 14.)
             for u in (0., .36) for v in ((.5, -.5) if u else (.5,))]
    rows += [(a, b, 0., u, v) for (a, u), (b, w) in pairs(
        [(.24, 0.), (.75, 0.), (2.3, 0.), (7., .4)])
        for v in ((w, -w) if u and w else (w,))]
    # Resolve r12 from broad correlation to the vicinity of coalescence.
    rows += [(a, b, c, -.5, v) for a, b in pairs((.11, .34, 1., 3.1))
             for c in (.07, .3, 1.35, 6.3, 30., 160., 825.) for v in (-.5, .5)]
    # Joint correlation and polarization.
    rows += [(a, b, c, .5, v) for a in (.12, .44, 1.8)
             for b in (.14, .5, 2.3) for c in (.07, .42, 2.5)
             for v in (0., .36, -.36)]
    return rows

OUTPUT = Path(__file__).resolve().parents[1] / "models" / "q-surface.js"
POINT = 1.4011
PREFIX = """/* Generated by tools/precision.py --write (NumPy / SciPy, atomic units).
   Each row: R, U(H2), U(H2+), K(H2), K(H2+). Add K/(2*mu) for DBOC.
   Includes nuclear repulsion. No vibrational energies or peak positions. */
const QSurface = """
SUFFIX = ';\nif (typeof module !== "undefined") module.exports = QSurface;\n'


def grid():
    xs = [.30]
    for end, step in ((3, .02), (6, .05), (10, .10), (16, .20)):
        start = xs[-1]
        xs.extend(round(start+j*step, 4) for j in range(1, round((end-start)/step)+1))
    return xs


def check_derivatives():
    """Independent displaced overlaps on small spaces test all gradient terms."""
    for rows in ([(.7, .5), (.41, -.17), (.22, .39)],
                 [(.2, 1., .3, -.5, .5), (1.1, .51, 0., .1, .45), (.38, .6, 1., .5, .5)]):
        basis = GaussianSpace(rows)
        r, h = 1.512, .0001
        H, S, dH, D, K = basis.matrices(r, True)
        lo, hi = basis.matrices(r-h), basis.matrices(r+h)
        for d, a, b in zip((dH, D+D.T), lo, hi):
            np.testing.assert_allclose(d, (b-a)/(2*h), atol=4e-8)
        # For normalized |psi>, 1-<psi(-h)|psi(+h)> = 2h² ||psi'||² + O(h⁴).
        # This check moves both nuclei in lab coordinates. It does not call
        # the analytic derivatives, gradient or triangular overlap cache.
        def expanded(axis, delta, translate):
            direction = np.eye(3)[axis] * delta
            bond = np.array([r, 0., 0.]) + (0 if translate else direction)
            _, c = linalg.eigh(*basis.matrices(np.linalg.norm(bond)))
            for row, coefficient in zip(rows, c[:, 0]):
                a, t = primitive(row)
                for exchange, sign in transforms(len(a)):
                    A, s = np.array(a), np.array(t)
                    if exchange:
                        A, s = A[::-1, ::-1], s[::-1]
                    center = np.outer(np.linalg.solve(A, sign*s), bond)
                    if translate:
                        center += direction
                    yield A, center, coefficient*np.linalg.det(2*A)**.75 / (2*len(a))

        approx = 0.
        for translate in (False, True):
            for axis in range(3):
                plus = list(expanded(axis, h, translate))
                product = 0.
                for a, x, c in expanded(axis, -h, translate):
                    for b, y, d in plus:
                        z = x - y
                        m = a @ np.linalg.solve(a+b, b)
                        product += c*d*np.exp(-np.sum(z*(m @ z))) / np.linalg.det(a+b)**1.5
                approx += (1-abs(product))/(2*h*h) * (.25 if translate else 1)
        np.testing.assert_allclose(basis.adiabatic(r)[1], approx, atol=1e-6, rtol=0)


def metadata(n, ion):
    H, S = n.matrices(POINT)
    stages = []
    for size in (156, 257, 397, n.size):
        el = linalg.eigh(H[:size, :size], S[:size, :size], subset_by_index=[0, 0],
                         driver="gvx", eigvals_only=True)[0]
        stages.append([size, round(float(el + 1/POINT), 12)])
    if not all(a[1] > b[1] for a, b in zip(stages, stages[1:])):
        raise ArithmeticError("Variational ordering failed")
    # Independent literature anchors. Neither value enters the solver.
    if not 0 < stages[-1][1] + 1.1744759314002167 < 1.5e-5:
        raise ArithmeticError("H2 energy outside verification bounds")
    ion_point = ion.energy(2.)
    if not 0 < ion_point + .602634214494946 < 4e-7:
        raise ArithmeticError("H2+ energy outside verification bounds")
    return dict(r=POINT, stages=stages, ionSize=ion.size, ionPoint=round(ion_point, 12))


def row_at(r, n, ion):
    neutral, nk = n.adiabatic(r)
    cation, ik = ion.adiabatic(r)
    return [r, round(neutral, 12), round(cation, 12), round(nk, 10), round(ik, 10)]


def save(meta, rows):
    header = json.dumps(meta, separators=(",", ":"))[:-1]
    content = ",\n".join("  "+json.dumps(row, separators=(",", ":")) for row in rows)
    OUTPUT.write_text(PREFIX + header + ',"rows":[\n' + content + "\n]}" + SUFFIX,
                      encoding="utf-8", newline="\n")


def load():
    text = OUTPUT.read_text(encoding="utf-8")
    if not (text.startswith(PREFIX) and text.endswith(SUFFIX)):
        raise ValueError("Unexpected table format")
    return json.loads(text[len(PREFIX):-len(SUFFIX)])


def refine(table, n, ion):
    """Halve electronic sample spacing without modifying the shipped scan."""
    from scipy.interpolate import CubicSpline

    def gaps(rows, mass):
        r, u, v, a, b = np.array(rows).T
        def zero_point(surface):
            potential = CubicSpline(r, surface, bc_type="natural")
            def pair(k):
                x, h = np.linspace(r[0], r[-1], k+1, retstep=True)
                t = 1/(2*mass*h*h)
                return linalg.eigvalsh_tridiagonal(potential(x[1:-1])+2*t,
                    np.full(k-2, -t), select="i", select_range=(0, 1))
            return (4*pair(1600)-pair(800))/3
        neutral, cation = zero_point(u+a/(2*mass)), zero_point(v+b/(2*mass))
        return np.array([(neutral[1]-neutral[0])*219474.6313632,
                         (cation[0]-neutral[0])*27.211386245981])

    rows = table["rows"]
    dense = [rows[0]]
    for previous, current in zip(rows, rows[1:]):
        dense.append(row_at((previous[0]+current[0])/2, n, ion))
        dense.append(current)
    p, d = 1836.152673426, 3670.482967655
    print(f"Electronic mesh {len(rows)} -> {len(dense)} (fixed nuclear grid)")
    for name, mu in (("H2", p/2), ("HD", p*d/(p+d)), ("D2", d/2)):
        diff = gaps(dense, mu)-gaps(rows, mu)
        print(f"{name}  gap change {diff[0]:+.8e} cm^-1, IE change {diff[1]:+.8e} eV")
        if abs(diff[0]) >= .01 or abs(diff[1]) >= 1e-5:
            raise ArithmeticError("Check electronic mesh convergence")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--write", action="store_true", help="Recompute and replace the JS table")
    group.add_argument("--check", action="store_true", help="Recompute selected geometries (default)")
    group.add_argument("--full", action="store_true", help="Recompute and compare all geometries")
    group.add_argument("--refine", action="store_true", help="Halve electronic mesh spacing for comparison")
    args = parser.parse_args()
    check_derivatives()
    print("Displaced-overlap and analytic derivative checks passed", flush=True)
    n, ion = GaussianSpace(neutral_basis()), GaussianSpace(ion_basis())
    meta = metadata(n, ion)
    print(meta, flush=True)
    xs = grid()
    if args.write:
        rows = []
        for i, r in enumerate(xs, start=1):
            rows.append(row_at(r, n, ion))
            if i % 50 == 0:
                print(f"Calculated {i}/{len(xs)} geometries", flush=True)
        save(meta, rows)
        np.testing.assert_array_equal(load()["rows"], rows)
        print(f"Wrote {OUTPUT.name} with {len(xs)} geometries")
        return
    table = load()
    np.testing.assert_array_equal(xs, np.array(table["rows"])[:, 0])
    np.testing.assert_allclose(meta["stages"], table["stages"], rtol=0, atol=2e-9)
    np.testing.assert_allclose(meta["ionPoint"], table["ionPoint"], rtol=0, atol=2e-10)
    if meta["r"] != table["r"] or meta["ionSize"] != table["ionSize"]:
        raise ValueError("Metadata mismatch")
    if args.refine:
        refine(table, n, ion)
        return
    keys = xs if args.full else [.3, .7, 1., 1.4, 2., 3., 5., 7., 10., 16.]
    for r in keys:
        actual = row_at(r, n, ion)
        stored = table["rows"][xs.index(r)]
        np.testing.assert_allclose(actual[:3], stored[:3], rtol=0, atol=2e-8)
        np.testing.assert_allclose(actual[3:], stored[3:], rtol=0, atol=2e-6)
    print(f"Verified {len(keys)} geometries, both electronic energies and mass corrections")


if __name__ == "__main__":
    main()
