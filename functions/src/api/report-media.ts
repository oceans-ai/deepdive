/**
 * Findings' pictures and their history for reports (the reports plan, R5; reports/render.ts finding-image, gallery,
 * timeline, chart):
 *
 *   own        the finding's image (its 1280 px medium copy: outlines are drawn in that frame) with its outline
 *   others     the other cameras' images of the same capture (a dual camera's thermal and visual, its zoom: paired
 *              data sets, cameras.ts sameCapture), each of a kind (cameras.ts pictureKind: thermal, visual, …);
 *              twin is the first of them that is not a zoom; each with the finding's outline mapped onto it
 *              (outline-map.ts: through the plant layout, else about the image centre by the cameras' fields of view)
 *   previous   the same spot at the asset's last sealed inspection before this one: the finding there on the same
 *              asset tags (the same class first) or module; the change since (new, worse, same, better)
 *   timeline   the same spot at each of the asset's sealed inspections before, oldest first
 *   history    the asset's sealed inspections and this one, findings by severity (the chart, the trend table)
 *   resolved   findings of the previous inspection not found again
 *
 * Only references go into the report's data (and its snapshot when locked): the images are read and put into the HTML
 * after rendering (putImagesIn), cropped and outlined there.
 */
import { captureOf, pictureKind, sameCapture } from '../cameras';
import { scaleOfEvidence } from '../imagescale';
import { FindingMedia, ImageRef, ImageSpec, imageMarker } from '../reports/render';
import { readFile } from './files';
import { mapOutlines } from '../outline-map';
import { Doc, Store } from './store';

const SEVERITY = ['', 'Minor', 'Moderate', 'Severe'];
const when = (v: any): string | null => {
  if (!v) { return null; }
  const d = v instanceof Date ? v : new Date(v?.$time || v);
  return isNaN(+d) ? null : d.toISOString().slice(0, 10);
};
const live = (f: Doc) => !f.deletedBy && f.status !== 'rejected' && f.decision !== 'rejected';
const tagsOf = (f: Doc): string[] => [...(f.assetTagIds || []), ...(f.manualTagIds || [])];
const level = (f: Doc) => (typeof f.severity === 'number' ? f.severity : null);
const label = (f: Doc) => f.severityLabel || SEVERITY[f.severity] || '';

/** An image as a report draws it, with these outlines. */
function refOf(img: Doc | null, shapes: { shape: string, points: number[] }[], dataType?: string | null): ImageRef | undefined {
  if (!img || img.deleted) { return undefined; }
  const path = img.mediumFileUrl || img.fileUrl;
  const w = Number(img.mediumFileSize?.width) || Number(img.thermal?.width) || Number(img.metaData?.ExifImageWidth) || 0;
  const h = Number(img.mediumFileSize?.height) || Number(img.thermal?.height) || Number(img.metaData?.ExifImageHeight) || 0;
  if (!path || !w || !h) { return undefined; }
  const cam = img.camera || captureOf(img.fileName || '')?.camera || null;
  const kind = pictureKind(cam, dataType) || (img.thermal ? 'thermal' : null);
  return { path, w, h, shapes, camera: cam, ...(kind ? { kind } : {}) };
}
const outline = (f: Doc) => (Array.isArray(f.geometry?.points) && f.geometry.points.length >= 2 ? [{ shape: f.geometry.shape || 'polygon', points: f.geometry.points }] : []);

/** The finding in `among` that is the same defect as f: on the same asset tags (the same class first), else the same module. */
function matchOf(f: Doc, among: Doc[], taken: Set<string>): Doc | null {
  const tags = new Set(tagsOf(f));
  const free = among.filter(x => !taken.has(x.id));
  const onTags = tags.size ? free.filter(x => tagsOf(x).some(t => tags.has(t))) : [];
  const module = f.module?.id || f.module?.label;
  const onModule = module ? free.filter(x => (x.module?.id || x.module?.label) === module) : [];
  const cls = f.defectClass || f.classKey;
  for (const list of [onTags, onModule]) {
    const same = list.find(x => (x.defectClass || x.classKey) === cls);
    if (same) { return same; }
    if (list.length) { return list[0]; }
  }
  return null;
}

export interface Comparison {
  media: Record<string, FindingMedia>;
  /** By finding: change since the previous inspection, its severity then, its date. */
  change: Record<string, { change: string, previousSeverity: string, previousDate: string | null }>;
  resolved: Record<string, any>[];
  history: Record<string, any>[];
  summary: Record<string, any>;
}

export async function compareAndPicture(store: Store, project: Doc, findings: Doc[]): Promise<Comparison> {
  const images = new Map<string, Doc | null>();
  const image = async (id?: string) => {
    if (!id) { return null; }
    if (!images.has(id)) {
      const img = await store.records.get('images', id);
      // a photo marked as showing people, not blurred: never in a report (photos.ts)
      images.set(id, img && require('./photos').heldBack(img) ? null : img);
    }
    return images.get(id) || null;
  };
  // a data set's kind (thermal, visual, …), for images whose names don't say their camera
  const kinds = new Map<string, string | null>();
  const sensorsOf = new Map<string, any[]>();                  // a data set's equipment's sensors (their fields of view)
  const setKind = async (img: Doc | null): Promise<string | null> => {
    const folder = img?.folderPath;
    if (!folder) { return (project as any).projectType || null; }
    if (!kinds.has(folder)) {
      const d: any = await store.dataSet(folder).catch(() => null);
      kinds.set(folder, d?.dataType || d?.camera || (project as any).projectType || null);
      sensorsOf.set(folder, [...(d?.equipment || []), ...((project as any).equipment || [])].flatMap((u: any) => Array.isArray(u?.sensors) ? u.sensors : []));
    }
    return kinds.get(folder) || null;
  };
  // the other cameras' images of the same capture (paired data sets)
  const sets = new Map<string, Doc[]>();
  const othersOf = async (img: Doc | null): Promise<Doc[]> => {
    if (!img?.folderPath) { return []; }
    const cap = img.capture ? { capture: img.capture, camera: img.camera } : captureOf(img.fileName || '');
    if (!cap?.capture) { return []; }
    const set = await store.dataSet(img.folderPath).catch(() => null);
    const other = (set as any)?.pairedWith;
    const found: Doc[] = [];
    for (const folder of [img.folderPath, ...(other ? [other] : [])]) {
      if (!sets.has(folder)) { sets.set(folder, (await store.records.list('images', { projectId: img.projectId, folderPath: folder })).filter(x => !x.deleted)); }
      for (const x of sets.get(folder)!) {
        const c = x.capture ? { capture: x.capture, camera: x.camera } : captureOf(x.fileName || '');
        if (x.id !== img.id && c?.capture && c.camera !== cap.camera && sameCapture(c.capture, cap.capture)
            && !found.some(y => (y.camera || captureOf(y.fileName || '')?.camera) === c.camera)) { found.push(x); }
      }
    }
    // thermal and visual first (the pair), then the rest (zoom, …)
    const rank = (x: Doc) => ['thermal', 'wide'].indexOf(x.camera || captureOf(x.fileName || '')?.camera || '');
    return found.sort((a, b) => (rank(a) < 0 ? 9 : rank(a)) - (rank(b) < 0 ? 9 : rank(b)));
  };

  // measurements saved on the images (Review's measuring tool): their lengths by the image's scale now
  const linesOf = async (imageId?: string) => {
    if (!imageId) { return []; }
    const ev = await store.records.get('evidence', `images_${imageId}`).catch(() => null);
    const scale = scaleOfEvidence(ev);
    return (ev?.savedMeasurements || []).map((m: any) => {
      const mm = scale && m.lengthPx ? m.lengthPx * scale.mmPerPx : m.lengthMm;
      const len = mm ? (mm >= 1000 ? `${(mm / 1000).toFixed(2)} m` : `${Math.round(mm)} mm`) : `${Math.round(m.lengthPx || 0)} px`;
      return { points: m.points, text: m.label ? `${m.label}: ${len}` : len };
    });
  };
  const media: Record<string, FindingMedia> = {};
  for (const f of findings) {
    const img = await image(f.imageId);
    const own = refOf(img, outline(f), await setKind(img));
    const others: ImageRef[] = [];
    for (const o of await othersOf(img)) {
      const r = refOf(o, [], await setKind(o));
      if (!r) { continue; }
      // the finding's outline on the other picture, where it can be mapped
      const shapes = own ? mapOutlines(own.shapes, { img, w: own.w, h: own.h, sensors: sensorsOf.get(img?.folderPath || '') },
                                       { img: o, w: r.w, h: r.h, sensors: sensorsOf.get(o.folderPath || '') }) : [];
      others.push(shapes.length ? { ...r, shapes } : r);
    }
    const twin = others.find(r => r.kind !== 'zoom');
    const lines = own ? await linesOf(f.imageId) : [];
    media[f.id] = { own: own && lines.length ? { ...own, lines } : own, ...(twin ? { twin } : {}), ...(others.length ? { others } : {}) };
  }

  // the asset's sealed inspections before this one, oldest first
  const at = (p: Doc) => when(p.inspectionDate) || when(p.sealed?.at) || '';
  const mine = at(project);
  const earlier = project.assetId ? (await store.records.list('projects', { assetId: project.assetId }))
    .filter(p => p.id !== project.id && p.sealed && !p.deleted && (!mine || at(p) <= mine)).sort((a, b) => at(a).localeCompare(at(b))) : [];
  const history: Record<string, any>[] = [];
  const counts = (list: Doc[]) => ({ findings: list.length, severe: list.filter(x => (level(x) || 0) >= 3).length,
                                      moderate: list.filter(x => level(x) === 2).length, minor: list.filter(x => (level(x) || 0) <= 1).length });
  const change: Comparison['change'] = {};
  let resolved: Record<string, any>[] = [];
  const timelines = new Map<string, any[]>();
  let previous: Doc | null = null;
  for (const p of earlier) {
    const theirs = (await store.listFindings({ projectId: p.id }).catch(() => [] as Doc[])).filter(live);
    history.push({ name: p.name || '', date: at(p) || null, revision: String(p.sealed?.revision || ''), current: '', ...counts(theirs) });
    const taken = new Set<string>();
    const last = p === earlier[earlier.length - 1];
    for (const f of findings) {
      const m = matchOf(f, theirs, taken);
      if (!m) { continue; }
      taken.add(m.id);
      const entry = { image: refOf(await image(m.imageId), outline(m)), date: at(p) || null, name: p.name || '', severityLabel: label(m) };
      timelines.set(f.id, [...(timelines.get(f.id) || []), entry]);
      if (last) {
        const was = level(m), now = level(f);
        change[f.id] = { change: was === null || now === null ? 'same' : now > was ? 'worse' : now < was ? 'better' : 'same', previousSeverity: label(m), previousDate: at(p) || null };
        media[f.id].previous = { ...entry, change: change[f.id].change };
      }
    }
    if (last) {
      previous = p;
      // their references as their report numbered them (oldest first)
      const order = [...theirs].sort((a, b) => +new Date(a.createdAt?.$time || a.createdAt || 0) - +new Date(b.createdAt?.$time || b.createdAt || 0));
      resolved = order.map((m, i) => ({ m, ref: m.ref || `F-${String(i + 1).padStart(3, '0')}` })).filter(x => !taken.has(x.m.id))
        .map(({ m, ref }) => ({ ref, class: m.defectClass || m.classKey || '', severity: level(m), severityLabel: label(m), location: '' }));
    }
  }
  for (const f of findings) {
    if (timelines.has(f.id)) { media[f.id].timeline = timelines.get(f.id); }
    if (previous && !change[f.id]) { change[f.id] = { change: 'new', previousSeverity: '', previousDate: null }; }
  }
  history.push({ name: project.name || '', date: mine || null, revision: '', current: 'yes', ...counts(findings) });
  const n = (c: string) => Object.values(change).filter(x => x.change === c).length;
  const summary = previous ? {
    'summary.previousInspection': previous.name || '', 'summary.previousDate': at(previous) || null, 'summary.newFindings': n('new'),
    'summary.worseFindings': n('worse'), 'summary.sameFindings': n('same'), 'summary.betterFindings': n('better'), 'summary.resolvedFindings': resolved.length,
  } : {};
  return { media, change, resolved, history, summary };
}

// ---------- the images into the HTML

/** A made-up picture for previews with sample data (sample:<kind>). */
function sampleImage(kind: string): { mime: string, b64: string } {
  const thermal = kind.includes('thermal');
  const bg = thermal ? '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1b1464"/><stop offset=".6" stop-color="#b8336a"/>'
    + '<stop offset="1" stop-color="#f5d042"/></linearGradient></defs><rect width="1280" height="1024" fill="url(#g)"/>'
    : '<rect width="1280" height="960" fill="#5d7f9a"/>';
  const rows = Array.from({ length: 6 }, (_, i) => `<rect x="80" y="${90 + i * 140}" width="1120" height="100" fill="${thermal ? '#3d2a7a' : '#22344a'}" stroke="#c9d3dc" stroke-width="3"/>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 ${thermal ? 1024 : 960}">${bg}${rows}</svg>`;
  return { mime: 'image/svg+xml', b64: Buffer.from(svg).toString('base64') };
}

const MIME: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', svg: 'image/svg+xml' };

/** The rendered report's images put in for their markers: each cropped to its view with its outlines drawn. */
export async function putImagesIn(html: string, specs: ImageSpec[]): Promise<string> {
  if (!specs.length) { return html; }
  const files = new Map<string, { mime: string, b64: string } | null>();
  const load = async (path: string) => {
    if (files.has(path)) { return files.get(path); }
    let got: { mime: string, b64: string } | null = null;
    if (path.startsWith('sample:')) { got = sampleImage(path); } else if (!path.includes('..')) {
      const mime = MIME[path.split('.').pop()!.toLowerCase()];
      if (mime) { got = await readFile(path).then(d => ({ mime, b64: d.toString('base64') })).catch(() => null); }
    }
    files.set(path, got);
    return got;
  };
  for (let i = 0; i < specs.length; i++) {
    const s = specs[i], f = await load(s.path);
    const [vx, vy, vw, vh] = s.view;
    const sw = Math.max(1.5, vw / 180);
    const shapes = s.shapes.map(sh => {
      const pts = sh.points, pairs: string[] = [];
      for (let k = 0; k + 1 < pts.length; k += 2) { pairs.push(`${pts[k]},${pts[k + 1]}`); }
      const tag = pairs.length >= 3 ? 'polygon' : 'polyline';
      // an outline mapped from the other picture: dashed (approximate)
      const dash = (sh as any).dashed ? ` stroke-dasharray="${(sw * 4).toFixed(1)} ${(sw * 2.5).toFixed(1)}"` : '';
      if (pairs.length === 1) {
        const [x, y] = pairs[0].split(',');
        return `<circle cx="${x}" cy="${y}" r="${(sw * 6).toFixed(1)}" fill="none" stroke="#ffffff" stroke-width="${(sw * 2.2).toFixed(1)}" opacity="0.8"/>`
          + `<circle cx="${x}" cy="${y}" r="${(sw * 6).toFixed(1)}" fill="none" stroke="#ff1f4b" stroke-width="${sw.toFixed(1)}"${dash}/>`;
      }
      return `<${tag} points="${pairs.join(' ')}" fill="none" stroke="#ffffff" stroke-width="${(sw * 2.2).toFixed(1)}" stroke-linejoin="round" opacity="0.8"/>`
        + `<${tag} points="${pairs.join(' ')}" fill="none" stroke="#ff1f4b" stroke-width="${sw.toFixed(1)}" stroke-linejoin="round"${dash}/>`;
    }).join('')
      // measurements saved on the image: a line with end marks and its length
      + (s.lines || []).map(l => {
        const [x1, y1, x2, y2] = l.points;
        const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1, nx = -dy / len * sw * 3, ny = dx / len * sw * 3;
        const fs = Math.max(10, vw / 40);
        const esc = (t: string) => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as any)[c]);
        const line = (a: string, colour: string, w: number) => `<path d="M${x1},${y1} L${x2},${y2} M${x1 + nx},${y1 + ny} L${x1 - nx},${y1 - ny} M${x2 + nx},${y2 + ny} L${x2 - nx},${y2 - ny}" ${a} stroke="${colour}" stroke-width="${w.toFixed(1)}" fill="none"/>`;
        return line('opacity="0.85"', '#ffffff', sw * 2.2) + line('', '#ffb300', sw)
          + `<text x="${(x1 + x2) / 2}" y="${(y1 + y2) / 2 - sw * 4}" font-size="${fs.toFixed(0)}" font-family="sans-serif" text-anchor="middle" fill="#ffb300" stroke="#000" stroke-width="${(fs / 10).toFixed(1)}" paint-order="stroke">${esc(l.text)}</text>`;
      }).join('');
    const inner = f ? `<image href="data:${f.mime};base64,${f.b64}" xlink:href="data:${f.mime};base64,${f.b64}" x="0" y="0" width="${s.w}" height="${s.h}" preserveAspectRatio="none"/>`
      : `<rect width="${s.w}" height="${s.h}" fill="#e6e7eb"/><text x="${vx + vw / 2}" y="${vy + vh / 2}" font-size="${vw / 18}" text-anchor="middle" fill="#666">Image not available</text>`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="${vx} ${vy} ${vw} ${vh}" width="${vw}" height="${vh}">${inner}${shapes}</svg>`;
    html = html.split(imageMarker(i)).join(`data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`);
  }
  return html;
}
