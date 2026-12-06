"""The install bundle of a release (deepdive-install.tar.gz): what ./deepdive install needs to run deepdive from the
released images, without the source. Its compose files lose their build sections (nothing is built on the customer's
machine); the rest is as in the repository.

    python3 dev/release/make-bundle.py <out dir>      writes <out>/deepdive-install.tar.gz and <out>/get.sh
Layout inside: deepdive/{VERSION, deploy/..., dev/keycloak/update_realm.py, dev/keycloak/deepdive-realm.json}
"""
import io, os, shutil, sys, tarfile
import yaml

out = sys.argv[1]
os.makedirs(out, exist_ok=True)
root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SKIP = {'.env', 'platform', 'web', 'keycloak'}          # the image recipes stay in the source; .env is the customer's


def stripped(path):
    d = yaml.safe_load(open(path))
    for s in (d.get('services') or {}).values():
        if isinstance(s, dict):
            s.pop('build', None)
    return yaml.safe_dump(d, sort_keys=False, width=200)


with tarfile.open(os.path.join(out, 'deepdive-install.tar.gz'), 'w:gz') as tar:
    def add(arc, data=None, src=None, mode=0o644):
        info = tarfile.TarInfo(f'deepdive/{arc}')
        b = data.encode() if isinstance(data, str) else (data if data is not None else open(src, 'rb').read())
        info.size, info.mode = len(b), mode
        tar.addfile(info, io.BytesIO(b))
    add('VERSION', src=os.path.join(root, 'VERSION'))
    for name in sorted(os.listdir(os.path.join(root, 'deploy'))):
        p = os.path.join(root, 'deploy', name)
        if name in SKIP or name.startswith('.') or name.endswith('.dockerignore'):
            continue
        if os.path.isdir(p):
            for dirpath, _, files in os.walk(p):
                for f in files:
                    full = os.path.join(dirpath, f)
                    add(os.path.relpath(full, root), src=full, mode=0o755 if os.access(full, os.X_OK) else 0o644)
        elif name.startswith('compose') and name.endswith(('.yaml', '.yml')):
            add(f'deploy/{name}', data=stripped(p))
        else:
            add(f'deploy/{name}', src=p, mode=0o755 if os.access(p, os.X_OK) else 0o644)
    # what this version converts in the data (its locked migrations), for ./deepdive update to say before it starts
    add('deploy/migrations.json', src=os.path.join(root, 'functions', 'src', 'migrations', 'released.json'))
    for f in ('update_realm.py', 'deepdive-realm.json'):
        add(f'dev/keycloak/{f}', src=os.path.join(root, 'dev', 'keycloak', f))
shutil.copy(os.path.join(root, 'deploy', 'get.sh'), os.path.join(out, 'get.sh'))
print('wrote', os.path.join(out, 'deepdive-install.tar.gz'))
