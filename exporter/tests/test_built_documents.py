"""Part selection and placement on small documents built by the tests themselves: links to other
documents, links that come before their target, App::LinkGroup, and geometry too far away for
float32. Each test saves its documents under test-results/exporter/<test>/ and exports them."""

import os
import unittest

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


def bb(xmin, ymin, zmin, xmax, ymax, zmax):
    return {"min": [xmin, ymin, zmin], "max": [xmax, ymax, zmax]}


class BuiltDocumentTest(unittest.TestCase):
    def export(self, cad, work):
        out = os.path.join(work, "out")
        run = helpers.run_export(cad, out)
        helpers.assert_status_line(self, run)
        self.assertEqual(run.code, 0, run.last_line + "\n" + run.stderr[-2000:])
        helpers.validate_model(self, out)
        return run

    def parts(self, run):
        return {p["id"]: p for p in run.model()["parts"]}


class ExternalLinkTest(BuiltDocumentTest):
    """A link forwards its target's Group, which may hold objects of another document with the
    same names as objects here. The link must not become their container."""

    def test_hidden_link_to_external_part_does_not_hide_same_named_object(self):
        work = helpers.fresh_dir("built_xlink_part")
        ext = new_doc("pvExtAsm")
        asm = ext.addObject("App::Part", "Asm")
        asm.addObject(box(ext, "Box"))
        save_and_close(ext, os.path.join(work, "ext.FCStd"))

        for shown in (False, True):
            ext = FreeCAD.openDocument(os.path.join(work, "ext.FCStd"))
            main = new_doc("pvMainAsm")
            main.saveAs(os.path.join(work, "main_%s.FCStd" % shown))
            box(main, "Box", length=5)
            link = main.addObject("App::Link", "L")
            link.LinkedObject = ext.getObject("Asm")
            link.Placement.Base = FreeCAD.Vector(50, 0, 0)
            link.Visibility = shown
            save_and_close(main, os.path.join(work, "main_%s.FCStd" % shown))
            FreeCAD.closeDocument(ext.Name)

            run = self.export(os.path.join(work, "main_%s.FCStd" % shown), os.path.join(work, str(shown)))
            parts = self.parts(run)
            self.assertEqual(list(parts), ["Box", "L"] if shown else ["Box"])
            helpers.box_close(self, parts["Box"]["bbox"], bb(0, 0, 0, 5, 10, 10), 0.06, "Box")
            if shown:
                helpers.box_close(self, parts["L"]["bbox"], bb(50, 0, 0, 60, 10, 10), 0.06, "L")

    def test_link_to_external_body_does_not_claim_local_body_features(self):
        work = helpers.fresh_dir("built_xlink_body")
        ext = new_doc("pvExtBody")
        body = ext.addObject("PartDesign::Body", "Body")
        body.addObject(ext.addObject("PartDesign::AdditiveBox", "Box"))
        save_and_close(ext, os.path.join(work, "ext.FCStd"))

        ext = FreeCAD.openDocument(os.path.join(work, "ext.FCStd"))
        main = new_doc("pvMainBody")
        main.saveAs(os.path.join(work, "main.FCStd"))
        link = main.addObject("App::Link", "L")
        link.LinkedObject = ext.getObject("Body")
        link.Placement.Base = FreeCAD.Vector(50, 0, 0)
        local = main.addObject("PartDesign::Body", "Body")
        feature = main.addObject("PartDesign::AdditiveBox", "Box")
        local.addObject(feature)
        feature.Visibility = True
        save_and_close(main, os.path.join(work, "main.FCStd"))
        FreeCAD.closeDocument(ext.Name)

        run = self.export(os.path.join(work, "main.FCStd"), work)
        parts = self.parts(run)
        self.assertEqual(list(parts), ["L", "Body"])
        helpers.box_close(self, parts["L"]["bbox"], bb(50, 0, 0, 60, 10, 10), 0.06, "L")
        helpers.box_close(self, parts["Body"]["bbox"], bb(0, 0, 0, 10, 10, 10), 0.06, "Body")

    def test_link_before_its_hidden_target_does_not_show_the_targets_children(self):
        work = helpers.fresh_dir("built_link_first")
        doc = new_doc("pvLinkFirst")
        link = doc.addObject("App::Link", "L")
        asm = doc.addObject("App::Part", "Asm")
        asm.addObject(box(doc, "Inside"))
        asm.Visibility = False
        link.LinkedObject = asm
        link.Placement.Base = FreeCAD.Vector(50, 0, 0)
        path = os.path.join(work, "doc.FCStd")
        save_and_close(doc, path)

        run = self.export(path, work)
        parts = self.parts(run)
        self.assertEqual(list(parts), ["L"])
        helpers.box_close(self, parts["L"]["bbox"], bb(50, 0, 0, 60, 10, 10), 0.06, "L")


class LinkGroupTest(BuiltDocumentTest):
    def test_child_of_hidden_link_group_is_hidden(self):
        work = helpers.fresh_dir("built_linkgroup_hidden")
        doc = new_doc("pvLinkGroupHidden")
        box(doc, "Shown")
        group = doc.addObject("App::LinkGroup", "LG")
        group.ElementList = [box(doc, "Hidden")]
        group.Placement.Base = FreeCAD.Vector(0, 0, 200)
        group.Visibility = False
        path = os.path.join(work, "doc.FCStd")
        save_and_close(doc, path)

        run = self.export(path, work)
        self.assertEqual(list(self.parts(run)), ["Shown"])

    def test_child_of_link_group_is_placed_in_world(self):
        """FreeCAD 1.1's getGlobalPlacement stops at a LinkGroup; the exporter adds the LinkGroup's
        placement and that of the containers above it. The group itself is not a part."""
        work = helpers.fresh_dir("built_linkgroup_placed")
        doc = new_doc("pvLinkGroupPlaced")
        outer = doc.addObject("App::Part", "Outer")
        outer.Placement.Base = FreeCAD.Vector(1000, 0, 0)
        group = doc.addObject("App::LinkGroup", "LG")
        outer.addObject(group)
        inner = doc.addObject("App::Part", "Inner")
        inner.Placement.Base = FreeCAD.Vector(0, 30, 0)
        inner.addObject(box(doc, "Box", base=(0, 0, 5)))
        group.ElementList = [inner]
        group.Placement.Base = FreeCAD.Vector(0, 0, 200)
        path = os.path.join(work, "doc.FCStd")
        save_and_close(doc, path)

        import Part

        doc = helpers.open_readonly(path)
        try:
            expected = helpers.freecad_box(Part.getShape(doc.getObject("Outer")).BoundBox)
        finally:
            helpers.close(doc)
        helpers.box_close(self, expected, bb(1000, 30, 205, 1010, 40, 215), 1e-6, "FreeCAD's own shape")

        run = self.export(path, work)
        parts = self.parts(run)
        self.assertEqual(list(parts), ["Box"])
        helpers.box_close(self, parts["Box"]["bbox"], expected, 0.06, "Box")


class FarGeometryTest(BuiltDocumentTest):
    def test_part_beyond_float32_is_skipped_with_a_warning(self):
        work = helpers.fresh_dir("built_far")
        doc = new_doc("pvFar")
        box(doc, "Near")
        far = box(doc, "Far", base=(1e39, 0, 0))
        far.Label = "Far away"
        path = os.path.join(work, "doc.FCStd")
        save_and_close(doc, path)

        run = self.export(path, work)
        model = run.model()
        self.assertEqual([p["id"] for p in model["parts"]], ["Near"])
        self.assertTrue(any("Far" in w for w in model["warnings"]), model["warnings"])
        self.assertEqual(run.status["warnings"], model["warnings"])


if __name__ == "__main__":
    unittest.main()
