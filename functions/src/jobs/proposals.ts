/**
 * Proposed changes to an organisation's asset class profile, from its inspections (frontend/src/app/models/profile.ts).
 *
 * An inspection made from a profile gets the profile's defect classes (tags/{id}: {projectId, tags: [...]}, each
 * class with profileClassKey). When the inspection team adds a class or changes one, the change applies to that
 * inspection straight away and is raised here as profile_proposals/{projectId}__{tagId} for the organisation's
 * standards reviewers:
 *   add     a class the profile doesn't have (by name)
 *   change  a profile class whose name, description, methods (what it applies to) or levels (label, action) now differ from the profile version
 *           the inspection used
 * A proposal follows the inspection: changing the class again updates it, undoing the change or removing the class
 * withdraws it, and a change that the profile already has (accepted from another inspection) isn't raised.
 * Decided proposals stay as decided unless the class changes again. What is raised depends on the profile's
 * changePolicy (open: proposals and classes kept to the inspection; proposals: proposals only; locked: nothing).
 *
 * A class the team keeps to the inspection (local, with a reason and the standard class it falls under, rollsUpTo)
 * isn't proposed; it is listed in inspection_classes/{projectId}__{tagId} so reviewers see which ones are in use and
 * can take common ones into the standard.
 *
 * When reviewers decide (proposalDecided):
 *   accepted  the inspection's class gets the new class's key (resultClassKey), so its findings count under it
 *   merged    the class is kept to the inspection, falling under the class it is the same as
 *   rejected  the class is kept to the inspection, falling under the class the reviewer chose (rollsUpTo), if any
 *
 * As job handlers (handlers.ts explains how they run), written against the store. Each run reads the inspection's classes as they are now, so a late run can't raise a proposal undone since.
 */
import { Store } from '../api/store';
import { classMethods, guessMethods } from '../methods';
import { Handler } from './handlers';
import { same } from './same';

interface Level { level: number; label: string; action: string; condition: string | null; }

/** open | proposals | locked (older versions carry locked: true). */
export const policyOf = (p: any): string => p?.changePolicy || (p?.locked ? 'locked' : 'open');

const nameKey = (s: any) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
const levelsOf = (ls: any[]): Level[] => (ls || []).map(l => ({
  level: Number(l.level), label: String(l.title ?? l.label ?? ''), action: String(l.action || ''), condition: l.condition || null,
})).sort((a, b) => a.level - b.level);
const levelText = (ls: Level[]) => JSON.stringify(ls.map(l => [l.level, l.label, l.action]));

/** A profile class as the inspection would show it. */
function classContent(profile: any, d: any) {
  return { name: d.name || '', description: d.description || '', methods: classMethods(d), levels: levelsOf(d.levels?.length ? d.levels : profile.severityScale?.levels) };
}

type Content = { name: string, description: string, methods: string[], levels: Level[] };

function differences(a: Content, b: Content): string[] {
  const out: string[] = [];
  if (nameKey(a.name) !== nameKey(b.name)) { out.push('name'); }
  if ((a.description || '').trim() !== (b.description || '').trim()) { out.push('description'); }
  if (a.methods.join() !== b.methods.join()) { out.push('methods'); }
  if (levelText(a.levels) !== levelText(b.levels)) { out.push('levels'); }
  return out;
}

async function userName(store: Store, uid: string | undefined): Promise<string> {
  if (!uid) { return ''; }
  const u = await store.user(uid);
  return u?.displayName || u?.name || [u?.firstName, u?.lastName].filter(Boolean).join(' ') || u?.email || '';
}

/** The inspection's defect classes as they are now (tags/{id}: {projectId, tags}). */
async function classesOf(store: Store, projectId: string): Promise<any[]> {
  return (await store.records.list('tags', { projectId })).flatMap(d => d.tags || []);
}

/** Raise, update or withdraw the inspection's proposals, and list the classes it keeps to itself. How many writes. */
export async function syncProposals(store: Store, projectId: string, classes?: any[]): Promise<number> {
  const db = store.records;
  if (!classes) { classes = await classesOf(store, projectId); }
  const project = await store.project(projectId);
  const used = project?.profile;
  const existing = await db.list('profile_proposals', { projectId });
  const existingLocal = await db.list('inspection_classes', { projectId });
  const writes: ((tx: any) => void)[] = [];
  const keep = new Set<string>();
  const localIds = new Set<string>();

  if (used?.key && project?.domain) {
    const versions = await db.list('asset_profiles', { domain: project.domain, key: used.key });
    const base = versions.find(v => v.version === used.version);
    const active = versions.find(v => v.status === 'active') || versions.sort((a, b) => b.version - a.version)[0];
    // classes kept to the inspection, for reviewers to see (whatever the policy: they are in use)
    for (const c of classes.filter(x => x && x.id && x.status !== 'deleted' && x.local)) {
      const id = `${projectId}__${c.id}`;
      localIds.add(id);
      const data = {
        domain: project.domain, profileKey: used.key, projectId, projectName: project.name || '', assetId: project.assetId || null,
        tagId: c.id, name: c.tag || '', nameKey: nameKey(c.tag), description: c.description || '', reason: c.localReason || '',
        rollsUpTo: c.rollsUpTo || null };
      const prior = existingLocal.find(d => d.id === id);
      if (prior && Object.keys(data).every(k => same((prior as any)[k], (data as any)[k]))) { continue; }
      writes.push(tx => tx.set('inspection_classes', id, { ...data, updatedAt: store.now() }));
    }
    if (base && active && policyOf(active) !== 'locked') {
      const activeByKey = new Map<string, any>((active.defectClasses || []).map((d: any) => [d.key, d]));
      const activeByName = new Map<string, any>((active.defectClasses || []).map((d: any) => [nameKey(d.name), d]));
      for (const c of classes.filter(x => x && x.id && x.status !== 'deleted' && !x.local)) {
        const mine = { name: c.tag || '', description: c.description || '', methods: classMethods(c), levels: levelsOf(c.levels) };
        const baseClass = c.profileClassKey ? (base.defectClasses || []).find((d: any) => d.key === c.profileClassKey) : null;
        let proposal: any = null;
        if (baseClass) {
          const original = classContent(base, baseClass);
          const changes = differences(original, mine);
          const now = activeByKey.get(baseClass.key);
          if (changes.length && !(now && !differences(classContent(active, now), mine).length)) {
            proposal = { kind: 'change', classKey: baseClass.key, original, changes };
          }
        } else if (c.profileClassKey && activeByKey.has(c.profileClassKey)) {
          // taken into the standard after this inspection was made (accepted from it): nothing to propose
        } else if (!activeByName.has(nameKey(c.tag))) {
          proposal = { kind: 'add', classKey: null, original: null, changes: ['name'] };
        }
        if (!proposal) { continue; }
        const id = `${projectId}__${c.id}`;
        keep.add(id);
        const prior = existing.find(d => d.id === id);
        const proposed = { name: mine.name, description: mine.description, methods: mine.methods, levels: mine.levels };
        // a decision stands until the class changes again
        // (proposals made before classes had methods: the guessed methods are no change)
        const was = prior?.proposed && !prior.proposed.methods ? { ...prior.proposed, methods: guessMethods(prior.proposed.name).sort() } : prior?.proposed;
        if (prior && prior.status !== 'withdrawn' && same(was, proposed) && prior.kind === proposal.kind) { continue; }
        const by = c.lastModifiedBy || c.uuid || project.createdBy || null;
        const data = {
          domain: project.domain, profileKey: used.key, profileVersion: used.version, ...proposal, proposed,
          projectId, projectName: project.name || '', assetId: project.assetId || null, tagId: c.id,
          proposedBy: by, proposedByName: await userName(store, by), proposedAt: store.now(),
          status: 'open', decidedBy: null, decidedAt: null, decisionNote: '', resultVersion: null, mergedInto: null,
        };
        writes.push(tx => tx.set('profile_proposals', id, data));
      }
    }
  }
  // undone or removed in the inspection (or the profile now has it): withdraw what is still open
  existing.filter(d => !keep.has(d.id) && d.status === 'open')
    .forEach(d => writes.push(tx => tx.update('profile_proposals', d.id, { status: 'withdrawn', decidedAt: store.now() })));
  existingLocal.filter(d => !localIds.has(d.id)).forEach(d => writes.push(tx => tx.remove('inspection_classes', d.id)));
  if (writes.length) { await db.transaction(async tx => { writes.forEach(w => w(tx)); }); }
  return writes.length;
}

/** Apply a reviewer's decision to the inspection's class (see the top of this file), to its classes as they are now. */
export async function applyDecision(store: Store, p: any): Promise<void> {
  for (const d of await store.records.list('tags', { projectId: p.projectId })) {
    if (!(d.tags || []).some((t: any) => t.id === p.tagId)) { continue; }
    await store.records.update('tags', d.id, now => {
      const tags: any[] = [...(now.tags || [])];
      const i = tags.findIndex(t => t.id === p.tagId);
      if (i < 0) { return null; }
      const t = { ...tags[i] };
      if (p.status === 'accepted') {
        if (p.kind !== 'add' || !p.resultClassKey) { return null; }
        Object.assign(t, { profileClassKey: p.resultClassKey, local: false, rollsUpTo: null });
      } else {
        Object.assign(t, { local: true, rollsUpTo: p.status === 'merged' ? p.mergedInto || null : p.rollsUpTo || null,
                           localReason: p.status === 'merged' ? 'Same as a standard class' : `Not taken into the standard${p.decisionNote ? ': ' + p.decisionNote : ''}` });
      }
      if (same(t, tags[i])) { return null; }   // applied already (a repeated run)
      tags[i] = t;
      return { tags };
    });
    return;
  }
}

/** Reviewers decided a proposal: the inspection's class follows. */
export const proposalDecided: Handler = {
  name: 'proposal-decided', kind: 'profile_proposals', on: ['update'],
  async run(store, c) {
    if (!c.before || !c.after || c.before.status === c.after.status || !['accepted', 'merged', 'rejected'].includes(c.after.status)) { return; }
    // the decision as it is now (decided again since: that run applies it)
    const now = await store.records.get('profile_proposals', c.id);
    if (now && now.status === c.after.status) { await applyDecision(store, now); }
  },
};

/** An inspection's defect classes changed: its proposals follow. */
export const proposeProfileChanges: Handler = {
  name: 'propose-profile-changes', kind: 'tags', on: ['create', 'update', 'delete'],
  async run(store, c) {
    const projectId = (c.after || c.before)?.projectId;
    if (projectId) { await syncProposals(store, projectId); }
  },
};

export const PROPOSAL_HANDLERS: Handler[] = [proposalDecided, proposeProfileChanges];
