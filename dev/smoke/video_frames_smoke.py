"""Videos and their captured frames in the review workspace: marks under the video where frames were taken (coloured
by their worst finding; a click goes there), the frames' tags and findings drawn over the video while it plays past
them, and the video's details listing the tags and findings marked in its frames.

On the new stack (Keycloak sign-in, the API on Postgres, files in S3, the jobs worker filing evidence). Needs the demo
data. Signs in as tester@example.com (owner) on the demo turbine's 2026 inspection. Makes a short made-up video
(ffmpeg from the imageio-ffmpeg package, inside the test container), stores it in S3 and removes everything it made
afterwards. Screenshots go to /out.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 imageio-ffmpeg \
      requests boto3 'psycopg[binary]==3.2.3' && python /smoke/video_frames_smoke.py"
"""
import json, os, re, subprocess, tempfile, time
from playwright.sync_api import sync_playwright
from stack import APP, PROJECT, Records, browser_sign_in, put_at, s3_delete, s3_put

ASSET = "demo-turbine-b07"; ORG = "example.com"
VIDEO, FRAME1, FRAME2, TAG = "e2e-vf-video", "e2e-vf-frame1", "e2e-vf-frame2", "e2e-vf-tag"
OBJECT = "videos/e2e-video-frames.webm"   # under videos/: only its folders are linked (api/links.ts)
db = Records()
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def put(path, fields):
    put_at(db, path, fields)


def wait_for(fn, seconds=25):
    end = time.time() + seconds
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(1)
    return fn()


def make_video():
    """6 s of a square moving across, as WebM (VP8; the test browser has no H.264), made with ffmpeg from imageio-ffmpeg."""
    import imageio_ffmpeg
    w, h, fps = 320, 180, 10
    frames = bytearray()
    for i in range(6 * fps):
        img = bytearray(b"\x22\x44\x44" * (w * h))
        x0 = 10 + i * 4
        for y in range(70, 110):
            img[(y * w + x0) * 3:(y * w + x0 + 40) * 3] = b"\xfa\xb2\x19" * 40
        frames += img
    out = os.path.join(tempfile.mkdtemp(), "v.webm")
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}", "-r", str(fps),
                    "-i", "-", "-c:v", "libvpx", "-b:v", "300k", out], input=bytes(frames), check=True)
    return open(out, "rb").read()


# a demo image of the inspection, whose copies the made-up frames use
img_doc = sorted((i, d) for i, d in db.where("images", "projectId", PROJECT) if d.get("mediumFileUrl") and not d.get("videoId") and not d.get("deleted"))[0][1]
img = {k: v for k, v in img_doc.items() if k in ("fileUrl", "thumbFileUrl", "mediumFileUrl", "folderPath")}
put(f"asset_tags/{TAG}", {"assetId": ASSET, "domain": ORG, "name": "Ladder hatch (e2e)", "nameKey": "ladder hatch (e2e)", "kind": "component",
                          "source": "manual", "placements": []})

with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1440, "height": 1000})
    errors = []; page.on("pageerror", lambda e: errors.append(str(e)[:200]))
    try:

        print("A made-up video (6 s)")
        raw = make_video()
        s3_put(OBJECT, raw, "video/webm")
        check(f"uploaded ({len(raw)} bytes)", True)
        url = OBJECT       # (a stored path: the app signs a link to it)
        put(f"videos/{VIDEO}", {"projectId": PROJECT, "fileName": "Tower climb (e2e).webm", "fileUrl": url, "posterImage": img["thumbFileUrl"],
                                "folderPath": img.get("folderPath", ""), "deleted": False})
        frame = {"projectId": PROJECT, "fileUrl": img["fileUrl"], "thumbFileUrl": img["thumbFileUrl"], "mediumFileUrl": img["mediumFileUrl"],
                 "mediumFileSize": {"width": 1280, "height": 720}, "folderPath": img.get("folderPath", ""), "videoId": VIDEO, "deleted": False}
        put(f"images/{FRAME1}", {**frame, "fileName": "Tower climb (e2e) 0m01s.jpg", "frame": "1.5", "initialTagIds": [TAG]})
        put(f"images/{FRAME2}", {**frame, "fileName": "Tower climb (e2e) 0m04s.jpg", "frame": "4.5"})
        rect = lambda x, y: {"shape": "rectangle", "points": [x, y, x + 200, y, x + 200, y + 150, x, y + 150]}
        base = {"projectId": PROJECT, "assetId": ASSET, "domain": ORG, "origin": "workspace", "updatedVia": "workspace", "rev": 1,
                "assetTagIds": [], "manualTagIds": [], "reviewStatus": "unreviewed"}
        put("findings/e2e-vf-f1", {**base, "imageId": FRAME1, "evidenceId": f"images_{FRAME1}", "defectClass": "Corrosion", "severity": 2, "geometry": rect(300, 250)})
        put("findings/e2e-vf-f2", {**base, "imageId": FRAME2, "evidenceId": f"images_{FRAME2}", "defectClass": "Crack", "severity": 1, "geometry": rect(700, 300)})
        check("the frames are filed under the video", wait_for(lambda: len(db.ids("evidence", "parentId", f"videos_{VIDEO}")) == 2, 30))

        browser_sign_in(page, "tester@example.com")
        page.goto(f"{APP}/dashboard/projects/{PROJECT}/review?item=videos_{VIDEO}", wait_until="load")
        page.wait_for_selector("app-video-player video", timeout=30000)

        page.wait_for_function("() => document.querySelector('app-video-player video').readyState >= 1", timeout=20000)
        print("Marks where frames were taken")
        marks = page.locator("app-video-player .mark")
        check("a mark for each frame", wait_for(lambda: marks.count() == 2, 20))
        lefts = marks.evaluate_all("l => l.map(m => parseFloat(m.style.left))")
        check(f"placed at their times ({[round(x) for x in lefts]} % of 6 s)", len(lefts) == 2 and 20 <= lefts[0] <= 30 and 70 <= lefts[1] <= 80)
        check("coloured by the finding and described", "Corrosion" in (marks.first.get_attribute("title") or "")
              and "Ladder hatch (e2e)" in (marks.first.get_attribute("title") or ""))

        print("Tags and findings over the video")
        check("nothing drawn away from a frame", page.locator("app-video-player .vp__ov").count() == 0)
        marks.first.click(); page.wait_for_timeout(1200)
        t = page.evaluate("() => document.querySelector('app-video-player video').currentTime")
        check(f"a click on a mark goes there ({t:.1f} s)", abs(t - 1.5) < 0.3)
        check("the frame's tag shows on the video", page.locator("app-video-player .vp__now .tag", has_text="Ladder hatch (e2e)").count() == 1)
        check("and its finding is drawn", page.locator("app-video-player .vp__ov polygon").count() == 1
              and "Corrosion" in page.locator("app-video-player .vp__ov text").first.text_content())
        page.screenshot(path="/out/video-1-frame.png")
        page.evaluate("() => { const v = document.querySelector('app-video-player video'); v.currentTime = 4.4; }"); page.wait_for_timeout(1200)
        check("playing on: the next frame's finding, not the first's", page.locator("app-video-player .vp__ov text").count() == 1
              and "Crack" in page.locator("app-video-player .vp__ov text").first.text_content()
              and page.locator("app-video-player .vp__now .tag").count() == 0)
        vp = page.locator("app-video-player")
        vt = lambda: page.evaluate("() => document.querySelector('app-video-player video').currentTime")
        vp.get_by_role("button", name="Play").click(); page.wait_for_timeout(800)
        check("Play plays (one control bar, no browser controls)", vt() > 4.7 and vp.get_by_role("button", name="Pause").count() == 1
              and page.evaluate("() => !document.querySelector('app-video-player video').controls"))
        page.wait_for_timeout(1800)
        check("past the frames nothing is drawn; at the end it stops", page.locator("app-video-player .vp__ov").count() == 0
              and vp.get_by_role("button", name="Play").count() == 1)

        print("The control bar")
        track = vp.locator(".vp__track"); box = track.bounding_box()
        page.mouse.click(box["x"] + box["width"] * 0.5, box["y"] + box["height"] / 2); page.wait_for_timeout(600)
        check(f"a click on the bar goes there ({vt():.1f} s)", 2.6 < vt() < 3.6)
        page.mouse.move(box["x"] + box["width"] * 0.1, box["y"] + box["height"] / 2); page.mouse.down()
        page.mouse.move(box["x"] + box["width"] * 0.6, box["y"] + box["height"] / 2, steps=5); page.mouse.up(); page.wait_for_timeout(600)
        check(f"dragging along it moves through the video ({vt():.1f} s)", 3.2 < vt() < 4.2)
        before = vt(); vp.get_by_role("button", name="Forward one frame").click(); page.wait_for_timeout(500)
        check(f"one frame forward ({before:.2f} → {vt():.2f} s)", 0.02 < vt() - before < 0.08)
        vp.locator("select[aria-label='Speed']").select_option(label="0.5×")
        check("slower playback", page.evaluate("() => document.querySelector('app-video-player video').playbackRate") == 0.5)
        vp.locator(".vp__ctl").screenshot(path="/out/video-3-controls.png")

        print("Capture this frame")
        at = vt()
        vp.get_by_role("button", name=re.compile("Capture this frame")).click()
        captured = wait_for(lambda: [d for i, d in db.where("images", "videoId", VIDEO) if i not in (FRAME1, FRAME2)], 40)
        check(f"the frame is saved as an image of the video, at its time ({at:.2f} s, {[c.get('frame') for c in captured]})", len(captured) == 1
              and abs(float(captured[0].get("frame", -9)) - at) < 0.05)
        check("and listed under the video's frames", wait_for(lambda: page.locator("app-video-player .mark").count() == 3, 30))

        print("The video's details")
        side = page.locator(".rw__side")
        check("lists the tags in its frames, with their times", side.locator(".vtag", has_text="Ladder hatch (e2e)").count() == 1
              and side.locator(".vtag .tchip").first.inner_text().strip() == "0:02")
        check("and the findings in its frames", side.locator(".frow", has_text="Corrosion").count() == 1 and side.locator(".frow", has_text="Crack").count() == 1)
        side.locator(".frow", has_text="Crack").click(); page.wait_for_timeout(1000)
        t = page.evaluate("() => document.querySelector('app-video-player video').currentTime")
        check(f"a finding there goes to its time ({t:.1f} s)", abs(t - 4.5) < 0.3)
        side.locator(".vtag .tchip").first.click(); page.wait_for_timeout(1000)
        t = page.evaluate("() => document.querySelector('app-video-player video').currentTime")
        check(f"so does a tag's time ({t:.1f} s)", abs(t - 1.5) < 0.3)
        page.screenshot(path="/out/video-2-details.png")
        page.locator("app-video-player .vp__now .open").first.click(); page.wait_for_timeout(2000)
        check("the frame opens from the video", f"item=images_{FRAME1}" in page.url)
        check("no errors", not errors)
    except Exception:
        page.screenshot(path="/out/video-failed.png", full_page=True)
        raise
    finally:
        print("errors:", errors[:5])
        b.close()
        for f in ("e2e-vf-f1", "e2e-vf-f2"):
            db.delete("findings", f)
        time.sleep(2)
        for i, d in db.where("annotations", "projectId", PROJECT):
            if d.get("imageId") in (FRAME1, FRAME2):
                db.delete("annotations", i)
        for i, d in db.where("images", "videoId", VIDEO):
            if i not in (FRAME1, FRAME2):
                for key in ("fileUrl", "mediumFileUrl", "thumbFileUrl", "rawFileUrl"):
                    if d.get(key) and d.get(key) != img.get(key) and not str(d[key]).startswith("http"):
                        s3_delete(d[key])
                db.delete("images", i)
        for kind, i in (("images", FRAME1), ("images", FRAME2), ("videos", VIDEO), ("asset_tags", TAG)):
            db.delete(kind, i)
        s3_delete(OBJECT)
        time.sleep(3)
        for i in db.ids("evidence", "parentId", f"videos_{VIDEO}") + [x for x in db.ids("evidence", "projectId", PROJECT) if VIDEO in x]:
            db.delete("evidence", i)
        for i, d in db.where("audit", "projectId", PROJECT):
            if any(k in json.dumps(d) for k in (VIDEO, FRAME1, FRAME2, "e2e-vf-f")):
                db.delete("audit", i)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
