/**
 * A file's fingerprint for spotting the same file uploaded again (functions/src/uploads.ts): SHA-256 of its size and
 * of its first, middle and last 64 KB, shortened to 32 hex digits. Reading 192 KB of each file keeps thousands of
 * files (or a video of gigabytes) quick to check; drone files differ in those parts (their metadata, capture time and
 * image data), so in practice it tells files apart as a full hash would.
 */
const CHUNK = 64 * 1024;

export async function fingerprint(file: File): Promise<string> {
  const parts: BlobPart[] = [`${file.size}:`, file.slice(0, CHUNK)];
  if (file.size > CHUNK) {
    const mid = Math.max(0, Math.floor(file.size / 2) - CHUNK / 2);
    parts.push(file.slice(mid, mid + CHUNK), file.slice(Math.max(0, file.size - CHUNK)));
  }
  const buf = await new Response(new Blob(parts)).arrayBuffer();
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
  return Array.from(hash.slice(0, 16)).map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Fingerprints of many files, a few at a time; progress(n) after each. */
export async function fingerprints(files: File[], progress?: (done: number) => void): Promise<string[]> {
  const out: string[] = new Array(files.length);
  let next = 0, done = 0;
  const worker = async () => {
    while (next < files.length) {
      const i = next++;
      out[i] = await fingerprint(files[i]);
      done++;
      if (progress && (done % 25 === 0 || done === files.length)) { progress(done); }
    }
  };
  await Promise.all(Array.from({ length: 4 }, () => worker()));
  return out;
}
