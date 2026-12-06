"""Photogrammetry engines behind one contract (the plan's step C), so an engine can be swapped per kind of capture
after the bake-off (dev/bakeoff/photogrammetry.sh) without the platform noticing:

    result = ENGINES[name].run(work_dir, images_dir, options, progress) -> Result

An engine takes a folder of photos (with ground control, gcp_list.txt, when there is some) and gives back:
  mesh      a folder with a textured mesh (OBJ + MTL + textures) the model tiler takes as it is
  cameras   the cameras.json document (cameras/model.py): each photo's camera, where it was and which way it looked
            in the mesh's own frame (so findings marked on a photo can be put on the model), its lens, its place on
            earth when known
  quality   what the platform shows with the model: photos used of those given, points, reprojection error, ground
            sample distance, area, time
  files     other outputs worth keeping (orthophoto, the engine's own report, point cloud)
  frame     how the mesh's coordinates relate to the earth: {crs, offset: [x, y]} (mesh + offset = crs coordinates)

options: preset 'fast' | 'standard' | 'high'; capture 'nadir' (mapping, an orthophoto too) | 'structure' (around
or along a structure: no orthophoto); maxConcurrency.

Engines
  odm   OpenDroneMap 3.6.2 (AGPL-3.0; its GPU build where the machine has an NVIDIA GPU), run unmodified as a separate process from its own installation (/code)
"""
import json
import math
import os
import re
import signal
import subprocess
import time
from dataclasses import dataclass, field

from cameras import CameraFormatError
from cameras.opensfm import read as read_opensfm


@dataclass
class Result:
    mesh_dir: str
    mesh_entry: str
    cameras: dict                                    # the cameras.json document (cameras/model.py), or None
    quality: dict
    files: dict = field(default_factory=dict)        # name -> local path
    frame: dict = field(default_factory=dict)
    view: list = None                                # where a structure is seen from (mesh frame), for the first view


class EngineError(Exception):
    pass


ANSI = re.compile(r'\x1b\[[0-9;]*m')


class Cancelled(Exception):
    pass


# features at half the prepared photo's size in every preset: the photos are already shrunk for the lighter ones
# (prepare.py), and ODM's "medium" (a quarter) on a 2,000 px photo looks for features at 500 px, too coarse for
# structures; the presets differ in photo size, point cloud and mesh
PRESETS = {
    'fast': ['--feature-quality', 'high', '--pc-quality', 'low', '--mesh-size', '300000'],
    'standard': ['--feature-quality', 'high', '--pc-quality', 'medium', '--mesh-size', '600000'],
    'high': ['--feature-quality', 'high', '--pc-quality', 'high', '--mesh-size', '1200000'],
}

# the dense point cloud one step less dense, when it runs out of memory
PC_LOWER = {'ultra': 'high', 'high': 'medium', 'medium': 'low', 'low': 'lowest'}

# ODM's stages in order, with where each one leaves the job (percent) and what people are told
ODM_STAGES = [('dataset', 3, 'Reading the photos'), ('split', 4, 'Reading the photos'), ('merge', 4, 'Reading the photos'),
              ('opensfm', 35, 'Finding the cameras'), ('openmvs', 60, 'Building the dense point cloud'),
              ('odm_filterpoints', 63, 'Cleaning the point cloud'), ('odm_meshing', 72, 'Building the mesh'),
              ('mvs_texturing', 85, 'Texturing'), ('odm_georeferencing', 88, 'Placing it on the earth'),
              ('odm_dem', 90, 'Surface heights'), ('odm_orthophoto', 94, 'Orthophoto'), ('odm_report', 97, 'Quality report'),
              ('odm_postprocess', 98, 'Finishing')]


# small photos (thermal cameras: 640 x 512) have their features found at full size: half of 640 px finds too few
SMALL_PHOTO = 1200


def view_from(obj_path, cameras):
    """Where a structure is best first seen from: the direction from the mesh's middle to the cameras that
    photographed it (their mean, as unit directions); for an orbit, where they surround it and cancel out, the first
    photo's direction. In the mesh's frame; None without cameras in it."""
    cams = [c['position'] for c in cameras if len(c.get('position') or []) == 3]
    if not cams:
        return None
    lo, hi = [float('inf')] * 3, [float('-inf')] * 3
    with open(obj_path, 'rb') as f:
        for line in f:
            if line.startswith(b'v '):
                v = line.split()[1:4]
                for i in range(3):
                    x = float(v[i]); lo[i] = min(lo[i], x); hi[i] = max(hi[i], x)
    if lo[0] == float('inf'):
        return None
    mid = [(a + b) / 2 for a, b in zip(lo, hi)]

    def unit(v):
        n = math.sqrt(sum(x * x for x in v))
        return [x / n for x in v] if n > 1e-9 else None
    dirs = [d for d in (unit([c[i] - mid[i] for i in range(3)]) for c in cams) if d]
    if not dirs:
        return None
    mean = [sum(d[i] for d in dirs) / len(dirs) for i in range(3)]
    horiz = math.hypot(mean[0], mean[1])
    pick = mean if horiz > 0.3 else dirs[0]
    return [round(x, 4) for x in unit(pick)]


def memory_limit():
    """The memory this service may use: its container's limit, else the machine's."""
    limit = None
    for p in ('/sys/fs/cgroup/memory.max', '/sys/fs/cgroup/memory/memory.limit_in_bytes'):
        try:
            v = open(p).read().strip()
            if v.isdigit() and int(v) < 1 << 50:
                limit = int(v)
                break
        except OSError:
            pass
    if limit is None:
        try:
            limit = os.sysconf('SC_PAGE_SIZE') * os.sysconf('SC_PHYS_PAGES')
        except (ValueError, OSError):
            limit = 8 << 30
    return limit


def oom_kills():
    """How many processes the container's memory limit has killed so far (cgroup v2 memory.events, v1 oom_control).
    A stage killed this way (OpenMVS's densify) can leave ODM saying something else ("strange values"), so this,
    not ODM's words alone, tells running out of memory."""
    for p in ('/sys/fs/cgroup/memory.events', '/sys/fs/cgroup/memory/memory.oom_control'):
        try:
            for line in open(p):
                k, _, v = line.partition(' ')
                if k == 'oom_kill':
                    return int(v)
        except (OSError, ValueError):
            pass
    return 0


def concurrency_for_memory():
    """Threads for the engine from the memory it may use: about one per 2 GB; at least 1, at most the CPUs."""
    return max(1, min(os.cpu_count() or 1, int(memory_limit() / (2 << 30))))


MATCH_ORDER = 30     # photos either side in flight order, when they carry no GPS
MATCH_LOOKALIKE = 20  # and the most alike photos (VLAD), which joins passes over the same part flown at different times


def add_config(path, extra):
    """Adds OpenSfM settings ODM doesn't offer to its config (before matching reads it); what's left to add."""
    text = open(path).read()
    lines = [f'{k}: {v}' for k, v in extra.items() if not re.search(rf'^{k}:', text, re.M)]
    if lines:
        with open(path, 'a') as f:
            f.write(('' if text.endswith('\n') else '\n') + '\n'.join(lines) + '\n')
    return {}


def mostly_gps(images_dir):
    """True when at least half the photos carry a GPS position in their EXIF."""
    from PIL import Image
    names = [n for n in os.listdir(images_dir) if n.lower().endswith(('.jpg', '.jpeg', '.tif', '.tiff', '.png'))]
    seen = 0
    for n in names:
        try:
            with Image.open(os.path.join(images_dir, n)) as im:
                g = im.getexif().get_ifd(0x8825)
            seen += bool(g and 2 in g and 4 in g)
        except Exception:
            pass
    return not names or seen * 2 >= len(names)


class OdmEngine:
    name, title = 'odm', 'OpenDroneMap'
    code = os.environ.get('ODM_CODE', '/code')

    def __init__(self):
        self.proc = None

    def cancel(self):
        if self.proc and self.proc.poll() is None:
            os.killpg(os.getpgid(self.proc.pid), signal.SIGTERM)

    def args(self, project, options, has_gcp, has_geo=False, no_gps=False):
        args = ['--project-path', os.path.dirname(project), os.path.basename(project)]
        args += PRESETS.get(options.get('preset') or 'fast', PRESETS['fast'])
        if no_gps and not has_gcp and not has_geo:
            # nothing says which photos are near which, so OpenSfM would match every photo with every other (hours for a
            # few hundred): a drone takes them in flight order, so each is matched with the ones before and after it
            args += ['--matcher-order', str(int(options.get('matcherOrder') or MATCH_ORDER))]
        if (options.get('photoSide') or 1e9) <= SMALL_PHOTO:
            args[args.index('--feature-quality') + 1] = 'ultra'
        if has_geo:
            args += ['--geo', os.path.join(project, 'geo.txt')]      # positions from the photos' twins (positions.py)
        if (options.get('capture') or 'nadir') == 'structure':
            # nothing to map flat: the mesh is the result. --use-3dmesh also skips the 2.5D (height-map) mesh,
            # which is useless round a structure and can take hours (a tall turbine makes a huge, sparse DSM)
            args += ['--skip-orthophoto', '--use-3dmesh']
        if has_gcp:
            args += ['--gcp', os.path.join(project, 'gcp_list.txt')]
        # the language model has the whole GPU (a model that fits only on its own): ODM uses the processor
        if options.get('noGpu'):
            args += ['--no-gpu']
        args += ['--max-concurrency', str(int(options.get('maxConcurrency') or os.environ.get('ODM_CONCURRENCY') or concurrency_for_memory()))]
        return args

    def run(self, work_dir, images_dir, options, progress):
        project = os.path.join(work_dir, 'project')
        os.makedirs(project, exist_ok=True)
        if os.path.abspath(images_dir) != os.path.join(project, 'images'):
            os.symlink(os.path.abspath(images_dir), os.path.join(project, 'images'))
        for extra in ('gcp_list.txt', 'geo.txt'):
            if os.path.exists(os.path.join(images_dir, extra)):
                os.replace(os.path.join(images_dir, extra), os.path.join(project, extra))
        # ODM runs with its own environment (not this service's packages)
        env = {k: v for k, v in os.environ.items() if k not in ('PYTHONPATH', 'PYTHONHOME')}
        cmd = [os.path.join(self.code, 'run.sh')] + self.args(project, options, os.path.exists(os.path.join(project, 'gcp_list.txt')),
                                                                  os.path.exists(os.path.join(project, 'geo.txt')), not mostly_gps(images_dir))
        started = time.time()
        kills = oom_kills()
        # ODM has no switch for OpenSfM's look-alike pairs: they go into its config once ODM has written it
        self.extra_config = {'matching_vlad_neighbors': int(options.get('matcherLookalike') or MATCH_LOOKALIKE)} if '--matcher-order' in cmd else {}
        code, last_lines, stage = self._run(cmd, env, work_dir, progress)
        short = lambda: any('ran out of memory' in l for l in last_lines) or oom_kills() > kills
        lowered = None
        for _ in range(2):
            if not (code not in (0, 143) and code >= 0 and stage and short()):
                break
            # out of memory: once more from the stage that failed. The dense point cloud's memory follows the photos'
            # size and the density asked for, not the threads, so there the density goes one step down (the photos,
            # and with them the texture and orthophoto, stay as they are); elsewhere (texturing holds every photo at
            # once) one thread at a time. A second time at the dense stage, one thread as well.
            again = [a for a in cmd]
            again[again.index('--max-concurrency') + 1] = '1'
            pc = again.index('--pc-quality') + 1
            if stage == 'openmvs' and PC_LOWER.get(again[pc]) and not lowered:
                lowered = again[pc] = PC_LOWER[again[pc]]
                cmd[pc] = lowered
                progress('Short of memory: a less dense point cloud', next((s[1] for s in ODM_STAGES if s[0] == stage), 50))
            else:
                progress('Short of memory: carrying on more slowly', next((s[1] for s in ODM_STAGES if s[0] == stage), 50))
            kills = oom_kills()
            code, last_lines, stage = self._run(again + ['--rerun-from', stage], env, work_dir, progress)
        if code < 0 or code == 143:
            raise Cancelled('Cancelled')
        if code != 0 and short():
            raise EngineError('OpenDroneMap ran out of memory: build with fewer photos, or give the photogrammetry service more memory')
        if code != 0:
            hint = next((l for l in reversed(last_lines) if 'error' in l.lower() or 'not enough' in l.lower()), last_lines[-1] if last_lines else '')
            hint = ANSI.sub('', hint)[:200]
            raise EngineError(f'OpenDroneMap stopped ({code}): {hint}')
        result = self.collect(project, time.time() - started, options)
        if lowered:
            result.quality['densityLoweredTo'] = lowered
        return result

    def _run(self, cmd, env, work_dir, progress):
        """ODM once: its stages reported as they start; (exit code, its last lines, the stage it was in)."""
        last_lines, stage = [], None
        with open(os.path.join(work_dir, 'engine.log'), 'a') as log:
            self.proc = subprocess.Popen(cmd, cwd=self.code, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                                         bufsize=1, start_new_session=True)
            at = cmd.index('--project-path')
            config = os.path.join(cmd[at + 1], cmd[at + 2], 'opensfm', 'config.yaml')
            pending = dict(getattr(self, 'extra_config', None) or {})
            for line in self.proc.stdout:
                log.write(line)
                if pending and ('detect_features' in line or 'match_features' in line) and os.path.exists(config):
                    pending = add_config(config, pending)
                last_lines = (last_lines + [ANSI.sub('', line.rstrip())])[-30:]
                m = re.search(r'Running (\w+) stage', line)
                if m:
                    st = next((s for s in ODM_STAGES if s[0] == m.group(1)), None)
                    if st:
                        stage = st[0]
                        # where the stage starts (the one before's end): a long stage reported at its end percent would
                        # make the time-left estimate think the job almost done while it has only begun
                        at = ODM_STAGES.index(st)
                        progress(st[2], ODM_STAGES[at - 1][1] if at else 3)
            return self.proc.wait(), last_lines, stage

    def collect(self, project, seconds, options):
        tex = os.path.join(project, 'odm_texturing')
        entry = 'odm_textured_model_geo.obj'
        if not os.path.exists(os.path.join(tex, entry)):
            raise EngineError('OpenDroneMap made no textured mesh (too few photos matched?)')
        try:
            cameras = read_opensfm(project)
            frame = cameras['frame']
        except CameraFormatError:
            cameras, frame = None, self.frame(project)
        stats = {}
        p = os.path.join(project, 'odm_report', 'stats.json')
        if os.path.exists(p):
            stats = json.load(open(p))
        rs, ps, ods = stats.get('reconstruction_statistics') or {}, stats.get('processing_statistics') or {}, stats.get('odm_processing_statistics') or {}
        given = len([f for f in os.listdir(os.path.join(project, 'images')) if f.lower().endswith(('.jpg', '.jpeg', '.tif', '.tiff', '.png'))])
        quality = {
            'imagesGiven': given,
            'imagesUsed': rs.get('reconstructed_shots_count', len(cameras['cameras']) if cameras else None),
            'points': rs.get('reconstructed_points_count'),
            'reprojectionErrorPx': round(rs['reprojection_error_pixels'], 3) if rs.get('reprojection_error_pixels') is not None else None,
            'gsdCm': round(ods['average_gsd'], 2) if ods.get('average_gsd') else None,
            'areaM2': round(ps['area']) if ps.get('area') else None,
            'gcpErrorM': self.gcp_error(stats),
            'seconds': round(seconds),
            'engine': f"OpenDroneMap {os.environ.get('ODM_VERSION_LABEL', '3.6.2')}", 'preset': options.get('preset') or 'fast', 'capture': options.get('capture') or 'nadir',
        }
        files = {}
        for name, rel in {'orthophoto': 'odm_orthophoto/odm_orthophoto.tif', 'report': 'odm_report/report.pdf',
                          'pointCloud': 'odm_georeferencing/odm_georeferenced_model.laz',
                          'reconstruction': 'opensfm/reconstruction.json'}.items():
            if os.path.exists(os.path.join(project, rel)):
                files[name] = os.path.join(project, rel)
        view = view_from(os.path.join(tex, entry), cameras['cameras'] if cameras else []) if (options.get('capture') == 'structure') else None
        return Result(mesh_dir=tex, mesh_entry=entry, cameras=cameras, quality=quality, files=files, frame=frame, view=view)

    @staticmethod
    def gcp_error(stats):
        g = stats.get('gcp_errors') or {}
        v = g.get('average_error') if isinstance(g, dict) else None
        return round(v, 3) if isinstance(v, (int, float)) else None

    @staticmethod
    def frame(project):
        """The mesh's frame: odm_georeferencing/coords.txt (its CRS, then the offset the mesh is relative to)."""
        p = os.path.join(project, 'odm_georeferencing', 'coords.txt')
        if not os.path.exists(p):
            return {}
        lines = [l.strip() for l in open(p) if l.strip()]
        out = {'crs': lines[0] if lines else None}
        if len(lines) > 1:
            try:
                out['offset'] = [float(v) for v in lines[1].split()[:2]]
            except ValueError:
                pass
        return out


ENGINES = {'odm': OdmEngine}
