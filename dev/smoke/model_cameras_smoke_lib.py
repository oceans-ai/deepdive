"""Shared by model_cameras_smoke.py and model_findings_smoke.py: our Brighton build's cameras written as a Pix4D OPF
project (made-up export of public data)."""
import io, json, math, zipfile


# --- the build's cameras as Pix4D would export them (OPF 1.0) ------------------------------------------------------

def rodrigues(r):
    th = math.sqrt(sum(v * v for v in r))
    if th < 1e-12: return [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
    x, y, z = (v / th for v in r)
    c, s, C = math.cos(th), math.sin(th), 1 - math.cos(th)
    return [[c + x * x * C, x * y * C - z * s, x * z * C + y * s], [y * x * C + z * s, c + y * y * C, y * z * C - x * s], [z * x * C - y * s, z * y * C + x * s, c + z * z * C]]


def opk(R):
    """World-to-camera (right-down-forward) to omega-phi-kappa (R_opk = Rᵀ diag(1, -1, -1), Rx Ry Rz)."""
    Ro = [[R[j][i] * (1, -1, -1)[j] for j in range(3)] for i in range(3)]
    return [math.degrees(math.atan2(-Ro[1][2], Ro[2][2])), math.degrees(math.asin(max(-1, min(1, Ro[0][2])))), math.degrees(math.atan2(-Ro[0][1], Ro[0][0]))]


def opf_zip(rec, offset, crs="EPSG:32615"):
    """A zipped OPF project of the build's cameras, in the build's UTM frame with this shift."""
    cams, sensors, lst = [], {}, []
    for i, (name, s) in enumerate(sorted(rec["shots"].items())):
        R = rodrigues(s["rotation"])
        t = s["translation"]
        C = [-(R[0][k] * t[0] + R[1][k] * t[1] + R[2][k] * t[2]) for k in range(3)]      # recon frame = UTM less the build's offset
        utm = [C[0] + 576705.0, C[1] + 5188170.0, C[2]]
        cams.append({"id": 1000 + i, "sensor_id": 7, "position": [utm[k] - offset[k] for k in range(3)], "orientation_deg": opk(R)})
        lst.append({"id": 1000 + i, "uri": f"images/{name}"})
        cam = rec["cameras"][s["camera"]]
        S = max(cam["width"], cam["height"])
        sensors[7] = {"id": 7, "internals": {"type": "perspective", "focal_length_px": cam["focal_x"] * S,
                                             "principal_point_px": [cam["width"] / 2 + cam["c_x"] * S, cam["height"] / 2 + cam["c_y"] * S],
                                             "radial_distortion": [cam["k1"], cam["k2"], cam["k3"]], "tangential_distortion": [cam["p1"], cam["p2"]]},
                      "size": [cam["width"], cam["height"]]}
    sen = sensors[7]
    files = {
        "camera_list.json": {"format": "application/opf-camera-list+json", "version": "1.0", "cameras": lst},
        "input_cameras.json": {"format": "application/opf-input-cameras+json", "version": "1.0", "captures": [],
                               "sensors": [{"id": 7, "name": "made-up", "image_size_px": sen["size"], "internals": {"type": "perspective"}}]},
        "scene_reference_frame.json": {"format": "application/opf-scene-reference-frame+json", "version": "1.0", "crs": {"definition": crs},
                                       "base_to_canonical": {"shift": [-v for v in offset], "scale": [1, 1, 1], "swap_xy": False}},
        "calibrated_cameras.json": {"format": "application/opf-calibrated-cameras+json", "version": "1.0", "cameras": cams,
                                    "sensors": [{"id": 7, "internals": sen["internals"]}]},
    }
    it = lambda i, t, uri, fmt, src=(): {"id": i, "type": t, "resources": [{"uri": uri, "format": fmt}], "sources": [{"id": a, "type": b} for a, b in src]}
    files["project.opf"] = {"format": "application/opf-project+json", "version": "1.0", "items": [
        it("cl", "camera_list", "camera_list.json", "application/opf-camera-list+json"),
        it("ic", "input_cameras", "input_cameras.json", "application/opf-input-cameras+json", [("cl", "camera_list")]),
        it("srf", "scene_reference_frame", "scene_reference_frame.json", "application/opf-scene-reference-frame+json"),
        it("cal", "calibration", "calibrated_cameras.json", "application/opf-calibrated-cameras+json", [("ic", "input_cameras"), ("srf", "scene_reference_frame")])]}
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        for n, d in files.items():
            z.writestr(f"opf/{n}", json.dumps(d))
        z.writestr("opf/dense/pcl.gltf", "{}")                    # skipped when unpacked
    return b.getvalue(), cams
