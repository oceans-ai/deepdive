"""The llm service's launcher: serves the language model the installation's operator chose (the Operator page, Language
model; functions/src/api/llm.ts), downloading only that one, from its maker's repository, into this machine's model
store (HF_HOME). Runs inside a vLLM image: the standard one (RUNTIME=vllm) or Swiss AI's build for Apertus 1.5
(RUNTIME=apertus-1.5).

Every few seconds it reports to the platform API (POST /v1/llm/launcher, signed with SERVICE_SECRET) what it is doing
(idle, downloading with bytes done and total, loading, ready, failed), the machine's GPUs and the models it has; the
answer says which model to serve, with its arguments. When that changes, the new model is downloaded while the old one
keeps answering, then the old vLLM is stopped and the new one started. The platform never controls Docker.

    env: RUNTIME, PLATFORM_API_URL, SERVICE_SECRET, PORT (5019), HF_HOME, HF_TOKEN (gated models only),
         LLM_CONTEXT (16384, capped at the model's own), LLM_GPU_SHARE (0.85: when the platform gives no share; the
         platform's share leaves the detector, photogrammetry and training room, capped at what is free), LLM_EXTRA_ARGS
"""
import collections
import fnmatch
import hashlib
import hmac
import json
import os
import shlex
import subprocess
import sys
import threading
import time
import urllib.request

RUNTIME = os.environ.get('RUNTIME', 'vllm')
API = os.environ.get('PLATFORM_API_URL', 'http://api-pg:5014').rstrip('/')
SECRET = os.environ.get('SERVICE_SECRET', '').encode()
PORT = os.environ.get('PORT', '5019')
HF_HOME = os.environ.get('HF_HOME', '/root/.cache/huggingface')
TOKEN = os.environ.get('HF_TOKEN') or None
CONTEXT = os.environ.get('LLM_CONTEXT', '16384')
SHARE = os.environ.get('LLM_GPU_SHARE', '0.85')
EXTRA = shlex.split(os.environ.get('LLM_EXTRA_ARGS', ''))
DONE_DIR = os.path.join(HF_HOME, 'deepdive-complete')     # a marker per model fully downloaded
EVERY = 5

state = {'state': 'idle', 'target': None, 'serving': None, 'step': None, 'error': None, 'done': None, 'total': None}
proc = None
log = collections.deque(maxlen=60)
choice_seen = None          # the choice (model + when) last acted on: a failed one is retried only when chosen again
fetching = None             # the download running, if any


def say(*a):
    print('[launcher]', *a, flush=True)


def gpus():
    try:
        out = subprocess.run(['nvidia-smi', '--query-gpu=name,memory.total', '--format=csv,noheader,nounits'],
                             capture_output=True, text=True, timeout=20).stdout
        rows = [r.split(',') for r in out.strip().splitlines() if r.strip()]
        return {'name': rows[0][0].strip(), 'count': len(rows), 'memoryMB': [int(float(r[1])) for r in rows]} if rows else None
    except Exception:
        return None


def vllm_version():
    try:
        import vllm
        return getattr(vllm, '__version__', None)
    except Exception:
        return None


def marker(model):
    return os.path.join(DONE_DIR, model.replace('/', '__'))


def downloaded():
    try:
        return sorted(f.replace('__', '/', 1) for f in os.listdir(DONE_DIR))
    except OSError:
        return []


GPU, VERSION = gpus(), vllm_version()


def report():
    body = json.dumps({'runtime': RUNTIME, **state, 'gpu': GPU, 'hfToken': bool(TOKEN), 'downloaded': downloaded(), 'version': VERSION})
    t = str(int(time.time()))
    sig = hmac.new(SECRET, f'call:{t}.{body}'.encode(), hashlib.sha256).hexdigest()
    req = urllib.request.Request(f'{API}/v1/llm/launcher', data=body.encode(), method='POST',
                                 headers={'content-type': 'application/json', 'x-deepdive-signature': f't={t},s={sig}'})
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.loads(r.read().decode())


# ---------------------------------------------------------------------------------------------------- downloading

def repo_dir(model):
    return os.path.join(HF_HOME, 'hub', 'models--' + model.replace('/', '--'))


def size_of(path):
    total = 0
    for root, _, files in os.walk(path):
        for f in files:
            try:
                total += os.path.getsize(os.path.join(root, f))
            except OSError:
                pass
    return total


def download(model, ignore):
    """The model's files (less those it doesn't need), with progress in state; True when complete."""
    from huggingface_hub import HfApi, snapshot_download
    state.update(state='downloading', step=f'Downloading {model}', error=None, done=0, total=None)
    try:
        info = HfApi().model_info(model, files_metadata=True, token=TOKEN)
        state['total'] = sum((s.size or 0) for s in info.siblings if not any(fnmatch.fnmatch(s.rfilename, p) for p in ignore))
    except Exception as e:
        state.update(state='failed', step=None, error=why_not(model, e))
        return False
    base = size_of(os.path.join(repo_dir(model), 'blobs'))
    stop = threading.Event()

    def watch():
        while not stop.wait(2):
            state['done'] = min(state['total'] or 0, size_of(os.path.join(repo_dir(model), 'blobs')))
    threading.Thread(target=watch, daemon=True).start()
    try:
        snapshot_download(model, ignore_patterns=ignore or None, token=TOKEN)
    except Exception as e:
        state.update(state='failed', step=None, error=why_not(model, e))
        return False
    finally:
        stop.set()
    os.makedirs(DONE_DIR, exist_ok=True)
    open(marker(model), 'w').write(time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()))
    state['done'] = state['total']
    say(f'downloaded {model} ({(size_of(os.path.join(repo_dir(model), "blobs")) - base) / 1e9:.1f} GB new)')
    return True


def why_not(model, e):
    t = f'{e.__class__.__name__}: {e}'
    if any(k in t for k in ('401', '403', 'GatedRepo', 'gated')):
        return (f'{model} is gated by its maker: the server needs HF_TOKEN, of a Hugging Face account that accepted the '
                f'model\'s terms on its page')
    if any(k in t for k in ('ConnectionError', 'Max retries', 'Name or service not known', 'timed out')):
        return f'{model} couldn\'t be downloaded: Hugging Face can\'t be reached from this machine ({t[:160]})'
    return f'{model} couldn\'t be downloaded ({t[:300]})'


# -------------------------------------------------------------------------------------------------------- serving

def stop_vllm():
    global proc
    if proc and proc.poll() is None:
        say('stopping vLLM')
        proc.terminate()
        try:
            proc.wait(60)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(30)
    proc = None
    state['serving'] = None


def model_context(model):
    """The context the model itself takes (its config.json, as downloaded), or None when it can't be read: a small model
    (Apertus 1.5B: 4096 tokens) refuses a longer one, so the context asked for (LLM_CONTEXT) is capped at it."""
    try:
        import json
        from huggingface_hub import try_to_load_from_cache
        path = try_to_load_from_cache(model, 'config.json')
        if isinstance(path, str):
            cfg = json.load(open(path))
            n = cfg.get('max_position_embeddings') or (cfg.get('text_config') or {}).get('max_position_embeddings')
            return int(n) if n else None
    except Exception:
        return None
    return None


def gpu_free_share():
    """The share of the first GPU free now (other parts may hold some), or None when it can't be read."""
    try:
        out = subprocess.run(['nvidia-smi', '--query-gpu=memory.free,memory.total', '--format=csv,noheader,nounits'],
                             capture_output=True, text=True, timeout=10).stdout.strip().splitlines()[0]
        free, total = (float(x) for x in out.split(','))
        return free / total if total else None
    except Exception:
        return None


def start_vllm(model, args, share=None):
    global proc
    # its share of the GPU: the platform's (small enough to leave the detector, photogrammetry and training room beside
    # it), never more than is free now (vLLM fails if other parts hold what it asks for)
    want = float(share) if share else float(SHARE)
    free = gpu_free_share()
    use = min(want, max(0.05, free - 0.03)) if free is not None else want
    if use < want:
        say(f'only {free:.0%} of the GPU is free: the model takes {use:.2f} of it, not {want:.2f}')
    state['share'] = want
    own = model_context(model)
    context = str(min(int(CONTEXT), own)) if own else CONTEXT
    cmd = ['vllm', 'serve', model, '--host', '0.0.0.0', '--port', PORT, '--max-model-len', context,
           '--gpu-memory-utilization', f'{use:.2f}', *args, *EXTRA]
    say('starting', ' '.join(cmd))
    log.clear()
    env = {**os.environ, 'HF_HUB_OFFLINE': '1'}       # what was downloaded, nothing more
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=env)

    def pump(p):
        for line in p.stdout:
            log.append(line.rstrip())
            sys.stdout.write(line)
        sys.stdout.flush()
    threading.Thread(target=pump, args=(proc,), daemon=True).start()
    state.update(state='loading', step=f'Loading {model} onto the GPU', error=None, done=None, total=None)


def healthy():
    try:
        with urllib.request.urlopen(f'http://127.0.0.1:{PORT}/health', timeout=5) as r:
            return r.status == 200
    except Exception:
        return False


def failure_text():
    lines = [l for l in log if l.strip()]
    hint = next((l for l in reversed(lines) if any(k in l for k in ('Error', 'error', 'CUDA out of memory', 'ValueError'))), None)
    text = '\n'.join(lines).lower()
    if 'out of memory' in text:
        return 'The model doesn\'t fit the GPU\'s free memory (out of memory while loading): choose a smaller one, or free the GPU'
    if 'kv cache' in text and ('not enough' in text or 'insufficient' in text or 'enough_kv_cache' in text or 'is larger than' in text):
        return ('The model loaded, but too little GPU memory is left for its working space (the KV cache): free the GPU, raise '
                'LLM_GPU_SHARE or lower LLM_CONTEXT on the llm service, or choose a smaller model')
    return 'vLLM stopped while loading the model' + (f': {hint.strip()[:400]}' if hint else '')


# ----------------------------------------------------------------------------------------------------------- loop

def act(want):
    """One step towards serving what the API asked for."""
    global choice_seen
    model = want.get('model')
    if not model:
        if proc:
            stop_vllm()
        state.update(state='idle', target=None, step=None, error=None, done=None, total=None)
        return
    choice = f"{model}@{want.get('choice')}"
    if state['state'] == 'failed' and state['target'] == model and choice == choice_seen:
        return                      # failed: wait until the operator chooses it (or another) again
    if want.get('fits') is False:
        state.update(state='failed', target=model, step=None, error=want.get('why') or 'The model doesn\'t fit this machine\'s GPU')
        choice_seen = choice
        return
    # the same model, another share of the GPU (the edition or the GPU changed): started again with it
    if state['serving'] == model and proc and proc.poll() is None and want.get('share') and abs(float(want['share']) - float(state.get('share') or 0)) > 0.02:
        say(f"the GPU share changes to {want['share']}: restarting {model}")
        stop_vllm()
        state['serving'] = model
        start_vllm(model, want.get('args') or [], want.get('share'))
        return
    if state['serving'] == model and proc and proc.poll() is None:
        if state['state'] == 'loading' and healthy():
            state.update(state='ready', step=None, error=None)
            say(f'ready: {model}')
        choice_seen = choice
        return
    if proc and proc.poll() is not None and state['state'] == 'loading' and state['target'] == model:
        stop_vllm()
        state.update(state='failed', step=None, error=failure_text())
        choice_seen = choice
        return
    # a model to (down)load: downloaded in the background (the old model keeps answering, reports go on)
    global fetching
    if fetching and fetching.is_alive():
        return                      # one download at a time: a change of mind is taken when it has finished
    if state['state'] == 'failed' and state['target'] == model and choice == choice_seen:
        return
    state['target'] = model
    choice_seen = choice
    if not os.path.exists(marker(model)):
        fetching = threading.Thread(target=download, args=(model, want.get('ignore') or []), daemon=True)
        fetching.start()
        return
    stop_vllm()
    state['serving'] = model
    start_vllm(model, want.get('args') or [], want.get('share'))


def main():
    say(f'runtime {RUNTIME}, vLLM {VERSION}, GPU {GPU}, models here {downloaded()}')
    while True:
        try:
            want = report()
            act(want)
        except Exception as e:
            say('report failed:', e)
        time.sleep(EVERY)


if __name__ == '__main__':
    main()
