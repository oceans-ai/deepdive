"""The services' files module (services/*/files.py, the same in each) on the S3 store (the Postgres profile's
SeaweedFS): write, read, ranges as the tiler reads tiles, stat, upload and download, a link other servers can read,
a link is not taken for a path, a link read. Made-up data; removed after.

    docker run --rm --network host -v "$PWD/services/model-tiler:/svc:ro" -v "$PWD/dev/smoke:/smoke:ro" \
      -e S3_ENDPOINT=http://localhost:8333 -e S3_BUCKET=deepdive -e S3_ACCESS_KEY=deepdive-local \
      -e S3_SECRET_KEY=local-dev-password-s3 python:3.11-slim \
      bash -c "pip install -q boto3==1.35.57 requests && python /smoke/files_py_s3_smoke.py"
"""
import os
import sys
import tempfile
import requests
sys.path.insert(0, "/svc")
import files

results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


data = bytes(range(256)) * 40
files.write("e2e-py/a.bin", data)
check("read back", files.read("e2e-py/a.bin") == data)
st = files.stat("e2e-py/a.bin")
check(f"stat: its size ({st.size if st else None})", st and st.size == len(data))
check("a range (inclusive, as the tiler reads tiles)", st.read(10, 19) == data[10:20])
check("a missing file has no stat", files.stat("e2e-py/none.bin") is None and not files.exists("e2e-py/none.bin"))
with tempfile.TemporaryDirectory() as d:
    local = os.path.join(d, "x.bin")
    with open(local, "wb") as f:
        f.write(data * 3)
    check("uploaded from disk (the stored size)", files.upload("e2e-py/b.bin", local, "application/zip") == len(data) * 3)
    files.download("e2e-py/b.bin", os.path.join(d, "y.bin"))
    check("downloaded to disk", open(os.path.join(d, "y.bin"), "rb").read() == data * 3)
link = files.read_link("e2e-py/a.bin", 600)
r = requests.get(link, timeout=30)
check(f"a link another server can read ({r.status_code})", r.status_code == 200 and r.content == data)
check("a link is not taken for a path", files.path_of("https://files.example.com/deepdive/e2e-py/a.bin?X-Amz-Signature=x") is None and files.path_of("e2e-py/a.bin") == "e2e-py/a.bin")
check("a path read from the store", files.fetch("e2e-py/a.bin") == data)
check("a link read (no requests needed)", files.fetch(link) == data)
files._s3().delete_objects(Bucket=files.BUCKET, Delete={"Objects": [{"Key": "e2e-py/a.bin"}, {"Key": "e2e-py/b.bin"}]})
print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
