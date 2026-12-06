/**
 * A jacket's structure (step D6): a fixed steel offshore jacket described by a few numbers, its members named, and
 * where on it a finding is. Kept on the asset (`jacket`), set in the asset's Details › Jacket (asset-structure.component.ts).
 *
 *   legs        3 or 4. Four legs stand in rows A and B and columns 1 and 2 (legs A1, A2, B1, B2), its faces Row A
 *               (A1–A2), Row B (B1–B2), Row 1 (A1–B1), Row 2 (A2–B2). Three legs are A, B and C, its faces A-B, B-C
 *               and C-A.
 *   levels      the horizontal framing levels, top first: {name, elevation} (m above the datum; negative below it).
 *               The bottom level is usually the mudline frame.
 *   seabed      the seabed's elevation (m; negative), datum LAT or MSL.
 *   topSpacing, bottomSpacing   the distance between neighbouring legs at the top level and at the seabed (m): the
 *               jacket's batter.
 *   bracing     each bay's diagonals on each face: 'X' (two crossing), 'K' (two meeting at the middle of the
 *               horizontal below), 'single' (one, alternating).
 *
 * Members, named as the map labels them (a project's own numbering can be given on the finding as text):
 *   Leg A1 · H2 Row A (the horizontal at level 2 on that face) · D1a Row A, D1b Row A (bay 1's diagonals, bay 1 is
 *   between levels 1 and 2) · Node A1 L2 (a leg at a level) · Node X1 Row A (an X's crossing).
 */
export interface JacketLevel { name: string, elevation: number }
export interface Jacket {
  legs: 3 | 4, levels: JacketLevel[], seabed: number, datum: 'LAT' | 'MSL', topSpacing: number, bottomSpacing: number, bracing: 'X' | 'K' | 'single',
}
export interface Member { id: string, kind: 'leg' | 'horizontal' | 'diagonal' | 'node', face: string, a: [number, number], b: [number, number] }

export const FACES4 = ['Row A', 'Row B', 'Row 1', 'Row 2'];
export const FACES3 = ['Face A-B', 'Face B-C', 'Face C-A'];
export const ALL_FACES = [...FACES4, ...FACES3];

const n = (v: any) => Number(v);
const fail = (m: string) => { const e: any = new Error(m); e.status = 400; throw e; };

/** A jacket as given, checked and put in order (levels top first). */
export function jacketOf(b: any): Jacket {
  const legs = n(b?.legs) === 3 ? 3 : n(b?.legs) === 4 ? 4 : fail('Legs: 3 or 4');
  const lv = Array.isArray(b?.levels) ? b.levels : [];
  if (lv.length < 2 || lv.length > 12) { fail('Between 2 and 12 framing levels'); }
  const levels: JacketLevel[] = lv.map((l: any, i: number) => {
    const e = n(l?.elevation);
    if (!Number.isFinite(e) || e < -400 || e > 100) { fail(`Level ${i + 1}: an elevation from -400 to 100 m`); }
    return { name: String(l?.name || `L${i + 1}`).slice(0, 20), elevation: Math.round(e * 100) / 100 };
  }).sort((x: JacketLevel, y: JacketLevel) => y.elevation - x.elevation);
  if (new Set(levels.map(l => l.elevation)).size !== levels.length) { fail('Two levels at the same elevation'); }
  const seabed = n(b?.seabed);
  if (!Number.isFinite(seabed) || seabed > levels[levels.length - 1].elevation + 0.001 || seabed < -400) { fail('The seabed: at or below the lowest level, above -400 m'); }
  const top = n(b?.topSpacing), bottom = n(b?.bottomSpacing);
  if (!(top > 0 && top <= 200) || !(bottom > 0 && bottom <= 200)) { fail('Leg spacing at the top and at the seabed: 0 to 200 m'); }
  const bracing = ['X', 'K', 'single'].includes(b?.bracing) ? b.bracing : fail('Bracing: X, K or single');
  return { legs, levels, seabed: Math.round(seabed * 100) / 100, datum: b?.datum === 'MSL' ? 'MSL' : 'LAT', topSpacing: top, bottomSpacing: bottom, bracing };
}

export function facesOf(j: Jacket): string[] { return j.legs === 4 ? FACES4 : FACES3; }
/** A face's two legs, left then right as drawn. */
export function legsOf(j: Jacket, face: string): [string, string] {
  const m: Record<string, [string, string]> = { 'Row A': ['A1', 'A2'], 'Row B': ['B1', 'B2'], 'Row 1': ['A1', 'B1'], 'Row 2': ['A2', 'B2'],
                                                'Face A-B': ['A', 'B'], 'Face B-C': ['B', 'C'], 'Face C-A': ['C', 'A'] };
  return m[face];
}

/** The leg spacing at an elevation (the batter, straight from the top level to the seabed). */
export function spacingAt(j: Jacket, e: number): number {
  const top = j.levels[0].elevation, t = (top - e) / Math.max(0.001, top - j.seabed);
  return j.topSpacing + (j.bottomSpacing - j.topSpacing) * Math.max(0, Math.min(1, t));
}

/** Its members on each face, in face coordinates: x across the face from its middle (m), y the elevation (m). */
export function membersOf(j: Jacket): Member[] {
  const out: Member[] = [];
  const x = (e: number, side: -1 | 1) => side * spacingAt(j, e) / 2;
  for (const face of facesOf(j)) {
    const [l, r] = legsOf(j, face);
    const top = j.levels[0].elevation, bot = j.seabed;
    out.push({ id: `Leg ${l}`, kind: 'leg', face, a: [x(top, -1), top], b: [x(bot, -1), bot] });
    out.push({ id: `Leg ${r}`, kind: 'leg', face, a: [x(top, 1), top], b: [x(bot, 1), bot] });
    j.levels.forEach((lv, i) => {
      out.push({ id: `H${i + 1} ${face}`, kind: 'horizontal', face, a: [x(lv.elevation, -1), lv.elevation], b: [x(lv.elevation, 1), lv.elevation] });
      out.push({ id: `Node ${l} ${lv.name}`, kind: 'node', face, a: [x(lv.elevation, -1), lv.elevation], b: [x(lv.elevation, -1), lv.elevation] });
      out.push({ id: `Node ${r} ${lv.name}`, kind: 'node', face, a: [x(lv.elevation, 1), lv.elevation], b: [x(lv.elevation, 1), lv.elevation] });
    });
    for (let i = 0; i + 1 < j.levels.length; i++) {
      const e0 = j.levels[i].elevation, e1 = j.levels[i + 1].elevation, k = i + 1;
      if (j.bracing === 'X') {
        out.push({ id: `D${k}a ${face}`, kind: 'diagonal', face, a: [x(e0, -1), e0], b: [x(e1, 1), e1] });
        out.push({ id: `D${k}b ${face}`, kind: 'diagonal', face, a: [x(e0, 1), e0], b: [x(e1, -1), e1] });
        const [cx, cy] = crossing([x(e0, -1), e0], [x(e1, 1), e1], [x(e0, 1), e0], [x(e1, -1), e1]);
        out.push({ id: `Node X${k} ${face}`, kind: 'node', face, a: [cx, cy], b: [cx, cy] });
      } else if (j.bracing === 'K') {
        out.push({ id: `D${k}a ${face}`, kind: 'diagonal', face, a: [x(e0, -1), e0], b: [0, e1] });
        out.push({ id: `D${k}b ${face}`, kind: 'diagonal', face, a: [x(e0, 1), e0], b: [0, e1] });
        out.push({ id: `Node K${k} ${face}`, kind: 'node', face, a: [0, e1], b: [0, e1] });
      } else {
        const s = (i % 2 ? 1 : -1) as -1 | 1;
        out.push({ id: `D${k} ${face}`, kind: 'diagonal', face, a: [x(e0, s), e0], b: [x(e1, (-s) as -1 | 1), e1] });
      }
    }
  }
  return out;
}

function crossing(p1: [number, number], p2: [number, number], p3: [number, number], p4: [number, number]): [number, number] {
  const d = (p1[0] - p2[0]) * (p3[1] - p4[1]) - (p1[1] - p2[1]) * (p3[0] - p4[0]);
  if (Math.abs(d) < 1e-9) { return [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2]; }
  const a = p1[0] * p2[1] - p1[1] * p2[0], b = p3[0] * p4[1] - p3[1] * p4[0];
  return [(a * (p3[0] - p4[0]) - (p1[0] - p2[0]) * b) / d, (a * (p3[1] - p4[1]) - (p1[1] - p2[1]) * b) / d];
}

/** A member by its name, as people type it (case and spaces don't matter). */
export function findMember(members: Member[], name: string): Member | null {
  const k = String(name || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!k) { return null; }
  return members.find(m => m.id.toLowerCase() === k) || members.find(m => m.id.toLowerCase() === `leg ${k}` || m.id.toLowerCase() === `node ${k}`) || null;
}

/**
 * Where a finding is drawn: on its member (at its elevation when it gives one, else the member's middle), else on its
 * face at its elevation, else nowhere on a face (its elevation alone: the "face?" column). Null when nothing places it.
 */
export function placeOnJacket(j: Jacket, members: Member[], v: { member?: string, face?: string, elevation?: number | null })
  : { face: string | null, x: number, y: number, member: string | null } | null {
  const m = v.member ? findMember(members, v.member) : null;
  const e = typeof v.elevation === 'number' && Number.isFinite(v.elevation) ? v.elevation : null;
  if (m) {
    // a leg is on two faces: the one asked for, else its first
    const on = m.kind === 'leg' && v.face && ALL_FACES.includes(v.face) ? members.find(x => x.id === m.id && x.face === v.face) || m : m;
    if (on.kind === 'node') { return { face: on.face, x: on.a[0], y: on.a[1], member: on.id }; }
    const [ax, ay] = on.a, [bx, by] = on.b;
    let t = 0.5;
    if (e !== null && Math.abs(by - ay) > 1e-6) { t = Math.max(0, Math.min(1, (e - ay) / (by - ay))); }
    return { face: on.face, x: ax + (bx - ax) * t, y: ay + (by - ay) * t, member: on.id };
  }
  if (v.face && facesOf(j).includes(v.face) && e !== null) { return { face: v.face, x: 0, y: e, member: null }; }
  if (e !== null) { return { face: null, x: 0, y: e, member: null }; }
  return null;
}
