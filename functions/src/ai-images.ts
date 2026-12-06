/**
 * Which copy of an image AI and any other processing reads (the user, 2026-11-19: "every time an AI scan or learning runs it should be on the
 * originals"; "the review and the AI should process only the originals"; display may use lighter copies): the original the camera took whenever it holds more than the medium copy (every visual photo: a
 * 5280 px drone photo against its 1280 px copy), else the medium copy (a 640 x 512 thermal frame, whose medium copy is
 * the same picture upscaled, and is what its findings and models have always been on).
 *
 * Findings, regions and training labels stay in the medium copy's pixels: the job says the medium size (width, height)
 * and the services scale what they find back from the size they got. The services cut a large original into tiles at
 * full resolution (services/ai-detector/tiles.py, services/ai-trainer/tiles.py): a detector sees well under 1,000 px.
 * The medium copy goes too (fallbackUrl), for an original a service cannot open.
 */
import { pathOf, readLink, serviceReadLink } from './api/files';
import { Store } from './api/store';

const OPENS = /\.(jpe?g|png|webp|tiff?)$/i;

/** The path AI reads for an image record, and whether it is the original. */
export function aiPath(img: any): { path: string | null, medium: string | null, original: boolean } {
  const medium = pathOf(img?.mediumFileUrl) || null;
  const original = pathOf(img?.fileUrl) || null;
  const ow = Number(img?.originalFileSize?.width) || 0, mw = Number(img?.mediumFileSize?.width) || 0;
  if (original && OPENS.test(original) && ow > mw * 1.05) { return { path: original, medium, original: true }; }
  return { path: medium || original, medium, original: false };
}

/** Links for a service to read an image by (the built-in services by the store's inside address, an organisation's
 *  own engine by the public one): url (what AI reads) and fallbackUrl (the medium copy). */
export async function aiLinks(img: any, seconds: number, outside = false): Promise<{ url: string, fallbackUrl?: string, original: boolean } | null> {
  const p = aiPath(img);
  if (!p.path) { return null; }
  const link = (x: string) => outside ? readLink(x, seconds) : serviceReadLink(x, seconds);
  return { url: await link(p.path), ...(p.original && p.medium ? { fallbackUrl: await link(p.medium) } : {}), original: p.original };
}

/** A training set's image (its file_name a medium copy's path, sets made before 2026-11-19): links to its original. */
export async function aiLinksOf(store: Store, imageId: string, fileName: string, seconds: number) {
  const img = imageId ? await store.records.get('images', imageId).catch(() => null) : null;
  return (img && !img.deleted ? await aiLinks(img, seconds) : null) || { url: await serviceReadLink(fileName, seconds), original: false };
}
