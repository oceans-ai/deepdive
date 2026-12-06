"""Stored files by path, for the platform's services (the same file in each; functions/src/api/files.ts is the API's):
an S3-compatible store (SeaweedFS locally and on-prem, MinIO, AWS S3, Google Cloud Storage's S3 interface, ...):

    S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY, S3_SECRET_KEY, S3_REGION (us-east-1); S3_PUBLIC_ENDPOINT for links other
    servers or browsers use, when they reach the store at another address

A path is what records keep (images/projects/x.jpg). Ranges are inclusive at both ends.
"""
import os
import re

BUCKET = os.environ.get("S3_BUCKET", "deepdive")
_clients = {}


def _s3(public=False):
    key = "public" if public and os.environ.get("S3_PUBLIC_ENDPOINT") else "own"
    if key not in _clients:
        import boto3
        from botocore.config import Config
        endpoint = os.environ.get("S3_PUBLIC_ENDPOINT") if key == "public" else os.environ.get("S3_ENDPOINT")
        _clients[key] = boto3.client("s3", endpoint_url=endpoint, region_name=os.environ.get("S3_REGION", "us-east-1"),
                                     aws_access_key_id=os.environ.get("S3_ACCESS_KEY"), aws_secret_access_key=os.environ.get("S3_SECRET_KEY"),
                                     config=Config(signature_version="s3v4", s3={"addressing_style": "path"}))
    return _clients[key]


def path_of(value):
    """A file field's path (a path as records keep it), else None (a link)."""
    if not value or not isinstance(value, str) or re.match(r"^https?://", value) or value.startswith("/"):
        return None
    return value


class Stored:
    """A stored file: its size, ranges of it, a copy on disk."""

    def __init__(self, path, size):
        self.path, self.size = path, size

    def read(self, start=None, end=None):
        extra = {"Range": f"bytes={start}-{end}"} if start is not None else {}
        return _s3().get_object(Bucket=BUCKET, Key=self.path, **extra)["Body"].read()

    def download(self, local):
        _s3().download_file(BUCKET, self.path, local)


def stat(path):
    """The stored file at path, or None."""
    try:
        return Stored(path, _s3().head_object(Bucket=BUCKET, Key=path)["ContentLength"])
    except Exception as e:
        if getattr(e, "response", {}).get("Error", {}).get("Code") in ("404", "NoSuchKey", "NotFound"):
            return None
        raise


def exists(path):
    return stat(path) is not None


def read(path):
    return _s3().get_object(Bucket=BUCKET, Key=path)["Body"].read()


def download(path, local):
    _s3().download_file(BUCKET, path, local)


def write(path, data, content_type="application/octet-stream"):
    if isinstance(data, str):
        data = data.encode()
    _s3().put_object(Bucket=BUCKET, Key=path, Body=data, ContentType=content_type)


def upload(path, local, content_type="application/octet-stream"):
    """A file from disk; returns the stored size."""
    _s3().upload_file(local, BUCKET, path, ExtraArgs={"ContentType": content_type})
    return stat(path).size


def read_link(path, seconds=6 * 3600):
    """A link another server can read the file with for a while."""
    return _s3(public=True).generate_presigned_url("get_object", Params={"Bucket": BUCKET, "Key": path}, ExpiresIn=seconds)


def fetch(value, timeout=60):
    """A file's bytes from a path, or from an http(s) link."""
    path = path_of(value)
    if path:
        return read(path)
    import urllib.request   # not requests: not every service's image has it
    if not str(value).startswith(("http://", "https://")):
        raise ValueError("Not a stored path or an http(s) link")
    with urllib.request.urlopen(value, timeout=timeout) as r:
        return r.read()
