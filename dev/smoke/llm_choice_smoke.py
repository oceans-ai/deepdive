"""The installation's language model (functions/src/api/llm.ts, functions/src/llm-catalogue.ts, services/llm), with a
stand-in launcher (signed reports, as services/llm/launcher.py sends them) for the Apertus 1.5 runtime, so it runs on any
machine:

  - only operators see and choose; launchers' reports must be signed;
  - the list: Apertus (the default) and Mistral, each with its licence, maker, size and GPU need; what fits the machine
    the launcher reports;
  - choosing: refused when it doesn't fit, refused when gated and the server has no Hugging Face token; then a task that
    follows the launcher (downloading with bytes, loading, ready) and ends done; the launcher is told what to serve
    (its arguments; spread over GPUs when it needs several); another runtime is told to serve nothing;
  - the operator page's card lists the models.

The real llm service (if running) is told to stand down while this runs; the choice it had is put back at the end.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" mcr.microsoft.com/playwright/python:v1.49.0-noble \\
      bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/llm_choice_smoke.py"
"""
import hashlib, hmac, json, sys, time
sys.path.insert(0, "/smoke")
import requests
import psycopg
from stack import API, api, sign_in

SECRET = b"local-dev-service-secret-not-a-secret"   # gitleaks:allow (made up, local only: dev/docker-compose.yml)
DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def report(body, sign=True):
    data = json.dumps(body)
    t = str(int(time.time()))
    h = {"content-type": "application/json"}
    if sign:
        h["x-deepdive-signature"] = f"t={t},s={hmac.new(SECRET, f'call:{t}.{data}'.encode(), hashlib.sha256).hexdigest()}"
    r = requests.post(f"{API}/llm/launcher", data=data, headers=h, timeout=30)
    return r.status_code, (r.json() if r.headers.get("content-type", "").startswith("application/json") else {})


GPU24 = {"name": "Made-up GPU 24 GB", "count": 1, "memoryMB": [24576]}
GPU4x48 = {"name": "Made-up GPU 48 GB", "count": 4, "memoryMB": [49152] * 4}
fake = {"runtime": "apertus-1.5", "state": "idle", "target": None, "serving": None, "gpu": GPU24, "hfToken": False, "downloaded": []}
had = (DB.execute("select data from records where kind = 'installation' and id = 'llm'").fetchone() or [None])[0]
had_rt = (DB.execute("select data from records where kind = 'installation' and id = 'llm-runtime-apertus-1.5'").fetchone() or [None])[0]
op, eng = sign_in("tester@example.com"), sign_in("engineer@example.com")
try:
    print("Who")
    s, _ = api(eng, "GET", "/operator/llm")
    check(f"not an operator: refused ({s})", s == 403)
    s, _ = api(eng, "POST", "/operator/llm/choose", {"model": "mistralai/Ministral-3-3B-Instruct-2512"})
    check(f"…nor can choose ({s})", s == 403)
    s, _ = report(fake, sign=False)
    check(f"an unsigned launcher report: refused ({s})", s == 403)

    print("The list")
    s, a = report(fake)
    check(f"a signed report taken ({s}: {a})", s == 200)
    s, v = api(op, "GET", "/operator/llm")
    models = {m["id"]: m for m in v.get("models", [])}
    default = [m for m in models.values() if m["isDefault"]]
    check(f"Apertus and Mistral listed ({len(models)}), all Apache-2.0, Apertus 8B the default",
          {m["family"] for m in models.values()} == {"Apertus", "Mistral"} and all(m["licence"] == "Apache-2.0" for m in models.values())
          and [m["id"] for m in default] == ["swiss-ai/Apertus-8B-Instruct-2509"])
    check(f"the Apertus 1.5 runtime seen running ({v['runtimes']['apertus-1.5'].get('running')}), gated models marked, Mistral reads images",
          v["runtimes"]["apertus-1.5"]["running"] and models["swiss-ai/Apertus-v1.5-8B"]["gated"] and models["mistralai/Ministral-3-8B-Instruct-2512"]["images"])

    print("Choosing")
    s, r = api(op, "POST", "/operator/llm/choose", {"model": "not/a-listed-model"})
    check(f"a model not on the list: refused ({s})", s == 400)
    had_edition = (DB.execute("select data from records where kind = 'installation' and id = 'edition'").fetchone() or [None])[0]
    api(op, "PUT", "/operator/edition", {"level": "community"})
    s, r = api(op, "POST", "/operator/llm/choose", {"model": "swiss-ai/Apertus-v1.5-70B"})
    check(f"Community: too big for the machine: refused ({s}: {r.get('message', '')[:70]})", s == 422 and "doesn't fit" in r.get("message", ""))
    s, v = api(op, "GET", "/operator/llm")
    big = next(m for m in v["models"] if m["id"] == "swiss-ai/Apertus-v1.5-70B")
    small = next(m for m in v["models"] if m["id"] == "swiss-ai/Apertus-v1.1-1.5B-Instruct")
    check(f"each model: on its own and recommended with everything (Community: +{v.get('companionsGB')} GB): 1.5B {small['minGpuGB']}/{small['fit']['recommendedGB']} GB ({small['fit']['level']}), 70B {big['fit']['level']}",
          v.get("tier") == "community" and v.get("anyModel") is False and small["fit"]["recommendedGB"] == small["minGpuGB"] + 8 and big["fit"]["level"] == "no")
    api(op, "PUT", "/operator/edition", {"level": "enterprise"})
    s, r = api(op, "POST", "/operator/llm/choose", {"model": "swiss-ai/Apertus-v1.5-70B"})
    s2, v2 = api(op, "GET", "/operator/llm")
    check(f"Enterprise: any model may be chosen, the sizes as guidance ({s}: {r.get('message', '')[:50]}; anyModel {v2.get('anyModel')})",
          "doesn't fit" not in r.get("message", "") and v2.get("anyModel") is True)
    DB.execute("delete from records where kind = 'installation' and id = 'edition'")
    if had_edition:
        DB.execute("insert into records (kind, id, data) values ('installation', 'edition', %s)", (__import__('json').dumps(had_edition),))
    s, r = api(op, "POST", "/operator/llm/choose", {"model": "swiss-ai/Apertus-v1.5-8B"})
    check(f"gated, and the server has no Hugging Face token: refused ({s}: {r.get('message', '')[:70]})", s == 422 and "HF_TOKEN" in r.get("message", ""))
    fake["hfToken"] = True
    report(fake)
    s, r = api(op, "POST", "/operator/llm/choose", {"model": "swiss-ai/Apertus-v1.5-8B"})
    task = r.get("taskId")
    check(f"with a token: chosen, a task follows it ({s}, {task})", s == 200 and task and r["overview"]["chosen"]["model"] == "swiss-ai/Apertus-v1.5-8B")
    s, want = report(fake)
    check(f"the launcher is told what to serve and how ({want.get('model')}, {want.get('args')}, fits {want.get('fits')})",
          want.get("model") == "swiss-ai/Apertus-v1.5-8B" and "--chat-template-content-format" in want.get("args", []) and want.get("fits") is True
          and "*.pdf" in want.get("ignore", []))
    s, other = report({**fake, "runtime": "vllm", "gpu": GPU24})
    check(f"the other runtime is told to serve nothing ({other})", other.get("model") is None)

    def work():
        return (DB.execute("select data from records where kind = 'work' and id = %s", (task,)).fetchone() or [{}])[0]
    fake.update(state="downloading", target="swiss-ai/Apertus-v1.5-8B", done=9_200_000_000, total=18_400_000_000)
    end, w = time.time() + 60, {}
    while time.time() < end:
        report(fake)
        w = work()
        if "Downloading" in str((w.get("progress") or {}).get("text")):
            break
        time.sleep(2)
    check(f"the task shows the download: {(w.get('progress') or {}).get('text')} ({(w.get('progress') or {}).get('pct')} %)",
          "9.2 of 18.4 GB" in str((w.get("progress") or {}).get("text")))
    fake.update(state="loading", done=None, total=None, serving="swiss-ai/Apertus-v1.5-8B")
    report(fake); time.sleep(4); report(fake)
    fake.update(state="ready")
    end = time.time() + 60
    while time.time() < end:
        report(fake)
        w = work()
        if w.get("status") in ("done", "failed"):
            break
        time.sleep(2)
    check(f"ready: the task done ({w.get('status')}, {w.get('result')})", w.get("status") == "done" and (w.get("result") or {}).get("ready"))
    s, v = api(op, "GET", "/operator/llm")
    check(f"the card's in use: {v.get('inUse')}", (v.get("inUse") or {}).get("state") == "ready" and v["inUse"]["model"] == "swiss-ai/Apertus-v1.5-8B")

    print("Several GPUs")
    fake.update(gpu=GPU4x48, state="ready")
    report(fake)
    s, r = api(op, "POST", "/operator/llm/choose", {"model": "swiss-ai/Apertus-v1.5-70B"})
    s, want = report(fake)
    check(f"a model bigger than one GPU spread over them ({want.get('args')})", want.get("model") == "swiss-ai/Apertus-v1.5-70B"
          and want.get("args", [])[-2:] == ["--tensor-parallel-size", "4"])

    print("The page")
    from playwright.sync_api import sync_playwright
    from stack import open_signed_in
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", "/operator#llm", viewport={"width": 1300, "height": 1000})
        page.wait_for_selector("[data-card=llm] tr[data-model]", timeout=60000)
        n = page.locator("[data-card=llm] tr[data-model]").count()
        check(f"the operator page lists the models ({n}) and the one in use ({page.locator('[data-card=llm] [data-part=in-use]').inner_text()[:60]!r})",
              n == len(models) and "Apertus 1.5 70B" in page.locator("[data-card=llm] [data-part=in-use]").inner_text())
        check(f"no page errors ({errors})", not errors)
        b.close()
finally:
    if had:
        DB.execute("update records set data = %s where kind = 'installation' and id = 'llm'", (json.dumps(had),))
    else:
        DB.execute("delete from records where kind = 'installation' and id = 'llm'")
    if had_rt:
        DB.execute("update records set data = %s where kind = 'installation' and id = 'llm-runtime-apertus-1.5'", (json.dumps(had_rt),))
    else:
        DB.execute("delete from records where kind = 'installation' and id = 'llm-runtime-apertus-1.5'")

print(f"{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
