"""Reads the shown parts of a FreeCAD file straight from its archive, without opening the document.

A FreeCAD file is a zip archive: Document.xml lists every object with its properties, and the
finished shape of each object is stored as its own BRep file. Opening the document restores every
feature of the modelling history, which takes seconds; the viewer needs only the finished shapes
of the shown objects, which take tens of milliseconds to read.

Only plain documents are read here: bodies, Part features, App::Part containers and groups. For
anything else (links, an object type whose rules are not known here, a property that is missing)
`read_shown_shapes` raises NotPlain and the caller opens the document the full way. The selection
and placement rules are those of cad.select_fcstd_objects (contracts section 5); the two are
compared on real files by exporter/compare_readers.py and by the tests.
"""

import zipfile
from xml.parsers import expat

import FreeCAD
import Part

BODY = "PartDesign::Body"
# Containers whose rules are known here. Any other container above a part sends the file the full way.
_PLAIN_CONTAINERS = ("App::Part", "App::DocumentObjectGroup")


class NotPlain(Exception):
    """The file needs the full document; the message says why (for the log)."""


class _Object:
    __slots__ = ("name", "type", "extensions", "group", "label", "visible", "placement", "has_shape", "shape_file")

    def __init__(self, name, type_name):
        self.name = name
        self.type = type_name
        self.extensions = []
        self.group = None  # names listed by a Group link list, or None without one
        self.label = None
        self.visible = None
        self.placement = None  # (px, py, pz, q0, q1, q2, q3)
        self.has_shape = False
        self.shape_file = None


def _parse(xml):
    """Objects of Document.xml in document order, with the few properties part selection needs."""
    objects = {}
    order = []
    stack = []
    current = [None, None]  # object, property name

    def start(tag, attrs):
        depth = len(stack)
        stack.append(tag)
        if depth == 2 and tag == "Object":
            if stack[1] == "Objects":
                obj = _Object(attrs.get("name", ""), attrs.get("type", ""))
                if not obj.name or obj.name in objects:
                    raise NotPlain("an object has no name of its own")
                objects[obj.name] = obj
                order.append(obj)
            elif stack[1] == "ObjectData":
                current[0] = objects.get(attrs.get("name", ""))
                current[1] = None
            return
        obj = current[0]
        if obj is None or depth < 4 or stack[1] != "ObjectData":
            return
        if depth == 4:
            if tag == "Extension":
                obj.extensions.append(attrs.get("type", ""))
            elif tag in ("Property", "_Property") and stack[3] == "Properties":
                current[1] = attrs.get("name")
                if current[1] == "Shape":
                    obj.has_shape = True
            else:
                current[1] = None
            return
        prop = current[1]
        if prop is None or stack[3] != "Properties":
            return
        if depth == 5:
            if prop == "Label" and tag == "String":
                obj.label = attrs.get("value", "")
            elif prop == "Visibility" and tag == "Bool":
                obj.visible = attrs.get("value") == "true"
            elif prop == "Placement" and tag == "PropertyPlacement":
                try:
                    obj.placement = tuple(float(attrs[k]) for k in ("Px", "Py", "Pz", "Q0", "Q1", "Q2", "Q3"))
                except (KeyError, ValueError):
                    obj.placement = None
            elif prop == "Shape" and tag == "Part":
                obj.shape_file = attrs.get("file", "")
            elif prop == "Group" and tag == "LinkList":
                obj.group = []
        elif depth == 6 and prop == "Group" and tag == "Link" and obj.group is not None:
            obj.group.append(attrs.get("value", ""))

    def end(tag):
        stack.pop()
        if len(stack) == 2 and tag == "Object":
            current[0] = None
            current[1] = None

    parser = expat.ParserCreate()
    parser.StartElementHandler = start
    parser.EndElementHandler = end
    try:
        parser.Parse(xml, True)
    except expat.ExpatError as e:
        raise NotPlain("Document.xml could not be parsed (%s)" % e)
    return order, objects


def _registered(type_name):
    try:
        t = FreeCAD.Base.TypeId.fromName(type_name)
        return None if t.isBad() else t
    except Exception:
        return None


def _never_part(type_name, never_parts):
    """True or False when the type is known in this process, None when it is not (its module is
    not loaded, so nothing can be said about what it derives from)."""
    if type_name in never_parts:
        return True
    t = _registered(type_name)
    if t is None:
        return None
    for name in never_parts:
        parent = _registered(name)
        if parent is not None and t.isDerivedFrom(parent):
            return True
    return False


def _is_group(obj):
    return any("GroupExtension" in e for e in obj.extensions)


def _is_geo_group(obj):
    return any("GeoFeatureGroupExtension" in e or "OriginGroupExtension" in e for e in obj.extensions)


def _placement(obj):
    if obj.placement is None:
        raise NotPlain("%s has no placement" % obj.name)
    px, py, pz, q0, q1, q2, q3 = obj.placement
    return FreeCAD.Placement(FreeCAD.Vector(px, py, pz), FreeCAD.Rotation(q0, q1, q2, q3))


def _global_placement(obj, order, seen=()):
    """What obj.getGlobalPlacement() returns: the placements of the coordinate-system groups
    (App::Part, bodies) that list the object, outermost first, then its own."""
    own = _placement(obj)
    groups = [o for o in order if o is not obj and o.group and obj.name in o.group and _is_geo_group(o)]
    if not groups:
        return own
    if len(groups) > 1 or groups[0].name in seen:
        raise NotPlain("%s is listed by more than one coordinate system" % obj.name)
    return _global_placement(groups[0], order, seen + (obj.name,)).multiply(own)


def iter_shown_shapes(path, never_parts):
    """Yields (position, name, label, shape) for the shown parts of the FreeCAD file, each shape
    placed in world coordinates. `position` is the part's place in document order; the parts come
    largest first, so that a caller meshing them on other threads starts with the slowest one
    while the rest are still being read. `never_parts` are the type names that never become parts.
    Raises NotPlain when the file needs the full document: before the first part when the
    document itself says so, later when a stored shape turns out to be unusable."""
    try:
        archive = zipfile.ZipFile(path)
    except Exception as e:
        raise NotPlain("not a readable archive (%s)" % e.__class__.__name__)
    with archive:
        try:
            xml = archive.read("Document.xml")
        except Exception as e:
            raise NotPlain("no Document.xml (%s)" % e.__class__.__name__)
        order, objects = _parse(xml)
        if not order:
            raise NotPlain("no objects listed")

        # The first object that lists a child in its Group is the child's container, as in
        # cad._parent_map.
        parents = {}
        for obj in order:
            if "Link" in obj.type or any("Link" in e for e in obj.extensions):
                raise NotPlain("%s is a link" % obj.name)
            for child in obj.group or ():
                if child in objects:
                    parents.setdefault(child, obj)

        def ancestors(obj):
            seen = set()
            current = parents.get(obj.name)
            while current is not None and current.name not in seen:
                seen.add(current.name)
                yield current
                current = parents.get(current.name)

        chosen = []
        for obj in order:
            if not obj.has_shape or obj.type in never_parts:
                continue
            if obj.type != BODY and _is_group(obj):
                continue
            above = list(ancestors(obj))
            if any(a.type == BODY for a in above):
                continue
            if obj.visible is None or any(a.visible is None for a in above):
                raise NotPlain("%s or a container above it has no visibility" % obj.name)
            if not obj.visible or not all(a.visible for a in above):
                continue
            # From here on the object is a part unless its type says otherwise.
            if obj.type != BODY:
                never = _never_part(obj.type, never_parts)
                if never is None:
                    raise NotPlain("%s has a type not known here (%s)" % (obj.name, obj.type))
                if never:
                    continue
            for a in above:
                if a.type not in _PLAIN_CONTAINERS:
                    raise NotPlain("%s is inside a %s" % (obj.name, a.type))
            if obj.label is None:
                raise NotPlain("%s has no label" % obj.name)
            if not obj.shape_file or not obj.shape_file.lower().endswith(".brp"):
                raise NotPlain("%s has no stored text shape" % obj.name)
            try:
                size = archive.getinfo(obj.shape_file).file_size
            except KeyError:
                raise NotPlain("the shape of %s is not in the archive" % obj.name)
            chosen.append((size, len(chosen), obj, _global_placement(obj, order)))

        for _size, position, obj, placement in sorted(chosen, key=lambda c: (-c[0], c[1])):
            try:
                text = archive.read(obj.shape_file).decode("latin-1")
                shape = Part.Shape()
                shape.importBrepFromString(text)
            except Exception as e:
                raise NotPlain("the shape of %s could not be read (%s)" % (obj.name, e.__class__.__name__))
            if shape.isNull():
                raise NotPlain("%s has an empty shape" % obj.name)
            if shape.countElement("Face") == 0:
                continue
            shape.Placement = placement
            yield position, obj.name, obj.label, shape


def read_shown_shapes(path, never_parts):
    """[(name, label, shape)] for the shown parts of the FreeCAD file, in document order."""
    return [(name, label, shape) for _position, name, label, shape in sorted(iter_shown_shapes(path, never_parts), key=lambda item: item[0])]
