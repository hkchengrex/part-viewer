"""Builds the sample model desk_vise.FCStd: a small vise holding a 20 mm cube.

    npx tsx scripts/run-freecad.ts examples/desk-vise/make_model.py

Only needed to change the sample; the built file is in the repository. The model is made to show
the viewer, not to be printed: the screw is a plain rod and nothing holds the sliding jaw down.
"""

import os

import FreeCAD
import Part

HERE = os.path.dirname(os.path.abspath(__file__))
V = FreeCAD.Vector
X, Y = V(1, 0, 0), V(0, 1, 0)

LENGTH, HALF_WIDTH, BED = 90.0, 20.0, 8.0
JAW, JAW_TOP = 12.0, 40.0            # jaw thickness along x, height of the jaw tops
END, END_TOP = 12.0, 36.0            # the block the screw runs through
SLOT_HALF, SLOT_FLOOR = 6.0, 3.0     # guide slot in the bed
AXIS_Z = 26.0                        # height of the screw axis
PAD, PAD_HALF, PAD_BOTTOM = 2.0, 18.0, 10.0
PEG_R, PEG_LENGTH, PEG_Y, PEG_Z = 2.0, 4.0, 10.0, 30.0
CUBE = 20.0
FIT = 0.2                            # clearance per side of the sliding fits
CORNER = 3.0

JAW_X = JAW + PAD + CUBE + PAD       # front face of the sliding jaw with the cube clamped
ROD_R, ROD_LENGTH, TIP_R, TIP_LENGTH = 4.0, 60.0, 3.0, 6.0
HEAD_R, HEAD_LENGTH = 7.0, 12.0
BAR_R, BAR_HALF, BALL_R = 2.0, 20.0, 4.0


def block(x0, x1, y_half, z0, z1):
    return Part.makeBox(x1 - x0, 2 * y_half, z1 - z0, V(x0, -y_half, z0))


def round_corners(shape, xs):
    """Fillets the upright edges at the given x positions on the two long sides."""
    edges = []
    for e in shape.Edges:
        a, b = e.Vertexes[0].Point, e.Vertexes[-1].Point
        upright = abs(a.x - b.x) < 1e-6 and abs(a.y - b.y) < 1e-6 and abs(a.z - b.z) > 1e-6
        if upright and abs(abs(a.y) - HALF_WIDTH) < 1e-6 and any(abs(a.x - x) < 1e-6 for x in xs):
            edges.append(e)
    return shape.makeFillet(CORNER, edges)


def pegs(x0, length, radius):
    """Two round pegs (or their holes) along x, side by side."""
    return [Part.makeCylinder(radius, length, V(x0, y, PEG_Z), X) for y in (-PEG_Y, PEG_Y)]


def pad(face_x, toward):
    """A jaw pad whose back is at face_x; its pegs point along `toward` (+1 or -1) into the jaw."""
    plate = block(min(face_x, face_x - toward * PAD), max(face_x, face_x - toward * PAD), PAD_HALF, PAD_BOTTOM, JAW_TOP)
    x0 = face_x if toward > 0 else face_x - PEG_LENGTH
    for peg in pegs(x0, PEG_LENGTH, PEG_R):
        plate = plate.fuse(peg)
    return plate.removeSplitter()


def add(doc, name, label, shape):
    obj = doc.addObject("Part::Feature", name)
    obj.Label = label
    obj.Shape = shape
    return obj


doc = FreeCAD.newDocument("DeskVise", hidden=True, temp=False)

# Base: bed, fixed jaw and the end block in one piece.
base = block(0, LENGTH, HALF_WIDTH, 0, BED)
base = base.fuse(block(0, JAW, HALF_WIDTH, BED, JAW_TOP)).fuse(block(LENGTH - END, LENGTH, HALF_WIDTH, BED, END_TOP))
base = round_corners(base.removeSplitter(), (0, LENGTH))
base = base.cut(block(JAW, LENGTH - END, SLOT_HALF, SLOT_FLOOR, BED))
base = base.cut(Part.makeCylinder(ROD_R + FIT, END, V(LENGTH - END, 0, AXIS_Z), X))
for hole in pegs(JAW - PEG_LENGTH - 0.5, PEG_LENGTH + 0.5, PEG_R + 0.05):
    base = base.cut(hole)
add(doc, "Base", "Base", base)

add(doc, "FixedPad", "Fixed jaw pad", pad(JAW, -1))

# Sliding jaw: a block with a key that runs in the slot.
jaw = round_corners(block(JAW_X, JAW_X + JAW, HALF_WIDTH, BED, JAW_TOP), (JAW_X + JAW,))
jaw = jaw.fuse(block(JAW_X, JAW_X + JAW, SLOT_HALF - FIT, SLOT_FLOOR + FIT, BED)).removeSplitter()
jaw = jaw.cut(Part.makeCylinder(TIP_R + FIT, TIP_LENGTH, V(JAW_X + JAW - TIP_LENGTH, 0, AXIS_Z), X))
for hole in pegs(JAW_X, PEG_LENGTH + 0.5, PEG_R + 0.05):
    jaw = jaw.cut(hole)
add(doc, "Jaw", "Sliding jaw", jaw)

add(doc, "JawPad", "Sliding jaw pad", pad(JAW_X, 1))

# Screw: tip in the jaw, rod through the end block, head with a cross hole for the handle.
rod_x = JAW_X + JAW
head_x = rod_x + ROD_LENGTH
handle_x = head_x + HEAD_LENGTH / 2
screw = Part.makeCylinder(TIP_R, TIP_LENGTH - FIT, V(rod_x - TIP_LENGTH + FIT, 0, AXIS_Z), X)
screw = screw.fuse(Part.makeCylinder(ROD_R, ROD_LENGTH, V(rod_x, 0, AXIS_Z), X))
screw = screw.fuse(Part.makeCylinder(HEAD_R, HEAD_LENGTH, V(head_x, 0, AXIS_Z), X)).removeSplitter()
screw = screw.cut(Part.makeCylinder(BAR_R + FIT, 2 * HEAD_R + 2, V(handle_x, -HEAD_R - 1, AXIS_Z), Y))
add(doc, "Screw", "Screw", screw)

# Handle: a bar with a ball at one end; the cap closes the other end once the bar is through.
bar = Part.makeCylinder(BAR_R, 2 * BAR_HALF, V(handle_x, -BAR_HALF, AXIS_Z), Y)
add(doc, "Handle", "Handle", bar.fuse(Part.makeSphere(BALL_R, V(handle_x, -BAR_HALF, AXIS_Z))).removeSplitter())
cap = Part.makeSphere(BALL_R, V(handle_x, BAR_HALF - 1, AXIS_Z))
add(doc, "Cap", "Handle cap", cap.cut(Part.makeCylinder(BAR_R + 0.05, BALL_R + 1, V(handle_x, BAR_HALF - BALL_R - 1, AXIS_Z), Y)))

add(doc, "Workpiece", "Workpiece, 20 mm cube", Part.makeBox(CUBE, CUBE, CUBE, V(JAW + PAD, -CUBE / 2, BED)))

doc.recompute()
doc.saveAs(os.path.join(HERE, "desk_vise.FCStd"))
FreeCAD.closeDocument(doc.Name)
print("wrote desk_vise.FCStd")
