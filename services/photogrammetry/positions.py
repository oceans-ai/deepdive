"""Where photos without GPS were taken, from their twins: a dual camera (senseFly's Duet T and the like) often writes
the position only on its visual image, and the thermal image of the same moment was taken from the same place. The
platform sends each thermal photo's visual twin (`positions`: [{name, path}]); the twin's EXIF (the first bytes of
the file: no need to fetch the whole photo) gives the place, and OpenDroneMap takes it as a geolocation file
(`--geo`: the CRS, then "name longitude latitude altitude" per line).
"""
import io
import os

from PIL import Image

HEAD = 256 * 1024          # EXIF sits in the first 64 KB of a JPEG; a little more for files with a big preview first
GPS_IFD = 0x8825


def _degrees(v, ref):
    try:
        d, m, s = (float(x) for x in v)
    except (TypeError, ValueError):
        return None
    out = d + m / 60 + s / 3600
    return -out if str(ref or '').upper() in ('S', 'W') else out


def gps_of(data):
    """(longitude, latitude, altitude or None) from a JPEG's first bytes; None without a position."""
    try:
        with Image.open(io.BytesIO(data)) as im:
            g = im.getexif().get_ifd(GPS_IFD)
    except Exception:
        return None
    if not g or 2 not in g or 4 not in g:
        return None
    lat, lon = _degrees(g.get(2), g.get(1)), _degrees(g.get(4), g.get(3))
    if lat is None or lon is None or (lat == 0 and lon == 0):
        return None
    alt = g.get(6)
    try:
        alt = float(alt) * (-1 if g.get(5) in (1, b'\x01') else 1) if alt is not None else None
    except (TypeError, ValueError):
        alt = None
    return lon, lat, alt


def has_gps(path):
    with open(path, 'rb') as f:
        return gps_of(f.read(HEAD)) is not None


def write_geo(images_dir, twins, read_head):
    """geo.txt in the photos' folder for the photos there without GPS whose twin has it. twins: {photo name: twin
    path}; read_head(path) -> the twin's first bytes. Returns how many photos it placed."""
    lines = []
    for name, twin in sorted(twins.items()):
        local = os.path.join(images_dir, name)
        if not os.path.exists(local) or has_gps(local):
            continue
        try:
            p = gps_of(read_head(twin))
        except Exception:
            p = None
        if p:
            lon, lat, alt = p
            lines.append(f'{name} {lon:.8f} {lat:.8f}' + (f' {alt:.3f}' if alt is not None else ''))
    if lines:
        with open(os.path.join(images_dir, 'geo.txt'), 'w') as f:
            f.write('EPSG:4326\n' + '\n'.join(lines) + '\n')
    return len(lines)
