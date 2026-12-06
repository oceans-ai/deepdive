"""The trainer's examples from a set's images (trainer.items_of): made-up images, no model. "Nothing here" tiles only
from an image everything on which is marked (complete); a patch people said is not a defect (hard negative) always one;
an area of a real but minor defect (ignore) blanked out; a val made from train holds back whole images. Run in the service's image:

    docker compose -f dev/docker-compose.yml -f dev/docker-compose.gpu.yml run --rm --no-deps --entrypoint "" \\
      -v "$PWD/services/ai-trainer:/svc" -w /svc ai-trainer python tests/test_items.py
"""
import os
import sys
import tempfile

import numpy as np
from PIL import Image

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import trainer  # noqa: E402

results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


W, H = 4000, 3000            # 4 x 3 tiles (tiles.py)
d = tempfile.mkdtemp()
rng = np.random.default_rng(1)
files = {}
for n in range(4):
    p = os.path.join(d, f"im{n}.jpg")
    Image.fromarray((rng.random((H, W, 3)) * 60 + 100).astype(np.uint8)).save(p, quality=90)
    files[f"im{n}"] = (p, W, H)
classes = [{"key": "hot-spot"}]
lab = {"class": "hot-spot", "bbox": [200, 200, 80, 60], "weight": 1}
job = {"images": [
    {"id": "im0", "width": W, "height": H, "split": "train", "complete": False, "annotations": [lab]},
    {"id": "im1", "width": W, "height": H, "split": "train", "complete": True, "annotations": [lab]},
    {"id": "im2", "width": W, "height": H, "split": "train", "complete": False, "annotations": [], "hardNegatives": [[3000, 2200, 100, 80]]},
    {"id": "im3", "width": W, "height": H, "split": "train", "complete": True, "annotations": [lab], "ignore": [[2000, 1500, 300, 200]]},
]}
by = trainer.items_of(job, files, classes, folder=d)["train"]
of = lambda n: [x for x in by if os.path.basename(x["path"]).startswith(f"im{n}.")]
neg = lambda n: [x for x in of(n) if not x["boxes"]]
check(f"an image not complete: its labels' tiles only, no 'nothing here' ({len(of(0))} tiles, {len(neg(0))} without labels)", of(0) and not neg(0))
check(f"a complete one: 'nothing here' tiles too ({len(neg(1))})", len(neg(1)) >= 1)
hn = neg(2)
check(f"a patch said not to be a defect: 'nothing here' on an image not complete, only the tiles holding it ({len(hn)})",
      1 <= len(hn) <= 2 and len(hn) < len(trainer.tiles.grid(W, H)))
img3 = trainer.blanked(Image.open(files["im3"][0]), [(2000, 1500, 300, 200)])
a = np.asarray(img3)
patch = a[1550:1650, 2050:2250].reshape(-1, 3)
check(f"the area of a real but minor defect blanked out (one colour: {len(np.unique(patch, axis=0))})", len(np.unique(patch, axis=0)) == 1)
check("every tile knows its image", all(x.get("image") for x in by))
many = [{"path": f"m{i}.t{t}", "image": f"m{i}", "boxes": [(1, 1, 2, 2, 0)] if i == 7 else []} for i in range(20) for t in range(3)]
held = trainer.held_back(many)
imgs = {x["image"] for x in held}
check(f"val made from train: whole images, a tenth, one with defects ({sorted(imgs)})",
      len(imgs) == 2 and all(len([x for x in held if x["image"] == i]) == 3 for i in imgs) and "m7" in imgs)
print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
