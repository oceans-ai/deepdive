/**
 * Live updates over a WebSocket (/v1/live): one connection per browser tab carries every subscription the page needs
 * (an HTTP stream per list would soon reach the browser's six connections per server, shared by all tabs, and hold up
 * the other API calls). The browser follows records through the API instead of listening to the database itself.
 *
 * Messages are JSON. From the browser:
 *   {op: 'auth', token}               first, within 10 s (the sign-in; browsers can't set headers on a WebSocket);
 *                                     again before the token expires (the connection is closed at its expiry: 4001)
 *   {op: 'sub', id, topic}            follow a topic (id: the page's own name for it)
 *   {op: 'unsub', id}
 * From the server:
 *   {op: 'ready', uid}
 *   {op: 'change', id, kind, reset, upsert, remove}   a set: reset (all of it; empty when the caller may not see it),
 *                                                     else records added or changed (upsert) and removed (ids)
 *   {op: 'denied', id, message}       the topic can't be seen (any more); it stops
 *   {op: 'error', id?, message}       a bad request, or the database stopped sending
 *
 * Topics and who may (as the security rules let the browser read them; checked on `sub` and every minute after):
 *   {type: 'inspection', projectId, kinds}   kinds as below; a kind the caller may not see is sent empty
 *     findings, evidence, assetTags   the asset's people        inspection, datasets, classes, comments, views,
 *     orgViews                        the organisation's staff  images, prospective (invitations), documents,
 *                                                               dailyReports, dailyTemplates, reports, templates (report
 *                                                               templates), initials (report covers), measurements, videos,
 *                                                               annotations, imageGroups, relations, timelines, unprocessed,
 *                                                               similarity, summary
 *                                                               (the inspection's people)
 *   {type: 'record', kind: 'images' | 'videos' | 'evidence' | 'projects' | 'assets', id}   one record (kind = the record's kind);
 *     {type: 'record', kind: 'drawingLabels' | 'modelLabels', id}: a drawing's or model's labels; 'imageAnnotations': an image's
 *     assets: its people
 *     images, videos, projects: its inspection's people; evidence: its asset's people
 *   {type: 'asset', assetId, kind, parentId?, imageId?, tagId?, defectId?}   the asset's people
 *     plantLayouts   its plant layouts     children   evidence made from an item (parentId: snapshots, frames)
 *     imageFindings  the findings on an image (imageId)      assetTags, findings, models   all of the asset's
 *     tagEvidence    evidence at a tag (tagId)               defectFindings   a defect's findings over time (defectId)
 *     drawings       its drawings, each with its labels (the tags placed on it) as `labels`
 *   {type: 'org', orgId, kind, key?, projectId?}
 *     profiles   its asset class profiles, every version (its people)
 *     openProposals, profileProposals (key), inspectionProposals (projectId), inspectionClasses (key)   its staff
 *     invites    its pending invitations   (its owners and admins)
 *   {type: 'mine', kind}   memberships (the organisations the caller is in); myInvites (pending, to their sign-in email);
 *     user (their own profile); notifications (theirs, not deleted); tasks (their work in the queue)
 *   {type: 'scoped', kind}   the lists of things the caller can see (the dashboard's): projects (inspections), assets,
 *     sites, companies, campaigns; each made of the records listing the caller, every record of organisations where
 *     they are staff, and their clients' where they are a client (as BackendService.scopedList did), merged by id,
 *     and made again when their organisations change
 *   {type: 'global', kind, id?}   Oceans AI's reference data, for anyone signed in: profileLibrary, thermalRuleSets,
 *     configuration (one record: id); an organisation's allowance (domainControl) and usage (domainUsage) (id)
 * Records are in wireJson form (times, places and references tagged).
 *
 * Served by the API server (server.ts).
 */
import * as http from 'http';
import { WebSocket, WebSocketServer } from 'ws';
import { can, canReadAsset, canReadProject, forget, isManagerOf, isStaffIn, onGrants, ownerOf, roleIn, Target } from '../access';
import { current } from '../identity/permissions';
import { Change, Store } from './store';
import { wireJson } from './http';
import { noteHistoryView } from './guards';
import { sealedReader } from './seals';
import { findingFilter } from './client-view';
import { withLinks } from './links';
import { verifySignIn } from '../sign-in';
import { clientIp, ipRefusal } from '../ip-allow';
import { refusal } from './security';

type Follow = (onChange: (c: Change) => void, onError: (e: any) => void) => () => void;
/** What a topic is made of: its sets (kinds) and, for each, whether the caller may see it now. null: not at all. */
interface Plan { kinds: string[]; check(): Promise<Record<string, boolean> | null>; follow(kind: string): Follow | null; }

const MAX_SUBS = 50;
const AUTH_WAIT_MS = 10000, RECHECK_MS = 30000,   // access taken away bites within 30 s (security review T10)
      PING_MS = 25000;
const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/');

function planOf(store: Store, topic: any, uid: string, email: string): Plan | string {
  const db = store.records;
  if (topic?.type === 'inspection') {
    const projectId = topic.projectId;
    if (!okId(projectId)) { return 'Say which inspection (projectId)'; }
    let project: any = null;
    const seen = async () => {
      project = await store.project(projectId);
      if (!project) { return null; }
      const [asset, inspection, staff] = await Promise.all([
        project.assetId ? store.asset(project.assetId).then(a => canReadAsset(a, uid)) : Promise.resolve(false),
        canReadProject(project, uid), project.domain ? isStaffIn(project.domain, uid) : Promise.resolve(false)]);
      if (inspection) { noteHistoryView(store, uid, project).catch(() => null); }   // an engaged vendor's history view, recorded
      return asset || inspection ? { asset, inspection, staff } : null;
    };
    const byAsset = (kind: any, extra: any = {}): Follow => (c, e) => db.watch(kind, { assetId: project.assetId, ...extra }, c, e);
    const specs: Record<string, { who: 'asset' | 'inspection' | 'staff', follow: () => Follow | null }> = {
      // this inspection's own: whoever sees the inspection (its team too, on grants an inspection-scope grant, which
      // doesn't reach the asset); the asset's tags stay the asset's people's (14.12)
      findings: { who: 'inspection', follow: () => sealedFollow(byAsset('findings', { projectId }), sealedReader(store, uid)) },
      evidence: { who: 'inspection', follow: () => evidenceForClients(byAsset('evidence', { projectId }), store, uid) },
      assetTags: { who: 'asset', follow: () => byAsset('asset_tags') },
      inspection: { who: 'inspection', follow: () => (c, e) => db.watchOne('projects', projectId, c, e) },
      datasets: { who: 'inspection', follow: () => (c, e) => db.watchDataSets(projectId, c, e) },
      classes: { who: 'inspection', follow: () => (c, e) => db.watch('tags', { projectId }, c, e) },
      comments: { who: 'inspection', follow: () => (c, e) => db.watch('comments', { projectId }, c, e) },
      views: { who: 'inspection', follow: () => (c, e) => db.watch('saved_views', { projectId }, c, e) },
      orgViews: { who: 'staff', follow: () => project.domain ? (c, e) => db.watch('saved_views', { domain: project.domain, projectId: null }, c, e) : null },
      images: { who: 'inspection', follow: () => heldFromClients((c, e) => db.watch('images', { projectId }, c, e), store, uid, project) },
      prospective: { who: 'inspection', follow: () => (c, e) => db.watch('prospective_members', { projectId }, c, e) },
      documents: { who: 'inspection', follow: () => (c, e) => store.watchProjectChildren(projectId, 'documents', c, e) },
      // its reports (html-reports.ts; the asset's Timeline)
      reports: { who: 'inspection', follow: () => (c, e) => db.watch('reports', { 'reportData.projectId': projectId }, c, e) },
      measurements: { who: 'inspection', follow: () => (c, e) => store.watchProjectChildren(projectId, 'measurements', c, e) },
      // the older image screens'
      videos: { who: 'inspection', follow: () => (c, e) => db.watch('videos', { projectId }, c, e) },
      annotations: { who: 'inspection', follow: () => clientOutlines((c, e) => db.watch('annotations', { projectId }, c, e), store, uid, project) },
      imageGroups: { who: 'inspection', follow: () => (c, e) => store.watchProjectChildren(projectId, 'image_groups', c, e) },
      relations: { who: 'inspection', follow: () => (c, e) => store.watchProjectChildren(projectId, 'relations', c, e) },
      timelines: { who: 'inspection', follow: () => (c, e) => store.watchProjectChildren(projectId, 'timelines', c, e) },
      unprocessed: { who: 'inspection', follow: () => (c, e) => store.watchProjectChildren(projectId, 'unprocessed-images', c, e) },
      summary: { who: 'inspection', follow: () => (c, e) => db.watchOne('project-summary' as any, projectId, c, e) },
      audit: { who: 'inspection', follow: () => clientAudit((c, e) => db.watch('audit' as any, { projectId }, c, e), store, uid, project) },
    };
    const kinds: string[] = Array.isArray(topic.kinds) ? Array.from(new Set(topic.kinds)) : [];
    const unknown = kinds.filter(k => !specs[k]);
    if (!kinds.length || unknown.length) { return `Unknown kinds: ${unknown.join(', ')} (known: ${Object.keys(specs).join(', ')})`; }
    return {
      kinds,
      check: async () => {
        const s = await seen();
        if (!s) { return null; }
        const out: Record<string, boolean> = {};
        kinds.forEach(k => out[k] = s[specs[k].who]);
        return out;
      },
      follow: kind => specs[kind].follow(),
    };
  }
  if (topic?.type === 'record' && topic.kind === 'path') {
    // a record a long job writes as it goes, named by its path (the background tasks follow it): a model or plant
    // layout (its asset's people), or an inspection's data set (the inspection's people)
    const path = String(topic.id || '');
    const parts = path.split('/');
    const ok = (s: string) => okId(s);
    const model = parts.length === 2 && parts[0] === 'models' && ok(parts[1]);
    const layout = parts.length === 2 && parts[0] === 'plant_layouts' && ok(parts[1]);
    const set = parts.length === 4 && parts[0] === 'projects' && parts[2] === 'folders' && ok(parts[1]) && ok(parts[3]);
    const work = parts.length === 2 && parts[0] === 'work' && ok(parts[1]);       // a queued task (work/queue.ts): its owner's
    if (!model && !layout && !set && !work) { return 'Say which record (path: models/{id}, plant_layouts/{id}, projects/{id}/folders/{id} or work/{id})'; }
    return {
      kinds: ['path'],
      check: async () => {
        if (set) { const p = await store.project(parts[1]); return p ? { path: await canReadProject(p, uid) } : null; }
        if (work) { const w = await db.get('work', parts[1]); return w ? { path: w.uid === uid } : null; }
        const r = await db.get(model ? 'models' : 'plant_layouts', parts[1]);
        return r ? { path: await canReadAsset(await store.asset(r.assetId), uid) } : { path: true };
      },
      follow: () => set
        ? (c, e) => store.records.watchDataSets(parts[1], ch => c({ reset: ch.reset, upsert: ch.upsert.filter(d => d.id === parts[3]), remove: ch.remove.filter(id => id === parts[3]) }), e)
        : work ? (c, e) => db.watchOne('work', parts[1], c, e)
        // a model or layout made after subscribing is checked before it is sent (security review T10)
        : (c, e) => {
          let checked = false, chain = Promise.resolve();
          return db.watchOne(model ? 'models' : 'plant_layouts', parts[1], ch => {
            chain = chain.then(async () => {
              if (!checked && ch.upsert.length) {
                if (!(await canReadAsset(await store.asset(ch.upsert[0].assetId), uid))) { c({ reset: true, upsert: [], remove: [] }); return; }
                checked = true;
              }
              c(ch);
            }).catch(e);
          }, e);
        },
    };
  }
  if (topic?.type === 'record' && topic.kind === 'imageAnnotations') {
    // an image's annotations record (shapes and narration of the older screens): its inspection's people
    const id = topic.id;
    if (!okId(id)) { return 'Say which image (id)'; }
    // a client: only the outlines of findings they may see, and nothing of a photo held back (photos.ts)
    let project: any = null;
    return {
      kinds: ['imageAnnotations'],
      check: async () => {
        const image = await db.get('images', id);
        if (!image) { return null; }
        project = await store.project(image.projectId);
        if (!(await canReadProject(project, uid))) { return { imageAnnotations: false }; }
        const client = !!(await findingFilter(store, uid, project).catch(() => true));
        return { imageAnnotations: !(client && require('./photos').heldBack(image)) };
      },
      follow: () => clientOutlines((c, e) => db.watch('annotations', { imageId: id }, c, e), store, uid, project),
    };
  }
  if (topic?.type === 'record' && (topic.kind === 'drawingLabels' || topic.kind === 'modelLabels')) {
    // a drawing's or model's labels ({label: [...]}, as the labels record): its asset's people
    const id = topic.id, kind = topic.kind as string;
    const holder = kind === 'drawingLabels' ? 'technical-drawing' : 'models';
    if (!okId(id)) { return 'Say which drawing or model (id)'; }
    return {
      kinds: [kind],
      check: async () => {
        const d = await db.get(holder, id);
        return d ? { [kind]: await canReadAsset(await store.asset(d.assetId), uid) } : null;
      },
      follow: () => (c, e) => store.watchLabels(`${holder}/${id}/annotations/labels`,
        doc => c({ reset: true, upsert: doc ? [{ ...doc, id: 'labels' }] : [], remove: [] }), e),
    };
  }
  if (topic?.type === 'record') {
    const kind = topic.kind, id = topic.id;
    if (!['images', 'videos', 'evidence', 'projects', 'assets'].includes(kind) || !okId(id)) { return 'Say which record (kind: images, videos, evidence, projects or assets; id)'; }
    const mayRead = async (r: any): Promise<boolean> => kind === 'assets' ? canReadAsset(r, uid) : kind === 'evidence' ? (await canReadAsset(await store.asset(r.assetId), uid)
          && !(r.source?.collection === 'images' && r.projectId && require('./photos').heldBack(await db.get('images', r.source.id))
               && !!(await findingFilter(store, uid, await store.project(r.projectId)).catch(() => true))))
      : kind === 'images' ? await (async () => {
          const p = await store.project(r.projectId);
          if (!(await canReadProject(p, uid))) { return false; }
          // a photo held back (it shows people, not blurred): not for a client (photos.ts)
          return !(require('./photos').heldBack(r) && !!(await findingFilter(store, uid, p).catch(() => null)));
        })()
      : canReadProject(kind === 'projects' ? r : await store.project(r.projectId), uid);
    return {
      kinds: [kind],
      check: async () => {
        const r = await db.get(kind, id);
        if (!r) { return { [kind]: true }; }      // not there (yet): an empty set, then the record when it is made
        return { [kind]: await mayRead(r) };
      },
      // a record made after subscribing is checked before it is sent (security review T10)
      follow: () => (c, e) => {
        let checked = false, chain = Promise.resolve();
        return db.watchOne(kind, id, ch => {
          chain = chain.then(async () => {
            if (!checked && ch.upsert.length) {
              if (!(await mayRead(ch.upsert[0]))) { c({ reset: true, upsert: [], remove: [] }); return; }
              checked = true;
            }
            c(ch);
          }).catch(e);
        }, e);
      },
    };
  }
  if (topic?.type === 'asset') {
    const assetId = topic.assetId, kind = topic.kind;
    if (!okId(assetId)) { return 'Say which asset (assetId)'; }
    const follow: Record<string, () => Follow | string> = {
      plantLayouts: () => (c, e) => db.watch('plant_layouts', { assetId }, c, e),
      assetTags: () => (c, e) => db.watch('asset_tags', { assetId }, c, e),
      findings: () => byInspection(sealedFollow((c, e) => db.watch('findings', { assetId }, c, e), sealedReader(store, uid)), store, uid),
      models: () => (c, e) => db.watch('models', { assetId }, c, e),
      // its lifecycle events (api/lifecycle.ts)
      events: () => (c, e) => db.watch('asset_events', { assetId, deleted: false }, c, e),
      drawings: () => drawingsFollow(store, assetId),
      // the images linked to a drawing's or model's labels for one inspection
      linkImages: () => okId(topic.modelId) && okId(topic.projectId)
        ? byInspection((c, e) => db.watch('link-images', { assetId, modelId: topic.modelId, projectId: topic.projectId }, c, e), store, uid) : 'Say which model and inspection (modelId, projectId)',
      tagEvidence: () => okId(topic.tagId) ? evidenceForClients(byInspection((c, e) => db.watch('evidence', { assetId, tagIds: { $contains: topic.tagId } }, c, e), store, uid), store, uid) : 'Say which tag (tagId)',
      defectFindings: () => okId(topic.defectId) ? byInspection(sealedFollow((c, e) => db.watch('findings', { assetId, defectId: topic.defectId }, c, e), sealedReader(store, uid)), store, uid) : 'Say which defect (defectId)',
      children: () => okId(topic.parentId) ? evidenceForClients(byInspection((c, e) => db.watch('evidence', { assetId, parentId: topic.parentId }, c, e), store, uid), store, uid) : 'Say which item (parentId)',
      imageFindings: () => okId(topic.imageId) ? byInspection(sealedFollow((c, e) => db.watch('findings', { assetId, imageId: topic.imageId }, c, e), sealedReader(store, uid)), store, uid) : 'Say which image (imageId)',
    };
    if (!follow[kind]) { return `Unknown kind: ${kind} (known: ${Object.keys(follow).join(', ')})`; }
    const f = follow[kind]();
    if (typeof f === 'string') { return f; }
    return {
      kinds: [kind],
      check: async () => {
        const asset = await store.asset(assetId);
        if (!asset) { return null; }
        return { [kind]: await canReadAsset(asset, uid) };
      },
      follow: () => f,
    };
  }
  if (topic?.type === 'org') {
    const orgId = topic.orgId, kind = topic.kind;
    if (!okId(orgId)) { return 'Say which organisation (orgId)'; }
    const specs: Record<string, { who: 'member' | 'staff' | 'manager', follow: () => Follow | string }> = {
      profiles: { who: 'member', follow: () => licensedToStaff((c, e) => db.watch('asset_profiles', { domain: orgId }, c, e), store, uid, orgId) },
      openProposals: { who: 'staff', follow: () => (c, e) => db.watch('profile_proposals', { domain: orgId, status: 'open' }, c, e) },
      profileProposals: { who: 'staff', follow: () => okId(topic.key) ? (c, e) => db.watch('profile_proposals', { domain: orgId, profileKey: topic.key }, c, e) : 'Say which profile (key)' },
      inspectionProposals: { who: 'staff', follow: () => okId(topic.projectId) ? (c, e) => db.watch('profile_proposals', { domain: orgId, projectId: topic.projectId }, c, e) : 'Say which inspection (projectId)' },
      inspectionClasses: { who: 'staff', follow: () => okId(topic.key) ? (c, e) => db.watch('inspection_classes', { domain: orgId, profileKey: topic.key }, c, e) : 'Say which profile (key)' },
      equipment: { who: 'staff', follow: () => (c, e) => db.watch('equipment', { domain: orgId }, c, e) },
    };
    if (!specs[kind]) { return `Unknown kind: ${kind} (known: ${Object.keys(specs).join(', ')})`; }
    const f = specs[kind].follow();
    if (typeof f === 'string') { return f; }
    return {
      kinds: [kind],
      check: async () => {
        const role = await roleIn(orgId, uid);
        const who = specs[kind].who;
        const may = who === 'member' ? !!role : who === 'staff' ? await isStaffIn(orgId, uid) : await isManagerOf({ domain: orgId }, uid);
        return may ? { [kind]: true } : null;
      },
      follow: () => f,
    };
  }
  if (topic?.type === 'mine') {
    const kind = topic.kind;
    const follow: Record<string, Follow | null> = {
      memberships: (c, e) => db.watch('organisations', { memberIds: { $contains: uid } }, c, e),
      // the sign-in's own email (verified by the server), not one the browser names; without what only the server
      // keeps (the token's hash)
      myInvites: email ? mapped((c, e) => db.watch('invitations', { email, status: 'pending' }, c, e), invitationShown) : null,
      user: (c, e) => db.watchOne('users', uid, c, e),
      notifications: (c, e) => db.watch('3D_notification', { userId: uid, deleted: false }, c, e),
      // comments, mentions and assignments (activity)
      activityNotifications: (c, e) => db.watch('notifications' as any, { userId: uid }, c, e),
      // their work in the queue (work/queue.ts): waiting, running and finished (kept a week)
      tasks: (c, e) => db.watch('work', { uid }, c, e),
    };
    if (!(kind in follow)) { return `Unknown kind: ${kind} (known: ${Object.keys(follow).join(', ')})`; }
    return { kinds: [kind], check: async () => ({ [kind]: true }), follow: () => follow[kind] };
  }
  if (topic?.type === 'scoped') {
    const spec = SCOPED[topic.kind];
    if (!spec) { return `Unknown kind: ${topic.kind} (known: ${Object.keys(SCOPED).join(', ')})`; }
    // the caller's own view (what the rules let them list): nothing to refuse
    return { kinds: [topic.kind], check: async () => ({ [topic.kind]: true }), follow: () => scopedFollow(store, uid, spec) };
  }
  if (topic?.type === 'global') {
    // Oceans AI's reference data: anyone signed in, as the rules
    const kind = topic.kind;
    const follow: Record<string, () => Follow | string> = {
      profileLibrary: () => (c, e) => db.watch('profile_library', {}, c, e),
      thermalRuleSets: () => (c, e) => db.watch('thermal_rule_sets', {}, c, e),
      configuration: () => okId(topic.id) ? (c, e) => db.watchOne('configuration', topic.id, c, e) : 'Say which configuration record (id)',
      // an organisation's allowance and what it has used (anyone signed in may read them, as the rules)
      domainControl: () => okId(topic.id) ? (c, e) => db.watchOne('domain_control', topic.id, c, e) : 'Say which organisation (id)',
      domainUsage: () => okId(topic.id) ? (c, e) => db.watchOne('domain-users', topic.id, c, e) : 'Say which organisation (id)',
    };
    if (!follow[kind]) { return `Unknown kind: ${kind} (known: ${Object.keys(follow).join(', ')})`; }
    const f = follow[kind]();
    if (typeof f === 'string') { return f; }
    return { kinds: [kind], check: async () => ({ [kind]: true }), follow: () => f };
  }
  return 'Unknown topic (inspection, record, asset, org, mine, scoped or global)';
}

/**
 * An asset's drawings, each with its labels (technical-drawing/{id}/annotations/labels: the tags placed on it) as
 * `labels`: the drawings followed, and each one's labels beside it, sent again with the drawing when they change.
 */
function drawingsFollow(store: Store, assetId: string): Follow {
  return (onChange, onError) => {
    const drawings = new Map<string, any>(), labels = new Map<string, any[]>(), stops = new Map<string, () => void>();
    let started = false;
    const full = (d: any) => ({ ...d, labels: labels.get(d.id) || [] });
    const watchLabels = (id: string) => {
      if (stops.has(id)) { return; }
      stops.set(id, store.watchLabels(`technical-drawing/${id}/annotations/labels`, doc => {
        labels.set(id, doc?.label || []);
        if (started && drawings.has(id)) { onChange({ reset: false, upsert: [full(drawings.get(id))], remove: [] }); }
      }, onError));
    };
    const stopDrawings = store.records.watch('technical-drawing', { assetId }, c => {
      if (c.reset) { drawings.clear(); }
      c.upsert.forEach(d => { drawings.set(d.id, d); watchLabels(d.id); });
      c.remove.forEach(id => { drawings.delete(id); stops.get(id)?.(); stops.delete(id); labels.delete(id); });
      if (c.reset) {
        Array.from(stops.keys()).filter(id => !drawings.has(id)).forEach(id => { stops.get(id)!(); stops.delete(id); labels.delete(id); });
        started = true;
        onChange({ reset: true, upsert: Array.from(drawings.values()).map(full), remove: [] });
      } else {
        onChange({ reset: false, upsert: c.upsert.map(full), remove: c.remove });
      }
    }, onError);
    return () => { stopDrawings(); stops.forEach(s => s()); stops.clear(); };
  };
}

interface ScopedSpec {
  collection: any; mine: (uid: string) => Record<string, any>; clientField: string | null;
  /** on grants: what a record is, for the check that decides whether the caller sees it (null: the organisation's staff) */
  target: ((d: any) => Target) | null;
}
const MEMBER_ROLES = ['editor', 'owner', 'reviewer', 'approver', 'viewer'];
const SCOPED: Record<string, ScopedSpec> = {
  projects: { collection: 'projects', mine: uid => ({ [`people.${uid}.role`]: { $in: MEMBER_ROLES } }), clientField: 'companyId', target: d => ({ project: d }) },
  assets: { collection: 'assets', mine: uid => ({ users: { $contains: uid } }), clientField: 'companyId', target: d => ({ asset: d }) },
  sites: { collection: 'sites', mine: uid => ({ users: { $contains: uid } }), clientField: 'clientId', target: d => ({ site: d }) },
  companies: { collection: 'assets-company', mine: uid => ({ users: { $contains: uid } }), clientField: null, target: null },
  campaigns: { collection: 'campaign', mine: uid => ({ users: { $contains: uid } }), clientField: 'companyId', target: d => ({ orgId: ownerOf(d) }) },
};

/** A findings feed as one person sees it while an amendment is open (seals.ts sealedReader): changed findings as
 *  sealed, those added in it left out; in order, each change waiting for the one before. */
/**
 * An asset's rows as one person may see them: each row of an inspection only when they may read that inspection, so an
 * engagement's history limit and the blind first pass hold at asset level too (security review T4). Worked out once a
 * minute per inspection.
 */
function byInspection(follow: Follow, store: Store, uid: string): Follow {
  const known = new Map<string, { at: number, may: Promise<boolean> }>();
  const may = (projectId: string) => {
    const k = known.get(projectId);
    if (k && k.at > Date.now() - RECHECK_MS) { return k.may; }
    const m = store.project(projectId).then(p => canReadProject(p, uid)).catch(() => false);
    known.set(projectId, { at: Date.now(), may: m });
    return m;
  };
  return (onChange, onError) => {
    let chain = Promise.resolve();
    return follow(c => {
      chain = chain.then(async () => {
        const ok = await Promise.all(c.upsert.map(d => (d?.projectId ? may(String(d.projectId)) : Promise.resolve(true))));
        onChange({ reset: c.reset, upsert: c.upsert.filter((_, i) => ok[i]), remove: [...c.remove, ...c.upsert.filter((_, i) => !ok[i]).map(d => d.id)] });
      }).catch(onError);
    }, onError);
  };
}

/**
 * An organisation's profiles as someone outside its staff sees them (a client, a guest; security review I13): the text
 * the standards assistant copied from a published standard the organisation holds a licence for (a class's
 * description, from a document of kind 'published') left out; the licence is the organisation's, not its clients'.
 */
function licensedToStaff(follow: Follow, store: Store, uid: string, orgId: string): Follow {
  const staff = isStaffIn(orgId, uid).catch(() => false);
  const kinds = new Map<string, Promise<string | null>>();
  const kindOf = (id: string) => {
    if (!kinds.has(id)) { kinds.set(id, store.records.get('standard_documents', id).then((d: any) => d?.kind || null).catch(() => null)); }
    return kinds.get(id)!;
  };
  const redact = async (p: any) => {
    const classes = Array.isArray(p?.defectClasses) ? p.defectClasses : [];
    if (!classes.some((c: any) => c?.fromDocument?.documentId)) { return p; }
    const out = await Promise.all(classes.map(async (c: any) => c?.fromDocument?.documentId && (await kindOf(c.fromDocument.documentId)) === 'published'
      ? { ...c, description: '', licensedText: 'left out: from a published standard licensed to the organisation' } : c));
    return { ...p, defectClasses: out };
  };
  return (onChange, onError) => {
    let chain = Promise.resolve();
    return follow(c => {
      chain = chain.then(async () => {
        if (await staff) { onChange(c); return; }
        onChange({ reset: c.reset, upsert: await Promise.all(c.upsert.map(redact)), remove: c.remove });
      }).catch(onError);
    }, onError);
  };
}

/** An inspection's images as a client sees them: those marked as showing people, not blurred, held back (photos.ts). */
function heldFromClients(follow: Follow, store: Store, uid: string, project: any): Follow {
  let at = 0, client: Promise<boolean> = Promise.resolve(false);
  const isClient = () => { if (at < Date.now() - 10000) { at = Date.now(); client = findingFilter(store, uid, project).then(f => !!f).catch(() => false); } return client; };
  const { heldBack } = require('./photos');
  return (onChange, onError) => {
    let chain = Promise.resolve();
    return follow(c => {
      chain = chain.then(async () => {
        if (!(await isClient())) { onChange(c); return; }
        onChange({ reset: c.reset, upsert: c.upsert.filter(d => !heldBack(d)), remove: [...c.remove, ...c.upsert.filter(d => heldBack(d)).map(d => d.id)] });
      }).catch(onError);
    }, onError);
  };
}

/** Evidence (an inspection's or an asset's) as a client sees it: an image held back (photos.ts) not sent, so its file
 *  isn't either. Whether the caller is a client of each inspection is worked out at most every 10 s. */
function evidenceForClients(follow: Follow, store: Store, uid: string): Follow {
  const { heldBack } = require('./photos');
  const known = new Map<string, { at: number, client: Promise<boolean> }>();
  const isClient = (projectId: string) => {
    const k = known.get(projectId);
    if (k && k.at > Date.now() - 10000) { return k.client; }
    const client = store.project(projectId).then(p => findingFilter(store, uid, p)).then(f => !!f).catch(() => true);
    known.set(projectId, { at: Date.now(), client });
    return client;
  };
  const held = async (d: any): Promise<boolean> => d?.source?.collection === 'images' && !!d.projectId && await isClient(String(d.projectId))
    && heldBack(await store.records.get('images', d.source.id).catch(() => null));
  return (onChange, onError) => {
    let chain = Promise.resolve();
    return follow(c => {
      chain = chain.then(async () => {
        const out = await Promise.all(c.upsert.map(held));
        onChange({ reset: c.reset, upsert: c.upsert.filter((_, i) => !out[i]), remove: [...c.remove, ...c.upsert.filter((_, i) => out[i]).map(d => d.id)] });
      }).catch(onError);
    }, onError);
  };
}

function sealedFollow(follow: Follow, reader: { one: (d: any) => Promise<any> }): Follow {
  return (onChange, onError) => {
    let chain = Promise.resolve();
    return follow(c => {
      chain = chain.then(async () => {
        const seen = await Promise.all(c.upsert.map(d => reader.one(d).catch(() => d)));
        onChange({ reset: c.reset, upsert: seen.filter(Boolean), remove: [...c.remove, ...c.upsert.filter((_, i) => !seen[i]).map(d => d.id)] });
      }).catch(onError);
    }, onError);
  };
}

/** An inspection's annotations as one person sees them: a client only the outlines of findings they may see
 *  (client-view.ts); worked out again every 10 s (a setting or their role can change). */
function clientOutlines(follow: Follow, store: Store, uid: string, project: any): Follow {
  let at = 0, test: Promise<((f: any) => boolean) | null> = Promise.resolve(null);
  const current = () => { if (at < Date.now() - 10000) { at = Date.now(); test = findingFilter(store, uid, project); } return test; };
  return (onChange, onError) => {
    let chain = Promise.resolve();
    return follow(c => {
      chain = chain.then(async () => {
        const t = await current();
        if (!t) { onChange(c); return; }
        const upsert = await Promise.all(c.upsert.map(async (a: any) => {
          const fs = new Map((await store.records.list('findings', { imageId: a.imageId })).map((f: any) => [f.id, f] as [string, any]));
          const keep = (p: any) => { const f = fs.get(`${a.id}_${p?.id}`); return !!f && t(f); };
          return { ...a, polygons: (a.polygons || []).filter(keep), thermalPolygons: (a.thermalPolygons || []).filter(keep) };
        }));
        onChange({ ...c, upsert });
      }).catch(onError);
    }, onError);
  };
}

/** An inspection's history as one person sees it: a client not the entries about findings they may not see. */
function clientAudit(follow: Follow, store: Store, uid: string, project: any): Follow {
  let at = 0, test: Promise<((f: any) => boolean) | null> = Promise.resolve(null);
  const current = () => { if (at < Date.now() - 10000) { at = Date.now(); test = findingFilter(store, uid, project); } return test; };
  return (onChange, onError) => {
    let chain = Promise.resolve();
    return follow(c => {
      chain = chain.then(async () => {
        const t = await current();
        if (!t) { onChange(c); return; }
        const ok = await Promise.all(c.upsert.map(async (a: any) => a?.target?.type !== 'finding'
          || !!(await store.records.get('findings', a.target.id).then(f => f && t(f)).catch(() => false))));
        onChange({ reset: c.reset, upsert: c.upsert.filter((_, i) => ok[i]), remove: [...c.remove, ...c.upsert.filter((_, i) => !ok[i]).map((d: any) => d.id)] });
      }).catch(onError);
    }, onError);
  };
}

/** An invitation as the person it is for sees it, among their organisation invites (the same fields they show). */
function invitationShown(i: any): any {
  return { id: i.id, kind: 'invitation', orgId: i.orgId, orgName: i.orgName, email: i.email, type: i.type, status: i.status,
           invitedByName: i.invitedByName, expiresAt: i.expiresAt, createdAt: i.createdAt,
           roleLabel: (i.grants || []).map((g: any) => g.scope?.kind === 'org' ? g.roleName : `${g.roleName} on ${g.scopeName}`).join(', ') };
}

/** A followed list with each record changed by `as`. */
function mapped(follow: Follow, as: (d: any) => any): Follow {
  return (onChange, onError) => follow(c => onChange({ ...c, upsert: c.upsert.map(as) }), onError);
}

/**
 * A followed list with only the records `keep` says yes to, in order (each change waits for the one before);
 * a record that stops passing leaves it.
 */
function shown(follow: Follow, keep: (d: any) => Promise<boolean>): Follow {
  return (onChange, onError) => {
    let chain = Promise.resolve();
    const inside = new Set<string>();
    return follow(c => {
      chain = chain.then(async () => {
        const ok = await Promise.all(c.upsert.map(d => keep(d).catch(() => false)));
        const upsert = c.upsert.filter((_, i) => ok[i]);
        const left = c.upsert.filter((d, i) => !ok[i] && inside.has(d.id)).map(d => d.id);
        if (c.reset) { inside.clear(); }
        upsert.forEach(d => inside.add(d.id));
        const remove = c.reset ? [] : [...c.remove.filter(id => inside.delete(id)), ...left];
        left.forEach(id => inside.delete(id));
        onChange({ reset: c.reset, upsert, remove });
      }).catch(onError);
    }, onError);
  };
}

/**
 * A scoped list as one set: one source per way the caller sees records (listed in them; staff of an organisation; a
 * client of it), merged by id (a record leaves the set only when no source has it). The sources are made from the
 * caller's organisations, followed too, and made again when those change.
 */
function scopedFollow(store: Store, uid: string, spec: ScopedSpec): Follow {
  const db = store.records;
  return (onChange, onError) => {
    let sources = new Map<string, { stop: () => void, docs: Map<string, any>, ready: boolean }>();
    let firstSent = false, plan = '';
    const holder = (id: string) => { for (const s of Array.from(sources.values())) { if (s.docs.has(id)) { return s.docs.get(id); } } return null; };
    const allReady = () => Array.from(sources.values()).every(s => s.ready);
    const union = () => { const m = new Map<string, any>(); sources.forEach(s => s.docs.forEach((d, id) => m.set(id, d))); return Array.from(m.values()); };
    const start = (key: string, follow: Follow) => {
      const src: { stop: () => void, docs: Map<string, any>, ready: boolean } = { stop: () => undefined, docs: new Map<string, any>(), ready: false };
      sources.set(key, src);
      src.stop = follow(c => {
        if (c.reset) {
          const gone = Array.from(src.docs.keys()).filter(id => !c.upsert.some(d => d.id === id));
          src.docs = new Map(c.upsert.map(d => [d.id, d]));
          if (!src.ready) { src.ready = true; if (allReady()) { firstSent = true; onChange({ reset: true, upsert: union(), remove: [] }); } return; }
          if (!firstSent) { return; }
          onChange({ reset: false, upsert: c.upsert, remove: gone.filter(id => !holder(id)) });
          return;
        }
        c.upsert.forEach(d => src.docs.set(d.id, d));
        c.remove.forEach(id => src.docs.delete(id));
        if (firstSent) { onChange({ reset: false, upsert: c.upsert, remove: c.remove.filter(id => !holder(id)) }); }
      }, onError);
    };
    // whether the caller sees a record: what the check says (a record of no organisation: nobody's)
    const sees = async (d: any) => {
      const owner = ownerOf(d);
      if (!owner) { return false; }
      return spec.target ? can(uid, 'view', spec.target(d)) : isStaffIn(owner, uid);
    };
    const arrange = (orgs: any[]) => {
      const wanted: Record<string, Follow> = { mine: shown((c, e) => db.watch(spec.collection, spec.mine(uid), c, e), sees) };
      // the organisations the caller is in: everything each owns, as far as the caller may see it
      grantOrgs.forEach(orgId => {
        wanted[`grants:${orgId}`] = spec.target
          ? shown((c, e) => db.watch(spec.collection, { ownerOrg: orgId }, c, e), sees)
          : shown((c, e) => db.watch(spec.collection, { domain: orgId }, c, e), sees);
      });
      const key = Object.keys(wanted).sort().join('|') + '#' + grantStamp;
      if (key === plan) { return; }       // the same sources: their own listeners carry on
      plan = key;
      sources.forEach(s => s.stop());
      sources = new Map();
      firstSent = false;
      Object.keys(wanted).forEach(k => start(k, wanted[k]));
    };
    const orgs = new Map<string, any>();
    // the organisations the caller is in (memberships, grants, engagements of all their organisation's staff), and a
    // stamp of their grants and memberships, so any change starts the sources again (seen afresh)
    let grantOrgs: string[] = [], grantStamp = '';
    const mine = { grants: new Map<string, any>(), memberships: new Map<string, any>() };
    const rearrange = async () => {
      forget(`grants:${uid}`, `memberships:${uid}`);
      const now = (x: any) => current({ start: x.start, end: x.end, status: x.status || 'active' });
      const ms = Array.from(mine.memberships.values()).filter(now), gs = Array.from(mine.grants.values()).filter(now);
      const ids = new Set<string>([...ms.map(m => m.orgId), ...gs.map(g => g.orgId)]);
      for (const m of ms.filter(x => x.type !== 'guest')) {
        (await db.list('engagements', { vendor: m.orgId })).filter(e => e.allStaff && now(e)).forEach(e => ids.add(e.enterprise));
      }
      grantOrgs = (await Promise.all(Array.from(ids).map(async id => (await onGrants(id)) ? id : null))).filter(Boolean) as string[];   // (those that exist)
      grantStamp = [...ms, ...gs].map(x => `${x.id}:${JSON.stringify(x.end || null)}:${x.status || ''}`).sort().join(',');
      arrange(Array.from(orgs.values()));
    };
    // arranged once the caller's organisations, grants and memberships have all come (a list from part of them would
    // be sent, then replaced)
    const loaded = new Set<string>();
    let queued = Promise.resolve();
    const again = (what: string) => {
      loaded.add(what);
      if (loaded.size === 3) { queued = queued.then(rearrange).catch(onError); }
    };
    const follow = (kind: 'grants' | 'memberships') => db.watch(kind === 'grants' ? 'role_grants' : 'memberships', { uid }, c => {
      if (c.reset) { mine[kind].clear(); }
      c.upsert.forEach(x => mine[kind].set(x.id, x));
      c.remove.forEach(id => mine[kind].delete(id));
      again(kind);
    }, onError);
    const stopGrants = follow('grants'), stopMemberships = follow('memberships');
    const stopOrgs = db.watch('organisations', { memberIds: { $contains: uid } }, c => {
      if (c.reset) { orgs.clear(); }
      c.upsert.forEach(o => orgs.set(o.id, o));
      c.remove.forEach(id => orgs.delete(id));
      again('orgs');
    }, onError);
    return () => { stopOrgs(); stopGrants(); stopMemberships(); sources.forEach(s => s.stop()); };
  };
}

/** Live updates on the server's /v1/live (server.ts). */
export function attachLive(server: http.Server, store: Store): WebSocketServer {
  const wss = new WebSocketServer({ server, path: '/v1/live', maxPayload: 64 * 1024 });

  wss.on('connection', (ws: WebSocket, req: any) => {
    const ip = clientIp(req);
    let uid: string | null = null, email = '', expiry: any = null, closed = false;
    const subs = new Map<string, { plan: Plan, may: Record<string, boolean>, following: Map<string, () => void> }>();
    const send = (m: any) => { if (ws.readyState === WebSocket.OPEN) { ws.send(JSON.stringify(m)); } };
    const empty = (id: string, kind: string) => send({ op: 'change', id, kind, reset: true, upsert: [], remove: [] });
    const stop = (id: string) => { subs.get(id)?.following.forEach(s => s()); subs.delete(id); };
    const close = (code: number, reason: string) => { if (!closed) { closed = true; ws.close(code, reason); } };
    const authWait = setTimeout(() => { if (!uid) { close(4001, 'Sign in first'); } }, AUTH_WAIT_MS);
    let alive = true;
    ws.on('pong', () => alive = true);
    const ping = setInterval(() => { if (!alive) { ws.terminate(); return; } alive = false; ws.ping(); }, PING_MS);

    /** Follow the kinds of a subscription the caller may see; those they may not (any more) are stopped, sent empty. */
    const arrange = (id: string, first: boolean) => {
      const s = subs.get(id);
      if (!s) { return; }
      for (const kind of s.plan.kinds) {
        if (s.may[kind] && !s.following.has(kind)) {
          const follow = s.plan.follow(kind);
          if (!follow) { empty(id, kind); continue; }
          // file paths become signed links on the way out (links.ts); changes go out in the order they came
          let queue: Promise<void> = Promise.resolve();
          s.following.set(kind, follow(
            c => {
              queue = queue.then(async () => {
                const upsert = await Promise.all(c.upsert.map(d => withLinks(kind, d)));
                send({ op: 'change', id, kind, reset: c.reset, upsert: upsert.map(wireJson), remove: c.remove });
              }).catch(e => console.error(`live ${kind}: not sent`, e?.message || e));
            },
            e => { console.error(`live ${kind} failed`, e?.message || e); send({ op: 'error', id, message: 'Live updates stopped' }); stop(id); }));
        } else if (!s.may[kind] && (first || s.following.has(kind))) {
          s.following.get(kind)?.();
          s.following.delete(kind);
          empty(id, kind);
        }
      }
    };

    const recheck = setInterval(() => {
      for (const [id, s] of Array.from(subs.entries())) {
        s.plan.check().then(may => {
          if (!subs.has(id)) { return; }
          if (!may) { send({ op: 'denied', id, message: 'You no longer have access to this' }); stop(id); return; }
          const changed = s.plan.kinds.some(k => may[k] !== s.may[k]);
          s.may = may;
          if (changed) { arrange(id, false); }
        }).catch(e => console.warn('live: access not checked', e?.message || e));
      }
    }, RECHECK_MS);

    // one message at a time, in order: a `sub` sent right after `auth` waits for the sign-in to be checked
    let queue: Promise<void> = Promise.resolve();
    ws.on('message', (raw: any) => { queue = queue.then(() => handle(raw)).catch(e => console.warn('live: message failed', e?.message || e)); });
    const handle = async (raw: any) => {
      let m: any;
      try { m = JSON.parse(String(raw)); } catch { send({ op: 'error', message: 'Messages are JSON' }); return; }
      if (m?.op === 'auth') {
        try {
          const t = await verifySignIn(String(m.token || ''));      // a Keycloak sign-in (sign-in.ts)
          if (uid && t.uid !== uid) { close(4003, 'Another sign-in: connect again'); return; }
          // a service account limited by scopes follows the event feed instead (scopes.ts): live follows many kinds at once
          const svc = await require('./service-accounts').serviceCaller(store, t).catch(() => null);
          if (svc instanceof Error) { close(4001, svc.message); return; }
          if (Array.isArray(svc?.account?.scopes)) { send({ op: 'error', code: 'insufficient-scope', message: 'A service account with scopes can\'t use live updates: read the event feed' }); close(4003, 'Scoped service account'); return; }
          const net = await ipRefusal(store, t.uid, svc?.account || null, ip);   // allowed networks (ip-allow.ts)
          if (net) { send({ op: 'error', code: net.code, message: net.message }); close(4003, 'Network not allowed'); return; }
          const refused = svc?.account ? null : await refusal(store, t, false);       // MFA and session limits (security.ts): people's
          if (refused) { send({ op: 'error', code: refused.code, message: refused.message }); close(4001, refused.message); return; }
          uid = t.uid; email = String(t.email || '').toLowerCase();
          clearTimeout(authWait); clearTimeout(expiry);
          expiry = setTimeout(() => close(4001, 'Sign in again'), Math.max(1000, t.exp * 1000 - Date.now()));
          send({ op: 'ready', uid });
        } catch { close(4001, 'Sign in again'); }
        return;
      }
      if (!uid) { close(4001, 'Sign in first'); return; }
      const id = typeof m?.id === 'string' && m.id.length <= 100 ? m.id : null;
      if (m?.op === 'unsub') { if (id) { stop(id); } return; }
      if (m?.op !== 'sub' || !id) { send({ op: 'error', id, message: 'Send sub {id, topic}, unsub {id} or auth {token}' }); return; }
      if (subs.has(id)) { stop(id); }
      if (subs.size >= MAX_SUBS) { send({ op: 'error', id, message: `Up to ${MAX_SUBS} subscriptions on a connection` }); return; }
      // the terms accepted first (legal.ts): until then only the caller's own sets (what the app needs to ask)
      if (m.topic?.type !== 'mine' && await require('./legal').termsPending(store, uid).catch(() => null)) {
        send({ op: 'denied', id, code: 'terms-required', message: 'Accept the terms of use and the privacy notice first' }); return;
      }
      const plan = planOf(store, m.topic, uid, email);
      if (typeof plan === 'string') { send({ op: 'error', id, message: plan }); return; }
      const entry = { plan, may: {} as Record<string, boolean>, following: new Map<string, () => void>() };
      subs.set(id, entry);
      try {
        const may = await plan.check();
        if (subs.get(id) !== entry) { return; }      // unsubscribed (or replaced) meanwhile
        if (!may) { send({ op: 'denied', id, message: 'You do not have access to this' }); subs.delete(id); return; }
        entry.may = may;
        arrange(id, true);
      } catch (e: any) {
        console.error('live: sub failed', e?.message || e);
        send({ op: 'error', id, message: 'Could not follow this' }); subs.delete(id);
      }
    };

    ws.on('close', () => {
      closed = true;
      clearTimeout(authWait); clearTimeout(expiry); clearInterval(ping); clearInterval(recheck);
      Array.from(subs.keys()).forEach(stop);
    });
    ws.on('error', e => console.warn('live: socket error', e?.message || e));
  });
  return wss;
}
