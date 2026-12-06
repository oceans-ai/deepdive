/**
 * A mesh made with z up (a photogrammetry build: OpenDroneMap's frame, exactly so when its photos carry GPS or it has
 * ground control, roughly so without (the photos' own average up); a turbine model from its sizes): Obj2Tiles takes an
 * OBJ's y as up, so in its tiles the true up is -y (model-findings.ts viewerFrame: x, -z, y). Shown upright with that
 * up axis (dd-model-viewer `up`).
 */
export const MESH_Z_UP_AXIS = '-y';
