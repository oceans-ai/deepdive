"""Calls from the platform API, checked (functions/src/api/services.ts signs them). Services that read no records
trust what a call tells them (which image, which files, where to report), so those routes take only signed calls:
    X-DeepDive-Signature: t=<unix seconds>,s=<hex HMAC-SHA256 of "call:<t>.<raw body>" with SERVICE_SECRET>
accepted for 10 minutes. SERVICE_SECRET is shared with the API (a made-up value locally; a secret when deployed).
The same file is in each service that needs it (like files.py)."""
import hashlib
import hmac
import os
import time

MAX_AGE_S = 600


def signed_by_api(request, now=None):
    """True when the request is signed by the platform API."""
    secret = os.environ.get("SERVICE_SECRET", "")
    header = request.headers.get("X-DeepDive-Signature", "")
    if not secret or not header:
        return False
    parts = dict(p.split("=", 1) for p in header.split(",") if "=" in p)
    try:
        t = int(parts.get("t", ""))
    except ValueError:
        return False
    if abs((now or time.time()) - t) > MAX_AGE_S:
        return False
    expected = hmac.new(secret.encode(), b"call:%d." % t + request.get_data(cache=True), hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, parts.get("s", ""))
