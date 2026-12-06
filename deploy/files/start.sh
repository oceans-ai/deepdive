#!/bin/sh
# The file store (SeaweedFS, S3), hardened (security review 2026-11, A9):
#
# - Only the S3 gateway (8333) listens on the network. The master, volume server and filer listen inside this container
#   only (127.0.0.1), so no other container can read, write or remove files around S3 and its keys (their HTTP and
#   gRPC ports were open to every service before).
# - One S3 identity per caller, from the installation's .env: the platform (the API and the jobs worker: everything),
#   and each processing service limited to the folders it uses (reading also covers HEAD; writing covers multipart).
#   The AI detector and trainer and the report service have no key: they use links the API signs.
# - The bucket is made here once the store answers (the files-bucket container is no longer needed).
set -e
mkdir -p /etc/seaweedfs
ident() {   # ident NAME ACCESS_KEY SECRET ACTIONS_JSON: an identity, left out while its secret is not set (an older .env)
  [ -n "$3" ] || return 0
  printf ',\n  {"name": "%s", "credentials": [{"accessKey": "%s", "secretKey": "%s"}], "actions": %s}' "$1" "$2" "$3" "$4"
}
B=deepdive
{
  printf '{"identities": [\n  {"name": "deepdive", "credentials": [{"accessKey": "%s", "secretKey": "%s"}], "actions": ["Admin", "Read", "List", "Tagging", "Write"]}' "$S3_ACCESS_KEY" "$S3_SECRET_KEY"
  ident thermal deepdive-thermal "$S3_SECRET_THERMAL" "[\"Read:$B/images/*\", \"Read:$B/thermal/*\", \"Read:$B/plant-layouts/*\", \"Write:$B/thermal/*\"]"
  ident plant-layout deepdive-plant-layout "$S3_SECRET_PLANT_LAYOUT" "[\"Read:$B/plant-layouts/*\", \"Write:$B/plant-layouts/*\"]"
  ident documents deepdive-documents "$S3_SECRET_DOCUMENTS" "[\"Read:$B/standards-docs/*\", \"Write:$B/standards-docs/*\"]"
  ident model-tiler deepdive-model-tiler "$S3_SECRET_MODEL_TILER" "[\"Read:$B/models-source/*\", \"Read:$B/tilesets/*\", \"Write:$B/tilesets/*\"]"
  ident photogrammetry deepdive-photogrammetry "$S3_SECRET_PHOTOGRAMMETRY" "[\"Read:$B/images/*\", \"Read:$B/models-source/*\", \"Write:$B/models-source/*\"]"
  printf '\n]}\n'
} > /etc/seaweedfs/s3.json

# the store itself, inside this container only
weed server -dir=/data -ip=127.0.0.1 -ip.bind=127.0.0.1 -filer -volume.max=0 -master.volumeSizeLimitMB=1024 &
store=$!
# the bucket, once the store answers
(
  until echo 's3.bucket.list' | weed shell -master=127.0.0.1:9333 -filer=127.0.0.1:8888 2>/dev/null | grep -q "$B"; do
    echo "s3.bucket.create -name $B" | weed shell -master=127.0.0.1:9333 -filer=127.0.0.1:8888 >/dev/null 2>&1 || true
    sleep 2
  done
  echo "bucket $B ready"
) &
# S3, the only door, on the network
weed s3 -filer=127.0.0.1:8888 -ip.bind=0.0.0.0 -port=8333 -config=/etc/seaweedfs/s3.json &
s3=$!
# either stopping stops the container (and its restart policy starts both again)
while kill -0 "$store" 2>/dev/null && kill -0 "$s3" 2>/dev/null; do sleep 5; done
kill "$store" "$s3" 2>/dev/null || true
exit 1
