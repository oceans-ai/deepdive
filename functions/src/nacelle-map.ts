/**
 * The nacelle map (step D5): a wind turbine's nacelle unfolded like a box's net, to its sizes, with the findings on it.
 *
 *              [ right side ]
 *   (spinner) [front][   roof   ][rear][ underside ]
 *              [ left side  ]
 *
 * Left and right as seen from behind the nacelle, looking towards the hub; the roof seen from above with the front at
 * the left, so its left side is at the bottom. On the roof, where its fittings usually are: the met station, the
 * aviation lights, the hatch, the lightning rod. Below, the inside: the drivetrain from the hub back (main bearing, main
 * shaft, gearbox, coupling, brake, generator), what sits on the floor and the walls (yaw system, hydraulics, converter,
 * transformer, control cabinet, cooling, the service crane), the pitch system in the hub.
 *
 * A finding is a numbered dot coloured by severity: at its place on a face when the turbine's 3D model put it there
 * (round), else in its part's box (a diamond: given, as the finding's Where on the nacelle). One SVG for the screen and
 * for reports (the nacelle-map block); each dot carries data-finding.
 */
import { SEVERITY_COLOUR } from './blade-map';

export interface NacelleSpec { length: number, width: number, height: number }
export interface NacelleItem {
  id: string, ref: string, location: string, alongM?: number | null, acrossM?: number | null, upM?: number | null, nearBlade?: string | null,
  severity?: number | null, label?: string, source: 'model' | 'given' | 'tag' | 'photo',
}

const NONE_COLOUR = '#8A8F98';
const esc = (v: any) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** The nacelle of a turbine model's specification. */
export function nacelleOf(spec: any): NacelleSpec {
  return { length: Number(spec?.nacelleLength) || 14, width: Number(spec?.nacelleWidth) || 3.8, height: Number(spec?.nacelleHeight) || 3.8 };
}

// the inside, along the nacelle (0 the front, 1 the rear) and up its section (0 the floor, 1 the roof)
const INSIDE: Record<string, [number, number, number, number]> = {
  'Main bearing': [0.04, 0.14, 0.30, 0.70], 'Main shaft': [0.14, 0.30, 0.40, 0.60], 'Gearbox': [0.30, 0.50, 0.22, 0.78],
  'Coupling': [0.50, 0.55, 0.40, 0.60], 'Brake': [0.55, 0.60, 0.36, 0.64], 'Generator': [0.60, 0.78, 0.25, 0.75],
  'Yaw system': [0.30, 0.62, 0.0, 0.14], 'Hydraulics': [0.14, 0.28, 0.0, 0.24], 'Converter': [0.80, 0.90, 0.0, 0.50],
  'Transformer': [0.90, 0.99, 0.0, 0.50], 'Control cabinet': [0.80, 0.90, 0.55, 0.92], 'Cooling system': [0.90, 0.99, 0.55, 0.92],
  'Service crane': [0.62, 0.80, 0.86, 1.0],
};
// on the roof: along from the front, across (-1 the right side, 1 the left), as fractions
const ROOF_FITTINGS: Record<string, [number, number]> = {
  'Met station': [0.90, 0.0], 'Aviation light': [0.95, 0.55], 'Roof hatch': [0.62, 0.0], 'Lightning protection': [0.97, -0.55],
};

export function nacelleMapSvg(n: NacelleSpec, items: NacelleItem[], opts: { title?: string, note?: string } = {}): string {
  const M = 20, GAP = 6, W0 = 860;
  const spin = 0.55 * Math.min(n.width, n.height);
  const s = (W0 - 2 * M - 4 * GAP) / (2 * spin + 2 * n.height + 2 * n.length);
  const L = n.length * s, Wd = n.width * s, Hh = n.height * s, R = spin * s;
  const top = opts.title ? 40 : 14;
  const FX = M + 2 * R + GAP, RX = FX + Hh + GAP, BX = RX + L + GAP, UX = BX + Hh + GAP;
  const RSY = top + 14, RY = RSY + Hh + GAP, LSY = RY + Wd + GAP;
  const IY = LSY + Hh + 44, IH = Math.max(110, Hh * 2.2), IX = RX, IL = L;
  const Hsvg = IY + IH + 70 + (opts.note ? 20 : 0);
  const W = Math.max(W0, UX + L + M);
  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W.toFixed(0)} ${Hsvg.toFixed(0)}" width="${W.toFixed(0)}" height="${Hsvg.toFixed(0)}" font-family="Helvetica, Arial, sans-serif" role="img" aria-label="${esc(opts.title || 'Nacelle map')}">`);
  out.push(`<rect x="0" y="0" width="${W.toFixed(0)}" height="${Hsvg.toFixed(0)}" fill="#FFFFFF"/>`);
  if (opts.title) { out.push(`<text x="${M}" y="24" font-size="15" font-weight="700" fill="#1F2430">${esc(opts.title)}</text>`); }
  const face = (x: number, y: number, w: number, h: number, name: string, region: string) => {
    out.push(`<rect data-region="nacelle:${region}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" fill="#F3F5F9" stroke="#5B6474" stroke-width="1"/>`);
    out.push(`<text x="${(x + 5).toFixed(1)}" y="${(y + 12).toFixed(1)}" font-size="9.5" fill="#6B7280">${esc(name)}</text>`);
  };
  face(RX, RSY, L, Hh, 'Right side', 'Nacelle right side'); face(FX, RY, Hh, Wd, 'Front', 'Nacelle front'); face(RX, RY, L, Wd, 'Roof (front at the left)', 'Nacelle roof');
  face(BX, RY, Hh, Wd, 'Rear', 'Nacelle rear'); face(UX, RY, L, Wd, 'Underside', 'Nacelle underside'); face(RX, LSY, L, Hh, 'Left side', 'Nacelle left side');
  // the spinner, its blade roots (A up)
  const SCX = FX - GAP / 2 - R, SCY = RY + Wd / 2;
  out.push(`<circle data-region="nacelle:Spinner" cx="${SCX.toFixed(1)}" cy="${SCY.toFixed(1)}" r="${R.toFixed(1)}" fill="#F3F5F9" stroke="#5B6474" stroke-width="1"/>`);
  const rootAt = (b: string) => { const k = ['A', 'B', 'C'].indexOf(b), ang = (k * 120) * Math.PI / 180; return [SCX + Math.sin(ang) * R * 0.62, SCY - Math.cos(ang) * R * 0.62]; };
  for (const b of ['A', 'B', 'C']) {
    const [x, y] = rootAt(b);
    out.push(`<text x="${x.toFixed(1)}" y="${(y + 3).toFixed(1)}" font-size="9" fill="#9AA3B2" text-anchor="middle">${b}</text>`);
  }
  out.push(`<text x="${SCX.toFixed(1)}" y="${(SCY - R - 5).toFixed(1)}" font-size="9.5" fill="#6B7280" text-anchor="middle">Spinner</text>`);
  // the roof's fittings
  const roofXY = (along: number, across: number) => [RX + along * s, RY + (n.width / 2 + across) * s];
  for (const [name, [fa, fc]] of Object.entries(ROOF_FITTINGS)) {
    const [x, y] = roofXY(fa * n.length, fc * n.width / 2);
    out.push(`<rect data-region="nacelle:${esc(name)}" x="${(x - 3).toFixed(1)}" y="${(y - 3).toFixed(1)}" width="6" height="6" fill="#C9D2E0" stroke="#5B6474" stroke-width="0.8"><title>${esc(name)}</title></rect>`);
  }
  // the inside
  out.push(`<text x="${IX}" y="${(IY - 8).toFixed(1)}" font-size="10.5" font-weight="700" fill="#3B4252">Inside (seen from the left; front at the left)</text>`);
  out.push(`<rect x="${IX}" y="${IY.toFixed(1)}" width="${IL.toFixed(1)}" height="${IH.toFixed(1)}" fill="#FAFBFD" stroke="#5B6474" stroke-width="1"/>`);
  const box = (name: string): [number, number, number, number] => {
    const [a0, a1, u0, u1] = INSIDE[name];
    return [IX + a0 * IL, IY + (1 - u1) * IH, (a1 - a0) * IL, (u1 - u0) * IH];
  };
  for (const name of Object.keys(INSIDE)) {
    const [x, y, w, h] = box(name);
    out.push(`<rect data-region="nacelle:${esc(name)}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" fill="#E9EDF3" stroke="#9AA3B2" stroke-width="0.8" rx="2"/>`);
    // narrow and tall: the name up the box; narrow and short: its first word
    const up = w < 44 && h > w * 1.4;
    const label = up || w >= 44 ? name : name.split(' ')[0];
    out.push(up
      ? `<text x="${(x + w / 2 + 3).toFixed(1)}" y="${(y + h / 2).toFixed(1)}" font-size="8" fill="#5B6474" text-anchor="middle" transform="rotate(-90 ${(x + w / 2 + 3).toFixed(1)} ${(y + h / 2).toFixed(1)})">${esc(label)}</text>`
      : `<text x="${(x + w / 2).toFixed(1)}" y="${(y + h / 2 + 3).toFixed(1)}" font-size="${w < 44 ? 7 : 8.5}" fill="#5B6474" text-anchor="middle">${esc(label)}</text>`);
  }
  const PHX = IX - GAP - R, PHY = IY + IH / 2;          // the hub, and the pitch system in it
  out.push(`<circle data-region="nacelle:Pitch system" cx="${PHX.toFixed(1)}" cy="${PHY.toFixed(1)}" r="${R.toFixed(1)}" fill="#E9EDF3" stroke="#9AA3B2" stroke-width="0.8"/>`);
  out.push(`<text x="${PHX.toFixed(1)}" y="${(PHY + 3).toFixed(1)}" font-size="8.5" fill="#5B6474" text-anchor="middle">Pitch</text>`);

  // where a finding goes
  const placed = new Map<string, number>();
  const spread = (key: string, x: number, y: number): [number, number] => {
    const k = placed.get(key) || 0; placed.set(key, k + 1);
    return [x + (k % 4) * 15, y + Math.floor(k / 4) * 15];
  };
  const posOf = (it: NacelleItem): [number, number] => {
    const has = typeof it.alongM === 'number' && typeof it.acrossM === 'number' && typeof it.upM === 'number' && it.source === 'model';
    const al = clamp(it.alongM ?? n.length / 2, 0, n.length), ac = clamp(it.acrossM ?? 0, -n.width / 2, n.width / 2), up = clamp(it.upM ?? 0, -n.height / 2, n.height / 2);
    switch (it.location) {
      case 'Spinner': {
        if (it.nearBlade) { const [x, y] = rootAt(it.nearBlade); return spread(`sp${it.nearBlade}`, x, y + 11); }
        return spread('sp', SCX, SCY);
      }
      case 'Nacelle roof': return has ? [RX + al * s, RY + (n.width / 2 + ac) * s] : spread('roof', RX + L * 0.4, RY + Wd / 2);
      case 'Nacelle front': return has ? [FX + (n.height / 2 + up) * s, RY + (n.width / 2 + ac) * s] : spread('front', FX + Hh / 2, RY + Wd / 2);
      case 'Nacelle rear': return has ? [BX + (n.height / 2 - up) * s, RY + (n.width / 2 + ac) * s] : spread('rear', BX + Hh / 2, RY + Wd / 2);
      case 'Nacelle underside': return has ? [UX + (n.length - al) * s, RY + (n.width / 2 + ac) * s] : spread('under', UX + L / 2, RY + Wd / 2);
      case 'Nacelle left side': return has ? [RX + al * s, LSY + (n.height / 2 - up) * s] : spread('left', RX + L * 0.45, LSY + Hh / 2);
      case 'Nacelle right side': return has ? [RX + al * s, RSY + (n.height / 2 + up) * s] : spread('right', RX + L * 0.45, RSY + Hh / 2);
      case 'Pitch system': return spread('pitch', PHX, PHY - R * 0.45);
    }
    if (ROOF_FITTINGS[it.location]) { const [fa, fc] = ROOF_FITTINGS[it.location]; const [x, y] = roofXY(fa * n.length, fc * n.width / 2); return spread(it.location, x, y - 12); }
    if (INSIDE[it.location]) { const [x, y, w, h] = box(it.location); return spread(it.location, x + Math.min(12, w / 2), y + h / 2 - 8); }
    return spread('other', RX + L * 0.5, RY + Wd / 2);
  };
  for (const it of items) {
    const [cx, cy] = posOf(it);
    const colour = SEVERITY_COLOUR[it.severity as number] || NONE_COLOUR;
    const num = esc(it.ref.replace(/^F-0*/, '') || it.ref);
    const how = it.source === 'model' ? 'on the 3D model' : it.source === 'photo' ? 'where its photo looks' : it.source === 'tag' ? 'from a tag' : 'given';
    const tip = `${it.ref}${it.label ? ` ${it.label}` : ''} · ${it.location}${it.nearBlade ? ` (by blade ${it.nearBlade})` : ''}`
      + `${it.source === 'model' && typeof it.alongM === 'number' && it.location !== 'Spinner' ? `, ${(Math.round(it.alongM * 10) / 10).toFixed(1)} m from the front` : ''} (${how})`;
    const shape = it.source === 'model'
      ? `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="7.5" fill="${colour}" stroke="#FFFFFF" stroke-width="1.5"/>`
      : `<rect x="${(cx - 6.5).toFixed(1)}" y="${(cy - 6.5).toFixed(1)}" width="13" height="13" transform="rotate(45 ${cx.toFixed(1)} ${cy.toFixed(1)})" fill="${colour}" stroke="#FFFFFF" stroke-width="1.5"/>`;
    out.push(`<g data-finding="${esc(it.id)}" style="cursor:pointer"><title>${esc(tip)}</title>${shape}`
      + `<text x="${cx.toFixed(1)}" y="${(cy + 3.2).toFixed(1)}" font-size="${num.length > 2 ? 7 : 8.5}" font-weight="700" fill="#FFFFFF" text-anchor="middle">${num}</text></g>`);
  }
  // the legend, the note
  let lx = M;
  const ly = IY + IH + 30;
  for (const [sv, name] of [[3, 'Severe'], [2, 'Moderate'], [1, 'Minor']] as [number, string][]) {
    out.push(`<circle cx="${lx + 6}" cy="${ly - 4}" r="6" fill="${SEVERITY_COLOUR[sv]}"/><text x="${lx + 16}" y="${ly}" font-size="10.5" fill="#3B4252">${name}</text>`);
    lx += 82;
  }
  out.push(`<circle cx="${lx + 6}" cy="${ly - 4}" r="6" fill="#FFFFFF" stroke="#3B4252"/><text x="${lx + 16}" y="${ly}" font-size="10.5" fill="#3B4252">placed on the 3D model</text>`);
  lx += 150;
  out.push(`<rect x="${lx + 1}" y="${ly - 9}" width="10" height="10" transform="rotate(45 ${lx + 6} ${ly - 4})" fill="#FFFFFF" stroke="#3B4252"/><text x="${lx + 16}" y="${ly}" font-size="10.5" fill="#3B4252">given (in its part)</text>`);
  out.push(`<text x="${W - M}" y="${ly}" font-size="9.5" fill="#6B7280" text-anchor="end">${(Math.round(n.length * 10) / 10)} × ${(Math.round(n.width * 10) / 10)} × ${(Math.round(n.height * 10) / 10)} m</text>`);
  if (opts.note) { out.push(`<text x="${M}" y="${ly + 20}" font-size="10" fill="#6B7280">${esc(opts.note)}</text>`); }
  out.push('</svg>');
  return out.join('');
}
