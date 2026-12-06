import { enableProdMode, provideZoneChangeDetection } from '@angular/core';
import { platformBrowserDynamic } from '@angular/platform-browser-dynamic';

import { AppModule } from './app/app.module';
import { environment } from './environments/environment';
import { watchPageErrors } from './app/services/error-log';

if (environment.production) {
  enableProdMode();
}

/** An installation's own settings (environment.install.ts runtimeConfig: its addresses, maps), read before the app
 *  starts and laid over the built-in ones, so one build serves any installation. */
async function runtimeConfig(): Promise<void> {
  const url = (environment as any).runtimeConfig;
  if (!url) { return; }
  try {
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) { throw new Error(`${url}: ${r.status}`); }
    const c = await r.json();
    for (const [k, v] of Object.entries(c || {})) {
      const cur = (environment as any)[k];
      (environment as any)[k] = v && typeof v === 'object' && !Array.isArray(v) && cur && typeof cur === 'object' ? { ...cur, ...v } : v;
    }
  } catch (e) {
    console.error('The installation\'s settings could not be read', e);
  }
}

watchPageErrors();   // the page's own errors, for Report a problem (app/services/error-log.ts)
runtimeConfig().then(() => platformBrowserDynamic().bootstrapModule(AppModule, { applicationProviders: [provideZoneChangeDetection()], }))
  .catch(err => console.error(err));
