"""A small client for the deepdive platform's public API (docs/API.md; the contract at <api>/v1/openapi.json).

    from deepdive_api import Client
    dd = Client("https://api.example.com", token_url="https://sign-in.example.com/realms/deepdive/protocol/openid-connect/token",
                client_id="svc-…", client_secret="…")
    for asset in dd.assets("example.com"):
        for inspection in dd.inspections(asset["id"]):
            for f in dd.findings(inspection["id"]):
                print(asset["name"], inspection["date"], f["defectClass"], f["severity"])

It gets and renews the service account's token, waits and tries again when told to (429 Retry-After) or when the
server stumbles (5xx), follows the lists' pages and the event feed's cursor, and checks webhooks' signatures. Calling a
route outside the public contract, or one on its way out, raises a warning once.
"""
import hashlib
import hmac
import time
import warnings
from typing import Any, Dict, Iterator, List, Optional

import requests

__all__ = ["Client", "ApiError", "verify_webhook"]
__version__ = "1.9.0"


class ApiError(Exception):
    """The API refused a call: status, code (rate-limited, insufficient-scope, …), message, and the scopes needed."""

    def __init__(self, status: int, body: Dict[str, Any]):
        self.status = status
        self.code = body.get("code")
        self.needed = body.get("needed")
        self.body = body
        super().__init__(f"{status} {self.code or ''} {body.get('message', '')}".strip())


class Client:
    def __init__(self, api_url: str, token_url: Optional[str] = None, client_id: Optional[str] = None,
                 client_secret: Optional[str] = None, token: Optional[str] = None, retries: int = 5, timeout: float = 60):
        """api_url: the installation's API (without /v1). Either a service account (token_url, client_id,
        client_secret) or a token you renew yourself."""
        self.base = api_url.rstrip("/") + "/v1"
        self.token_url, self.client_id, self.client_secret = token_url, client_id, client_secret
        self._token, self._expires = token, float("inf") if token else 0.0
        self.retries, self.timeout = retries, timeout
        self.session = requests.Session()
        self.session.headers["User-Agent"] = f"deepdive-api-python/{__version__}"
        self._warned = set()

    # ---------- calls
    def _bearer(self) -> str:
        if self._token and time.time() < self._expires - 30:
            return self._token
        if not (self.token_url and self.client_id and self.client_secret):
            if self._token:
                return self._token
            raise ValueError("Give a service account (token_url, client_id, client_secret) or a token")
        r = self.session.post(self.token_url, data={"grant_type": "client_credentials", "client_id": self.client_id,
                                                    "client_secret": self.client_secret}, timeout=self.timeout)
        r.raise_for_status()
        t = r.json()
        self._token, self._expires = t["access_token"], time.time() + float(t.get("expires_in", 300))
        return self._token

    def request(self, method: str, path: str, json: Any = None, params: Optional[Dict[str, Any]] = None, raw: bool = False) -> Any:
        """Any call: path under /v1 (e.g. "/assets/abc"). Returns the JSON (or the response, raw=True)."""
        url = self.base + (path if path.startswith("/") else "/" + path)
        params = {k: v for k, v in (params or {}).items() if v is not None}
        for attempt in range(self.retries + 1):
            r = self.session.request(method, url, json=json, params=params, timeout=self.timeout,
                                     headers={"Authorization": f"Bearer {self._bearer()}"})
            self._notice(method, path, r)
            if r.status_code == 401 and attempt == 0 and self.client_id:
                self._expires = 0                                  # renewed once
                continue
            if (r.status_code == 429 or r.status_code >= 500) and attempt < self.retries:
                wait = r.headers.get("Retry-After")
                time.sleep(min(300, float(wait)) if wait and wait.isdigit() else min(60, 2 ** attempt))
                continue
            if r.status_code >= 400:
                try:
                    body = r.json()
                except ValueError:
                    body = {"message": r.text[:300]}
                raise ApiError(r.status_code, body)
            if raw:
                return r
            return r.json() if r.content and r.headers.get("content-type", "").startswith("application/json") else r.content
        raise ApiError(599, {"message": "Gave up"})

    def _notice(self, method: str, path: str, r) -> None:
        key = f"{method} {path.split('?')[0]}"
        if key in self._warned:
            return
        if r.headers.get("Deprecation"):
            warnings.warn(f"{key} is deprecated; it goes on {r.headers.get('Sunset')} {r.headers.get('Link') or ''}", DeprecationWarning, stacklevel=3)
            self._warned.add(key)
        elif r.headers.get("X-DeepDive-API") == "internal":
            warnings.warn(f"{key} is not in the public API contract: it may change without notice", stacklevel=3)
            self._warned.add(key)

    def pages(self, path: str, params: Optional[Dict[str, Any]] = None, limit: int = 500) -> Iterator[Dict[str, Any]]:
        """Every item of a paged list, page after page."""
        cursor = None
        while True:
            p = self.request("GET", path, params={**(params or {}), "limit": limit, "cursor": cursor})
            yield from p["items"]
            if not p.get("more"):
                return
            cursor = p["cursor"]

    # ---------- reads
    def permissions(self, org: str) -> Dict[str, Any]:
        return self.request("GET", "/me/permissions", params={"org": org})

    def sites(self, org: str) -> Iterator[Dict[str, Any]]:
        return self.pages(f"/orgs/{org}/sites")

    def assets(self, org: str, site_id: Optional[str] = None, asset_class: Optional[str] = None) -> Iterator[Dict[str, Any]]:
        return self.pages(f"/orgs/{org}/assets", {"siteId": site_id, "assetClass": asset_class})

    def asset(self, asset_id: str) -> Dict[str, Any]:
        return self.request("GET", f"/assets/{asset_id}")

    def tags(self, asset_id: str) -> Iterator[Dict[str, Any]]:
        return self.pages(f"/assets/{asset_id}/tags")

    def inspections(self, asset_id: str) -> Iterator[Dict[str, Any]]:
        return self.pages(f"/assets/{asset_id}/inspections")

    def inspection(self, inspection_id: str) -> Dict[str, Any]:
        return self.request("GET", f"/inspections/{inspection_id}")

    def findings(self, inspection_id: str) -> Iterator[Dict[str, Any]]:
        return self.pages(f"/inspections/{inspection_id}/findings")

    def final_report(self, inspection_id: str, pdf: bool = False):
        """The sealed report: its details and the PDF (base64), or with pdf=True the PDF's bytes."""
        if pdf:
            return self.request("GET", f"/inspections/{inspection_id}/reports/final", params={"format": "pdf"}, raw=True).content
        return self.request("GET", f"/inspections/{inspection_id}/reports/final")

    # ---------- references
    def set_asset_refs(self, asset_id: str, refs: List[Dict[str, str]]) -> Dict[str, Any]:
        return self.request("PUT", f"/assets/{asset_id}/external-refs", json={"refs": refs})

    def set_tag_refs(self, tag_id: str, refs: List[Dict[str, str]]) -> Dict[str, Any]:
        return self.request("PUT", f"/tags/{tag_id}/external-refs", json={"refs": refs})

    def set_site_refs(self, site_id: str, refs: List[Dict[str, str]]) -> Dict[str, Any]:
        return self.request("PUT", f"/sites/{site_id}/external-refs", json={"refs": refs})

    def set_inspection_refs(self, inspection_id: str, refs: List[Dict[str, str]]) -> Dict[str, Any]:
        return self.request("PUT", f"/inspections/{inspection_id}/external-refs", json={"refs": refs})

    def set_finding_refs(self, finding_id: str, refs: List[Dict[str, str]]) -> Dict[str, Any]:
        return self.request("PUT", f"/findings/{finding_id}/external-refs", json={"refs": refs})

    def lookup(self, org: str, system: str, ref: str) -> List[Dict[str, Any]]:
        """The records carrying a reference in another system."""
        return self.request("GET", f"/orgs/{org}/external-refs", params={"system": system, "id": ref})["matches"]

    def sync_asset_register(self, org: str, system: str, sites=None, assets=None, tags=None, dry_run: bool = False) -> Dict[str, Any]:
        """Keep the asset register in step with another system's (docs/ASSET-REGISTER.md). With problems, nothing
        changes and ApiError carries them (error.body["errors"])."""
        return self.request("POST", f"/orgs/{org}/asset-register",
                            json={"system": system, "sites": sites or [], "assets": assets or [], "tags": tags or [], "dryRun": dry_run})

    # ---------- maintenance
    def work_requests(self, org: str, status: Optional[str] = None, since: Optional[str] = None) -> List[Dict[str, Any]]:
        return self.request("GET", f"/orgs/{org}/work-requests", params={"status": status, "since": since})["workRequests"]

    def ack_work_request(self, work_request_id: str, system: str, work_order: str) -> Dict[str, Any]:
        return self.request("POST", f"/work-requests/{work_request_id}/ack", json={"system": system, "workOrder": work_order})

    def maintenance_update(self, **update: Any) -> Dict[str, Any]:
        """What maintenance did: workRequestId or system + workOrder, status and/or outcome, notes, … (docs/MAINTENANCE.md)."""
        return self.request("POST", "/maintenance/updates", json=update)

    # ---------- sensors
    def sensors(self, asset_id: str) -> List[Dict[str, Any]]:
        return self.request("GET", f"/assets/{asset_id}/sensors")["sensors"]

    def send_readings(self, sensor_id: str, readings: List[Any]) -> Dict[str, Any]:
        """Readings [(time, value)] or [{"t", "v"}], in batches of 10,000. Returns the totals."""
        total = {"accepted": 0, "rejected": []}
        for i in range(0, len(readings), 10000):
            batch = [list(x) if isinstance(x, tuple) else x for x in readings[i:i + 10000]]
            out = self.request("POST", f"/sensors/{sensor_id}/readings", json={"readings": batch})
            total["accepted"] += out.get("accepted", 0)
            total["rejected"] += [{**x, "i": x["i"] + i} for x in out.get("rejected", [])]
        return total

    def readings(self, sensor_id: str, start: Optional[str] = None, end: Optional[str] = None, resolution: Optional[str] = None) -> Dict[str, Any]:
        return self.request("GET", f"/sensors/{sensor_id}/readings", params={"from": start, "to": end, "resolution": resolution})

    def send_by_source(self, org: str, readings: List[Any]) -> Dict[str, Any]:
        """Readings for many sensors at once, named by their source tags: [(source, time, value)] or [{"source", "t", "v"}],
        in batches of 50,000 (Professional+; docs/SENSOR-FEEDS.md). Returns the totals and the tags matching no sensor."""
        total: Dict[str, Any] = {"accepted": 0, "sensors": 0, "unknown": {}, "refused": [], "rejected": []}
        for i in range(0, len(readings), 50000):
            batch = [{"source": x[0], "t": x[1], "v": x[2]} if isinstance(x, (list, tuple)) else x for x in readings[i:i + 50000]]
            out = self.request("POST", f"/orgs/{org}/readings", json={"readings": batch})
            total["accepted"] += out.get("accepted", 0)
            total["sensors"] = max(total["sensors"], out.get("sensors", 0))
            for u in out.get("unknown", []):
                total["unknown"][u["source"]] = total["unknown"].get(u["source"], 0) + u["readings"]
            total["refused"] += out.get("refused", [])
            total["rejected"] += out.get("rejected", [])
        return total

    def send_events(self, org: str, events: List[Dict[str, Any]]) -> Dict[str, Any]:
        """Operating states and alarms by their channels' source tags (docs/OPERATIONS.md), in batches of 20,000:
        {"source", "t", "code"} for a state; {"source", "t", "code", "id"?, "severity"?, "end"?} or {"source", "t", "id", "cleared": True} for alarms."""
        total: Dict[str, Any] = {"states": 0, "raised": 0, "cleared": 0, "unknown": [], "rejected": []}
        for i in range(0, len(events), 20000):
            out = self.request("POST", f"/orgs/{org}/ot-events", json={"events": events[i:i + 20000]})
            for k in ("states", "raised", "cleared"):
                total[k] += out.get(k, 0)
            total["unknown"] += out.get("unknown", []); total["rejected"] += out.get("rejected", [])
        return total

    def operations(self, asset_id: str, start: Optional[str] = None, end: Optional[str] = None) -> Dict[str, Any]:
        return self.request("GET", f"/assets/{asset_id}/operations", params={"from": start, "to": end})

    def finding_operations(self, finding_id: str) -> Dict[str, Any]:
        """What the asset went through before a finding: alarms on its part and time in each state since the inspection before."""
        return self.request("GET", f"/findings/{finding_id}/operations")

    def sensor_templates(self, org: str) -> List[Dict[str, Any]]:
        return self.request("GET", f"/orgs/{org}/sensor-templates")["templates"]

    def apply_template(self, template_id: str, assets: List[Any], dry_run: bool = False) -> Dict[str, Any]:
        """assets: asset ids, or {"assetId", "code"} (code: what {asset} stands for in its source tags)."""
        body = [a if isinstance(a, dict) else {"assetId": a} for a in assets]
        return self.request("POST", f"/sensor-templates/{template_id}/apply", json={"assets": body, "dryRun": dry_run})

    def set_limits(self, sensor_id: str, high=None, high_warn=None, low=None, low_warn=None, deadband=None) -> Dict[str, Any]:
        """A sensor's own limits (in its unit); all None: none of its own (its measurement's apply, if any)."""
        lim = {k: v for k, v in {"high": high, "highWarn": high_warn, "low": low, "lowWarn": low_warn, "deadband": deadband}.items() if v is not None}
        return self.request("PATCH", f"/sensors/{sensor_id}", json={"limits": lim or None})["sensor"]

    def sensor_alarms(self, org: str, status: str = "open") -> List[Dict[str, Any]]:
        """The organisation's sensor alarms: open (active, acknowledged, cleared), all, or some of active, acknowledged, cleared, closed."""
        return self.request("GET", f"/orgs/{org}/sensor-alarms", params={"status": status})["alarms"]

    def acknowledge_alarm(self, alarm_id: str, note: str = "") -> Dict[str, Any]:
        return self.request("POST", f"/sensor-alarms/{alarm_id}/acknowledge", json={"note": note})["alarm"]

    # ---------- what changed (Enterprise; docs/CHANGES.md)
    def changes(self, org: str, cursor: str = "now", kinds: Optional[List[str]] = None, limit: int = 1000) -> Dict[str, Any]:
        """One page of what changed after the cursor ("now": none, and where to start)."""
        return self.request("GET", f"/orgs/{org}/changes", params={"cursor": cursor, "kinds": ",".join(kinds) if kinds else None, "limit": limit})

    def follow_changes(self, org: str, cursor: str = "now", kinds: Optional[List[str]] = None, every: float = 60, stop=None) -> Iterator[Dict[str, Any]]:
        """Each change as it comes: {seq, kind, id, op: upsert | delete, data}. Keep change["seq"] to carry on after a restart."""
        while not (stop and stop()):
            page = self.changes(org, cursor, kinds)
            yield from page["changes"]
            cursor = page["cursor"]
            if not page.get("more"):
                time.sleep(every)

    # ---------- the audit log (Enterprise; docs/AUDIT-LOG.md)
    def audit(self, org: str, cursor: str = "now", **filters: Any) -> Dict[str, Any]:
        """One page of the security audit log after the cursor; filters: outcome, action, actor, since, limit."""
        return self.request("GET", f"/orgs/{org}/audit", params={"cursor": cursor, **filters})

    # ---------- events
    def events(self, org: str, cursor: str = "now", types: Optional[List[str]] = None) -> Dict[str, Any]:
        """One page of the feed after the cursor ("now": none, and where to start)."""
        return self.request("GET", f"/orgs/{org}/events", params={"cursor": cursor, "types": ",".join(types) if types else None, "limit": 500})

    def follow(self, org: str, cursor: str = "now", types: Optional[List[str]] = None, every: float = 60, stop=None) -> Iterator[Dict[str, Any]]:
        """Each event as it comes, polling every `every` seconds while there is nothing new. Keep event["cursor"]
        (added to each) to carry on from there after a restart. stop(): true to end."""
        while not (stop and stop()):
            page = self.events(org, cursor, types)
            for e in page["events"]:
                yield {**e, "cursor": e["id"][4:]}         # an event's number: the cursor to carry on after it
            cursor = page["cursor"]
            if not page.get("more"):
                time.sleep(every)


def verify_webhook(secret: str, headers: Dict[str, str], body: bytes, tolerance: int = 300) -> bool:
    """True when a webhook call is ours: its signature matches and its timestamp is recent (seconds)."""
    h = {k.lower(): v for k, v in headers.items()}
    ts, sig = h.get("x-deepdive-timestamp", ""), h.get("x-deepdive-signature", "")
    if not ts.isdigit() or abs(time.time() - int(ts)) > tolerance or not sig.startswith("sha256="):
        return False
    expected = hmac.new(secret.encode(), ts.encode() + b"." + body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, sig[7:])
