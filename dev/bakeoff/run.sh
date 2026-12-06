#!/usr/bin/env bash
# 3D tiling bake-off: run one tiling engine on one model and record time, peak memory and output size.
#
#   dev/bakeoff/run.sh <engine> <name> <input-dir> <out-root>
#     engine: mago | obj2tiles
#     input:  a folder holding the model (OBJ + MTL + textures, or a GLB)
#
# Writes <out-root>/<engine>-<name>/ (the tileset), <engine>-<name>.log and <engine>-<name>.json (measurements).
# Engines run in containers with a memory cap (MEM_LIMIT, default 10g) so a run that needs more is stopped
# instead of exhausting the machine: mago from gaia3d/mago-3d-tiler, Obj2Tiles from the model-tiler image.
# Extra engine arguments: MAGO_ARGS, OBJ2TILES_ARGS (default: --preset standard). Time limit: TIME_LIMIT (default 2h).
# mago's Java heap: MAGO_HEAP (default 7g; the JVM default of a quarter of the cap is too small and fails silently).
set -euo pipefail
engine=$1; name=$2; indir=$(cd "$3" && pwd); outroot=$(cd "$4" && pwd)
out="$outroot/$engine-$name"
rm -rf "$out"; mkdir -p "$out"
log="$outroot/$engine-$name.log"
container="bakeoff-$engine-$name"
docker rm -f "$container" >/dev/null 2>&1 || true
user="$(id -u):$(id -g)"
case "$engine" in
  mago)
    type=obj; ls "$indir"/*.glb >/dev/null 2>&1 && type=glb
    # mago needs a writable input folder
    cmd=(docker run --rm --name "$container" -m "${MEM_LIMIT:-10g}" -u "$user" -v "$indir:/in" -v "$out:/out"
         -e JAVA_TOOL_OPTIONS="-Xmx${MAGO_HEAP:-7g}" gaia3d/mago-3d-tiler:1.16.4 -i /in -o /out -it "$type" ${MAGO_ARGS:-})
    ;;
  obj2tiles)
    obj=$(cd "$indir" && ls *.obj | head -1)
    cmd=(docker run --rm --name "$container" -m "${MEM_LIMIT:-10g}" -u "$user" -v "$indir:/in:ro" -v "$out:/out"
         --entrypoint /opt/obj2tiles/Obj2Tiles deepdive-dev-model-tiler ${OBJ2TILES_ARGS:---preset standard} "/in/$obj" /out)
    ;;
  *) echo "unknown engine $engine"; exit 2 ;;
esac

start=$(date +%s.%N)
timeout "${TIME_LIMIT:-7200}" "${cmd[@]}" > "$log" 2>&1 &
pid=$!; peak=0
# peak memory of the container, sampled every 2 s
while kill -0 $pid 2>/dev/null; do
  m=$(docker stats --no-stream --format '{{.MemUsage}}' "$container" 2>/dev/null | awk '{print $1}' || true)
  if [ -n "$m" ]; then
    bytes=$(python3 -c "import re,sys;v=sys.argv[1];n=float(re.findall(r'[\d.]+',v)[0]);u=re.findall(r'[A-Za-z]+',v)[0];print(int(n*{'B':1,'KiB':1024,'MiB':1024**2,'GiB':1024**3}.get(u,1)))" "$m")
    if [ "$bytes" -gt "$peak" ]; then peak=$bytes; fi
  fi
  sleep 2
done
status=0; wait $pid || status=$?
end=$(date +%s.%N)
# 124: time limit; 137: killed (memory cap)
[ $status -ne 0 ] && echo "exit status $status" >> "$log"
docker rm -f "$container" >/dev/null 2>&1 || true

tileset=$(find "$out" -name tileset.json -not -path '*/temp/*' | head -1)
python3 - "$out" "$tileset" "$start" "$end" "$((peak / 1048576))" "$engine" "$name" "$status" > "$outroot/$engine-$name.json" <<'EOF'
import json, os, sys
out, tileset, start, end, peak, engine, name, status = sys.argv[1:]
files = [os.path.join(d, f) for d, _, fs in os.walk(out) if '/temp' not in d for f in fs]
size = sum(os.path.getsize(f) for f in files)
depth = tiles = contents = 0
def walk(t, d=1):
    global depth, tiles, contents
    tiles += 1; depth = max(depth, d)
    if t.get('content') or t.get('contents'): contents += 1
    for c in (t.get('children') or []): walk(c, d + 1)
root_error = None
if tileset:
    ts = json.load(open(tileset)); walk(ts['root']); root_error = ts['root'].get('geometricError')
outcome = {'0': 'ok', '124': 'time limit', '137': 'memory cap'}.get(status, f'exit {status}')
print(json.dumps({'engine': engine, 'model': name, 'outcome': outcome if tileset or status != '0' else 'no tileset',
                  'seconds': round(float(end) - float(start), 1), 'peakMemoryMB': int(peak),
                  'outputMB': round(size / 1048576, 1), 'files': len(files), 'tilesetNodes': tiles, 'tileContents': contents,
                  'depth': depth, 'rootGeometricError': root_error, 'tileset': os.path.relpath(tileset, out) if tileset else None}))
EOF
cat "$outroot/$engine-$name.json"
