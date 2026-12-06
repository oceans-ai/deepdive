/**
 * Uploading a file to a link the platform API signed (functions/src/api/files.ts writeLink): a PUT straight to the file
 * store, with progress (0-100), given up when no bytes move for 30 seconds.
 */
export function putSigned(url: string, body: Blob, type: string, progress?: (percent: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let last = Date.now();
    const timer = setInterval(() => { if (Date.now() - last > 30000) { clearInterval(timer); xhr.abort(); reject(new Error('The upload stopped')); } }, 5000);
    xhr.upload.onprogress = e => { last = Date.now(); if (progress && e.lengthComputable) { progress(Math.round(100 * e.loaded / e.total)); } };
    xhr.onload = () => { clearInterval(timer); xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`The upload failed (${xhr.status})`)); };
    xhr.onerror = () => { clearInterval(timer); reject(new Error('The upload failed')); };
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', type);
    xhr.send(body);
  });
}

/** What sends a big file's parts: the platform API's part calls (platform-api.ts UploadsApi). */
export interface PartsApi {
  partsStatus(token: string): Promise<{ gone: boolean, parts: { n: number, size: number }[] }>;
  partLinks(token: string, parts: number[]): Promise<{ links: Record<number, string> }>;
  completeParts(token: string): Promise<{ ok: boolean }>;
}

/**
 * A big file sent in parts (functions/src/api/multipart.ts): the parts the store has already are skipped (the same
 * file carried on), the others sent three at a time, each tried again up to three times, then put together.
 * Progress (0-100) counts the parts already there.
 */
export async function putParts(api: PartsApi, m: { token: string, partSize: number, parts: number }, file: Blob,
                               progress?: (percent: number) => void): Promise<void> {
  const st = await api.partsStatus(m.token);
  if (st.gone) { throw new Error('This upload can no longer carry on: start it again'); }
  const have = new Set(st.parts.filter(p => p.size === Math.min(m.partSize, file.size - (p.n - 1) * m.partSize)).map(p => p.n));
  const todo = Array.from({ length: m.parts }, (_, i) => i + 1).filter(n => !have.has(n));
  const sent = new Map<number, number>();               // bytes of each part sent so far
  have.forEach(n => sent.set(n, Math.min(m.partSize, file.size - (n - 1) * m.partSize)));
  const tell = () => progress?.(Math.round(100 * Array.from(sent.values()).reduce((a, b) => a + b, 0) / Math.max(1, file.size)));
  tell();
  const links = new Map<number, string>();
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const n = todo[next++];
      if (!links.has(n)) {                                // links asked for 20 parts ahead
        const ask = todo.slice(todo.indexOf(n), todo.indexOf(n) + 20).filter(x => !links.has(x));
        const r = await api.partLinks(m.token, ask);
        Object.entries(r.links).forEach(([k, v]) => links.set(Number(k), v));
      }
      const body = file.slice((n - 1) * m.partSize, Math.min(file.size, n * m.partSize));
      let ok = false, err: any = null;
      for (let attempt = 0; attempt < 3 && !ok; attempt++) {
        try {
          await putSigned(links.get(n)!, body, 'application/octet-stream', p => { sent.set(n, Math.round(body.size * p / 100)); tell(); });
          ok = true;
        } catch (e) { err = e; }
      }
      if (!ok) { throw err || new Error('The upload failed'); }
      sent.set(n, body.size); tell();
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  await api.completeParts(m.token);
}

/** A file sent to where the platform API said: one link, or in parts. */
export function putUpload(api: PartsApi, target: { uploadUrl?: string, multipart?: { token: string, partSize: number, parts: number } }, file: Blob, type: string,
                          progress?: (percent: number) => void): Promise<void> {
  return target.multipart ? putParts(api, target.multipart, file, progress) : putSigned(target.uploadUrl!, file, type, progress);
}
