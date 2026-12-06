/**
 * Calls to our services for long work (placing, scanning a data set). The services read and write no records: they
 * stream how far they have got ({"progress": text} lines, blank lines while quiet, last {"status", ...answer}; see
 * respond() in services/thermal/main.py), and the API records it on the data set (progress: {text, at}, at in
 * seconds) for the app's background tasks. Resolves as axios would ({ data: answer }); a refusal rejects with
 * { response: { status, data } } as axios does, so callers read e.response.data.data.message either way.
 */
import { Store } from './store';
import { LONG_CALL_MS, longCall } from '../http';
import { signed } from './services';

const axios = require('axios');

export async function streamedCall(url: string, body: any, authorization: string, onProgress: (text: string) => void): Promise<{ data: any }> {
  const call = await signed({ ...body, stream: true }, authorization);
  const r = await axios.post(url, call.data, {
    headers: call.headers, responseType: 'stream', timeout: LONG_CALL_MS,
    maxBodyLength: Infinity, maxContentLength: Infinity, validateStatus: () => true, ...longCall });
  if (r.status !== 200) {        // refused before the work started (sign-in, a missing field): a plain JSON answer
    let text = '';
    for await (const chunk of r.data) { text += chunk; }
    let data: any = {};
    try { data = JSON.parse(text); } catch { data = { data: { message: text.slice(0, 300) } }; }
    throw { response: { status: r.status, data }, message: `status ${r.status}` };
  }
  return new Promise((resolve, reject) => {
    let buf = '', done = false;
    r.data.on('data', (chunk: Buffer) => {
      buf += chunk.toString('utf8');
      for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line || done) { continue; }
        let m: any;
        try { m = JSON.parse(line); } catch { continue; }
        if ('progress' in m && !('status' in m)) { try { onProgress(String(m.progress)); } catch { /* progress is a nicety */ } continue; }
        done = true;
        const { status, ...answer } = m;
        if (status === 200) { resolve({ data: answer }); } else { reject({ response: { status, data: answer }, message: `status ${status}` }); }
      }
    });
    r.data.on('end', () => { if (!done) { done = true; reject(new Error('The service stopped before answering')); } });
    r.data.on('error', (e: any) => { if (!done) { done = true; reject(e); } });
  });
}

/** Progress recorded on a data set (none recorded once it has been removed). */
export const progressOn = (store: Store, path: string) => (text: string) => {
  store.updateDataSet(path, { progress: { text, at: Date.now() / 1000 } }).catch(() => null);
};
