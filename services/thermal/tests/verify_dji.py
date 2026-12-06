"""Check this service's DJI temperatures against DJI's own reference tool (dji_irp, from the DJI Thermal SDK installed
in the image), on the sample R-JPEGs DJI ships with the SDK (one folder per camera): pixel by pixel, with each
camera's recorded measurement parameters and with capture conditions entered by hand.

Runs inside the thermal service's image (it downloads the SDK's samples into the container's /tmp):

    docker compose -f dev/docker-compose.yml run --rm --no-deps --entrypoint "" thermal-process python tests/verify_dji.py
"""
import glob
import os
import subprocess
import sys
import tempfile
import zipfile

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from utils.temperature_map import read_celsius  # noqa: E402

SDK_URL = os.environ.get("DJI_TSDK_URL", "https://terra-1-g.djicdn.com/2640963bcd8e45c0a4f0cb9829739d6b/TSDK/v1.9/dji_thermal_sdk_v1.9_20260526.zip")
IRP = "/opt/dji-tsdk/bin/dji_irp"
ENTERED = {"distance": 12.0, "humidity": 45.0, "emissivity": 0.92, "reflectedTemp": 31.0, "ambientTemp": 18.0}
TOLERANCE = 0.05   # °C


def reference(path, params, shape):
    """DJI's dji_irp temperatures (float32) for these measurement parameters."""
    with tempfile.NamedTemporaryFile(suffix=".raw") as out:
        args = [IRP, "-s", path, "-a", "measure", "-o", out.name, "--measurefmt", "float32",
                "--distance", str(params["distance"]), "--humidity", str(params["humidity"]), "--emissivity", str(params["emissivity"]),
                "--reflection", str(params["reflectedTemp"]), "--ambient", str(params["ambientTemp"])]
        r = subprocess.run(args, capture_output=True, text=True, env={**os.environ, "LD_LIBRARY_PATH": os.path.dirname(IRP)})
        if r.returncode != 0:
            raise RuntimeError(f"dji_irp failed: {r.stdout[-300:]} {r.stderr[-300:]}")
        return np.fromfile(out.name, dtype=np.float32).reshape(shape)


def main():
    work = tempfile.mkdtemp()
    zpath = os.path.join(work, "tsdk.zip")
    subprocess.run(["curl", "-sSfL", "-o", zpath, SDK_URL], check=True)
    with zipfile.ZipFile(zpath) as z:
        z.extractall(work, [n for n in z.namelist() if "/dataset/" in n and n.upper().endswith(".JPG")])
    failures = 0
    print(f"{'camera':8} {'image':16} {'size':9} {'camera params':38} {'max |diff|':>10} {'entered: max |diff|':>19} {'entered shifts mean by':>22}")
    for folder in sorted(glob.glob(os.path.join(work, "*", "dataset", "*"))):
        for path in sorted(glob.glob(os.path.join(folder, "*.JPG")))[:2]:
            name = f"{os.path.basename(folder):8} {os.path.basename(path):16}"
            try:
                own, used, _ = read_celsius("dji", path, {})
                ref = reference(path, used, own.shape)
                entered, used2, _ = read_celsius("dji", path, ENTERED)
                ref2 = reference(path, used2, entered.shape)
                d1, d2 = float(np.nanmax(np.abs(own - ref))), float(np.nanmax(np.abs(entered - ref2)))
                shift = float(np.nanmean(entered) - np.nanmean(own))
                ok = d1 <= TOLERANCE and d2 <= TOLERANCE and abs(shift) > 0.01
                failures += 0 if ok else 1
                params = f"ε{used['emissivity']} {used['distance']}m {used['humidity']}% refl {used['reflectedTemp']}"
                print(f"{name} {own.shape[1]}x{own.shape[0]:<4} {params:38} {d1:10.3f} {d2:19.3f} {shift:+21.2f}°C {'OK' if ok else 'FAIL'}")
            except Exception as e:
                failures += 1
                print(f"{name} FAIL {e}")
    print("RESULT:", "PASS" if not failures else f"FAIL ({failures})")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
