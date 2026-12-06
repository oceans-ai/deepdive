/**
 * Inspections, their team and their documents, through the API (platform plan, step 3). Only those who manage the
 * team change it.
 *
 *   POST   /v1/assets/:id/inspections        { name, inspectionDate, projectType?, inspectionType?, members?: [{ id, role,
 *                                              readonly?, dailyReport? }], profile?: { id, key, version, ... }, classes?,
 *                                              classDefinition?, ...details }   a new inspection of the asset, with its
 *                                              classes (a profile's, as the app builds them, or a standard definition's),
 *                                              its report template and its daily report template; { id }
 *   PATCH  /v1/inspections/:id               { ...details }   name, dates, kind, methods, settings, equipment, camera,
 *                                              scope (projectScope) and what the report includes (certificates, documents);
 *                                              standards: [{ code, title?, custom? }] the standards it applies (its
 *                                              profile's, and a client's specification), not once sealed (standards-applied.ts)
 *   POST   /v1/inspections/:id/daily-template   give it a daily report template when it has none (older inspections)
 *   PUT    /v1/inspections/:id/people/:uid   { role, readonly?, dailyReport? }   change a team member's role (what
 *                                              isn't given stays)
 *   DELETE /v1/inspections/:id/people/:uid   take someone off the team (anyone may leave)
 *   POST   /v1/inspections/:id/owner         { uid }   hand the inspection to someone on its team (they are emailed)
 *   POST   /v1/inspections/:id/invites       { email, role, readonly?, dailyReport? }   someone with an account joins at
 *                                              once; others get an invitation (sent again when there is one); both emailed
 *   PATCH  /v1/inspection-invites/:inviteId   { role?, readonly?, dailyReport? }
 *   DELETE /v1/inspection-invites/:inviteId
 *   POST   /v1/inspections/:id/documents     { url, fileName, documentName?, isCertificate? }   a scope document or
 *                                              certificate (url: its stored path, or an older download link)
 *   DELETE /v1/inspections/:id/documents/:docId
 *
 * The team is changed by its owners, editors and project managers and by the organisation's owners and admins.
 */
import { scopeOf } from '../profile-scope';
import { randomUUID } from 'crypto';
import { Router } from 'express';
import { AccessError, isManagerOf, can, ownerOf } from '../access';
import { leaveTeam, setTeamRole, TEAM_ROLE, vendorFor } from '../identity/teams';
import { invite as inviteToOrgByEmail } from './invitations';
import { Doc, Store } from './store';
import { fromWire, handler } from './http';
import { assetFor, nameOf, projectFor } from './guards';
import { Caller } from './orgs';
import { checkedStandards, defaultStandards, fromDefaults } from '../standards-applied';

const bad = (m: string) => new AccessError(400, m);
const denied = (m: string) => new AccessError(403, m);
const okId = (v: any) => typeof v === 'string' && !!v && v.length <= 300 && !v.includes('/') && !v.includes('..');
const text = (v: any, max = 500) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max);
const appUrl = () => (process.env.APP_URL || '').replace(/\/$/, '');
const esc = (v: any) => text(v, 300).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' } as any)[c]);

/** Roles someone can be given on an inspection (its owner is made by handing it over). */
const TEAM_ROLES = ['editor', 'reviewer', 'approver', 'viewer', 'project manager', 'project member'];
const TAG_COLOURS = ['#e6194b', '#3cb44b', '#ffe119', '#4363d8', '#f58231', '#911eb4', '#46f0f0', '#f032e6', '#bcf60c', '#008080'];
const FOOTER = '<br><br>Kind regards,<br>The deepdive team';

function role(v: any): string {
  if (!TEAM_ROLES.includes(v)) { throw bad(`role: ${TEAM_ROLES.join(', ')}`); }
  return v;
}

// ---------- an inspection's details

/** The details people set on an inspection, checked; partial: only those given. */
function details(b: any, partial: boolean): any {
  const d = fromWire(b || {});
  const out: any = {};
  const has = (k: string) => d[k] !== undefined;
  const str = (k: string, max: number) => { if (has(k)) { out[k] = d[k] === null ? null : text(d[k], max); } };
  if (!partial || has('name')) {
    out.name = text(d.name, 200).trim();
    if (!out.name) { throw bad('An inspection has a name'); }
  }
  ['inspectionDate', 'inspectionEndDate'].forEach(k => str(k, 40));
  ['inspectionType', 'inspectionTypeKey', 'inspectionTypeTitle', 'cameraType', 'cameraModel', 'device'].forEach(k => str(k, 200));
  str('projectScope', 200000);
  if (has('methods')) {
    if (!Array.isArray(d.methods) || d.methods.length > 20 || d.methods.some((m: any) => typeof m !== 'string' || m.length > 50)) { throw bad('methods: a list of names'); }
    out.methods = d.methods;
  }
  if (has('settings')) {
    if (d.settings !== null && (typeof d.settings !== 'object' || Array.isArray(d.settings) || JSON.stringify(d.settings).length > 20000)) { throw bad('settings: by method'); }
    out.settings = d.settings;
  }
  if (has('equipment')) {
    if (!Array.isArray(d.equipment) || d.equipment.length > 100 || d.equipment.some((e: any) => !e || typeof e !== 'object')) { throw bad('equipment: a list'); }
    out.equipment = d.equipment;
  }
  if (has('maxTemperature')) {
    if (d.maxTemperature !== null && !(typeof d.maxTemperature === 'number' && Number.isFinite(d.maxTemperature))) { throw bad('maxTemperature: a number'); }
    out.maxTemperature = d.maxTemperature;
  }
  ['certificates', 'documents', 'trainedForNewImages'].forEach(k => { if (has(k)) { out[k] = !!d[k]; } });
  return out;
}

/** A class as the inspection screens keep it, from what the app built out of a profile. */
function profileClass(c: any, uid: string): any {
  if (!c || typeof c !== 'object' || Array.isArray(c)) { throw bad('classes: a list of classes'); }
  const tag = text(c.tag, 200).trim();
  if (!tag) { throw bad('A class has a name (tag)'); }
  if (JSON.stringify(c).length > 20000) { throw bad(`Class ${tag} is too big`); }
  return { ...c, tag, id: okId(c.id) ? c.id : randomUUID(), uuid: uid, status: c.status || 'active', created_at: new Date(), aiTag: false };
}

/** The asset, when the caller may add inspections (and data) to it: adding data on the asset (an engaged vendor's
 *  staff on its site too). Report import asks the same. */
export async function assetToAddTo(store: Store, uid: string, assetId: string): Promise<{ asset: Doc }> {
  const asset = await assetFor(store, assetId, uid, false);
  if (!(await can(uid, 'contribute', { asset }))) { throw denied('You can\'t add inspections to this asset'); }
  return { asset };
}

export async function createInspection(store: Store, caller: Caller, assetId: string, body: any) {
  const uid = caller.uid;
  const b = body || {};
  const { asset } = await assetToAddTo(store, uid, assetId);
  const performedBy = ownerOf(asset) ? await vendorFor(store, uid, ownerOf(asset)!) : null;
  const d = details(b, false);
  const people: any = {};
  const members = b.members == null ? [] : b.members;
  if (!Array.isArray(members) || members.length > 200) { throw bad('members: a list'); }
  members.forEach((m: any) => {
    if (!okId(m?.id)) { throw bad('A member is named by their id'); }
    if (m.id !== uid) { people[m.id] = { role: role(m.role), readonly: !!m.readonly, ...(m.dailyReport ? { dailyReport: true } : {}) }; }
  });
  people[uid] = { role: 'owner', readonly: false };
  const projectType = text(b.projectType, 40) || 'visual';
  const camera = projectType === 'thermal' ? { cameraType: text(b.cameraType, 200), cameraModel: text(b.cameraModel, 200) } : {};
  let classes: any[] | null = null, profile: any = null, definition = '';
  if (b.profile) {
    const p = b.profile;
    if (typeof p !== 'object' || !text(p.key, 200)) { throw bad('profile: { key, version, ... }'); }
    if (!Array.isArray(b.classes) || b.classes.length > 500) { throw bad('classes: the profile\'s classes'); }
    // where it came from (profile-scope.ts): the site's, the client's or the organisation's, as the profile itself says
    const used = p.id && typeof p.id === 'string' && !p.id.includes('/') ? await store.records.get('asset_profiles', p.id).catch(() => null) : null;
    const sc = scopeOf(used);
    profile = { id: p.id || null, key: text(p.key, 200), version: p.version ?? null, subVersion: p.subVersion ?? null,
                basedOn: p.basedOn || null, title: text(p.title, 300), scale: text(p.scale, 200),
                from: sc.kind, ...(sc.kind !== 'org' ? { scopeName: sc.name || null } : {}) };
    classes = b.classes.map((c: any) => profileClass(c, uid));
  } else if (b.classDefinition) {
    definition = text(b.classDefinition, 100).trim();
    if (!definition || definition.includes('/') || definition.includes('..')) { throw bad('Which class definition'); }
    classes = (await store.standardClasses(definition)).map((c, i) => ({
      id: randomUUID(), tag: c.title, sensitivity: true, uuid: uid, status: 'active', created_at: new Date(), aiTag: false,
      description: c.description || '', chart: c.chart || null, levels: c.levels || null, color: TAG_COLOURS[i % TAG_COLOURS.length],
    }));
  }
  // the standards it applies: those given (checked against its profile), else the profile's defaults
  const profileDoc = profile?.id ? await store.records.get('asset_profiles', profile.id) : null;
  let standards: any[] | null = null;
  if (b.standards !== undefined && b.standards !== null) {
    try { standards = checkedStandards(profileDoc, b.standards, asset.eqSubClass || null); } catch (e: any) { throw bad(e.message); }
  } else if (profileDoc) {
    // the client's defaults (its contract), else the profile's
    const client = asset.companyId ? await store.records.get('assets-company', asset.companyId) : null;
    const defaults = Array.isArray(client?.defaultStandards) && client!.defaultStandards.length ? client!.defaultStandards : null;
    // (the profile's for the asset's subclass: frontend/src/app/models/subclasses.ts)
    standards = defaults ? fromDefaults(profileDoc, defaults, asset.eqSubClass || null) : defaultStandards(profileDoc, asset.eqSubClass || null);
  }
  const id = await store.records.add('projects', {
    ...(standards ? { standards } : {}),
    ...camera, ...d, domain: asset.domain || null, companyId: asset.companyId || null, createdBy: uid, createdDate: new Date(),
    assetId: asset.id, inspectionDate: d.inspectionDate || '', projectType, inspectionType: d.inspectionType || '', people,
    ...(profile ? { profile } : {}), ...(asset.ownerOrg ? { ownerOrg: asset.ownerOrg } : {}), ...(performedBy ? { performedBy } : {}),
  });
  // its creator leads it (a grant on it; `people` is written from the grants), and the people named with it get their
  // roles from the creator (only what a lead may give)
  if (ownerOf(asset)) {
    const made = { ...(await store.records.get('projects', id))!, id };
    await setTeamRole(store, uid, made, uid, 'owner', { system: true });
    for (const [u, p] of Object.entries<any>(people).filter(([u]) => u !== uid)) {
      await setTeamRole(store, uid, made, u, p.role, { extra: { readonly: !!p.readonly, dailyReport: !!p.dailyReport } });
    }
  }
  if (classes) { await store.records.add('tags', { projectId: id, tags: classes }); }
  return { id };
}

/** Bring a new inspection the previous one's set-up: its data sets (empty: their names, notes and types), its
 *  classes and the standards it applied. { from, folders, classes, standards }. The caller edits this one and can read that one, of the same asset. */
export async function copySetup(store: Store, uid: string, id: string, b: any) {
  const project = await projectFor(store, id, uid, true);
  const fromId = typeof b?.from === 'string' ? b.from : '';
  if (!fromId || fromId.includes('/') || fromId === id) { throw bad('Say which inspection to copy from (from)'); }
  const source = await projectFor(store, fromId, uid, false);
  if (source.assetId !== project.assetId) { throw bad('Copy from an inspection of the same asset'); }
  let folders = 0, classes = 0, standards = 0;
  if (b.standards && Array.isArray(source.standards)) {
    await store.records.update('projects', id, () => ({ standards: source.standards, lastUpdatedBy: uid }));
    standards = source.standards.length;
  }
  if (b.folders) {
    const sets = await new Promise<Doc[]>((resolve, reject) => {
      let stop: (() => void) | null = null, done = false;
      stop = store.records.watchDataSets(fromId, c => {
        if (done) { return; }
        done = true; resolve(c.upsert);
        if (stop) { stop(); } else { setTimeout(() => stop && stop(), 0); }
      }, reject);
    });
    for (const set of sets.filter(d => !d.deletedBy && !d.deleted)) {
      await store.addDataSet(id, {
        name: set.name || 'Data set', kind: set.kind || 'dataset', source: set.source || 'upload', note: set.note || '',
        ...(set.dataType ? { dataType: set.dataType } : {}), createdAt: new Date(), createdBy: uid,
      });
      folders++;
    }
  }
  if (b.classes) {
    for (const rec of await store.records.list('tags', { projectId: fromId })) {
      const tags = (rec.tags || []).map((t: any) => ({ ...t, uuid: uid }));
      if (tags.length) { await store.records.add('tags', { projectId: id, tags }); classes += tags.length; }
    }
  }
  return { folders, classes, standards };
}

export async function updateInspection(store: Store, uid: string, id: string, b: any) {
  const project = await projectFor(store, id, uid, true);
  const d = details(b, true);
  if (b?.standards !== undefined) {
    if (project.sealed && project.amendment?.status !== 'open') { throw new AccessError(409, 'It is sealed: raise a change request to change the standards it applies'); }
    const profileDoc = project.profile?.id ? await store.records.get('asset_profiles', project.profile.id) : null;
    const asset = project.assetId ? await store.records.get('assets', project.assetId).catch(() => null) : null;
    try { d.standards = checkedStandards(profileDoc, b.standards, asset?.eqSubClass || null); } catch (e: any) { throw bad(e.message); }
  }
  if (!Object.keys(d).length) { throw bad('Nothing to change'); }
  await store.records.update('projects', id, () => ({ ...d, lastUpdatedBy: uid }));
  return { id };
}

// ---------- its team

/** The inspection, when the caller may change its team. */
async function teamOf(store: Store, id: string, uid: string): Promise<Doc> {
  const project = await projectFor(store, id, uid, false);
  if (!(await can(uid, 'manage-access', { project }))) {
    throw denied('You can\'t change this inspection\'s team');
  }
  return project;
}

export async function setPerson(store: Store, uid: string, id: string, person: string, b: any) {
  const project = await teamOf(store, id, uid);
  const r = role(b?.role);
  const was = project.people?.[person];
  if (!was) { throw new AccessError(404, 'Not on this inspection\'s team'); }
  if (was.role === 'owner') { throw new AccessError(409, 'Hand the inspection to someone else first'); }
  const keep = (k: string) => b?.[k] !== undefined ? !!b[k] : !!was[k];
  await setTeamRole(store, uid, project, person, r, { extra: { readonly: keep('readonly'), dailyReport: keep('dailyReport') } });
  return { ok: true };
}

export async function removePerson(store: Store, uid: string, id: string, person: string) {
  const project = person !== uid ? await teamOf(store, id, uid) : await projectFor(store, id, uid, false);
  if (project.people?.[person]?.role === 'owner') { throw new AccessError(409, 'Hand the inspection to someone else first'); }
  await leaveTeam(store, uid, project, person);
  return { ok: true };
}

export async function handOver(store: Store, caller: Caller, id: string, b: any) {
  const uid = caller.uid;
  const project = await projectFor(store, id, uid, false);
  if (!(project.people?.[uid]?.role === 'owner' || await isManagerOf(project, uid))) { throw denied('Only its owner can hand an inspection over'); }
  const to = b?.uid;
  if (!okId(to)) { throw bad('Who to hand it to (uid)'); }
  if (!project.people?.[to]) { throw new AccessError(404, 'Not on this inspection\'s team'); }
  // checked above (its lead or an administrator): the lead's role moves, the old lead stays on as an editor
  for (const u of Object.keys(project.people).filter(k => project.people[k].role === 'owner' && k !== to)) {
    await setTeamRole(store, uid, project, u, 'editor', { system: true, extra: { readonly: false } });
  }
  await setTeamRole(store, uid, project, to, 'owner', { system: true, extra: { readonly: false } });
  const [user, me, asset] = await Promise.all([store.records.get('users', to), store.records.get('users', uid),
                                               project.assetId ? store.records.get('assets', project.assetId) : null]);
  if (user?.email) {
    const what = `${esc(asset?.assetName || '')} : ${esc(project.name)}`;
    await store.records.add('mail', { to: [user.email], message: {
      subject: `deepdive change of ownership ${asset?.assetName || ''} : ${project.name}`,
      html: `<b>${esc(nameOf(me) || caller.email || 'A colleague')}</b> has transferred the ownership of <b>${what}</b> to you.<br>`
        + `You are now its owner, and can hand it to someone else from its team page${appUrl() ? ` at <a href="${appUrl()}">${appUrl()}</a>` : ''}.` + FOOTER,
    } });
  }
  return { ok: true };
}

export async function invite(store: Store, caller: Caller, id: string, b: any) {
  const project = await teamOf(store, id, caller.uid);
  const email = text(b?.email, 254).trim().toLowerCase();
  if (!/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(email)) { throw bad('Enter a valid email address'); }
  const r = role(b?.role), readonly = !!b?.readonly, dailyReport = !!b?.dailyReport;
  // an invitation to the inspection's owner, with the team role on it (accepted, it joins them)
  const owner = ownerOf(project)!;
  const teamRole = (await store.records.list('functional_roles', { orgId: owner })).find(x => x.key === TEAM_ROLE[r]);
  const made = await inviteToOrgByEmail(store, caller as any, owner, { email, type: 'guest', grants: [{ roleId: teamRole?.id, scope: { kind: 'inspection', id: project.id } }] });
  // listed on the Team tab while it waits (as before), tied to the invitation: it goes when that is answered or
  // withdrawn (invitations.ts), and withdrawing it here withdraws the invitation
  const listed = (await store.records.list('prospective_members', { projectId: project.id })).find(p => (p.email || '').toLowerCase() === email);
  const entry = { email, projectId: project.id, role: r, readonly, dailyReport, timestamp: new Date(), invited_by: caller.uid, invitationId: made.id };
  if (listed) { await store.records.update('prospective_members', listed.id, () => entry); } else { await store.records.add('prospective_members', entry); }
  return { status: 'invited', inviteId: made.id };
}

async function inviteOf(store: Store, uid: string, inviteId: string): Promise<Doc> {
  const inv = okId(inviteId) ? await store.records.get('prospective_members', inviteId) : null;
  if (!inv || !okId(inv.projectId)) { throw new AccessError(404, 'Invitation not found'); }
  await teamOf(store, inv.projectId, uid).catch(e => { throw e?.status === 404 ? new AccessError(404, 'Invitation not found') : e; });
  return inv;
}

export async function updateInvite(store: Store, uid: string, inviteId: string, b: any) {
  await inviteOf(store, uid, inviteId);
  const set: any = {};
  if (b?.role !== undefined) { set.role = role(b.role); }
  if (b?.readonly !== undefined) { set.readonly = !!b.readonly; }
  if (b?.dailyReport !== undefined) { set.dailyReport = !!b.dailyReport; }
  if (!Object.keys(set).length) { throw bad('Fields: role, readonly, dailyReport'); }
  await store.records.update('prospective_members', inviteId, () => set);
  return { ok: true };
}

export async function removeInvite(store: Store, uid: string, inviteId: string) {
  const inv = await inviteOf(store, uid, inviteId);
  if (inv.invitationId) {
    // the organisation's invitation it stands for, withdrawn too (by who may change the inspection's team)
    await store.records.update('invitations', inv.invitationId, cur => cur.status === 'pending'
      ? { status: 'withdrawn', endedAt: new Date(), endedBy: uid } : null);
  }
  await store.records.remove('prospective_members', inviteId);
  return { ok: true };
}

// ---------- its documents

export async function addDocument(store: Store, uid: string, id: string, b: any) {
  await projectFor(store, id, uid, true);
  const url = text(b?.url, 2000);
  const isPath = !/^https?:\/\//.test(url);
  if (!url || (isPath && (!url.startsWith(`project-documents/${id}/`) || url.includes('..')))) { throw bad('The stored file (url)'); }
  const fileName = text(b?.fileName, 300).trim();
  if (!fileName) { throw bad('Its file name (fileName)'); }
  const docId = await store.addProjectChild(id, 'documents', {
    url, fileName, documentName: text(b?.documentName, 300).trim() || fileName, isCertificate: !!b?.isCertificate,
    createdAt: new Date(), createdBy: uid });
  return { id: docId };
}

export async function removeDocument(store: Store, uid: string, id: string, docId: string) {
  await projectFor(store, id, uid, true);
  if (!(await store.projectChildren(id, 'documents')).some(d => d.id === docId)) { throw new AccessError(404, 'Not found'); }
  await store.removeProjectChild(id, 'documents', docId);
  return { ok: true };
}

export function inspectionRoutes(store: Store) {
  const assets = Router(), inspections = Router(), invites = Router();
  const caller = (res: any): Caller => res.locals.caller || { uid: res.locals.uid };
  const uid = (res: any): string => res.locals.uid;
  assets.post('/:id/inspections', handler(async (req, res) => { res.status(201).json(await createInspection(store, caller(res), req.params.id, req.body)); }));
  inspections.patch('/:id', handler(async (req, res) => { res.json(await updateInspection(store, uid(res), req.params.id, req.body)); }));
  inspections.post('/:id/copy-from', handler(async (req, res) => { res.json(await copySetup(store, uid(res), req.params.id, req.body)); }));
  inspections.put('/:id/people/:uid', handler(async (req, res) => { res.json(await setPerson(store, uid(res), req.params.id, req.params.uid, req.body)); }));
  inspections.delete('/:id/people/:uid', handler(async (req, res) => { res.json(await removePerson(store, uid(res), req.params.id, req.params.uid)); }));
  inspections.post('/:id/owner', handler(async (req, res) => { res.json(await handOver(store, caller(res), req.params.id, req.body)); }));
  inspections.post('/:id/invites', handler(async (req, res) => { res.status(201).json(await invite(store, caller(res), req.params.id, req.body)); }));
  invites.patch('/:inviteId', handler(async (req, res) => { res.json(await updateInvite(store, uid(res), req.params.inviteId, req.body)); }));
  invites.delete('/:inviteId', handler(async (req, res) => { res.json(await removeInvite(store, uid(res), req.params.inviteId)); }));
  inspections.post('/:id/documents', handler(async (req, res) => { res.status(201).json(await addDocument(store, uid(res), req.params.id, req.body)); }));
  inspections.delete('/:id/documents/:docId', handler(async (req, res) => { res.json(await removeDocument(store, uid(res), req.params.id, req.params.docId)); }));
  return { assets, inspections, invites };
}
