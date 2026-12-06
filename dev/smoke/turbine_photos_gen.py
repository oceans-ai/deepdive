"""Made-up drone photos of a made-up wind turbine for dev/smoke/turbine_models_smoke.py (step D1): the turbine drawn
from its specification over a sky and a field, from a blade inspection's flight (each blade's four sides, root to
tip), each JPEG carrying what a DJI drone records (XMP: GPS, height above the take-off, gimbal angles, the focal length
in pixels, a range finder's distance on some) with the errors a flight has (GPS, compass, the take-off above the tower's
foot); a 1280 px medium copy of each; one finding's place on a photo of blade B, and its truth.

Runs in the photogrammetry service's image:
    docker run --rm --entrypoint python3 -e PYTHONPATH=/svc/lib:/svc/app -v $PWD/services/photogrammetry:/svc/app:ro \\
      -v $PWD/dev/smoke:/smoke:ro -v <out>:/out deepdive-dev-photogrammetry /smoke/turbine_photos_gen.py
"""
import io
import json
import math
import os
import random
import sys

sys.path.insert(0, '/svc/app')
import numpy as np  # noqa: E402
from PIL import Image, ImageDraw  # noqa: E402

from turbine import drone  # noqa: E402
from turbine.geometry import build, distributions, frame, resolve  # noqa: E402
from turbine.render import _project  # noqa: E402

OUT = sys.argv[1] if len(sys.argv) > 1 else '/out'
SITE = {'lat': 47.21731, 'lon': -1.55362}
GIVEN = {'rotorDiameter': 110, 'hubHeight': 95}
TRUTH_POSE = {'yaw': 230.0, 'azimuth': 17.0, 'pitch': 0.0}
ERR = {'east': 2.0, 'north': -1.5, 'up': 4.0, 'yawBias': 3.0}
W, H, FX = 2000, 1500, 1500.0
COLOURS = {'blade-A': (232, 234, 236), 'blade-B': (226, 228, 231), 'blade-C': (229, 231, 233), 'tower': (214, 217, 220), 'nacelle': (205, 208, 212),
           'hub': (210, 213, 216)}


def xmp(fields):
    attrs = '\n'.join(f'   drone-dji:{k}="{v}"' for k, v in fields.items())
    packet = ('<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF '
              'xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" '
              'xmlns:tiff="http://ns.adobe.com/tiff/1.0/" xmlns:drone-dji="http://www.dji.com/drone-dji/1.0/"\n'
              f'   tiff:Make="Made-up" tiff:Model="MU1"\n{attrs}/></rdf:RDF></x:xmpmeta><?xpacket end="w"?>')
    data = b'http://ns.adobe.com/xap/1.0/\x00' + packet.encode()
    return b'\xff\xe1' + (len(data) + 2).to_bytes(2, 'big') + data


def draw(spec, cam, R, ln):
    """The turbine from a camera: sky above the horizon, a field below, the parts shaded (nearer over farther)."""
    im = Image.new('RGB', (W, H), (150, 186, 222))
    d = ImageDraw.Draw(im)
    # the horizon: where level rays land
    f = np.array(R[2])
    pitch = math.asin(max(-1, min(1, f[2])))
    yh = H / 2 + FX * math.tan(pitch)                 # looking up, the horizon drops
    if yh < H:
        d.rectangle([0, max(0, yh), W, H], fill=(96, 138, 74))
    tris = []
    light = np.array([0.3, -0.4, 0.86]); light /= np.linalg.norm(light)
    for name, (V, F, _) in build(spec).items():
        uv, z = _project(ln, R, cam, V)
        for f3 in F:
            if (z[f3] <= 0.3).any():
                continue
            p = uv[f3]
            if (p[:, 0] < -W).all() or (p[:, 0] > 2 * W).all() or (p[:, 1] < -H).all() or (p[:, 1] > 2 * H).all():
                continue
            n = np.cross(V[f3[1]] - V[f3[0]], V[f3[2]] - V[f3[0]])
            nn = np.linalg.norm(n)
            shade = 0.75 + 0.25 * abs(float(n @ light) / nn) if nn > 0 else 1.0
            tris.append((float(z[f3].mean()), [tuple(q) for q in p], tuple(int(c * shade) for c in COLOURS[name])))
    tris.sort(key=lambda t: -t[0])
    for _, pts, col in tris:
        d.polygon(pts, fill=col)
    return im


def main():
    os.makedirs(f'{OUT}/photos', exist_ok=True)
    os.makedirs(f'{OUT}/medium', exist_ok=True)
    spec = {**resolve(GIVEN), **TRUTH_POSE}
    fr = frame(spec)
    ln = {'model': 'brown', 'width': W, 'height': H, 'fx': FX, 'fy': FX, 'cx': W / 2, 'cy': H / 2, 'skew': 0.0,
          'k1': 0, 'k2': 0, 'k3': 0, 'k4': 0, 'p1': 0, 'p2': 0}
    rnd = random.Random(11)
    shots, finding = [], None
    n = 0
    for name in ('A', 'B', 'C'):
        b, t, a = fr['blades'][name]['b'], fr['blades'][name]['t'], fr['a']
        for side, off in (('Pressure side', a), ('Leading edge', t), ('Suction side', -a), ('Trailing edge', -t)):
            for s in np.linspace(0.1, 0.92, 6):
                target = fr['hub'] + b * (spec['hubRadius'] + s * spec['bladeLength'])
                cam = target + off * 14.0
                if cam[2] < 4:
                    continue
                d = target - cam; d /= np.linalg.norm(d)
                yaw, pitch = math.degrees(math.atan2(d[0], d[1])), math.degrees(math.asin(d[2]))
                R = drone.rotation(yaw, pitch, 0)
                n += 1
                fname = f'MU_{n:04d}.JPG'
                im = draw(spec, cam, R, ln)
                e = cam[0] - ERR['east'] + rnd.gauss(0, 0.4)
                nn = cam[1] - ERR['north'] + rnd.gauss(0, 0.4)
                lat, lon = drone.from_local(e, nn, SITE['lat'], SITE['lon'])
                fields = {'GpsLatitude': f'{lat:+.8f}', 'GpsLongitude': f'{lon:+.8f}', 'RelativeAltitude': f'{cam[2] - ERR["up"]:+.3f}',
                          'GimbalYawDegree': f'{yaw - ERR["yawBias"] + rnd.gauss(0, 0.8):+.2f}', 'GimbalPitchDegree': f'{pitch + rnd.gauss(0, 0.3):+.2f}',
                          'GimbalRollDegree': '+0.00', 'CalibratedFocalLength': f'{FX:.3f}'}
                if n % 4 == 0:                      # a range finder's reading on some
                    fields.update({'LRFStatus': 'Normal', 'LRFTargetDistance': f'{14.0 + rnd.gauss(0, 0.1):.3f}'})
                buf = io.BytesIO()
                im.save(buf, 'JPEG', quality=80)
                raw = buf.getvalue()
                raw = raw[:2] + xmp(fields) + raw[2:]
                open(f'{OUT}/photos/{fname}', 'wb').write(raw)
                im.resize((1280, 960)).save(f'{OUT}/medium/{fname}', 'JPEG', quality=80)
                shots.append({'name': fname, 'blade': name, 'side': side, 's': float(s)})
                if finding is None and name == 'B' and side == 'Pressure side' and abs(s - 0.5) < 0.1:
                    # a mark on the blade's surface at the photo's centre line, a little off the middle
                    P = target
                    (u, v), = _project(ln, R, cam, np.array([P]))[0]
                    k = 1280 / W
                    finding = {'image': fname, 'medium': [u * k, v * k], 'blade': 'B', 'distanceFromRoot': float(s * spec['bladeLength']),
                               'point': [float(x) for x in P]}
    json.dump({'site': SITE, 'given': GIVEN, 'pose': TRUTH_POSE, 'errors': ERR, 'shots': shots, 'finding': finding,
               'spec': spec}, open(f'{OUT}/truth.json', 'w'), indent=1)
    print(f'{n} photos, finding on {finding["image"] if finding else None}')


main()
