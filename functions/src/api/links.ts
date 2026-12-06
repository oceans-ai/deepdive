/**
 * File links in records sent to the browser. Records keep each file's path;
 * as the API sends a record it puts a link signed for a while in its place (files.ts readLink), so who may see a file
 * follows who may see its record and the store needs no rules of its own.
 *
 * Links are signed in windows of 3 hours and last 6 (signingDate below), so a file sent again within a window gets
 * the same link and the browser's cache keeps working.
 */
import { pathOf, readLink } from './files';

/** The file fields of each kind of record ("a.b": a field inside a map; "a.[]": a list of files). */
export const FILE_FIELDS: Record<string, string[]> = {
  images: ['fileUrl', 'rawFileUrl', 'mediumFileUrl', 'thumbFileUrl', 'colorFileUrl', 'colorMediumFileUrl', 'colorThumbFileUrl'],
  videos: ['fileUrl', 'posterImage'],
  evidence: ['fileUrl', 'thumbUrl'],
  tagEvidence: ['fileUrl', 'thumbUrl'],  // (evidence at a tag: Review's "History of")
  children: ['fileUrl', 'thumbUrl'],     // (evidence made from an item: its snapshots and frames)
  assets: ['assetsImage.link'],          // (a field inside a map: its path with dots)
  users: ['photoURL'],
  user: ['photoURL'],                    // (the caller's own, as live.ts names it)
  documents: ['url'],                    // an inspection's scope documents and certificates
  reports: ['reportLocation.pdf'],      // an issued report's PDF (html-reports.ts issue)
  initials: ['clientLogo.link', 'yourLogo.link'],
  drawings: ['fileUrl', 'shp_zipfileUrl', 'labelsFile.link', 'qrZip'],
  linkImages: ['linkFile'],
  models: ['zipfileUrl', 'qrZip'],       // an older 3D model's uploaded zip; its labels' QR codes
  projects: ['logFiles.[]'],             // ROV log files (a list of files: "[]")
  inspection: ['logFiles.[]'],           // (the inspection, as live.ts names it)
};

/**
 * The folders each kind's file fields may point into (the security review of 2026-11-30, T1): a path written into a
 * record (a profile photo, an asset's picture, a report's data) is signed only inside its own folders, so a field
 * people can set can't be used to sign another kind's file (an inspection's images, a final report, a certificate).
 * Optionally the path must also name the record's own inspection (ownedBy).
 */
export const FILE_FOLDERS: Record<string, string[]> = {
  // (images and videos are only ever named by the server; projects/: the made-up checks' fixtures)
  images: ['images/', 'projects/'], videos: ['videos/', 'images/', 'projects/'],
  evidence: ['images/', 'videos/', 'projects/'], tagEvidence: ['images/', 'videos/', 'projects/'], children: ['images/', 'videos/', 'projects/'],
  assets: ['assets/'], users: ['profile/'], user: ['profile/'],
  documents: ['project-documents/'],
  reports: ['reports/'],
  initials: ['logos/'],
  drawings: ['technical-drawing/', 'labels/', 'QR-Images/', 'DXF_data/', 'shapefiles/'],
  linkImages: ['DXF_data/'],
  models: ['models/', 'models-source/', 'QR-Images/'],
  projects: ['logs/', 'project-documents/'], inspection: ['logs/', 'project-documents/'],
};
/** Kinds whose paths (but for shared templates) must also name the record's inspection, or the record itself. */
const OWNED_BY_PROJECT: Record<string, (doc: any) => string[]> = {
  reports: d => [d?.reportData?.projectId, d?.projectId, d?.id].filter(Boolean),
  documents: d => [d?.projectId, d?.id].filter(Boolean),
};

/** Whether a path may be signed for this kind of record. */
export function mayLink(kind: string, path: string, doc?: any): boolean {
  if (path.includes('..')) { return false; }
  const folders = FILE_FOLDERS[kind];
  if (!folders || !folders.some(f => path.startsWith(f))) { return false; }
  const owner = OWNED_BY_PROJECT[kind];
  if (owner && !path.startsWith('templates/')) { const ids = owner(doc); if (!ids.some(x => typeof x === 'string' && x.length >= 6 && path.includes(x))) { return false; } }
  return true;
}

const WINDOW_MS = 3600 * 1000;           // links last one to two hours (security review T10: were up to six)
const cache = new Map<string, { link: string, window: number }>();

/** A browser link for a file field's value: a path signed (a link is sent as it is); with kind, only in its folders. */
export async function linkFor(value: any, kind?: string, doc?: any): Promise<any> {
  if (typeof value !== 'string' || !value) { return value; }
  const path = pathOf(value);
  if (!path) { return value; }
  if (kind && !mayLink(kind, path, doc)) { console.warn('refused a link outside its folders:', kind, path.slice(0, 120)); return null; }
  const window = Math.floor(Date.now() / WINDOW_MS);
  const hit = cache.get(path);
  if (hit && hit.window === window) { return hit.link; }
  try {
    const link = await readLink(path, 2 * WINDOW_MS / 1000, new Date(window * WINDOW_MS));
    if (cache.size > 50000) { cache.clear(); }
    cache.set(path, { link, window });
    return link;
  } catch (e: any) {
    console.error('no link for', path, e?.message || e);
    return /^https?:\/\//.test(value) ? value : null;
  }
}

/** A record with links in place of its files' paths (a copy; records of kinds without files come back as they are). */
export async function withLinks(kind: string, doc: any): Promise<any> {
  const fields = FILE_FIELDS[kind];
  if (!fields || !doc) { return doc; }
  const out = { ...doc };
  await Promise.all(fields.map(async f => {
    const [top, inner] = f.split('.');
    if (!inner) { if (out[top]) { out[top] = await linkFor(out[top], kind, doc); } return; }
    if (inner === '[]') { if (Array.isArray(out[top])) { out[top] = await Promise.all(out[top].map((v: any) => linkFor(v, kind, doc))); } return; }
    // (the link first, then the map copied: two fields of one map signed at once must not undo each other)
    if (out[top] && typeof out[top] === 'object' && out[top][inner]) { const l = await linkFor(out[top][inner], kind, doc); out[top] = { ...out[top], [inner]: l }; }
  }));
  return out;
}
