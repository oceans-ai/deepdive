"""Cameras from any photogrammetry software in the platform's one format (model.py), and matched to a data set's
photos (step C4a). Readers:

    Pix4D (PIX4Dmatic, PIX4Dmapper 4.8+)       OPF project                 opf.py
    Agisoft Metashape                          Agisoft XML (cameras)       agisoft.py
    RealityCapture / RealityScan, Metashape,   COLMAP (text or binary)     colmap.py
      COLMAP
    OpenDroneMap (our own builds)              OpenSfM reconstruction      opensfm.py

    doc = read(path)                     a file, or a folder an upload was unpacked into
    result = match(doc, photo_names)     which camera is which photo
    doc = keep_matched(doc, result)      cameras renamed to their photos, the others left out (said in notes)
"""
import os
import re
from collections import defaultdict

from . import agisoft, colmap, opensfm, opf
from .model import CameraFormatError, project, VERSION  # noqa: F401

NOT_YET = [
    (re.compile(r'calibrated_external_camera_parameters', re.I), 'Pix4Dmapper\'s camera text files are not supported yet: export the project as OPF (Pix4Dmapper 4.8 or later, or PIX4Dmatic)'),
    (re.compile(r'\.xmp$', re.I), 'RealityCapture\'s XMP camera files are not supported yet: export the registration as COLMAP instead'),
]


def _files(path):
    if os.path.isfile(path):
        return [path]
    out = []
    for root, dirs, files in os.walk(path):
        dirs[:] = [d for d in dirs if not d.startswith('.') and d != '__MACOSX']
        out += [os.path.join(root, f) for f in files]
    return out


def _xml_kind(p):
    with open(p, 'rb') as f:
        head = f.read(4096).decode('utf-8', 'replace')
    if re.search(r'<document[\s>]', head) and '<chunk' in head or re.search(r'<chunk[\s>]', head):
        return 'agisoft'
    if 'BlocksExchange' in head:
        return 'blocks'
    return None


def detect(path):
    """('opf' | 'agisoft' | 'colmap' | 'opensfm', the file or folder to read)."""
    files = _files(path)
    opf_file = next((f for f in files if f.lower().endswith('.opf')), None)
    if opf_file:
        return 'opf', opf_file
    for f in files:
        if f.lower().endswith('.xml'):
            k = _xml_kind(f)
            if k == 'agisoft':
                return 'agisoft', f
            if k == 'blocks':
                raise CameraFormatError('BlocksExchange XML is not supported yet: export the cameras as Agisoft XML or COLMAP')
    for f in files:
        if os.path.basename(f) in ('cameras.txt', 'cameras.bin'):
            d = os.path.dirname(f)
            if colmap.find(d)[0]:
                return 'colmap', d
    for f in files:
        if f.replace('\\', '/').endswith('opensfm/reconstruction.json'):
            return 'opensfm', os.path.dirname(os.path.dirname(f))
    for rx, msg in NOT_YET:
        if any(rx.search(f) for f in files):
            raise CameraFormatError(msg)
    raise CameraFormatError('No camera file found: upload an OPF project (Pix4D), Agisoft XML (Metashape) or COLMAP (RealityCapture, RealityScan, Metashape)')


def read(path, software=None, swap_p=False):
    """The cameras in a file or folder. software: who made a COLMAP export, as the person says ('RealityScan');
    swap_p: a COLMAP file from Metashape before 2.3.0 build 21778 (its p1 and p2 were the wrong way round)."""
    kind, p = detect(path)
    if kind == 'opf':
        return opf.read(p)
    if kind == 'agisoft':
        return agisoft.read(p)
    if kind == 'colmap':
        return colmap.read(p, software or 'COLMAP', swap_p)
    return opensfm.read(p)


def _base(name):
    return name.replace('\\', '/').rsplit('/', 1)[-1].lower()


def _stem(name):
    return os.path.splitext(_base(name))[0]


def match(doc, photo_names):
    """Each camera's photo, by file name (folders ignored, any case), else by name without its extension
    (Metashape labels cameras without one). A name two photos share is not guessed.
        {matched: {camera image: photo name}, ambiguous: [...], cameraOnly: [...], photoOnly: [...]}"""
    by_base, by_stem = defaultdict(list), defaultdict(list)
    for p in photo_names:
        by_base[_base(p)].append(p)
        by_stem[_stem(p)].append(p)
    matched, ambiguous, camera_only, used = {}, [], [], defaultdict(list)
    for c in doc['cameras']:
        name = c['image']
        cands = by_base.get(_base(name)) or by_stem.get(_stem(name)) or []
        if len(cands) == 1:
            matched[name] = cands[0]
            used[cands[0]].append(name)
        elif len(cands) > 1:
            ambiguous.append(name)
        else:
            camera_only.append(name)
    for photo, names in used.items():          # two cameras on one photo: neither is trusted
        if len(names) > 1:
            for n in names:
                matched.pop(n, None)
                ambiguous.append(n)
    taken = set(matched.values())
    return {'matched': matched, 'ambiguous': sorted(ambiguous), 'cameraOnly': sorted(camera_only),
            'photoOnly': sorted(p for p in photo_names if p not in taken)}


def keep_matched(doc, result):
    cams = [{**c, 'image': result['matched'][c['image']]} for c in doc['cameras'] if c['image'] in result['matched']]
    notes = list(doc.get('notes') or [])
    left = len(doc['cameras']) - len(cams)
    if left:
        notes.append(f'{left} cameras matched no photo of the data set and were left out')
    if result['photoOnly']:
        notes.append(f"{len(result['photoOnly'])} photos of the data set have no camera in the file")
    return {**doc, 'cameras': cams, 'notes': notes}
