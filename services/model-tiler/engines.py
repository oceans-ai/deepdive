"""Tiling engines behind one contract, so engines can be swapped or added (including a customer's own).

Every engine takes a source (a folder holding the uploaded model, unpacked) and produces either an OGC 3D Tiles
tileset (1.0 or 1.1) or a single GLB, in an output folder. The service then stores the output as one archive
(.3tz) and serves tiles from it.

    result = ENGINES[name].run(source_dir, out_dir, options) -> Result

Engines
  passthrough   a small GLB/glTF shown as it is (no tiling)
  pretiled      an already-tiled model (tileset.json or .3tz) exported by Metashape, RealityCapture, Cesium ion or
                any other tiler; checked and stored as it is
  obj2tiles     OpenDroneMap Obj2Tiles (OBJ in), run unmodified as a separate process
  mago          Gaia3D mago 3D Tiler (OBJ, FBX, glTF/GLB, ...), run unmodified as a separate process
  http:<id>     an external engine reachable over HTTP (configuration/tiling.engines), see HttpEngine
"""
import glob
import json
import os
import re
import shutil
import subprocess
import time
import zipfile
from dataclasses import dataclass, field


# the installation's limits for an engine run (security review A8: a request names none of them)
ENGINE_SECONDS = int(os.environ.get('TILER_ENGINE_SECONDS', 6 * 3600))
MAGO_MEMORY = os.environ.get('TILER_MAGO_MEMORY', '7g') if re.fullmatch(r'\d{1,3}[gm]', os.environ.get('TILER_MAGO_MEMORY', '7g')) else '7g'


@dataclass
class Result:
    format: str                       # '3dtiles' or 'glb'
    entry: str                        # path inside out_dir: 'tileset.json' or 'model.glb'
    stats: dict = field(default_factory=dict)


class EngineError(Exception):
    pass


MESH_EXTENSIONS = ('.obj', '.fbx', '.dae', '.3ds', '.glb', '.gltf')


def find(source_dir, *patterns):
    for pattern in patterns:
        hits = sorted(glob.glob(os.path.join(source_dir, '**', pattern), recursive=True))
        if hits:
            return hits[0]
    return None


def tileset_stats(tileset_path):
    """Node count, depth and root error of a tileset; fails if files it points to are missing."""
    stats = {'nodes': 0, 'depth': 0}
    base, missing = os.path.dirname(tileset_path), []

    def walk(tile, depth):
        stats['nodes'] += 1
        stats['depth'] = max(stats['depth'], depth)
        # every file the tileset points to must be there (an engine can report success without writing them all)
        for content in [tile.get('content') or {}] + (tile.get('contents') or []):
            uri = content.get('uri') or content.get('url')
            if uri and '://' not in uri and '{' not in uri and not os.path.exists(os.path.join(base, uri.split('?')[0])):
                missing.append(uri)
        for child in tile.get('children') or []:
            walk(child, depth + 1)
    with open(tileset_path) as f:
        ts = json.load(f)
    walk(ts['root'], 1)
    if missing:
        raise EngineError(f"The tileset is incomplete: {len(missing)} of its files are missing (e.g. {missing[0]})")
    stats['rootGeometricError'] = ts['root'].get('geometricError')
    stats['version'] = (ts.get('asset') or {}).get('version')
    return stats


def run(cmd, log_path, timeout):
    started = time.time()
    with open(log_path, 'a') as log:
        log.write(f"$ {' '.join(cmd)}\n")
        log.flush()
        proc = subprocess.run(cmd, stdout=log, stderr=subprocess.STDOUT, timeout=timeout)
    if proc.returncode in (-9, 137):
        raise EngineError(f"{os.path.basename(cmd[0])} ran out of memory; the model needs a tiler with more memory")
    if proc.returncode != 0:
        raise EngineError(f"{os.path.basename(cmd[0])} exited with {proc.returncode}{engine_reason(log_path)}")
    return round(time.time() - started, 1)


def engine_reason(log_path):
    """The engine's own error from its log (the last exception or error line), without temporary paths."""
    try:
        with open(log_path, errors='replace') as f:
            lines = f.readlines()[-200:]
    except OSError:
        return ''
    found = [l.strip() for l in lines if re.search(r'exception|error|!>', l, re.I) and not l.strip().startswith('at ')]
    if not found:
        return ''
    reason = re.sub(r"'(?:[^']*/)?([^'/]+)'", r"'\1'", found[-1].lstrip('!> ').strip())   # quoted paths: file name only
    reason = re.sub(r"(?:/[^\s/']+)+/", '', reason)                                            # other paths: drop folders
    return f': {reason[:200]}'


def complete_materials(obj_path):
    """Write the material files an OBJ refers to but which were not uploaded (a bare .obj), so engines don't stop
    on them. CAD exporters (e.g. Autodesk) often name materials by colour ("152,170,175"); those keep their colour,
    others are grey. Returns a note for the model's stats, or None."""
    libs, materials = [], []
    with open(obj_path, errors='replace') as f:
        for line in f:
            if line.startswith('mtllib '):
                libs.append(line[7:].strip())
            elif line.startswith('usemtl '):
                name = line[7:].strip()
                if name not in materials:
                    materials.append(name)
    missing = [lib for lib in libs if not os.path.exists(os.path.join(os.path.dirname(obj_path), lib))]
    if not missing:
        return None
    def colour(name):
        parts = re.findall(r'\d+(?:\.\d+)?', name)
        if len(parts) == 3 and all(float(p) <= 255 for p in parts):
            scale = 255 if any(float(p) > 1 for p in parts) else 1
            return ' '.join(f'{float(p) / scale:.4f}' for p in parts)
        return '0.7000 0.7000 0.7000'
    body = ''.join(f'newmtl {m}\nKa 0 0 0\nKd {colour(m)}\nKs 0 0 0\nd 1\nillum 1\n\n' for m in materials)
    for lib in missing:
        target = os.path.realpath(os.path.join(os.path.dirname(obj_path), lib))
        if os.path.dirname(target) != os.path.realpath(os.path.dirname(obj_path)):
            raise EngineError('The model refers to a material file outside its folder')
        with open(target, 'w') as f:
            f.write(body)
    return f"Material file {', '.join(missing)} was not uploaded; made one from the {len(materials)} material names"


class Passthrough:
    name = 'passthrough'
    title = 'Show as one model (small models)'

    def run(self, source_dir, out_dir, options):
        src = find(source_dir, '*.glb', '*.gltf')
        if not src:
            raise EngineError('No .glb or .gltf file found')
        if src.endswith('.gltf'):      # keep buffers and textures next to it
            shutil.copytree(os.path.dirname(src), out_dir, dirs_exist_ok=True)
            return Result('glb', os.path.relpath(src, os.path.dirname(src)))
        shutil.copy(src, os.path.join(out_dir, 'model.glb'))
        return Result('glb', 'model.glb', {'sizeMB': round(os.path.getsize(src) / 1048576, 1)})


class PreTiled:
    name = 'pretiled'
    title = 'Already tiled (3D Tiles from another tool)'

    def run(self, source_dir, out_dir, options):
        archive = find(source_dir, '*.3tz')
        if archive:
            with zipfile.ZipFile(archive) as z:
                z.extractall(out_dir)
        else:
            tileset = find(source_dir, 'tileset.json')
            if not tileset:
                raise EngineError('No tileset.json or .3tz found in the upload')
            shutil.copytree(os.path.dirname(tileset), out_dir, dirs_exist_ok=True)
        tileset = find(out_dir, 'tileset.json')
        if not tileset:
            raise EngineError('The archive has no tileset.json')
        try:
            stats = tileset_stats(tileset)
        except (ValueError, KeyError) as e:
            raise EngineError(f'tileset.json is not a valid 3D Tiles tileset: {e}')
        return Result('3dtiles', os.path.relpath(tileset, out_dir), stats)


class Obj2Tiles:
    name = 'obj2tiles'
    title = 'Obj2Tiles (OBJ meshes)'
    binary = os.environ.get('OBJ2TILES', '/opt/obj2tiles/Obj2Tiles')

    def run(self, source_dir, out_dir, options):
        obj = find(source_dir, '*.obj')
        if not obj:
            raise EngineError('Obj2Tiles needs an .obj file (with its .mtl and textures)')
        note = complete_materials(obj)
        # the engine's arguments, memory and time limit are the installation's, never a request's (security review A8)
        seconds = run([self.binary, '--preset', 'standard', obj, out_dir], os.path.join(out_dir, '..', 'engine.log'), ENGINE_SECONDS)
        tileset = find(out_dir, 'tileset.json')
        if not tileset:
            raise EngineError('Obj2Tiles produced no tileset.json')
        return Result('3dtiles', os.path.relpath(tileset, out_dir),
                      {**tileset_stats(tileset), 'engineSeconds': seconds, **({'note': note} if note else {})})


class Mago:
    name = 'mago'
    title = 'mago 3D Tiler (OBJ, FBX, glTF, IFC, LAS, ...)'
    jar = os.environ.get('MAGO_JAR', '/opt/mago/mago-3d-tiler.jar')

    def run(self, source_dir, out_dir, options):
        src = find(source_dir, *[f'*{ext}' for ext in MESH_EXTENSIONS])
        if not src:
            raise EngineError('No supported model file found')
        input_type = {'.glb': 'glb', '.gltf': 'gltf'}.get(os.path.splitext(src)[1].lower(), os.path.splitext(src)[1][1:].lower())
        note = complete_materials(src) if input_type == 'obj' else None
        seconds = run(['java', f"-Xmx{MAGO_MEMORY}", '-jar', self.jar, '-i', os.path.dirname(src), '-o', out_dir,
                       '-it', input_type], os.path.join(out_dir, '..', 'engine.log'), ENGINE_SECONDS)
        shutil.rmtree(os.path.join(out_dir, 'temp'), ignore_errors=True)
        tileset = find(out_dir, 'tileset.json')
        if not tileset:
            raise EngineError('mago produced no tileset.json')
        return Result('3dtiles', os.path.relpath(tileset, out_dir),
                      {**tileset_stats(tileset), 'engineSeconds': seconds, **({'note': note} if note else {})})


class HttpEngine:
    """An external tiling engine (a customer's own, or a service such as a self-hosted tiling pipeline).

    Contract: POST {url} with JSON {jobId, modelId, sourceUrl, sourceFormat, options, callbackUrl}; the engine
    downloads the source, tiles it, and POSTs to callbackUrl {jobId, status: 'ready'|'failed', resultUrl (a .3tz
    or zip of a tileset folder), error}. Authenticated with the shared secret in the X-Engine-Secret header both ways.
    Registered in Firestore configuration/tiling: {engines: [{id, title, url, secret}]}.
    """
    def __init__(self, config):
        self.name = f"http:{config['id']}"
        self.title = config.get('title') or config['id']
        self.config = config


ENGINES = {e.name: e for e in (Passthrough(), PreTiled(), Obj2Tiles(), Mago())}


def choose_engine(source_dir, requested=None, default='obj2tiles', small_glb_mb=50):
    """The engine for an upload: as requested, else by what was uploaded."""
    if requested and requested != 'auto':
        return requested
    if find(source_dir, 'tileset.json', '*.3tz'):
        return 'pretiled'
    glb = find(source_dir, '*.glb')
    if glb and os.path.getsize(glb) <= small_glb_mb * 1048576:
        return 'passthrough'
    if default == 'obj2tiles' and not find(source_dir, '*.obj'):
        return 'mago'        # Obj2Tiles reads OBJ only
    return default
