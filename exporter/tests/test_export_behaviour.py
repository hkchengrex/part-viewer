"""Visibility, links, STEP, read-only behaviour and failures, on documents the tests build."""

import filecmp
import json
import os
import shutil
import subprocess
import sys
import unittest

import helpers


def snapshot(folder):
    """Size and mtime (ns) of every file under `folder`."""
    out = {}
    for root, _dirs, files in os.walk(folder):
        for name in files:
            path = os.path.join(root, name)
            st = os.stat(path)
            out[os.path.relpath(path, folder)] = (st.st_size, st.st_mtime_ns)
    return out


def three_boxes(work, name="doc.FCStd"):
    """A saved document with three boxes side by side: First, Second, Third."""
    doc = helpers.new_doc("pvBehaviour")
    for i, box_name in enumerate(("First", "Second", "Third")):
        helpers.box(doc, box_name, base=(20 * i, 0, 0))
    path = os.path.join(work, name)
    helpers.save_and_close(doc, path)
    return path


class VisibilityCopyTest(unittest.TestCase):
    def test_hidden_object_is_dropped(self):
        work = helpers.fresh_dir("visibility_copy")
        source = three_boxes(work)
        # Hidden by editing the saved file, as a document last saved with the object hidden would be.
        copy = os.path.join(work, "second_hidden.FCStd")
        helpers.copy_with_visibility(source, copy, "Second", False)
        out = os.path.join(work, "out")
        run = helpers.run_export(copy, out)
        helpers.assert_status_line(self, run)
        self.assertEqual(run.code, 0, run.stderr[-2000:])
        self.assertEqual(run.part_ids(), ["First", "Third"])
        helpers.validate_model(self, out)


class LinkTest(unittest.TestCase):
    def test_link_is_one_part_in_place(self):
        import FreeCAD

        work = helpers.fresh_dir("link")
        doc = helpers.new_doc("pvLink")
        target = helpers.box(doc, "Target")
        target.Visibility = False
        link = doc.addObject("App::Link", "Copy")
        link.LinkedObject = target
        link.Placement.Base = FreeCAD.Vector(50, 0, 0)
        path = os.path.join(work, "doc.FCStd")
        helpers.save_and_close(doc, path)

        out = os.path.join(work, "out")
        run = helpers.run_export(path, out)
        helpers.assert_status_line(self, run)
        self.assertEqual(run.code, 0, run.stderr[-2000:])
        parts = {p["id"]: p for p in run.model()["parts"]}
        # The hidden target is not a part; the link is one, where FreeCAD places it.
        self.assertEqual(sorted(parts), ["Copy"])
        helpers.box_close(self, parts["Copy"]["bbox"], {"min": [50, 0, 0], "max": [60, 10, 10]}, 0.06, "Copy")
        helpers.validate_model(self, out)


class StepTest(unittest.TestCase):
    def test_step_export(self):
        import FreeCAD
        import Part

        work = helpers.fresh_dir("step")
        source = os.path.join(work, "source")
        os.makedirs(source)
        path = os.path.join(source, "two_solids.step")
        Part.makeCompound([Part.makeBox(10, 10, 10), Part.makeCylinder(4, 12, FreeCAD.Vector(30, 0, 0))]).exportStep(path)
        before = snapshot(source)
        out = os.path.join(work, "out")
        run = helpers.run_export(path, out)
        helpers.assert_status_line(self, run)
        self.assertEqual(run.code, 0, run.stderr[-2000:])
        self.assertGreaterEqual(len(run.model()["parts"]), 1)
        bbox = run.model()["bbox"]
        self.assertAlmostEqual(bbox["max"][0] - bbox["min"][0], 34, delta=0.06)
        helpers.validate_model(self, out)
        self.assertEqual(snapshot(source), before)


class ReadOnlyTest(unittest.TestCase):
    def test_source_folder_untouched(self):
        work = helpers.fresh_dir("read_only")
        folder = os.path.join(work, "source")
        os.makedirs(folder)
        source = three_boxes(folder)
        before = snapshot(folder)
        out = os.path.join(work, "out")
        run = helpers.run_export(source, out)
        helpers.assert_status_line(self, run)
        self.assertEqual(run.code, 0, run.stderr[-2000:])
        after = snapshot(folder)
        self.assertEqual(sorted(after), sorted(before), "files appeared or disappeared beside the source")
        self.assertEqual(after, before, "a file beside the source changed")


class FailureTest(unittest.TestCase):
    def test_missing_file(self):
        work = helpers.fresh_dir("failure_missing")
        out = os.path.join(work, "out")
        run = helpers.run_export(os.path.join(work, "does_not_exist.FCStd"), out)
        self.assertEqual(run.code, 1)
        status = helpers.assert_status_line(self, run)
        self.assertEqual(status["status"], "error")
        self.assertIn("does_not_exist.FCStd", status["message"])
        self.assertNotIn(work, status["message"])
        self.assertNotIn(work.replace("\\", "/"), status["message"])
        self.assertFalse(os.path.exists(out) and os.listdir(out), "files were written for a failed export")

    def test_good_output_survives(self):
        work = helpers.fresh_dir("failure_keeps_good")
        out = os.path.join(work, "out")
        os.makedirs(out)
        keep = os.path.join(work, "keep")
        os.makedirs(keep)
        # A committed fixture stands in for an earlier good export, so this test never skips.
        good = os.path.join(helpers.REPO_ROOT, "fixtures", "fixture-two-boxes")
        for name in ("model.json", "model.glb"):
            shutil.copy2(os.path.join(good, name), os.path.join(out, name))
            shutil.copy2(os.path.join(good, name), os.path.join(keep, name))

        run = helpers.run_export(os.path.join(work, "missing.FCStd"), out)
        self.assertEqual(run.code, 1)
        self.assertEqual(helpers.assert_status_line(self, run)["status"], "error")
        self.assertEqual(sorted(os.listdir(out)), ["model.glb", "model.json"])
        for name in ("model.json", "model.glb"):
            self.assertTrue(filecmp.cmp(os.path.join(out, name), os.path.join(keep, name), shallow=False))

    def test_no_parts_is_an_error(self):
        work = helpers.fresh_dir("failure_no_parts")
        doc = helpers.new_doc("pvAllHidden")
        for name in ("First", "Second"):
            helpers.box(doc, name).Visibility = False
        path = os.path.join(work, "all_hidden.FCStd")
        helpers.save_and_close(doc, path)
        out = os.path.join(work, "out")
        run = helpers.run_export(path, out)
        self.assertEqual(run.code, 1)
        status = helpers.assert_status_line(self, run)
        self.assertIn("No shown object", status["message"])
        self.assertFalse(os.path.exists(out) and os.listdir(out))

    def test_bad_job(self):
        work = helpers.fresh_dir("failure_bad_job")
        job = os.path.join(work, "job.json")
        with open(job, "w", encoding="utf-8") as f:
            f.write('{"id": "x"}')
        proc = subprocess.run([sys.executable, helpers.EXPORT_SCRIPT, "--job", job], stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=300)
        self.assertEqual(proc.returncode, 1)
        line = proc.stdout.decode("ascii").strip().splitlines()[-1]
        self.assertEqual(json.loads(line)["status"], "error")


if __name__ == "__main__":
    unittest.main()
