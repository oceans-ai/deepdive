/**
 * Where an image looks: its GPS from EXIF as decimal degrees, and the ground its corners see (from the drone's position,
 * height, the camera's sensor, focal length and yaw). Used by the upload pipeline (media/prepare.ts).
 */
const geolib = require('geolib');
const { parseDms } = require('dms-conversion');

/** Sensor sizes (mm) of the cameras whose corners are worked out. */
export const sensors: any = {
  'DJI Zenmuse H20T': {
    thermal: { w: 7.68, h: 6.144 },
    visual: { WideCamera: { w: 6.29, h: 4.71 }, ZoomCamera: { w: 7.41, h: 5.56 } },
  },
  'DJI Zenmuse XT S': { thermal: { w: 10.88, h: 8.704 }, visual: {} },
  'DJI MAVIC2-ENTERPRISE-ADVANCED': { thermal: { w: 7.68, h: 5.76 }, visual: { w: 6.4, h: 5.76 } },
};

export function isNullOrUndefinedOrEmpty(value: any): boolean {
  return value === null || value === undefined || (typeof value === 'string' && value.trim() === '')
    || (typeof value === 'object' && Object.keys(value).length === 0);
}

/** "50 deg 3' 12.34\" N" → its parts. */
export function parseGPSString(coordString: string) {
  const components = String(coordString).split(/ deg |' |" | /);
  return { degrees: parseInt(components[0], 10), minutes: parseInt(components[1], 10), seconds: parseFloat(components[2]), direction: components[3] };
}

/** EXIF with GpsLatitude / GpsLongitude added in decimal degrees when only the degree strings are there. */
export function withDecimalGps(exif: any): any {
  if (isNullOrUndefinedOrEmpty(exif)) { return exif; }
  if (exif.GPSLatitude && !exif.GpsLatitude && exif.GPSLongitude && !exif.GpsLongitude) {
    const la = parseGPSString(exif.GPSLatitude), lo = parseGPSString(exif.GPSLongitude);
    // (0 minutes or seconds are real values: the Firebase pipeline's truthiness check skipped such images)
    const whole = (g: any) => [g.degrees, g.minutes, g.seconds].every(n => Number.isFinite(n)) && !!g.direction;
    if (whole(la) && whole(lo)) {
      exif.GpsLatitude = parseDms(`${la.degrees}°${la.minutes}′${la.seconds}″ ${la.direction}`);
      exif.GpsLongitude = parseDms(`${lo.degrees}°${lo.minutes}′${lo.seconds}″ ${lo.direction}`);
    }
  }
  return exif;
}

const toRadians = (degrees: number) => degrees * Math.PI / 180;

function calculateOffsetCoordinate(startCoord: any, dNorth: number, dEast: number) {
  const newCoord = geolib.computeDestinationPoint(startCoord, dNorth, 0);
  const finalCoord = geolib.computeDestinationPoint(newCoord, dEast, 90);
  return [finalCoord.latitude, finalCoord.longitude];
}

export function calculateImageCorners(droneGPS: any, relativeAltitude: any, sensorWidth: any, sensorHeight: any, gimbalYaw: any, focalLength: any) {
  const yawRad = toRadians(gimbalYaw);
  const hFov = 2 * Math.atan(sensorWidth / (2 * focalLength));
  const vFov = 2 * Math.atan(sensorHeight / (2 * focalLength));
  const sceneWidth = 2 * (Math.tan(hFov / 2) * relativeAltitude);
  const sceneHeight = 2 * (Math.tan(vFov / 2) * relativeAltitude);
  const offsets = [[-sceneHeight / 2, -sceneWidth / 2], [-sceneHeight / 2, sceneWidth / 2], [sceneHeight / 2, sceneWidth / 2], [sceneHeight / 2, -sceneWidth / 2]];
  const cornerGPS = offsets.map(([dNorth, dEast]) => {
    const n = dNorth * Math.cos(yawRad) - dEast * Math.sin(yawRad);
    const e = dNorth * Math.sin(yawRad) + dEast * Math.cos(yawRad);
    return calculateOffsetCoordinate(droneGPS, n, e);
  });
  cornerGPS.reverse();
  return cornerGPS;
}

/** The ground an image's corners see, or {} without GPS (as the records keep it). */
export function cornersOf(exif: any, cameraModel: string): any {
  if (!(exif?.GpsLatitude && exif?.GpsLongitude)) { return {}; }
  const droneGPS = { latitude: exif.GpsLatitude, longitude: exif.GpsLongitude };
  const s = sensors[cameraModel]?.thermal;
  const yaw = exif.GimbalYawDegree ? parseFloat(exif.GimbalYawDegree) : null;
  const focal = exif.FocalLength ? parseFloat(String(exif.FocalLength).split(' ')[0]) : null;
  return calculateImageCorners(droneGPS, exif.RelativeAltitude, s?.w || null, s?.h || null, yaw, focal);
}
