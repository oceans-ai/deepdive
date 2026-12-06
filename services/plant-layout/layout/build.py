"""From an extract (extract.py) and the user's choices to a named layout: the modules, grouped into tables (modules
touching or nearly), rows (tables in line, end to end: a tracker or a row of fixed tables) and stations (from the
module layers, or none), numbered by position and named by a pattern.

    settings = {
        size: index into extract.sizes (default: the most numerous module-like size),
        layers: [layer names] or None (all layers with that size),
        tableGap: m (modules closer than this are one table, default 0.5),
        rowGap: m (tables in line with a gap up to this are one row; default: from the drawing, between the two
                commonest gaps, e.g. a tracker's drive gap and the gap between trackers),
        stations: 'layer' | 'none' | 'auto' (default),
        labels: {rows: bool, modules: bool}   use the drawing's labels as row / module IDs where they are complete,
        pattern: '{station}-T{row:03}-M{module:02}' (default; without stations '{row}' and '{module}' only),
        numbering, strings, edits: see naming.py,
    }

    build(extract, settings) -> {modules, rows, stations, labels, summary, warnings}
      modules: [{id, station, row, index, string, x, y}]  metres in the drawing's frame (x, y: centre); string: index
                                                           into strings, or -1
      rows:    [{id, station, number, modules: [module indexes], axis: angle°, x0, y0, x1, y1}]
"""
import collections
import math
import re

from . import naming

DEFAULTS = {"size": None, "layers": None, "tableGap": 0.5, "rowGap": None, "stations": "auto",
            "labels": {"rows": False, "modules": False}, "pattern": None, "numbering": None, "strings": None, "edits": None}
PATTERN = "{station}-T{row:03}-M{module:02}"
PATTERN_NO_STATION = "T{row:03}-M{module:02}"
STATION_WORDS = r"PDT|PTR|PDL|INV|OND|ONDULEUR|STATION|ST|SS|TR|TRAFO|PCS|SKID|BLOCK|BLK|ZONE|SECTOR|AREA|PCU|ITS"


def settings_of(given):
    s = {**DEFAULTS, **{k: v for k, v in (given or {}).items() if v is not None}}
    s["labels"] = {**DEFAULTS["labels"], **(given or {}).get("labels", {})}
    return s


class _Union:
    def __init__(self, n):
        self.p = list(range(n))

    def find(self, a):
        while self.p[a] != a:
            self.p[a] = self.p[self.p[a]]
            a = self.p[a]
        return a

    def join(self, a, b):
        a, b = self.find(a), self.find(b)
        if a != b:
            self.p[max(a, b)] = min(a, b)


def build(ex, given=None):
    s = settings_of(given)
    scale = ex["units"]["scale"]
    warnings = []
    sizes = ex["sizes"]
    if not sizes:
        return _empty("No rectangles that could be modules were found in the drawing.")
    k = s["size"] if isinstance(s["size"], int) and 0 <= s["size"] < len(sizes) else 0
    size = sizes[k]
    if not size["moduleLike"]:
        warnings.append(f"The chosen size ({size['long']} × {size['short']} m) is not a usual PV module size.")
    layers = set(s["layers"]) if s["layers"] else set(size["layers"])

    # the modules: rectangles of that size on those layers, duplicates (same place) once
    seen = set()
    mods = []
    for r in ex["rects"]:
        if r[5] not in layers or abs(r[2] * scale - size["long"]) > 0.03 or abs(r[3] * scale - size["short"]) > 0.03:
            continue
        key = (round(r[0] * scale / 0.05), round(r[1] * scale / 0.05))
        if key in seen:
            continue
        seen.add(key)
        mods.append({"x": r[0] * scale, "y": r[1] * scale, "angle": r[4], "layer": r[5], "top": r[6]})
    if not mods:
        return _empty("No modules of the chosen size are on the chosen layers.")

    # one frame for the whole plant: u along the modules' long side, v across it
    angle = _dominant_angle([m["angle"] for m in mods])
    spread = [abs(((m["angle"] - angle + 90) % 180) - 90) for m in mods]
    if sum(1 for d in spread if d > 5) > 0.02 * len(mods):
        warnings.append("Modules are drawn at more than one angle: grouping uses the most common one.")
    ca, sa = math.cos(math.radians(angle)), math.sin(math.radians(angle))
    for m in mods:
        m["u"] = m["x"] * ca + m["y"] * sa
        m["v"] = -m["x"] * sa + m["y"] * ca
    L, W = size["long"], size["short"]

    tables = _tables(mods, L, W, float(s["tableGap"]))
    rows, gaps = _rows(mods, tables, L, W, s["rowGap"])
    stations, how = _stations(mods, rows, s["stations"], ex)
    if s["stations"] == "layer" and how != "layer":
        warnings.append("The module layers don't name stations: the modules are not grouped by station.")

    naming.number(mods, rows, angle, s["numbering"])
    labels = _labels(ex, mods, rows, scale, L)
    pattern = s["pattern"] or (PATTERN if len(stations) > 1 or (stations and stations[0]["key"]) else PATTERN_NO_STATION)
    named = naming.name(mods, rows, labels, s, pattern, W)
    ids = named["ids"]
    for ri, r in enumerate(rows):
        r["id"] = named["rowIds"][ri]
    warnings += named["problems"]

    out_mods = [{"id": ids[i], "station": m["station"], "row": m["row"], "index": m["index"], "string": named["stringOf"][i],
                 "x": round(m["x"], 3), "y": round(m["y"], 3)}
                for i, m in enumerate(mods)]
    out_rows = []
    for r in rows:
        us = [mods[i]["u"] for i in r["modules"]]
        vs = [mods[i]["v"] for i in r["modules"]]
        out_rows.append({"id": r["id"], "station": r["station"], "number": r["number"], "modules": r["modules"],
                         "u0": round(min(us) - L / 2, 3), "u1": round(max(us) + L / 2, 3), "v0": round(min(vs) - W / 2, 3), "v1": round(max(vs) + W / 2, 3)})
    per_row = collections.Counter(len(r["modules"]) for r in rows)
    return {
        "modules": out_mods, "rows": out_rows, "strings": named["strings"], "angle": round(angle, 3), "moduleSize": [size["long"], size["short"]],
        "stations": [{"key": st["key"], "name": st["name"], "rows": st["rows"], "modules": st["modules"]} for st in stations],
        "labels": labels["summary"],
        "summary": {"modules": len(mods), "tables": len(tables), "rows": len(rows), "stations": len(stations) if stations[0]["key"] else 0,
                    "stationsFrom": how, "modulesPerRow": dict(sorted(per_row.items())), "size": k, "layers": sorted(layers), **gaps,
                    "pattern": pattern, "sample": [ids[i] for i in _sample(mods, rows)], "strings": len(named["strings"]),
                    "numbering": naming.numbering_of(s["numbering"]), "edits": named["edits"]},
        "warnings": warnings,
    }


def _empty(why):
    return {"modules": [], "rows": [], "strings": [], "stations": [], "labels": {}, "angle": 0, "moduleSize": None,
            "summary": {"modules": 0, "tables": 0, "rows": 0, "stations": 0}, "warnings": [why]}


def _dominant_angle(angles):
    """The most common angle (mod 180), averaged around its peak."""
    bins = collections.Counter(round(a) % 180 for a in angles)
    peak = bins.most_common(1)[0][0]
    near = [a for a in angles if abs(((a - peak + 90) % 180) - 90) <= 2]
    # average on the doubled circle, so 179° and 1° average to 0°
    x = sum(math.cos(math.radians(2 * a)) for a in near)
    y = sum(math.sin(math.radians(2 * a)) for a in near)
    return (math.degrees(math.atan2(y, x)) / 2) % 180


def _grid(mods, cell):
    g = collections.defaultdict(list)
    for i, m in enumerate(mods):
        g[(int(m["u"] // cell), int(m["v"] // cell))].append(i)
    return g


def _tables(mods, L, W, gap):
    """Modules whose outlines are within gap of each other, as lists of module indexes."""
    cell = L + gap
    g = _grid(mods, cell)
    uf = _Union(len(mods))
    for (cu, cv), ids in g.items():
        near = [j for du in (-1, 0, 1) for dv in (-1, 0, 1) for j in g.get((cu + du, cv + dv), ())]
        for i in ids:
            a = mods[i]
            for j in near:
                if j <= i:
                    continue
                b = mods[j]
                # separation of two equal rectangles in the plant frame (u: long side)
                if abs(a["u"] - b["u"]) - L <= gap and abs(a["v"] - b["v"]) - W <= gap:
                    uf.join(i, j)
    groups = collections.defaultdict(list)
    for i in range(len(mods)):
        groups[uf.find(i)].append(i)
    return list(groups.values())


def _rows(mods, tables, L, W, gap):
    """Tables end to end in a line (same position across the line, same width) with gaps up to `gap`: one row.
    The line runs along whichever axis a table is longer in (a tracker of modules side by side runs along v).
    Without a gap given, it is set between the two commonest gaps between tables in a line (a tracker's drive gap
    and the gap between trackers), or a little over the commonest when there is one. When the drawing's blocks hold
    whole rows (some block holds tables in line), rows don't cross from one block reference to another."""
    info = []
    for t in tables:
        us = [mods[i]["u"] for i in t]
        vs = [mods[i]["v"] for i in t]
        u0, u1, v0, v1 = min(us) - L / 2, max(us) + L / 2, min(vs) - W / 2, max(vs) + W / 2
        info.append({"t": t, "u0": u0, "u1": u1, "v0": v0, "v1": v1, "along": "v" if (v1 - v0) >= (u1 - u0) else "u"})
    # the plant's usual line direction decides single-module tables
    along = collections.Counter(x["along"] for x in info if len(x["t"]) > 1).most_common(1)
    main = along[0][0] if along else "v"
    for x in info:
        if len(x["t"]) == 1:
            x["along"] = main
    for x in info:
        tops_ = {mods[i]["top"] for i in x["t"]}
        x["top"] = next(iter(tops_)) if len(tops_) == 1 and -1 not in tops_ else None
    pairs = []
    for ax in ("u", "v"):
        cross = "v" if ax == "u" else "u"
        group = sorted([i for i, x in enumerate(info) if x["along"] == ax], key=lambda i: (round((info[i][cross + "0"] + info[i][cross + "1"]) / 2, 1), info[i][ax + "0"]))
        # tables in the same line sit at the same cross position with the same cross width (to 0.3 m)
        lines = []
        for i in sorted(group, key=lambda i: (info[i][cross + "0"], info[i][cross + "1"])):
            x = info[i]
            for line in lines:
                y = info[line[0]]
                if abs(x[cross + "0"] - y[cross + "0"]) <= 0.3 and abs(x[cross + "1"] - y[cross + "1"]) <= 0.3:
                    line.append(i)
                    break
            else:
                lines.append([i])
        for ids in lines:
            ids.sort(key=lambda i: info[i][ax + "0"])
            for a, b in zip(ids, ids[1:]):
                pairs.append((a, b, info[b][ax + "0"] - info[a][ax + "1"]))
    counts = collections.Counter(round(g / 0.05) * 0.05 for _, _, g in pairs if 0 <= g <= 15)
    common = [(round(g, 2), n) for g, n in counts.most_common() if n >= max(3, 0.05 * len(pairs))]
    if gap is None:
        by_size = sorted(g for g, _ in common)
        gap = (by_size[0] + by_size[1]) / 2 if len(by_size) >= 2 else (by_size[0] * 1.5 + 0.1 if by_size else 3.0)
    gap = float(gap)
    in_block = [(a, b) for a, b, g in pairs if g <= gap and info[a]["top"] is not None and info[a]["top"] == info[b]["top"]]
    follow = len(in_block) >= max(1, 0.2 * sum(1 for _, _, g in pairs if g <= gap))
    uf = _Union(len(info))
    for a, b, g in pairs:
        if g <= gap and (not follow or (info[a]["top"] is not None and info[a]["top"] == info[b]["top"])):
            uf.join(a, b)
    groups = collections.defaultdict(list)
    for i in range(len(info)):
        groups[uf.find(i)].append(i)
    rows = []
    for ids in groups.values():
        members = [m for i in ids for m in info[i]["t"]]
        rows.append({"modules": members, "along": info[ids[0]]["along"]})
    return rows, {"gaps": [{"gap": g, "count": n} for g, n in common[:6]], "rowGap": round(gap, 2), "rowsFollowBlocks": follow}


def _stations(mods, rows, how, ex):
    """Stations from a numbered word in the module layers (VAL-STI-PDT2-4T → PDT2), else one unnamed group."""
    if how in ("auto", "layer"):
        names = {m["layer"] for m in mods}
        found = _layer_token(names)
        if found:
            key_of = found
            for r in rows:
                votes = collections.Counter(key_of.get(mods[i]["layer"]) for i in r["modules"])
                r["station"] = votes.most_common(1)[0][0]
            keys = sorted({r["station"] for r in rows}, key=_natural)
            out = []
            for k in keys:
                rs = [r for r in rows if r["station"] == k]
                out.append({"key": k, "name": _station_name(k), "rows": len(rs), "modules": sum(len(r["modules"]) for r in rs)})
            for r in rows:
                for i in r["modules"]:
                    mods[i]["station"] = r["station"]
            return out, "layer"
    for r in rows:
        r["station"] = ""
        for i in r["modules"]:
            mods[i]["station"] = ""
    return [{"key": "", "name": "", "rows": len(rows), "modules": len(mods)}], "none"


def _layer_token(names):
    """{layer: station key} when every module layer has one word-and-number token that varies between layers."""
    if len(names) < 2:
        return None
    per = {}
    for n in names:
        per[n] = {m.group(1).upper(): m.group(2).lstrip("0") or "0" for m in re.finditer(r"(?<![A-Za-z])([A-Za-z]{1,10})[ _]?0*(\d{1,3})(?![\dA-Za-z])", n)}
    words = collections.Counter(w for t in per.values() for w in t)
    best = None
    for w, n in words.items():
        if n != len(names):
            continue
        values = {per[x][w] for x in names}
        if len(values) < 2:
            continue
        score = (len(values), bool(re.fullmatch(STATION_WORDS, w)))
        if best is None or score > best[0]:
            best = (score, w)
    if not best:
        return None
    w = best[1]
    return {x: f"{w}{per[x][w]}" for x in names}


def _station_name(key):
    m = re.fullmatch(r"([A-Z]+)(\d+)", key)
    return f"{m.group(1)} {m.group(2)}" if m else key


def _natural(k):
    return [int(t) if t.isdigit() else t for t in re.split(r"(\d+)", k or "")]


def _labels(ex, mods, rows, scale, L):
    """Text in the drawing that could name modules (inside one) or rows (inside or beside one, within a module's
    length), and attribute tags on the blocks that hold modules."""
    texts = [t for t in ex["texts"] if t["text"].strip()]
    centre = {}
    for i, m in enumerate(mods):
        centre[(round(m["x"] / L), round(m["y"] / L))] = centre.get((round(m["x"] / L), round(m["y"] / L)), []) + [i]
    in_module = collections.defaultdict(list)
    near_row = collections.defaultdict(list)
    row_of = {i: m["row"] for i, m in enumerate(mods)}
    tops = collections.defaultdict(set)
    for i, m in enumerate(mods):
        if m["top"] >= 0:
            tops[m["top"]].add(m["row"])
    attr_tags = collections.Counter()
    by_row_attr = collections.defaultdict(list)
    for t in texts:
        x, y = t["x"] * scale, t["y"] * scale
        if t["kind"] == "attrib" and t.get("top", -1) not in tops:
            continue                      # attributes of other blocks (survey points, symbols)
        if re.fullmatch(r"[-+]?\d+[.,]\d+", t["text"]):
            continue                      # measurements, levels
        if t["kind"] == "attrib":
            attr_tags[t.get("tag", "")] += 1
            rs = tops[t["top"]]
            if len(rs) == 1:
                by_row_attr[(t.get("tag", ""), next(iter(rs)))].append(t["text"])
            continue
        best, bd = None, None
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for i in centre.get((round(x / L) + dx, round(y / L) + dy), ()):
                    d = math.hypot(mods[i]["x"] - x, mods[i]["y"] - y)
                    if bd is None or d < bd:
                        best, bd = i, d
        if best is not None and bd <= L * 0.5:
            in_module[best].append(t["text"])
        elif best is not None and bd <= L * 1.5:
            near_row[row_of[best]].append(t["text"])
    row_labels = {}
    for r, ts in near_row.items():
        if len(set(ts)) == 1:
            row_labels[r] = ts[0]
    # attributes: the tag that labels the most rows, one value per row
    attr_rows = collections.defaultdict(dict)
    for (tag, r), vals in by_row_attr.items():
        if len(set(vals)) == 1:
            attr_rows[tag][r] = vals[0]
    best_tag = max(attr_rows, key=lambda k: len(attr_rows[k]), default=None)
    if best_tag and len(attr_rows[best_tag]) > len(row_labels):
        row_labels = attr_rows[best_tag]
    module_labels = {i: ts[0] for i, ts in in_module.items() if len(set(ts)) == 1}
    unique_rows = len(set(row_labels.values())) == len(row_labels)
    unique_mods = len(set(module_labels.values())) == len(module_labels)
    samples = list(dict.fromkeys(list(row_labels.values())[:6] + list(module_labels.values())[:6]))
    return {
        "rows": row_labels, "modules": module_labels,
        "summary": {"texts": len(texts), "rowsLabelled": len(row_labels), "rowsUnique": unique_rows, "rowsFrom": f"attribute {best_tag}" if best_tag and row_labels is attr_rows.get(best_tag) else "text",
                    "modulesLabelled": len(module_labels), "modulesUnique": unique_mods,
                    "attributeTags": dict(attr_tags.most_common(8)), "samples": samples[:10],
                    "stationLabels": sorted({t["text"] for t in texts if re.match(rf"^\s*({STATION_WORDS})[\s_-]?\d+\s*$", t["text"], re.I)}, key=_natural)[:20]},
    }


def _sample(mods, rows):
    if not rows:
        return []
    r = rows[0]
    picks = [r["modules"][0], r["modules"][-1]]
    if len(rows) > 1:
        picks.append(rows[-1]["modules"][-1])
    return picks
