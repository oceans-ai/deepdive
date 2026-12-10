/**
 * Assess (the assess-and-decide plan, step 1; docs/ASSESS.md): one view of everything known about each defect of an
 * asset, for whoever decides what to do about it. Built around the defect, not the data source:
 *
 *   a case    one defect over time: the findings linked as the same defect across visits (defectId), with those
 *             linked across methods (together) and other views of it (duplicateOf: counted once);
 *   its place where it is on the asset (finding values: blade, distance from root, side, chord; tower height and
 *             facing; nacelle location; else its tags);
 *   its flags new at the last visit, worse or better than before, seen by more than one method, only an AI's so far
 *             (no one accepted it), not reviewed, not placed, not seen at the last visit (repaired? out of view?),
 *             nothing decided about it yet (recommendations.ts: its decision, the newest standing), seen again after
 *             its recorded repair (maintenance.ts: it came back);
 *   evidence  per case, from providers (EVIDENCE below): each source answers "what do you have for this defect, here,
 *             over this time" in the same shape, so data streams plug in later as one more provider.
 *
 * Who sees what follows the findings: a client only the findings people stood behind (client-view.ts); the AI's
 * alerts are for the people working on the asset.
 *
 *   GET /v1/assets/:id/assess                         its cases, most urgent first, and its visits: its people
 *   GET /v1/assets/:id/assess/cases/:caseId           one case's evidence, by provider
 */
import { Router } from 'express';
import { AccessError, canEditAsset, isStaffIn } from '../access';
import { Store } from './store';
import { handler } from './http';
import { assetFor } from './guards';
import { findingFilterBy } from './client-view';
import { pendingProposal } from '../ai-pending';
import { PLACE_KEYS } from './blade-places';
import { classInfo } from '../jobs/findings';

const fail = (status: number, message: string) => new AccessError(status, message);
const RANK: Record<string, number> = { severe: 3, moderate: 2, minor: 1, none: 0 };
const BY_LEVEL: Record<number, string> = { 1: 'minor', 2: 'moderate', 3: 'severe', 4: 'severe' };

/** A finding's condition: its profile scale's, else by its level. */
export const conditionOf = (f: any): string => (f?.condition && RANK[f.condition] !== undefined ? f.condition : BY_LEVEL[Number(f?.severity) || 0] || 'none');

/** Where a finding is, in words and as its component (blade, tower, nacelle, else none). */
export function placeOf(values: any): { place: Record<string, any>, text: string, component: string | null } {
  const place: Record<string, any> = {};
  PLACE_KEYS.forEach(k => { if (values?.[k] !== undefined && values[k] !== null && values[k] !== '') { place[k] = values[k]; } });
  const parts: string[] = [];
  let component: string | null = null;
  if (place.blade) {
    component = `blade-${String(place.blade).toLowerCase()}`;
    parts.push(`Blade ${place.blade}`);
    if (place.distanceFromRoot !== undefined) { parts.push(`${place.distanceFromRoot} m from root`); }
    if (place.bladeSide) { parts.push(String(place.bladeSide)); }
    if (place.chordPosition !== undefined) { parts.push(`chord ${place.chordPosition}`); }
  } else if (place.towerHeight !== undefined || place.towerFacing) {
    component = 'tower';
    parts.push('Tower');
    if (place.towerHeight !== undefined) { parts.push(`${place.towerHeight} m up`); }
    if (place.towerFacing) { parts.push(`facing ${place.towerFacing}`); }
  } else if (place.nacelleLocation) {
    component = 'nacelle';
    parts.push(`Nacelle: ${place.nacelleLocation}`);
  } else if (values?.jacketMember || values?.jacketFace) {
    // an offshore jacket (api/jacket-map.ts): its member and face, at an elevation
    component = `jacket:${values.jacketMember || values.jacketFace}`;
    if (values.jacketMember) { parts.push(`Member ${values.jacketMember}`); place.jacketMember = values.jacketMember; }
    if (values.jacketFace) { parts.push(`face ${values.jacketFace}`); place.jacketFace = values.jacketFace; }
    if (values.elevation !== undefined && values.elevation !== null && values.elevation !== '') { parts.push(`${values.elevation} m`); place.elevation = values.elevation; }
  } else if (values?.elevation !== undefined && values?.elevation !== null && values?.elevation !== '') {
    // a substructure (api/subsea-map.ts): an elevation and a clock position
    component = 'substructure';
    place.elevation = values.elevation;
    parts.push(`Elevation ${values.elevation} m`);
    if (values.clockPosition) { parts.push(`${values.clockPosition} o'clock`); place.clockPosition = values.clockPosition; }
  }
  return { place, text: parts.join(' · '), component };
}

/** Where a finding is when its values don't say (other packs): its module on a plant (solar), else its tags. */
function placeOfOther(f: any, tagName: (id: string) => string | null): { place: Record<string, any>, text: string, component: string | null } {
  if (f.module?.id) {
    const label = f.module.label || Object.values(f.module.names || {}).filter(Boolean).join(' · ') || f.module.id;
    // where on the plant layout (its module's centre, as the layout's modules are found: frontend models/plant-tags.ts)
    const at = f.module.x != null && !f.module.outside ? { x: f.module.x, y: f.module.y, layoutId: f.module.layoutId || null } : null;
    return { place: { module: f.module.id, ...(at ? { moduleAt: at } : {}) }, text: `Module ${label}`, component: `module:${f.module.id}` };
  }
  // each tag once (one set by hand is in assetTagIds too)
  const tags = Array.from(new Set<string>([...(f.manualTagIds || []), ...(f.assetTagIds || [])])).filter((t: string) => !(f.excludedTagIds || []).includes(t));
  const named = tags.map(t => ({ id: t, name: tagName(t) })).filter(t => t.name) as { id: string, name: string }[];
  if (named.length) { return { place: { tagId: named[0].id }, text: named.map(t => t.name).join(' · '), component: `tag:${named[0].id}` }; }
  return { place: {}, text: '', component: null };
}

const dateOfVisit = (p: any) => String(p?.inspectionDate || '').slice(0, 10);

/** An asset's cases: its findings (as this person sees them) grouped by defect, flagged, most urgent first. */
export async function casesOf(store: Store, uid: string, asset: any) {
  const projects = (await store.records.list('projects', { assetId: asset.id })).filter((p: any) => !p.deleted && !p.deletedBy);
  const visits = projects.map((p: any) => ({ projectId: p.id, name: p.name || '', date: dateOfVisit(p), sealed: !!p.sealed }))
    .filter(v => v.date).sort((a, b) => a.date.localeCompare(b.date));
  const dateOf = new Map(visits.map(v => [v.projectId, v.date] as [string, string]));
  const lastDate = visits.length ? visits[visits.length - 1].date : null;
  // the latest visit of each inspection type (else method): a defect is "not seen at the last visit" or "new" against
  // the visits that would have seen it, so a UT campaign or a tower visual doesn't mark the blade defects as gone
  const withUt = new Set((await store.records.list('ut_readings', { assetId: asset.id }).catch(() => [] as any[])).map((r: any) => r.projectId));
  const withFindings = new Set((await store.records.list('findings', { assetId: asset.id })).filter((f: any) => !f.deleted).map((f: any) => f.projectId));
  // an untyped one holding UT readings and no findings (a campaign made with Custom) is a thickness inspection (summaries.ts)
  const kindOf = new Map(projects.map((p: any) => [p.id, p.inspectionTypeKey || ((p.hasThickness || withUt.has(p.id)) && !withFindings.has(p.id) ? 'thickness' : p.projectType || 'visual')] as [string, string]));
  const lastOfKind = new Map<string, string>(), visitsOfKind = new Map<string, number>();
  visits.forEach(v => { const k = kindOf.get(v.projectId)!; lastOfKind.set(k, v.date); visitsOfKind.set(k, (visitsOfKind.get(k) || 0) + 1); });
  const shown = findingFilterBy(store, uid);
  const wind = ['wind-turbine', 'floating-wind-turbine'].includes(asset.assetClass || asset.assetType || '');
  const tagNames = new Map((await store.records.list('asset_tags', { assetId: asset.id }).catch(() => [] as any[])).map((t: any) => [t.id, t.name || ''] as [string, string]));
  const all = (await store.records.list('findings', { assetId: asset.id }))
    .filter((f: any) => !f.deleted && !f.deletedBy && f.status !== 'rejected' && f.decision !== 'rejected' && dateOf.has(f.projectId));
  const ok = await Promise.all(all.map(shown));
  const seen = all.filter((_, i) => ok[i]);
  // other views of one defect counted once, under the main view
  const views = new Map<string, number>();
  const main = seen.filter((f: any) => { if (f.duplicateOf) { views.set(f.duplicateOf, (views.get(f.duplicateOf) || 0) + 1); return false; } return true; });
  // one case per defect: its chain over visits (defectId), joined with the findings linked across methods (together)
  const parent = new Map<string, string>();
  const root = (x: string): string => { let r = x; while (parent.has(r) && parent.get(r) !== r) { r = parent.get(r)!; } return r; };
  const join = (a: string, b: string) => { const ra = root(a), rb = root(b); if (ra !== rb) { parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb); } };
  const keyOf = (f: any) => `d:${f.defectId || f.id}`;
  main.forEach((f: any) => { parent.set(keyOf(f), parent.get(keyOf(f)) || keyOf(f)); });
  main.forEach((f: any) => { if (f.together?.id) { parent.set(`t:${f.together.id}`, parent.get(`t:${f.together.id}`) || `t:${f.together.id}`); join(keyOf(f), `t:${f.together.id}`); } });
  // what has been decided about each defect (recommendations.ts): the newest one still standing, as this person sees them
  const { listFor } = require('./recommendations');
  const recs: any[] = (await listFor(store, uid, asset)).filter((r: any) => !['rejected', 'cancelled'].includes(r.status));
  const groups = new Map<string, any[]>();
  main.forEach((f: any) => { const k = root(keyOf(f)); groups.set(k, [...(groups.get(k) || []), f]); });

  const cases = [...groups.entries()].map(([key, fs]) => {
    const history = fs.map((f: any) => ({ findingId: f.id, projectId: f.projectId, date: dateOf.get(f.projectId)!, defectClass: f.defectClass || '',
                                          severity: Number(f.severity) || 0, severityLabel: f.severityLabel || '', condition: conditionOf(f),
                                          method: f.kind === 'thermal' ? 'thermal' : 'visual', reviewStatus: f.reviewStatus || 'unreviewed',
                                          aiPending: pendingProposal(f), imageId: f.imageId || null, evidenceId: f.evidenceId || null, views: views.get(f.id) || 0 }))
      .sort((a, b) => a.date.localeCompare(b.date) || RANK[a.condition] - RANK[b.condition]);
    const lastSeen = history[history.length - 1].date, firstSeen = history[0].date;
    const atLast = history.filter(h => h.date === lastSeen);
    const latest = atLast.reduce((a, b) => (RANK[b.condition] > RANK[a.condition] ? b : a));
    const before = history.filter(h => h.date < lastSeen);
    const prev = before.length ? before.filter(h => h.date === before[before.length - 1].date).reduce((a, b) => (RANK[b.condition] > RANK[a.condition] ? b : a)) : null;
    // its place: the latest finding's, else the most recent one that has one
    const placed = [...fs].sort((a: any, b: any) => (dateOf.get(b.projectId) || '').localeCompare(dateOf.get(a.projectId) || ''))
      .map((f: any) => { const p = placeOf(f.values); return p.text ? p : placeOfOther(f, id => tagNames.get(id) || null); }).find(p => p.text) || { place: {}, text: '', component: null };
    const tagIds = Array.from(new Set(fs.flatMap((f: any) => [...(f.assetTagIds || []), ...(f.manualTagIds || [])]))) as string[];
    const methods = Array.from(new Set(history.map(h => h.method)));
    const caseId = key.slice(2);
    const rec = recs.find((x: any) => (x.caseIds || []).includes(caseId)) || null;
    const decision = rec ? { id: rec.id, action: rec.action, method: rec.method || null, status: rec.status, urgency: rec.urgency, critical: !!rec.critical,
                             outcome: rec.outcome ? { kind: rec.outcome.kind, completedAt: rec.outcome.completedAt } : null } : null;
    // repaired or replaced (maintenance.ts), and seen again at a visit after: it came back
    const fixed = recs.filter((x: any) => (x.caseIds || []).includes(caseId) && ['repaired', 'replaced'].includes(x.outcome?.kind))
      .map((x: any) => String(x.outcome.completedAt || '').slice(0, 10)).sort().pop() || null;
    // the type of inspection it was last seen in, and the latest visit of that type
    const lastKind = kindOf.get(latest.projectId) || 'visual';
    const lastKindDate = lastOfKind.get(lastKind) || lastDate;
    const flags = {
      new: firstSeen === lastKindDate && (visitsOfKind.get(lastKind) || 0) > 1,
      worse: !!prev && RANK[latest.condition] > RANK[prev.condition],
      better: !!prev && RANK[latest.condition] < RANK[prev.condition],
      multiMethod: methods.length > 1,
      aiOnly: atLast.every(h => h.aiPending),
      unreviewed: atLast.some(h => h.reviewStatus === 'unreviewed' && !h.aiPending),
      notPlaced: !placed.text && !tagIds.length,
      notSeenLast: !!lastKindDate && lastSeen < lastKindDate,
      undecided: !decision,
      cameBack: !!fixed && lastSeen > fixed,
    };
    // most urgent first: worst condition now, then getting worse, then new, then not yet decided by anyone
    const rank = RANK[latest.condition] * 100 + (flags.cameBack ? 60 : 0) + (flags.worse ? 40 : 0) + (flags.new ? 20 : 0) + (flags.multiMethod ? 10 : 0)
      + (flags.unreviewed || flags.aiOnly ? 5 : 0) + (flags.undecided ? 3 : 0) - (flags.notSeenLast ? 50 : 0);
    return { id: caseId, decision, defectClass: latest.defectClass, condition: latest.condition, severity: latest.severity, severityLabel: latest.severityLabel,
             latestFindingId: latest.findingId, latestProjectId: latest.projectId, firstSeen, lastSeen, visits: new Set(history.map(h => h.date)).size,
             methods, place: placed.place, placeText: placed.text, component: placed.component, tagIds, flags, rank, history };
  });
  // a CML thinning toward its tmin is a case too (the rule of 2026-12-01: UT everywhere; decided: "make it a case"):
  // at or below tmin, or under two years of life left at its rate; its readings are its history, visit by visit
  cases.push(...await utCases(store, asset, recs, tagNames, uid));
  cases.sort((a, b) => b.rank - a.rank || a.defectClass.localeCompare(b.defectClass));
  // the turbine's sizes for the map: its model's, else from the farthest finding (as the blade and tower maps do)
  const model = (await store.records.list('models', { assetId: asset.id })).find((m: any) => !m.deleted && m.kind === 'turbine' && m.turbine?.spec);
  const sp = model?.turbine?.spec || {};
  const far = (k: string) => Math.max(0, ...cases.map(c => Number(c.place[k]) || 0));
  const roundUp = (v: number, d: number) => (v > 0 ? Math.ceil(Math.round(v * 1.1 * 1000) / 1000 / 5) * 5 : d);
  const sizes = { bladeLength: Number(sp.bladeLength) || roundUp(far('distanceFromRoot'), 50),
                  towerHeight: Number(sp.hubHeight) ? Math.max(1, Number(sp.hubHeight) - Number(sp.nacelleHeight || 0) / 2) : roundUp(far('towerHeight'), 80),
                  from: model ? 'model' : 'findings', modelId: model?.id || null };
  // the places the defects are at, for the filter and the "by place" view (other packs than wind)
  const partsMap = new Map<string, { key: string, label: string, count: number }>();
  for (const c of cases) {
    const key = c.component || 'none';
    const label = !c.component ? 'Not placed' : c.component.startsWith('tag:') ? (tagNames.get(c.component.slice(4)) || 'A tag')
      : c.component.startsWith('module:') ? c.placeText : c.component.startsWith('jacket:') ? `Member ${c.component.slice(7)}`
      : c.component === 'substructure' ? 'Substructure' : c.component === 'tower' ? 'Tower' : c.component === 'nacelle' ? 'Nacelle'
      : c.component.startsWith('blade-') ? `Blade ${c.component.slice(6).toUpperCase()}` : c.component;
    const p = partsMap.get(key) || { key, label, count: 0 };
    p.count++;
    partsMap.set(key, p);
  }
  const places = [...partsMap.values()].sort((a, b) => (a.key === 'none' ? 1 : b.key === 'none' ? -1 : a.label.localeCompare(b.label)));
  const anyModel = !!(await store.records.list('models', { assetId: asset.id }).catch(() => [] as any[])).find((m: any) => !m.deleted);
  return { asset: { id: asset.id, name: asset.assetName || asset.name || '', assetClass: asset.assetClass || asset.assetType || null },
           kind: wind ? 'wind' : 'other', visits, lastVisit: lastDate, sizes, places, hasModel: anyModel, cases };
}

/** UT cases: each CML at or below tmin, or with under LOW_LIFE_YEARS of life left (api/thickness.ts thicknessOf). */
export const LOW_LIFE_YEARS = 2;
async function utCases(store: Store, asset: any, recs: any[], tagNames: Map<string, string>, uid: string): Promise<any[]> {
  const d: any = await require('./thickness').thicknessOf(store, asset, null, uid).catch(() => null);
  if (!d?.cmls?.length) { return []; }
  const out: any[] = [];
  for (const a of (d.assessment?.cmls || [])) {
    const life = a.remainingLife ?? null;
    const below = a.state === 'below-tmin', low = life !== null && life < LOW_LIFE_YEARS;
    if (!below && !low) { continue; }
    const rs = (d.readings || []).filter((r: any) => r.tagId === a.tagId && r.date).sort((x: any, y: any) => String(x.date).localeCompare(String(y.date)));
    if (!rs.length) { continue; }
    const last = rs[rs.length - 1];
    const condOf = (r: any) => a.tmin !== null && a.tmin !== undefined && r.value <= a.tmin ? 'severe' : r === last && low ? 'moderate' : 'minor';
    const history = rs.map((r: any) => ({ findingId: null, projectId: r.projectId, date: String(r.date).slice(0, 10), defectClass: 'Wall thinning (UT)',
                                          severity: 0, severityLabel: `${r.value} mm`, condition: condOf(r), method: r.method === 'PAUT' ? 'paut' : 'ut', reviewStatus: 'checked',
                                          aiPending: false, imageId: null, evidenceId: null, views: 0, value: r.value }));
    const caseId = `ut-${a.tagId}`;
    const rec = recs.find((x: any) => (x.caseIds || []).includes(caseId)) || null;
    const decision = rec ? { id: rec.id, action: rec.action, method: rec.method || null, status: rec.status, urgency: rec.urgency, critical: !!rec.critical,
                             outcome: rec.outcome ? { kind: rec.outcome.kind, completedAt: rec.outcome.completedAt } : null } : null;
    const prev = history.length > 1 ? history[history.length - 2] : null, latest = history[history.length - 1];
    const flags = { new: false, worse: !!prev && RANK[latest.condition] > RANK[prev.condition], better: false, multiMethod: false, aiOnly: false,
                    unreviewed: false, notPlaced: false, notSeenLast: false, undecided: !decision, cameBack: false, ut: true };
    const name = tagNames.get(a.tagId) || 'A CML';
    out.push({ id: caseId, kind: 'ut', decision, defectClass: 'Wall thinning (UT)', condition: latest.condition, severity: 0,
               severityLabel: below ? `At or below tmin: ${last.value} mm (tmin ${a.tmin} mm)` : `${last.value} mm, about ${Math.round(life * 10) / 10} years left (tmin ${a.tmin} mm)`,
               latestFindingId: null, latestProjectId: last.projectId, firstSeen: history[0].date, lastSeen: latest.date, visits: history.length,
               methods: [...new Set(history.map((h: any) => h.method))], place: {}, placeText: name, component: `tag:${a.tagId}`, tagIds: [a.tagId], flags,
               rank: RANK[latest.condition] * 100 + (flags.worse ? 40 : 0) + (flags.undecided ? 3 : 0),
               ut: { tmin: a.tmin ?? null, rate: Math.max(...[a.shortRate, a.longRate].filter((v: any) => v !== null && v !== undefined), 0) || null, remainingLife: life, next: a.next || null },
               history });
  }
  // PEC screening (issue #4): a CML whose latest PEC wall asks for UT follow-up, and has had no UT or PAUT reading since,
  // is a case of its own ("measure the wall here"); it never enters the rates above
  const byTag = new Map((d.assessment?.cmls || []).map((a: any) => [a.tagId, a]));
  const pecByTag = new Map<string, any[]>();
  (d.pec || []).forEach((p: any) => pecByTag.set(p.tagId, [...(pecByTag.get(p.tagId) || []), p]));
  for (const [tagId, ps] of pecByTag) {
    const last = ps[ps.length - 1];
    if (!last?.screen) { continue; }
    const measuredSince = (d.readings || []).some((r: any) => r.tagId === tagId && String(r.date) >= String(last.date));
    if (measuredSince) { continue; }
    const a: any = byTag.get(tagId) || {};
    const atTmin = a.tmin !== null && a.tmin !== undefined && last.value <= a.tmin;
    const history = ps.map((p: any) => ({ findingId: null, projectId: p.projectId, date: String(p.date).slice(0, 10), defectClass: 'Wall loss indicated (PEC)',
                                          severity: 0, severityLabel: `${p.wallPercent ?? '—'} % of nominal (${p.value} mm average)`,
                                          condition: p.screen ? (atTmin && p === last ? 'severe' : 'moderate') : 'minor', method: 'pec', reviewStatus: 'checked',
                                          aiPending: false, imageId: null, evidenceId: null, views: 0, value: p.value }));
    const caseId = `pec-${tagId}`;
    const rec = recs.find((x: any) => (x.caseIds || []).includes(caseId)) || null;
    const decision = rec ? { id: rec.id, action: rec.action, method: rec.method || null, status: rec.status, urgency: rec.urgency, critical: !!rec.critical,
                             outcome: rec.outcome ? { kind: rec.outcome.kind, completedAt: rec.outcome.completedAt } : null } : null;
    const latest = history[history.length - 1], prev = history.length > 1 ? history[history.length - 2] : null;
    const flags = { new: history.length === 1, worse: !!prev && RANK[latest.condition] > RANK[prev.condition], better: false, multiMethod: false, aiOnly: false,
                    unreviewed: false, notPlaced: false, notSeenLast: false, undecided: !decision, cameBack: false, ut: true, pec: true };
    out.push({ id: caseId, kind: 'ut', decision, defectClass: 'Wall loss indicated (PEC)', condition: latest.condition, severity: 0,
               severityLabel: `PEC ${last.wallPercent ?? '—'} % of nominal (${last.value} mm average): measure the wall here with UT`,
               latestFindingId: null, latestProjectId: last.projectId, firstSeen: history[0].date, lastSeen: latest.date, visits: history.length,
               methods: ['pec'], place: {}, placeText: tagNames.get(tagId) || 'A CML', component: `tag:${tagId}`, tagIds: [tagId], flags,
               rank: RANK[latest.condition] * 100 + (flags.worse ? 40 : 0) + (flags.undecided ? 3 : 0),
               ut: { tmin: a.tmin ?? null, rate: null, remainingLife: null, next: null, pec: { wallPercent: last.wallPercent, footprint: last.footprint, insulation: last.insulation } },
               history });
  }
  return out;
}

/** One source of evidence for a case: what it holds for this defect, here, over this time. Data streams add one. */
interface EvidenceContext { store: Store, uid: string, asset: any, case: any, findings: any[], staff: boolean }
interface Provider { key: string, title: string, collect: (c: EvidenceContext) => Promise<any[]> }

const EVIDENCE: Provider[] = [
  // what people and engines outlined, visit by visit: each finding with its picture, outline, measurements and notes
  { key: 'findings', title: 'Findings', collect: async ({ findings }) => findings.map((f: any) => ({
      findingId: f.id, projectId: f.projectId, imageId: f.imageId || null, evidenceId: f.evidenceId || null, method: f.kind === 'thermal' ? 'thermal' : 'visual',
      defectClass: f.defectClass || '', severity: Number(f.severity) || 0, severityLabel: f.severityLabel || '', condition: conditionOf(f),
      geometry: f.geometry || null, measurements: f.measurements || null, values: f.values || null, note: f.note || '',
      reviewStatus: f.reviewStatus || 'unreviewed', origin: f.origin || null, aiPending: pendingProposal(f),
      confidence: typeof f.confidence === 'number' ? f.confidence : null, check: f.check || null, thermal: f.thermal ? { deltaT: f.thermal.deltaT ?? null, max: f.thermal.max ?? null } : null,
      otherViews: (f.otherViews || []).map((v: any) => v.imageId).filter(Boolean), linkedBy: f.linkedByName || null })) },
  // what its inspection's class says: the level's description and action (the profile's, as the inspection kept it)
  { key: 'standard', title: 'What the class says', collect: async ({ store, findings, case: c }) => {
      const latest = findings.find((f: any) => f.id === c.latestFindingId) || findings[findings.length - 1];
      if (!latest) { return []; }
      const tags = await store.records.list('tags', { projectId: latest.projectId });
      const cls = tags.flatMap((d: any) => d.tags || []).find((c: any) => c.tag === latest.defectClass);
      if (!cls) { return []; }
      const level = (cls.levels || []).find((l: any) => Number(l.level) === Number(latest.severity));
      const info = (await classInfo(store, latest.projectId))[latest.defectClass];
      return [{ defectClass: cls.tag, classKey: info?.classKey || null, description: cls.description || '', reference: cls.reference || null, standards: cls.standards || [],
                level: level ? { level: level.level, label: level.label || level.title || '', condition: level.condition || null, description: level.description || '', action: level.action || '' } : null }];
    } },
  // every picture of where it is, marked or not, from every visit (assess-pictures.ts): what tells why
  { key: 'pictures', title: 'Other pictures of this place', collect: async ({ store, uid, asset, case: c, findings }) => {
      const imageIds = new Set<string>(findings.map((f: any) => f.imageId).filter(Boolean));
      const at = (c.place as any)?.moduleAt;
      const ap = require('./assess-pictures');
      const pl = (c.place || {}) as any;
      const pics = at ? await ap.picturesOfModule(store, asset, at, imageIds, uid)
        : pl.blade || pl.towerHeight !== undefined ? await ap.picturesOfTurbinePlace(store, asset, pl, imageIds, uid) : [];
      // crops from the originals (made in the background the first time: the page asks again)
      if (pics.length) { (c as any).cropsMaking = await ap.withCrops(store, pics, { uid, orgId: asset.ownerOrg || asset.domain || '', assetId: asset.id, caseId: c.id }); }
      return pics;
    } },
  // what happened to the asset since it was first seen: repairs, replacements, maintenance, storms
  { key: 'events', title: 'Since it was first seen', collect: async ({ store, asset, case: c }) =>
      (await store.records.list('asset_events', { assetId: asset.id })).filter((e: any) => !e.deleted && String(e.date || '') >= c.firstSeen)
        .filter((e: any) => !(e.tagIds || []).length || !c.tagIds.length || (e.tagIds || []).some((t: string) => c.tagIds.includes(t)))
        .map((e: any) => ({ id: e.id, type: e.type, date: e.date, title: e.title || '', note: e.note || '' })).sort((a: any, b: any) => a.date.localeCompare(b.date)) },
  // the AI's view of its growth: progression alerts on its findings (for the people working on the asset)
  { key: 'alerts', title: 'Growth alerts', collect: async ({ store, asset, findings, staff }) => {
      if (!staff) { return []; }
      const ids = new Set(findings.map((f: any) => f.id));
      return (await store.records.list('ai_alerts', { assetId: asset.id })).filter((a: any) => ids.has(a.findingId))
        .map((a: any) => ({ id: a.id, status: a.status, label: a.label, reason: a.reason, date: a.date, fromDate: a.fromDate, ratePerYear: a.ratePerYear ?? null }));
    } },
];

export async function caseEvidence(store: Store, uid: string, asset: any, caseId: string) {
  const all = await casesOf(store, uid, asset);
  const c = all.cases.find(x => x.id === caseId);
  if (!c) { throw fail(404, 'No such case'); }
  const findings = (await Promise.all(c.history.filter((h: any) => h.findingId).map((h: any) => store.records.get('findings', h.findingId)))).filter(Boolean) as any[];
  const staff = (await canEditAsset(asset, uid)) || (!!asset.domain && await isStaffIn(asset.domain, uid));
  const ctx: EvidenceContext = { store, uid, asset, case: c, findings, staff };
  const sources = await Promise.all(EVIDENCE.map(async p => ({ key: p.key, title: p.title, items: await p.collect(ctx).catch(() => []) })));
  return { case: c, visits: all.visits, sources };
}

export function assessRoutes(store: Store): Router {
  const r = Router();
  r.get('/v1/assets/:id/assess', handler(async (req: any, res) => {
    const asset = await assetFor(store, req.params.id, res.locals.uid, false);
    res.json(await casesOf(store, res.locals.uid, asset));
  }));
  r.get('/v1/assets/:id/assess/cases/:caseId', handler(async (req: any, res) => {
    const asset = await assetFor(store, req.params.id, res.locals.uid, false);
    res.json(await caseEvidence(store, res.locals.uid, asset, String(req.params.caseId)));
  }));
  return r;
}
