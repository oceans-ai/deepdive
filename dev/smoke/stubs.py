"""Made-up outside systems for the API checks: each consumes what the platform hands out the way a customer's system
would, so a check proves the output is usable, not just that a call answered. Built on the Python client
(sdk/python: mount it at /sdk, as the contract checks do).

  WebhookReceiver   a customer's endpoint: takes the signed calls, checks each signature (verify_webhook), keeps the events
  FeedPoller        a system on an OT network (no inbound calls): follows the event feed by its cursor, as the client does
  ServiceAccount    a service account made for a stub, with its own client (Client) on its client id and secret
  ConditionMonitor  a condition-monitoring system: sends a sensor's readings through the client as a service account
  BucketLoader      a warehouse load job: reads latest.json in the customer's bucket, then each file it lists

    from stubs import WebhookReceiver, FeedPoller, ServiceAccount, ConditionMonitor

Made-up values only; each removes what it made (stop(), remove()).
"""
import gzip, json, os, sys, threading, time
from http.server import BaseHTTPRequestHandler, HTTPServer

sys.path.insert(0, "/sdk/python")
from deepdive_api import ApiError, Client, verify_webhook  # noqa: E402

API_URL = "http://localhost:5014"
TOKEN_URL = "http://localhost:8180/realms/deepdive/protocol/openid-connect/token"


def wait_for(fn, seconds=60, step=0.5):
    end = time.time() + seconds
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(step)
    return None


class WebhookReceiver:
    """A customer's webhook endpoint. secret (set once the webhook is made) turns on signature checks: a call whose
    signature is wrong is answered 401 and kept apart (bad)."""

    def __init__(self, port, host=None):
        self.port, self.host = port, host or os.environ.get("RECEIVER_HOST", "172.17.0.1")
        self.secret, self.events, self.bad = None, [], []
        me = self

        class H(BaseHTTPRequestHandler):
            def do_POST(self):
                body = self.rfile.read(int(self.headers.get("content-length") or 0))
                headers = {k.lower(): v for k, v in self.headers.items()}
                if me.secret and not verify_webhook(me.secret, headers, body):
                    me.bad.append({"headers": headers, "body": body}); self.send_response(401); self.end_headers(); return
                try:
                    me.events.append({**json.loads(body), "_delivery": headers.get("x-deepdive-delivery")})
                except Exception:
                    me.bad.append({"headers": headers, "body": body})
                self.send_response(204); self.end_headers()

            def log_message(self, *a):
                pass

        self.server = HTTPServer(("0.0.0.0", port), H)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    @property
    def url(self):
        return f"http://{self.host}:{self.port}/hook"

    def of(self, event, pred=lambda e: True):
        return [e for e in self.events if e.get("event") == event and pred(e)]

    def wait(self, event, pred=lambda e: True, seconds=60):
        return wait_for(lambda: self.of(event, pred), seconds)

    def stop(self):
        self.server.shutdown()


class FeedPoller:
    """A system that takes no inbound calls: follows the organisation's event feed from now, as the client does."""

    def __init__(self, client, org, types=None, every=1.0):
        self.client, self.org, self.types, self.every = client, org, types, every
        self.events, self.errors, self._stop = [], [], False
        self.cursor = client.events(org, "now", types)["cursor"]
        self.thread = threading.Thread(target=self._run, daemon=True)
        self.thread.start()

    def _run(self):
        while not self._stop:
            try:
                page = self.client.events(self.org, self.cursor, self.types)
                self.events += page["events"]
                self.cursor = page["cursor"]
                if page.get("more"):
                    continue
            except Exception as e:                       # a real poller carries on
                self.errors.append(str(e))
            time.sleep(self.every)

    def of(self, event, pred=lambda e: True):
        return [e for e in self.events if e.get("event") == event and pred(e)]

    def wait(self, event, pred=lambda e: True, seconds=60):
        return wait_for(lambda: self.of(event, pred), seconds)

    def stop(self):
        self._stop = True


class ServiceAccount:
    """A service account for a stub (made by someone who manages the organisation's access): its client id and secret
    used through the client, as a customer's system would."""

    def __init__(self, owner_api, org, name, role, scope=None, scopes=None):
        body = {"name": name, "roleId": role, **({"scope": scope} if scope else {}), **({"scopes": scopes} if scopes is not None else {})}
        s, d = owner_api("POST", f"/orgs/{org}/service-accounts", body)
        if s >= 300:
            raise RuntimeError(f"service account: {s} {d}")
        self.owner_api, self.id, self.uid = owner_api, d["account"]["id"], d["account"].get("uid")
        self.client = Client(API_URL, token_url=TOKEN_URL, client_id=d["clientId"], client_secret=d["secret"])

    def remove(self):
        self.owner_api("DELETE", f"/service-accounts/{self.id}")


class ConditionMonitor:
    """A condition-monitoring system sending a sensor's readings as its service account. send() returns the API's
    answer, or the ApiError's status and code."""

    def __init__(self, client):
        self.client, self.sent = client, 0

    def send(self, sensor_id, points):
        try:
            out = self.client.request("POST", f"/sensors/{sensor_id}/readings", json={"readings": [list(p) for p in points]})
            self.sent += out.get("accepted", 0)
            return out
        except ApiError as e:
            return {"status": e.status, "code": e.code}


class BucketLoader:
    """A warehouse's load job: latest.json first, then each file it lists, unzipped and parsed (CSV or JSON lines)."""

    def __init__(self, s3, bucket, prefix):
        self.s3, self.bucket, self.prefix = s3, bucket, prefix.strip("/")

    def load(self):
        import csv, io
        manifest = json.loads(self.s3.get_object(Bucket=self.bucket, Key=f"{self.prefix}/latest.json")["Body"].read())
        tables = {}
        for f in manifest["files"]:
            text = gzip.decompress(self.s3.get_object(Bucket=self.bucket, Key=f["key"])["Body"].read()).decode()
            rows = list(csv.DictReader(io.StringIO(text))) if manifest["format"] == "csv" else [json.loads(x) for x in text.splitlines() if x.strip()]
            tables[f["kind"]] = rows
        return manifest, tables


class HistorianBridge:
    """A bridge on a historian (PI, Ignition, Canary): exports each tag's values and sends them all in one go, named by
    their tags, as its service account (send_by_source: batches of 50,000)."""

    def __init__(self, client, org):
        self.client, self.org = client, org

    def push(self, export):
        """export: {tag: [(time, value)]}. Returns the platform's totals."""
        rows = [(tag, t, v) for tag, pts in export.items() for t, v in pts]
        try:
            return self.client.send_by_source(self.org, rows)
        except ApiError as e:
            return {"status": e.status, "code": e.code}


class ScadaReader:
    """A reporting system reading a sensor's readings back, to compare with what the historian holds."""

    def __init__(self, client):
        self.client = client

    def values(self, sensor_id, start, end):
        r = self.client.readings(sensor_id, start, end, "raw")
        return {p[0]: p[1] for p in r["points"]}


class PlantPublisher:
    """A plant's gateway publishing to its own MQTT broker (the stand-in customer-mqtt: dev/mqtt), which the platform
    subscribes to. Needs paho-mqtt."""

    def __init__(self, host="localhost", port=1884, username="plant", password="made-up-mqtt-pass"):
        import paho.mqtt.client as mqtt
        cid = f"stub-plant-{int(time.time() * 1000) % 100000}"
        self.c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=cid) if hasattr(mqtt, "CallbackAPIVersion") else mqtt.Client(client_id=cid)
        self.c.username_pw_set(username, password)
        self.c.connect(host, port, 30)
        self.c.loop_start()

    def publish(self, topic, payload, retain=False):
        body = payload if isinstance(payload, (str, bytes)) else json.dumps(payload)
        self.c.publish(topic, body, qos=1, retain=retain).wait_for_publish(10)

    def clear(self, topic):
        """A retained message removed."""
        self.c.publish(topic, b"", qos=1, retain=True).wait_for_publish(10)

    def stop(self):
        self.c.loop_stop(); self.c.disconnect()


class ArchiveReader:
    """A data-lake job reading the platform's sensor archive straight from the file store (one gzip CSV per
    organisation and day: sensor,t,v), as a customer pulling raw history would."""

    def __init__(self, s3, bucket="deepdive"):
        self.s3, self.bucket = s3, bucket

    def day(self, org, day):
        key = f"sensor-archive/{org}/{day[:4]}/{day[5:7]}/{day}.csv.gz"
        body = gzip.decompress(self.s3.get_object(Bucket=self.bucket, Key=key)["Body"].read()).decode()
        lines = body.strip().split("\n")
        return lines[0], [(s, t, float(v)) for s, t, v in (l.split(",") for l in lines[1:])]


class FlakyLink:
    """The link between a site and the platform: a pass-through to the API that can be cut (down = True: connections
    closed with no answer, as when the line drops), to show what a gateway does while it is down. It carries both the
    gateway's enrolment (HTTP, `port`) and its mutual-TLS calls (TCP, tls_port → the API's gateway address, 5443)."""

    @property
    def down(self):
        return self._down

    @down.setter
    def down(self, v):
        self._down = v
        if getattr(self, "tls", None):
            self.tls.cut() if v else self.tls.mend()

    def __init__(self, port, target="http://localhost:5014", tls_port=8794, tls_target=5443):
        self._down, self.tls = False, None
        import socket, urllib.request, urllib.error
        from http.server import ThreadingHTTPServer
        self.calls = []
        me = self

        class H(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def _any(self):
                if me.down:
                    self.close_connection = True
                    try:
                        self.connection.shutdown(socket.SHUT_RDWR)
                    except Exception:
                        pass
                    return
                body = self.rfile.read(int(self.headers.get("content-length") or 0)) if self.headers.get("content-length") else None
                me.calls.append((self.command, self.path))
                req = urllib.request.Request(target + self.path, data=body, method=self.command,
                                             headers={k: v for k, v in self.headers.items() if k.lower() not in ("host", "content-length", "connection")})
                try:
                    r = urllib.request.urlopen(req, timeout=120)
                    status, data, ctype = r.status, r.read(), r.headers.get("content-type", "application/json")
                except urllib.error.HTTPError as e:
                    status, data, ctype = e.code, e.read(), e.headers.get("content-type", "application/json")
                self.send_response(status)
                self.send_header("Content-Type", ctype); self.send_header("Content-Length", str(len(data)))
                self.end_headers(); self.wfile.write(data)

            do_GET = do_POST = do_PUT = do_DELETE = do_PATCH = _any

            def log_message(self, *a):
                pass

        self.server = ThreadingHTTPServer(("0.0.0.0", port), H)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.tls = TcpCut(tls_port, tls_target) if tls_port else None

    def stop(self):
        self.server.shutdown()
        if self.tls:
            self.tls.stop()


class _History:
    """Made-up history for the stub historians: tags with a reading every `step` seconds from `hours` back, and a
    thread adding one per tag as time passes. bad: every n-th reading of a tag marked bad quality."""

    def __init__(self, tags, hours=2, step=10, bad_every=0):
        from datetime import datetime, timedelta, timezone
        self.tags, self.step, self.bad_every, self.lock = tags, step, bad_every, threading.Lock()
        now = datetime.now(timezone.utc).replace(microsecond=0)
        self.rows = {t: [] for t in tags}
        self.n = 0
        start = now - timedelta(hours=hours)
        k = 0
        while start + timedelta(seconds=k * step) <= now:
            for t in tags:
                self._add(t, start + timedelta(seconds=k * step))
            k += 1
        self._stop = False
        threading.Thread(target=self._run, daemon=True).start()

    def _add(self, tag, when):
        self.n += 1
        i = len(self.rows[tag])
        value = self.tags[tag](i)
        good = not (self.bad_every and i % self.bad_every == self.bad_every - 1)
        self.rows[tag].append((when, value, good))

    def _run(self):
        from datetime import datetime, timezone
        while not self._stop:
            time.sleep(self.step)
            with self.lock:
                now = datetime.now(timezone.utc).replace(microsecond=0)
                for t in self.tags:
                    self._add(t, now)

    def between(self, tag, start, end):
        with self.lock:
            return [r for r in self.rows.get(tag, []) if start <= r[0] <= end]

    def stop(self):
        self._stop = True


def _iso(d):
    return d.strftime("%Y-%m-%dT%H:%M:%SZ")


def _parse(s):
    from datetime import datetime
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


class PiWebApiStub:
    """A made-up AVEVA PI Web API (the shapes of points?path=, attributes?path=, streamsets/recorded), Basic sign-in.
    tags: {path: value(i)}; a path with | is an AF attribute; digital: paths whose values are digital states."""

    def __init__(self, port, tags, username="pi-reader", password="made-up-pi-pass", digital=(), databases=(), **history):
        from http.server import ThreadingHTTPServer
        from urllib.parse import urlparse, parse_qs
        import base64
        self.h = _History(tags, **history)
        self.ids = {p: f"F1DP{abs(hash(p)) % 10**12:012d}" for p in tags}
        self.dbs = {d: f"F1RD{abs(hash(d)) % 10**12:012d}" for d in databases}
        self.frames = []                       # event frames: {id, name, template, element, start, end, severity}
        self.calls = []
        names = digital if isinstance(digital, dict) else {d: ["Off", "On"] for d in digital}
        me, want = self, "Basic " + base64.b64encode(f"{username}:{password}".encode()).decode()

        class H(BaseHTTPRequestHandler):
            def _json(self, code, body):
                data = json.dumps(body).encode()
                self.send_response(code); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(data)))
                self.end_headers(); self.wfile.write(data)

            def do_GET(self):
                u = urlparse(self.path); q = parse_qs(u.query)
                me.calls.append(u.path)
                if self.headers.get("Authorization") != want:
                    return self._json(401, {"Errors": ["Authentication failed"]})
                if u.path in ("/piwebapi/points", "/piwebapi/attributes"):
                    path = q.get("path", [""])[0]
                    if path in me.ids and (("|" in path) == u.path.endswith("attributes")):
                        return self._json(200, {"WebId": me.ids[path]})
                    return self._json(404, {"Errors": [f"Not found: {path}"]})
                if u.path == "/piwebapi/streamsets/recorded":
                    start, end = _parse(q["startTime"][0]), _parse(q["endTime"][0])
                    by_id = {v: k for k, v in me.ids.items()}
                    items = []
                    for wid in q.get("webId", []):
                        path = by_id.get(wid)
                        rows = me.h.between(path, start, end) if path else []
                        items.append({"WebId": wid, "Items": [{"Timestamp": _iso(t), "Good": g,
                                      "Value": {"Name": names[path][int(v) % len(names[path])], "Value": int(v)} if path in names else v} for t, v, g in rows]})
                    return self._json(200, {"Items": items})
                if u.path == "/piwebapi/assetdatabases":
                    path = q.get("path", [""])[0]
                    return self._json(200, {"WebId": me.dbs[path]}) if path in me.dbs else self._json(404, {"Errors": [f"Not found: {path}"]})
                if u.path.startswith("/piwebapi/assetdatabases/") and u.path.endswith("/eventframes"):
                    start, end = _parse(q["startTime"][0]), _parse(q["endTime"][0])
                    import fnmatch
                    pat = q.get("referencedElementNameFilter", ["*"])[0]
                    items = [{"WebId": f["id"], "Name": f["name"], "TemplateName": f["template"], "StartTime": _iso(f["start"]),
                              "EndTime": _iso(f["end"]) if f["end"] else "9999-12-31T23:59:59Z", "Severity": f["severity"], "Description": f["name"]}
                             for f in me.frames if fnmatch.fnmatch(f["element"], pat) and f["start"] <= end and (f["end"] is None or f["end"] >= start)]
                    return self._json(200, {"Items": items})
                return self._json(404, {"Errors": ["no such route"]})

            def log_message(self, *a):
                pass

        self.server = ThreadingHTTPServer(("0.0.0.0", port), H)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def stop(self):
        self.h.stop(); self.server.shutdown()


class CanaryStub:
    """A made-up Canary Views Web API v2 (getUserToken, getTagData with continuation: 1,000 readings a page)."""

    def __init__(self, port, tags, username="canary-reader", password="made-up-canary-pass", **history):
        from http.server import ThreadingHTTPServer
        self.h = _History(tags, **history)
        self.calls, self.tokens = [], set()
        me = self

        class H(BaseHTTPRequestHandler):
            def _json(self, body):
                data = json.dumps(body).encode()
                self.send_response(200); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(data)))
                self.end_headers(); self.wfile.write(data)

            def do_POST(self):
                b = json.loads(self.rfile.read(int(self.headers.get("content-length") or 0)) or b"{}")
                me.calls.append(self.path)
                if self.path == "/api/v2/getUserToken":
                    if b.get("username") == username and b.get("password") == password:
                        tok = f"tok-{len(me.tokens)}"; me.tokens.add(tok)
                        return self._json({"statusCode": "Good", "userToken": tok})
                    return self._json({"statusCode": "BadCredentials", "errors": ["The user name or password is wrong"]})
                if self.path == "/api/v2/getTagData":
                    if b.get("userToken") not in me.tokens:
                        return self._json({"statusCode": "BadUserToken", "errors": ["Unknown user token"]})
                    start, end = _parse(b["startTime"]), _parse(b["endTime"])
                    rows = [(tag, r) for tag in b.get("tags", []) for r in me.h.between(tag, start, end)]
                    off = int(b.get("continuation") or 0)
                    page = rows[off:off + 1000]
                    data = {}
                    for tag, (t, v, g) in page:
                        data.setdefault(tag, []).append({"t": _iso(t), "v": v, "q": 192 if g else 0})
                    errs = [f"Tag not found: {t}" for t in b.get("tags", []) if t not in me.h.tags]
                    return self._json({"statusCode": "Good", "errors": errs, "data": data, "continuation": str(off + 1000) if off + 1000 < len(rows) else None})
                self.send_response(404); self.end_headers()

            def log_message(self, *a):
                pass

        self.server = ThreadingHTTPServer(("0.0.0.0", port), H)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def stop(self):
        self.h.stop(); self.server.shutdown()


class IgnitionHistorianStub:
    """A made-up Ignition Tag Historian database on the dev Postgres (stub_ignition): sqlth_te, sqlth_partitions and
    this month's and last month's sqlt_data_1_<yyyy>_<mm>, with a reader account that may only SELECT, filled from
    made-up history as time passes."""

    DB, USER, PASSWORD = "stub_ignition", "stub_historian", "made-up-hist-pass"

    def __init__(self, admin_dsn, tags, **history):
        import psycopg
        from datetime import datetime, timezone
        self.admin = psycopg.connect(admin_dsn, autocommit=True)
        self.admin.execute(f"drop database if exists {self.DB}")
        self.admin.execute(f"create database {self.DB}")
        if not self.admin.execute("select 1 from pg_roles where rolname = %s", (self.USER,)).fetchone():
            self.admin.execute(f"create role {self.USER} login password '{self.PASSWORD}'")
        self.db = psycopg.connect(admin_dsn.rsplit("/", 1)[0] + f"/{self.DB}", autocommit=True)
        self.db.execute("create table sqlth_te (id serial primary key, tagpath text, scid int, datatype int, created bigint, retired bigint)")
        self.db.execute("create table sqlth_partitions (pname text, drvid int, start_time bigint, end_time bigint)")
        now = datetime.now(timezone.utc)
        months = [(now.year, now.month), (now.year - (now.month == 1), 12 if now.month == 1 else now.month - 1)]
        self.tables = {}
        for y, m in months:
            name = f"sqlt_data_1_{y}_{m:02d}"
            start = datetime(y, m, 1, tzinfo=timezone.utc)
            end = datetime(y + (m == 12), 1 if m == 12 else m + 1, 1, tzinfo=timezone.utc)
            self.db.execute(f"create table {name} (tagid int, intvalue bigint, floatvalue double precision, stringvalue text, datevalue timestamp, dataintegrity int, t_stamp bigint)")
            self.db.execute("insert into sqlth_partitions values (%s, 1, %s, %s)", (name, int(start.timestamp() * 1000), int(end.timestamp() * 1000) - 1))
            self.tables[(y, m)] = name
        self.ids = {}
        for path in tags:
            self.ids[path] = self.db.execute("insert into sqlth_te (tagpath, scid, datatype, created) values (%s, 1, 1, 0) returning id", (path.lower(),)).fetchone()[0]
        self.db.execute("create table alarm_events (id serial primary key, eventid text, source text, displaypath text, priority int, eventtype int, eventflags int, eventtime timestamp)")
        self.db.execute(f"grant connect on database {self.DB} to {self.USER}")
        self.db.execute(f"grant select on all tables in schema public to {self.USER}")
        self.written = set()
        self.h = _History(tags, **history)
        self._stop = False
        self._flush()
        threading.Thread(target=self._run, daemon=True).start()

    def alarm(self, eventid, source, displaypath, priority, eventtype, when):
        """An Alarm Journal row: eventtype 0 active, 1 clear, 2 acknowledged; priority 0 diagnostic … 4 critical; time in UTC."""
        self.db.execute("insert into alarm_events (eventid, source, displaypath, priority, eventtype, eventflags, eventtime) values (%s, %s, %s, %s, %s, 0, %s)",
                        (eventid, source, displaypath, priority, eventtype, when.replace(tzinfo=None)))

    def _flush(self):
        with self.h.lock:
            rows = [(p, t, v, g) for p, rs in self.h.rows.items() for t, v, g in rs if (p, t) not in self.written]
        for p, t, v, g in rows:
            self.db.execute(f"insert into {self.tables[(t.year, t.month)]} (tagid, floatvalue, dataintegrity, t_stamp) values (%s, %s, %s, %s)",
                            (self.ids[p], float(v), 192 if g else 0, int(t.timestamp() * 1000)))
            self.written.add((p, t))

    def _run(self):
        while not self._stop:
            time.sleep(self.h.step)
            try:
                self._flush()
            except Exception:
                pass

    def stop(self):
        self._stop = True; self.h.stop()
        try:
            self.db.close()
            self.admin.execute(f"select pg_terminate_backend(pid) from pg_stat_activity where datname = '{self.DB}'")
            self.admin.execute(f"drop database if exists {self.DB}")
        except Exception:
            pass


class TcpCut:
    """A cable between the gateway and a plant server (any TCP: OPC UA): connections pass through to `target` until
    cut (down = True: every connection dropped, new ones refused), as when a switch or a firewall drops."""

    def __init__(self, port, target_port, target_host="127.0.0.1"):
        import socket
        self.down, self.conns = False, []
        self.sock = socket.socket(); self.sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self.sock.bind(("0.0.0.0", port)); self.sock.listen(50)
        self.target = (target_host, target_port)
        threading.Thread(target=self._accept, daemon=True).start()

    def _pipe(self, a, b):
        try:
            while True:
                d = a.recv(65536)
                if not d or self.down:
                    break
                b.sendall(d)
        except Exception:
            pass
        for s in (a, b):
            try:
                s.close()
            except Exception:
                pass

    def _accept(self):
        import socket
        while True:
            try:
                c, _ = self.sock.accept()
            except Exception:
                return
            if self.down:
                c.close(); continue
            try:
                u = socket.create_connection(self.target)
            except Exception:
                c.close(); continue
            self.conns += [c, u]
            threading.Thread(target=self._pipe, args=(c, u), daemon=True).start()
            threading.Thread(target=self._pipe, args=(u, c), daemon=True).start()

    def cut(self):
        import socket
        self.down = True
        for s in self.conns:
            try:
                s.shutdown(socket.SHUT_RDWR); s.close()
            except Exception:
                pass
        self.conns = []

    def mend(self):
        self.down = False

    def stop(self):
        self.cut(); self.sock.close()


class OpcUaServerStub:
    """A made-up OPC UA server (asyncua, test only), keeping history in memory: nodes ns=2;s=<name> under Objects/Turbine,
    each updated every `step` seconds from value(i); bad_every: every n-th update of a node written with a Bad status."""

    def __init__(self, port, nodes, step=1.0, bad_every=0):
        import asyncio
        self.port, self.nodes, self.step, self.bad_every = port, nodes, step, bad_every
        self.written = {n: [] for n in nodes}                         # (datetime, value, good) as written
        self.ready, self._stop = threading.Event(), False
        self.loop = asyncio.new_event_loop()
        threading.Thread(target=lambda: self.loop.run_until_complete(self._main()), daemon=True).start()
        if not self.ready.wait(60):
            raise RuntimeError("the OPC UA stub did not start")

    async def _main(self):
        import asyncio
        from datetime import datetime, timezone
        from asyncua import Server, ua
        server = Server()
        await server.init()
        server.set_endpoint(f"opc.tcp://0.0.0.0:{self.port}/")
        server.set_security_policy([ua.SecurityPolicyType.NoSecurity])
        idx = await server.register_namespace("urn:made-up:turbine")
        obj = await server.nodes.objects.add_object(idx, "Turbine")
        vars_ = {}
        for name, (kind, _) in self.nodes.items():
            vt = ua.VariantType.Double if kind == "double" else ua.VariantType.Int32
            v = await obj.add_variable(ua.NodeId(name, idx), name, ua.Variant(0, vt))
            vars_[name] = (v, vt)
        async with server:
            for name, (v, _) in vars_.items():
                await server.historize_node_data_change(v, period=None, count=0)
            self.ready.set()
            i = 0
            while not self._stop:
                i += 1
                now = datetime.now(timezone.utc)
                for name, (v, vt) in vars_.items():
                    value = self.nodes[name][1](i)
                    good = not (self.bad_every and i % self.bad_every == 0)
                    status = ua.StatusCode(ua.StatusCodes.Good if good else ua.StatusCodes.BadSensorFailure)
                    try:
                        dv = ua.DataValue(ua.Variant(value, vt), StatusCode_=status, SourceTimestamp=now, ServerTimestamp=now)
                    except TypeError:                                        # asyncua 2.x names the field StatusCode
                        dv = ua.DataValue(ua.Variant(value, vt), StatusCode=status, SourceTimestamp=now, ServerTimestamp=now)
                    await v.write_value(dv)
                    self.written[name].append((now, value, good))
                await asyncio.sleep(self.step)

    def stop(self):
        self._stop = True


class SparkplugNode:
    """A made-up Sparkplug B edge node (and its devices) publishing to the stand-in plant broker (customer-mqtt),
    encoded with pysparkplug (Apache-2.0) so the gateway's own decoder is checked against another's."""

    def __init__(self, group, node, host="localhost", port=1884, username="plant", password="made-up-mqtt-pass"):
        import paho.mqtt.client as mqtt
        self.group, self.node, self.seq = group, node, 0
        cid = f"stub-spb-{node}-{int(time.time() * 1000) % 100000}"
        self.c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=cid) if hasattr(mqtt, "CallbackAPIVersion") else mqtt.Client(client_id=cid)
        self.c.username_pw_set(username, password)
        self.c.connect(host, port, 30); self.c.loop_start()

    def _send(self, kind, msg, device=None):
        topic = f"spBv1.0/{self.group}/{kind}/{self.node}" + (f"/{device}" if device else "")
        self.c.publish(topic, msg.encode(), qos=1).wait_for_publish(10)

    def _metrics(self, metrics, names=True):
        import pysparkplug as p
        now = p.get_current_timestamp()
        return tuple(p.Metric(timestamp=now, name=(name if names else None), datatype=getattr(p.DataType, dt), value=value, alias=alias)
                     for name, alias, dt, value in metrics)

    def birth(self, metrics, device=None):
        """metrics: [(name, alias, datatype name, value)]"""
        import pysparkplug as p
        cls = p.DBirth if device else p.NBirth
        self._send("DBIRTH" if device else "NBIRTH", cls(timestamp=p.get_current_timestamp(), seq=self._next(), metrics=self._metrics(metrics)), device)

    def data(self, metrics, device=None, by_alias=True):
        """metrics: [(name, alias, datatype name, value)]; sent by alias only (names left out), as Sparkplug nodes do."""
        import pysparkplug as p
        cls = p.DData if device else p.NData
        self._send("DDATA" if device else "NDATA", cls(timestamp=p.get_current_timestamp(), seq=self._next(), metrics=self._metrics(metrics, names=not by_alias)), device)

    def death(self):
        import pysparkplug as p
        self._send("NDEATH", p.NDeath(timestamp=p.get_current_timestamp(), bd_seq_metric=p.Metric(timestamp=p.get_current_timestamp(), name="bdSeq", datatype=p.DataType.INT64, value=0)))

    def _next(self):
        self.seq = (self.seq + 1) % 256
        return self.seq

    def stop(self):
        self.c.loop_stop(); self.c.disconnect()
