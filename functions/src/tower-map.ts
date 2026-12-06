/**
 * The tower map (step D4): a wind turbine's tower unrolled, as tower inspection reports show it: its height up the side
 * (the foot at the bottom), its compass bearing across (north at both edges, east, south and west between), with the
 * tower's flanges (the joints between its sections), its door, and the findings on it. A finding is a numbered dot
 * coloured by severity, at the height and bearing it faces, with a band for how far its outline runs up the tower;
 * round when its place came from the turbine's 3D model, a diamond when it was given (Height on tower, Faces) or
 * said for its photo. Findings whose bearing is not known sit in a column of their own at the right.
 * Beside it, the tower's side view to the same height scale: its taper, the flanges, the nacelle on top.
 *
 * One SVG for the screen (Models & drawings › Blades & tower) and for reports (the tower-map block): plain shapes, its
 * own light background, escaped text; each dot carries data-finding (the finding's id) for the screen.
 */
import { SEVERITY_COLOUR } from './blade-map';

export interface TowerSpec { height: number, baseDiameter: number, topDiameter: number, flanges: number[], doorBearing: number | null }
export interface TowerItem {
  id: string, ref: string, heightM: number, bearing: number | null, spanM?: [number, number] | null,
  severity?: number | null, label?: string, source: 'model' | 'given' | 'tag' | 'photo',
}

const NONE_COLOUR = '#8A8F98';
const esc = (v: any) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const f1 = (v: number) => (Math.round(v * 10) / 10).toFixed(1);
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW', 'N'];

/** A turbine model's specification (turbine-models.ts spec) as its tower; settings: {flanges, doorBearing}. */
export function towerOf(spec: any, settings: any = {}): TowerSpec {
  const height = Math.max(1, Number(spec?.hubHeight || 0) - Number(spec?.nacelleHeight || 0) / 2);
  const flanges = (Array.isArray(settings?.flanges) ? settings.flanges : []).map(Number).filter((h: number) => h > 0 && h < height).sort((a: number, b: number) => a - b);
  const door = Number(settings?.doorBearing);
  return { height, baseDiameter: Number(spec?.towerBaseDiameter) || 4, topDiameter: Number(spec?.towerTopDiameter) || 3, flanges,
           doorBearing: settings?.doorBearing !== undefined && settings?.doorBearing !== null && settings?.doorBearing !== '' && Number.isFinite(door) ? ((door % 360) + 360) % 360 : null };
}

/** A tower of a height alone (no model): the reference turbine's proportions. */
export function towerFromHeight(height: number): TowerSpec {
  return { height, baseDiameter: height * 0.069, topDiameter: height * 0.044, flanges: [], doorBearing: null };
}

/** Which section a height is in (1 at the foot), with the flanges given. */
export function sectionOf(t: TowerSpec, h: number): number { return 1 + t.flanges.filter(f => f <= h).length; }

export function towerMapSvg(t: TowerSpec, items: TowerItem[], opts: { title?: string, note?: string } = {}): string {
  const X0 = 64, PW = 560, UNKNOWN_W = 56, GAP = 24, SIDE_W = 90;
  const PH = Math.max(360, Math.min(760, t.height * 8));
  const top = opts.title ? 44 : 20;
  const W = X0 + PW + 12 + UNKNOWN_W + GAP + SIDE_W + 16;
  const H = top + PH + 64 + (opts.note ? 22 : 0);
  const yOf = (h: number) => top + PH - Math.max(0, Math.min(t.height, h)) / t.height * PH;
  const xOf = (b: number) => X0 + (((b % 360) + 360) % 360) / 360 * PW;
  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H.toFixed(0)}" width="${W}" height="${H.toFixed(0)}" font-family="Helvetica, Arial, sans-serif" role="img" aria-label="${esc(opts.title || 'Tower map')}">`);
  out.push(`<rect x="0" y="0" width="${W}" height="${H.toFixed(0)}" fill="#FFFFFF"/>`);
  if (opts.title) { out.push(`<text x="${X0}" y="26" font-size="15" font-weight="700" fill="#1F2430">${esc(opts.title)}</text>`); }
  // the unrolled tower: sections shaded alternately, grid every 45° and every 10 m
  const cuts = [0, ...t.flanges, t.height];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const y1 = yOf(cuts[i + 1]), y0 = yOf(cuts[i]);
    out.push(`<rect data-region="tower:section:${i + 1}" x="${X0}" y="${y1.toFixed(1)}" width="${PW}" height="${(y0 - y1).toFixed(1)}" fill="${i % 2 ? '#EEF1F6' : '#F6F8FB'}"/>`);
    if (cuts.length > 2) { out.push(`<text x="${X0 - 8}" y="${((y0 + y1) / 2 + 3).toFixed(1)}" font-size="9.5" fill="#6B7280" text-anchor="end">S${i + 1}</text>`); }
  }
  for (let b = 0; b <= 360; b += 45) {
    const x = X0 + b / 360 * PW;
    out.push(`<line x1="${x.toFixed(1)}" y1="${top}" x2="${x.toFixed(1)}" y2="${top + PH}" stroke="#D5DAE3" stroke-width="${b % 90 ? 0.6 : 1}"/>`);
    out.push(`<text x="${x.toFixed(1)}" y="${top + PH + 16}" font-size="10.5" font-weight="${b % 90 ? 400 : 700}" fill="#3B4252" text-anchor="middle">${COMPASS[b / 45]}</text>`);
  }
  const step = t.height > 120 ? 20 : t.height > 40 ? 10 : 5;
  for (let h = 0; h <= t.height + 0.01; h += step) {
    const y = yOf(h);
    out.push(`<line x1="${X0}" y1="${y.toFixed(1)}" x2="${X0 + PW}" y2="${y.toFixed(1)}" stroke="#E3E7EE" stroke-width="0.6"/>`);
    out.push(`<text x="${X0 - 28}" y="${(y + 3).toFixed(1)}" font-size="9.5" fill="#6B7280" text-anchor="end">${h} m</text>`);
  }
  for (const f of t.flanges) {
    const y = yOf(f);
    out.push(`<line x1="${X0}" y1="${y.toFixed(1)}" x2="${X0 + PW}" y2="${y.toFixed(1)}" stroke="#5B6474" stroke-width="1.6"/>`);
    out.push(`<text x="${X0 + PW - 4}" y="${(y - 3).toFixed(1)}" font-size="9" fill="#5B6474" text-anchor="end">flange ${f1(f)} m</text>`);
  }
  out.push(`<rect x="${X0}" y="${top}" width="${PW}" height="${PH}" fill="none" stroke="#9AA3B2" stroke-width="1"/>`);
  if (t.doorBearing !== null) {
    const span = Math.max(4, 1.0 / (Math.PI * t.baseDiameter) * 360), dx = span / 360 * PW;
    const x = xOf(t.doorBearing) - dx / 2, y1 = yOf(2.6), y0 = yOf(0.4);
    out.push(`<rect data-region="tower:door" x="${x.toFixed(1)}" y="${y1.toFixed(1)}" width="${dx.toFixed(1)}" height="${Math.max(6, y0 - y1).toFixed(1)}" fill="#C9D2E0" stroke="#5B6474" stroke-width="1" rx="2"><title>The door (faces ${Math.round(t.doorBearing)}°)</title></rect>`);
    out.push(`<text x="${(x + dx / 2).toFixed(1)}" y="${(y1 - 3).toFixed(1)}" font-size="9" fill="#5B6474" text-anchor="middle">door</text>`);
  }
  // the column for findings whose bearing is not known
  const UX = X0 + PW + 12;
  out.push(`<rect x="${UX}" y="${top}" width="${UNKNOWN_W}" height="${PH}" fill="#F6F8FB" stroke="#D5DAE3" stroke-width="1"/>`);
  out.push(`<text x="${UX + UNKNOWN_W / 2}" y="${top + PH + 16}" font-size="9" fill="#6B7280" text-anchor="middle">faces?</text>`);
  // the side view, to the same height scale
  const SX = UX + UNKNOWN_W + GAP + SIDE_W / 2, k = (SIDE_W - 20) / Math.max(t.baseDiameter, t.topDiameter);
  const rb = t.baseDiameter * k / 2, rt = t.topDiameter * k / 2;
  out.push(`<path d="M${(SX - rb).toFixed(1)},${yOf(0).toFixed(1)} L${(SX - rt).toFixed(1)},${yOf(t.height).toFixed(1)} L${(SX + rt).toFixed(1)},${yOf(t.height).toFixed(1)} L${(SX + rb).toFixed(1)},${yOf(0).toFixed(1)} Z" fill="#E6EAF0" stroke="#5B6474" stroke-width="1"/>`);
  out.push(`<rect x="${(SX - rt * 1.6).toFixed(1)}" y="${(yOf(t.height) - 12).toFixed(1)}" width="${(rt * 3.6).toFixed(1)}" height="12" rx="3" fill="#C9D2E0" stroke="#5B6474" stroke-width="1"/>`);
  for (const f of t.flanges) {
    const r = (rb + (rt - rb) * f / t.height);
    out.push(`<line x1="${(SX - r - 3).toFixed(1)}" y1="${yOf(f).toFixed(1)}" x2="${(SX + r + 3).toFixed(1)}" y2="${yOf(f).toFixed(1)}" stroke="#5B6474" stroke-width="1.6"/>`);
  }
  out.push(`<text x="${SX}" y="${top + PH + 16}" font-size="9" fill="#6B7280" text-anchor="middle">Ø ${f1(t.baseDiameter)} → ${f1(t.topDiameter)} m</text>`);
  // the findings
  const taken: { x: number, y: number }[] = [];
  for (const it of [...items].sort((a, b) => a.heightM - b.heightM)) {
    let cx = it.bearing === null ? UX + UNKNOWN_W / 2 : xOf(it.bearing);
    const cy = yOf(it.heightM);
    for (let i = 0; i < 6 && taken.some(p => Math.hypot(p.x - cx, p.y - cy) < 15); i++) { cx += 13; }
    taken.push({ x: cx, y: cy });
    const colour = SEVERITY_COLOUR[it.severity as number] || NONE_COLOUR;
    if (it.spanM && it.spanM[1] - it.spanM[0] > 0.2) {
      const y1 = yOf(it.spanM[1]), y0 = yOf(it.spanM[0]);
      out.push(`<rect x="${(cx - 4).toFixed(1)}" y="${y1.toFixed(1)}" width="8" height="${Math.max(2, y0 - y1).toFixed(1)}" rx="3" fill="${colour}" opacity="0.28"/>`);
    }
    const num = esc(it.ref.replace(/^F-0*/, '') || it.ref);
    const how = it.source === 'model' ? 'on the 3D model' : it.source === 'photo' ? 'where its photo looks' : it.source === 'tag' ? 'from a tag' : 'given';
    const tip = `${it.ref}${it.label ? ` ${it.label}` : ''} · ${f1(it.heightM)} m up the tower${t.flanges.length ? ` (section ${sectionOf(t, it.heightM)})` : ''}, `
      + `${it.bearing === null ? 'facing not known' : `facing ${Math.round(it.bearing)}° (${COMPASS[Math.round(it.bearing / 45) % 8]})`} (${how})`;
    const shape = it.source === 'model'
      ? `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="8" fill="${colour}" stroke="#FFFFFF" stroke-width="1.5"/>`
      : `<rect x="${(cx - 7).toFixed(1)}" y="${(cy - 7).toFixed(1)}" width="14" height="14" transform="rotate(45 ${cx.toFixed(1)} ${cy.toFixed(1)})" fill="${colour}" stroke="#FFFFFF" stroke-width="1.5"/>`;
    out.push(`<g data-finding="${esc(it.id)}" style="cursor:pointer"><title>${esc(tip)}</title>${shape}`
      + `<text x="${cx.toFixed(1)}" y="${(cy + 3.4).toFixed(1)}" font-size="${num.length > 2 ? 7.5 : 9}" font-weight="700" fill="#FFFFFF" text-anchor="middle">${num}</text></g>`);
  }
  // the legend and the note
  let lx = X0;
  const ly = top + PH + 38;
  for (const [s, name] of [[3, 'Severe'], [2, 'Moderate'], [1, 'Minor']] as [number, string][]) {
    out.push(`<circle cx="${lx + 6}" cy="${ly - 4}" r="6" fill="${SEVERITY_COLOUR[s]}"/><text x="${lx + 16}" y="${ly}" font-size="10.5" fill="#3B4252">${name}</text>`);
    lx += 82;
  }
  out.push(`<circle cx="${lx + 6}" cy="${ly - 4}" r="6" fill="#FFFFFF" stroke="#3B4252"/><text x="${lx + 16}" y="${ly}" font-size="10.5" fill="#3B4252">placed on the 3D model</text>`);
  lx += 150;
  out.push(`<rect x="${lx + 1}" y="${ly - 9}" width="10" height="10" transform="rotate(45 ${lx + 6} ${ly - 4})" fill="#FFFFFF" stroke="#3B4252"/><text x="${lx + 16}" y="${ly}" font-size="10.5" fill="#3B4252">given</text>`);
  if (opts.note) { out.push(`<text x="${X0}" y="${ly + 20}" font-size="10" fill="#6B7280">${esc(opts.note)}</text>`); }
  out.push('</svg>');
  return out.join('');
}
