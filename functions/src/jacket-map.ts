/**
 * The jacket map (step D6): a fixed offshore jacket's faces in elevation, side by side to one elevation scale (the
 * levels named on the left), as structural inspection reports draw them: each face's two legs (battered), its
 * horizontals at the framing levels, its diagonals, its nodes; the datum's sea level and the seabed. A finding is a
 * numbered dot coloured by severity on its member at its elevation (the member's middle when none is given), or at its
 * elevation in the middle of its face; findings with an elevation but no face sit in a column of their own at the
 * right. One SVG for the screen and for reports (the jacket-map block); each dot carries data-finding.
 */
import { SEVERITY_COLOUR } from './blade-map';
import { Jacket, Member, facesOf, legsOf, spacingAt } from './jacket';

export interface JacketItem {
  id: string, ref: string, face: string | null, x: number, y: number, member: string | null, severity?: number | null, label?: string,
}

const NONE_COLOUR = '#8A8F98';
const esc = (v: any) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const f1 = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(Math.round(v * 10) / 10).toFixed(1)}`;

export function jacketMapSvg(j: Jacket, members: Member[], items: JacketItem[], opts: { faces?: string[], title?: string, note?: string } = {}): string {
  const faces = (opts.faces && opts.faces.length ? opts.faces : facesOf(j)).filter(f => facesOf(j).includes(f));
  const AX = 86, PW = 200, PG = 26, UW = 54, top = opts.title ? 64 : 40;
  const yTop = Math.max(j.levels[0].elevation, 0) + 4, yBot = j.seabed - 3;
  const PH = Math.max(380, Math.min(860, (yTop - yBot) * 7));
  const maxSpan = Math.max(j.topSpacing, j.bottomSpacing);
  const kx = (PW - 30) / maxSpan;
  const yOf = (e: number) => top + (yTop - e) / (yTop - yBot) * PH;
  const W = AX + faces.length * (PW + PG) + UW + 24;
  const H = top + PH + 64 + (opts.note ? 20 : 0);
  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H.toFixed(0)}" width="${W}" height="${H.toFixed(0)}" font-family="Helvetica, Arial, sans-serif" role="img" aria-label="${esc(opts.title || 'Jacket map')}">`);
  out.push(`<rect x="0" y="0" width="${W}" height="${H.toFixed(0)}" fill="#FFFFFF"/>`);
  if (opts.title) { out.push(`<text x="16" y="26" font-size="15" font-weight="700" fill="#1F2430">${esc(opts.title)}</text>`); }
  // water and seabed, across all faces
  const x0 = AX - 8, x1 = W - 12, sea = yOf(0), bed = yOf(j.seabed);
  out.push(`<rect x="${x0}" y="${sea.toFixed(1)}" width="${x1 - x0}" height="${(bed - sea).toFixed(1)}" fill="#EAF3FB"/>`);
  out.push(`<line x1="${x0}" y1="${sea.toFixed(1)}" x2="${x1}" y2="${sea.toFixed(1)}" stroke="#3A7BC8" stroke-width="1.2" stroke-dasharray="6 4"/>`);
  out.push(`<text x="${AX - 4}" y="${(sea - 4).toFixed(1)}" font-size="9.5" fill="#3A7BC8">${j.datum} 0.0</text>`);
  out.push(`<rect x="${x0}" y="${bed.toFixed(1)}" width="${x1 - x0}" height="10" fill="#D9C7A8"/>`);
  out.push(`<text x="${AX - 4}" y="${(bed + 22).toFixed(1)}" font-size="9.5" fill="#8A6D3B">seabed ${f1(j.seabed)} m</text>`);
  // the levels, named, with their elevations
  j.levels.forEach((lv, i) => {
    const y = yOf(lv.elevation);
    out.push(`<line x1="${AX - 6}" y1="${y.toFixed(1)}" x2="${W - UW - 30}" y2="${y.toFixed(1)}" stroke="#E3E7EE" stroke-width="0.6"/>`);
    out.push(`<text x="${AX - 10}" y="${(y - 2).toFixed(1)}" font-size="10" font-weight="700" fill="#3B4252" text-anchor="end">${esc(lv.name)}</text>`);
    out.push(`<text x="${AX - 10}" y="${(y + 10).toFixed(1)}" font-size="9" fill="#6B7280" text-anchor="end">EL ${f1(lv.elevation)}</text>`);
    void i;
  });
  // each face
  faces.forEach((face, fi) => {
    const cx = AX + fi * (PW + PG) + PW / 2;
    const X = (x: number) => cx + x * kx;
    const [l, r] = legsOf(j, face);
    out.push(`<text x="${cx}" y="${top - 18}" font-size="11.5" font-weight="700" fill="#1F2430" text-anchor="middle">${esc(face)}</text>`);
    out.push(`<text x="${X(-spacingAt(j, j.levels[0].elevation) / 2)}" y="${top - 5}" font-size="9" fill="#6B7280" text-anchor="middle">${l}</text>`);
    out.push(`<text x="${X(spacingAt(j, j.levels[0].elevation) / 2)}" y="${top - 5}" font-size="9" fill="#6B7280" text-anchor="middle">${r}</text>`);
    for (const m of members.filter(x => x.face === face && x.kind !== 'node')) {
      const w = m.kind === 'leg' ? 3 : m.kind === 'horizontal' ? 1.8 : 1.4;
      out.push(`<line data-region="jacket:${esc(m.id)}" x1="${X(m.a[0]).toFixed(1)}" y1="${yOf(m.a[1]).toFixed(1)}" x2="${X(m.b[0]).toFixed(1)}" y2="${yOf(m.b[1]).toFixed(1)}" stroke="#5B6474" stroke-width="${w}" stroke-linecap="round"><title>${esc(m.id)}</title></line>`);
      if (m.kind === 'diagonal' || m.kind === 'horizontal') {
        // a horizontal's name over its middle; a diagonal's a quarter of the way down it (clear of an X's crossing)
        const t = m.kind === 'diagonal' ? 0.25 : 0.5;
        const mx = X(m.a[0] + (m.b[0] - m.a[0]) * t) + (m.kind === 'diagonal' ? (m.a[0] < m.b[0] ? 10 : -10) : 0);
        const my = yOf(m.a[1] + (m.b[1] - m.a[1]) * t) + (m.kind === 'horizontal' ? -3 : 3);
        out.push(`<text x="${mx.toFixed(1)}" y="${my.toFixed(1)}" font-size="8" fill="#9AA3B2" text-anchor="middle">${esc(m.id.replace(` ${face}`, ''))}</text>`);
      }
    }
    for (const m of members.filter(x => x.face === face && x.kind === 'node')) {
      out.push(`<circle data-region="jacket:${esc(m.id)}" cx="${X(m.a[0]).toFixed(1)}" cy="${yOf(m.a[1]).toFixed(1)}" r="2.6" fill="#FFFFFF" stroke="#5B6474" stroke-width="1"><title>${esc(m.id)}</title></circle>`);
    }
  });
  // the column for findings with an elevation and no face
  const UX = AX + faces.length * (PW + PG) - PG / 2 + 8;
  out.push(`<rect x="${UX}" y="${top}" width="${UW}" height="${PH}" fill="#F6F8FB" stroke="#D5DAE3" stroke-width="1" opacity="0.9"/>`);
  out.push(`<text x="${UX + UW / 2}" y="${top - 5}" font-size="9" fill="#6B7280" text-anchor="middle">face?</text>`);
  // the findings
  const taken: { x: number, y: number }[] = [];
  for (const it of items) {
    let px: number;
    if (it.face === null) { px = UX + UW / 2; } else {
      const fi = faces.indexOf(it.face);
      if (fi < 0) { continue; }                          // a face not drawn (one face asked for)
      px = AX + fi * (PW + PG) + PW / 2 + it.x * kx;
    }
    const py = yOf(it.y);
    for (let i = 0; i < 6 && taken.some(p => Math.hypot(p.x - px, p.y - py) < 14); i++) { px += 12; }
    taken.push({ x: px, y: py });
    const colour = SEVERITY_COLOUR[it.severity as number] || NONE_COLOUR;
    const num = esc(it.ref.replace(/^F-0*/, '') || it.ref);
    const tip = `${it.ref}${it.label ? ` ${it.label}` : ''} · ${it.member || it.face || 'face not known'}, EL ${f1(it.y)} m`;
    out.push(`<g data-finding="${esc(it.id)}" style="cursor:pointer"><title>${esc(tip)}</title>`
      + `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="7.5" fill="${colour}" stroke="#FFFFFF" stroke-width="1.5"/>`
      + `<text x="${px.toFixed(1)}" y="${(py + 3.2).toFixed(1)}" font-size="${num.length > 2 ? 7 : 8.5}" font-weight="700" fill="#FFFFFF" text-anchor="middle">${num}</text></g>`);
  }
  // the legend, the note
  let lx = AX;
  const ly = top + PH + 40;
  for (const [s, name] of [[3, 'Severe'], [2, 'Moderate'], [1, 'Minor']] as [number, string][]) {
    out.push(`<circle cx="${lx + 6}" cy="${ly - 4}" r="6" fill="${SEVERITY_COLOUR[s]}"/><text x="${lx + 16}" y="${ly}" font-size="10.5" fill="#3B4252">${name}</text>`);
    lx += 82;
  }
  out.push(`<text x="${lx + 10}" y="${ly}" font-size="10" fill="#6B7280">${j.legs} legs · ${j.bracing === 'single' ? 'single' : j.bracing}-bracing · elevations in m to ${j.datum}</text>`);
  if (opts.note) { out.push(`<text x="${AX}" y="${ly + 20}" font-size="10" fill="#6B7280">${esc(opts.note)}</text>`); }
  out.push('</svg>');
  return out.join('');
}
