"""Make an engine's tileset light to stream (runs after Obj2Tiles or mago; already-tiled uploads are left as they are).

1. A coarse first view: when the root tile holds more than COARSE_TRIANGLES (engines often keep most of the model
   there; Obj2Tiles barely simplifies CAD geometry), it is replaced by a heavily simplified copy of about that many
   triangles, and its geometric error is measured, so the viewer swaps in the detailed tiles once you zoom in and
   then only the ones in view.
2. Every tile is compressed with gltfpack (meshopt compression and quantization; the viewer decodes them), which
   typically makes geometry 5-10 times smaller with no visible difference.

A single GLB (passthrough) is compressed too.
"""
import json
import os
import struct
import subprocess
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from scipy.spatial import cKDTree

GLTFPACK = os.environ.get('GLTFPACK', '/opt/gltfpack/gltfpack')
COARSE_TRIANGLES = int(os.environ.get('COARSE_TRIANGLES', '100000'))
SAMPLES = 400_000


def pack(src, dst, *args):
    subprocess.run([GLTFPACK, '-i', src, '-o', dst, *args], check=True, capture_output=True, timeout=1800)


def compress_glb(path):
    """Compress one GLB in place; keep the original if gltfpack can't."""
    tmp = path + '.packed.glb'
    try:
        pack(path, tmp, '-cc')
        os.replace(tmp, path)
        return True
    except (subprocess.SubprocessError, OSError):
        if os.path.exists(tmp):
            os.remove(tmp)
        return False


def _glb_json(path):
    with open(path, 'rb') as f:
        head = f.read(20)
        return json.loads(f.read(struct.unpack('<I', head[12:16])[0]))


def triangle_count(path):
    js = _glb_json(path)
    count = 0
    for m in js.get('meshes', []):
        for p in m['primitives']:
            if p.get('mode', 4) != 4:
                continue
            a = js['accessors'][p['indices']] if 'indices' in p else js['accessors'][p['attributes']['POSITION']]
            count += a['count'] // 3
    return count


_TYPES = {5126: np.float32, 5125: np.uint32, 5123: np.uint16, 5121: np.uint8}
_SIZES = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}


def _triangles(path):
    """Triangles (n, 3, 3) of an uncompressed GLB, node transforms applied."""
    with open(path, 'rb') as f:
        data = f.read()
    jl = struct.unpack('<I', data[12:16])[0]
    js, binary = json.loads(data[20:20 + jl]), data[20 + jl + 8:]

    def read(i):
        a = js['accessors'][i]
        bv = js['bufferViews'][a['bufferView']]
        n = _SIZES[a['type']]
        arr = np.frombuffer(binary, _TYPES[a['componentType']], a['count'] * n, bv.get('byteOffset', 0) + a.get('byteOffset', 0))
        return arr.reshape(-1, n) if n > 1 else arr

    def matrix(node):
        if 'matrix' in node:
            return np.array(node['matrix'], dtype=np.float64).reshape(4, 4).T
        m = np.eye(4)
        if 'scale' in node:
            m = m @ np.diag([*node['scale'], 1.0])
        if 'rotation' in node:
            x, y, z, w = node['rotation']
            r = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                          [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                          [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
            rm = np.eye(4); rm[:3, :3] = r
            m = rm @ m
        if 'translation' in node:
            t = np.eye(4); t[:3, 3] = node['translation']
            m = t @ m
        return m

    out = []

    def visit(i, parent):
        node = js['nodes'][i]
        m = parent @ matrix(node)
        if 'mesh' in node:
            for p in js['meshes'][node['mesh']]['primitives']:
                if p.get('mode', 4) != 4:
                    continue
                v = read(p['attributes']['POSITION']).astype(np.float64)
                v = v @ m[:3, :3].T + m[:3, 3]
                idx = read(p['indices']).astype(np.int64).reshape(-1, 3) if 'indices' in p else np.arange(len(v)).reshape(-1, 3)
                out.append(v[idx])
        for c in node.get('children', []):
            visit(c, m)
    for i in js['scenes'][js.get('scene', 0)]['nodes']:
        visit(i, np.eye(4))
    return np.concatenate(out) if out else np.zeros((0, 3, 3))


def _sample(t, n, rng):
    area = 0.5 * np.linalg.norm(np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]), axis=1)
    k = rng.choice(len(t), n, p=area / area.sum())
    r1, r2 = rng.random(n), rng.random(n)
    s = np.sqrt(r1)
    tt = t[k]
    return (1 - s)[:, None] * tt[:, 0] + (s * (1 - r2))[:, None] * tt[:, 1] + (s * r2)[:, None] * tt[:, 2]


def deviation(original, simplified):
    """How far the simplified surface strays from the original (99th percentile of sampled distances, both ways)."""
    rng = np.random.default_rng(1)
    a, b = _sample(_triangles(original), SAMPLES, rng), _sample(_triangles(simplified), SAMPLES, rng)
    d = np.concatenate([cKDTree(b).query(a)[0], cKDTree(a).query(b)[0]])
    return float(np.percentile(d, 99))


def optimise_tileset(out_dir, entry):
    """Coarse first view and compressed tiles for the tileset at out_dir/entry. Returns figures for the model's stats."""
    tileset_path = os.path.join(out_dir, entry)
    base = os.path.dirname(tileset_path)
    with open(tileset_path) as f:
        ts = json.load(f)
    root = ts['root']
    stats = {}
    uri = (root.get('content') or {}).get('uri') or ''
    children = root.get('children') or []
    if uri.endswith('.glb') and children:
        src = os.path.join(base, uri)
        tris = triangle_count(src)
        if tris > COARSE_TRIANGLES * 1.5:
            ratio = f'{COARSE_TRIANGLES / tris:.5f}'
            coarse_rel = os.path.join(os.path.dirname(uri), 'coarse.glb')
            plain = os.path.join(base, 'coarse.plain.glb')
            pack(src, plain, '-noq', '-si', ratio, '-sa')                    # for measuring
            pack(src, os.path.join(base, coarse_rel), '-cc', '-si', ratio, '-sa')
            error = deviation(src, plain)
            os.remove(plain)
            # its measured error, with a margin. Engines' child errors can be far too high (Obj2Tiles copies its root's
            # error to tiles that hold nearly full detail); forcing the coarse view above them would make the viewer
            # skip it at the fitted view. Where a child's error is higher, the viewer goes past that level on
            # zooming in, while the coarse view stays on screen until the detail has loaded.
            root['geometricError'] = error * 1.5
            ts['geometricError'] = max(ts.get('geometricError') or 0, root['geometricError'] * 2)
            root['content'] = {'uri': coarse_rel.replace(os.sep, '/')}
            os.remove(src)                                                # its detail is in the children
            stats.update(coarseTriangles=triangle_count(os.path.join(base, coarse_rel)), coarseError=round(error, 3),
                         replacedRootTriangles=tris, rootGeometricError=round(root['geometricError'], 3))
            with open(tileset_path, 'w') as f:
                json.dump(ts, f)
    before = after = failed = 0
    glbs = [os.path.join(d, n) for d, _, names in os.walk(out_dir) for n in names
            if n.endswith('.glb') and n != 'coarse.glb']
    sizes = {p: os.path.getsize(p) for p in glbs}
    with ThreadPoolExecutor(int(os.environ.get("PACK_WORKERS", "4"))) as pool:   # memory: one gltfpack each
        results = list(pool.map(compress_glb, glbs))
    for p, ok in zip(glbs, results):
        before += sizes[p]
        after += os.path.getsize(p)
        failed += not ok
    first = os.path.join(base, (root.get('content') or {}).get('uri') or '')
    stats.update(uncompressedMB=round(before / 1048576, 1), compressedMB=round(after / 1048576, 1),
                 firstTileMB=round(os.path.getsize(first) / 1048576, 2) if os.path.isfile(first) else None)
    if failed:
        stats['uncompressedTiles'] = failed
    return stats


def optimise_glb(out_dir, entry):
    path = os.path.join(out_dir, entry)
    if not path.endswith('.glb'):         # a .gltf with separate files is served as it is
        return {}
    before = os.path.getsize(path)
    ok = compress_glb(path)
    return {'uncompressedMB': round(before / 1048576, 1), 'compressedMB': round(os.path.getsize(path) / 1048576, 1)} if ok else {}
