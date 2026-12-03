"""Builds the files the real-server browser tests open, under FreeCAD's interpreter:

    npx tsx scripts/run-freecad.ts web/e2e/support/build_test_model.py <output folder>

Writes test_bracket.FCStd (a moved PartDesign body, plain shapes, a hidden object and one very long
label), six STL files whose solids all sit at the origin, and manifest.json listing them. The
`server-setup` project of playwright.config.ts runs this before the @server tests; built.ts reads
the manifest.
"""

import json
import os
import sys

import FreeCAD
import Part

V = FreeCAD.Vector
LONG_LABEL = "Post with a deliberately long label for the layout checks"


def main(out):
    os.makedirs(out, exist_ok=True)
    doc = FreeCAD.newDocument("pvTestBracket", hidden=True, temp=False)

    plate = doc.addObject("Part::Box", "Plate")
    plate.Length, plate.Width, plate.Height = 80, 50, 6

    body = doc.addObject("PartDesign::Body", "Bracket")
    body.Placement = FreeCAD.Placement(V(60, 10, 6), FreeCAD.Rotation(V(0, 0, 1), 90))
    block = body.newObject("PartDesign::AdditiveBox", "Block")
    block.Length, block.Width, block.Height = 30, 12, 24

    post = doc.addObject("Part::Cylinder", "Post")
    post.Radius, post.Height = 8, 40
    post.Placement.Base = V(20, 25, 6)
    post.Label = LONG_LABEL

    cap = doc.addObject("Part::Sphere", "Cap")
    cap.Radius = 10
    cap.Placement.Base = V(20, 25, 50)

    spare = doc.addObject("Part::Box", "Spare")
    spare.Placement.Base = V(0, 80, 0)
    spare.Visibility = False

    doc.recompute()
    cad = os.path.join(out, "test_bracket.FCStd")
    doc.saveAs(cad)
    FreeCAD.closeDocument(doc.Name)

    # Loose mesh files as a slicer export leaves them: every solid at the origin.
    solids = {
        "block_a": Part.makeBox(30, 20, 10),
        "block_b": Part.makeBox(12, 12, 40),
        "disc": Part.makeCylinder(18, 6),
        "post": Part.makeCylinder(5, 45),
        "bar": Part.makeBox(60, 8, 8),
        "ring": Part.makeCylinder(15, 8).cut(Part.makeCylinder(10, 8)),
    }
    stl = []
    for name, shape in solids.items():
        path = os.path.join(out, name + ".stl")
        shape.exportStl(path, 0.2)
        stl.append(os.path.basename(path))

    manifest = {
        "cad": os.path.basename(cad),
        "parts": ["Plate", "Bracket", "Post", "Cap"],
        "long_label_part": "Post",
        "stl": stl,
    }
    with open(os.path.join(out, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
    print("wrote %s and %d STL files" % (os.path.basename(cad), len(stl)))


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Usage: build_test_model.py <output folder>")
    main(sys.argv[1])
