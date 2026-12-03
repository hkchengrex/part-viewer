"""The short way of reading a FreeCAD file (fcstd.py), the meshing accuracy rule and --wait.

The short way must give the parts the full document gives, and must decline every file whose
rules it does not know. Documents are built by the tests and saved under test-results/exporter/.
"""

import json
import math
import os
import subprocess
import sys
import unittest

import numpy as np

import FreeCAD
import helpers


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


def bounds(part):
    return [round(float(v), 3) for v in np.concatenate((part.positions.min(axis=0), part.positions.max(axis=0)))]


class SameAsFullDocumentTest(unittest.TestCase):
    def read_both(self, path):
        import cad
        import fcstd

        # The short way must take the file, not decline it.
        fcstd.read_shown_shapes(path, cad._NEVER_PARTS)
        fast, fast_warnings = cad.read_parts(path, fast=True)
        full, full_warnings = cad.read_parts(path, fast=False)
        self.assertEqual([(p.name, p.label) for p in fast], [(p.name, p.label) for p in full])
        self.assertEqual(fast_warnings, full_warnings)
        for a, b in zip(fast, full):
            self.assertEqual(bounds(a), bounds(b), a.name)
            self.assertAlmostEqual(len(a.indices), len(b.indices), delta=max(8, 0.02 * len(b.indices)), msg=a.name)
        return {p.name: p for p in fast}

    def test_nested_containers_bodies_and_hidden_objects(self):
        work = helpers.fresh_dir("fast_nested")
        doc = new_doc("pvFastNested")
        outer = doc.addObject("App::Part", "Outer")
        outer.Placement = FreeCAD.Placement(FreeCAD.Vector(100, 0, 0), FreeCAD.Rotation(FreeCAD.Vector(0, 0, 1), 90))
        inner = doc.addObject("App::Part", "Inner")
        inner.Placement = FreeCAD.Placement(FreeCAD.Vector(0, 50, 0), FreeCAD.Rotation(FreeCAD.Vector(1, 0, 0), 30))
        outer.addObject(inner)
        inner.addObject(box(doc, "Deep", base=(1, 2, 3)))
        folder = doc.addObject("App::DocumentObjectGroup", "Folder")
        folder.addObject(box(doc, "InFolder", base=(0, 0, 40)))
        hidden_folder = doc.addObject("App::DocumentObjectGroup", "HiddenFolder")
        hidden_folder.addObject(box(doc, "InHiddenFolder"))
        hidden_folder.Visibility = False
        box(doc, "Hidden", base=(0, 0, 80)).Visibility = False
        cylinder = doc.addObject("Part::Cylinder", "Round")
        cylinder.Placement.Base = FreeCAD.Vector(-40, 0, 0)

        body = doc.addObject("PartDesign::Body", "Body")
        body.Placement.Base = FreeCAD.Vector(0, -60, 0)
        outer.addObject(body)
        feature = body.newObject("PartDesign::AdditiveBox", "BodyBox")
        feature.Length, feature.Width, feature.Height = 5, 6, 7
        sketch = doc.addObject("Sketcher::SketchObject", "LooseSketch")
        sketch.Visibility = True
        doc.addObject("Spreadsheet::Sheet", "Sheet")
        path = os.path.join(work, "doc.FCStd")
        save_and_close(doc, path)

        parts = self.read_both(path)
        self.assertEqual(sorted(parts), ["Body", "Deep", "InFolder", "Round"])
        # Body: (0..5, 0..6, 0..7) moved by (0, -60, 0), then turned 90 degrees about z and moved by
        # (100, 0, 0): x' = 100 - y, y' = x.
        self.assertEqual(bounds(parts["Body"]), [154.0, 0.0, 0.0, 160.0, 5.0, 7.0])
        self.assertEqual(bounds(parts["InFolder"]), [0.0, 0.0, 40.0, 10.0, 10.0, 50.0])

    def test_non_ascii_label(self):
        work = helpers.fresh_dir("fast_label")
        doc = new_doc("pvFastLabel")
        box(doc, "Named").Label = "Deckel – groß & <rund>"
        path = os.path.join(work, "doc.FCStd")
        save_and_close(doc, path)
        parts = self.read_both(path)
        self.assertEqual(parts["Named"].label, "Deckel – groß & <rund>")

    def test_sample_models(self):
        # The samples in examples/: only that both ways of reading agree on them.
        import glob

        samples = sorted(glob.glob(os.path.join(helpers.REPO_ROOT, "examples", "*", "*.FCStd")))
        self.assertGreater(len(samples), 0)
        for path in samples:
            with self.subTest(sample=os.path.basename(path)):
                self.assertGreater(len(self.read_both(path)), 0)


class DeclinedTest(unittest.TestCase):
    def assert_declined(self, path, word):
        import cad
        import fcstd

        with self.assertRaises(fcstd.NotPlain) as raised:
            fcstd.read_shown_shapes(path, cad._NEVER_PARTS)
        self.assertIn(word, str(raised.exception))

    def test_link(self):
        work = helpers.fresh_dir("fast_declined_link")
        doc = new_doc("pvFastLink")
        target = box(doc, "Target")
        link = doc.addObject("App::Link", "Link")
        link.LinkedObject = target
        link.Placement.Base = FreeCAD.Vector(50, 0, 0)
        path = os.path.join(work, "doc.FCStd")
        save_and_close(doc, path)
        self.assert_declined(path, "link")

        import cad

        # The export still works, through the full document.
        parts, _warnings = cad.read_parts(path)
        self.assertEqual(sorted(p.name for p in parts), ["Link", "Target"])

    def test_link_group(self):
        work = helpers.fresh_dir("fast_declined_linkgroup")
        doc = new_doc("pvFastLinkGroup")
        group = doc.addObject("App::LinkGroup", "LG")
        group.ElementList = [box(doc, "Inside")]
        path = os.path.join(work, "doc.FCStd")
        save_and_close(doc, path)
        self.assert_declined(path, "link")

    def test_not_an_archive(self):
        work = helpers.fresh_dir("fast_declined_text")
        path = os.path.join(work, "broken.FCStd")
        with open(path, "w", encoding="utf-8") as f:
            f.write("not a zip archive")
        self.assert_declined(path, "archive")


class AccuracyTest(unittest.TestCase):
    def radial_error(self, positions, radius):
        r = np.hypot(positions[:, 0].astype(np.float64), positions[:, 1].astype(np.float64))
        # Vertices lie on the cylinder; the largest gap is at the middle of a chord.
        ring = positions[np.isclose(positions[:, 2], 0.0) & np.isclose(r, radius, atol=1e-3)]
        segments = len(ring)
        return segments, radius * (1 - math.cos(math.pi / segments))

    def test_surfaces_stay_within_the_accuracy(self):
        import Part
        import cad

        for radius in (0.5, 2.0, 10.0, 40.0):
            positions, _indices, _lines = cad.mesh_shape(Part.makeCylinder(radius, 5))
            segments, gap = self.radial_error(positions, radius)
            self.assertLessEqual(gap, cad.ACCURACY_MM * 1.05, "radius %s: %d segments" % (radius, segments))

    def test_larger_curves_get_more_segments(self):
        import Part
        import cad

        counts = [self.radial_error(cad.mesh_shape(Part.makeCylinder(r, 5))[0], r)[0] for r in (0.1, 1.0, 10.0, 40.0)]
        self.assertEqual(counts, sorted(counts))
        self.assertGreater(counts[-1], 2 * counts[1])
        # The smallest feature still gets a round outline, without the segments of a large one.
        self.assertGreaterEqual(counts[0], 24)
        self.assertLess(counts[0], 48)

    def test_large_parts_scale_the_accuracy(self):
        import Part
        import cad

        self.assertEqual(cad.accuracy_for(Part.makeBox(100, 100, 100)), cad.ACCURACY_MM)
        self.assertAlmostEqual(cad.accuracy_for(Part.makeBox(3000, 4000, 0.001)), 0.1, places=6)

    def test_edges_lie_on_the_mesh(self):
        import Part
        import cad

        positions, _indices, lines = cad.mesh_shape(Part.makeCylinder(5, 10).fuse(Part.makeBox(20, 2, 2)))
        vertices = {tuple(p) for p in positions.tolist()}
        self.assertTrue(all(tuple(p) in vertices for p in lines.tolist()))


class WaitTest(unittest.TestCase):
    def start(self):
        return subprocess.Popen(
            [sys.executable, helpers.EXPORT_SCRIPT, "--wait"],
            cwd=helpers.REPO_ROOT,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )

    def test_exports_the_job_named_on_standard_input(self):
        work = helpers.fresh_dir("wait_job")
        doc = new_doc("pvWait")
        box(doc, "Box")
        cad_path = os.path.join(work, "doc.FCStd")
        save_and_close(doc, cad_path)
        out = os.path.join(work, "out ä")
        job = {"id": "wait-model-00000000", "title": "wait", "cad": cad_path, "fingerprint": helpers.FAKE_FINGERPRINT, "out": out}
        job_path = os.path.join(work, "job ä.json")
        with open(job_path, "w", encoding="utf-8") as f:
            json.dump(job, f, ensure_ascii=False)

        proc = self.start()
        stdout, stderr = proc.communicate((job_path + "\n").encode("utf-8"), timeout=300)
        self.assertEqual(proc.returncode, 0, stderr.decode("utf-8", "replace")[-2000:])
        status = json.loads(stdout.decode("ascii").strip().splitlines()[-1])
        self.assertEqual((status["status"], status["id"], status["parts"]), ("ok", job["id"], 1))
        helpers.validate_model(self, out)

    def test_ends_quietly_without_a_job(self):
        proc = self.start()
        stdout, _stderr = proc.communicate(b"", timeout=300)
        self.assertEqual(proc.returncode, 0)
        self.assertEqual(stdout, b"")


if __name__ == "__main__":
    unittest.main()
