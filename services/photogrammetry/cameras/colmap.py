"""COLMAP's sparse model (cameras and images, text or binary): what RealityCapture/RealityScan and Metashape export
as "COLMAP", and COLMAP itself. https://colmap.github.io/format.html

COLMAP's conventions are the platform's (model.py): world-to-camera rotation (a quaternion w x y z) and translation,
camera axes right-down-forward, pixel (0, 0) the top-left pixel's corner. The frame is COLMAP's own: local, unless
the exporting program placed it (then the person says in which CRS when uploading, C4b).

Before Metashape 2.3.0 build 21778 its COLMAP export had p1 and p2 the wrong way round (Metashape's own order):
`swap_p` puts them back when the person says the file came from an older Metashape.
"""
import os
import struct

from .model import CameraFormatError, document, from_quaternion, lens, transpose, apply

# id: (name, number of parameters)
MODELS = {0: ('SIMPLE_PINHOLE', 3), 1: ('PINHOLE', 4), 2: ('SIMPLE_RADIAL', 4), 3: ('RADIAL', 5), 4: ('OPENCV', 8),
          5: ('OPENCV_FISHEYE', 8), 6: ('FULL_OPENCV', 12), 7: ('FOV', 5), 8: ('SIMPLE_RADIAL_FISHEYE', 4),
          9: ('RADIAL_FISHEYE', 5), 10: ('THIN_PRISM_FISHEYE', 12), 11: ('RAD_TAN_THIN_PRISM_FISHEYE', 16)}
BY_NAME = {v[0]: (k, v[1]) for k, v in MODELS.items()}


def to_lens(model, width, height, p, swap_p=False):
    """A COLMAP camera to the platform's lens."""
    if model == 'SIMPLE_PINHOLE':
        out = lens('brown', width, height, p[0], p[0], p[1], p[2])
    elif model == 'PINHOLE':
        out = lens('brown', width, height, p[0], p[1], p[2], p[3])
    elif model == 'SIMPLE_RADIAL':
        out = lens('brown', width, height, p[0], p[0], p[1], p[2], k1=p[3])
    elif model == 'RADIAL':
        out = lens('brown', width, height, p[0], p[0], p[1], p[2], k1=p[3], k2=p[4])
    elif model == 'OPENCV':
        out = lens('brown', width, height, p[0], p[1], p[2], p[3], k1=p[4], k2=p[5], p1=p[6], p2=p[7])
    elif model == 'FULL_OPENCV':
        # fx fy cx cy k1 k2 p1 p2 k3 k4 k5 k6: k4-k6 are the rational model's denominator, which only zeros fit
        if any(abs(v) > 1e-12 for v in p[9:12]):
            raise CameraFormatError('COLMAP FULL_OPENCV lenses with rational terms (k4-k6) are not supported yet')
        out = lens('brown', width, height, p[0], p[1], p[2], p[3], k1=p[4], k2=p[5], p1=p[6], p2=p[7], k3=p[8])
    elif model == 'OPENCV_FISHEYE':
        out = lens('fisheye', width, height, p[0], p[1], p[2], p[3], k1=p[4], k2=p[5], k3=p[6], k4=p[7])
    elif model == 'SIMPLE_RADIAL_FISHEYE':
        out = lens('fisheye', width, height, p[0], p[0], p[1], p[2], k1=p[3])
    elif model == 'RADIAL_FISHEYE':
        out = lens('fisheye', width, height, p[0], p[0], p[1], p[2], k1=p[3], k2=p[4])
    else:
        raise CameraFormatError(f'COLMAP {model} lenses are not supported yet')
    if swap_p:
        out['p1'], out['p2'] = out['p2'], out['p1']
    return out


def _text_lines(path):
    with open(path, encoding='utf-8', errors='replace') as f:
        return [l.rstrip('\r\n') for l in f]


def read_text(folder):
    cams = {}
    for line in _text_lines(os.path.join(folder, 'cameras.txt')):
        if not line.strip() or line.lstrip().startswith('#'):
            continue
        parts = line.split()
        try:
            cams[parts[0]] = (parts[1], int(parts[2]), int(parts[3]), [float(v) for v in parts[4:]])
        except (IndexError, ValueError):
            raise CameraFormatError(f'cameras.txt: a line could not be read: {line[:80]}')
    images = []
    lines = [l for l in _text_lines(os.path.join(folder, 'images.txt')) if not l.lstrip().startswith('#')]
    i = 0
    while i < len(lines):
        line = lines[i]
        if not line.strip():
            i += 1
            continue
        parts = line.split(None, 9)
        if len(parts) < 10:
            raise CameraFormatError(f'images.txt: a line could not be read: {line[:80]}')
        try:
            q = [float(v) for v in parts[1:5]]
            t = [float(v) for v in parts[5:8]]
        except ValueError:
            raise CameraFormatError(f'images.txt: a line could not be read: {line[:80]}')
        images.append((parts[9].strip(), q, t, parts[8]))
        i += 2          # the image's 2D points follow on the next line (possibly empty)
    return cams, images


def _read(f, fmt):
    size = struct.calcsize(fmt)
    data = f.read(size)
    if len(data) != size:
        raise CameraFormatError('A COLMAP binary file ends early')
    return struct.unpack(fmt, data)


def read_binary(folder):
    cams = {}
    with open(os.path.join(folder, 'cameras.bin'), 'rb') as f:
        (n,) = _read(f, '<Q')
        for _ in range(n):
            cid, mid, w, h = _read(f, '<iiQQ')
            if mid not in MODELS:
                raise CameraFormatError(f'COLMAP lens model {mid} is not known')
            name, k = MODELS[mid]
            cams[str(cid)] = (name, w, h, list(_read(f, f'<{k}d')))
    images = []
    with open(os.path.join(folder, 'images.bin'), 'rb') as f:
        (n,) = _read(f, '<Q')
        for _ in range(n):
            vals = _read(f, '<i7di')
            name = b''
            while True:
                ch = f.read(1)
                if not ch:
                    raise CameraFormatError('A COLMAP binary file ends early')
                if ch == b'\0':
                    break
                name += ch
            (npts,) = _read(f, '<Q')
            f.seek(npts * 24, 1)
            images.append((name.decode('utf-8', 'replace'), list(vals[1:5]), list(vals[5:8]), str(vals[8])))
    return cams, images


def find(folder):
    """The folder holding cameras/images (.txt or .bin): the folder itself, sparse/0, sparse or 0 below it."""
    for sub in ('', 'sparse/0', 'sparse', '0', 'colmap/sparse/0'):
        d = os.path.join(folder, sub)
        for ext in ('txt', 'bin'):
            if os.path.exists(os.path.join(d, f'cameras.{ext}')) and os.path.exists(os.path.join(d, f'images.{ext}')):
                return d, ext
    return None, None


def read(folder, software='COLMAP', swap_p=False):
    d, ext = find(folder)
    if not d:
        raise CameraFormatError('No COLMAP cameras and images files (cameras.txt and images.txt, or .bin)')
    cams, images = read_text(d) if ext == 'txt' else read_binary(d)
    lenses = {cid: to_lens(m, w, h, p, swap_p) for cid, (m, w, h, p) in cams.items()}
    cameras = []
    for name, q, t, cid in images:
        R = from_quaternion(*q)
        Rt = transpose(R)
        c = apply(Rt, t)
        cameras.append({'image': name.replace('\\', '/'), 'lens': cid, 'position': [-v for v in c], 'rotation': R})
    return document(software, f'colmap-{ext}', {'crs': None, 'offset': [0, 0, 0]}, lenses, cameras,
                    ['COLMAP models are in their own local frame: they are placed on the earth from the photos\' GPS or ground control'])
