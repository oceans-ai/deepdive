"""A new inspection brings the previous one's set-up (POST /v1/inspections/:id/copy-from): its data sets (empty) and its
classes; refused from itself and for someone outside the inspection. Made-up data only; removed afterwards."""
import sys
from stack import sign_in, api, Records, PROJECT, remove_inspection

ok = 0; total = 0
def check(name, cond):
    global ok, total
    total += 1; ok += bool(cond)
    print(("  ok    " if cond else "  FAIL  ") + name)

t = sign_in("tester@example.com"); db = Records()
asset = db.get("projects", PROJECT)["assetId"]
s, made = api(t, "POST", f"/assets/{asset}/inspections", {"name": "Made-up copy check", "inspectionDate": "2026-11-10"})
check("a new inspection", s == 201)
nid = made["id"]
try:
    live_sets = [d for _, d in db.where("datasets", "projectId", PROJECT) if not d.get("deletedBy") and not d.get("deleted")]
    classes = sum(len(d.get("tags") or []) for _, d in db.where("tags", "projectId", PROJECT))
    s, r = api(t, "POST", f"/inspections/{nid}/copy-from", {"from": PROJECT, "folders": True, "classes": True})
    check(f"copied ({r})", s == 200 and r.get("folders") == len(live_sets) and r.get("classes") == classes)
    names = sorted(d["name"] for _, d in db.where("datasets", "projectId", nid))
    check("the data sets by name", names == sorted(d.get("name") or "Data set" for d in live_sets))
    check("no images came with them", not db.where("images", "projectId", nid))
    check("not from itself", api(t, "POST", f"/inspections/{nid}/copy-from", {"from": nid, "folders": True})[0] == 400)
    check("not for someone outside it", api(sign_in("client@client.example"), "POST", f"/inspections/{nid}/copy-from", {"from": PROJECT, "folders": True})[0] == 403)
finally:
    remove_inspection(db, nid)
print(f"copy_setup_smoke: {ok}/{total} checks passed")
sys.exit(0 if ok == total else 1)
