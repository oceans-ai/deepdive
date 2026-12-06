/**
 * deepdive's version (decided 2026-11-30): one semantic version for every edition (MAJOR.MINOR.PATCH; the first
 * release is 1.0.0, until then 0.9.x), the edition named beside it ("deepdive 1.0.0 Professional"). From the
 * installation's DEEPDIVE_VERSION (deploy/make-env.sh and ./deepdive update write it from the repository's VERSION),
 * else the VERSION file beside the source, else "development".
 *
 *   GET /v1/version   { name, version, edition, by, sourceUrl, licence }   (no sign-in: the About page, before sign-in too)
 */
import * as fs from 'fs';
import * as path from 'path';

let held: string | null = null;
export function platformVersion(): string {
  if (held) { return held; }
  const env = (process.env.DEEPDIVE_VERSION || '').trim();
  if (env && env !== 'local') { return held = env; }
  for (const p of ['/VERSION', path.resolve(__dirname, '..', '..', 'VERSION')]) {
    try { const v = fs.readFileSync(p, 'utf8').trim(); if (v) { return held = v; } } catch { /* next */ }
  }
  return held = 'development';
}

export const SOURCE_REPOSITORY = 'https://github.com/oceans-ai/deepdive';

/** Where this installation's source is: DEEPDIVE_SOURCE_URL, else this release's tag, else the repository. */
export function sourceUrl(): string {
  const own = (process.env.DEEPDIVE_SOURCE_URL || '').trim();
  if (own) { return own; }
  const v = platformVersion();
  return /^\d+\.\d+\.\d+$/.test(v) ? `${SOURCE_REPOSITORY}/tree/v${v}` : SOURCE_REPOSITORY;
}

/** What the About page shows. */
export async function about(store: any) {
  const { editionTier } = require('./api/install-checks');
  return {
    name: 'deepdive', version: platformVersion(), edition: await editionTier(store).catch(() => 'community'),
    by: 'Oceans AI Pte Ltd', site: 'https://www.oceansai.tech/',
    // where this installation's source can be had (the AGPL asks a network service to offer it): this version's tag in
    // the public repository, unless the installation names its own (DEEPDIVE_SOURCE_URL: a changed copy offers its own)
    sourceUrl: sourceUrl(),
    licence: (process.env.DEEPDIVE_LICENCE || '').trim() || null,
  };
}
