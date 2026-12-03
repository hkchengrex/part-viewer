"""Exports one CAD file (FCStd or STEP) to model.json and model.glb for the part viewer.

    "<freecadPython>" exporter/export_model.py --job <job.json>
    "<freecadPython>" exporter/export_model.py --wait

With --wait the process loads FreeCAD first, then reads the path of one job file (UTF-8, one line)
from its standard input and exports it as with --job. It ends without output when the input closes
with no job. The server keeps one such process started ahead of the next export.

Contracts section 5. The last stdout line is one ASCII-only JSON status object; everything else
goes to stderr. Exit code 0 on success, 1 on failure. Nothing is written except model.json and
model.glb in the job's output folder, through temporary files and an atomic rename.
"""

import os
import sys

# FreeCAD's C++ console writes to file descriptor 1. Point that descriptor at stderr before FreeCAD
# is imported, and keep a private duplicate of the real stdout for the status line, so the status
# line is the only thing a caller ever reads on stdout.
_STATUS_FD = os.dup(1)
os.dup2(2, 1)
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
sys.stdout = sys.stderr

import json  # noqa: E402
import time  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

JOB_KEYS = ("id", "title", "cad", "fingerprint", "out")


def emit_status(status):
    line = json.dumps(status, ensure_ascii=True) + "\n"
    sys.stderr.flush()
    os.write(_STATUS_FD, line.encode("ascii"))


class NoJob(Exception):
    """--wait ended without a job."""


def wait_for_job_path():
    # Load everything the export imports while waiting, except the exporter's own modules (so a
    # change to them is picked up by the next export). A failure here is reported by the export.
    try:
        import concurrent.futures  # noqa: F401
        import itertools  # noqa: F401
        import struct  # noqa: F401
        import xml.parsers.expat  # noqa: F401
        import zipfile  # noqa: F401

        import numpy  # noqa: F401
        import FreeCAD  # noqa: F401
        import Part  # noqa: F401
        import MeshPart  # noqa: F401
    except Exception:
        pass
    line = sys.stdin.buffer.readline().decode("utf-8", errors="replace").strip()
    if not line:
        raise NoJob()
    return line


def read_job(argv):
    if argv == ["--wait"]:
        argv = ["--job", wait_for_job_path()]
    if len(argv) != 2 or argv[0] != "--job":
        raise UsageError("Usage: export_model.py --job <job.json> | --wait")
    try:
        with open(argv[1], "r", encoding="utf-8-sig") as f:
            job = json.load(f)
    except (OSError, ValueError) as e:
        raise UsageError("Could not read the job file: %s" % e.__class__.__name__)
    if not isinstance(job, dict):
        raise UsageError("The job file must hold a JSON object.")
    for key in JOB_KEYS:
        if not isinstance(job.get(key), str) or not job[key]:
            raise UsageError("The job file has no %s." % key)
    return job


class UsageError(Exception):
    pass


def _remove(path):
    try:
        os.remove(path)
    except FileNotFoundError:
        pass


def write_outputs(out_dir, glb_bytes, json_text):
    """Writes both files through .tmp files, then renames them into place. model.json goes last:
    a reader that finds the new model.json also finds the GLB it describes."""
    os.makedirs(out_dir, exist_ok=True)
    glb_path = os.path.join(out_dir, "model.glb")
    json_path = os.path.join(out_dir, "model.json")
    glb_tmp = glb_path + ".tmp"
    json_tmp = json_path + ".tmp"
    try:
        with open(glb_tmp, "wb") as f:
            f.write(glb_bytes)
            f.flush()
            os.fsync(f.fileno())
        with open(json_tmp, "w", encoding="utf-8", newline="\n") as f:
            f.write(json_text)
            f.flush()
            os.fsync(f.fileno())
        os.replace(glb_tmp, glb_path)
        os.replace(json_tmp, json_path)
    finally:
        _remove(glb_tmp)
        _remove(json_tmp)


def run(job):
    import cad
    import glb
    import model_json

    started = time.monotonic()
    version = model_json.exporter_version()
    cad_path = os.path.abspath(job["cad"])
    out_dir = os.path.abspath(job["out"])
    cad.log("exporting %s" % os.path.basename(cad_path))

    parts, warnings = cad.read_parts(cad_path)
    if not parts:
        detail = (" " + " ".join(warnings)) if warnings else ""
        raise cad.CadError("No shown object with a solid shape was found in %s.%s" % (os.path.basename(cad_path), detail))

    model = model_json.build_model(job, parts, warnings, version)
    glb_bytes = glb.build_glb([glb.GlbPart(p.name, p.positions, p.indices, p.lines) for p in parts])
    write_outputs(out_dir, glb_bytes, model_json.dumps(model))

    triangles = sum(e["triangles"] for e in model["parts"])
    seconds = round(time.monotonic() - started, 2)
    cad.log("%d parts, %d triangles, %d bytes, %.2f s" % (len(parts), triangles, len(glb_bytes), seconds))
    return {
        "status": "ok",
        "id": job["id"],
        "parts": len(parts),
        "triangles": triangles,
        "seconds": seconds,
        "warnings": warnings,
    }


def _message(e, job):
    text = str(e).strip() or e.__class__.__name__
    # Messages reach users through the server; they name files, never their folders.
    if job:
        for key in ("cad", "out"):
            path = os.path.abspath(job[key])
            for variant in (path, path.replace("\\", "/"), job[key]):
                text = text.replace(variant, os.path.basename(variant.rstrip("/\\")))
    return text


def main(argv):
    job = None
    try:
        job = read_job(argv)
        status = run(job)
    except NoJob:
        return 0
    except Exception as e:
        import traceback

        traceback.print_exc(file=sys.stderr)
        emit_status({"status": "error", "message": _message(e, job)})
        return 1
    emit_status(status)
    return 0


if __name__ == "__main__":
    _code = main(sys.argv[1:])
    # Leave at once. The outputs are on disk and the status line is written; an ordinary exit
    # spends its time unloading FreeCAD while the server waits for the process to end.
    try:
        sys.stderr.flush()
    except Exception:
        pass
    os._exit(_code)
