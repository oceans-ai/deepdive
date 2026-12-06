"""Numbering and naming a layout's rows, strings and modules (build.py calls it once rows and stations are known).

    numbering = {
        ew: 'w-e' | 'e-w',            rows numbered west to east (or east to west) ...
        ns: 'n-s' | 's-n',            ... and north to south (or south to north). Rows running north-south are numbered
                                      column by column (ew first, ns within a column); rows running east-west line by
                                      line (ns first, ew within a line).
        snake: bool,                  alternate the second direction from one column (line) to the next
        scope: 'station' | 'plant',   start again in each station, or carry on through the plant (stations in order)
        rowStart: 1,
        moduleFrom: 'start' | 'end',  modules from the north (west) end of their row, or the other end
        moduleStart: 1,
    }
    strings = { size: n }             each row's modules, in order, in strings of n (none when not set)
    edits = [ ... ]                   applied in order, after the automatic naming; modules are found by position
                                      (drawing metres, the nearest module within a little under a module's width;
                                      a position is {x, y} — Firestore keeps no arrays in arrays — or [x, y]):
        { op: 'renumber-rows', at: [pos, ...], start }      the rows holding these modules, in this order, from start
        { op: 'row-id', at: pos, id }                       the ID of the row holding this module (its modules follow)
        { op: 'string', at: [pos, ...] }                    these modules make one string (per row they are in)
        { op: 'module-id', at: pos, id, continue }          this module's ID; with continue, the rest of its row
                                                            carries on from the number at the end of the ID
        { op: 'ids', map: [{x, y, id}, ...] }               IDs from a list (an imported CSV)

The pattern's tokens: {station}, {row}, {string}, {smodule} (module within its string), {module} (within its row),
with Python format specs ({row:03}). The row ID is the pattern up to its last {station} or {row} token, the string ID
up to its {string} token.
"""
import collections
import math
import re

NUMBERING = {"ew": "w-e", "ns": "n-s", "snake": False, "scope": "station", "rowStart": 1, "moduleFrom": "start", "moduleStart": 1}
ROW_TOKENS = re.compile(r"\{(station|row)(:[^}]*)?\}")
STRING_TOKEN = re.compile(r"\{string(:[^}]*)?\}")
MODULE_TOKENS = re.compile(r"\{(module|smodule)(:[^}]*)?\}")


def numbering_of(n):
    out = {**NUMBERING, **{k: v for k, v in (n or {}).items() if v is not None}}
    for k in ("rowStart", "moduleStart"):
        try:
            out[k] = int(out[k])
        except (TypeError, ValueError):
            out[k] = 1
    return out


def _natural(k):
    return [int(t) if t.isdigit() else t for t in re.split(r"(\d+)", k or "")]


def _pitch(values):
    """Half the usual spacing between neighbouring values: values closer than this count as one column (line)."""
    v = sorted(values)
    gaps = sorted(b - a for a, b in zip(v, v[1:]) if b - a > 0.5)
    return max(1.0, gaps[len(gaps) // 2] / 2) if gaps else 1.0


def number(mods, rows, angle, opts):
    """Row numbers (within stations or through the plant) and module numbers within rows, as the options say."""
    o = numbering_of(opts)
    for r in rows:
        xs = [mods[i]["x"] for i in r["modules"]]
        ys = [mods[i]["y"] for i in r["modules"]]
        r["cx"], r["cy"] = sum(xs) / len(xs), sum(ys) / len(ys)
        along_angle = angle + (90 if r["along"] == "v" else 0)
        r["ns"] = abs(math.sin(math.radians(along_angle))) >= abs(math.cos(math.radians(along_angle)))
    columns = sum(r["ns"] for r in rows) >= len(rows) / 2          # rows run north-south: numbered by column
    px, py = _pitch([r["cx"] for r in rows]), _pitch([r["cy"] for r in rows])
    sx = 1 if o["ew"] == "w-e" else -1                              # sort keys: ascending x is west to east
    sy = -1 if o["ns"] == "n-s" else 1                              # ascending -y is north to south
    by_station = collections.defaultdict(list)
    for r in rows:
        by_station[r["station"]].append(r)
    n = o["rowStart"]
    for st in sorted(by_station, key=_natural):
        rs = by_station[st]
        if columns:
            first, second = (lambda r: sx * round(r["cx"] / px)), (lambda r: sy * r["cy"])
        else:
            first, second = (lambda r: sy * round(r["cy"] / py)), (lambda r: sx * r["cx"])
        groups = collections.defaultdict(list)
        for r in rs:
            groups[first(r)].append(r)
        ordered = []
        for gi, g in enumerate(sorted(groups)):
            line = sorted(groups[g], key=second)
            ordered += line[::-1] if o["snake"] and gi % 2 else line
        if o["scope"] != "plant":
            n = o["rowStart"]
        for r in ordered:
            r["number"] = n
            n += 1
    for ri, r in enumerate(rows):
        if r["ns"]:
            order = sorted(r["modules"], key=lambda i: (-round(mods[i]["y"], 1), mods[i]["x"]))
        else:
            order = sorted(r["modules"], key=lambda i: (round(mods[i]["x"], 1), -mods[i]["y"]))
        if o["moduleFrom"] == "end":
            order.reverse()
        r["modules"] = order
        for k, i in enumerate(order):
            mods[i]["row"] = ri
            mods[i]["index"] = o["moduleStart"] + k


class _Finder:
    """The module nearest a position (drawing metres), within tol."""

    def __init__(self, mods, tol):
        self.mods, self.tol, self.cell = mods, tol, max(tol * 2, 1.0)
        self.grid = collections.defaultdict(list)
        for i, m in enumerate(mods):
            self.grid[(int(m["x"] // self.cell), int(m["y"] // self.cell))].append(i)

    def at(self, p):
        try:
            x, y = (float(p["x"]), float(p["y"])) if isinstance(p, dict) else (float(p[0]), float(p[1]))
        except (TypeError, ValueError, IndexError):
            return None
        cx, cy = int(x // self.cell), int(y // self.cell)
        best, bd = None, self.tol
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for i in self.grid.get((cx + dx, cy + dy), ()):
                    d = math.hypot(self.mods[i]["x"] - x, self.mods[i]["y"] - y)
                    if d <= bd:
                        best, bd = i, d
        return best


def _split(pattern):
    """(row part, string part, module part) of a pattern: "{station}-T{row:03}" "-S{string}" "-M{smodule:02}"."""
    ends = [m.end() for m in ROW_TOKENS.finditer(pattern)]
    cut = ends[-1] if ends else 0
    rest = pattern[cut:]
    s = STRING_TOKEN.search(rest)
    if s:
        return pattern[:cut], rest[:s.end()], rest[s.end():]
    return pattern[:cut], "", rest


def _fill(part, values):
    return part.format(**values)


def _continue(id_, steps):
    """The ID with the number at its end moved on by steps, keeping its width (A-07 → A-08), or None."""
    m = re.search(r"(\d+)(\D*)$", id_)
    if not m:
        return None
    width = len(m.group(1))
    return f"{id_[:m.start(1)]}{int(m.group(1)) + steps:0{width}d}{m.group(2)}"


def name(mods, rows, labels, settings, pattern, module_width):
    """IDs for modules, rows and strings: the pattern, the drawing's labels where asked for, then the edits.
    Returns {ids, rowIds, strings: [id], stringOf: [index or -1], edits: [summaries], problems}."""
    problems = []
    edits = settings.get("edits") or []
    find = _Finder(mods, module_width * 0.45)
    summaries = []

    # row numbers, row IDs and strings from edits that shape them
    row_id_override = {}
    boxed = {}                                  # module → its boxed string's key
    for k, e in enumerate(edits):
        op = e.get("op")
        if op == "renumber-rows":
            seen, missing = [], 0
            for p in e.get("at") or []:
                i = find.at(p)
                if i is None:
                    missing += 1
                elif mods[i]["row"] not in seen:
                    seen.append(mods[i]["row"])
            start = int(e.get("start") or 1)
            for n, ri in enumerate(seen):
                rows[ri]["number"] = start + n
            summaries.append({"op": op, "text": f"{len(seen)} rows renumbered from {start}", "missing": missing})
        elif op == "row-id":
            i = find.at(e.get("at"))
            if i is not None and str(e.get("id") or "").strip():
                row_id_override[mods[i]["row"]] = str(e["id"]).strip()
            summaries.append({"op": op, "text": f"Row named {str(e.get('id') or '').strip()}", "missing": 0 if i is not None else 1})
        elif op == "string":
            found = [find.at(p) for p in e.get("at") or []]
            got = [i for i in found if i is not None]
            for i in got:
                boxed[i] = k
            summaries.append({"op": op, "text": f"String of {len(got)} modules", "missing": len(found) - len(got)})

    # strings: boxed ones, then each row's other modules in strings of size n
    size = int((settings.get("strings") or {}).get("size") or 0)
    string_ids, string_pos, string_of = [], {}, [-1] * len(mods)
    per_string_index = [0] * len(mods)
    groups_by_row = []
    for ri, r in enumerate(rows):
        groups = collections.OrderedDict()
        n_free = 0
        for i in r["modules"]:
            if i in boxed:
                key = ("box", boxed[i])
            elif size > 0:
                key = ("size", n_free // size)
                n_free += 1
            else:
                continue
            groups.setdefault(key, []).append(i)
        ordered = sorted(groups.values(), key=lambda g: r["modules"].index(g[0]))
        groups_by_row.append(ordered)

    # the drawing's labels
    use_rows = settings.get("labels", {}).get("rows") and labels["rows"]
    use_mods = settings.get("labels", {}).get("modules") and labels["modules"]
    if use_rows and (len(labels["rows"]) < len(rows) or not labels["summary"]["rowsUnique"]):
        problems.append(f"Row labels in the drawing cover {len(labels['rows'])} of {len(rows)} rows"
                        f"{'' if labels['summary']['rowsUnique'] else ', with repeats'}: rows without one are numbered.")

    row_part, string_part, module_part = _split(pattern)
    if not re.search(r"\{row(:[^}]*)?\}", pattern) or not MODULE_TOKENS.search(pattern):
        problems.append("The pattern needs a row ({row}) and a module ({module} or {smodule}) token: the default one was used.")
        row_part, string_part, module_part = _split("{station}-T{row:03}-M{module:02}")
    if (STRING_TOKEN.search(pattern) or "{smodule" in pattern) and not size and not boxed:
        problems.append("The pattern uses strings, but none are set: set a string size or draw strings.")

    def values(m, r, s_num=0, s_idx=0):
        return {"station": m["station"], "row": r["number"], "module": m["index"], "string": s_num, "smodule": s_idx}

    ids = [None] * len(mods)
    row_ids = []
    bad = False
    for ri, r in enumerate(rows):
        first = mods[r["modules"][0]]
        try:
            rid = row_id_override.get(ri) or (labels["rows"].get(ri) if use_rows else None) or _fill(row_part, values(first, r)).rstrip("-_. ") or f"row {r['number']}"
        except (KeyError, ValueError, IndexError):
            rid, bad = f"row {r['number']}", True
        row_ids.append(rid)
        in_string = {}
        for sn, g in enumerate(groups_by_row[ri], 1):
            for si, i in enumerate(g, 1):
                in_string[i] = (sn, si)
        for i in r["modules"]:
            m = mods[i]
            sn, si = in_string.get(i, (0, 0))
            v = values(m, r, sn, si)
            try:
                sid = rid + _fill(string_part, v) if string_part else (f"{rid}-S{sn}" if sn else "")
                ids[i] = (sid if string_part else rid) + _fill(module_part, v)
            except (KeyError, ValueError, IndexError):
                sid, bad = (f"{rid}-S{sn}" if sn else ""), True
                ids[i] = f"{rid}-M{m['index']:02d}"
            if sn:
                if sid not in string_pos:
                    string_pos[sid] = len(string_ids)
                    string_ids.append(sid)
                string_of[i] = string_pos[sid]
                per_string_index[i] = si
    if bad:
        problems.append("Parts of the pattern could not be filled in: check its format specs.")
    if use_mods:
        for i, lab in labels["modules"].items():
            ids[i] = lab

    # IDs set by hand and from lists
    explicit = set()
    for e in edits:
        op = e.get("op")
        if op == "module-id":
            i = find.at(e.get("at"))
            new = str(e.get("id") or "").strip()
            if i is None or not new:
                summaries.append({"op": op, "text": f"Module named {new}", "missing": 1})
                continue
            ids[i] = new
            explicit.add(i)
            n_more = 0
            if e.get("continue"):
                r = rows[mods[i]["row"]]
                after = r["modules"][r["modules"].index(i) + 1:]
                for step, j in enumerate(after, 1):
                    if j in explicit:
                        break
                    nxt = _continue(new, step)
                    if nxt is None:
                        problems.append(f"{new} doesn't end in a number, so the row can't carry on from it.")
                        break
                    ids[j] = nxt
                    n_more += 1
            summaries.append({"op": op, "text": f"Module named {new}" + (f", and the next {n_more} in its row after it" if n_more else ""), "missing": 0})
        elif op == "ids":
            got = missing = 0
            for item in e.get("map") or []:
                item_id = item.get("id") if isinstance(item, dict) else (item[2] if len(item) >= 3 else None)
                i = find.at(item) if item_id is not None else None
                if i is None or not str(item_id).strip():
                    missing += 1
                    continue
                ids[i] = str(item_id).strip()
                explicit.add(i)
                got += 1
            summaries.append({"op": op, "text": f"IDs from a list: {got} modules", "missing": missing})

    lost = sum(s["missing"] for s in summaries)
    if lost:
        problems.append(f"{lost} edits refer to modules that are no longer in the layout (the module choice or the drawing changed).")
    dup = len(ids) - len(set(ids))
    if dup:
        problems.append(f"{dup} module IDs are repeated: check the pattern, the edits or the labels.")
    return {"ids": ids, "rowIds": row_ids, "strings": string_ids, "stringOf": string_of, "stringIndex": per_string_index,
            "edits": summaries, "problems": problems}

