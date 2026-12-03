"""GLB writer for the part viewer's model.glb (contracts section 7).

One node per part, identity transform, named by part id. Each mesh has one indexed TRIANGLES
primitive and, when edges are present, one non-indexed LINES primitive. POSITION only, float32,
uint32 indices, min/max on every POSITION accessor. Positions are millimetres, Z up.
"""

import json
import struct

import numpy as np

GENERATOR = "part-viewer"

GLB_MAGIC = 0x46546C67
GLB_VERSION = 2
CHUNK_JSON = 0x4E4F534A
CHUNK_BIN = 0x004E4942

GL_FLOAT = 5126
GL_UNSIGNED_INT = 5125
MODE_LINES = 1
MODE_TRIANGLES = 4
TARGET_ARRAY_BUFFER = 34962
TARGET_ELEMENT_ARRAY_BUFFER = 34963


class GlbPart:
    """Geometry of one part. `positions` (N, 3) float32, `indices` (M, 3) uint32,
    `lines` (2K, 3) float32 or None."""

    def __init__(self, name, positions, indices, lines=None):
        self.name = name
        self.positions = np.ascontiguousarray(positions, dtype=np.float32).reshape(-1, 3)
        self.indices = np.ascontiguousarray(indices, dtype=np.uint32).reshape(-1)
        if lines is not None and len(lines) > 0:
            self.lines = np.ascontiguousarray(lines, dtype=np.float32).reshape(-1, 3)
        else:
            self.lines = None


def _pad(data, fill):
    rem = len(data) % 4
    return data if rem == 0 else data + fill * (4 - rem)


class _Builder:
    def __init__(self):
        self.chunks = []
        self.length = 0
        self.views = []
        self.accessors = []

    def add_view(self, raw, target):
        # Every view starts on a 4-byte boundary; float32 and uint32 data are multiples of 4 anyway.
        offset = self.length
        self.chunks.append(raw)
        self.length += len(raw)
        pad = (-self.length) % 4
        if pad:
            self.chunks.append(b"\x00" * pad)
            self.length += pad
        self.views.append({"buffer": 0, "byteOffset": offset, "byteLength": len(raw), "target": target})
        return len(self.views) - 1

    def add_positions(self, positions):
        view = self.add_view(positions.tobytes(), TARGET_ARRAY_BUFFER)
        self.accessors.append({
            "bufferView": view,
            "componentType": GL_FLOAT,
            "count": int(positions.shape[0]),
            "type": "VEC3",
            "min": [float(v) for v in positions.min(axis=0)],
            "max": [float(v) for v in positions.max(axis=0)],
        })
        return len(self.accessors) - 1

    def add_indices(self, indices):
        view = self.add_view(indices.tobytes(), TARGET_ELEMENT_ARRAY_BUFFER)
        self.accessors.append({
            "bufferView": view,
            "componentType": GL_UNSIGNED_INT,
            "count": int(indices.shape[0]),
            "type": "SCALAR",
        })
        return len(self.accessors) - 1


def build_glb(parts):
    """Returns the GLB bytes for a list of GlbPart."""
    if not parts:
        raise ValueError("a GLB needs at least one part")
    b = _Builder()
    meshes = []
    nodes = []
    for i, part in enumerate(parts):
        if part.positions.shape[0] == 0 or part.indices.shape[0] == 0:
            raise ValueError("part %s has no triangles" % part.name)
        if not np.all(np.isfinite(part.positions)):
            raise ValueError("part %s has non-finite positions" % part.name)
        primitives = [{
            "attributes": {"POSITION": b.add_positions(part.positions)},
            "indices": b.add_indices(part.indices),
            "mode": MODE_TRIANGLES,
        }]
        if part.lines is not None:
            if not np.all(np.isfinite(part.lines)):
                raise ValueError("part %s has non-finite edge positions" % part.name)
            primitives.append({"attributes": {"POSITION": b.add_positions(part.lines)}, "mode": MODE_LINES})
        meshes.append({"name": part.name, "primitives": primitives})
        nodes.append({"name": part.name, "mesh": i})

    gltf = {
        "asset": {"version": "2.0", "generator": GENERATOR},
        "scene": 0,
        "scenes": [{"nodes": list(range(len(nodes)))}],
        "nodes": nodes,
        "meshes": meshes,
        "accessors": b.accessors,
        "bufferViews": b.views,
        "buffers": [{"byteLength": b.length}],
    }
    json_bytes = _pad(json.dumps(gltf, ensure_ascii=False, separators=(",", ":")).encode("utf-8"), b" ")
    bin_bytes = b"".join(b.chunks)
    total = 12 + 8 + len(json_bytes) + 8 + len(bin_bytes)
    return b"".join([
        struct.pack("<III", GLB_MAGIC, GLB_VERSION, total),
        struct.pack("<II", len(json_bytes), CHUNK_JSON),
        json_bytes,
        struct.pack("<II", len(bin_bytes), CHUNK_BIN),
        bin_bytes,
    ])


def parse_glb(data):
    """Splits GLB bytes into (json dict, bin bytes). Raises ValueError on a malformed container.
    Used by the tests; the viewer has its own reader in shared/glb.ts."""
    if len(data) < 12:
        raise ValueError("too short")
    magic, version, total = struct.unpack_from("<III", data, 0)
    if magic != GLB_MAGIC or version != GLB_VERSION or total != len(data):
        raise ValueError("bad header")
    offset = 12
    doc = None
    binary = b""
    while offset < total:
        length, kind = struct.unpack_from("<II", data, offset)
        if length % 4 or offset % 4:
            raise ValueError("chunk not 4-byte aligned")
        body = data[offset + 8: offset + 8 + length]
        if kind == CHUNK_JSON:
            doc = json.loads(body.decode("utf-8"))
        elif kind == CHUNK_BIN:
            binary = body
        offset += 8 + length
    if doc is None:
        raise ValueError("no JSON chunk")
    return doc, binary


def read_accessor(doc, binary, index):
    """Returns the accessor's data as a NumPy array (VEC3 as (N, 3))."""
    acc = doc["accessors"][index]
    view = doc["bufferViews"][acc["bufferView"]]
    dtype = np.float32 if acc["componentType"] == GL_FLOAT else np.uint32
    width = 3 if acc["type"] == "VEC3" else 1
    start = view.get("byteOffset", 0) + acc.get("byteOffset", 0)
    arr = np.frombuffer(binary, dtype=dtype, count=acc["count"] * width, offset=start)
    return arr.reshape(-1, 3) if width == 3 else arr
