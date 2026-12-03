"""Reading CAD files: opening, part selection, world placement, tessellation and edges.

Contracts section 5. Documents are opened read-only in the sense that nothing here recomputes,
saves or writes anything; every document this module opens is closed again.
"""

import itertools
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor

import numpy as np

import FreeCAD
import MeshPart
import Part

import fcstd

# Meshing accuracy, the same rule for every model (contracts section 5). No surface is further
# than ACCURACY_MM from the CAD shape, so a curve gets as many segments as its radius needs: a
# turn of a 10 mm radius about 140, of a 1 mm radius about 44. MAX_TURN_RAD is FreeCAD's angular
# deflection; it is the floor for features so small that fewer segments would do, which still get
# about 32 per turn. Parts larger than 250 mm scale the accuracy with their size, so that large
# models stay light.
ACCURACY_MM = 0.005
ACCURACY_OF_SIZE = 2e-5
MAX_TURN_RAD = 0.4

CAD_EXTENSIONS = (".fcstd", ".step", ".stp")

# Objects that never become parts, whatever their visibility: construction geometry and
# non-geometric objects. Matched with isDerivedFrom, so subclasses are covered too.
_NEVER_PARTS = (
    "Sketcher::SketchObject",
    "App::Origin",
    "App::OriginFeature",
    "App::DatumElement",
    "Part::Datum",
    "PartDesign::Plane",
    "PartDesign::Line",
    "PartDesign::Point",
    "PartDesign::CoordinateSystem",
    "Spreadsheet::Sheet",
    # Elements of a link array: the array link itself is the part.
    "App::LinkElement",
)


class CadError(Exception):
    """A failure the user can understand; the message never contains a path."""


class PartGeometry:
    def __init__(self, name, label, positions, indices, lines):
        self.name = name
        self.label = label
        self.positions = positions  # (N, 3) float32, world coordinates
        self.indices = indices  # (M, 3) uint32
        self.lines = lines  # (2K, 3) float32 or None


def log(msg):
    print(msg, file=sys.stderr, flush=True)


def _derived(obj, types):
    for t in types:
        try:
            if obj.isDerivedFrom(t):
                return True
        except Exception:
            pass
    return False


def _is_link(obj):
    return obj.TypeId == "App::Link" or _derived(obj, ("App::Link",))


def _is_link_group(obj):
    return _derived(obj, ("App::LinkGroup",))


def _is_body(obj):
    return _derived(obj, ("PartDesign::Body",))


def _key(obj):
    # Object names are unique only within one document; a link can reach objects of others.
    return (obj.Document.Name, obj.Name)


def _children(obj, doc):
    """Objects of `doc` that `obj` holds as a container: the Group of a group extension
    (App::Part, groups, PartDesign bodies) or the ElementList of an App::LinkGroup. A link is never
    a container here, although it forwards its target's Group: the target's children belong to the
    target (often in another document), not to the link."""
    if _is_link_group(obj):
        attr = "ElementList"
    elif _is_link(obj):
        return []
    else:
        try:
            if obj.hasExtension("App::LinkBaseExtension"):
                return []
        except Exception:
            pass
        attr = "Group"
    try:
        value = getattr(obj, attr)
    except Exception:
        return []
    if not isinstance(value, (list, tuple)):
        return []
    out = []
    for v in value:
        try:
            if v.Document.Name == doc.Name:
                out.append(v)
        except Exception:
            pass
    return out


def _parent_map(doc):
    """(document name, object name) of a child -> its container object, from the group structure
    of `doc` only."""
    parents = {}
    for obj in doc.Objects:
        for child in _children(obj, doc):
            # A child listed by two containers keeps its first one; FreeCAD does not allow this for
            # group extensions, so it only matters for malformed files.
            parents.setdefault(_key(child), obj)
    return parents


def _ancestors(obj, parents):
    seen = set()
    current = parents.get(_key(obj))
    while current is not None and _key(current) not in seen:
        seen.add(_key(current))
        yield current
        current = parents.get(_key(current))


def _visible(obj):
    try:
        return bool(obj.Visibility)
    except Exception:
        return False


def _is_container(obj):
    """App::Part, groups, App::LinkGroup and other group-extension holders, but not PartDesign
    bodies (a body is a part) and not links (a link is a part whatever it points to)."""
    if _is_body(obj) or _is_link(obj):
        return False
    if _is_link_group(obj):
        return True
    try:
        if obj.hasExtension("App::GroupExtension"):
            return True
    except Exception:
        pass
    return _derived(obj, ("App::Part", "App::DocumentObjectGroup"))


def _parent_global_placement(obj, parents):
    """Placement of the containers above `obj`, walked explicitly (App::Link and App::LinkGroup
    have no getGlobalPlacement). Plain groups carry no Placement and contribute nothing."""
    placement = FreeCAD.Placement()
    for container in _ancestors(obj, parents):
        try:
            p = container.Placement
        except Exception:
            continue
        placement = p.multiply(placement)
    return placement


def _global_placement(obj, parents):
    """obj.getGlobalPlacement(), completed above the nearest App::LinkGroup: FreeCAD 1.1 stops
    there, because a LinkGroup is not a geo-feature group."""
    placement = obj.getGlobalPlacement()
    for container in _ancestors(obj, parents):
        if _is_link_group(container):
            above = _parent_global_placement(container, parents).multiply(container.Placement)
            return above.multiply(placement)
    return placement


def _world_shape(obj, parents):
    """A copy of the object's shape positioned in world coordinates, or None when the object has
    no shape property. Raises when the shape exists but cannot be used. The copy is needed twice
    over: a document's own shape can refuse a new placement, and objects of one document can
    share geometry (a compound and its members), which must not be meshed from two threads."""
    if _is_link(obj):
        # Part.getShape positions the link in its parent's frame: the link's own placement, plus the
        # linked object's placement when LinkTransform is set. Only the containers above the link
        # are still missing.
        shape = Part.getShape(obj)
        if shape is None or shape.isNull():
            return None
        shape = shape.copy()
        shape.Placement = _parent_global_placement(obj, parents).multiply(shape.Placement)
        return shape
    if not hasattr(obj, "Shape"):
        return None
    shape = obj.Shape
    if shape is None or shape.isNull():
        return None
    shape = shape.copy()
    # obj.Shape already carries the object's own placement; setting (not multiplying) the global
    # placement keeps a placed part from moving twice.
    shape.Placement = _global_placement(obj, parents)
    return shape


def select_fcstd_objects(doc):
    """(object, shape) pairs for the shown objects of a FreeCAD document, in document order,
    plus warnings for shown objects whose shape could not be used."""
    parents = _parent_map(doc)
    selected = []
    warnings = []
    for obj in doc.Objects:
        if _derived(obj, _NEVER_PARTS) or _is_container(obj):
            continue
        ancestors = list(_ancestors(obj, parents))
        # A feature inside a PartDesign body is never a part; the body stands for it.
        if any(_is_body(a) for a in ancestors):
            continue
        if not _visible(obj) or not all(_visible(a) for a in ancestors):
            continue
        has_shape = _is_link(obj) or hasattr(obj, "Shape")
        if not has_shape:
            continue
        try:
            shape = _world_shape(obj, parents)
        except Exception as e:
            warnings.append("Skipped %s: its shape could not be read (%s)." % (_describe(obj), _clean(e)))
            continue
        if shape is None:
            warnings.append("Skipped %s: it has no shape." % _describe(obj))
            continue
        if len(shape.Faces) == 0:
            continue
        selected.append((obj, shape))
    return selected, warnings


def select_step_objects(doc):
    """(object, shape) pairs for every leaf object of an imported STEP document whose shape has
    faces. Visibility is not used: a STEP file carries none that the viewer should honour."""
    parents = _parent_map(doc)
    selected = []
    warnings = []
    for obj in doc.Objects:
        if _derived(obj, _NEVER_PARTS) or _is_container(obj) or _is_body(obj):
            continue
        if not (_is_link(obj) or hasattr(obj, "Shape")):
            continue
        try:
            shape = _world_shape(obj, parents)
        except Exception as e:
            warnings.append("Skipped %s: its shape could not be read (%s)." % (_describe(obj), _clean(e)))
            continue
        if shape is None or len(shape.Faces) == 0:
            continue
        selected.append((obj, shape))
    return selected, warnings


def _describe(obj):
    return _describe_named(obj.Name, obj.Label)


def _describe_named(name, label):
    if label and label != name:
        return '"%s" (%s)' % (label, name)
    return name


_SCRUB = []


def _clean(e):
    text = str(e).strip() or e.__class__.__name__
    for path in _SCRUB:
        if path:
            text = text.replace(path, os.path.basename(path))
            text = text.replace(path.replace("/", "\\"), os.path.basename(path))
    return text


def accuracy_for(shape):
    """Linear deflection in mm for one part."""
    try:
        size = shape.BoundBox.DiagonalLength
    except Exception:
        size = 0.0
    if not np.isfinite(size):
        size = 0.0
    return max(ACCURACY_MM, size * ACCURACY_OF_SIZE)


def mesh_shape(shape):
    """(positions (N, 3) float32, indices (M, 3) uint32, lines (2K, 3) float32 or None) in world
    coordinates; (None, None, None) when the shape gives no triangles. The lines are the borders
    between the shape's faces, taken from the mesh itself so that they lie exactly on it."""
    mesh = MeshPart.meshFromShape(
        Shape=shape,
        LinearDeflection=accuracy_for(shape),
        AngularDeflection=MAX_TURN_RAD,
        Relative=False,
        Segments=True,
    )
    points, facets = mesh.Topology
    if not points or not facets:
        return None, None, None
    positions = np.array([(p.x, p.y, p.z) for p in points], dtype=np.float32)
    indices = np.array(facets, dtype=np.int64).reshape(-1, 3)
    if indices.min() < 0 or indices.max() >= len(positions):
        raise ValueError("meshing produced an index out of range")
    # Far-away geometry can be finite in the CAD file and still overflow float32.
    if not np.all(np.isfinite(positions)):
        raise ValueError("its coordinates are too large to store")
    indices = indices.astype(np.uint32)

    # One mesh segment per face of the shape: the facets that came from it.
    count = mesh.countSegments()
    segments = [mesh.getSegment(i) for i in range(count)]
    lengths = np.fromiter((len(s) for s in segments), dtype=np.int64, count=count)
    face_of = np.full(len(indices), -1, dtype=np.int64)
    if count:
        facet_ids = np.fromiter(itertools.chain.from_iterable(segments), dtype=np.int64, count=int(lengths.sum()))
        face_of[facet_ids] = np.repeat(np.arange(count, dtype=np.int64), lengths)
    return positions, indices, face_border_lines(positions, indices, face_of)


def face_border_lines(positions, indices, face_of):
    """Line segments along the borders of the faces as (2K, 3) float32 vertex pairs, or None when
    there are none. A mesh edge is a border when the triangles on its two sides come from
    different faces, or when it has a triangle on one side only. A seam has the same face on both
    sides and is left out, and so is an edge that has collapsed to a point."""
    a = indices.astype(np.uint64)
    b = a[:, [1, 2, 0]]
    low = np.minimum(a, b).ravel()
    high = np.maximum(a, b).ravel()
    keys = (low << np.uint64(32)) | high
    faces = np.repeat(face_of, 3)
    order = np.argsort(keys, kind="stable")
    keys = keys[order]
    faces = faces[order]
    starts = np.flatnonzero(np.concatenate(([True], keys[1:] != keys[:-1])))
    counts = np.diff(np.concatenate((starts, [len(keys)])))
    differ = np.minimum.reduceat(faces, starts) != np.maximum.reduceat(faces, starts)
    border = keys[starts[(counts == 1) | differ]]
    if len(border) == 0:
        return None
    first = positions[(border >> np.uint64(32)).astype(np.int64)]
    second = positions[(border & np.uint64(0xFFFFFFFF)).astype(np.int64)]
    apart = np.any(first != second, axis=1)
    if not np.any(apart):
        return None
    lines = np.empty((2 * int(apart.sum()), 3), dtype=np.float32)
    lines[0::2] = first[apart]
    lines[1::2] = second[apart]
    return lines


def open_document(path):
    """Opens the CAD file and returns (document, kind). STEP files are imported into a new
    in-memory document."""
    if not os.path.isfile(path):
        raise CadError("The CAD file was not found: %s." % os.path.basename(path))
    ext = os.path.splitext(path)[1].lower()
    if ext not in CAD_EXTENSIONS:
        raise CadError("Not a CAD file: %s. Supported formats are FCStd, STEP and STP." % os.path.basename(path))
    if ext == ".fcstd":
        try:
            doc = FreeCAD.openDocument(path, True)
        except Exception as e:
            raise CadError("Could not open %s: %s" % (os.path.basename(path), _clean(e)))
        return doc, "fcstd"
    import Import

    doc = FreeCAD.newDocument("PartViewerStep", hidden=True, temp=True)
    try:
        Import.insert(path, doc.Name)
    except Exception as e:
        FreeCAD.closeDocument(doc.Name)
        raise CadError("Could not read the STEP file %s: %s" % (os.path.basename(path), _clean(e)))
    return doc, "step"


def _full_document_shapes(path):
    """([(name, label, shape)], warnings) through FreeCAD's document. The caller closes it."""
    doc, kind = open_document(path)
    if kind == "fcstd":
        selected, warnings = select_fcstd_objects(doc)
    else:
        selected, warnings = select_step_objects(doc)
    return [(obj.Name, obj.Label, shape) for obj, shape in selected], warnings


def _mesh_one(shape):
    try:
        return mesh_shape(shape), None
    except Exception as e:
        return None, e


def _mesh_all(pool, items):
    """Starts the meshing of [(name, label, shape)] on the pool; [(name, label, future)]."""
    return [(name, label, pool.submit(_mesh_one, shape)) for name, label, shape in items]


def read_parts(path, fast=True):
    """Selects the parts of `path` and meshes them. Returns (parts, warnings).

    A plain FreeCAD file is read straight from its archive (fcstd.py) unless `fast` is false;
    every other file goes through FreeCAD's document. Every shape is a copy of its own, so the
    parts are meshed side by side (FreeCAD meshes one shape on one core). Every document opened
    here, including documents pulled in by external links, is closed."""
    _SCRUB[:] = [os.path.abspath(path), os.path.dirname(os.path.abspath(path))]
    if not os.path.isfile(path):
        raise CadError("The CAD file was not found: %s." % os.path.basename(path))
    ext = os.path.splitext(path)[1].lower()
    if ext not in CAD_EXTENSIONS:
        raise CadError("Not a CAD file: %s. Supported formats are FCStd, STEP and STP." % os.path.basename(path))

    before = set(FreeCAD.listDocuments().keys())
    started = time.perf_counter()
    try:
        with ThreadPoolExecutor(max_workers=os.cpu_count() or 1) as pool:
            pending = None
            warnings = []
            if fast and ext == ".fcstd":
                try:
                    # Each part goes to the pool as soon as it is read, largest first.
                    queued = [(position, name, label, pool.submit(_mesh_one, shape))
                              for position, name, label, shape in fcstd.iter_shown_shapes(path, _NEVER_PARTS)]
                    pending = [item[1:] for item in sorted(queued, key=lambda item: item[0])]
                except fcstd.NotPlain as e:
                    log("opening the whole document: %s" % _clean(e))
                except Exception as e:
                    log("opening the whole document: the short way failed (%s)" % _clean(e))
            way = "shapes from the archive"
            if pending is None:
                way = "the whole document"
                items, warnings = _full_document_shapes(path)
                pending = _mesh_all(pool, items)
            read_s = time.perf_counter() - started

            parts = []
            for name, label, future in pending:
                result, error = future.result()
                if error is not None:
                    warnings.append("Skipped %s: its shape could not be meshed (%s)." % (_describe_named(name, label), _clean(error)))
                    continue
                positions, indices, lines = result
                if positions is None:
                    warnings.append("Skipped %s: its shape produced no triangles." % _describe_named(name, label))
                    continue
                parts.append(PartGeometry(name, label, positions, indices, lines))
        log("read %s in %.2f s, %d parts meshed after %.2f s" % (way, read_s, len(parts), time.perf_counter() - started))
        return parts, warnings
    finally:
        for name in list(FreeCAD.listDocuments().keys()):
            if name not in before:
                try:
                    FreeCAD.closeDocument(name)
                except Exception:
                    pass
