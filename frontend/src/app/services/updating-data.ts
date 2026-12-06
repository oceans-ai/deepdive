/**
 * While the platform updates its data after an update (functions/src/migrations/gate.ts), the API answers 503
 * "updating-data" (or "data-update-failed", or "data-newer": data a newer version converted). The app then covers the page with that message, asks /v1/version every
 * 5 s, and reloads once the API answers normally. Plain DOM: it must work whatever page the app is on.
 */
let shown: HTMLElement | null = null;

export function showUpdatingData(base: string, message: string, code: string) {
  if (!shown) {
    shown = document.createElement('div');
    shown.setAttribute('data-part', 'updating-data');
    shown.setAttribute('role', 'status');
    shown.style.cssText = 'position:fixed;inset:0;z-index:100000;display:flex;align-items:center;justify-content:center;'
      + 'background:var(--dd-surface,#fff);color:var(--dd-ink,#111);font:16px/1.5 system-ui,sans-serif;padding:24px;text-align:center';
    document.body.appendChild(shown);
    const poll = setInterval(() => {
      fetch(`${base}/v1/version`).then(r => r.json()).then(v => {
        if (!v?.updating) { clearInterval(poll); location.reload(); }
        else { render(v.updating.message, v.updating.code); }
      }).catch(() => null);
    }, 5000);
  }
  render(message, code);
}

const TITLE: Record<string, string> = {
  'updating-data': 'deepdive is updating', 'data-update-failed': 'deepdive couldn\'t finish updating', 'data-newer': 'This version of deepdive is older than its data',
};
function render(message: string, code: string) {
  if (!shown) { return; }
  shown.innerHTML = '';
  const box = document.createElement('div');
  box.style.maxWidth = '520px';
  const h = document.createElement('h2');
  h.textContent = TITLE[code] || TITLE['updating-data'];
  const p = document.createElement('p');
  p.textContent = message;
  box.append(h, p);
  shown.appendChild(box);
}
