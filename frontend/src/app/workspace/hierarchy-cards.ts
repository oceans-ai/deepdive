import { OrgContextService } from '../services/org-context.service';
import { EntityCard } from './entity-cards.component';

/** Card builders shared by the Home, Client and Site pages. */
export function plural(n: number, singular: string, pluralWord: string): string {
  return `${n} ${n === 1 ? singular : pluralWord}`;
}

function lastInspection(org: OrgContextService, assetIds: string[]): string {
  const dates = assetIds.reduce((all, id) => all.concat(org.inspectionsOfAsset(id)), []).map(p => p.inspectionDate).filter(Boolean).sort();
  return dates.length ? `Last inspection ${dates[dates.length - 1]}` : 'No inspections yet';
}

/** showSite: false on a site's own page, where the asset type is more useful than the site name. */
export function assetCard(org: OrgContextService, asset: any, showSite = true): EntityCard {
  const inspections = org.inspectionsOfAsset(asset.id).length;
  const site = org.siteOf(asset);
  const t = org.terms.inspection;
  return {
    kicker: site && showSite ? site.name : (asset.assetType || '').replace(/-/g, ' '),
    title: asset.assetName,
    meta: [plural(inspections, t.singular.toLowerCase(), t.plural.toLowerCase()), lastInspection(org, [asset.id])],
    link: ['/dashboard/assets', asset.id],
  };
}

export function siteCard(org: OrgContextService, site: any): EntityCard {
  const assets = org.assetsOfSite(site.id);
  return {
    kicker: site.location || org.label('site'),
    title: site.name,
    meta: [plural(assets.length, org.label('asset').toLowerCase(), org.label('asset', true).toLowerCase()),
           lastInspection(org, assets.map(a => a.id))],
    link: ['/dashboard/sites', site.id],
  };
}

export function clientCard(org: OrgContextService, client: any): EntityCard {
  const sites = org.sitesOfClient(client.id);
  const assets = org.assetsOfClient(client.id);
  return {
    kicker: org.label('client'),
    title: client.companyName,
    meta: [plural(sites.length, org.label('site').toLowerCase(), org.label('site', true).toLowerCase()),
           plural(assets.length, org.label('asset').toLowerCase(), org.label('asset', true).toLowerCase())],
    link: ['/dashboard/clients', client.id],
  };
}
