/**
 * A turbine model's frame and its cameras, enough to tell where a place on it (a blade's distance from its root and
 * side, the tower's height and facing) lands on each photo placed on it: the same axes as the model is made with
 * (services/photogrammetry/turbine/geometry.py frame, distributions, _blade_axes; keep them in step) and the same
 * projection as cameras.json describes (services/photogrammetry/cameras/model.py project). Used by Assess for the
 * photos placed only by the 3D model (api/assess-pictures.ts).
 *
 * The frame: metres, x east, y north, z up, the origin at the tower's foot. The spec is the full specification the
 * model was made with (resolve()'s), its pose (yaw, azimuth, pitch) the visit's.
 */
type V3 = [number, number, number];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const add = (a: V3, b: V3, k = 1): V3 => [a[0] + k * b[0], a[1] + k * b[1], a[2] + k * b[2]];
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const unit = (a: V3): V3 => { const n = Math.hypot(...a) || 1; return scale(a, 1 / n); };
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const rad = (d: number) => d * Math.PI / 180;

// the NREL 5-MW reference blade (geometry.py): span fraction, chord (m), twist (°)
const S = [0.0, 0.0222, 0.0667, 0.1111, 0.1667, 0.2333, 0.3000, 0.3667, 0.4333, 0.5000, 0.5667, 0.6333, 0.7000, 0.7667, 0.8333, 0.8889, 0.9333, 0.9778, 1.0];
const CHORD = [3.542, 3.542, 3.854, 4.167, 4.557, 4.652, 4.458, 4.249, 4.007, 3.748, 3.502, 3.256, 3.010, 2.764, 2.518, 2.313, 2.086, 1.419, 0.9];
const TWIST = [13.308, 13.308, 13.308, 13.308, 13.308, 11.48, 10.162, 9.011, 7.795, 6.544, 5.361, 4.188, 3.125, 2.319, 1.526, 0.863, 0.370, 0.106, 0.0];
const BLADES = ['A', 'B', 'C'];

function interp(x: number, xs: number[], ys: number[]): number {
  if (x <= xs[0]) { return ys[0]; }
  for (let i = 1; i < xs.length; i++) {
    if (x <= xs[i]) { return ys[i - 1] + (ys[i] - ys[i - 1]) * (x - xs[i - 1]) / (xs[i] - xs[i - 1]); }
  }
  return ys[ys.length - 1];
}

/** Whether a spec has what the frame needs (a made model's full specification). */
export function fullSpec(spec: any): boolean {
  return !!spec && ['hubHeight', 'bladeLength', 'hubRadius', 'overhang', 'tilt', 'cone', 'maxChord', 'rootDiameter', 'towerBaseDiameter', 'towerTopDiameter', 'nacelleHeight']
    .every(k => Number.isFinite(Number(spec[k])));
}

/** A point on the model and the way its surface faces there (outward): null when the place is not on it. */
export interface Spot { point: V3, facing: V3 | null, sizeM: number }

/** Where a blade's place is: on its pitch axis at the distance from the root; its side's outward direction (the
 *  section's own axes, turned by twist and pitch); its size, the chord there. */
export function bladeSpot(spec: any, blade: string, distanceFromRoot: number, side?: string | null): Spot | null {
  const i = BLADES.indexOf(blade), L = Number(spec.bladeLength), r0 = Number(spec.hubRadius);
  if (i < 0 || !Number.isFinite(distanceFromRoot) || distanceFromRoot < -0.5 || distanceFromRoot > L + 0.5) { return null; }
  const yaw = rad(Number(spec.yaw) || 0), tilt = rad(Number(spec.tilt));
  const a: V3 = [Math.sin(yaw) * Math.cos(tilt), Math.cos(yaw) * Math.cos(tilt), Math.sin(tilt)];
  const hub = add([0, 0, Number(spec.hubHeight)], a, Number(spec.overhang));
  const z: V3 = [0, 0, 1];
  const up = unit(add(z, a, -dot(z, a))), right = unit(cross(scale(a, -1), z));
  const phi = rad((Number(spec.azimuth) || 0) + 120 * i), cone = rad(Number(spec.cone));
  const b0 = add(scale(up, Math.cos(phi)), right, Math.sin(phi));
  const t0 = add(scale(up, -Math.sin(phi)), right, Math.cos(phi));
  const b = unit(add(scale(b0, Math.cos(cone)), a, Math.sin(cone)));
  const t = unit(add(t0, b, -dot(t0, b)));
  const s = Math.min(1, Math.max(0, distanceFromRoot / L));
  const k = Number(spec.maxChord) / 4.652;
  const rootExtra = Number(spec.rootDiameter) - 3.542 * k;
  const chord = interp(s, S, CHORD) * k + rootExtra * Math.min(1, Math.max(0, 1 - s / 0.2333));
  const point = add(hub, b, r0 + Math.max(0, distanceFromRoot));
  const an = unit(add(a, b, -dot(a, b)));
  const ang = rad(interp(s, S, TWIST) + (Number(spec.pitch) || 0));
  const lead = add(scale(t, Math.cos(ang)), an, Math.sin(ang));
  const suction = scale(add(scale(an, Math.cos(ang)), t, -Math.sin(ang)), -1);
  const facing: V3 | null = side === 'Leading edge' ? lead : side === 'Trailing edge' ? scale(lead, -1)
    : side === 'Suction side' ? suction : side === 'Pressure side' ? scale(suction, -1) : null;
  return { point, facing, sizeM: Math.max(0.3, chord) };
}

/** Where a place on the tower is: its height above the foot, on the surface facing the bearing (compass, degrees)
 *  when given, else on its axis. */
export function towerSpot(spec: any, height: number, bearing?: number | null): Spot | null {
  const top = Number(spec.hubHeight) - Number(spec.nacelleHeight) / 2;
  if (!Number.isFinite(height) || height < -0.5 || height > top + 0.5) { return null; }
  const r = interp(height / top, [0, 1], [Number(spec.towerBaseDiameter) / 2, Number(spec.towerTopDiameter) / 2]);
  if (bearing === null || bearing === undefined || !Number.isFinite(Number(bearing))) { return { point: [0, 0, height], facing: null, sizeM: 2 * r }; }
  const out: V3 = [Math.sin(rad(Number(bearing))), Math.cos(rad(Number(bearing))), 0];
  return { point: scale(out, r).map((v, j) => j === 2 ? height : v) as V3, facing: out, sizeM: 2 * r };
}

/** Where a point of the frame lands on a camera's photo (its lens' pixels), and how far in front of it; null behind. */
export function project(ln: any, cam: any, P: V3): { u: number, v: number, depth: number } | null {
  const R = cam.rotation, C = cam.position;
  const d: V3 = [P[0] - C[0], P[1] - C[1], P[2] - C[2]];
  const X = dot(R[0], d), Y = dot(R[1], d), Z = dot(R[2], d);
  if (!(Z > 0)) { return null; }
  let x = X / Z, y = Y / Z;
  if (ln.model === 'fisheye') {
    const r = Math.hypot(x, y);
    if (r > 1e-12) { const k = Math.atan(r) / r; x *= k; y *= k; }
  }
  const n = (k: string) => Number(ln[k]) || 0;
  const r2 = x * x + y * y;
  const radial = 1 + n('k1') * r2 + n('k2') * r2 ** 2 + n('k3') * r2 ** 3 + n('k4') * r2 ** 4;
  const xd = x * radial + 2 * n('p1') * x * y + n('p2') * (r2 + 2 * x * x);
  const yd = y * radial + n('p1') * (r2 + 2 * y * y) + 2 * n('p2') * x * y;
  return { u: n('fx') * xd + n('skew') * yd + n('cx'), v: n('fy') * yd + n('cy'), depth: Z };
}

/** Whether the tower stands between a camera and a point (a point not on the tower itself). */
export function towerBetween(spec: any, C: V3, P: V3): boolean {
  const top = Number(spec.hubHeight) - Number(spec.nacelleHeight) / 2;
  // the segment's nearest approach to the tower's axis (the z axis), in plan
  const dx = P[0] - C[0], dy = P[1] - C[1], len2 = dx * dx + dy * dy;
  if (len2 < 1e-9) { return false; }
  const t = Math.min(1, Math.max(0, -(C[0] * dx + C[1] * dy) / len2));
  if (t <= 0.02 || t >= 0.98) { return false; }
  const h = C[2] + t * (P[2] - C[2]);
  if (h < 0 || h > top) { return false; }
  const r = interp(h / top, [0, 1], [Number(spec.towerBaseDiameter) / 2, Number(spec.towerTopDiameter) / 2]);
  return Math.hypot(C[0] + t * dx, C[1] + t * dy) < r;
}

/** Whether a camera sees a spot's side: it is in front of the surface there (facing toward the camera). */
export function facesCamera(spot: Spot, C: V3): boolean {
  if (!spot.facing) { return true; }
  return dot(spot.facing, unit([C[0] - spot.point[0], C[1] - spot.point[1], C[2] - spot.point[2]])) > 0.05;
}
