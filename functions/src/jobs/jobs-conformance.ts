/**
 * The record handlers (handlers.ts) through the job queue on Postgres (worker.ts). Made-up records, removed afterwards.
 *
 *   docker run --rm --network container:deepdive-dev-service-net-1 -v "$PWD/functions:/f:ro" -w /f \
 *     -e S3_ENDPOINT=http://files:8333 -e S3_BUCKET=deepdive -e S3_ACCESS_KEY=deepdive-local -e S3_SECRET_KEY=local-dev-password-s3 \
 *     -e DATABASE_URL=postgres://deepdive:local-dev-password@postgres:5432/deepdive node:22-bookworm-slim node lib/jobs/jobs-conformance.js
 */
import { Store } from '../api/store';
import { removeFile, writeFile } from '../api/files';
import { pgStore } from '../api/pg-store';
import { startWorker } from './worker';
import { sendDigests } from './activity';
import { labelsPath } from './evidence';
import { countAsset } from './counters';
import { sendDueEmail } from './reminders';
import { recomputeAssetSummary } from './summaries';

type Check = (what: string, ok: any) => void;

async function until(fn: () => Promise<boolean>, ms = 20000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) { return true; } await new Promise(r => setTimeout(r, 250)); }
  return false;
}
const sorted = (l: any) => [...(l || [])].sort().join(',');

export async function jobsConformance(store: Store, check: Check): Promise<void> {
  const run = `jobs${Date.now().toString(36)}`;
  const db = store.records;
  const A = `${run}-asset`, P = `${run}-proj`, IMG = `${run}-img`, T1 = `${run}-t1`, T2 = `${run}-t2`, EV = `${run}-ev`, F = `${run}-f`;
  const made: [any, string][] = [];
  const put = async (kind: any, id: string, data: any) => { await db.create(kind, id, { run, ...data }); made.push([kind, id]); };
  try {
    await put('asset_tags', T1, { assetId: A, name: 'Made-up linked tag', placements: [{ refId: 'm1', labelId: 'L1' }] });
    await put('asset_tags', T2, { assetId: A, name: 'Made-up chosen tag', placements: [] });
    await put('link-images', `${run}-link`, { assetId: A, projectId: P, modelId: 'm1', L1: { images: [IMG] } });
    await put('evidence', EV, { assetId: A, projectId: P, kind: 'image', source: { collection: 'images', id: IMG }, manualTagIds: [], excludedTagIds: [], tagIds: [] });
    await put('findings', F, { assetId: A, projectId: P, imageId: IMG, manualTagIds: [], excludedTagIds: [], assetTagIds: [] });

    await db.update('evidence', EV, () => ({ manualTagIds: [T2] }));
    check('evidence: a tag chosen: linked + chosen', await until(async () => sorted((await db.get('evidence', EV))?.tagIds) === sorted([T1, T2])));
    await db.update('evidence', EV, () => ({ excludedTagIds: [T1] }));
    check('evidence: the linked tag unlinked: only the chosen one', await until(async () => sorted((await db.get('evidence', EV))?.tagIds) === sorted([T2])));
    await db.update('findings', F, () => ({ manualTagIds: [T2] }));
    check('finding: a tag chosen: linked + chosen', await until(async () => sorted((await db.get('findings', F))?.assetTagIds) === sorted([T1, T2])));
    // chosen and unchosen in quick succession: the last state wins, whatever order the runs finish in
    for (let i = 0; i < 4; i++) {
      await db.update('findings', F, () => ({ manualTagIds: [T2] }));
      await db.update('findings', F, () => ({ manualTagIds: [] }));
    }
    check('finding: chosen and unchosen quickly: ends as the record says (linked only)',
      await until(async () => sorted((await db.get('findings', F))?.assetTagIds) === sorted([T1]), 30000));
    await new Promise(r => setTimeout(r, 2000));
    check('… and stays so', sorted((await db.get('findings', F))?.assetTagIds) === sorted([T1]));
  } finally {
    for (const [kind, id] of made.reverse()) { await db.remove(kind, id).catch(() => null); }
  }
}

/** History, notifications and the daily summary (activity.ts), the same whichever way they run. */
export async function activityConformance(store: Store, check: Check, removeDataSet: (path: string) => Promise<void>): Promise<void> {
  const run = `act${Date.now().toString(36)}`;
  const db = store.records;
  const K = (k: string) => k as any;
  const P = `${run}-proj`, A = `${run}-asset`, IMG = `${run}-img`, F = `${run}-f`, OWNER = `${run}-owner`, ENG = `${run}-eng`, DAILY = `${run}-daily`;
  const made: [any, string][] = [];
  const put = async (kind: any, id: string, data: any) => { await db.create(kind, id, data); made.push([kind, id]); };
  const audit = async () => (await db.list(K('audit'), { projectId: P })).filter(a => a.target);
  const notes = async (uid: string) => db.list(K('notifications'), { userId: uid });
  let dsPath = '';
  try {
    await put(K('users'), OWNER, { displayName: 'Made-up Owner', email: `${OWNER}@made-up.example`, notifyEmail: 'off' });
    await put(K('users'), ENG, { displayName: 'Made-up Engineer', email: `${ENG}@made-up.example`, notifyEmail: 'each' });
    await put(K('users'), DAILY, { displayName: 'Made-up Daily', email: `${DAILY}@made-up.example` });
    await put('projects', P, { name: 'Made-up inspection', assetId: A, domain: `${run}.example`, people: { [OWNER]: { role: 'owner' } } });
    await put('tags', `${run}-classes`, { projectId: P, tags: [{ id: 'c1', tag: 'Crack', status: 'active', levels: [{ level: 1, title: 'Minor' }, { level: 3, title: 'Severe' }] }] });
    await put('images', IMG, { projectId: P, assetId: A, fileName: 'IMG_0001 (made-up).jpg' });
    await put('evidence', `images_${IMG}`, { projectId: P, assetId: A, kind: 'image', title: 'IMG_0001 (made-up).jpg', source: { collection: 'images', id: IMG }, reviewStatus: 'unreviewed', tagIds: [] });

    await put('findings', F, { projectId: P, assetId: A, imageId: IMG, defectClass: 'Crack', severity: 1, createdBy: OWNER, manualTagIds: [], excludedTagIds: [], assetTagIds: [] });
    check('a finding marked: in the history', await until(async () => (await audit()).some(a => a.target.id === F && a.action === 'created' && /Marked Crack \(Minor\)/.test(a.summary)))
      || (console.log('    (history:', JSON.stringify((await audit()).map(a => [a.target?.id === F, a.action, a.summary])), ')'), false));
    await db.update('findings', F, () => ({ severity: 3, assignedTo: ENG, assignedToName: 'Made-up Engineer', updatedBy: OWNER }));
    check('its severity raised and assigned: in the history', await until(async () => (await audit()).some(a => a.target.id === F && a.action === 'changed'
      && /Severity: Minor → Severe/.test(a.summary) && /Assigned to: nobody → Made-up Engineer/.test(a.summary))));
    check('the assignee is told', await until(async () => (await notes(ENG)).some(n => n.type === 'assigned')));
    check('and emailed (their choice: each one)', await until(async () => (await db.list(K('mail'), { to: { $contains: `${ENG}@made-up.example` } })).length > 0));

    await db.add('comments', { projectId: P, target: { type: 'finding', id: F, label: 'Crack on IMG_0001', item: `images_${IMG}` }, text: 'Can you look @Made-up Daily',
                               mentions: [DAILY], authorId: OWNER, authorName: 'Made-up Owner', resolved: false, createdAt: store.now() })
      .then(id => made.push(['comments', id]));
    check('a comment: in the history', await until(async () => (await audit()).some(a => a.action === 'commented' && /Can you look/.test(a.summary))));
    check('the person mentioned is told, waiting for their daily summary', await until(async () => (await notes(DAILY)).some(n => n.type === 'mention' && n.emailed === false)));

    await db.update('evidence', `images_${IMG}`, () => ({ reviewStatus: 'reviewed', updatedBy: OWNER }));
    check('an image reviewed: in the history', await until(async () => (await audit()).some(a => a.target.type === 'image' && /Review: unreviewed → reviewed/.test(a.summary))));
    dsPath = await store.addDataSet(P, { name: 'Made-up flight', createdBy: OWNER, createdByName: 'Made-up Owner' });
    check('a data set made: in the history', await until(async () => (await audit()).some(a => a.target.type === 'dataset' && a.action === 'created' && /Made-up flight/.test(a.summary))));
    await db.update('projects', P, () => ({ name: 'Made-up inspection, renamed', lastUpdatedBy: OWNER }));
    check('the inspection renamed: in the history', await until(async () => (await audit()).some(a => a.target.type === 'inspection' && /Name: Made-up inspection → Made-up inspection, renamed/.test(a.summary))));

    const sent = await sendDigests(store);
    check(`the daily summary: sent (${sent})`, sent >= 1 && (await db.list(K('mail'), { to: { $contains: `${DAILY}@made-up.example` } })).some(m => /update/.test(m.message?.subject || '')));
    check('and the notifications marked as sent', (await notes(DAILY)).every(n => n.emailed === true));
  } finally {
    for (const a of await audit().catch(() => [])) { await db.remove(K('audit'), a.id).catch(() => null); }
    for (const u of [OWNER, ENG, DAILY]) {
      for (const n of await notes(u).catch(() => [])) { await db.remove(K('notifications'), n.id).catch(() => null); }
      for (const m of await db.list(K('mail'), { to: { $contains: `${u}@made-up.example` } }).catch(() => [])) { await db.remove(K('mail'), m.id).catch(() => null); }
    }
    if (dsPath) { await removeDataSet(dsPath).catch(() => null); }
    for (const [kind, id] of made.reverse()) { await db.remove(kind, id).catch(() => null); }
  }
}

/** Findings and annotations kept in step (findings.ts), the same whichever way the handlers run. */
export async function findingsConformance(store: Store, check: Check): Promise<void> {
  const run = `fnd${Date.now().toString(36)}`;
  const db = store.records;
  const K = (k: string) => k as any;
  const P = `${run}-proj`, A = `${run}-asset`, IMG = `${run}-img`, IMG2 = `${run}-img2`, ANN = `${run}-ann`, T1 = `${run}-t1`, LINK = `${run}-link`;
  const made: [any, string][] = [];
  const put = async (kind: any, id: string, data: any) => { await db.create(kind, id, data); made.push([kind, id]); };
  const finding = (poly: string) => db.get('findings', `${ANN}_${poly}`);
  const polys = async () => ((await db.get(K('annotations'), ANN))?.polygons || []) as any[];
  const rect = (x: number) => ({ points: [x, 0, x + 10, 0, x + 10, 10, x, 10].map(String), closedType: 'rectangle' });
  try {
    await put('projects', P, { name: 'Made-up inspection', assetId: A, domain: `${run}.example` });
    await put('assets', A, { name: 'Made-up asset', domain: `${run}.example` });
    await put('images', IMG, { projectId: P, assetId: A, fileName: 'IMG_1 (made-up).jpg', deleted: false });
    await put('images', IMG2, { projectId: P, assetId: A, fileName: 'IMG_2 (made-up).jpg', deleted: false });
    await put('evidence', `images_${IMG}`, { projectId: P, assetId: A, kind: 'image', source: { collection: 'images', id: IMG }, scale: { mmPerPx: 2 } });   // set by hand: kept when the image's own trigger remakes the record (Firestore)
    await put('tags', `${run}-classes`, { projectId: P, tags: [{ id: 'c1', tag: 'Crack', status: 'active', profileClassKey: 'crack',
      levels: [{ level: 1, title: 'Minor', condition: 'minor' }, { level: 3, title: 'Severe', condition: 'severe' }] }] });
    await put('asset_tags', T1, { assetId: A, name: 'Made-up blade', placements: [{ refId: 'm1', labelId: 'L1' }] });
    await put('link-images', LINK, { assetId: A, projectId: P, modelId: 'm1', L1: { images: [IMG] } });

    // the classic canvas or the AI: an annotation's polygon becomes a finding
    await put(K('annotations'), ANN, { imageId: IMG, projectId: P, polygons: [{ id: 'p1', tag: 'Crack', sensitive: 3, polygon: rect(0), lastModifiedBy: { uid: 'u1' } }] });
    const ok1 = await until(async () => {
      const f = await finding('p1');
      return f?.defectClass === 'Crack' && f.severity === 3 && f.severityLabel === 'Severe' && f.condition === 'severe' && f.classKey === 'crack'
        && JSON.stringify(f.assetTagIds) === JSON.stringify([T1]) && f.inAnnotation === true && f.updatedVia === 'sync' && f.measurements?.lengthMm === 80;
    });
    if (!ok1) {
      const f: any = await finding('p1'), e: any = await db.get('evidence', `images_${IMG}`);
      console.log('    (finding:', JSON.stringify({ c: f?.defectClass, s: f?.severity, l: f?.severityLabel, k: f?.classKey, t: f?.assetTagIds, m: f?.measurements, in: f?.inAnnotation, via: f?.updatedVia }),
                  'evidence scale:', JSON.stringify(e?.autoScale), ')');
    }
    check('a polygon becomes a finding: class, level label, condition, class key, linked tag, measured', ok1);
    await db.update(K('annotations'), ANN, cur => ({ polygons: cur.polygons.map((p: any) => ({ ...p, sensitive: 1, note: 'made-up note' })) }));
    check('the polygon changed: the finding follows', await until(async () => { const f = await finding('p1'); return f?.severity === 1 && f.severityLabel === 'Minor' && f.note === 'made-up note'; }));

    // the review workspace: a finding edited goes into the annotation
    await db.update('findings', `${ANN}_p1`, cur => ({ severity: 3, rev: (cur.rev || 0) + 1, updatedVia: 'workspace', updatedBy: 'u1', updatedByName: 'Made-up Owner' }));
    check('a workspace edit goes into the annotation (marked as from a finding)', await until(async () => {
      const p = (await polys()).find(x => x.id === 'p1'); return p?.sensitive === '3' && p.fromFinding === true && p.lastModifiedBy?.displayName === 'Made-up Owner';
    }));
    await put('findings', `${ANN}_p2`, { assetId: A, projectId: P, imageId: IMG, annotationId: ANN, polygonId: 'p2', kind: 'visual', defectClass: 'Crack', severity: 1,
      geometry: { shape: 'rectangle', points: [20, 0, 30, 0, 30, 10, 20, 10] }, rev: 1, inAnnotation: false, updatedVia: 'workspace', updatedBy: 'u1', manualTagIds: [], excludedTagIds: [] });
    check('a finding made in the workspace gets its polygon, then is in the annotation', await until(async () =>
      (await polys()).some(x => x.id === 'p2') && (await finding('p2'))?.inAnnotation === true));
    await db.remove('findings', `${ANN}_p2`);
    check('removed in the workspace: its polygon goes', await until(async () => !(await polys()).some(x => x.id === 'p2')));
    await new Promise(r => setTimeout(r, 3000));
    check('… and it stays removed', (await finding('p2')) === null);

    // the defect classes, the links, the annotation and the image
    await db.update('tags', `${run}-classes`, cur => ({ tags: cur.tags.map((c: any) => ({ ...c, levels: c.levels.map((l: any) => l.level === 3 ? { ...l, title: 'Critical' } : l) })) }));
    check('a level renamed: the findings\' labels follow', await until(async () => (await finding('p1'))?.severityLabel === 'Critical'));
    await db.update('link-images' as any, LINK, () => ({ L1: { images: [] } }));
    check('the image unlinked from the label: the finding leaves its tag', await until(async () => JSON.stringify((await finding('p1'))?.assetTagIds) === '[]'));
    await db.update(K('annotations'), ANN, cur => ({ polygons: [...cur.polygons, { id: 'p3', tag: 'Crack', sensitive: 1, polygon: rect(40) }] }));
    check('another polygon: another finding', await until(async () => (await finding('p3'))?.defectClass === 'Crack'));
    await db.update(K('annotations'), ANN, cur => ({ polygons: cur.polygons.filter((p: any) => p.id !== 'p3') }));
    check('the polygon taken out (classic canvas): its finding goes', await until(async () => (await finding('p3')) === null));
    await db.update('images', IMG, () => ({ deleted: true }));
    check('the image deleted: its findings go', await until(async () => (await finding('p1')) === null));
  } finally {
    for (const f of await db.list('findings', { annotationId: ANN }).catch(() => [])) { await db.remove('findings', f.id).catch(() => null); }
    for (const kind of ['audit', 'summaries']) {
      for (const a of await db.list(K(kind), { projectId: P }).catch(() => [])) { await db.remove(K(kind), a.id).catch(() => null); }
    }
    for (const [kind, id] of made.reverse()) { await db.remove(kind, id).catch(() => null); }
  }
}

/** Writing a drawing's or model's labels (a subcollection on Firestore, a 'labels' record named by its path on Postgres). */
interface Labels { set(path: string, data: any): Promise<void>; remove(path: string): Promise<void>; }

/** Evidence records and drawing/model label tags (evidence.ts), the same whichever way the handlers run. */
export async function evidenceConformance(store: Store, check: Check, labels: Labels): Promise<void> {
  const run = `evd${Date.now().toString(36)}`;
  const db = store.records;
  const K = (k: string) => k as any;
  const P = `${run}-proj`, A = `${run}-asset`, IMG = `${run}-img`, SNAP = `${run}-snap`, VID = `${run}-vid`, FRAME = `${run}-frame`;
  const D = `${run}-drawing`, M = `${run}-model`, LINK = `${run}-link`, ANN = `${run}-ann`;
  const made: [any, string][] = [];
  const put = async (kind: any, id: string, data: any) => { await db.create(kind, id, data); made.push([kind, id]); };
  const ev = (collection: string, id: string) => db.get('evidence', `${collection}_${id}`);
  const assetTags = () => db.list('asset_tags', { assetId: A });
  const tagNamed = async (key: string) => (await assetTags()).find(t => t.nameKey === key);
  const iso = (v: any) => { const d = v?.toDate ? v.toDate() : new Date(v?.$time || v); return isNaN(d.getTime()) ? null : d.toISOString(); };
  const dPath = labelsPath('drawing', D), mPath = labelsPath('model', M);
  try {
    await put('assets', A, { name: 'Made-up asset', domain: `${run}.example`, companyId: `${run}-co` });
    await put('projects', P, { name: 'Made-up inspection', assetId: A, domain: `${run}.example`, cameraType: 'Made-up Make', cameraModel: 'MU-1', inspectionDate: '2026-01-15' });

    // labels on a drawing and a model become the asset's tags
    await put('technical-drawing', D, { assetId: A, name: 'Made-up P&ID' });
    await labels.set(dPath, { label: [{ id: 'L1', title: 'Made-up Valve', point: { x: 10, y: 20 } }, { id: 'L2', title: 'Made-up Pump', area: { x: 1, y: 2, w: 3, h: 4 } }] });
    check('drawing labels: a tag per name, placed where the label is', await until(async () => {
      const v = await tagNamed('made-up valve'), pump = await tagNamed('made-up pump');
      return !!v && !!pump && v.placements?.[0]?.refType === 'drawing' && v.placements[0].refId === D && v.placements[0].point?.x === 10
        && sorted(v.refIds) === D && pump.placements?.[0]?.area?.w === 3 && v.source === 'label' && v.domain === `${run}.example`;
    }));
    await put('models', M, { assetId: A, name: 'Made-up model' });
    await labels.set(mPath, { label: [{ id: 'L3', title: '  made-up   VALVE ', point3d: [1, 2, 3], polygon3d: [{ xyz: [0, 0, 0] }, { xyz: [1, 1, 1] }] }] });
    check('the same name on a model: the same tag, placed on both', await until(async () => {
      const v = await tagNamed('made-up valve');
      return !!v && v.placements?.length === 2 && sorted(v.refIds) === sorted([D, M])
        && JSON.stringify(v.placements.find((p: any) => p.refType === 'model')?.polygon3d) === JSON.stringify([{ xyz: [0, 0, 0] }, { xyz: [1, 1, 1] }]);
    }));
    check('… and no second tag', (await assetTags()).length === 2);
    await labels.set(dPath, { label: [{ id: 'L1', title: 'Made-up Valve', point: { x: 11, y: 20 } }, { id: 'L2', title: 'Made-up Pump, renamed', area: { x: 1, y: 2, w: 3, h: 4 } }] });
    check('a label moved: its placement follows; the only label of its tag renamed: the tag is renamed', await until(async () => {
      const v = await tagNamed('made-up valve');
      return v?.placements?.find((p: any) => p.refType === 'drawing')?.point?.x === 11 && !!(await tagNamed('made-up pump, renamed')) && !(await tagNamed('made-up pump'));
    }));
    await labels.set(dPath, { label: [{ id: 'L1', title: 'Made-up Valve', point: { x: 11, y: 20 } }] });
    check('a label removed: its placement goes, the tag stays', await until(async () => {
      const pump = await tagNamed('made-up pump, renamed'); return !!pump && (pump.placements || []).length === 0 && (pump.refIds || []).length === 0;
    }));
    // a tag placed by hand on a plant layout (in layout metres): a placement like a drawing's
    const LAY = `${run}-layout`, lPath = `plant_layouts/${LAY}/annotations/labels`;
    await put('plant_layouts', LAY, { assetId: A, layoutPath: `plant-layouts/${LAY}/made-up.json`, status: 'confirmed', version: 1 });
    await labels.set(lPath, { label: [{ id: 'L9', title: 'Made-up Inverter', point: { x: 700012.5, y: 6600003.25 }, area: { x: 700010, y: 6600001, w: 5, h: 4.5 } }] });
    check('a tag placed by hand on the plant layout: its tag, placed in layout metres', await until(async () => {
      const t = await tagNamed('made-up inverter'), p = t?.placements?.[0];
      return p?.refType === 'layout' && p.refId === LAY && p.point?.x === 700012.5 && p.area?.h === 4.5 && sorted(t?.refIds) === LAY;
    }));
    await labels.remove(lPath);
    check('… taken off it: the placement goes, the tag stays', await until(async () => ((await tagNamed('made-up inverter'))?.placements || []).length === 0));
    const valve = (await tagNamed('made-up valve'))!;

    // images, snapshots, videos and frames: an evidence record each
    await put('images', IMG, { projectId: P, assetId: A, fileName: 'IMG_0001 (made-up).jpg', folderPath: 'flight-1', fileUrl: 'https://made-up.example/1.jpg',
      thumbFileUrl: 'https://made-up.example/1t.jpg', initialTagIds: [], deleted: false,
      metaData: { DateTimeOriginal: '2023:05:01 10:00:00', GPSLatitude: '52 deg 30\' 0.00" N', GPSLongitude: 1.25, GPSLongitudeRef: 'W', Make: 'Made-up Drone', Model: 'D-2' } });
    check('an image: its evidence, with EXIF time, place and camera, and the inspection\'s scope', await until(async () => {
      const e = await ev('images', IMG);
      return e?.kind === 'image' && e.assetId === A && e.domain === `${run}.example` && e.companyId === `${run}-co` && e.inspectionDate === '2026-01-15'
        && e.title === 'IMG_0001 (made-up).jpg' && e.folderPath === 'flight-1' && e.thumbUrl === 'https://made-up.example/1t.jpg'
        && iso(e.capturedAt) === '2023-05-01T10:00:00.000Z' && e.geo?.lat === 52.5 && e.geo?.lng === -1.25 && e.device?.model === 'D-2' && e.origin === 'upload'
        && e.source?.id === IMG && e.parentId === null && e.findingCount === 0;
    }) || (console.log('    (evidence:', JSON.stringify(await ev('images', IMG)), ')'), false));
    await put('images', SNAP, { projectId: P, assetId: A, fileName: 'snapshot (made-up).jpg', parentImgId: IMG, snapshotArea: { x: 1, y: 2, w: 30, h: 40 }, initialTagIds: [valve.id], deleted: false });
    check('a snapshot: taken from its image, where, starting at the tags chosen, the inspection\'s camera', await until(async () => {
      const e = await ev('images', SNAP);
      return e?.kind === 'snapshot' && e.parentId === `images_${IMG}` && e.area?.w === 30 && sorted(e.tagIds) === valve.id && sorted(e.manualTagIds) === valve.id
        && e.device?.model === 'MU-1' && !!iso(e.capturedAt);
    }));
    await put('videos', VID, { projectId: P, assetId: A, fileName: 'dive (made-up).mp4', posterImage: 'https://made-up.example/poster.jpg', deleted: false });
    await put('images', FRAME, { projectId: P, assetId: A, fileName: 'frame 12s (made-up).jpg', videoId: VID, frame: 12, deleted: false });
    check('a video and a frame of it', await until(async () => {
      const v = await ev('videos', VID), f = await ev('images', FRAME);
      return v?.kind === 'video' && v.thumbUrl === 'https://made-up.example/poster.jpg' && f?.kind === 'frame' && f.parentId === `videos_${VID}` && f.frameTime === 12;
    }));

    // linked to a label: tags
    await db.update('evidence', `images_${IMG}`, () => ({ reviewStatus: 'reviewed', scale: { mmPerPx: 1.5 } }));
    await put('link-images', LINK, { assetId: A, projectId: P, modelId: D, L1: { images: [IMG], videos: [VID] } });
    check('an image and a video linked to a label: at its tag', await until(async () =>
      sorted((await ev('images', IMG))?.tagIds) === valve.id && sorted((await ev('videos', VID))?.tagIds) === valve.id));
    await db.update('images', IMG, () => ({ fileName: 'IMG_0001 renamed (made-up).jpg' }));
    check('the image changed: its evidence follows, keeping people\'s choices and the links', await until(async () => {
      const e = await ev('images', IMG);
      return e?.title === 'IMG_0001 renamed (made-up).jpg' && e.reviewStatus === 'reviewed' && e.scale?.mmPerPx === 1.5 && sorted(e.tagIds) === valve.id;
    }));
    for (let i = 1; i <= 4; i++) { await db.update('images', IMG, () => ({ fileName: `IMG_0001 v${i} (made-up).jpg` })); }
    check('changed quickly: ends as the image is', await until(async () => (await ev('images', IMG))?.title === 'IMG_0001 v4 (made-up).jpg', 30000));
    await db.update('link-images' as any, LINK, () => ({ L1: { images: [], videos: [VID] } }));
    check('the image unlinked: it leaves the tag, the video stays', await until(async () =>
      sorted((await ev('images', IMG))?.tagIds) === '' && sorted((await ev('videos', VID))?.tagIds) === valve.id));

    // the annotation: narration and how many findings
    await put(K('annotations'), ANN, { imageId: IMG, projectId: P, narration: ' Made-up narration ', narrationModifiedBy: { displayName: 'Made-up Owner' },
      polygons: [{ tag: 'Crack' }, { tag: 'Corrosion' }, { tag: 'context' }] });
    check('an annotation: the image\'s narration and finding count', await until(async () => {
      const e = await ev('images', IMG); return e?.narration?.text === 'Made-up narration' && e.narration.byName === 'Made-up Owner' && e.findingCount === 2;
    }));
    await db.update(K('annotations'), ANN, () => ({ narration: '', polygons: [{ tag: 'Crack' }] }));
    check('… which follow it', await until(async () => { const e = await ev('images', IMG); return e?.narration === null && e.findingCount === 1; }));
    await db.update('images', IMG, () => ({ fileName: 'IMG_0001 v5 (made-up).jpg' }));
    check('the image changed again: narration and count kept', await until(async () => {
      const e = await ev('images', IMG); return e?.title === 'IMG_0001 v5 (made-up).jpg' && e.findingCount === 1;
    }));

    // removed
    await db.update('images', SNAP, () => ({ deleted: true }));
    await db.remove('videos', VID);
    check('a snapshot deleted and a video removed: their evidence goes', await until(async () => !(await ev('images', SNAP)) && !(await ev('videos', VID))));
    await db.remove('models', M);
    check('a model removed: its placements go from the tag', await until(async () => {
      const v = await tagNamed('made-up valve'); return v?.placements?.length === 1 && sorted(v.refIds) === D;
    }));
    await db.remove('technical-drawing', D);
    check('the drawing removed too: the tag has no placements', await until(async () => ((await tagNamed('made-up valve'))?.placements || []).length === 0));
  } finally {
    await labels.remove(dPath).catch(() => null);
    await labels.remove(mPath).catch(() => null);
    for (const [kind, id] of made.reverse()) { await db.remove(kind, id).catch(() => null); }
    await new Promise(r => setTimeout(r, 1500));
    for (const t of await assetTags().catch(() => [])) { await db.remove('asset_tags', t.id).catch(() => null); }
    for (const e of await db.list('evidence', { projectId: P }).catch(() => [])) { await db.remove('evidence', e.id).catch(() => null); }
    for (const f of await db.list('findings', { projectId: P }).catch(() => [])) { await db.remove('findings', f.id).catch(() => null); }
    for (const kind of ['audit', 'summaries']) {
      for (const a of await db.list(K(kind), { projectId: P }).catch(() => [])) { await db.remove(K(kind), a.id).catch(() => null); }
    }
  }
}

/** Asset summaries, profile proposals and findings by PV module (summaries.ts, proposals.ts, plantmodules.ts), the same
 *  whichever way the handlers run. `upload` puts a made-up layout file into storage (the local emulator). */
export async function summariesConformance(store: Store, check: Check, upload: (path: string, data: any) => Promise<() => Promise<void>>): Promise<void> {
  const run = `sum${Date.now().toString(36)}`;
  const db = store.records;
  const K = (k: string) => k as any;
  const A = `${run}-asset`, P1 = `${run}-p1`, P2 = `${run}-p2`, F1 = `${run}-f1`, F2 = `${run}-f2`, DOM = `${run}.example`;
  const made: [any, string][] = [];
  const put = async (kind: any, id: string, data: any) => { await db.create(kind, id, data); made.push([kind, id]); };
  const summary = async () => (await store.asset(A))?.summary;
  let dropFile: (() => Promise<void>) | null = null;
  try {
    // ---- summaries
    await put('assets', A, { name: 'Made-up asset', domain: DOM, inspectionIntervalMonths: 6 });
    await put('projects', P1, { name: 'Made-up visual', assetId: A, domain: DOM, inspectionDate: '2026-01-10', projectType: 'visual' });
    await put('projects', P2, { name: 'Made-up thermal', assetId: A, domain: DOM, inspectionDate: '2026-03-01', projectType: 'thermal' });
    await put('findings', F1, { assetId: A, projectId: P1, defectClass: 'Crack', severity: 3, manualTagIds: [], excludedTagIds: [], assetTagIds: [] });
    await put('findings', F2, { assetId: A, projectId: P2, defectClass: 'Hotspot', severity: 2, condition: 'minor', manualTagIds: [], excludedTagIds: [], assetTagIds: [] });
    check('summary: both inspections, the latest of each type, worst condition, next due from the interval', await until(async () => {
      const s = await summary();
      return s?.inspections === 2 && s.lastInspectionId === P2 && s.nextDue === '2026-09-01' && s.latest?.severe === 1 && s.latest.minor === 1
        && s.latest.total === 2 && s.condition === 'severe' && s.trend?.length === 2 && sorted(s.latestIds) === sorted([P1, P2]);
    }));
    await db.update('assets', A, () => ({ inspectionIntervalMonths: 12 }));
    check('the interval changed: next due follows', await until(async () => (await summary())?.nextDue === '2027-03-01'));
    await db.update('findings', F1, () => ({ duplicateOf: F2 }));
    check('a finding becomes another view of a defect: not counted again', await until(async () => {
      const s = await summary(); return s?.condition === 'minor' && s.latest?.severe === 0;
    }) || (console.log('    (summary:', JSON.stringify(await summary()), 'f1:', JSON.stringify(await db.get('findings', F1)), ')'), false));
    await db.update('projects', P2, () => ({ deleted: true }));
    // once the jobs from the change before have run (the summary stays the same for 5 s)
    let was = '';
    for (let i = 0; i < 20; i++) {
      const a = JSON.stringify((await summary())?.updatedAt); await new Promise(r => setTimeout(r, 5000));
      if (JSON.stringify((await summary())?.updatedAt) === a) { was = a; break; }
    }
    const sBefore = await summary();
    await recomputeAssetSummary(store, A);
    const sAfter = await summary();
    check('worked out again with nothing changed: not written again', JSON.stringify(sAfter?.updatedAt) === was
      || (console.log('    (before:', JSON.stringify(sBefore), '\n     after:', JSON.stringify(sAfter), ')'), false));
    check('an inspection deleted: left out', await until(async () => {
      const s = await summary(); return s?.inspections === 1 && s.lastInspectionId === P1 && s.nextDue === '2027-01-10';
    }));

    // ---- proposals
    const PROF = `${DOM}__made-up__v1`, CLS = `${run}-classes`;
    const minor = [{ level: 1, title: 'Minor', action: '' }];
    await put('asset_profiles', PROF, { domain: DOM, key: 'made-up', version: 1, status: 'active', changePolicy: 'proposals',
      defectClasses: [{ key: 'crack', name: 'Crack', description: '', methods: ['visual'], levels: minor }] });
    await db.update('projects', P1, () => ({ profile: { key: 'made-up', version: 1 } }));
    const crack = { id: 'c1', tag: 'Crack', profileClassKey: 'crack', methods: ['visual'], levels: minor, status: 'active', description: '' };
    await put('tags', CLS, { projectId: P1, tags: [crack] });
    const proposal = (tag: string) => db.get('profile_proposals', `${P1}__${tag}`);
    await db.update('tags', CLS, () => ({ tags: [{ ...crack, description: 'Made-up change' }] }));
    check('a profile class changed in the inspection: proposed as a change', await until(async () => {
      const p = await proposal('c1'); return p?.kind === 'change' && p.status === 'open' && sorted(p.changes) === 'description' && p.classKey === 'crack';
    }));
    await db.update('tags', CLS, cur => ({ tags: [...cur.tags, { id: 'c2', tag: 'Made-up new class', methods: ['visual'], levels: minor, status: 'active' },
      { id: 'c3', tag: 'Made-up local class', methods: ['visual'], levels: minor, status: 'active', local: true, localReason: 'made-up reason', rollsUpTo: 'crack' }] }));
    check('a new class: proposed to add; a class kept to the inspection: listed for reviewers', await until(async () => {
      const p = await proposal('c2'), l = await db.get('inspection_classes', `${P1}__c3`);
      return p?.kind === 'add' && p.status === 'open' && l?.reason === 'made-up reason' && l.rollsUpTo === 'crack';
    }));
    // another class changed: the open proposal is left as it is (its levels read back with their keys sorted are no change)
    const at = JSON.stringify((await proposal('c2'))?.proposedAt);
    await db.update('tags', CLS, cur => ({ tags: cur.tags.map((t: any) => t.id === 'c3' ? { ...t, localReason: 'made-up reason, reworded' } : t) }));
    await until(async () => (await db.get('inspection_classes', `${P1}__c3`))?.reason === 'made-up reason, reworded');
    await new Promise(r => setTimeout(r, 1500));
    check('another class changed: an open proposal left as it is', JSON.stringify((await proposal('c2'))?.proposedAt) === at && (await proposal('c2'))?.status === 'open');
    await db.update('tags', CLS, cur => ({ tags: cur.tags.map((t: any) => t.id === 'c1' ? crack : t) }));
    check('the change undone: its proposal withdrawn', await until(async () => (await proposal('c1'))?.status === 'withdrawn'));
    await db.update('profile_proposals', `${P1}__c2`, () => ({ status: 'rejected', rollsUpTo: 'crack', decisionNote: 'made-up note' }));
    check('a proposal rejected: the class is kept to the inspection, under the class chosen', await until(async () => {
      const c = ((await db.get('tags', CLS))?.tags || []).find((t: any) => t.id === 'c2');
      return c?.local === true && c.rollsUpTo === 'crack' && /made-up note/.test(c.localReason || '') && !!(await db.get('inspection_classes', `${P1}__c2`));
    }));
    check('… and stays decided', (await proposal('c2'))?.status === 'rejected');

    // ---- findings by PV module
    const LAY = `${run}-layout`, IMG = `${run}-img`, G1 = `${run}-g1`, G2 = `${run}-g2`, G3 = `${run}-g3`;
    const path = `plant-layouts/${LAY}/made-up-layout-v1.json`;
    dropFile = await upload(path, { origin: [0, 0], angle: 0, moduleSize: [1, 2], stations: [{ key: 'S1', name: 'Made-up station' }],
      rows: [['MU-T1', 0]], modules: [['MU-A', 0, 0, 5, 5, -1], ['MU-B', 0, 1, 8, 5, -1]] });
    await put('plant_layouts', LAY, { assetId: A, layoutPath: path, version: 1, status: 'confirmed' });
    const layout = (x: number) => ({ layoutId: LAY, version: 1, method: 'snapped', x, y: 5, heading: 0, gsd: 0.01, w: 1000, h: 1000, confidence: 'high' });
    await put('images', IMG, { projectId: P1, assetId: A, fileName: 'IMG_PV (made-up).jpg', mediumFileSize: { width: 1000, height: 1000 }, layout: layout(5), deleted: false });
    const box = (u: number, v: number) => ({ shape: 'rectangle', points: [u - 10, v - 10, u + 10, v - 10, u + 10, v + 10, u - 10, v + 10] });
    const f = (id: string) => db.get('findings', id);
    const base = { assetId: A, projectId: P1, imageId: IMG, kind: 'thermal', defectClass: 'Hotspot', severity: 1, manualTagIds: [], excludedTagIds: [], assetTagIds: [] };
    await put('findings', G1, { ...base, geometry: box(500, 500) });
    await put('findings', G2, { ...base, geometry: box(530, 520) });
    await put('findings', G3, { ...base, geometry: box(100, 100) });
    check('findings on a placed image: named by the module under them, or off the panels', await until(async () => {
      const [a, b, c] = await Promise.all([f(G1), f(G2), f(G3)]);
      return a?.module?.id === 'MU-A' && a.module.station === 'Made-up station' && a.module.row === 'MU-T1' && a.module.placement === 'high'
        && b?.module?.id === 'MU-A' && c?.module?.outside === true;
    }) || (console.log('    (modules:', JSON.stringify([(await f(G1))?.module, (await f(G3))?.module]), ')'), false));
    check('two of one class on one module: one defect, the view nearest the centre the main one', await until(async () => {
      const [a, b] = await Promise.all([f(G1), f(G2)]); return a?.duplicateOf === null && a.views === 2 && b?.duplicateOf === G1 && b.views === 2;
    }));
    await db.update('images', IMG, () => ({ layout: layout(8) }));
    check('the image placed again: its findings move to the module now under them', await until(async () =>
      (await f(G1))?.module?.id === 'MU-B' && (await f(G2))?.module?.id === 'MU-B'));
    check('… still one defect', await until(async () => (await f(G2))?.duplicateOf === G1));
    // an area drawn by hand on the layout (a block): the findings on the modules inside it are at it
    const AREA = `${run}-area`;
    await put('asset_tags', AREA, { assetId: A, name: 'Made-up block', kind: 'component', source: 'manual',
      placements: [{ refType: 'layout', refId: LAY, labelId: 'LA', point: { x: 8, y: 5 }, area: { x: 7, y: 3, w: 2, h: 4 } }], refIds: [LAY] });
    check('an area drawn on the layout: the findings on its modules are at it', await until(async () => {
      const b = await f(G2); return JSON.stringify(b?.module?.areas) === JSON.stringify([AREA]) && (b?.assetTagIds || []).includes(AREA);
    }, 30000));
    await db.update('asset_tags', AREA, cur => ({ placements: cur.placements.map((p: any) => ({ ...p, area: { x: 20, y: 3, w: 2, h: 4 } })) }));
    check('… moved off them: they are no longer', await until(async () => {
      const b = await f(G2); return (b?.module?.areas || []).length === 0 && !(b?.assetTagIds || []).includes(AREA);
    }, 30000));
    await db.update('asset_tags', AREA, cur => ({ placements: cur.placements.map((p: any) => ({ ...p, area: { x: 7, y: 3, w: 2, h: 4 } })) }));
    await until(async () => ((await f(G2))?.assetTagIds || []).includes(AREA), 30000);
    await db.remove('asset_tags', AREA);
    check('… the area removed: they are no longer at it', await until(async () => !((await f(G2))?.assetTagIds || []).includes(AREA), 30000));
    await db.update('findings', G1, () => ({ geometry: box(100, 100) }));
    check('a finding redrawn off the panels: it leaves the defect, the other is the main view again', await until(async () => {
      const [a, b] = await Promise.all([f(G1), f(G2)]); return a?.module?.outside === true && b?.duplicateOf === null && b.views === 1;
    }));
  } finally {
    for (const kind of ['findings', 'profile_proposals', 'inspection_classes', 'audit', 'summaries']) {
      for (const pid of [P1, P2]) { for (const x of await db.list(K(kind), { projectId: pid }).catch(() => [])) { await db.remove(K(kind), x.id).catch(() => null); } }
    }
    for (const [kind, id] of made.reverse()) { await db.remove(kind, id).catch(() => null); }
    for (const e of await db.list('evidence', { projectId: P1 }).catch(() => [])) { await db.remove('evidence', e.id).catch(() => null); }
    if (dropFile) { await dropFile().catch(() => null); }
  }
}

/** The thermal scan when a temperature map is made or remade (thermal.ts), the same whichever way the handler runs. */
export async function thermalConformance(store: Store, check: Check, upload: (path: string, data: any) => Promise<() => Promise<void>>): Promise<void> {
  const run = `thm${Date.now().toString(36)}`;
  const db = store.records;
  const K = (k: string) => k as any;
  const A = `${run}-asset`, P = `${run}-proj`, IMG = `${run}-img`, LAY = `${run}-layout`, DOM = `${run}.example`;
  const made: [any, string][] = [];
  const put = async (kind: any, id: string, data: any) => { await db.create(kind, id, data); made.push([kind, id]); };
  const drops: (() => Promise<void>)[] = [];
  // a made-up 20 x 20 map at 20 °C, a 3 x 3 block at 60 °C with its top left at (x, y)
  const map = async (name: string, x: number, y: number) => {
    const a = new Int16Array(400).fill(2000);
    for (let j = y; j < y + 3; j++) { for (let i = x; i < x + 3; i++) { a[j * 20 + i] = 6000; } }
    const path = `thermal/${run}-${name}.i16`;
    drops.push(await upload(path, Buffer.from(a.buffer)));
    return path;
  };
  const thermal = (mapPath: string) => ({ mapPath, width: 20, height: 20, min: 20, max: 60, median: 20, at: new Date() });
  const scanFindings = async () => (await db.list('findings', { imageId: IMG })).filter(f => f.kind === 'thermal');
  try {
    await put('assets', A, { name: 'Made-up asset', domain: DOM });
    await put('projects', P, { name: 'Made-up thermal', assetId: A, domain: DOM, projectType: 'thermal', settings: { thermal: { maxTemp: 40 } } });
    await put('images', IMG, { projectId: P, assetId: A, fileName: 'IR_0001 (made-up).jpg', mediumFileSize: { width: 200, height: 200 }, deleted: false,
                               thermal: thermal(await map('a', 5, 5)) });
    check('a temperature map made: its hotspot filed, with its temperatures, as a Hotspot to confirm', await until(async () => {
      const [f] = await scanFindings(), im = await db.get('images', IMG);
      return !!f && f.origin === 'thermal-scan' && f.defectClass === 'Hotspot' && f.severity === 3 && f.thermal?.max === 60 && f.thermal.deltaT === 40
        && JSON.stringify(f.geometry?.points) === JSON.stringify([50, 50, 80, 50, 80, 80, 50, 80]) && f.thermal.limit?.source === 'inspection normal range'
        && im?.thermal?.scan?.found === 1 && im.thermal.mapPath && (await scanFindings()).length === 1;
    }, 60000) || (console.log('    (findings:', JSON.stringify((await scanFindings()).map(f => [f.defectClass, f.severity, f.geometry?.points, f.thermal])),
                              'scan:', JSON.stringify((await db.get('images', IMG))?.thermal?.scan), ')'), false));
    check('… and the Hotspot class added to the inspection', ((await db.list('tags', { projectId: P }))[0]?.tags || []).some((t: any) => t.tag === 'Hotspot'));
    const first = (await scanFindings())[0]?.id;
    await db.update('images', IMG, cur => ({ thermal: { ...thermal(cur.thermal.mapPath), mapPath: cur.thermal.mapPath } }));
    const moved = await map('b', 12, 12);
    await db.update('images', IMG, () => ({ thermal: thermal(moved) }));
    check('the map remade: the scan\'s unconfirmed finding replaced by the new one', await until(async () => {
      const list = await scanFindings();
      return list.length === 1 && list[0].id !== first && JSON.stringify(list[0].geometry?.points) === JSON.stringify([120, 120, 150, 120, 150, 150, 120, 150]);
    }, 60000) || (console.log('    (findings:', JSON.stringify((await scanFindings()).map(f => [f.id === first, f.origin, f.reviewStatus, f.rev, f.geometry?.points])),
                              'scan:', JSON.stringify((await db.get('images', IMG))?.thermal?.scan), ')'), false));
    const kept = (await scanFindings())[0]?.id;
    await db.update('findings', kept, () => ({ reviewStatus: 'reviewed' }));
    await db.update('images', IMG, () => ({ thermal: thermal(moved) }));
    await until(async () => { const s = (await db.get('images', IMG))?.thermal?.scan; return !!s && s.found === 0; }, 60000);
    check('remade again: a reviewed finding stays, and its spot isn\'t filed twice', (await scanFindings()).map(f => f.id).join() === kept);

    await put('plant_layouts', LAY, { assetId: A, layoutPath: `plant-layouts/${LAY}/none.json`, version: 1, status: 'confirmed' });
    await db.update('images', IMG, () => ({ thermal: thermal(moved) }));
    check('on an asset with a plant layout: waits to be placed, then scanned on its modules', await until(async () => {
      const s = (await db.get('images', IMG))?.thermal?.scan; return s?.pending === true && s.method === 'layout';
    }, 60000));
  } finally {
    for (const f of await db.list('findings', { projectId: P }).catch(() => [])) { await db.remove('findings', f.id).catch(() => null); }
    await new Promise(r => setTimeout(r, 1500));
    for (const kind of ['tags', 'annotations', 'audit', 'summaries', 'evidence']) {
      for (const x of await db.list(K(kind), { projectId: P }).catch(() => [])) { await db.remove(K(kind), x.id).catch(() => null); }
    }
    for (const [kind, id] of made.reverse()) { await db.remove(kind, id).catch(() => null); }
    for (const d of drops) { await d().catch(() => null); }
  }
}

/** Usage counters and the clean-up after a 3D model is deleted (counters.ts), the same whichever way they run. */
export async function countersConformance(store: Store, check: Check, labels: Labels): Promise<void> {
  const run = `cnt${Date.now().toString(36)}`;
  const db = store.records;
  const K = (k: string) => k as any;
  const DOM = `${run}.example`, U = `${run}-user`, A = `${run}-asset`, P = `${run}-proj`, X = `${run}-invite`, M = `${run}-model`;
  const made: [any, string][] = [];
  const put = async (kind: any, id: string, data: any) => { await db.create(kind, id, data); made.push([kind, id]); };
  const counts = () => db.get(K('domain-users'), DOM);
  const mPath = labelsPath('model', M);
  try {
    await put(K('domain-users'), DOM, { usedStorage: 0, projects: 0, assets: 0, invitedUsers: 0 });
    await put(K('users'), U, { displayName: 'Made-up Owner', email: `${U}@made-up.example`, domain: DOM });
    await put('assets', A, { name: 'Made-up asset', domain: DOM });
    await put('projects', P, { name: 'Made-up inspection', assetId: A, domain: DOM });
    await put(K('prospective_members'), X, { email: `${run}-new@made-up.example`, invited_by: U });
    check('an asset, an inspection and an invitation: the organisation\'s counts go up by one each', await until(async () => {
      const c = await counts(); return c?.assets === 1 && c.projects === 1 && c.invitedUsers === 1;
    }));
    const asset = await db.get('assets', A);
    await countAsset.run(store, { kind: 'assets', id: A, before: null, after: asset });
    await new Promise(r => setTimeout(r, 1000));
    check('the same asset counted again (a repeated run): still one', (await counts())?.assets === 1);
    await put('assets', `${A}-2`, { name: 'Made-up asset 2', domain: `${run}-nocounts.example` });
    check('an organisation without a counts record: nothing counted, nothing broken', await until(async () => (await counts())?.assets === 1));

    await put('models', M, { assetId: A, name: 'Made-up model' });
    await labels.set(mPath, { label: [{ id: 'L1', title: 'Made-up label', point3d: [0, 0, 0] }] });
    await db.update('projects', P, () => ({ isAligned: true, modelOptions: { rotation: [1, 0, 0], scale: 2, translate: [0, 0, 1], camera: 'kept' } }));
    await db.remove('models', M);
    check('a model deleted: its labels go, and the inspections lose their alignment to it', await until(async () => {
      const p = await db.get('projects', P);
      return !(await store.labels(mPath)) && !p?.isAligned && JSON.stringify(p?.modelOptions) === JSON.stringify({ camera: 'kept' });
    }));
  } finally {
    await labels.remove(mPath).catch(() => null);
    for (const id of [`assets_${A}`, `assets_${A}-2`, `projects_${P}`, `prospective_members_${X}`]) { await db.remove(K('counted'), id).catch(() => null); }
    for (const [kind, id] of made.reverse()) { await db.remove(kind, id).catch(() => null); }
    for (const kind of ['audit', 'summaries', 'tags']) {
      for (const x of await db.list(K(kind), { projectId: P }).catch(() => [])) { await db.remove(K(kind), x.id).catch(() => null); }
    }
  }
}

/** The due list by email (reminders.ts), the same on either store. */
export async function remindersConformance(store: Store, check: Check): Promise<void> {
  const run = `rem${Date.now().toString(36)}`;
  const db = store.records;
  const K = (k: string) => k as any;
  const ORG = `${run}.example`, TO = `${run}-owner@made-up.example`;
  const day = (d: number) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
  const made: [any, string][] = [];
  const put = async (kind: any, id: string, data: any) => { await db.create(kind, id, data); made.push([kind, id]); };
  try {
    await put('organisations', ORG, { name: 'Made-up Org', roles: {}, people: {} });
    await put('assets', `${run}-late`, { assetName: 'Made-up late asset', domain: ORG, summary: { nextDue: day(-5) } });
    await put('assets', `${run}-soon`, { assetName: 'Made-up soon asset', domain: ORG, summary: { nextDue: day(10) } });
    await put('assets', `${run}-later`, { assetName: 'Made-up later asset', domain: ORG, summary: { nextDue: day(90) } });
    const n = await sendDueEmail(store, ORG, [TO]);
    const mail = (await db.list(K('mail'), { to: { $contains: TO } }))[0];
    check(`the due list: overdue first, soon due, not later (${n}; ${mail?.message?.subject})`, n === 2 && /1 overdue, 1 due within 30 days/.test(mail?.message?.subject || '')
      && (mail?.message?.html || '').indexOf('Made-up late asset') < (mail?.message?.html || '').indexOf('Made-up soon asset') && !(mail?.message?.html || '').includes('later asset'));
  } finally {
    for (const m of await db.list(K('mail'), { to: { $contains: TO } }).catch(() => [])) { await db.remove(K('mail'), m.id).catch(() => null); }
    for (const [kind, id] of made.reverse()) { await db.remove(kind, id).catch(() => null); }
    for (const id of [`assets_${run}-late`, `assets_${run}-soon`, `assets_${run}-later`]) { await db.remove(K('counted'), id).catch(() => null); }
  }
}

async function main() {
  const only = process.env.GROUPS ? process.env.GROUPS.split(',') : null;   // e.g. GROUPS=evidence (tags, activity, findings, evidence, summaries, thermal, counters, reminders)
  const want = (g: string) => !only || only.includes(g);
  let failed = 0, total = 0;
  // a made-up file in the S3 store, read back through api/files.ts; removed afterwards
  const upload = async (path: string, data: any) => {
    await writeFile(path, Buffer.isBuffer(data) ? data : JSON.stringify(data), 'application/octet-stream');
    return () => removeFile(path);
  };
  const pgLabels = (store: Store): Labels => ({
    set: (path, data) => store.records.transaction(async tx => { tx.set('labels' as any, path, data); }),
    remove: path => store.records.remove('labels' as any, path),
  });
  const check: Check = (what, ok) => { total++; if (!ok) { failed++; } console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${what}`); };
  const url = String(process.env.DATABASE_URL);
  const store = await pgStore(url);
  const worker = await startWorker(url, store);            // the job queue runs them
  // what earlier runs left (their clean-up after their worker stopped) is worked through first
  await until(async () => (await worker.pending()) === 0, 120000);
  try {
    if (want('tags')) await jobsConformance(store, check);
    if (want('activity')) await activityConformance(store, check, path => store.records.remove('datasets' as any, path));
    if (want('findings')) await findingsConformance(store, check);
    if (want('evidence')) await evidenceConformance(store, check, pgLabels(store));
    if (want('summaries')) await summariesConformance(store, check, upload);
    if (want('thermal')) await thermalConformance(store, check, upload);
    if (want('counters')) await countersConformance(store, check, pgLabels(store));
    if (want('reminders')) await remindersConformance(store, check);
  } finally { await worker.stop(); await store.close(); }
  console.log(`\n${total - failed}/${total} checks passed\nRESULT: ${failed ? 'FAIL' : 'PASS'}`);
  process.exit(failed ? 1 : 0);
}
if (require.main === module) { main().catch(e => { console.error(e); process.exit(1); }); }
