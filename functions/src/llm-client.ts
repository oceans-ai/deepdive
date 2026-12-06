/**
 * The language model the platform asks (open code since report import, 2026-12-02: reading old reports is in every
 * edition; the standards assistant uses it too): the organisation's own, an engine of kind llm it switched on
 * (api/ai-engines.ts), else the installation's self-hosted one (LLM_URL, chosen on the Operator page: api/llm.ts).
 * Never one outside these: what is sent stays on this platform or with the organisation's own model.
 *
 * Both speak the OpenAI chat completions API (vLLM, and most hosted models).
 */
import { Store } from './api/store';
import { checkedEndpoint, authHeaders } from './api/ai-engines';
import { guarded } from './net-guard';

const axios = require('axios');

export interface LanguageModel { url: string; model: string; headers: Record<string, string>; name: string; net: any;
  /** The tokens it takes, question and answer together (vLLM's max_model_len; 8192 when it doesn't say). */
  context: number; }

/** The model to ask for an organisation, or null when none answers. */
export async function languageModel(store: Store, orgId: string): Promise<LanguageModel | null> {
  const own = (await store.records.list('ai_engines', { orgId })).find(e => e.kind === 'llm' && e.enabled && e.endpoint && !e.deleted);
  let url = '', model = '', headers: Record<string, string> = {}, name = '';
  // the organisation's own: connected through the checked lookup, never redirected (net-guard.ts); the installation's own as it is
  const net: any = own ? guarded('engines') : { maxRedirects: 0 };
  if (own) {
    url = (await checkedEndpoint(own.endpoint)).replace(/\/$/, ''); model = own.model || ''; headers = await authHeaders(own); name = own.name || 'Your language model';
  } else if (process.env.LLM_URL) {
    url = process.env.LLM_URL.replace(/\/$/, ''); model = process.env.LLM_MODEL || ''; name = 'Self-hosted language model';
  } else { return null; }
  try {
    const r = await axios.get(`${url}/models`, { headers, timeout: 4000, ...net });
    const list: any[] = r.data?.data || [];
    const ids = list.map((m: any) => String(m?.id || '')).filter(Boolean);
    if (!ids.length) { return null; }
    if (!model || !ids.includes(model)) { model = ids[0]; }
    const len = Number(list.find((m: any) => m?.id === model)?.max_model_len);
    return { url, model, headers, name, net, context: Number.isFinite(len) && len > 0 ? len : 8192 };
  } catch { return null; }
}

/** How a model's context is shared for a long document: the answer's room (tokens) and how much text (characters) each
 *  question can carry, the rest left for the instructions. About 3 characters a token, to be safe with tables. */
export function budget(lm: LanguageModel, answerMax = 3000, instructionTokens = 700) {
  const answer = Math.max(400, Math.min(answerMax, Math.floor(lm.context / 3)));
  const chars = Math.max(1500, Math.min(6000, (lm.context - answer - instructionTokens) * 3));
  return { answer, chars };
}

/** One question to the model: its answer's text. */
export async function ask(lm: LanguageModel, system: string, user: string, maxTokens = 1500, timeoutMs = 300e3): Promise<string> {
  const r = await axios.post(`${lm.url}/chat/completions`, { model: lm.model, temperature: 0, max_tokens: maxTokens,
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }, { headers: lm.headers, timeout: timeoutMs, ...lm.net });
  return String(r.data?.choices?.[0]?.message?.content || '');
}

/** The first JSON object in a model's answer. */
export function jsonIn(t: string): any {
  const s = String(t || ''), i = s.indexOf('{');
  for (let j = s.lastIndexOf('}'); i >= 0 && j > i; j = s.lastIndexOf('}', j - 1)) {
    try { return JSON.parse(s.slice(i, j + 1)); } catch { /* shorter */ }
  }
  return null;
}
