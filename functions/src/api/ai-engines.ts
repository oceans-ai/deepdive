/**
 * The AI engines an organisation can use (the AI plan, step F1; docs/AI.md): the installation's own (built in: its
 * defect detectors, its self-hosted language model) and engines the organisation registers itself (its own detector or
 * classifier behind the platform's contract; a hosted or self-hosted language model behind the OpenAI-compatible chat
 * API). Every finding an engine proposes records which engine, model and version (findings' `ai`).
 *
 *   GET    /v1/orgs/:orgId/ai/engines              built-in and the organisation's: its staff
 *   POST   /v1/orgs/:orgId/ai/engines              { name, kind, endpoint, model?, modalities?, assetClasses?, classes?,
 *                                                    auth?: { type: none|bearer|header, header?, secret? }, enabled? }
 *   PATCH  /v1/orgs/:orgId/ai/engines/:id          the same fields (secret: a new one, '' to clear; left out: kept)
 *   DELETE /v1/orgs/:orgId/ai/engines/:id
 *   POST   /v1/orgs/:orgId/ai/engines/:id/check    the engine reached: a detector's GET {endpoint}/health, a language
 *                                                    model's GET {endpoint}/models; { ok, ms, status, models? }
 *   (adding, changing, removing and checking: the organisation's administrators)
 *
 * Secrets (an API key) are sealed in the record (../secret-box.ts) and never sent back: screens see `auth.hint`.
 * The server calls the endpoints it is given, so they are checked: http(s) only; private, loopback, link-local and
 * cloud metadata addresses refused unless the installation allows them (AI_ENGINES_ALLOW_PRIVATE=1, for an on-prem
 * installation whose engines run inside its own network).
 */
import { builtInProvenance, LLM_MODEL } from '../ai-provenance';
import { Router } from 'express';
import { AccessError, can, isStaffIn } from '../access';
import { Store } from './store';
import { handler } from './http';
import { hint, open, seal } from '../secret-box';
import { checkAddress, guarded } from '../net-guard';

const axios = require('axios');
const fail = (status: number, message: string) => new AccessError(status, message);
export const ENGINE_KINDS = ['detector', 'classifier', 'llm'];
const MODALITIES = ['visual', 'thermal', 'video', 'ut', 'cp', 'other'];

export interface Engine {
  id: string, orgId: string | null, builtIn: boolean, name: string, kind: 'detector' | 'classifier' | 'llm', endpoint: string | null,
  model: string | null, modalities: string[], assetClasses: string[], classes: string[], enabled: boolean,
  auth: { type: 'none' | 'bearer' | 'header', header?: string | null, hint?: string | null }, status?: string,
}

/** The installation's own engines: the open-vocabulary detector, the organisation's trained models and the self-hosted language model. */
export function builtInEngines(): Engine[] {
  const llm = process.env.LLM_URL || '';
  return [
    { id: 'builtin-open-vocab', orgId: null, builtIn: true, name: 'Open-vocabulary detector (first look)', kind: 'detector', endpoint: null,
      model: 'OWLv2 base + SAM base', modalities: ['visual', 'thermal'], assetClasses: [], classes: [], enabled: !!process.env.AI_DETECTOR_URL,
      auth: { type: 'none' }, status: process.env.AI_DETECTOR_URL ? 'available' : 'not set up (AI_DETECTOR_URL)' },
    { id: 'builtin-trained', orgId: null, builtIn: true, name: 'Your trained models (the one in use for each kind)', kind: 'detector', endpoint: null,
      model: 'RF-DETR, fine-tuned on your reviewed findings', modalities: ['visual', 'thermal'], assetClasses: [], classes: [], enabled: !!process.env.AI_DETECTOR_URL,
      auth: { type: 'none' }, status: process.env.AI_DETECTOR_URL ? 'available' : 'not set up (AI_DETECTOR_URL)' },
    { id: 'builtin-llm', orgId: null, builtIn: true, name: 'Self-hosted language model', kind: 'llm', endpoint: null, model: LLM_MODEL(),
      modalities: [], assetClasses: [], classes: [], enabled: !!llm, auth: { type: 'none' }, status: llm ? 'available' : 'not set up (LLM_URL)' },
  ];
}

const text = (v: any, max: number, what: string) => {
  if (typeof v !== 'string' || v.length > max) { throw fail(400, `${what}: text, up to ${max} characters`); }
  return v.trim();
};
const list = (v: any, allowed: string[] | null, what: string) => {
  if (v === undefined || v === null) { return []; }
  if (!Array.isArray(v) || v.length > 200) { throw fail(400, `${what}: a list`); }
  const out = v.map((x: any) => text(x, 120, what)).filter(Boolean);
  if (allowed && out.some((x: string) => !allowed.includes(x))) { throw fail(400, `${what}: some of ${allowed.join(', ')}`); }
  return [...new Set(out)];
};

/** An endpoint the server may call: http(s), and not into a private network unless the installation allows it (net-guard.ts). */
export async function checkedEndpoint(v: any): Promise<string> {
  const s = text(v, 500, 'The endpoint');
  try { await checkAddress(s, 'engines', ['http:', 'https:'], 'The endpoint', 'an http(s) address'); } catch (e: any) { throw fail(400, e.message); }
  return s.replace(/\/+$/, '');
}

async function mayAdminister(uid: string, orgId: string): Promise<void> {
  if (!(await can(uid, 'administer', { orgId }, 'organisation'))) { throw fail(403, 'The organisation\'s administrators set up its AI engines'); }
}

/** A record as screens see it: the secret's hint only. */
function view(d: any): Engine {
  return { id: d.id, orgId: d.orgId, builtIn: false, name: d.name, kind: d.kind, endpoint: d.endpoint, model: d.model || null, modalities: d.modalities || [],
           assetClasses: d.assetClasses || [], classes: d.classes || [], enabled: d.enabled !== false,
           auth: { type: d.auth?.type || 'none', header: d.auth?.header || null, hint: d.auth?.hint || null } };
}

async function fieldsOf(b: any, partial: boolean, cur: any = null): Promise<any> {
  const out: any = {};
  const has = (k: string) => !partial || b?.[k] !== undefined;
  if (has('name')) { out.name = text(b?.name, 120, 'The name'); if (!out.name) { throw fail(400, 'An engine has a name'); } }
  if (has('kind')) { if (!ENGINE_KINDS.includes(b?.kind)) { throw fail(400, `The kind: ${ENGINE_KINDS.join(', ')}`); } out.kind = b.kind; }
  if (has('endpoint')) { out.endpoint = await checkedEndpoint(b?.endpoint); }
  if (has('model')) { out.model = b?.model ? text(b.model, 200, 'The model') : null; }
  if (has('modalities')) { out.modalities = list(b?.modalities, MODALITIES, 'Modalities'); }
  if (has('assetClasses')) { out.assetClasses = list(b?.assetClasses, null, 'Kinds of asset'); }
  if (has('classes')) { out.classes = list(b?.classes, null, 'Defect classes'); }
  if (has('enabled')) { out.enabled = b?.enabled !== false; }
  if (b?.auth !== undefined) {
    const t = b.auth?.type || 'none';
    if (!['none', 'bearer', 'header'].includes(t)) { throw fail(400, 'The authentication: none, bearer or header'); }
    const auth: any = { type: t, header: t === 'header' ? text(b.auth?.header || '', 80, 'The header') : null };
    if (t === 'header' && !/^[A-Za-z0-9-]{1,80}$/.test(auth.header)) { throw fail(400, 'The header: its name, e.g. x-api-key'); }
    if (typeof b.auth?.secret === 'string' && b.auth.secret !== '') {
      const s = text(b.auth.secret, 4000, 'The key');
      auth.sealed = await seal(s); auth.hint = hint(s);
    } else if (b.auth?.secret === '' || t === 'none') {
      auth.sealed = null; auth.hint = null;
    } else {
      auth.sealed = cur?.auth?.sealed || null; auth.hint = cur?.auth?.hint || null;      // kept
    }
    if (t !== 'none' && !auth.sealed) { throw fail(400, 'A key is needed for this authentication'); }
    out.auth = auth;
  }
  return out;
}

/** The headers a call to an engine carries (its key opened only for the call). */
export async function authHeaders(engine: any): Promise<Record<string, string>> {
  const a = engine?.auth || {};
  if (!a.sealed || a.type === 'none') { return {}; }
  const key = await open(a.sealed);
  return a.type === 'bearer' ? { authorization: `Bearer ${key}` } : { [a.header]: key };
}

export function aiEngineRoutes(store: Store): Router {
  const r = Router();
  const engine = async (orgId: string, id: string) => {
    const d = await store.records.get('ai_engines', id);
    if (!d || d.orgId !== orgId || d.deleted) { throw fail(404, 'No such engine'); }
    return d;
  };
  r.get('/v1/orgs/:orgId/ai/engines', handler(async (req: any, res) => {
    if (!(await isStaffIn(req.params.orgId, res.locals.uid))) { throw fail(403, 'The organisation\'s staff see its AI engines'); }
    const own = (await store.records.list('ai_engines', { orgId: req.params.orgId })).filter((d: any) => !d.deleted).map(view);
    res.json({ engines: [...builtInEngines(), ...own] });
  }));
  // where the built-in models come from (functions/src/ai-provenance.ts): its staff
  r.get('/v1/orgs/:orgId/ai/provenance', handler(async (req: any, res) => {
    if (!(await isStaffIn(req.params.orgId, res.locals.uid))) { throw fail(403, 'The organisation\'s staff see where its models come from'); }
    res.json({ models: builtInProvenance() });
  }));
  r.post('/v1/orgs/:orgId/ai/engines', handler(async (req: any, res) => {
    await mayAdminister(res.locals.uid, req.params.orgId);
    const b = req.body || {};
    const f = await fieldsOf({ auth: { type: 'none' }, ...b }, false);
    const id = await store.records.add('ai_engines', { ...f, orgId: req.params.orgId, createdBy: res.locals.uid, createdAt: store.now() });
    res.status(201).json(view({ ...f, id, orgId: req.params.orgId }));
  }));
  r.patch('/v1/orgs/:orgId/ai/engines/:id', handler(async (req: any, res) => {
    await mayAdminister(res.locals.uid, req.params.orgId);
    const cur = await engine(req.params.orgId, req.params.id);
    const f = await fieldsOf(req.body || {}, true, cur);
    await store.records.update('ai_engines', cur.id, () => ({ ...f, updatedBy: res.locals.uid, updatedAt: store.now() }));
    res.json(view({ ...cur, ...f }));
  }));
  r.delete('/v1/orgs/:orgId/ai/engines/:id', handler(async (req: any, res) => {
    await mayAdminister(res.locals.uid, req.params.orgId);
    const cur = await engine(req.params.orgId, req.params.id);
    await store.records.update('ai_engines', cur.id, () => ({ deleted: true, enabled: false, deletedBy: res.locals.uid, deletedAt: store.now(), auth: { type: 'none', sealed: null, hint: null } }));
    res.json({ ok: true });
  }));
  r.post('/v1/orgs/:orgId/ai/engines/:id/check', handler(async (req: any, res) => {
    await mayAdminister(res.locals.uid, req.params.orgId);
    const cur = await engine(req.params.orgId, req.params.id);
    const url = `${await checkedEndpoint(cur.endpoint)}${cur.kind === 'llm' ? '/models' : '/health'}`;   // checked again: DNS may have changed
    const t0 = Date.now();
    const got = await axios.get(url, { headers: await authHeaders(cur), timeout: 10000, ...guarded('engines'), validateStatus: () => true })
      .catch((e: any) => ({ status: 0, data: null, error: e?.code || e?.message }));
    const models = cur.kind === 'llm' && Array.isArray(got.data?.data) ? got.data.data.map((m: any) => String(m?.id || '')).filter(Boolean).slice(0, 50) : undefined;
    res.json({ ok: got.status >= 200 && got.status < 300, status: got.status, ms: Date.now() - t0, ...(models ? { models } : {}), ...((got as any).error ? { error: (got as any).error } : {}) });
  }));
  return r;
}
