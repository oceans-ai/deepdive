"""The model tiler's own answers for security_smoke.py (A5), run inside the tiler's container, where its code is:
    docker exec -i deepdive-dev-model-tiler-1 python - < dev/smoke/tiler_check.py
A tileset file with script in it is served for each name: an .html only as a download, sandboxed."""
import main

main.require_pass = lambda *a, **k: None
main.tilestore.read_entry = lambda m, v, n: b'<script>alert(1)</script>'
c = main.app.test_client()
for n in ('x.html', 'tileset.json', 'a.b3dm'):
    r = c.get('/tiles/m/v/' + n)
    print(n, r.mimetype, r.headers.get('Content-Disposition'), r.headers.get('Content-Security-Policy'))
