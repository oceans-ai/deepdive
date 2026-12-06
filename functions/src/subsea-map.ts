/**
 * The subsea map (step D7): an offshore wind turbine's substructure (monopile, gravity base, suction bucket, tripod)
 * unrolled like the tower map, from the transition piece's top down to the seabed: its elevation up the side (to LAT or
 * MSL), the compass bearing across (north at both edges). With the transition piece and the pile (their joint), the
 * datum's waterline, the seabed and the scour protection, the boat landing, the J-tubes and the anode levels. A finding
 * is a numbered dot coloured by severity at its elevation and its clock position (12 o'clock north, 3 east); findings
 * without a clock position sit in a column of their own at the right. Beside it, the substructure's side view to the
 * same scale. One SVG for the screen and for reports (the subsea-map block); each dot carries data-finding.
 */
import { SEVERITY_COLOUR } from './blade-map';
import { FOUNDATION_TEXT, Substructure } from './subsea';

export interface SubseaItem { id: string, ref: string, elevation: number, bearing: number | null, severity?: number | null, label?: string }

const NONE_COLOUR = '#8A8F98';
const esc = (v: any) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const f1 = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(Math.round(v * 10) / 10).toFixed(1)}`;
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW', 'N'];

export function subseaMapSvg(s: Substructure, foundation: string, items: SubseaItem[], opts: { title?: string, note?: string } = {}): string {
  const X0 = 74, PW = 560, UW = 56, GAP = 24, SW = 90;
  const yTop = s.interface + 2, yBot = s.seabed - 4;
  const PH = Math.max(380, Math.min(760, (yTop - yBot) * 9));
  const top = opts.title ? 44 : 22;
  const W = X0 + PW + 12 + UW + GAP + SW + 16, H = top + PH + 64 + (opts.note ? 20 : 0);
  const yOf = (e: number) => top + (yTop - e) / (yTop - yBot) * PH;
  const xOf = (b: number) => X0 + (((b % 360) + 360) % 360) / 360 * PW;
  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H.toFixed(0)}" width="${W}" height="${H.toFixed(0)}" font-family="Helvetica, Arial, sans-serif" role="img" aria-label="${esc(opts.title || 'Subsea map')}">`);
  out.push(`<rect x="0" y="0" width="${W}" height="${H.toFixed(0)}" fill="#FFFFFF"/>`);
  if (opts.title) { out.push(`<text x="${X0}" y="26" font-size="15" font-weight="700" fill="#1F2430">${esc(opts.title)}</text>`); }
  // water below the datum, the seabed and the scour protection
  const yI = yOf(s.interface), yS = yOf(s.seabed), yW = yOf(0);
  out.push(`<rect x="${X0}" y="${Math.max(yI, yW).toFixed(1)}" width="${PW}" height="${(yS - Math.max(yI, yW)).toFixed(1)}" fill="#EAF3FB"/>`);
  // the transition piece and the pile, shaded apart
  // the pile (below the transition piece), as a region to colour by its tag
  const pileTop = s.tpBottom !== null ? yOf(s.tpBottom) : yI;
  out.push(`<rect data-region="subsea:pile" x="${X0}" y="${pileTop.toFixed(1)}" width="${PW}" height="${(yS - pileTop).toFixed(1)}" fill="#EAF3FB" opacity="0.01"/>`);
  if (s.tpBottom !== null) {
    out.push(`<rect data-region="subsea:tp" x="${X0}" y="${yI.toFixed(1)}" width="${PW}" height="${(yOf(s.tpBottom) - yI).toFixed(1)}" fill="#E6E9EF" opacity="0.75"/>`);
    out.push(`<line x1="${X0}" y1="${yOf(s.tpBottom).toFixed(1)}" x2="${X0 + PW}" y2="${yOf(s.tpBottom).toFixed(1)}" stroke="#5B6474" stroke-width="1.6"/>`);
    out.push(`<text x="${X0 + PW - 4}" y="${(yOf(s.tpBottom) - 3).toFixed(1)}" font-size="9" fill="#5B6474" text-anchor="end">transition piece / pile ${f1(s.tpBottom)} m</text>`);
    out.push(`<text x="${X0 - 8}" y="${((yI + yOf(s.tpBottom)) / 2 + 3).toFixed(1)}" font-size="9.5" fill="#6B7280" text-anchor="end">TP</text>`);
  }
  out.push(`<rect x="${X0}" y="${yS.toFixed(1)}" width="${PW}" height="${(top + PH - yS).toFixed(1)}" fill="#D9C7A8"/>`);
  out.push(`<rect data-region="subsea:scour" x="${X0}" y="${(yS - 4).toFixed(1)}" width="${PW}" height="4" fill="#B9A27C"><title>Scour protection (at the seabed)</title></rect>`);
  // the grid: every 45° and every 5 or 10 m
  for (let b = 0; b <= 360; b += 45) {
    const x = X0 + b / 360 * PW;
    out.push(`<line x1="${x.toFixed(1)}" y1="${top}" x2="${x.toFixed(1)}" y2="${top + PH}" stroke="#D5DAE3" stroke-width="${b % 90 ? 0.6 : 1}"/>`);
    out.push(`<text x="${x.toFixed(1)}" y="${top + PH + 16}" font-size="10.5" font-weight="${b % 90 ? 400 : 700}" fill="#3B4252" text-anchor="middle">${COMPASS[b / 45]}</text>`);
  }
  const step = yTop - yBot > 80 ? 10 : 5;
  for (let e = Math.ceil(yBot / step) * step; e <= yTop; e += step) {
    const y = yOf(e);
    out.push(`<line x1="${X0}" y1="${y.toFixed(1)}" x2="${X0 + PW}" y2="${y.toFixed(1)}" stroke="#E3E7EE" stroke-width="0.6"/>`);
    out.push(`<text x="${X0 - 26}" y="${(y + 3).toFixed(1)}" font-size="9.5" fill="#6B7280" text-anchor="end">${f1(e)}</text>`);
  }
  out.push(`<line x1="${X0}" y1="${yW.toFixed(1)}" x2="${X0 + PW}" y2="${yW.toFixed(1)}" stroke="#3A7BC8" stroke-width="1.2" stroke-dasharray="6 4"/>`);
  out.push(`<text x="${X0 + 4}" y="${(yW - 4).toFixed(1)}" font-size="9.5" fill="#3A7BC8">${s.datum} 0.0</text>`);
  out.push(`<text x="${X0 + 4}" y="${(yS + 14).toFixed(1)}" font-size="9.5" fill="#6E5630">seabed ${f1(s.seabed)} m</text>`);
  out.push(`<text x="${X0 + 4}" y="${(yI - 4).toFixed(1)}" font-size="9.5" fill="#3B4252">interface ${f1(s.interface)} m</text>`);
  out.push(`<rect x="${X0}" y="${yI.toFixed(1)}" width="${PW}" height="${(yS - yI).toFixed(1)}" fill="none" stroke="#9AA3B2" stroke-width="1"/>`);
  // the boat landing (from the interface to below the waterline), the J-tubes, the anodes
  const arc = (m: number) => m / (Math.PI * s.diameter) * 360;
  if (s.boatLanding !== null) {
    const w = Math.max(10, arc(2.5) / 360 * PW), x = xOf(s.boatLanding) - w / 2;
    out.push(`<rect data-region="subsea:boat-landing" x="${x.toFixed(1)}" y="${yI.toFixed(1)}" width="${w.toFixed(1)}" height="${(yOf(Math.max(s.seabed + 1, -4)) - yI).toFixed(1)}" fill="#F2E5C8" stroke="#A88B4A" stroke-width="1" opacity="0.85"><title>Boat landing (faces ${Math.round(s.boatLanding)}°)</title></rect>`);
    out.push(`<text x="${(x + w / 2).toFixed(1)}" y="${(yI + 12).toFixed(1)}" font-size="8.5" fill="#7A6331" text-anchor="middle">boat landing</text>`);
  }
  for (const j of s.jTubes) {
    const x = xOf(j.bearing);
    out.push(`<line data-region="subsea:jtube:${esc(j.name)}" x1="${x.toFixed(1)}" y1="${yI.toFixed(1)}" x2="${x.toFixed(1)}" y2="${(yS - 6).toFixed(1)}" stroke="#7B5EA7" stroke-width="2.4"><title>${esc(j.name)} (J-tube, ${Math.round(j.bearing)}°)</title></line>`);
    out.push(`<path d="M${x.toFixed(1)},${(yS - 6).toFixed(1)} q 0,8 10,8" fill="none" stroke="#7B5EA7" stroke-width="2.4"/>`);
    out.push(`<text x="${(x + 4).toFixed(1)}" y="${(yI + 24).toFixed(1)}" font-size="8.5" fill="#7B5EA7">${esc(j.name)}</text>`);
  }
  for (const e of s.anodes) {
    const y = yOf(e);
    for (let b = 22.5; b < 360; b += 90) {
      out.push(`<rect data-region="subsea:anodes" x="${(xOf(b) - 6).toFixed(1)}" y="${(y - 2).toFixed(1)}" width="12" height="4" fill="#C0A060"><title>Anode, ${f1(e)} m</title></rect>`);
    }
  }
  // the column for findings without a clock position
  const UX = X0 + PW + 12;
  out.push(`<rect x="${UX}" y="${top}" width="${UW}" height="${PH}" fill="#F6F8FB" stroke="#D5DAE3" stroke-width="1"/>`);
  out.push(`<text x="${UX + UW / 2}" y="${top + PH + 16}" font-size="9" fill="#6B7280" text-anchor="middle">clock?</text>`);
  // the side view
  const SX = UX + UW + GAP + SW / 2, k = (SW - 30) / s.diameter, r = s.diameter * k / 2;
  out.push(`<rect x="${(SX - r).toFixed(1)}" y="${yI.toFixed(1)}" width="${(2 * r).toFixed(1)}" height="${(yS - yI).toFixed(1)}" fill="#E6EAF0" stroke="#5B6474" stroke-width="1"/>`);
  out.push(`<rect x="${(SX - r).toFixed(1)}" y="${yS.toFixed(1)}" width="${(2 * r).toFixed(1)}" height="${(top + PH - yS).toFixed(1)}" fill="#E6EAF0" stroke="#5B6474" stroke-width="1" stroke-dasharray="3 2"/>`);
  if (s.tpBottom !== null) { out.push(`<rect x="${(SX - r - 3).toFixed(1)}" y="${yI.toFixed(1)}" width="${(2 * r + 6).toFixed(1)}" height="${(yOf(s.tpBottom) - yI).toFixed(1)}" fill="none" stroke="#5B6474" stroke-width="1.4"/>`); }
  out.push(`<line x1="${(SX - SW / 2).toFixed(1)}" y1="${yW.toFixed(1)}" x2="${(SX + SW / 2).toFixed(1)}" y2="${yW.toFixed(1)}" stroke="#3A7BC8" stroke-dasharray="4 3"/>`);
  out.push(`<rect x="${(SX - SW / 2).toFixed(1)}" y="${yS.toFixed(1)}" width="${SW}" height="3" fill="#B9A27C"/>`);
  out.push(`<text x="${SX}" y="${top + PH + 16}" font-size="9" fill="#6B7280" text-anchor="middle">${esc(FOUNDATION_TEXT[foundation] || 'Substructure')}, Ø ${(Math.round(s.diameter * 10) / 10).toFixed(1)} m</text>`);
  // the findings
  const taken: { x: number, y: number }[] = [];
  for (const it of [...items].sort((a, b) => b.elevation - a.elevation)) {
    let cx = it.bearing === null ? UX + UW / 2 : xOf(it.bearing);
    const cy = yOf(Math.max(yBot, Math.min(yTop, it.elevation)));
    for (let i = 0; i < 6 && taken.some(p => Math.hypot(p.x - cx, p.y - cy) < 15); i++) { cx += 13; }
    taken.push({ x: cx, y: cy });
    const colour = SEVERITY_COLOUR[it.severity as number] || NONE_COLOUR;
    const num = esc(it.ref.replace(/^F-0*/, '') || it.ref);
    const clock = it.bearing === null ? 'clock position not known' : `${(Math.round(it.bearing / 30 * 10) / 10) || 12} o'clock (${Math.round(it.bearing)}°)`;
    const tip = `${it.ref}${it.label ? ` ${it.label}` : ''} · EL ${f1(it.elevation)} m, ${clock}`;
    out.push(`<g data-finding="${esc(it.id)}" style="cursor:pointer"><title>${esc(tip)}</title>`
      + `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="8" fill="${colour}" stroke="#FFFFFF" stroke-width="1.5"/>`
      + `<text x="${cx.toFixed(1)}" y="${(cy + 3.4).toFixed(1)}" font-size="${num.length > 2 ? 7.5 : 9}" font-weight="700" fill="#FFFFFF" text-anchor="middle">${num}</text></g>`);
  }
  let lx = X0;
  const ly = top + PH + 38;
  for (const [sv, name] of [[3, 'Severe'], [2, 'Moderate'], [1, 'Minor']] as [number, string][]) {
    out.push(`<circle cx="${lx + 6}" cy="${ly - 4}" r="6" fill="${SEVERITY_COLOUR[sv]}"/><text x="${lx + 16}" y="${ly}" font-size="10.5" fill="#3B4252">${name}</text>`);
    lx += 82;
  }
  out.push(`<text x="${lx + 10}" y="${ly}" font-size="10" fill="#6B7280">elevations in m to ${s.datum}; clock positions with 12 o'clock north</text>`);
  if (opts.note) { out.push(`<text x="${X0}" y="${ly + 20}" font-size="10" fill="#6B7280">${esc(opts.note)}</text>`); }
  out.push('</svg>');
  return out.join('');
}
