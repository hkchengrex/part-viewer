"""What an export writes, on one mixed document built here: a PartDesign body that is moved and
turned, with a visible feature inside; plain shapes; a hidden object; a label that is not ASCII."""

import json
import os
import re
import unittest
import zipfile

import FreeCAD
import helpers

TOL_BBOX = 0.06
LABEL = "Deckel – groß"

_run = None


def mixed_export(test):
    """Builds and exports the mixed document once per test run."""
    global _run
    if _run is None:
        work = helpers.fresh_dir("output")
        doc = helpers.new_doc("pvOutput")
        body = doc.addObject("PartDesign::Body", "Bracket")
        body.Placement = FreeCAD.Placement(FreeCAD.Vector(40, 10, 5), FreeCAD.Rotation(FreeCAD.Vector(0, 0, 1), 90))
        block = body.newObject("PartDesign::AdditiveBox", "Block")
        block.Length, block.Width, block.Height = 20, 8, 6
        block.Visibility = True
        helpers.box(doc, "Plate", length=30)
        helpers.box(doc, "Cover", base=(0, 0, 20)).Label = LABEL
        cylinder = doc.addObject("Part::Cylinder", "Post")
        cylinder.Placement.Base = FreeCAD.Vector(-20, 0, 0)
        helpers.box(doc, "Spare", base=(0, 40, 0)).Visibility = False
        path = os.path.join(work, "mixed.FCStd")
        helpers.save_and_close(doc, path)
        _run = (path, helpers.run_export(path, os.path.join(work, "out"), job_id="mixed-12345678", title="mixed"))
    path, run = _run
    helpers.assert_status_line(test, run)
    test.assertEqual(run.code, 0, "export failed: %s\n%s" % (run.last_line, run.stderr[-2000:]))
    return path, run


class PartsTest(unittest.TestCase):
    def test_shown_objects_are_the_parts(self):
        _path, run = mixed_export(self)
        self.assertEqual(sorted(run.part_ids()), ["Bracket", "Cover", "Plate", "Post"])

    def test_a_body_is_one_part_and_its_features_are_not(self):
        path, run = mixed_export(self)
        doc = helpers.open_readonly(path)
        try:
            features = doc.getObject("Bracket").Group
            # The check means something only if a feature is itself shown.
            self.assertTrue(any(f.Visibility for f in features))
            for feature in features:
                self.assertNotIn(feature.Name, run.part_ids())
        finally:
            helpers.close(doc)

    def test_parts_are_where_freecad_places_them(self):
        path, run = mixed_export(self)
        doc = helpers.open_readonly(path)
        try:
            self.assertFalse(doc.getObject("Bracket").Placement.isIdentity())
            for part in run.model()["parts"]:
                obj = doc.getObject(part["id"])
                shape = obj.Shape.copy()
                shape.Placement = obj.getGlobalPlacement()
                helpers.box_close(self, part["bbox"], helpers.freecad_box(shape.BoundBox), TOL_BBOX, part["id"])
        finally:
            helpers.close(doc)
        # 20 x 8 x 6 turned a quarter about z, then moved to (40, 10, 5).
        bracket = {p["id"]: p for p in run.model()["parts"]}["Bracket"]["bbox"]
        helpers.box_close(self, bracket, {"min": [32, 10, 5], "max": [40, 30, 11]}, TOL_BBOX, "Bracket")

    def test_visibility_comes_from_the_document_alone(self):
        # A document saved without the FreeCAD window has no GuiDocument.xml.
        path, run = mixed_export(self)
        with zipfile.ZipFile(path) as z:
            self.assertNotIn("GuiDocument.xml", z.namelist())
        self.assertNotIn("Spare", run.part_ids())

    def test_label_that_is_not_ascii(self):
        _path, run = mixed_export(self)
        raw = open(os.path.join(run.out, "model.json"), "rb").read()
        model = json.loads(raw.decode("utf-8"))  # strict: raises on invalid UTF-8
        labels = {p["id"]: p["label"] for p in model["parts"]}
        self.assertEqual(labels["Cover"], LABEL)
        self.assertIn(LABEL.encode("utf-8"), raw)
        # The status line stays ASCII whatever the labels hold.
        run.last_line.encode("ascii")
        json.loads(run.last_line)


class OutputTest(unittest.TestCase):
    def test_validate_model(self):
        _path, run = mixed_export(self)
        helpers.validate_model(self, run.out)

    def test_no_absolute_paths(self):
        _path, run = mixed_export(self)
        home = os.path.expanduser("~")
        text = run.model_text()
        self.assertIsNone(re.search(r"[A-Za-z]:[\\/]", text), "drive letter in model.json")
        self.assertIsNone(re.search(r"[A-Za-z]:\\\\", text), "escaped drive path in model.json")
        for needle in (home, home.replace("\\", "/"), home.replace("\\", "\\\\"), "Users/", "Users\\\\"):
            self.assertNotIn(needle, text)

    def test_job_fields(self):
        _path, run = mixed_export(self)
        version = json.load(open(os.path.join(helpers.EXPORTER_DIR, "version.json"), encoding="utf-8"))["exporter_version"]
        model = run.model()
        self.assertEqual(model["id"], run.job["id"])
        self.assertEqual(model["title"], run.job["title"])
        self.assertEqual(model["fingerprint"], run.job["fingerprint"])
        self.assertEqual(model["exporter_version"], version)
        self.assertEqual(model["kind"], "cad")
        self.assertIsNone(model["assembly"])
        self.assertEqual(run.status["parts"], len(model["parts"]))
        self.assertEqual(run.status["triangles"], sum(p["triangles"] for p in model["parts"]))

    def test_only_two_files_written(self):
        _path, run = mixed_export(self)
        self.assertEqual(sorted(os.listdir(run.out)), ["model.glb", "model.json"])

    def test_edges_present(self):
        _path, run = mixed_export(self)
        self.assertTrue(all(p["has_edges"] for p in run.model()["parts"]))


if __name__ == "__main__":
    unittest.main()
