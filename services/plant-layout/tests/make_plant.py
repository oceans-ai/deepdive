"""A made-up PV plant as a DXF, for tests: stations of single-axis trackers running north-south, each tracker two
tables of modules either side of a drive gap, drawn as blocks (two trackers per block, like many real layouts) or as
plain outlines.

    python make_plant.py out.dxf [--units m|mm] [--labels none|text|attrib] [--local] [--plain] [--hint L93]

The plant is placed at a made-up Lambert-93 position (or at 0, 0 with --local). Returns the truth for checks.
"""
import argparse
import json

import ezdxf

MODULE = (2.0, 1.0)            # long (across the tracker, east-west), short (along it)
PITCH_ALONG = 1.02             # module spacing along a tracker
ROW_PITCH = 5.5                # tracker spacing east-west
DRIVE_GAP = 1.6
ORIGIN_L93 = (655000.0, 6745000.0)


def make(path, units="m", labels="none", local=False, plain=False, hint="L93", stations=3, rows=6, per_table=12):
    k = 1000.0 if units == "mm" else 1.0
    doc = ezdxf.new("R2010")
    doc.header["$INSUNITS"] = 4 if units == "mm" else 6
    msp = doc.modelspace()
    ox, oy = (0.0, 0.0) if local else ORIGIN_L93
    truth = {"modules": 0, "rows": 0, "stations": stations, "perRow": 2 * per_table, "rowLabels": {}}
    L, W = MODULE

    def tracker_rects(x0, y_top):
        """Module outlines of one tracker whose north end is at y_top, centred on x0 (metres)."""
        out = []
        y = y_top
        for half in range(2):
            for i in range(per_table):
                cy = y - W / 2
                out.append([(x0 - L / 2, cy - W / 2), (x0 + L / 2, cy - W / 2), (x0 + L / 2, cy + W / 2), (x0 - L / 2, cy + W / 2)])
                y -= PITCH_ALONG
            y -= DRIVE_GAP
        return out

    # attribute labels name one tracker, so each block holds one; otherwise two (like many real layouts)
    pair = (0.0,) if labels == "attrib" else (0.0, ROW_PITCH)
    if not plain:
        blk = doc.blocks.new("TRACKER_PAIR")
        for dx in pair:
            for pts in tracker_rects(dx, 0.0):
                blk.add_lwpolyline([(px * k, py * k) for px, py in pts], close=True, dxfattribs={"layer": "0"})
        blk.add_line((ROW_PITCH / 2 * k, 0), (ROW_PITCH / 2 * k, -30 * k), dxfattribs={"layer": "0"})   # not a module
        if labels == "attrib":
            blk.add_attdef("ROW", (0, 1.0 * k), dxfattribs={"height": 0.5 * k})

    for s in range(stations):
        layer = f"PV-{hint}-ST{s + 1}-TRK" if hint else f"PV-ST{s + 1}-TRK"
        doc.layers.add(layer)
        sx = ox + s * (rows * ROW_PITCH + 12.0)
        n = 0
        for r in range(0, rows, 2):
            x = sx + r * ROW_PITCH
            for ry, y_top in enumerate((oy + 60.0, oy)):
                if plain:
                    for dx in (0.0, ROW_PITCH):
                        for pts in tracker_rects(x + dx, y_top):
                            msp.add_lwpolyline([(px * k, py * k) for px, py in pts], close=True, dxfattribs={"layer": layer})
                else:
                    for dx in (0.0, ROW_PITCH)[:2 // len(pair)]:
                        ins = msp.add_blockref("TRACKER_PAIR", ((x + dx) * k, y_top * k), dxfattribs={"layer": layer})
                        if labels == "attrib":
                            label = f"S{s + 1}-R{r + int(dx / ROW_PITCH) + 1:02d}{'N' if ry == 0 else 'S'}"
                            ins.add_auto_attribs({"ROW": label})
                            truth["rowLabels"][label] = True
                if labels == "text":
                    for dx in (0.0, ROW_PITCH):
                        n_text = f"ST{s + 1}.R{int((x + dx - sx) / ROW_PITCH) + 1:02d}{'N' if ry == 0 else 'S'}"
                        msp.add_text(n_text, dxfattribs={"height": 0.4 * k, "layer": "LABELS", "insert": ((x + dx - 0.6) * k, (y_top + 0.6) * k)})
                n += 2
        truth["rows"] += n * 1
        truth["modules"] += n * 2 * per_table
        msp.add_text(f"ST {s + 1}", dxfattribs={"height": 1.5 * k, "layer": "LABELS", "insert": ((sx + 2) * k, (oy + 95) * k)})
    msp.add_text("Made-up test plant", dxfattribs={"height": 3 * k, "layer": "TITLE", "insert": (ox * k, (oy + 110) * k)})
    msp.add_lwpolyline([(ox * k - 20 * k, oy * k - 40 * k), ((ox + 200) * k, oy * k - 40 * k), ((ox + 200) * k, (oy + 100) * k),
                        (ox * k - 20 * k, (oy + 100) * k)], close=True, dxfattribs={"layer": "FENCE"})
    doc.saveas(path)
    truth["origin"] = [ox, oy]
    return truth


def make_kmz(dxf_path, out):
    """A plain-outline DXF made by make() (Lambert-93) written as a KMZ: its closed outlines as polygons and its texts as
    named points, in latitude and longitude, a folder per layer (as Google Earth and GIS tools export them)."""
    import zipfile
    from pyproj import Transformer
    to_ll = Transformer.from_crs(2154, 4326, always_xy=True)
    folders = {}
    for e in ezdxf.readfile(dxf_path).modelspace():
        layer = e.dxf.layer
        if e.dxftype() == "LWPOLYLINE" and e.closed:
            pts = [(p[0], p[1]) for p in e.get_points("xy")]
            ring = " ".join(f"{lon:.8f},{lat:.8f},0" for lon, lat in (to_ll.transform(x, y) for x, y in pts + [pts[0]]))
            folders.setdefault(layer, []).append("<Placemark><Polygon><outerBoundaryIs><LinearRing><coordinates>"
                                                 f"{ring}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>")
        elif e.dxftype() == "TEXT":
            lon, lat = to_ll.transform(e.dxf.insert.x, e.dxf.insert.y)
            folders.setdefault(layer, []).append(f"<Placemark><name>{e.dxf.text}</name><Point><coordinates>{lon:.8f},{lat:.8f},0"
                                                 "</coordinates></Point></Placemark>")
    body = "".join(f"<Folder><name>{name}</name>{''.join(items)}</Folder>" for name, items in folders.items())
    with zipfile.ZipFile(out, "w") as z:
        z.writestr("doc.kml", '<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>'
                              f"<name>Made-up plant</name>{body}</Document></kml>")


if __name__ == "__main__":
    a = argparse.ArgumentParser()
    a.add_argument("out")
    a.add_argument("--units", default="m")
    a.add_argument("--labels", default="none")
    a.add_argument("--local", action="store_true")
    a.add_argument("--plain", action="store_true")
    a.add_argument("--hint", default="L93")
    o = a.parse_args()
    print(json.dumps(make(o.out, o.units, o.labels, o.local, o.plain, o.hint)))
