"""Test tool: exports every CAD file under a folder and prints a table. Not used by the app.

    npm run corpus -- <root> [--limit N]

Each file is exported by export_model.py in its own interpreter process, so a crash or hang
affects only that file. Outputs go to test-results/corpus/<n>/, the table also to
test-results/corpus/report.json. Source files are only read.
"""

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.dirname(HERE)
EXPORT_SCRIPT = os.path.join(HERE, "export_model.py")
CORPUS_DIR = os.path.join(REPO_ROOT, "test-results", "corpus")

SKIP_DIRS = {"_archive", "node_modules", ".git", "part_viewer"}
CAD_EXTENSIONS = (".fcstd", ".step", ".stp")
TIMEOUT_S = 900


def usage():
    print("Usage: npm run corpus -- <root> [--limit N]", file=sys.stderr)
    return 2


def find_cad_files(root):
    found = []
    for folder, dirs, files in os.walk(root):
        dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS and not d.startswith(".export"))
        for name in sorted(files):
            if name.lower().endswith(CAD_EXTENSIONS):
                found.append(os.path.join(folder, name))
    return found


def slugify(text, fallback):
    slug = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return slug or fallback


def make_job(path, out, version):
    title = re.sub(r"[_-]", " ", os.path.splitext(os.path.basename(path))[0])
    norm = os.path.abspath(path).replace("\\", "/")
    st = os.stat(path)
    fingerprint = hashlib.sha256(("%s\n%s\n%d\n%d" % (version, norm, st.st_size, st.st_mtime_ns)).encode("utf-8")).hexdigest()
    hash8 = hashlib.sha256(norm.lower().encode("utf-8")).hexdigest()[:8]
    return {"id": "%s-%s" % (slugify(title, "model"), hash8), "title": title, "cad": norm, "fingerprint": fingerprint, "out": out}


def export_one(path, index, version):
    out = os.path.join(CORPUS_DIR, str(index))
    job = make_job(path, out, version)
    job_path = os.path.join(CORPUS_DIR, "_jobs", "%d.json" % index)
    with open(job_path, "w", encoding="utf-8") as f:
        json.dump(job, f, ensure_ascii=False)
    started = time.monotonic()
    row = {"status": "error", "parts": None, "triangles": None, "glb_bytes": None, "seconds": None, "warnings": [], "message": None}
    try:
        proc = subprocess.run(
            [sys.executable, EXPORT_SCRIPT, "--job", job_path],
            cwd=REPO_ROOT,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=TIMEOUT_S,
        )
    except subprocess.TimeoutExpired as e:
        row.update(status="timeout", message="no result after %d s" % TIMEOUT_S, seconds=round(time.monotonic() - started, 2))
        _write_log(index, e.stderr or b"")
        return row
    _write_log(index, proc.stderr)
    lines = [l for l in proc.stdout.decode("ascii", "replace").splitlines() if l.strip()]
    status = None
    if lines:
        try:
            status = json.loads(lines[-1])
        except ValueError:
            status = None
    if status is None:
        row.update(message="no status line (exit code %s)" % proc.returncode, seconds=round(time.monotonic() - started, 2))
        return row
    if status.get("status") == "ok":
        glb = os.path.join(out, "model.glb")
        row.update(
            status="ok",
            parts=status.get("parts"),
            triangles=status.get("triangles"),
            seconds=status.get("seconds"),
            warnings=status.get("warnings", []),
            glb_bytes=os.path.getsize(glb) if os.path.isfile(glb) else None,
        )
    else:
        row.update(message=status.get("message"), seconds=round(time.monotonic() - started, 2))
    return row


def _write_log(index, data):
    with open(os.path.join(CORPUS_DIR, "_logs", "%d.log" % index), "wb") as f:
        f.write(data)


def _fmt(value, spec="%s"):
    return "-" if value is None else spec % value


def print_table(rows):
    headers = ["#", "file", "status", "parts", "triangles", "GLB MB", "seconds", "warnings"]
    table = []
    for r in rows:
        table.append([
            str(r["n"]),
            r["file"],
            r["status"] if r["status"] == "ok" else "%s: %s" % (r["status"], r["message"]),
            _fmt(r["parts"], "%d"),
            _fmt(r["triangles"], "%d"),
            _fmt(None if r["glb_bytes"] is None else r["glb_bytes"] / 1e6, "%.2f"),
            _fmt(r["seconds"], "%.2f"),
            str(len(r["warnings"])),
        ])
    widths = [max(len(h), *(len(row[i]) for row in table)) if table else len(h) for i, h in enumerate(headers)]
    print("  ".join(h.ljust(w) for h, w in zip(headers, widths)))
    print("  ".join("-" * w for w in widths))
    for row in table:
        print("  ".join(c.ljust(w) for c, w in zip(row, widths)))


def main(argv):
    args = list(argv)
    limit = None
    if "--limit" in args:
        i = args.index("--limit")
        try:
            limit = int(args[i + 1])
        except (IndexError, ValueError):
            return usage()
        del args[i:i + 2]
    if len(args) != 1:
        return usage()
    root = os.path.abspath(args[0])
    if not os.path.isdir(root):
        print("Not a folder: %s" % args[0], file=sys.stderr)
        return 2

    with open(os.path.join(HERE, "version.json"), "r", encoding="utf-8-sig") as f:
        version = json.load(f)["exporter_version"]
    files = find_cad_files(root)
    if limit is not None:
        files = files[:limit]
    if os.path.isdir(CORPUS_DIR):
        shutil.rmtree(CORPUS_DIR)
    os.makedirs(os.path.join(CORPUS_DIR, "_jobs"))
    os.makedirs(os.path.join(CORPUS_DIR, "_logs"))

    rows = []
    for n, path in enumerate(files, 1):
        rel = os.path.relpath(path, root).replace("\\", "/")
        print("[%d/%d] %s" % (n, len(files), rel), file=sys.stderr, flush=True)
        row = export_one(path, n, version)
        row = dict(n=n, file=rel, **row)
        rows.append(row)

    with open(os.path.join(CORPUS_DIR, "report.json"), "w", encoding="utf-8") as f:
        json.dump({"root_name": os.path.basename(root), "files": rows}, f, ensure_ascii=False, indent=2)
    print_table(rows)
    ok = sum(1 for r in rows if r["status"] == "ok")
    print("%d of %d exported" % (ok, len(rows)))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
