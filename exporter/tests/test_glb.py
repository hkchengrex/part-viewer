"""GLB writer and geometry helpers, on shapes made in the tests."""

import os
import struct
import unittest

import numpy as np

import glb
import helpers


class GlbWriterTest(unittest.TestCase):
    def build(self):
        positions = np.array([[0, 0, 0], [10, 0, 0], [10, 5, 0], [0, 5, 2]], dtype=np.float32)
        indices = np.array([[0, 1, 2], [0, 2, 3]], dtype=np.uint32)
        lines = np.array([[0, 0, 0], [10, 0, 0], [10, 0, 0], [10, 5, 0]], dtype=np.float32)
        square = glb.GlbPart("Square", positions, indices, lines)
        # Three vertices: a part whose data length is not a multiple of 8 checks the alignment.
        tri = glb.GlbPart("Tri", positions[:3] + 1, indices[:1], None)
        return glb.build_glb([square, tri])

    def test_container(self):
        data = self.build()
        magic, version, total = struct.unpack_from("<III", data, 0)
        self.assertEqual(magic, 0x46546C67)
        self.assertEqual(version, 2)
        self.assertEqual(total, len(data))
        json_len, json_type = struct.unpack_from("<II", data, 12)
        self.assertEqual(json_type, 0x4E4F534A)
        self.assertEqual(json_len % 4, 0)
        bin_offset = 20 + json_len
        self.assertEqual(bin_offset % 4, 0)
        bin_len, bin_type = struct.unpack_from("<II", data, bin_offset)
        self.assertEqual(bin_type, 0x004E4942)
        self.assertEqual(bin_len % 4, 0)
        self.assertEqual(bin_offset + 8 + bin_len, len(data))

    def test_content(self):
        doc, binary = glb.parse_glb(self.build())
        self.assertEqual(doc["asset"], {"version": "2.0", "generator": "part-viewer"})
        self.assertEqual(doc["scenes"], [{"nodes": [0, 1]}])
        self.assertEqual([n["name"] for n in doc["nodes"]], ["Square", "Tri"])
        for node in doc["nodes"]:
            self.assertFalse(set(node) & {"matrix", "translation", "rotation", "scale", "children"})
        for view in doc["bufferViews"]:
            self.assertEqual(view["byteOffset"] % 4, 0)
        self.assertEqual(doc["buffers"], [{"byteLength": len(binary)}])

        square = doc["meshes"][doc["nodes"][0]["mesh"]]["primitives"]
        self.assertEqual(len(square), 2)
        tris, lines = square
        self.assertEqual(tris["mode"], 4)
        self.assertEqual(list(tris["attributes"]), ["POSITION"])
        self.assertIn("indices", tris)
        idx_acc = doc["accessors"][tris["indices"]]
        self.assertEqual((idx_acc["componentType"], idx_acc["type"], idx_acc["count"]), (5125, "SCALAR", 6))
        self.assertEqual(glb.read_accessor(doc, binary, tris["indices"]).tolist(), [0, 1, 2, 0, 2, 3])
        pos_acc = doc["accessors"][tris["attributes"]["POSITION"]]
        self.assertEqual((pos_acc["componentType"], pos_acc["type"], pos_acc["count"]), (5126, "VEC3", 4))
        self.assertEqual(pos_acc["min"], [0, 0, 0])
        self.assertEqual(pos_acc["max"], [10, 5, 2])

        self.assertEqual(lines["mode"], 1)
        self.assertNotIn("indices", lines)
        line_acc = doc["accessors"][lines["attributes"]["POSITION"]]
        self.assertEqual(line_acc["count"], 4)
        self.assertEqual(line_acc["max"], [10, 5, 0])
        self.assertEqual(glb.read_accessor(doc, binary, lines["attributes"]["POSITION"]).shape, (4, 3))

        tri_prims = doc["meshes"][doc["nodes"][1]["mesh"]]["primitives"]
        self.assertEqual(len(tri_prims), 1)
        acc = doc["accessors"][tri_prims[0]["attributes"]["POSITION"]]
        self.assertEqual((acc["count"], acc["min"], acc["max"]), (3, [1, 1, 1], [11, 6, 1]))

    def test_rejects_non_finite(self):
        bad = glb.GlbPart("Bad", np.array([[0, 0, 0], [1, 0, 0], [np.nan, 1, 0]]), np.array([0, 1, 2]))
        with self.assertRaises(ValueError):
            glb.build_glb([bad])

    def test_passes_kit_validator(self):
        import model_json

        class P:
            pass

        parts = []
        for name, offset, with_lines in (("Square", 0, True), ("Tri", 20, False)):
            p = P()
            p.name = name
            p.label = name
            p.positions = np.array([[0, 0, 0], [10, 0, 0], [10, 5, 0], [0, 5, 2]], dtype=np.float32) + offset
            p.indices = np.array([[0, 1, 2], [0, 2, 3]], dtype=np.uint32)
            p.lines = p.positions[[0, 1, 1, 2]] if with_lines else None
            parts.append(p)
        job = {"id": "glb-writer-00000000", "title": "glb writer", "fingerprint": helpers.FAKE_FINGERPRINT}
        model = model_json.build_model(job, parts, [], model_json.exporter_version())
        out = helpers.fresh_dir("glb_writer")
        with open(os.path.join(out, "model.glb"), "wb") as f:
            f.write(glb.build_glb([glb.GlbPart(p.name, p.positions, p.indices, p.lines) for p in parts]))
        with open(os.path.join(out, "model.json"), "w", encoding="utf-8") as f:
            f.write(model_json.dumps(model))
        self.assertEqual([p["has_edges"] for p in model["parts"]], [True, False])
        helpers.validate_model(self, out)


class EdgeTest(unittest.TestCase):
    def test_cylinder_has_no_seam(self):
        import Part
        import cad

        lines = cad.mesh_shape(Part.makeCylinder(5, 10))[2]
        self.assertIsNotNone(lines)
        self.assertEqual(len(lines) % 2, 0)
        # Only the two circles: a seam would add points between the end faces.
        z = np.unique(np.round(lines[:, 2], 4))
        self.assertEqual(z.tolist(), [0, 10])

    def test_sphere_has_no_edges(self):
        import Part
        import cad

        # A sphere's edges are its seam and two degenerate pole edges.
        self.assertIsNone(cad.mesh_shape(Part.makeSphere(5))[2])

    def test_box_edges(self):
        import Part
        import cad

        lines = cad.mesh_shape(Part.makeBox(1, 2, 3))[2]
        self.assertEqual(len(lines), 24)


if __name__ == "__main__":
    unittest.main()
