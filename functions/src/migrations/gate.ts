/**
 * While migrations run (runner.ts), the API answers every request with 503 "Updating your data (step n of m)"; the app
 * shows it in place of the page and reloads when it's done. /v1/version still answers (./deepdive status and doctor).
 */
import { state } from './runner';

export function gate(ready: () => boolean) {
  return (req: any, res: any, next: any) => {
    if (ready()) { return next(); }
    const failed = state.phase === 'failed', newer = state.phase === 'newer-data';
    const body = {
      code: newer ? 'data-newer' : failed ? 'data-update-failed' : 'updating-data',
      message: newer
        ? `${String(state.error || '').charAt(0).toUpperCase()}${String(state.error || '').slice(1)}.`
        : failed
        ? `Updating this installation's data stopped: ${state.error}. Its operator restores the backup taken before the update (./deepdive restore), or contacts support.`
        : `deepdive is updating its data${state.of ? ` (step ${state.step} of ${state.of}${state.current ? `: ${state.current}` : ''})` : ''}. This takes a few minutes; the page carries on by itself.`,
      step: state.step, of: state.of, phase: state.phase, ...(newer ? { newer: state.newer } : {}),
    };
    if (req.path === '/v1/version') { return res.status(200).json({ updating: body }); }
    res.set('Retry-After', '10');
    res.status(503).json(body);
  };
}
