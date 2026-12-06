"""Generate THIRD_PARTY_NOTICES.md (who and what, under which licence) and THIRD_PARTY_LICENSES.txt (the full licence and
notice texts) at the repository root, from licence scans of what ships:

  npm   production dependencies of frontend, functions and viewer3d (license-checker-rseidelsohn --production --json)
  pip   the Python packages inside each service image (pip-licenses --format=json --with-urls --with-license-file
        --with-notice-file --no-license-path, run inside the built image)
  plus  the images, programs and AI models listed in COMPONENTS below (kept by hand)

Normally run through dev/licences/regenerate.sh, which scans and then calls this. By hand, after scanning:

  docker run --rm -v "$PWD:/r" -v <scan dir>:/a python:3.12-slim python /r/dev/licences/notices.py /a
"""
import json, os, re, sys, glob, datetime, collections

SCAN = sys.argv[1] if len(sys.argv) > 1 else "/a"
ROOT = "/r"
SKIP_PY = {"pip-licenses", "prettytable", "wcwidth", "pip", "setuptools", "wheel"}   # the scanner's own and packaging tools

# What ships besides packages: images, programs called by the services, AI model weights, vendored files.
COMPONENTS = [
    # (name, version, licence, used for, source)
    ("PostgreSQL", "16", "PostgreSQL License", "database", "https://www.postgresql.org/about/licence/"),
    ("Keycloak", "26.8.2", "Apache-2.0", "sign-in", "https://github.com/keycloak/keycloak"),
    ("SeaweedFS", "3.80", "Apache-2.0", "file storage", "https://github.com/seaweedfs/seaweedfs"),
    ("Node.js", "22", "MIT", "web app, API, jobs runtime", "https://github.com/nodejs/node"),
    ("Python", "3.8–3.12", "PSF-2.0", "service runtime", "https://docs.python.org/3/license.html"),
    ("OpenDroneMap (ODM)", "3.6.2", "AGPL-3.0", "photogrammetry (separate program; its source is offered with the installation)", "https://github.com/OpenDroneMap/ODM"),
    ("Obj2Tiles", "1.8.0", "AGPL-3.0", "3D model tiling (separate program)", "https://github.com/OpenDroneMap/Obj2Tiles"),
    ("mago 3D tiler", "1.16.4", "MPL-2.0", "3D model tiling (separate program)", "https://github.com/Gaia3D/mago-3d-tiler"),
    ("gltfpack (meshoptimizer)", "0.22", "MIT", "3D model compression (separate program)", "https://github.com/zeux/meshoptimizer"),
    ("Tesseract OCR with its English, German, French and Dutch data", "5 (Debian 12)", "Apache-2.0", "reading scanned documents (separate program)", "https://github.com/tesseract-ocr/tesseract"),
    ("LibreOffice Writer, without its desktop parts", "26.8 (Debian 13)", "MPL-2.0", "turning Word reports into pages for report import (separate program)", "https://www.libreoffice.org"),
    ("Liberation fonts", "2.1 (Debian 13)", "OFL-1.1", "fonts for Word reports turned into pages", "https://github.com/liberationfonts/liberation-fonts"),
    ("DejaVu fonts", "2.37 (Debian 13)", "Bitstream-Vera", "fonts for Word reports turned into pages", "https://dejavu-fonts.github.io"),
    ("LibreOffice", "Ubuntu 20.04", "MPL-2.0", "report document conversion (separate program)", "https://www.libreoffice.org/about-us/licenses/"),
    ("ExifTool", "10.53 / 12.x", "Artistic-1.0-Perl OR GPL-1.0-or-later", "image metadata (separate program)", "https://exiftool.org/#license"),
    ("vLLM", "0.33.0", "Apache-2.0", "language model server (optional)", "https://github.com/vllm-project/vllm"),
    ("PyTorch (base image pytorch/pytorch:2.14.1-cuda12.6-cudnn9-runtime)", "2.14.1", "BSD-3-Clause", "AI detector and trainer", "https://github.com/pytorch/pytorch"),
    ("NVIDIA CUDA and cuDNN runtime libraries (in the GPU images)", "12.6 / 9", "NVIDIA proprietary, redistributable (CUDA EULA, cuDNN SLA)", "GPU acceleration (optional GPU images)", "https://docs.nvidia.com/cuda/eula/"),
    ("OWLv2 base patch16 ensemble (weights)", "google/owlv2-base-patch16-ensemble", "Apache-2.0", "AI first look: defects named in words", "https://huggingface.co/google/owlv2-base-patch16-ensemble"),
    ("Segment Anything ViT-base (weights)", "facebook/sam-vit-base", "Apache-2.0", "AI first look: each defect's outline", "https://huggingface.co/facebook/sam-vit-base"),
    ("RF-DETR medium (weights)", "Roboflow/rf-detr-medium", "Apache-2.0", "starting point of trained models", "https://huggingface.co/Roboflow/rf-detr-medium"),
    ("DINOv2 small (weights)", "facebook/dinov2-small", "Apache-2.0", "the checker's image features", "https://huggingface.co/facebook/dinov2-small"),
    ("Apertus language models (weights; downloaded on the operator's choice, not shipped)", "swiss-ai/Apertus-*", "Apache-2.0", "self-hosted language model (optional; the default)", "https://huggingface.co/swiss-ai"),
    ("Ministral 3 and Mistral Small language models (weights; downloaded on the operator's choice, not shipped)", "mistralai/Ministral-3-*, Mistral-Small-3.2, Mistral-Small-4", "Apache-2.0", "self-hosted language model (optional)", "https://huggingface.co/mistralai"),
    ("Swiss AI's vLLM build for Apertus 1.5 (image, optional)", "ghcr.io/swiss-ai/vllm_apertus_1.5_release", "Apache-2.0 (vLLM)", "language model server for Apertus 1.5 (optional)", "https://huggingface.co/swiss-ai/Apertus-v1.5-8B"),
    ("Draco decoder (vendored)", "", "Apache-2.0", "3D viewer mesh decoding", "https://github.com/google/draco"),
    ("Basis Universal transcoder (vendored)", "", "Apache-2.0", "3D viewer texture decoding", "https://github.com/BinomialLLC/basis_universal"),
    ("DJI R-JPEG reader by SanNianYiSi (vendored, adapted: services/thermal/thermal.py)", "", "MIT", "reading DJI thermal images through the DJI Thermal SDK", "https://github.com/SanNianYiSi/thermal_parser"),
    ("leaflet-kmz (vendored, frontend/src/assets/script)", "", "GPL-3.0", "KMZ files on the map (source: link)", "https://github.com/Raruto/leaflet-kmz"),
    ("Barlow, Barlow Semi Condensed, JetBrains Mono (fonts, via @fontsource)", "", "OFL-1.1", "app typefaces", "https://github.com/fontsource/font-files"),
    ("Open-Meteo weather, air quality and marine data (fetched by the installation, not shipped)", "", "CC-BY-4.0 data (Open-Meteo; ECMWF ERA5/IFS, Copernicus CAMS, DWD, NOAA); free API non-commercial only", "environmental data", "https://open-meteo.com/en/licence"),
    ("GDACS disaster alerts (fetched by the installation, not shipped)", "", "free use with credit (European Commission JRC and the United Nations); automatic alerts, not confirmed", "disasters reported near assets", "https://www.gdacs.org/About/termsofuse.aspx"),
    ("OpenStreetMap map tiles and Nominatim search (default, replaceable)", "", "ODbL-1.0 data; OSMF tile and Nominatim usage policies", "every map (location picker, drawing maps, older 3D viewer's globe)", "https://www.openstreetmap.org/copyright"),
]
NOT_INCLUDED = [
    ("DJI Thermal SDK", "proprietary (DJI)", "not shipped: each installation downloads it from DJI and supplies it (services/thermal/PLUGINS.md)"),
]

LICENCE_GUESS = [  # for packages whose metadata says UNKNOWN: read the licence text's first lines
    (r"Apache License\s*\n?\s*Version 2\.0|Apache License, Version 2\.0", "Apache-2.0"),
    (r"^\s*MIT License|Permission is hereby granted, free of charge", "MIT"),
    (r"BSD 3-Clause|Neither the name of", "BSD-3-Clause"),
    (r"BSD 2-Clause|Redistributions in binary form must reproduce", "BSD-2-Clause"),
    (r"Mozilla Public License,? [Vv]ersion 2\.0", "MPL-2.0"),
    (r"PYTHON SOFTWARE FOUNDATION LICENSE", "PSF-2.0"),
    (r"GNU LESSER GENERAL PUBLIC LICENSE", "LGPL"),
    (r"GNU GENERAL PUBLIC LICENSE", "GPL"),
    (r"ISC License|Permission to use, copy, modify, and/or distribute", "ISC"),
]


KNOWN = {  # from each project's own licence page, for packages whose metadata the scanners cannot read
    "cryptography": "Apache-2.0 OR BSD-3-Clause", "packaging": "Apache-2.0 OR BSD-2-Clause", "typing_extensions": "PSF-2.0",
    "pyphen": "GPL-2.0-or-later OR LGPL-2.1-or-later OR MPL-1.1", "flask-cors": "MIT",  # 6.x: in License-Expression only
    "ipython": "BSD-3-Clause", "nvidia-nccl-cu12": "BSD-3-Clause", "cuda-bindings": "NVIDIA Software License (redistributable)",
    "cuda-toolkit": "NVIDIA CUDA EULA (redistributable)", "nvidia-nvshmem-cu12": "NVIDIA Software License (redistributable)",
    "uuid": "UNKNOWN — review: 2006 backport of the standard library's uuid; remove the dependency",
    "pdflatex": "UNKNOWN — review: small PyPI wrapper; check its licence or remove the dependency",
    # in the vLLM image (service llm)
    "sentencepiece": "Apache-2.0", "nvidia-nccl-cu13": "BSD-3-Clause", "opentelemetry-semantic-conventions-ai": "Apache-2.0",
    **{k: "NVIDIA CUDA EULA (redistributable)" for k in ("nvidia-cublas", "nvidia-cuda-crt", "nvidia-cuda-nvcc", "nvidia-cuda-runtime",
                                                        "nvidia-cudnn-cu13", "nvidia-nvjitlink", "nvidia-nvshmem-cu13", "nvidia-nvvm")},
    "cuda-tile": "UNKNOWN — review: NVIDIA cuTile Python (in the vLLM image); check its licence",
}


def guess(lic, text, name=""):
    if name in KNOWN:
        return KNOWN[name]
    lic = (lic or "").strip()
    if lic and lic.upper() != "UNKNOWN" and len(lic) < 120:
        return lic
    for pat, name in LICENCE_GUESS:
        if text and re.search(pat, text[:3000], re.M):
            return name + (" (from licence text)" if lic.upper() == "UNKNOWN" or not lic else "")
    return "see licence text" if text else "UNKNOWN"


# ---- npm
npm = {}
for part in ("frontend", "functions", "viewer3d"):
    path = f"{SCAN}/npm_{part}.json"
    if not os.path.exists(path):
        continue
    for key, v in json.load(open(path)).items():
        name, _, ver = key.rpartition("@")
        if name in ("dive", "functions", "viewer3d", "dd-model-viewer"):
            continue
        e = npm.setdefault(key, {"name": name, "version": ver, "licence": str(v.get("licenses")), "repo": v.get("repository", ""),
                                 "publisher": v.get("publisher", ""), "parts": set(), "file": v.get("licenseFile", "")})
        e["parts"].add(part)

# ---- python
py = {}
for path in sorted(glob.glob(f"{SCAN}/pyfull_*.json")):
    svc = os.path.basename(path)[7:-5]
    for p in json.load(open(path)):
        if p["Name"].lower() in SKIP_PY:
            continue
        key = f"{p['Name']}@{p['Version']}"
        text = p.get("LicenseText") if p.get("LicenseText") not in (None, "UNKNOWN") else ""
        notice = p.get("NoticeText") if p.get("NoticeText") not in (None, "UNKNOWN") else ""
        e = py.setdefault(key, {"name": p["Name"], "version": p["Version"], "licence": guess(p.get("License"), text, p["Name"]), "url": p.get("URL", ""),
                                "services": set(), "text": text, "notice": notice})
        e["services"].add(svc)


def read(f):
    try:
        return open(f.replace("/r/", ROOT + "/", 1), encoding="utf-8", errors="replace").read()
    except Exception:
        return ""


today = datetime.date.today().isoformat()
md = [f"# Third-party notices\n",
      f"deepdive includes and uses the third-party software, data and AI models below, each under its own licence. "
      f"The full licence and notice texts are in [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt). "
      f"Generated {today} by `dev/licences/notices.py`; regenerate before each release.\n",
      "Where a component is offered under a choice of licences (for example `MIT OR GPL-3.0`), deepdive uses it under the "
      "permissive one.\n",
      "## Images, programs, AI models and other components\n",
      "| Component | Version | Licence | Used for | Source |", "|---|---|---|---|---|"]
md += [f"| {n} | {v} | {l} | {u} | {s} |" for n, v, l, u, s in COMPONENTS]
md += ["\n### Not included (supplied by each installation)\n", "| Component | Terms | Note |", "|---|---|---|"]
md += [f"| {n} | {t} | {x} |" for n, t, x in NOT_INCLUDED]
counts = collections.Counter(e["licence"] for e in npm.values())
md += [f"\n## JavaScript packages ({len(npm)})\n",
       "By licence: " + ", ".join(f"{l} {c}" for l, c in counts.most_common()) + ".\n",
       "| Package | Version | Licence | Used in | Source |", "|---|---|---|---|---|"]
md += [f"| {e['name']} | {e['version']} | {e['licence']} | {', '.join(sorted(e['parts']))} | {e['repo']} |"
       for _, e in sorted(npm.items(), key=lambda x: x[0].lower())]
counts = collections.Counter(e["licence"] for e in py.values())
md += [f"\n## Python packages ({len(py)})\n",
       "By licence: " + ", ".join(f"{l} {c}" for l, c in counts.most_common()) + ".\n",
       "| Package | Version | Licence | In services | Source |", "|---|---|---|---|---|"]
md += [f"| {e['name']} | {e['version']} | {e['licence']} | {', '.join(sorted(e['services']))} | {e['url']} |"
       for _, e in sorted(py.items(), key=lambda x: x[0].lower())]
open(f"{ROOT}/THIRD_PARTY_NOTICES.md", "w").write("\n".join(md) + "\n")

sep = "\n" + "=" * 100 + "\n"
txt = [f"Third-party licence and notice texts for deepdive (generated {today} by dev/licences/notices.py).\n"
       "Components without a bundled licence file are listed with their licence name; see THIRD_PARTY_NOTICES.md for sources.\n"]
for _, e in sorted(npm.items(), key=lambda x: x[0].lower()):
    body = read(e["file"]) if e["file"] else ""
    txt.append(sep + f"{e['name']} {e['version']} (npm) — {e['licence']}\n{e['repo']}\n\n" + (body.strip() or f"Licence: {e['licence']}"))
for _, e in sorted(py.items(), key=lambda x: x[0].lower()):
    body = (e["text"] or "").strip() or f"Licence: {e['licence']}"
    if e["notice"]:
        body += "\n\nNOTICE:\n" + e["notice"].strip()
    txt.append(sep + f"{e['name']} {e['version']} (Python) — {e['licence']}\n{e['url']}\n\n" + body)
for n, v, l, u, s in COMPONENTS:
    txt.append(sep + f"{n} {v} — {l}\n{s}\n\nUsed for: {u}. Full licence text at the source above.")
open(f"{ROOT}/THIRD_PARTY_LICENSES.txt", "w").write("".join(txt) + "\n")
print(f"npm {len(npm)}, python {len(py)}, components {len(COMPONENTS)}")
unknown = [k for k, e in {**npm, **py}.items() if e["licence"] in ("UNKNOWN", "see licence text")]
print("still unknown:", len(unknown), unknown[:30])
