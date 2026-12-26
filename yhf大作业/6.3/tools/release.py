"""Package the teaching project and verify a freshly unpacked copy (standard library only)."""
import argparse
import re
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ARCHIVE = ROOT / "XiweiLab-6.3.zip"
SOURCES = ["index.html", "portable.html", "README.md", "requirements.txt", "output/pdf/XiweiLab-6.3.pdf", "output/XiweiLab-6.3.md"]
PATTERNS = [
    "models/*.js", "ui/*.js", "ui/*.css", "tests/*.test.cjs",
    "examples/*.csv", "examples/results.json", "tools/*.py", "tools/*.cjs", "tools/report-template.html",
    "docs/*.md", "docs/report.html", "docs/*.png", "docs/figures/*.png"
]


def files():
    names = set(SOURCES)
    for pattern in PATTERNS:
        for file in ROOT.glob(pattern):
            if file.name == "error.png":
                continue
            if not file.is_file() or file.is_symlink() or not file.resolve().is_relative_to(ROOT):
                raise ValueError(f"Unexpected package path: {file}")
            names.add(file.relative_to(ROOT).as_posix())
    return sorted(names)


def verify_links(base, names):
    count = 0
    for name in names:
        if not name.endswith(".md"):
            continue
        page = base / name
        for ref in re.findall(r"\[[^]\r\n]*\]\(([^)\r\n]+)\)", page.read_text(encoding="utf-8")):
            if ref.startswith(("https:", "http:", "data:", "#")):
                continue
            file = (page.parent / ref.split("#", 1)[0]).resolve()
            if not file.is_file() or not file.is_relative_to(base):
                raise ValueError(f"Broken file reference in {name}: {ref}")
            count += 1
    return count


def run(args, directory):
    print(">", " ".join(args), flush=True)
    subprocess.run(args, cwd=directory, check=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true", help="verify without updating the archive")
    parser.add_argument("--browser", action="store_true", help="also exercise a separate copy of the single HTML file")
    parser.add_argument("--scipy", action="store_true", help="cross-check the electronic integrals and spectra using SciPy")
    args = parser.parse_args()
    paths = files()
    if not args.check:
        with zipfile.ZipFile(ARCHIVE, "w", zipfile.ZIP_DEFLATED, compresslevel=8) as output:
            for name in paths:
                output.write(ROOT / name, name)
    with tempfile.TemporaryDirectory(prefix="xiwei-unpack-") as temp:
        base = Path(temp).resolve()
        with zipfile.ZipFile(ARCHIVE) as archive:
            if archive.namelist() != paths or archive.testzip():
                raise ValueError("Archive manifest or CRC mismatch")
            for name in paths:
                entry = archive.read(name)
                if (ROOT / name).read_bytes() != entry:
                    raise ValueError(f"Source changed after packaging: {name}")
                target = base / name
                if not target.resolve().is_relative_to(base):
                    raise ValueError(name)
                target.parent.mkdir(exist_ok=True, parents=True)
                target.write_bytes(entry)
        links = verify_links(base, paths)
        print(f"Verified {len(paths)} archive entries, {links} local references.", flush=True)
        run(["node", "--test", "--test-reporter=dot"], base)
        run(["node", "tools/pack.cjs", "--check"], base)
        run(["node", "tools/report.cjs", "--check"], base)
        run(["node", "tools/replay.cjs"], base)
        run([sys.executable, "tools/independent.py"], base)
        if args.scipy:
            run([sys.executable, "tools/precision.py", "--check"], base)
            run([sys.executable, "tools/quantum_reference.py"], base)
        if args.browser:
            # Test portable mode with no CSS or JS sidecars beside the HTML file.
            alone = base / "independent"
            (alone / "tools").mkdir(parents=True)
            (alone / "portable.html").write_bytes((base / "portable.html").read_bytes())
            script = Path("tools/browser-check.cjs")
            (alone / script).write_bytes((base / script).read_bytes())
            run(["node", str(script), "--single"], alone)
    print(f"{ARCHIVE.name} verified. {ARCHIVE.stat().st_size:,} bytes.")


if __name__ == "__main__":
    main()
