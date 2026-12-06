"""The bake-off's record of one photogrammetry run (dev/bakeoff/photogrammetry.sh): time, memory and the engine's
own quality figures, as the photogrammetry service reports them (services/photogrammetry/engines.py).

    python3 photogrammetry_summary.py <run-dir> <seconds> <peak-MB> <exit> <engine> <name>
"""
import json
import os
import sys

out, secs, peak, code, engine, name = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4]), sys.argv[5], sys.argv[6]
r = {'engine': engine, 'name': name, 'exit': code, 'seconds': secs, 'peakMemMB': peak,
     'images': len([f for f in os.listdir(os.path.join(out, 'images')) if f.lower().endswith(('.jpg', '.jpeg'))])}
p = os.path.join(out, 'odm_report', 'stats.json')
if os.path.exists(p):
    s = json.load(open(p))
    rs, ps, os_ = s.get('reconstruction_statistics') or {}, s.get('processing_statistics') or {}, s.get('odm_processing_statistics') or {}
    gcp = s.get('gcp_errors') or {}
    r.update({'imagesUsed': rs.get('reconstructed_shots_count'), 'points': rs.get('reconstructed_points_count'),
              'reprojectionErrorPx': round(rs['reprojection_error_pixels'], 3) if rs.get('reprojection_error_pixels') is not None else None,
              'gsdCm': round(os_['average_gsd'], 2) if os_.get('average_gsd') else None,
              'areaM2': round(ps['area']) if ps.get('area') else None,
              'gcpErrorM': round(gcp['average_error'], 3) if isinstance(gcp, dict) and gcp.get('average_error') is not None else None,
              'engineSeconds': round(os_.get('total_time') or 0)})
rec = os.path.join(out, 'opensfm', 'reconstruction.json')
if os.path.exists(rec) and not os.path.exists(p):
    # stopped after the camera solve (no report): the photos placed, in how many separate pieces
    parts = sorted((len(x.get('shots', {})) for x in json.load(open(rec))), reverse=True)
    r.update({'imagesUsed': parts[0] if parts else 0, 'pieces': len(parts), 'piecePhotos': parts[:5]})
a = os.path.join(out, 'colmap', 'analysis.txt')
if os.path.exists(a):
    import re
    t = open(a).read()
    num = lambda pat: (lambda m: float(m.group(1)) if m else None)(re.search(pat, t))
    # every piece the solve fell into: the largest is what one model can be built from
    pieces = []
    for chunk in t.split('== piece ')[1:]:
        pick = lambda pat: (lambda m: float(m.group(1)) if m else None)(re.search(pat, chunk))
        pieces.append({'images': int(pick(r'Registered images:\s*(\d+)') or 0), 'points': int(pick(r'Points:\s*(\d+)') or 0),
                       'reprojectionErrorPx': pick(r'Mean reprojection error:\s*([\d.]+)')})
    pieces.sort(key=lambda x: -x['images'])
    if pieces:
        r.update({'pieces': len(pieces), 'piecePhotos': [x['images'] for x in pieces[:5]], 'imagesUsed': pieces[0]['images'],
                  'imagesInAnyPiece': sum(x['images'] for x in pieces), 'points': pieces[0]['points'],
                  'reprojectionErrorPx': round(pieces[0]['reprojectionErrorPx'], 3) if pieces[0]['reprojectionErrorPx'] else None})
for k, rel in {'mesh': 'odm_texturing/odm_textured_model_geo.obj', 'orthophoto': 'odm_orthophoto/odm_orthophoto.tif',
               'pointCloud': 'odm_georeferencing/odm_georeferenced_model.laz', 'report': 'odm_report/report.pdf'}.items():
    r[k] = os.path.exists(os.path.join(out, rel))
print(json.dumps(r, indent=1))
