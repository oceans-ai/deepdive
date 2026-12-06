/**
 * The blade map (step D2): a turbine's blades drawn flat, as blade inspection reports show them, with the findings on
 * them. For each blade, from root (left) to tip (right):
 *   - its leading edge (a strip);
 *   - its pressure side and its suction side (the blade's outline from its chord along the span, the leading edge at
 *     the top);
 *   - its trailing edge (a strip);
 *   - a metre scale, and the root, middle and tip thirds.
 * A finding is a numbered dot, coloured by severity: across a side's outline at its chord position, along at its
 * distance from the root, a band for how far its outline runs. A dot is round when its place came from the turbine's 3D
 * model, a diamond when it was given by hand (the finding's Blade and Distance from root) or by a blade tag.
 *
 * One SVG for the screen (Models & drawings › Blades) and for reports (the blade-map block): plain shapes, its own
 * light background, escaped text. Each dot carries data-finding (the finding's id) for the screen; each blade's shapes
 * data-region="blade:A" (Tags & data map colours them by their tag: api/schematics.ts).
 *
 * The outline is the turbine model's (services/photogrammetry/turbine/geometry.py `distributions`, ported here: keep
 * the two alike): NREL's 5-MW reference blade scaled by the blade's length, widest chord and root.
 */

export interface BladeSpec { bladeLength: number, maxChord: number, rootDiameter: number }
export interface MapItem {
  id: string, ref: string, blade: 'A' | 'B' | 'C', distanceFromRoot: number, bladeSide?: string | null, chordPosition?: number | null,
  spanM?: [number, number] | null, severity?: number | null, label?: string, source: 'model' | 'given' | 'tag' | 'photo',
}

const S = [0.0, 0.0222, 0.0667, 0.1111, 0.1667, 0.2333, 0.3000, 0.3667, 0.4333, 0.5000, 0.5667, 0.6333, 0.7000, 0.7667, 0.8333, 0.8889, 0.9333, 0.9778, 1.0];
const CHORD = [3.542, 3.542, 3.854, 4.167, 4.557, 4.652, 4.458, 4.249, 4.007, 3.748, 3.502, 3.256, 3.010, 2.764, 2.518, 2.313, 2.086, 1.419, 0.9];
const THICK = [1.0, 1.0, 1.0, 1.0, 0.405, 0.35, 0.35, 0.30, 0.25, 0.25, 0.21, 0.21, 0.18, 0.18, 0.18, 0.18, 0.18, 0.18, 0.18];
export const BLADES: ('A' | 'B' | 'C')[] = ['A', 'B', 'C'];
export const SEVERITY_COLOUR: Record<number, string> = { 3: '#D93A3A', 2: '#E59A1A', 1: '#2F9E6A' };
const NONE_COLOUR = '#8A8F98';

function interp(x: number, xs: number[], ys: number[]): number {
  if (x <= xs[0]) { return ys[0]; }
  for (let i = 1; i < xs.length; i++) {
    if (x <= xs[i]) { const t = (x - xs[i - 1]) / (xs[i] - xs[i - 1]); return ys[i - 1] + t * (ys[i] - ys[i - 1]); }
  }
  return ys[ys.length - 1];
}
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** A blade's sizes from its length alone (the reference turbine scaled). */
export function specFromLength(bladeLength: number): BladeSpec {
  const k = bladeLength / 61.5;
  return { bladeLength, maxChord: 4.652 * k, rootDiameter: 3.542 * k };
}

/** Chord (m) and the pitch axis' place on it (from the leading edge, as a fraction) at span fraction s. */
export function chordAt(spec: BladeSpec, s: number): { chord: number, axis: number } {
  const k = spec.maxChord / 4.652;
  const root = spec.rootDiameter - 3.542 * k;
  let chord = interp(s, S, CHORD) * k + root * clamp(1 - s / 0.2333, 0, 1);
  const tip = clamp((1 - s) / 0.02, 0, 1);
  chord *= Math.sqrt(clamp(1 - (1 - tip) ** 2, 0.0004, 1));
  const thickM = interp(s, S, CHORD.map((c, i) => c * THICK[i])) * k + root * clamp(1 - s / 0.2333, 0, 1);
  const rel = clamp(thickM / Math.max(chord, 1e-6), 0.12, 1);
  return { chord, axis: interp(rel, [0.405, 1.0], [0.25, 0.5]) };
}

const esc = (v: any) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const f1 = (v: number) => (Math.round(v * 10) / 10).toFixed(1).replace(/\.0$/, '');

type Row = 'Leading edge' | 'Pressure side' | 'Suction side' | 'Trailing edge';
const ROWS: Row[] = ['Leading edge', 'Pressure side', 'Suction side', 'Trailing edge'];

/** The blade map's SVG. blades: which to draw (all three by default); width: in the SVG's own units. */
export function bladeMapSvg(spec: BladeSpec, items: MapItem[], opts: { blades?: ('A' | 'B' | 'C')[], title?: string, note?: string } = {}): string {
  const blades = opts.blades?.length ? opts.blades : BLADES;
  const W = 1000, X0 = 112, X1 = W - 24;
  const L = spec.bladeLength;
  const sx = (X1 - X0) / L;
  const samples = Array.from({ length: 121 }, (_, i) => i / 120);
  const prof = samples.map(s => chordAt(spec, s));
  // the leading edge drawn straight, the chord hanging from it (as blade maps draw a blade): its true chord along the span
  const cMax = Math.max(...prof.map(p => p.chord));
  const sy = Math.min(sx, 78 / cMax);                              // true to scale when it fits
  const sideH = cMax * sy + 10, stripH = 16, gap = 4, titleH = 24, scaleH = 22;
  const rowH: Record<Row, number> = { 'Leading edge': stripH, 'Pressure side': sideH, 'Suction side': sideH, 'Trailing edge': stripH };
  const xOf = (d: number) => X0 + clamp(d, 0, L) * sx;
  const step = L > 90 ? 10 : L > 30 ? 5 : 2;
  const out: string[] = [];
  let y = 8;
  if (opts.title) { out.push(`<text x="${X0}" y="${y + 14}" font-size="15" font-weight="600" fill="#1E2430">${esc(opts.title)}</text>`); y += 26; }
  for (const blade of blades) {
    const mine = items.filter(i => i.blade === blade);
    const top = y;
    out.push(`<g data-blade="${blade}">`);
    out.push(`<text x="8" y="${y + 16}" font-size="14" font-weight="700" fill="#1E2430">Blade ${blade}</text>`
      + `<text x="${X0}" y="${y + 16}" font-size="11" fill="#5A6170">${mine.length} finding${mine.length === 1 ? '' : 's'}</text>`);
    // the thirds
    ['Root', 'Middle', 'Tip'].forEach((z, i) => out.push(`<text x="${xOf(L * (i + 0.5) / 3)}" y="${y + 16}" font-size="10" fill="#7A8090" text-anchor="middle">${z} third</text>`));
    y += titleH;
    const rowTop: Record<string, number> = {};
    for (const r of ROWS) {
      rowTop[r] = y;
      out.push(`<text x="8" y="${y + rowH[r] / 2 + 4}" font-size="11" fill="#5A6170">${r}</text>`);
      if (r === 'Leading edge' || r === 'Trailing edge') {
        out.push(`<rect data-region="blade:${blade}" x="${X0}" y="${y + 3}" width="${(X1 - X0).toFixed(1)}" height="${stripH - 6}" rx="5" fill="${r === 'Leading edge' ? '#F4E2D4' : '#E3E6EA'}" stroke="#B9BEC7" stroke-width="0.8"/>`);
      } else {
        const leY = y + 5;
        const le = samples.map(s => `${xOf(s * L).toFixed(1)},${leY.toFixed(1)}`);
        const te = samples.map((s, i) => `${xOf(s * L).toFixed(1)},${(leY + prof[i].chord * sy).toFixed(1)}`).reverse();
        out.push(`<polygon data-region="blade:${blade}" points="${[...le, ...te].join(' ')}" fill="#EEF0F3" stroke="#9AA1AD" stroke-width="0.9"/>`);
        out.push(`<polyline points="${le.join(' ')}" fill="none" stroke="#D98A4E" stroke-width="1.4"/>`);   // its leading edge
      }
      y += rowH[r] + gap;
    }
    // thirds and the scale
    for (const i of [1, 2]) { out.push(`<line x1="${xOf(L * i / 3)}" y1="${top + titleH - 2}" x2="${xOf(L * i / 3)}" y2="${y}" stroke="#AEB4BE" stroke-dasharray="3 3" stroke-width="0.8"/>`); }
    out.push(`<line x1="${X0}" y1="${y + 2}" x2="${X1}" y2="${y + 2}" stroke="#7A8090" stroke-width="0.8"/>`);
    for (let d = 0; d <= L + 1e-6; d += step) {
      out.push(`<line x1="${xOf(d)}" y1="${y + 2}" x2="${xOf(d)}" y2="${y + 6}" stroke="#7A8090" stroke-width="0.8"/>`
        + `<text x="${xOf(d)}" y="${y + 17}" font-size="9.5" fill="#5A6170" text-anchor="middle">${d} m</text>`);
    }
    // the findings: bands for how far they run, then their dots (moved off each other)
    const taken: { x: number, y: number }[] = [];
    const placedDots: string[] = [];
    for (const it of [...mine].sort((a, b) => a.distanceFromRoot - b.distanceFromRoot)) {
      const row: Row = (ROWS as string[]).includes(String(it.bladeSide)) ? it.bladeSide as Row : 'Pressure side';
      const s = clamp(it.distanceFromRoot / L, 0, 1);
      let cy: number;
      if (row === 'Leading edge' || row === 'Trailing edge') {
        cy = rowTop[row] + stripH / 2;
      } else {
        const leY = rowTop[row] + 5;
        cy = leY + clamp((it.chordPosition ?? 50) / 100, 0, 1) * chordAt(spec, s).chord * sy;
      }
      let cx = xOf(it.distanceFromRoot);
      for (let k = 0; k < 6 && taken.some(t => Math.hypot(t.x - cx, t.y - cy) < 15); k++) { cx += 13; }
      taken.push({ x: cx, y: cy });
      const colour = SEVERITY_COLOUR[it.severity as number] || NONE_COLOUR;
      if (it.spanM && it.spanM[1] - it.spanM[0] > 0.2) {
        out.push(`<rect x="${xOf(it.spanM[0]).toFixed(1)}" y="${(cy - 4).toFixed(1)}" width="${Math.max(2, (it.spanM[1] - it.spanM[0]) * sx).toFixed(1)}" height="8" rx="3" fill="${colour}" opacity="0.28"/>`);
      }
      const num = esc(it.ref.replace(/^F-0*/, '') || it.ref);
      const how = it.source === 'model' ? 'on the 3D model' : it.source === 'tag' ? 'its blade from a tag' : it.source === 'photo' ? 'where its photo looks' : 'given';
      const tip = `${it.ref}${it.label ? ` ${it.label}` : ''} · Blade ${blade}, ${String(it.bladeSide || 'side not given').toLowerCase()}, ${f1(it.distanceFromRoot)} m from the root`
        + `${it.chordPosition !== null && it.chordPosition !== undefined && row !== 'Leading edge' && row !== 'Trailing edge' ? `, ${Math.round(it.chordPosition)} % of the chord` : ''} (${how})`;
      const shape = it.source === 'model'
        ? `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="8" fill="${colour}" stroke="#FFFFFF" stroke-width="1.5"/>`
        : `<rect x="${(cx - 7).toFixed(1)}" y="${(cy - 7).toFixed(1)}" width="14" height="14" transform="rotate(45 ${cx.toFixed(1)} ${cy.toFixed(1)})" fill="${colour}" stroke="#FFFFFF" stroke-width="1.5"/>`;
      placedDots.push(`<g data-finding="${esc(it.id)}" style="cursor:pointer"><title>${esc(tip)}</title>${shape}`
        + `<text x="${cx.toFixed(1)}" y="${(cy + 3.4).toFixed(1)}" font-size="${num.length > 2 ? 7.5 : 9}" font-weight="700" fill="#FFFFFF" text-anchor="middle">${num}</text></g>`);
    }
    out.push(...placedDots, '</g>');
    y += scaleH + 14;
  }
  // the legend
  const lg = [[3, 'Severe'], [2, 'Moderate'], [1, 'Minor']] as [number, string][];
  let lx = X0;
  for (const [sev, name] of lg) {
    out.push(`<circle cx="${lx + 6}" cy="${y + 6}" r="6" fill="${SEVERITY_COLOUR[sev]}"/><text x="${lx + 16}" y="${y + 10}" font-size="11" fill="#3A4150">${name}</text>`);
    lx += 90;
  }
  out.push(`<circle cx="${lx + 6}" cy="${y + 6}" r="6" fill="#FFFFFF" stroke="#5A6170"/><text x="${lx + 16}" y="${y + 10}" font-size="11" fill="#3A4150">on the 3D model</text>`);
  lx += 120;
  out.push(`<rect x="${lx + 1}" y="${y + 1}" width="10" height="10" transform="rotate(45 ${lx + 6} ${y + 6})" fill="#FFFFFF" stroke="#5A6170"/><text x="${lx + 16}" y="${y + 10}" font-size="11" fill="#3A4150">given (blade and distance)</text>`);
  y += 20;
  if (opts.note) { out.push(`<text x="${X0}" y="${y + 10}" font-size="10.5" fill="#5A6170">${esc(opts.note)}</text>`); y += 18; }
  const H = Math.ceil(y + 6);
  const label = `Blade map: ${items.length} finding${items.length === 1 ? '' : 's'} on blades ${blades.join(', ')}, ${f1(L)} m long`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(label)}" `
    + `font-family="Helvetica, Arial, sans-serif"><rect x="0" y="0" width="${W}" height="${H}" fill="#FFFFFF"/>${out.join('')}</svg>`;
}
