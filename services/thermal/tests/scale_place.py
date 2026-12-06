"""How placing scales: a made-up flight of N images over the made-up plant (tests/made_up_flight.py), maps made on
demand as the service would download them; time per image and peak memory. Not a pass/fail test.

    docker compose -f dev/docker-compose.yml run --rm --no-deps --entrypoint "" -v "$PWD/services/thermal:/app" thermal-process python tests/scale_place.py 600
"""
import os
import resource
import sys
import time

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np  # noqa: E402
from utils import layout_place as lp  # noqa: E402
import made_up_flight as mf  # noqa: E402

n = int(sys.argv[1]) if len(sys.argv) > 1 else 600
lines = max(1, n // 12)
xs = list(np.linspace(14.0, 60.0, lines))
ims, truth, _ = mf.flight("Q", xs, (1.0, -0.6), 0, noise=0.4, y_range=(10.0, 80.0))
ims = ims[:n]
for im in ims:                                          # one flight: the made-up timestamps go past 60 s per minute
    im["takenAt"] = "2026:10:30 10:00:00"
truth = {i["id"]: truth[i["id"]] for i in ims}
cache = {}


def read(im):                                           # made when asked, as a download would be
    return mf.temperatures(truth[im["id"]])


t0 = time.time()
r = lp.place(mf.LAYOUT, ims, read)
dt = time.time() - t0
P = r["images"]
worst = max(np.hypot(P[i]["x"] - truth[i]["x"], P[i]["y"] - truth[i]["y"]) for i in P if P[i]["method"] != "none")
peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024
print(f"{len(ims)} images: {dt:.1f} s ({1000 * dt / len(ims):.0f} ms per image), peak memory {peak:.0f} MB, worst {worst:.2f} m, "
      f"ties {r['flights'][0]['ties']}, flights {len(r['flights'])}")
