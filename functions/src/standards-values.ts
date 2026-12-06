/**
 * Where the values that judge findings come from (editions plan, 2026-11-23): a free default (IEA-PVPS T13), a
 * template of a standard whose values the organisation entered from its own licensed copy (declared, with the
 * edition), the organisation's own values, or draft rules not yet confirmed. Said in reports
 * (inspection.thermalValues, inspection.thicknessValues) and on Admin › Standards values (api/standards-values.ts).
 *
 * deepdive supplies no values of licensed standards: organisations enter them (the Community edition); pre-filled
 * values only under a licence to use them in software.
 */
import { ThicknessRules } from './thickness';

const day = (v: any): string => {
  const d = v ? new Date(v?.$time || v) : null;
  return d && !isNaN(+d) ? d.toISOString().slice(0, 10) : '';
};

export type ValuesState = 'free' | 'declared' | 'missing' | 'own' | 'draft' | 'confirmed';

/** A thermal (PV) rule set's state and sentence; null without a PV rule set. */
export function thermalValues(pv: any): { state: ValuesState, text: string, title: string, source: string, declaration: any } | null {
  if (!pv) { return null; }
  const rs = pv.ruleSet || {};
  const title = `${rs.title || 'IEA-PVPS T13-10:2018 guidance'}${rs.version ? ` v${rs.version}` : ''}`;
  const source = String(rs.source || pv.source || '');
  const template = !!rs.template || /-template$/.test(String(rs.key || ''));
  const d = rs.declaration;
  if (template && d?.holdsLicence && d.edition) {
    return { state: 'declared', title, source, declaration: d,
             text: `Thermal (PV): ${title}. Values entered by ${d.org || 'the organisation'} from its licensed copy (${d.edition}), `
               + `declared by ${d.byName || 'its standards keeper'}${day(d.at) ? ` on ${day(d.at)}` : ''}.` };
  }
  if (template) {
    return { state: 'missing', title, source, declaration: null,
             text: `Thermal (PV): ${title}. Its values are not yet entered from a licensed copy, so data sets can't be scanned with it.` };
  }
  if (rs.custom) {
    return { state: 'own', title, source, declaration: null, text: `Thermal (PV): ${title}, adjusted by the organisation.${source ? ` Source: ${source}.` : ''}` };
  }
  return { state: 'free', title, source, declaration: null, text: `Thermal (PV): ${title}.${source ? ` Source: ${source}.` : ''}${rs.licence ? ` ${rs.licence}` : ''}` };
}

/** The thickness assessment rules' state and sentence. */
export function thicknessValues(r: ThicknessRules): { state: ValuesState, text: string } {
  if (r.confirmed) {
    return { state: 'confirmed', text: `Thickness: the organisation's rules, confirmed${r.confirmedByName ? ` by ${r.confirmedByName}` : ''}`
      + `${r.confirmedAt ? ` on ${day(r.confirmedAt)}` : ''} against ${r.basis.replace(/\.$/, '')}.` };
  }
  return { state: 'draft', text: 'Thickness: draft rules (common practice), not yet confirmed against licensed copies of the codes.' };
}
