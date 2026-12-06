#!/usr/bin/env python3
"""Build the help index (help/README.md): every article in help/articles checked, the search index written to
frontend/src/assets/help/index.json.

    python3 dev/help/build.py            write the index
    python3 dev/help/build.py --check    fail when the index is out of date, an article is wrong, or a screen of the
                                         app (dev/help/screens.txt) has no article
    python3 dev/help/build.py --lint     check the articles only (nothing written; safe while others edit too)
    python3 dev/help/build.py --routes   print the app's routes (frontend/src/app/app-routing.module.ts), to keep
                                         screens.txt complete
"""
import json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
ARTICLES = os.path.join(ROOT, "help", "articles")
OUT = os.path.join(ROOT, "frontend", "src", "assets", "help", "index.json")
SCREENS = os.path.join(ROOT, "dev", "help", "screens.txt")
ROUTING = os.path.join(ROOT, "frontend", "src", "app", "app-routing.module.ts")
AREAS = ["getting-started", "install", "home", "assets", "inspections", "review", "assess", "reports", "weather", "sensors",
         "ai", "admin", "operator", "integrations", "account", "reference"]
INDUSTRIES = ["wind", "solar", "offshore", "process", "generic"]
EDITIONS = ["community", "professional", "enterprise"]
NEEDS = ["edit", "settings", "standards", "operator"]


def front(text, name):
    m = re.match(r"---\n(.*?)\n---\n", text, re.S)
    if not m:
        raise ValueError(f"{name}: no front matter")
    meta, key = {}, None
    for line in m.group(1).splitlines():
        line = re.sub(r"\s+#.*$", "", line).rstrip()
        if not line.strip():
            continue
        if line.startswith("  - ") and key:
            meta.setdefault(key, []).append(line[4:].strip())
            continue
        k, _, v = line.partition(":")
        key = k.strip()
        v = v.strip()
        if len(v) >= 2 and v[0] == v[-1] and v[0] in "'\"":
            v = v[1:-1]                      # a quoted value (a title with a colon in it)
        meta[key] = v if v else []
    return meta, text[m.end():]


def article(path):
    name = os.path.basename(path)
    meta, body = front(open(path, encoding="utf-8").read(), name)
    errs = []
    a = {"id": meta.get("id", ""), "title": meta.get("title", ""), "summary": meta.get("summary", ""), "area": meta.get("area", ""),
         "screens": meta.get("screens") or [], "industries": [x.strip() for x in str(meta.get("industries") or "all").split(",") if x.strip()],
         "edition": meta.get("edition") or "community", "keywords": [x.strip() for x in str(meta.get("keywords") or "").split(",") if x.strip()],
         "public": str(meta.get("public", "false")).lower() == "true", "order": int(meta.get("order") or 100), "body": body.strip()}
    if isinstance(a["screens"], str):
        a["screens"] = [s.strip() for s in a["screens"].split(",") if s.strip()]
    if not re.fullmatch(r"[a-z0-9-]+", a["id"]) or name != f"{a['id']}.md":
        errs.append(f"{name}: id must be the file's name (a-z 0-9 -)")
    for k in ("title", "summary"):
        if not a[k]:
            errs.append(f"{name}: no {k}")
    if a["area"] not in AREAS:
        errs.append(f"{name}: area {a['area']!r} is not one of {', '.join(AREAS)}")
    if a["industries"] != ["all"] and any(i not in INDUSTRIES for i in a["industries"]):
        errs.append(f"{name}: industries {a['industries']} (all, or {', '.join(INDUSTRIES)})")
    if a["edition"] not in EDITIONS:
        errs.append(f"{name}: edition {a['edition']!r}")
    for s in a["screens"]:
        if not s.startswith("/"):
            errs.append(f"{name}: screen {s!r} must start with /")
    for n in re.findall(r"\{needs:\s*([a-z ]+)\}", body):
        if n.strip() not in NEEDS:
            errs.append(f"{name}: needs {n.strip()!r} (one of {', '.join(NEEDS)})")
    for kind, keys in re.findall(r"^:::(industry|edition)\s+(.+)$", body, re.M):
        for k in keys.split():
            if k not in (INDUSTRIES if kind == "industry" else EDITIONS):
                errs.append(f"{name}: :::{kind} {k}")
    opened = len(re.findall(r"^:::(industry|edition)\b", body, re.M)); closed = len(re.findall(r"^:::\s*$", body, re.M))
    if opened != closed:
        errs.append(f"{name}: {opened} ::: blocks opened, {closed} closed")
    for t in re.findall(r"\{\{(\w+)\}\}", body):
        if t.lower() not in ("asset", "assets", "site", "sites", "client", "clients"):
            errs.append(f"{name}: {{{{{t}}}}} is not a word placeholder")
    if re.search(r"<(?!!--)[a-zA-Z/][^>]*>", re.sub(r"`[^`\n]*`", "", re.sub(r"```.*?```", "", body, flags=re.S))):   # code may hold <…>
        errs.append(f"{name}: raw HTML (it is shown as text)")
    return a, errs


def routes():
    """The app's route paths, children joined to their parents (a small parse of the routing module)."""
    src = open(ROUTING, encoding="utf-8").read()
    src = re.sub(r"//[^\n]*", "", src)
    start = src.index("const routes")
    out, stack, i = [], [], src.index("[", start)
    depth_paths = []        # (brace depth, path) of open route objects
    depth = 0
    for m in re.finditer(r"\{|\}|path:\s*'([^']*)'|redirectTo", src[i:]):
        t = m.group(0)
        if t == "{":
            depth += 1
        elif t == "}":
            while depth_paths and depth_paths[-1][0] >= depth:
                depth_paths.pop()
            depth -= 1
        elif t == "redirectTo":
            if depth_paths and depth_paths[-1][0] == depth:
                depth_paths[-1] = (depth, None)
                if out and out[-1][0] == depth:
                    out.pop()          # a redirect: an old address, not a screen
        else:
            depth_paths.append((depth, m.group(1)))
            full = "/" + "/".join(p for _, p in depth_paths if p)
            out.append((depth, full))
    # redirects and the empty parents are not screens
    keep = []
    for d, p in out:
        keep.append(re.sub(r"/+", "/", p).rstrip("/") or "/")
    return sorted(set(keep))


def main():
    files = sorted(f for f in os.listdir(ARTICLES) if f.endswith(".md")) if os.path.isdir(ARTICLES) else []
    arts, errs = [], []
    for f in files:
        a, e = article(os.path.join(ARTICLES, f)); arts.append(a); errs += e
    ids = [a["id"] for a in arts]
    for d in sorted({x for x in ids if ids.count(x) > 1}):
        errs.append(f"{d}: two articles")
    for a in arts:
        for ref in re.findall(r"\]\(help:([a-z0-9-]+)", a["body"]):
            if ref not in ids:
                errs.append(f"{a['id']}.md: links to help:{ref}, which doesn't exist")
    if "--routes" in sys.argv:
        print("\n".join(routes())); return 0
    if "--lint" in sys.argv:
        only = [a for a in sys.argv[2:] if not a.startswith("--")]
        mine = [e for e in errs if not only or any(e.startswith(o + ".md") or e.startswith(o + ":") for o in only)]
        for e in mine:
            print("  " + e)
        print(f"{len(arts)} articles checked, {len(mine)} problems"); return 1 if mine else 0
    screens = [l.strip() for l in open(SCREENS, encoding="utf-8") if l.strip() and not l.startswith("#")] if os.path.exists(SCREENS) else []
    covered = {s for a in arts for s in a["screens"]}
    missing = [s for s in screens if s not in covered]
    index = {"version": 1, "articles": sorted(arts, key=lambda a: (AREAS.index(a["area"]) if a["area"] in AREAS else 99, a["order"], a["title"]))}
    data = json.dumps(index, ensure_ascii=False, indent=0, sort_keys=True)
    if "--check" in sys.argv:
        current = open(OUT, encoding="utf-8").read() if os.path.exists(OUT) else ""
        if current != data:
            errs.append("frontend/src/assets/help/index.json is out of date: run python3 dev/help/build.py")
        for s in missing:
            errs.append(f"no article for the screen {s}")
        for e in errs:
            print("  " + e)
        print(f"{len(arts)} articles, {len(screens) - len(missing)}/{len(screens)} screens covered, {len(errs)} problems")
        return 1 if errs else 0
    if errs:
        for e in errs:
            print("  " + e)
        print(f"{len(errs)} problems: not written"); return 1
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    open(OUT, "w", encoding="utf-8").write(data)
    print(f"{len(arts)} articles written; {len(screens) - len(missing)}/{len(screens)} screens covered")
    for s in missing:
        print("  no article yet:", s)
    return 0


if __name__ == "__main__":
    sys.exit(main())
