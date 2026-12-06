/**
 * The last errors the app saw (Report a problem sends them; an error's message links the help article the API named):
 * the platform API's refusals and failures (services/platform-api.ts ApiClient), and the page's own uncaught errors.
 * Kept in memory only, the last 20.
 */
export interface LoggedError { at: string; method?: string; path?: string; status?: number | null; message: string; help?: string | null; }

const LOG: LoggedError[] = [];

export function logError(e: Omit<LoggedError, 'at'>): void {
  LOG.push({ ...e, message: String(e.message || '').slice(0, 500), at: new Date().toISOString() });
  if (LOG.length > 20) { LOG.shift(); }
}

/** The last ten, oldest first. */
export function recentErrors(): LoggedError[] { return LOG.slice(-10); }

/** The help article of the error a message is about (the API's, within the last 20 seconds). */
export function helpForMessage(text: string): string | null {
  const now = Date.now();
  for (let i = LOG.length - 1; i >= 0; i--) {
    const e = LOG[i];
    if (now - Date.parse(e.at) > 20e3) { break; }
    if (e.help && text && (text.includes(e.message) || e.message.includes(text))) { return e.help; }
  }
  return null;
}

let watching = false;
/** The page's uncaught errors too (once). */
export function watchPageErrors(): void {
  if (watching || typeof window === 'undefined') { return; }
  watching = true;
  window.addEventListener('error', ev => logError({ message: `Page: ${ev.message || 'an error'}` }));
  window.addEventListener('unhandledrejection', ev => logError({ message: `Page: ${String((ev.reason && ev.reason.message) || ev.reason || 'a failed promise')}` }));
}
