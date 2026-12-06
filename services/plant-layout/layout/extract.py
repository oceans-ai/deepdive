"""Reading a plant layout DXF: every rectangle in it (drawn directly or inside blocks, nested blocks included), the
text that could label something (text, multi-line text, block attributes, leaders) and the drawing's units.

The result (an "extract") is small and kept, so choosing another module size, grouping or location later does not
read the drawing again.

    extract(path) -> {
        units: {code, name, scale, inferred},     scale: drawing units to metres
        extents: [minx, miny, maxx, maxy],         in drawing units
        layers: [name, ...],
        rects: [[cx, cy, long, short, angle, layer, top], ...],   drawing units; angle of the long side, 0-180°;
                                                                   top: index of the top-level block reference or -1
        sizes: [{long, short, count, layers: {name: n}, moduleLike}], size classes in metres, most numerous first
        texts: [{text, x, y, kind, tag?, layer, top}],
        hints: [str],                               things in the drawing that hint at its coordinate system
    }
"""
import collections
import math
import re

import ezdxf
from ezdxf.entities import DXFGraphic

# $INSUNITS codes we act on: metres per unit
UNIT_SCALE = {1: ("inches", 0.0254), 2: ("feet", 0.3048), 4: ("millimetres", 0.001), 5: ("centimetres", 0.01), 6: ("metres", 1.0)}
# PV modules, in metres: long side, short side
MODULE_LONG = (0.9, 2.6)
MODULE_SHORT = (0.45, 1.45)
MAX_TEXTS = 200000
MAX_DEPTH = 6


def _module_like(long_m, short_m):
    return MODULE_LONG[0] <= long_m <= MODULE_LONG[1] and MODULE_SHORT[0] <= short_m <= MODULE_SHORT[1] and 1.2 <= long_m / short_m <= 2.6


def _rect(pts):
    """(cx, cy, long, short, angle) for four corners in order, or None when they are not a rectangle."""
    if len(pts) == 5 and math.dist(pts[0], pts[4]) < 1e-9:
        pts = pts[:4]
    if len(pts) != 4:
        return None
    sides = [(pts[(i + 1) % 4][0] - pts[i][0], pts[(i + 1) % 4][1] - pts[i][1]) for i in range(4)]
    lens = [math.hypot(*s) for s in sides]
    if min(lens) <= 0:
        return None
    for i in range(4):
        a, b = sides[i], sides[(i + 1) % 4]
        if abs(a[0] * b[0] + a[1] * b[1]) / (lens[i] * lens[(i + 1) % 4]) > 0.03:      # not a right angle
            return None
    if abs(lens[0] - lens[2]) > 0.02 * lens[0] or abs(lens[1] - lens[3]) > 0.02 * lens[1]:
        return None
    i = 0 if lens[0] >= lens[1] else 1
    angle = math.degrees(math.atan2(sides[i][1], sides[i][0])) % 180
    cx = sum(p[0] for p in pts) / 4
    cy = sum(p[1] for p in pts) / 4
    return cx, cy, max(lens[0], lens[1]), min(lens[0], lens[1]), angle


def _corners(e):
    t = e.dxftype()
    if t == "LWPOLYLINE":
        pts = [(p[0], p[1]) for p in e.get_points("xy")]
        return pts if (e.closed or (len(pts) == 5 and math.dist(pts[0], pts[-1]) < 1e-9)) else None
    if t == "POLYLINE" and e.is_2d_polyline:
        pts = [(v.dxf.location.x, v.dxf.location.y) for v in e.vertices]
        return pts if (e.is_closed or (len(pts) == 5 and math.dist(pts[0], pts[-1]) < 1e-9)) else None
    if t in ("SOLID", "TRACE"):
        v = [e.dxf.vtx0, e.dxf.vtx1, e.dxf.vtx3, e.dxf.vtx2]     # SOLID corners are in Z order
        return [(p.x, p.y) for p in v]
    return None


def _clean(s):
    s = re.sub(r"\\[A-Za-z][^;\\]*;|\\[PpNn~]|[{}]", " ", s or "")
    return re.sub(r"\s+", " ", s).strip()


def _text_of(e):
    t = e.dxftype()
    try:
        if t in ("TEXT", "ATTRIB"):
            p = e.dxf.align_point if (e.dxf.hasattr("align_point") and (e.dxf.halign or e.dxf.valign)) else e.dxf.insert
            return _clean(e.dxf.text), p.x, p.y
        if t == "MTEXT":
            return _clean(e.plain_text()), e.dxf.insert.x, e.dxf.insert.y
        if t in ("MULTILEADER", "MLEADER"):
            ctx = e.context
            if ctx.mtext is not None:
                return _clean(ctx.mtext.default_content), ctx.mtext.insert.x, ctx.mtext.insert.y
    except Exception:
        return None
    return None


def _walk(entities, layer_of_parent, top, depth, out):
    """Every graphic entity, block references expanded (world coordinates), with its effective layer and the index
    of the top-level block reference it came from."""
    for i, e in enumerate(entities):
        if not isinstance(e, DXFGraphic):
            continue
        layer = e.dxf.layer if e.dxf.layer != "0" or layer_of_parent is None else layer_of_parent
        t = top if top >= 0 else (i if e.dxftype() == "INSERT" else -1)
        if e.dxftype() == "INSERT":
            for a in e.attribs:
                out.append((a, a.dxf.layer if a.dxf.layer != "0" else layer, t))
            if depth < MAX_DEPTH:
                try:
                    _walk(list(e.virtual_entities()), layer, t, depth + 1, out)
                except Exception:
                    pass
            continue
        out.append((e, layer, t))


def extract(path):
    doc = ezdxf.readfile(path)
    msp = doc.modelspace()
    code = int(doc.header.get("$INSUNITS", 0) or 0)
    entities = []
    _walk(list(msp), None, -1, 0, entities)

    rects, texts = [], []
    for e, layer, top in entities:
        c = _corners(e)
        if c is not None:
            r = _rect(c)
            if r:
                rects.append([*r, layer, top])
            continue
        if len(texts) < MAX_TEXTS and e.dxftype() in ("TEXT", "MTEXT", "ATTRIB", "MULTILEADER", "MLEADER"):
            got = _text_of(e)
            if got and got[0]:
                item = {"text": got[0][:120], "x": got[1], "y": got[2], "kind": e.dxftype().lower(), "layer": layer, "top": top}
                if e.dxftype() == "ATTRIB":
                    item["tag"] = e.dxf.tag
                texts.append(item)

    units = _units(code, rects)
    s = units["scale"]
    classes = _size_classes(rects, s)
    xs = [r[0] for r in rects] or [0]
    ys = [r[1] for r in rects] or [0]
    layers = sorted({layer.dxf.name for layer in doc.layers})
    return {
        "units": units,
        "extents": [min(xs), min(ys), max(xs), max(ys)],
        "layers": layers,
        "rects": [[round(r[0], 4), round(r[1], 4), round(r[2], 4), round(r[3], 4), round(r[4], 3), r[5], r[6]]
                  for r in rects if _class_kept(r, s, classes)],
        "sizes": classes,
        "texts": texts,
        "hints": _hints(layers, doc),
    }


def _units(code, rects):
    """Drawing units: the header's when it names them, else the scale at which the most common rectangle is a module."""
    if code in UNIT_SCALE:
        name, scale = UNIT_SCALE[code]
        return {"code": code, "name": name, "scale": scale, "inferred": False}
    sizes = collections.Counter((round(r[2], 3), round(r[3], 3)) for r in rects)
    for (long_, short), n in sizes.most_common(20):
        if n < 10:
            break
        for name, scale in (("metres", 1.0), ("millimetres", 0.001), ("centimetres", 0.01), ("feet", 0.3048), ("inches", 0.0254)):
            if _module_like(long_ * scale, short * scale):
                return {"code": code, "name": name, "scale": scale, "inferred": True}
    return {"code": code, "name": "metres", "scale": 1.0, "inferred": True}


def _size_classes(rects, scale):
    """Rectangles grouped by size (to 2 cm), most numerous first; only classes of 5 or more."""
    groups = collections.defaultdict(list)
    for r in rects:
        groups[(round(r[2] * scale / 0.02), round(r[3] * scale / 0.02))].append(r)
    out = []
    for (lk, sk), rs in groups.items():
        if len(rs) < 5:
            continue
        long_m = sum(r[2] for r in rs) / len(rs) * scale
        short_m = sum(r[3] for r in rs) / len(rs) * scale
        out.append({"long": round(long_m, 3), "short": round(short_m, 3), "count": len(rs),
                    "layers": dict(collections.Counter(r[5] for r in rs).most_common(12)), "moduleLike": _module_like(long_m, short_m)})
    out.sort(key=lambda c: (-c["moduleLike"], -c["count"]))
    return out[:12]


def _class_kept(r, scale, classes):
    return any(abs(r[2] * scale - c["long"]) <= 0.03 and abs(r[3] * scale - c["short"]) <= 0.03 for c in classes)


def _hints(layers, doc):
    """Words in layer names and the header that point at a coordinate system (L93, UTM31, RGF93, ...)."""
    words = collections.Counter()
    for name in layers:
        for m in re.finditer(r"(?<![A-Za-z])(L93|LAMB(?:ERT)?\s?93|RGF93|CC\d{2}|UTM\s?\d{1,2}[NS]?|ETRS89|WGS84|OSGB|BNG|RD\s?NEW|GK\d?|NAD83|SIRGAS)(?![A-Za-z])",
                             name, re.I):
            words[m.group(1).upper().replace(" ", "")] += 1
    return [w for w, _ in words.most_common(5)]
