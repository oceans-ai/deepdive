/**
 * Where the API keeps its data. The routes only talk to this interface; its implementation is Postgres (pg-store.ts),
 * read and written with full rights: the API checks the caller itself (access.ts).
 *
 * Records are kept by kind and id.
 */
import { ImageScale } from '../imagescale';

export type Doc = { id: string, [k: string]: any };
/** The kinds of record the API changes. */
export type Kind = 'findings' | 'evidence' | 'comments' | 'saved_views' | 'ai_feedback' | 'ai_engines' | 'ai_alerts' | 'ai_methods' | 'ai_runs' | 'ai_training_sets' | 'ai_models' | 'ai_checkers' | 'ai_benchmarks' | 'ai_levels' | 'recommendations' | 'webhooks' | 'webhook_deliveries' | 'maintenance_updates' | 'images' | 'videos' | 'projects' | 'equipment'
  | 'tags' | 'domain_control' | 'asset_tags' | 'plant_layouts' | 'models' | 'organisations' | 'session_activity' | 'handovers' | 'scim_users' | 'service_accounts' | 'report_jobs'
  | 'asset_profiles' | 'profile_library' | 'thermal_rule_sets' | 'profile_proposals' | 'org_invites' | 'inspection_classes' | 'configuration'
  | 'assets' | 'sites' | 'assets-company' | 'campaign' | 'link-images' | 'annotations' | 'users' | 'technical-drawing' | 'domain-users' | '3D_notification'
  | 'prospective_members' | 'mail' | 'report_templates' | 'reports'
  // identity, roles and tenancy (identity/permissions.ts; blueprint section 14)
  | 'memberships' | 'functional_roles' | 'role_grants' | 'engagements' | 'qualifications' | 'accountability' | 'invitations' | 'operators' | 'role_versions' | 'history_views' | 'history_reveals' | 'seals' | 'change_requests' | 'finding_versions'
  // the installation itself (api/install-checks.ts: its edition)
  | 'installation'
  // report templates as HTML (api/template-library.ts; the reports plan, R2)
  | 'html_templates' | 'html_template_versions' | 'brand_kits'
  // the work queue (work/kinds.ts)
  | 'work' | 'work_runners'
  // an asset's lifecycle events (api/lifecycle.ts)
  | 'asset_events'
  // UT thickness readings (api/thickness.ts)
  | 'ut_readings'
  // the standards assistant's documents (api/standard-documents.ts)
  | 'standard_documents'
  | 'report_imports'                  // old inspection reports read into readings and findings (report-imports.ts)
  | 'support_requests'                // operators' requests to Oceans.ai for support (support-requests.ts)
  // what an asset went through between inspections (environment/exposure.ts)
  | 'exposure'
  // an asset hit by severe weather or a disaster reported near it, to look at (environment/event-alerts.ts)
  | 'event_alerts'
  // an asset's own sensors (environment/sensors.ts; their readings in sensor_raw and sensor_hours)
  | 'sensors'
  // a sensor past its limits, one per episode (environment/sensor-alarms.ts)
  | 'sensor_alarms'
  // a mapping for a fleet: the sensors a turbine model or plant type has (environment/sensor-feeds.ts)
  | 'sensor_templates'
  // deepdive Edge gateways: what each reads, its state (api/gateways.ts)
  | 'gateways'
  // an asset's operating-state and alarm channels (commercial/operations.ts, the commercial module; their events in ot_events)
  | 'ot_channels'
  // the API's calls per organisation and day, against its quota (rate-limits.ts)
  | 'api_usage'
  // an organisation's scheduled data exports, each run (data-export.ts)
  | 'data_exports';
/** An inspection's own records (stored as project-<kind> records with its projectId). */
export type ProjectChild = 'documents' | 'daily-reports' | 'image_groups' | 'daily-report-template' | 'initials' | 'measurements'
  | 'relations' | 'timelines' | 'unprocessed-images';
/** An organisation's own records (stored with its orgId). */
export type OrgChild = 'report-blocks';

export interface Records {
  get(kind: Kind, id: string): Promise<Doc | null>;
  /** A new record with an id of the store's choosing; its id. */
  add(kind: Kind, data: any): Promise<string>;
  /** A new record with this id; fails when one exists. */
  create(kind: Kind, id: string, data: any): Promise<void>;
  /** Read the record and change it in one step (a transaction): `change` gets the stored one and returns the
   *  fields to set, or null to change nothing. Returns the record as stored before, or null when there is none. */
  update(kind: Kind, id: string, change: (current: Doc) => any | null): Promise<Doc | null>;
  /** The same fields set on many records (in batches, not one transaction). */
  updateMany(kind: Kind, ids: string[], set: any): Promise<void>;
  remove(kind: Kind, id: string): Promise<void>;
  /** Records whose fields equal these values (all of them; none: every record of the kind). */
  list(kind: Kind, where?: Record<string, any>): Promise<Doc[]>;
  /** Follow the records whose fields equal these values ({$contains: v}: a list field holding v; {$in: [..]}: one of
   *  them): first all of them
   *  (reset), then each change as it is made.
   *  Returns a function that stops following (Postgres LISTEN/NOTIFY). */
  watch(kind: Kind, where: Record<string, any>, onChange: (c: Change) => void, onError: (e: any) => void): () => void;
  /** Follow one record: a set of it alone, or of none while it doesn't exist. */
  watchOne(kind: Kind, id: string, onChange: (c: Change) => void, onError: (e: any) => void): () => void;
  /** Follow an inspection's data sets (projects/{id}/folders), each with its path. */
  watchDataSets(projectId: string, onChange: (c: Change) => void, onError: (e: any) => void): () => void;
  /** Read and write several records in one step: all or nothing, and what was read can't change meanwhile. Read
   *  everything first, then write. */
  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
}

/** Inside a transaction. set with merge replaces the fields it names and keeps the others (the same on every store:
 *  a field that is a map is replaced whole, not merged into). update fails on a record that isn't there. */
export interface Tx {
  get(kind: Kind, id: string): Promise<Doc | null>;
  set(kind: Kind, id: string, data: any, options?: { merge?: boolean }): void;
  update(kind: Kind, id: string, data: any): void;
  remove(kind: Kind, id: string): void;
}

/** A change to a followed set of records: reset (the whole set, replacing what was known), or records added or
 *  changed (upsert) and removed (their ids). */
export interface Change { reset: boolean; upsert: Doc[]; remove: string[]; }

export interface Store {
  /** A value meaning "the time this write is stored" (the database's clock). */
  now(): any;
  records: Records;
  /** A user's display record (name), or null. */
  user(uid: string): Promise<any | null>;
  project(id: string): Promise<any | null>;
  asset(id: string): Promise<any | null>;

  // data sets: an inspection's folders (projects/{id}/folders/{set}), named by their path, which images and videos
  // keep as folderPath
  dataSet(path: string): Promise<Doc | null>;
  /** A new data set of the inspection; its path. */
  addDataSet(projectId: string, data: any): Promise<string>;
  updateDataSet(path: string, set: any): Promise<void>;
  /** Several data sets changed together (all or none). */
  updateDataSets(changes: { path: string, set: any }[]): Promise<void>;
  /** A drawing's or model's labels ({label: [...]}), named by their path (technical-drawing/{id}/annotations/labels,
   *  models/{id}/annotations/labels), or null. */
  labels(path: string): Promise<Doc | null>;
  /** Remove a drawing's or model's labels (named by their path). */
  removeLabels(path: string): Promise<void>;
  /** Change a drawing's, model's or plant layout's labels as they are now (in a transaction): the change gets the
   *  list ([] when there is none) and gives the new one, or null for no change. */
  updateLabels(path: string, change: (labels: any[]) => any[] | null): Promise<void>;
  /** Follow a drawing's or model's labels (named by their path): the record ({label: [...]}) or null, then each change. */
  watchLabels(path: string, onChange: (doc: Doc | null) => void, onError: (e: any) => void): () => void;
  /** An inspection's own records of a kind (its documents, daily reports, …). */
  projectChildren(projectId: string, kind: ProjectChild): Promise<Doc[]>;
  /** A new one of the inspection's own records; its id. */
  addProjectChild(projectId: string, kind: ProjectChild, data: any): Promise<string>;
  removeProjectChild(projectId: string, kind: ProjectChild, id: string): Promise<void>;
  /** One of the inspection's own records, or null. */
  projectChild(projectId: string, kind: ProjectChild, id: string): Promise<Doc | null>;
  /** Change one of them as it is now (in a transaction): `change` gives the fields to set, or null; the record as it
   *  was, or null when there is none. */
  updateProjectChild(projectId: string, kind: ProjectChild, id: string, change: (current: Doc) => any | null): Promise<Doc | null>;
  /** Follow the inspection's own records of a kind. */
  watchProjectChildren(projectId: string, kind: ProjectChild, onChange: (c: Change) => void, onError: (e: any) => void): () => void;
  /** An organisation's own records of a kind: listed, added, changed (fields set), removed and followed. */
  orgChildren(orgId: string, kind: OrgChild): Promise<Doc[]>;
  addOrgChild(orgId: string, kind: OrgChild, data: any): Promise<string>;
  updateOrgChild(orgId: string, kind: OrgChild, id: string, set: any): Promise<void>;
  removeOrgChild(orgId: string, kind: OrgChild, id: string): Promise<void>;
  watchOrgChildren(orgId: string, kind: OrgChild, onChange: (c: Change) => void, onError: (e: any) => void): () => void;
  /** The classes of a standard class definition. */
  standardClasses(definition: string): Promise<Doc[]>;
  /** Every drawing's, model's and plant layout's labels, each named by its path (backfills). */
  allLabels(): Promise<Doc[]>;
  /** The inspection's images and videos in a data set (deleted ones left out). */
  itemsIn(projectId: string, folderPath: string): Promise<{ kind: 'images' | 'videos', id: string }[]>;

  // findings
  listFindings(scope: { projectId: string, imageId?: string }): Promise<Doc[]>;
  /** The image's annotation id (findings are keyed by it); made, keyed by the image, when there is none. */
  annotationFor(imageId: string, projectId: string): Promise<string>;
  /** Re-measure an image's findings with this scale; how many changed. */
  remeasure(imageId: string, scale: ImageScale | null): Promise<number>;
}
