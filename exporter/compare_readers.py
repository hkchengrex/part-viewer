"""Test tool: checks that the short way of reading a FreeCAD file gives what the full way gives.

    npm run compare-readers -- <root> [--start N] [--limit N] [--all]

For every .FCStd file under the folder, the parts are read twice: straight from the archive
(fcstd.py) and through FreeCAD's document. The part names, labels, warnings and meshes must be
the same. Files the short way declines are listed with its reason. One line per file goes to
test-results/compare/report.jsonl as it is produced. Source files are only read. Not used by the
app. --all includes folders named _archive.
"""

import json
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.dirname(HERE)
OUT_DIR = os.path.join(REPO_ROOT, "test-results", "compare")
SKIP_DIRS = {"node_modules", ".git", "part_viewer"}


def find_files(root, include_archive):
    found = []
    for folder, dirs, files in os.walk(root):
        dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS and (include_archive or d != "_archive"))
        for name in sorted(files):
            if name.lower().endswith(".fcstd"):
                found.append(os.path.join(folder, name))
    return found


def _area_and_centre(np, part):
    """Surface area and the centre of the surface: the same for two meshes of one shape, however
    their vertices are spread."""
    p = part.positions.astype(np.float64)
    t = part.indices.astype(np.int64)
    areas = np.linalg.norm(np.cross(p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]]), axis=1) / 2
    total = float(areas.sum())
    centres = (p[t[:, 0]] + p[t[:, 1]] + p[t[:, 2]]) / 3
    return total, (centres * areas[:, None]).sum(axis=0) / max(total, 1e-12)


def compare_parts(np, fast, full):
    """Differences between two part lists as short texts; empty when they agree."""
    problems = []
    names_fast = [(p.name, p.label) for p in fast]
    names_full = [(p.name, p.label) for p in full]
    if names_fast != names_full:
        only_fast = [n for n in names_fast if n not in names_full]
        only_full = [n for n in names_full if n not in names_fast]
        problems.append("parts differ: only short way %s, only full way %s" % (only_fast[:5], only_full[:5]))
        return problems
    for a, b in zip(fast, full):
        # The two ways build the same placement with different rounding in the last digit, and the
        # mesher orders its vertices by coordinate. So the meshes are compared as sets of points; a
        # few triangles more or less on the same surface is the same part.
        area_a, centre_a = _area_and_centre(np, a)
        area_b, centre_b = _area_and_centre(np, b)
        gap = max(
            float(np.abs(a.positions.min(axis=0) - b.positions.min(axis=0)).max()),
            float(np.abs(a.positions.max(axis=0) - b.positions.max(axis=0)).max()),
            float(np.abs(centre_a - centre_b).max()),
        )
        if gap > 0.01:
            problems.append("%s: placed %.4f mm apart" % (a.name, gap))
            continue
        if a.positions.shape == b.positions.shape:
            pa = a.positions[np.lexsort(np.round(a.positions, 3).T)]
            pb = b.positions[np.lexsort(np.round(b.positions, 3).T)]
            # Rounding can still swap two neighbours in the order; then the far-apart check decides.
            moved = float(np.median(np.abs(pa - pb).max(axis=1)))
            if moved > 1e-3:
                problems.append("%s: vertices differ (median %.5f mm)" % (a.name, moved))
        elif abs(len(a.indices) - len(b.indices)) > max(8, 0.02 * len(b.indices)):
            problems.append("%s: %d and %d triangles" % (a.name, len(a.indices), len(b.indices)))
        if abs(area_a - area_b) > 1e-3 * max(area_b, 1.0):
            problems.append("%s: surface %.3f and %.3f mm2" % (a.name, area_a, area_b))
        lines_a = 0 if a.lines is None else len(a.lines)
        lines_b = 0 if b.lines is None else len(b.lines)
        if abs(lines_a - lines_b) > max(8, 0.02 * lines_b):
            problems.append("%s: %d and %d edge points" % (a.name, lines_a, lines_b))
    return problems


def main(argv):
    args = list(argv)
    options = {"--start": 1, "--limit": None}
    for flag in list(options):
        if flag in args:
            i = args.index(flag)
            try:
                options[flag] = int(args[i + 1])
            except (IndexError, ValueError):
                print(__doc__, file=sys.stderr)
                return 2
            del args[i:i + 2]
    include_archive = "--all" in args
    args = [a for a in args if a != "--all"]
    if len(args) != 1 or not os.path.isdir(args[0]):
        print(__doc__, file=sys.stderr)
        return 2
    root = os.path.abspath(args[0])

    sys.path.insert(0, HERE)
    import numpy as np
    import cad
    import fcstd

    files = find_files(root, include_archive)
    os.makedirs(OUT_DIR, exist_ok=True)
    start = options["--start"]
    end = len(files) if options["--limit"] is None else min(len(files), start - 1 + options["--limit"])
    counts = {"same": 0, "declined": 0, "different": 0, "failed": 0}
    with open(os.path.join(OUT_DIR, "report.jsonl"), "a" if start > 1 else "w", encoding="utf-8") as report:
        for n in range(start, end + 1):
            path = files[n - 1]
            rel = os.path.relpath(path, root).replace("\\", "/")
            row = {"n": n, "file": rel}
            try:
                declined = None
                try:
                    fcstd.read_shown_shapes(path, cad._NEVER_PARTS)
                except fcstd.NotPlain as e:
                    declined = str(e)
                t0 = time.perf_counter()
                fast, fast_warnings = cad.read_parts(path, fast=True)
                t1 = time.perf_counter()
                full, full_warnings = cad.read_parts(path, fast=False)
                t2 = time.perf_counter()
                row.update(parts=len(full), short_s=round(t1 - t0, 2), full_s=round(t2 - t1, 2))
                if declined is not None:
                    row.update(result="declined", reason=declined)
                else:
                    problems = compare_parts(np, fast, full)
                    if fast_warnings != full_warnings:
                        problems.append("warnings differ: %s and %s" % (fast_warnings[:3], full_warnings[:3]))
                    row.update(result="different" if problems else "same", problems=problems)
            except Exception as e:
                row.update(result="failed", reason="%s: %s" % (e.__class__.__name__, e))
            counts[row["result"]] += 1
            report.write(json.dumps(row, ensure_ascii=False) + "\n")
            report.flush()
            detail = row.get("reason") or "; ".join(row.get("problems", []))
            print("[%d/%d] %s  %s  %s" % (n, len(files), row["result"], rel, detail), flush=True)
    print("same %(same)d, declined by the short way %(declined)d, different %(different)d, failed %(failed)d" % counts)
    return 1 if counts["different"] else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
