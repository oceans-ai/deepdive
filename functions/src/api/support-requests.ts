/**
 * Support requests to Oceans.ai from the Operator page (decided 2026-12-02): Community operators buy support,
 * Professional operators ask for more; Enterprise has its own agreement and named contact, so no form there.
 *
 * The request goes through Oceans.ai's download service (registry/src/index.js POST /support), which emails it to
 * Oceans.ai (support@oceansai.tech) with the operator's email as Reply-To. It works whether or not this installation has
 * a mail server. The operator sees exactly what is sent before sending; each request is kept here (support_requests),
 * and a copy goes to the operator through this installation's own mail. When the service can't be reached, the
 * request is kept as not sent, with the text to copy and a ready email to Oceans.ai.
 *
 *   GET  /v1/operator/support    { offer, services, to, draft: what is sent besides the form, requests: the latest 20 }
 *   POST /v1/operator/support    { services: [..], note, name?, email?, phone?, organisation? }
 */
import { AccessError } from '../access';
import { Store } from './store';

// DEEPDIVE_SALES_EMAIL: its name before 2026-12-06, still read
export const OCEANS_SUPPORT = () => process.env.DEEPDIVE_SUPPORT_EMAIL || process.env.DEEPDIVE_SALES_EMAIL || 'support@oceansai.tech';
const getUrl = () => (process.env.DEEPDIVE_GET_URL || 'https://get.oceansai.tech').replace(/\/$/, '');
const bad = (m: string) => new AccessError(400, m);
const K = 'support_requests';

/** What each edition's operators may ask for (the keys as the download service knows them). */
export const SERVICES: Record<string, string> = {
  'support-plan': 'A support plan', 'setup': 'Help setting up', 'migration': 'Moving data from another system',
  'training-pilot': 'The AI training pilot', 'report-import': 'Importing old reports', 'out-of-hours': 'Support beyond business hours',
  'on-site': 'On-site help', 'extra-hours': 'Extra support hours', 'custom-import': 'A custom import', 'upgrade': 'Upgrading the edition', 'other': 'Something else',
};
const OFFER: Record<string, { title: string, services: string[] } | null> = {
  community: { title: 'Buy support from Oceans.ai', services: ['support-plan', 'setup', 'migration', 'training-pilot', 'report-import', 'upgrade', 'other'] },
  professional: { title: 'Request additional support from Oceans.ai', services: ['out-of-hours', 'on-site', 'extra-hours', 'custom-import', 'training-pilot', 'migration', 'upgrade', 'other'] },
  enterprise: null,
};

/** What is sent besides what the operator writes: this installation and its licence. */
async function context(store: Store) {
  const { installationId, licenceState } = require('../licence');
  const l = await licenceState(store);
  let version = '';
  try { version = require('../version').platformVersion(); } catch { /* none */ }
  return {
    tier: l.tier as string, installation: await installationId(store), version, edition: l.tier as string,
    licence: l.licence ? { id: l.licence.id, customer: l.licence.customer?.name || '', expires: l.licence.expires || '' } : null,
  };
}

export async function overview(store: Store, uid: string) {
  const c = await context(store);
  const me: any = (await store.user(uid)) || {};
  const offer = c.tier in OFFER ? OFFER[c.tier] : OFFER.community;
  const rows = (await store.records.list(K).catch(() => [] as any[]))
    .sort((a: any, b: any) => String(b.at).localeCompare(String(a.at))).slice(0, 20);
  return {
    tier: c.tier, to: OCEANS_SUPPORT(),
    offer: offer ? { title: offer.title, services: offer.services.map(k => ({ key: k, label: SERVICES[k] })) } : null,
    draft: { installation: c.installation, version: c.version, edition: c.edition, licence: c.licence,
             name: me.displayName || '', email: me.email || '', organisation: '' },
    requests: rows.map((r: any) => ({ id: r.id, at: r.at, by: r.byName, services: (r.services || []).map((k: string) => SERVICES[k] || k), note: r.note,
                                      state: r.state, ref: r.ref || null, why: r.why || null })),
  };
}

/** The request as plain text: what the email to Oceans.ai says (for copying when it can't be sent). */
function asText(b: any): string {
  return [
    `deepdive ${b.edition} installation: ${b.installation} (version ${b.version || '?'})`,
    b.licence ? `Licence: ${b.licence.id} (${b.licence.customer}, until ${b.licence.expires})` : 'Licence: none',
    `From: ${b.contact.name} <${b.contact.email}>${b.contact.phone ? `, ${b.contact.phone}` : ''}${b.contact.organisation ? `, ${b.contact.organisation}` : ''}`,
    '', 'Asks for:', ...(b.services.length ? b.services.map((k: string) => `- ${SERVICES[k]}`) : ['- (see the note)']),
    '', 'Note:', b.note || '(none)',
  ].join('\n');
}

export async function send(store: Store, uid: string, body: any) {
  const c = await context(store);
  const offer = c.tier in OFFER ? OFFER[c.tier] : OFFER.community;
  if (!offer) { throw new AccessError(409, 'Enterprise support comes with your agreement: contact your named Oceans.ai contact'); }
  const me: any = (await store.user(uid)) || {};
  const services = (Array.isArray(body?.services) ? body.services : []).map(String).filter((k: string) => offer.services.includes(k));
  const note = String(body?.note || '').trim().slice(0, 4000);
  const contact = {
    name: String(body?.name || me.displayName || '').trim().slice(0, 120), email: String(body?.email || me.email || '').trim().toLowerCase().slice(0, 200),
    phone: String(body?.phone || '').trim().slice(0, 40), organisation: String(body?.organisation || '').trim().slice(0, 200),
  };
  if (!services.length && !note) { throw bad('Say what you need: tick a service, or write a note'); }
  if (!contact.name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(contact.email)) { throw bad('Your name and email, for Oceans.ai to answer'); }
  const payload = { installation: c.installation, edition: c.edition, version: c.version, licence: c.licence, contact, services, note };
  const at = new Date().toISOString();
  let state = 'sent', ref: string | null = null, why: string | null = null;
  try {
    const r = await require('axios').post(`${getUrl()}/support`, payload, { timeout: 15000, maxRedirects: 0 });
    ref = r?.data?.id || null;
  } catch (e: any) {
    state = 'not-sent';
    why = e?.response?.data?.message || 'Oceans.ai\'s service could not be reached from this server';
  }
  const id = await store.records.add(K, { at, by: uid, byName: contact.name, ...payload, state, ref, why });
  const text = asText(payload);
  if (state === 'sent') {
    // a copy for the operator, through this installation's own mail (kept here when it has no mail server yet)
    await store.records.add('mail', { to: [contact.email], message: {
      subject: 'Your request to Oceans.ai',
      html: `<p>Oceans.ai has your request${ref ? ` (${ref})` : ''} and will answer at ${contact.email}.</p><pre style="white-space:pre-wrap">${text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre>`,
    } }).catch(() => null);
  }
  const subject = `deepdive ${c.edition} support request: ${contact.organisation || contact.name}`;
  return { id, state, ref, why, to: OCEANS_SUPPORT(), text,
           mailto: `mailto:${OCEANS_SUPPORT()}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}` };
}
