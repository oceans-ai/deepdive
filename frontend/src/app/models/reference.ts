/**
 * An asset's primary reference: the 2D drawing or the 3D model it is mainly mapped on (asset.baseModel, set on the
 * Models & drawings tab). It opens first on the overview and the Tags tab, new tags are placed on it first, and
 * comparisons and reports use it. An asset can have both; tags placed on either are the same tags.
 */
export type ReferenceKind = '2d' | '3d';

/** Which view to open: the primary reference if the asset has it, otherwise whichever it has. */
export function primaryReference(asset: any, has2d: boolean, has3d: boolean): ReferenceKind {
  const primary: ReferenceKind = asset?.baseModel === '3d' ? '3d' : asset?.baseModel === '2d' ? '2d' : null;
  if (primary === '3d' && has3d) { return '3d'; }
  if (primary === '2d' && has2d) { return '2d'; }
  if (has2d !== has3d) { return has3d ? '3d' : '2d'; }
  return primary || '2d';
}
