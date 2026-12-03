"""Shared helpers for the exporter tests.

Tests build the documents they need and save them under test-results/exporter/<test>/; exports go
to fresh folders there too.
"""

import json
import os
import shutil
import subprocess
import sys
import unittest
import zipfile

import FreeCAD  # noqa: F401  (importing it puts FreeCAD's modules, such as Part, on sys.path)

HERE = os.path.dirname(os.path.abspath(__file__))
EXPORTER_DIR = os.path.dirname(HERE)
REPO_ROOT = os.path.dirname(EXPORTER_DIR)
EXPORT_SCRIPT = os.path.join(EXPORTER_DIR, "export_model.py")
RESULTS_DIR = os.path.join(REPO_ROOT, "test-results", "exporter")

FAKE_FINGERPRINT = "ab" * 32
STATUS_OK_KEYS = {"status", "id", "parts", "triangles", "seconds", "warnings"}


def new_doc(name):
    return FreeCAD.newDocument(name, hidden=True, temp=False)


def save_and_close(doc, path):
    doc.recompute()
    doc.saveAs(path)
    FreeCAD.closeDocument(doc.Name)


def box(doc, name, length=10, base=(0, 0, 0)):
    b = doc.addObject("Part::Box", name)
    b.Length = length
    b.Placement.Base = FreeCAD.Vector(*base)
    return b


def fresh_dir(*names):
    path = os.path.join(RESULTS_DIR, *names)
    if os.path.exists(path):
        shutil.rmtree(path)
    os.makedirs(path)
    return path


class ExportRun:
    def __init__(self, code, stdout, stderr, out, job):
        self.code = code
        self.stdout = stdout
        self.stderr = stderr
        self.out = out
        self.job = job
        lines = [l for l in stdout.splitlines() if l.strip()]
        self.last_line = lines[-1] if lines else ""
        self.status = json.loads(self.last_line) if self.last_line else None

    def model(self):
        with open(os.path.join(self.out, "model.json"), "r", encoding="utf-8") as f:
            return json.load(f)

    def model_text(self):
        with open(os.path.join(self.out, "model.json"), "rb") as f:
            return f.read().decode("utf-8")

    def part_ids(self):
        return [p["id"] for p in self.model()["parts"]]


def run_export(cad_path, out_dir, job_id="test-model-00000000", title="test model", fingerprint=FAKE_FINGERPRINT):
    """Runs the exporter CLI in its own interpreter, exactly as the server does."""
    job = {"id": job_id, "title": title, "cad": cad_path, "fingerprint": fingerprint, "out": out_dir}
    job_dir = os.path.join(RESULTS_DIR, "_jobs")
    os.makedirs(job_dir, exist_ok=True)
    job_path = os.path.join(job_dir, "%s.json" % os.path.basename(out_dir.rstrip("/\\")))
    with open(job_path, "w", encoding="utf-8") as f:
        json.dump(job, f, ensure_ascii=False)
    proc = subprocess.run(
        [sys.executable, EXPORT_SCRIPT, "--job", job_path],
        cwd=REPO_ROOT,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=900,
    )
    return ExportRun(proc.returncode, proc.stdout.decode("ascii", errors="strict"), proc.stderr.decode("utf-8", "replace"), out_dir, job)


def find_node():
    found = shutil.which("node")
    if found:
        return found
    for candidate in ("C:/Program Files/nodejs/node.exe",):
        if os.path.isfile(candidate):
            return candidate
    return None


def validate_model(test, out_dir):
    """Runs the kit's `npm run validate-model -- <dir>` check (scripts/validate-model.ts)."""
    node = find_node()
    test.assertIsNotNone(node, "Node.js was not found; it is needed to run scripts/validate-model.ts")
    tsx = os.path.join(REPO_ROOT, "node_modules", "tsx", "dist", "cli.mjs")
    test.assertTrue(os.path.isfile(tsx), "node_modules is missing; run npm ci")
    proc = subprocess.run(
        [node, tsx, os.path.join("scripts", "validate-model.ts"), out_dir],
        cwd=REPO_ROOT,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        timeout=600,
    )
    output = proc.stdout.decode("utf-8", "replace")
    test.assertEqual(proc.returncode, 0, "validate-model failed:\n" + output)
    return output


def assert_status_line(test, run):
    """The last stdout line is one ASCII JSON object with the contract's fields."""
    test.assertTrue(run.last_line, "no status line on stdout")
    run.last_line.encode("ascii")
    test.assertEqual(run.stdout.strip().splitlines()[-1], run.last_line)
    status = json.loads(run.last_line)
    if status["status"] == "ok":
        test.assertEqual(set(status), STATUS_OK_KEYS)
        test.assertEqual(status["id"], run.job["id"])
        test.assertIsInstance(status["parts"], int)
        test.assertIsInstance(status["triangles"], int)
        test.assertIsInstance(status["seconds"], (int, float))
        test.assertIsInstance(status["warnings"], list)
    else:
        test.assertEqual(status["status"], "error")
        test.assertEqual(set(status), {"status", "message"})
        test.assertIsInstance(status["message"], str)
    return status


def copy_with_visibility(src, dst, object_name, visible):
    """Copies an FCStd archive, setting one object's App-level Visibility in Document.xml.
    The archive is rewritten member by member; FreeCAD's save is never used."""
    with zipfile.ZipFile(src) as zin:
        xml = zin.read("Document.xml").decode("utf-8")
        start = xml.index("<ObjectData")
        obj = xml.index('<Object name="%s"' % object_name, start)
        prop = xml.index('<Property name="Visibility"', obj)
        end = xml.index("</Object>", obj)
        if prop > end:
            raise ValueError("%s has no Visibility property" % object_name)
        value = xml.index("<Bool value=", prop)
        close = xml.index("/>", value)
        xml = xml[:value] + '<Bool value="%s"' % ("true" if visible else "false") + xml[close:]
        with zipfile.ZipFile(dst, "w", zipfile.ZIP_DEFLATED) as zout:
            for info in zin.infolist():
                data = xml.encode("utf-8") if info.filename == "Document.xml" else zin.read(info.filename)
                zout.writestr(info, data)


def open_readonly(path):
    """Opens a FreeCAD document in this process for comparison. Never recomputed or saved."""
    import FreeCAD

    return FreeCAD.openDocument(path, True)


def close(doc):
    import FreeCAD

    FreeCAD.closeDocument(doc.Name)


def box_close(test, a, b, tol, what):
    for k in range(3):
        test.assertAlmostEqual(a["min"][k], b["min"][k], delta=tol, msg="%s min[%d]: %s vs %s" % (what, k, a, b))
        test.assertAlmostEqual(a["max"][k], b["max"][k], delta=tol, msg="%s max[%d]: %s vs %s" % (what, k, a, b))


def freecad_box(bb):
    return {"min": [bb.XMin, bb.YMin, bb.ZMin], "max": [bb.XMax, bb.YMax, bb.ZMax]}
