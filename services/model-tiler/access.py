"""Who may use the tiler, without reading records (starting a job and listing engines: calls the platform API signed,
service_auth.py):
  - tiles: a tile pass from the API for that model, signed with SERVICE_SECRET (shared with the API):
      dtp1.<base64url JSON {u, m: [model ids], e: expiry (s)}>.<base64url HMAC-SHA256 of "pass:" + the middle part>
    as a Bearer header, or ?t= for requests that can't set headers."""
import base64
import hashlib
import hmac
import json
import os
import time



class Denied(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def _token(request):
    header = request.headers.get('Authorization', '')
    return header[7:] if header.startswith('Bearer ') else request.args.get('t')


def _unb64(s):
    return base64.urlsafe_b64decode(s + '=' * (-len(s) % 4))


def require_pass(request, model_id, now=None):
    """The tile pass of a request, if it is for this model and still valid."""
    token = _token(request) or ''
    secret = os.environ.get('SERVICE_SECRET', '')
    parts = token.split('.')
    if len(parts) != 3 or parts[0] != 'dtp1' or not secret:
        raise Denied(401, 'A tile pass is needed')
    expected = hmac.new(secret.encode(), ('pass:' + parts[1]).encode(), hashlib.sha256).digest()
    try:
        given = _unb64(parts[2])
        body = json.loads(_unb64(parts[1]))
    except Exception:
        raise Denied(401, 'A tile pass is needed')
    if not hmac.compare_digest(expected, given):
        raise Denied(401, 'A tile pass is needed')
    if float(body.get('e') or 0) < (now or time.time()):
        raise Denied(401, 'The tile pass has expired')
    if str(model_id) not in [str(m) for m in body.get('m') or []]:
        raise Denied(403, 'You do not have access to this model')
    return body
