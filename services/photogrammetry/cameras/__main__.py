"""python -m cameras <file or folder> [--software NAME] [--swap-p] [--photos FOLDER]: prints cameras.json."""
import argparse
import json
import os
import sys

from . import CameraFormatError, keep_matched, match, read

a = argparse.ArgumentParser()
a.add_argument('path')
a.add_argument('--software')
a.add_argument('--swap-p', action='store_true')
a.add_argument('--photos', help='a folder of the photos, to match the cameras to')
args = a.parse_args()
try:
    doc = read(args.path, args.software, args.swap_p)
except CameraFormatError as e:
    sys.exit(f'Not read: {e}')
if args.photos:
    res = match(doc, sorted(os.listdir(args.photos)))
    doc = keep_matched(doc, res)
    print(json.dumps({k: (len(v) if isinstance(v, (list, dict)) else v) for k, v in res.items()}), file=sys.stderr)
json.dump(doc, sys.stdout, indent=1)
