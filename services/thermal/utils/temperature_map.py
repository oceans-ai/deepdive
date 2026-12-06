"""Temperature maps: one radiometric image read once with its camera's library and stored as °C per pixel, for the
review workspace and the hotspot scan (functions/src/thermal.ts describes the format and its use).

    Storage thermal/{image_id}.i16   little-endian Int16, row by row from the top left, °C x 100 (-32768: no reading)
    images/{image_id}.thermal        { mapPath, width, height, min, max, mean, median, reader, conditions, at }

Readers, chosen by the image's own camera (its EXIF make), else the inspection's camera (older inspections), else the file:
    dji     DJI R-JPEG, with the DJI Thermal SDK (utils/dji_sdk.py; models in config_variables.json,
            supported_cameraModels.DJI, and any other camera model starting with DJI)
    flir    FLIR radiometric JPEG, with flyr: FLIR's Planck conversion from the calibration constants in the file
            (supported_cameraModels.FLIR)
    tiff    a radiometric TIFF export (one float band in °C), from any camera's own software
For DJI and FLIR, the data set's capture conditions (distance, humidity, emissivity, reflected temperature, and for
FLIR the air temperature) replace those the camera recorded; those not given stay the camera's. The record keeps the
parameters used (applied) and the reader's version.
"""
import json
import os
import tempfile
import numpy as np
from datetime import datetime, timezone


with open("config_variables.json") as f:
    config_data = json.load(f)

SCALE = 100
NO_DATA = -32768


def supported_cameras():
    """Camera models this service can read, by make, plus the TIFF export any camera can make."""
    cams = config_data.get("supported_cameraModels", {})
    return {**cams, "Radiometric TIFF": ["Radiometric TIFF (any camera)"]}


def reader_for(camera_model, file_name):
    cams = config_data.get("supported_cameraModels", {})
    if camera_model in cams.get("DJI", []) or str(camera_model).upper().startswith("DJI"):
        return "dji"
    if camera_model in cams.get("FLIR", []):
        return "flir"
    if camera_model == "Radiometric TIFF (any camera)" or str(file_name).lower().endswith((".tif", ".tiff")):
        return "tiff"
    return None


def reader_of_image(meta, file_name):
    """The reader an image's own camera needs (its EXIF make), so an inspection needn't say which camera took its
    images (several can have); None when the make doesn't say (the inspection's camera is used then)."""
    if str(file_name).lower().endswith((".tif", ".tiff")):
        return "tiff"
    make = str(meta.get("Make") or "").upper()
    if make.startswith("DJI"):
        return "dji"
    if make.startswith("FLIR"):
        return "flir"
    return None


def _num(v):
    try:
        return float(v) if v is not None and v != "" else None
    except (TypeError, ValueError):
        return None


def read_celsius(reader, path, conditions):
    """The image's temperatures (°C, 2-D float array), the measurement parameters used and the reader's version."""
    c = {k: _num(v) for k, v in (conditions or {}).items()}
    if reader == "dji":
        from utils.dji_sdk import dji_thermal, SDK_VERSION
        thermal = dji_thermal()
        celsius = thermal.parse_dirp2(image_filename=path, object_distance=c.get("distance"), relative_humidity=c.get("humidity"),
                                      emissivity=c.get("emissivity"), reflected_apparent_temperature=c.get("reflectedTemp"),
                                      ambient_temperature=c.get("ambientTemp"))
        return celsius, thermal.last_params, f"DJI Thermal SDK {SDK_VERSION}".strip()
    if reader == "flir":
        import flyr
        thermogram = flyr.unpack(path)
        # flyr works in kelvin and humidity as a fraction
        adjust = {k: v for k, v in {
            "emissivity": c.get("emissivity"), "object_distance": c.get("distance"),
            "reflected_apparent_temperature": c.get("reflectedTemp") + 273.15 if c.get("reflectedTemp") is not None else None,
            "atmospheric_temperature": c.get("ambientTemp") + 273.15 if c.get("ambientTemp") is not None else None,
            "relative_humidity": c.get("humidity") / 100 if c.get("humidity") is not None else None,
        }.items() if v is not None}
        if adjust:
            thermogram = thermogram.adjust_metadata(**adjust)
        m = {**(thermogram.metadata or {}), **adjust}
        k2c = lambda v: round(float(v) - 273.15, 3) if v is not None else None
        used = {"distance": m.get("object_distance"), "humidity": round(float(m["relative_humidity"]) * 100, 3) if m.get("relative_humidity") is not None else None,
                "emissivity": m.get("emissivity"), "reflectedTemp": k2c(m.get("reflected_apparent_temperature")),
                "ambientTemp": k2c(m.get("atmospheric_temperature"))}
        return thermogram.celsius, used, f"flyr {getattr(flyr, '__version__', '')}".strip()
    if reader == "tiff":
        from PIL import Image
        return np.array(Image.open(path), dtype=np.float32), None, "radiometric TIFF"
    raise ValueError(f"No reader for {reader}")


def encode(celsius):
    """°C to the stored Int16 (°C x 100), with no-reading where the value isn't a number."""
    c = np.asarray(celsius, dtype=np.float64)
    out = np.full(c.shape, NO_DATA, dtype="<i2")
    ok = np.isfinite(c)
    out[ok] = np.clip(np.round(c[ok] * SCALE), -32767, 32767).astype("<i2")
    return out


def download(url, path):
    """The image file: from the store by its path (a path as records keep it now, or out of an older record's Firebase
    link), else over HTTP."""
    import files
    p = files.path_of(url)
    if p:
        try:
            files.download(p, path)
            return
        except Exception as e:
            if not url.startswith("http"):
                raise ValueError(f"The image could not be read ({e})")
            print(f"Storage download failed, trying the address: {e}")
    import requests
    r = requests.get(url, timeout=120)
    if r.status_code != 200:
        raise ValueError(f"The image could not be downloaded ({r.status_code})")
    with open(path, "wb") as f:
        f.write(r.content)


def build(image_id, image, camera_model="", conditions=None):
    """Read one image and store its temperature map; returns the image's thermal record. The image's record (fileName,
    metaData, rawFileUrl, fileUrl, thermal.conditions) and its inspection's camera come with the request: the platform
    API writes the record returned (functions/src/api/temperatures.ts)."""
    if not image:
        raise ValueError("No such image")
    project = {"cameraModel": camera_model or ""}
    meta = image.get("metaData") or {}
    reader = reader_of_image(meta, image.get("fileName", "")) or reader_for(project.get("cameraModel", ""), image.get("fileName", ""))
    if not reader:
        raise ValueError(f"Can't read temperatures from {' '.join(str(meta.get(k) or '') for k in ('Make', 'Model')).strip() or project.get('cameraModel') or 'this camera'}")
    conditions = conditions if conditions is not None else (image.get("thermal") or {}).get("conditions") or {}
    with tempfile.TemporaryDirectory() as tmp:
        path = os.path.join(tmp, "image" + (".tif" if reader == "tiff" else ".jpg"))
        download(image.get("rawFileUrl") or image["fileUrl"], path)
        celsius, applied, version = read_celsius(reader, path, conditions)
    data = encode(celsius)
    valid = data[data != NO_DATA].astype(np.float64) / SCALE
    map_path = f"thermal/{image_id}.i16"
    import files
    files.write(map_path, data.tobytes(), "application/octet-stream")
    record = {
        "mapPath": map_path, "width": int(data.shape[1]), "height": int(data.shape[0]), "reader": reader,
        "min": round(float(valid.min()), 2) if valid.size else None, "max": round(float(valid.max()), 2) if valid.size else None,
        "mean": round(float(valid.mean()), 2) if valid.size else None, "median": round(float(np.median(valid)), 2) if valid.size else None,
        "conditions": conditions, "applied": applied, "readerVersion": version, "at": datetime.now(timezone.utc),
    }
    return record
