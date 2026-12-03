"""Builds the sample model lidded_box.FCStd: a small box, a drop-in lid and a knob.

    npx tsx scripts/run-freecad.ts examples/lidded-box/make_model.py

Only needed to change the sample; the built file is in the repository.
"""

import os

import FreeCAD
import Part

HERE = os.path.dirname(os.path.abspath(__file__))
V = FreeCAD.Vector

LENGTH, WIDTH, HEIGHT = 60.0, 40.0, 25.0
WALL, FLOOR = 2.0, 2.0
LID, LIP, FIT = 3.0, 4.0, 0.2
CORNER = 6.0


def rounded_box(length, width, height, radius, base=V(0, 0, 0)):
    box = Part.makeBox(length, width, height, base)
    upright = [e for e in box.Edges if abs(e.Vertexes[0].Z - e.Vertexes[1].Z) > 1e-6]
    return box.makeFillet(radius, upright)


def add(doc, name, label, shape):
    obj = doc.addObject("Part::Feature", name)
    obj.Label = label
    obj.Shape = shape
    return obj


doc = FreeCAD.newDocument("LiddedBox", hidden=True, temp=False)

outer = rounded_box(LENGTH, WIDTH, HEIGHT, CORNER)
cavity = rounded_box(LENGTH - 2 * WALL, WIDTH - 2 * WALL, HEIGHT, CORNER - WALL, V(WALL, WALL, FLOOR))
add(doc, "Box", "Box", outer.cut(cavity))

plate = rounded_box(LENGTH, WIDTH, LID, CORNER, V(0, 0, HEIGHT))
inset = WALL + FIT
lip = rounded_box(LENGTH - 2 * inset, WIDTH - 2 * inset, LIP, CORNER - inset, V(inset, inset, HEIGHT - LIP))
lip = lip.cut(rounded_box(LENGTH - 2 * inset - 3, WIDTH - 2 * inset - 3, LIP, CORNER - inset - 1.5, V(inset + 1.5, inset + 1.5, HEIGHT - LIP)))
hole = Part.makeCylinder(2.0, LID, V(LENGTH / 2, WIDTH / 2, HEIGHT))
add(doc, "Lid", "Lid", plate.fuse(lip).cut(hole).removeSplitter())

stem = Part.makeCylinder(2.0 - FIT / 2, LID, V(LENGTH / 2, WIDTH / 2, HEIGHT))
grip = Part.makeSphere(6.0, V(LENGTH / 2, WIDTH / 2, HEIGHT + LID + 4.0))
grip = grip.common(Part.makeBox(20, 20, 20, V(LENGTH / 2 - 10, WIDTH / 2 - 10, HEIGHT + LID)))
add(doc, "Knob", "Knob", stem.fuse(grip).removeSplitter())

doc.recompute()
doc.saveAs(os.path.join(HERE, "lidded_box.FCStd"))
FreeCAD.closeDocument(doc.Name)
print("wrote lidded_box.FCStd")
