"""model.json for a CAD export (contracts section 6)."""

import json
import os

VERSION_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "version.json")


def exporter_version():
    with open(VERSION_FILE, "r", encoding="utf-8-sig") as f:
        value = json.load(f)["exporter_version"]
    if not isinstance(value, int) or isinstance(value, bool):
        raise ValueError("exporter/version.json: exporter_version must be an integer")
    return value


def _num(v):
    # Bounds come from float32 positions; six decimals keep them exact to well under a micrometre.
    return round(float(v), 6)


def bbox_of(positions):
    """Bounding box of (N, 3) float32 positions, as the GLB stores them."""
    return {"min": [_num(v) for v in positions.min(axis=0)], "max": [_num(v) for v in positions.max(axis=0)]}


def union_bbox(boxes):
    return {
        "min": [min(b["min"][k] for b in boxes) for k in range(3)],
        "max": [max(b["max"][k] for b in boxes) for k in range(3)],
    }


def build_model(job, parts, warnings, version):
    """`parts` are cad.PartGeometry objects, in document order."""
    entries = []
    for part in parts:
        entries.append({
            "id": part.name,
            "label": part.label,
            "bbox": bbox_of(part.positions),
            "triangles": int(part.indices.shape[0]),
            "has_edges": part.lines is not None and len(part.lines) > 0,
        })
    return {
        "schema_version": 1,
        "id": job["id"],
        "title": job["title"],
        "kind": "cad",
        "units": "mm",
        "glb": "model.glb",
        "fingerprint": job["fingerprint"],
        "exporter_version": version,
        "bbox": union_bbox([e["bbox"] for e in entries]),
        "parts": entries,
        "assembly": None,
        "warnings": list(warnings),
    }


def dumps(model):
    """UTF-8 text of model.json, keeping non-ASCII labels as real characters."""
    return json.dumps(model, ensure_ascii=False, indent=2) + "\n"

