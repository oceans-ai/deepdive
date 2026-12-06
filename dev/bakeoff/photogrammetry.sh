#!/usr/bin/env bash
# Photogrammetry bake-off (the plan's step C): run one engine on one set of images and record time, peak memory and
# what it produced, so engines are chosen on evidence.
#
#   dev/bakeoff/photogrammetry.sh <engine> <name> <images-dir> <out-root>
#     engine: odm            OpenDroneMap (AGPL-3.0), run unmodified from its image (ODM_VERSION, default 3.6.2)
#             odm-gpu        the same, its GPU build (the machine's NVIDIA GPU through Docker)
#             colmap         COLMAP (BSD): the camera solve only, for comparing how many photos each places
#     images: a folder of the photos (a gcp_list.txt beside them is used as ground control)
#
# Writes <out-root>/<engine>-<name>/ (the engine's project with its outputs), <engine>-<name>.log and
# <engine>-<name>.json (seconds, peak memory, the engine's own quality figures).
# Limits so a run can't exhaust the machine: MEM_LIMIT (default 7g), CPUS (default 8), TIME_LIMIT (default 3h).
# Engine settings: ODM_ARGS (default: a light preset, see below); PRESET prepares the photos as the service does.
# Sample data (public, open licences) lives outside the repository (~/bakeoff-data/photogrammetry); never customer data.
set -euo pipefail
engine=$1; name=$2; indir=$(cd "$3" && pwd); outroot=$(mkdir -p "$4" && cd "$4" && pwd)
out="$outroot/$engine-$name"
log="$outroot/$engine-$name.log"
container="bakeoff-pg-$engine-$name"
docker rm -f "$container" >/dev/null 2>&1 || true
# the engines write as root: the last run cleared through a container
docker run --rm -v "$outroot:/r" alpine:3.20 rm -rf "/r/$engine-$name" "/r/$engine-$name.exit"
mkdir -p "$out/images"
# the images as links would point outside the mount: copy (hard links where the disk allows)
shopt -s nullglob nocaseglob; photos=("$indir"/*.jpg "$indir"/*.jpeg); shopt -u nocaseglob
cp -l "${photos[@]}" "$out/images/" 2>/dev/null || cp "${photos[@]}" "$out/images/"
[ -f "$indir/gcp_list.txt" ] && cp "$indir/gcp_list.txt" "$out/"
[ -f "$indir/../gcp_list.txt" ] && cp "$indir/../gcp_list.txt" "$out/" || true
# photos prepared as the service prepares them for a preset (services/photogrammetry/prepare.py): PRESET=fast|standard|high
if [ -n "${PRESET:-}" ]; then
  mem_bytes=$(python3 -c "v='${MEM_LIMIT:-7g}'.lower(); print(int(float(v[:-1]) * {'g': 1 << 30, 'm': 1 << 20}[v[-1]]))")
  # links would shrink the originals too: real copies
  rm -rf "$out/images"; mkdir -p "$out/images"; cp "${photos[@]}" "$out/images/"
  docker run --rm -u "$(id -u):$(id -g)" -v "$out:/p" -e PYTHONPATH=/svc/lib -w /svc/app --entrypoint python3 deepdive-dev-photogrammetry \
    -c "import prepare; s = prepare.downscale('/p/images', '$PRESET', $mem_bytes); prepare.scale_gcp('/p/gcp_list.txt', s); print(len(s), 'photos made smaller;', prepare.downscale.thinned, 'kept of given')"
fi
ODM_VERSION=${ODM_VERSION:-3.6.2}
case "$engine" in
  odm|odm-gpu)
    # light preset: medium features, low point cloud quality, a capped mesh; enough to judge and fast on a laptop
    args=(${ODM_ARGS:---feature-quality medium --pc-quality low --mesh-size 300000 --max-concurrency ${CPUS:-8}})
    image="opendronemap/odm:$ODM_VERSION"; gpu=()
    if [ "$engine" = odm-gpu ]; then image="opendronemap/odm:$ODM_VERSION-gpu"; gpu=(--gpus all); fi
    cmd=(docker run --rm --name "$container" -m "${MEM_LIMIT:-7g}" --memory-swap "${MEM_LIMIT:-7g}" --cpus "${CPUS:-8}" "${gpu[@]}"
         -v "$outroot:/datasets" "$image" --project-path /datasets "$engine-$name" "${args[@]}")
    ;;
  colmap)
    # the camera solve only (the step where engines differ most on orbits): GPU features, matching guided by the
    # photos' GPS, incremental mapping (COLMAP_MAPPER=global_mapper for the global one where the build has it)
    cmd=(docker run --rm --name "$container" -m "${MEM_LIMIT:-7g}" --memory-swap "${MEM_LIMIT:-7g}" --cpus "${CPUS:-8}" --gpus all
         -v "$out:/p" colmap/colmap:${COLMAP_VERSION:-20260929.8466} bash -c "set -e; mkdir -p /p/colmap/sparse
           colmap feature_extractor --database_path /p/colmap/db.db --image_path /p/images --ImageReader.single_camera 1 --ImageReader.camera_model OPENCV --FeatureExtraction.use_gpu 1 --FeatureExtraction.max_image_size ${COLMAP_MAX_SIDE:-2000}
           colmap spatial_matcher --database_path /p/colmap/db.db --FeatureMatching.use_gpu 1 --SpatialMatching.max_num_neighbors 50
           colmap ${COLMAP_MAPPER:-mapper} --database_path /p/colmap/db.db --image_path /p/images --output_path /p/colmap/sparse
           for m in /p/colmap/sparse/*; do echo \"== piece \$(basename \$m)\"; colmap model_analyzer --path \$m 2>&1; done | tee /p/colmap/analysis.txt")
    ;;
  *) echo "Unknown engine: $engine" >&2; exit 2 ;;
esac
echo "${cmd[*]}" > "$log"
start=$(date +%s); peak=0
( timeout "${TIME_LIMIT:-3h}" "${cmd[@]}" >> "$log" 2>&1; echo $? > "$out.exit" ) &
runner=$!
while kill -0 $runner 2>/dev/null; do
  m=$(docker stats --no-stream --format '{{.MemUsage}}' "$container" 2>/dev/null | awk '{print $1}' || true)
  if [ -n "$m" ]; then
    mb=$(python3 -c "import re; v='$m'; n=float(re.match(r'[0-9.]+',v).group()); u=re.sub(r'[0-9.]+','',v); print(int(n*{'B':1/1048576,'KiB':1/1024,'MiB':1,'GiB':1024}.get(u,1)))" || echo 0)
    if [ "$mb" -gt "$peak" ]; then peak=$mb; fi
  fi
  sleep 5
done
code=$(cat "$out.exit" 2>/dev/null || echo 1); rm -f "$out.exit"
secs=$(( $(date +%s) - start ))
python3 "$(dirname "$0")/photogrammetry_summary.py" "$out" "$secs" "$peak" "$code" "$engine" "$name" > "$outroot/$engine-$name.json"
cat "$outroot/$engine-$name.json"
