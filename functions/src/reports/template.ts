/**
 * Report templates as HTML (the reports plan, R1; decisions 2026-11-11): what a template is, and the check that a
 * template sent to the API is one. Templates replace the Word templates the report service fills in today.
 *
 * A template has two layers:
 *   brand      colours, fonts, logos, page, cover, running header and footer, the confidentiality line. Only an
 *              organisation's administrators change it (R2 enforces this); sites and inspections inherit it.
 *   body       the report's structure: an ordered list of blocks. Team members may change it from the site level down.
 *
 * Blocks are structured, not free HTML: a text block's rich text is cleaned to a small set of tags (sanitise.ts), and
 * everything a report shows from the platform comes through placeholders, {{asset.name}}, from the catalogue
 * (fields.ts). Repeating blocks (a table, or a group of blocks) repeat over one of the catalogue's collections
 * (findings, team, revisions); inside them the item is named by the collection's item name: {{finding.severity}}.
 *
 * Nothing in a template reaches outside it: images are files of the platform turned into data: URIs when a report is
 * made, and the report service fetches nothing else (dataOnly).
 */
import { PICTURE_KIND } from '../cameras';

export const TEMPLATE_SCHEMA = 1;

/** block: a standard block of content (api/content-blocks.ts), its body only, put into templates and reports. */
export type TemplateKind = 'inspection' | 'daily' | 'block';
export type Align = 'left' | 'center' | 'right';
/** Colours a block may use: the brand's own (site users can't bring new colours). light: white, for coloured bands. */
export type Tone = 'ink' | 'primary' | 'accent' | 'muted' | 'light';
export const TONES: Tone[] = ['ink', 'primary', 'accent', 'muted', 'light'];
export type Fill = 'none' | 'primary' | 'accent' | 'tableHead' | 'ink';
export const FILLS: Fill[] = ['none', 'primary', 'accent', 'tableHead', 'ink'];

/** Where a template's own images are kept: an organisation's templates/<orgId>/…; only these go into reports. */
export const imagePrefix = (orgId: string) => `templates/${orgId}/`;

export interface Filter { field: string, op: 'eq' | 'ne' | 'gte' | 'lte' | 'in' | 'present' | 'contains', value?: any }
export interface Sort { field: string, dir?: 'asc' | 'desc' }

interface BlockBase {
  id: string;
  /** Shown only when this field has a value (e.g. client.logo). */
  when?: string;
}
export type Block = BlockBase & (
  | { type: 'heading', text: string, level: 1 | 2 | 3, numbered?: boolean, tone?: Tone, align?: Align }
  | { type: 'text', html: string, align?: Align, size?: 'small' | 'normal' | 'large', tone?: Tone }
  | { type: 'fields', columns: 1 | 2, rows: { label: string, field: string }[] }
  | { type: 'table', source: string, columns: { label: string, field: string, width?: number }[], filter?: Filter[], sort?: Sort[],
      limit?: number, empty?: string }
  | { type: 'repeat', source: string, filter?: Filter[], sort?: Sort[], limit?: number, blocks: Block[], empty?: string,
      /** Each item on a page of its own. */
      pageEach?: boolean }
  | { type: 'image', field?: string, src?: string, heightMm?: number, widthMm?: number, align?: Align }
  | { type: 'columns', columns: { width?: number, blocks: Block[] }[], boxed?: boolean }
  | { type: 'box', blocks: Block[], align?: Align, padMm?: number, minHeightMm?: number, fill?: Fill, border?: boolean }
  | { type: 'toc', title?: string, depth?: 1 | 2 | 3 }
  | { type: 'spacer', heightMm: number }
  /** A finding's image with its outline (inside "repeat for each finding"): whole or cropped to it, beside its twin
   *  (the other camera's image of the same capture) or the same spot at the previous inspection. */
  | { type: 'finding-image', mode: 'crop' | 'whole', with: 'none' | 'twin' | 'previous', heightMm: number, caption: boolean, outline: boolean,
      /** with 'none': which picture: the finding's own (default), the other camera's of the same capture, or a kind of
       *  picture (cameras.ts PICTURE_KINDS: thermal, visual, …; any kind's slug), whichever camera the finding was on. */
      picture?: string,
      /** with 'twin': the kind shown first (else the finding's own image first, as found). */
      first?: string }
  /** Findings' images in a grid, with captions. */
  | { type: 'gallery', source: string, filter?: Filter[], sort?: Sort[], limit?: number, columns: 1 | 2 | 3 | 4, mode: 'crop' | 'whole',
      heightMm: number, caption: boolean }
  /** A finding across the asset's sealed inspections, oldest first (inside "repeat for each finding"). */
  | { type: 'timeline', visits: number, heightMm: number }
  /** A chart of the asset's inspections: findings by severity. */
  | { type: 'chart', chart: 'severity-history', heightMm: number }
  /** A wind turbine's blades drawn flat with the inspection's findings on them (step D2; ../blade-map.ts): all three
   *  blades or one; caption: what it was drawn from and what isn't on it. */
  | { type: 'blade-map', blades: 'all' | 'A' | 'B' | 'C', caption: boolean }
  /** A wind turbine's tower unrolled with the inspection's findings on it (step D4; ../tower-map.ts). */
  | { type: 'tower-map', caption: boolean }
  /** And its nacelle unfolded (step D5; ../nacelle-map.ts). */
  | { type: 'nacelle-map', caption: boolean }
  /** A jacket's faces in elevation with the inspection's findings on its members (step D6; ../jacket-map.ts). */
  | { type: 'jacket-map', faces: string, caption: boolean }
  /** An offshore wind turbine's substructure unrolled with the findings at their elevation and clock (step D7). */
  | { type: 'subsea-map', caption: boolean }
  /** A standard block of content (api/content-blocks.ts): a block by its id, or by its key, the nearest one for the
   *  inspection (its asset's, its site's, the organisation's). Put in place when a report is made; fixed once the
   *  report is locked. title: what it was called when it was put here (for the outline). */
  | { type: 'content', key?: string, blockId?: string, title?: string }
  | { type: 'page-break' }
);
export type BlockType = Block['type'];
export const BLOCK_TYPES: BlockType[] = ['heading', 'text', 'fields', 'table', 'repeat', 'image', 'columns', 'box', 'toc', 'spacer', 'page-break',
  'finding-image', 'gallery', 'timeline', 'chart', 'blade-map', 'tower-map', 'nacelle-map', 'jacket-map', 'subsea-map', 'content'];
/** What a standard block may hold: no contents list, no standard blocks inside it. */
export const BLOCK_TYPES_IN_CONTENT: BlockType[] = BLOCK_TYPES.filter(t => t !== 'toc' && t !== 'content');
export const CONTENT_KEY = /^[a-z0-9][a-z0-9-]{0,60}$/;

/** The fonts the report service has (services/reports/Dockerfile): a template picks from these; an
 *  organisation's own fonts come with the brand layer later (R2/R3). */
export const FONTS: Record<string, { family: string, note: string }> = {
  'Liberation Sans': { family: '"Liberation Sans", Arial, sans-serif', note: 'Arial-compatible' },
  'Carlito': { family: 'Carlito, Calibri, sans-serif', note: 'Calibri-compatible' },
  'Noto Sans': { family: '"Noto Sans", sans-serif', note: 'Many languages' },
  'DejaVu Sans': { family: '"DejaVu Sans", sans-serif', note: 'Wide character set' },
  'Liberation Serif': { family: '"Liberation Serif", "Times New Roman", serif', note: 'Times-compatible' },
  'Caladea': { family: 'Caladea, Cambria, serif', note: 'Cambria-compatible' },
  'Noto Serif': { family: '"Noto Serif", serif', note: 'Many languages' },
};

/** The cover's own look: a background colour or photo, full bleed (no margin, no frame). */
export interface CoverStyle { background?: string | null, image?: string | null, bleed?: boolean, frame?: boolean }
/** A running header's or footer's look. */
export interface BandStyle { background?: string | null, ink?: string | null, rule?: string | null }

export interface Brand {
  colours: { primary: string, accent: string, ink: string, muted: string, line: string, tableHead: string, tableHeadInk: string };
  fonts: { body: string, heading: string, sizePt: number };
  /** The organisation's own logo (a stored file's path); the client's logo comes from the client (or the report's
   *  cover details). */
  logo?: string | null;
  /** Whose brand reports use (R7, api/brand-kits.ts): ours, or the client's when the client has a brand kit. */
  use?: 'ours' | 'client';
  page: { size: 'A4' | 'Letter', orientation: 'portrait' | 'landscape', marginsMm: { top: number, right: number, bottom: number, left: number } };
  cover: Block[];
  /** At the foot of the cover (the revision table, a disclaimer). */
  coverFoot: Block[];
  coverStyle: CoverStyle;
  headerStyle: BandStyle;
  footerStyle: BandStyle;
  /** On every page after the cover. */
  header: Block[];
  footer: Block[];
  /** Under the footer's blocks, small (who may copy the report). */
  confidentiality?: string;
  /** Page numbers in the footer ("Page 2 of 9"). */
  pageNumbers: boolean;
  /** How dates read: an Intl locale (en-GB: 27 Jul 2023). */
  locale: string;
}

export interface ReportTemplate {
  schema: number;
  kind: TemplateKind;
  title: string;
  description?: string;
  brand: Brand;
  body: Block[];
  /** A daily template's own fields (R6): asked for in the daily report's form, shown as {{day.extra.<key>}}. */
  extraFields?: ExtraField[];
}
export type ExtraFieldType = 'text' | 'long' | 'number' | 'date' | 'choice' | 'yesno';
export interface ExtraField { key: string, label: string, type: ExtraFieldType, options?: string[], required?: boolean, hint?: string }
export const EXTRA_FIELD_TYPES: ExtraFieldType[] = ['text', 'long', 'number', 'date', 'choice', 'yesno'];

// ---------- checking a template sent to the API

export class TemplateError extends Error {
  constructor(public problems: string[]) { super(problems.slice(0, 5).join('; ')); }
}

const HEX = /^#[0-9a-fA-F]{6}$/;
const str = (v: any, n = 500) => (typeof v === 'string' ? v : '').slice(0, n);
const num = (v: any, lo: number, hi: number, d: number) => (typeof v === 'number' && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const oneOf = <T>(v: any, list: readonly T[], d: T): T => (list.includes(v) ? v : d);
const FIELD = /^[a-zA-Z][a-zA-Z0-9]*(\.[a-zA-Z][a-zA-Z0-9]*){0,3}$/;
const OPS = ['eq', 'ne', 'gte', 'lte', 'in', 'present', 'contains'] as const;
const MAX_BLOCKS = 2000, MAX_DEPTH = 6, MAX_HTML = 100_000;

let counter = 0;
const newId = () => `b${Date.now().toString(36)}${(counter++).toString(36)}`;

/** A template as the API keeps it, from what was sent: unknown fields dropped, sizes bounded, every block with an
 *  id. Problems that make it unusable throw a TemplateError listing them. */
export function normaliseTemplate(raw: any): ReportTemplate {
  const problems: string[] = [];
  let count = 0;
  const field = (v: any, where: string, optional = false): string => {
    const f = str(v, 120).trim();
    if (!f) { if (!optional) { problems.push(`${where}: a field`); } return ''; }
    if (!FIELD.test(f)) { problems.push(`${where}: "${f}" isn't a field name`); }
    return f;
  };
  const filters = (v: any, where: string): Filter[] | undefined => Array.isArray(v) && v.length
    ? v.slice(0, 10).map((f: any, i: number) => ({ field: field(f?.field, `${where} filter ${i + 1}`), op: oneOf(f?.op, OPS, 'eq'),
        ...(f?.value !== undefined ? { value: Array.isArray(f.value) ? f.value.slice(0, 50).map((x: any) => str(String(x), 200)) : str(String(f.value), 200) } : {}) }))
    : undefined;
  const sorts = (v: any, where: string): Sort[] | undefined => Array.isArray(v) && v.length
    ? v.slice(0, 3).map((s: any, i: number) => ({ field: field(s?.field, `${where} sort ${i + 1}`), dir: s?.dir === 'desc' ? 'desc' as const : 'asc' as const }))
    : undefined;
  const blocks = (v: any, where: string, depth: number): Block[] => {
    if (v === undefined || v === null) { return []; }
    if (!Array.isArray(v)) { problems.push(`${where}: a list of blocks`); return []; }
    if (depth > MAX_DEPTH) { problems.push(`${where}: blocks nested too deep`); return []; }
    const out: Block[] = [];
    v.forEach((b: any, i: number) => {
      if (++count > MAX_BLOCKS) { if (count === MAX_BLOCKS + 1) { problems.push(`more than ${MAX_BLOCKS} blocks`); } return; }
      const at = `${where} block ${i + 1}`;
      const base: any = { id: /^[A-Za-z0-9_-]{1,40}$/.test(b?.id) ? b.id : newId() };
      if (b?.when) { base.when = field(b.when, `${at} (when)`); }
      switch (b?.type) {
        case 'heading':
          out.push({ ...base, type: 'heading', text: str(b.text, 300), level: oneOf(b.level, [1, 2, 3] as const, 1), ...(b.numbered ? { numbered: true } : {}),
                     ...(b.tone ? { tone: oneOf(b.tone, TONES, 'ink') } : {}), ...(b.align ? { align: oneOf(b.align, ['left', 'center', 'right'] as const, 'left') } : {}) });
          break;
        case 'text':
          if (typeof b.html === 'string' && b.html.length > MAX_HTML) { problems.push(`${at}: text longer than ${MAX_HTML} characters`); }
          out.push({ ...base, type: 'text', html: str(b.html, MAX_HTML), ...(b.align ? { align: oneOf(b.align, ['left', 'center', 'right'] as const, 'left') } : {}),
                     ...(b.size ? { size: oneOf(b.size, ['small', 'normal', 'large'] as const, 'normal') } : {}),
                     ...(b.tone ? { tone: oneOf(b.tone, TONES, 'ink') } : {}) });
          break;
        case 'fields':
          out.push({ ...base, type: 'fields', columns: b.columns === 2 ? 2 : 1,
                     rows: (Array.isArray(b.rows) ? b.rows : []).slice(0, 100).map((r: any, j: number) => ({ label: str(r?.label, 120), field: field(r?.field, `${at} row ${j + 1}`) })) });
          break;
        case 'table': {
          const cols = (Array.isArray(b.columns) ? b.columns : []).slice(0, 12)
            .map((c: any, j: number) => ({ label: str(c?.label, 120), field: field(c?.field, `${at} column ${j + 1}`), ...(c?.width ? { width: num(c.width, 1, 100, 10) } : {}) }));
          if (!cols.length) { problems.push(`${at}: a table needs a column`); }
          out.push({ ...base, type: 'table', source: field(b.source, at), columns: cols, filter: filters(b.filter, at), sort: sorts(b.sort, at),
                     ...(b.limit ? { limit: num(b.limit, 1, 5000, 100) } : {}), ...(b.empty ? { empty: str(b.empty, 300) } : {}) });
          break;
        }
        case 'repeat':
          out.push({ ...base, type: 'repeat', source: field(b.source, at), filter: filters(b.filter, at), sort: sorts(b.sort, at),
                     ...(b.limit ? { limit: num(b.limit, 1, 5000, 100) } : {}), ...(b.empty ? { empty: str(b.empty, 300) } : {}),
                     ...(b.pageEach ? { pageEach: true } : {}), blocks: blocks(b.blocks, at, depth + 1) });
          break;
        case 'image':
          if (!b.field && !b.src) { problems.push(`${at}: an image needs a field or a file`); }
          out.push({ ...base, type: 'image', ...(b.field ? { field: field(b.field, at) } : {}), ...(b.src ? { src: str(b.src, 500) } : {}),
                     ...(b.heightMm ? { heightMm: num(b.heightMm, 2, 280, 20) } : {}), ...(b.widthMm ? { widthMm: num(b.widthMm, 2, 280, 40) } : {}),
                     align: oneOf(b.align, ['left', 'center', 'right'] as const, 'left') });
          break;
        case 'columns':
          out.push({ ...base, type: 'columns', ...(b.boxed ? { boxed: true } : {}),
                     columns: (Array.isArray(b.columns) ? b.columns : []).slice(0, 6).map((c: any, j: number) => ({
                       ...(c?.width ? { width: num(c.width, 1, 100, 10) } : {}), blocks: blocks(c?.blocks, `${at} column ${j + 1}`, depth + 1) })) });
          break;
        case 'box':
          out.push({ ...base, type: 'box', blocks: blocks(b.blocks, at, depth + 1), align: oneOf(b.align, ['left', 'center', 'right'] as const, 'left'),
                     ...(b.padMm !== undefined ? { padMm: num(b.padMm, 0, 50, 4) } : {}), ...(b.minHeightMm ? { minHeightMm: num(b.minHeightMm, 0, 280, 0) } : {}),
                     ...(b.fill && b.fill !== 'none' ? { fill: oneOf(b.fill, FILLS, 'none') } : {}), ...(b.border === false ? { border: false } : {}) });
          break;
        case 'toc':
          out.push({ ...base, type: 'toc', ...(b.title !== undefined ? { title: str(b.title, 120) } : {}), depth: oneOf(b.depth, [1, 2, 3] as const, 2) });
          break;
        case 'spacer':
          out.push({ ...base, type: 'spacer', heightMm: num(b.heightMm, 1, 250, 10) });
          break;
        case 'page-break':
          out.push({ ...base, type: 'page-break' });
          break;
        case 'content': {
          const key = CONTENT_KEY.test(b.key) ? b.key : undefined, blockId = /^[A-Za-z0-9_-]{1,120}$/.test(b.blockId) ? b.blockId : undefined;
          if (!key && !blockId) { problems.push(`${at}: a standard block needs the block (blockId) or its key`); }
          out.push({ ...base, type: 'content', ...(key ? { key } : {}), ...(blockId ? { blockId } : {}), ...(b.title ? { title: str(b.title, 160) } : {}) });
          break;
        }
        case 'finding-image':
        {
          const w = oneOf(b.with, ['none', 'twin', 'previous'] as const, 'none');
          const pic = w === 'none' && (b.picture === 'other' || (PICTURE_KIND.test(String(b.picture || '')) && b.picture !== 'own')) ? String(b.picture) : undefined;
          const first = w === 'twin' && PICTURE_KIND.test(String(b.first || '')) ? String(b.first) : undefined;
          out.push({ ...base, type: 'finding-image', mode: b.mode === 'whole' ? 'whole' : 'crop', with: w,
                     heightMm: num(b.heightMm, 20, 240, 70), caption: b.caption !== false, outline: b.outline !== false,
                     ...(pic ? { picture: pic } : {}), ...(first ? { first } : {}) });
          break;
        }
        case 'gallery':
          out.push({ ...base, type: 'gallery', source: 'findings', filter: filters(b.filter, at), sort: sorts(b.sort, at),
                     ...(b.limit ? { limit: num(b.limit, 1, 500, 24) } : {}), columns: oneOf(b.columns, [1, 2, 3, 4] as const, 3),
                     mode: b.mode === 'whole' ? 'whole' : 'crop', heightMm: num(b.heightMm, 15, 200, 45), caption: b.caption !== false });
          break;
        case 'timeline':
          out.push({ ...base, type: 'timeline', visits: num(b.visits, 2, 8, 4), heightMm: num(b.heightMm, 15, 120, 40) });
          break;
        case 'chart':
          out.push({ ...base, type: 'chart', chart: 'severity-history', heightMm: num(b.heightMm, 30, 150, 60) });
          break;
        case 'tower-map':
          out.push({ ...base, type: 'tower-map', caption: b.caption !== false });
          break;
        case 'subsea-map':
          out.push({ ...base, type: 'subsea-map', caption: b.caption !== false });
          break;
        case 'jacket-map':
          out.push({ ...base, type: 'jacket-map', faces: oneOf(b.faces, ['all', 'Row A', 'Row B', 'Row 1', 'Row 2', 'Face A-B', 'Face B-C', 'Face C-A'] as const, 'all'), caption: b.caption !== false });
          break;
        case 'nacelle-map':
          out.push({ ...base, type: 'nacelle-map', caption: b.caption !== false });
          break;
        case 'blade-map':
          out.push({ ...base, type: 'blade-map', blades: oneOf(b.blades, ['all', 'A', 'B', 'C'] as const, 'all'), caption: b.caption !== false });
          break;
        default:
          problems.push(`${at}: "${str(b?.type, 40)}" isn't a kind of block (${BLOCK_TYPES.join(', ')})`);
      }
    });
    return out;
  };

  const b = raw?.brand || {};
  const c = b.colours || {}, f = b.fonts || {}, p = b.page || {}, m = p.marginsMm || {};
  const colour = (v: any, d: string, name: string) => {
    if (v === undefined) { return d; }
    if (!HEX.test(v)) { problems.push(`brand colour ${name}: a colour like #3b2a6e`); return d; }
    return v.toLowerCase();
  };
  const font = (v: any, d: string, name: string) => {
    if (v === undefined) { return d; }
    if (!FONTS[v]) { problems.push(`brand font ${name}: one of ${Object.keys(FONTS).join(', ')}`); return d; }
    return v;
  };
  const band = (v: any, name: string): BandStyle => ({
    background: v?.background ? colour(v.background, '#ffffff', `${name} background`) : null,
    ink: v?.ink ? colour(v.ink, '#1d1d24', `${name} text`) : null, rule: v?.rule ? colour(v.rule, '#c9cbd3', `${name} rule`) : null });
  const t: ReportTemplate = {
    schema: TEMPLATE_SCHEMA,
    kind: raw?.kind === 'daily' ? 'daily' : raw?.kind === 'block' ? 'block' : 'inspection',
    title: str(raw?.title, 160).trim(),
    ...(raw?.description ? { description: str(raw.description, 1000) } : {}),
    brand: {
      colours: {
        primary: colour(c.primary, '#3b2a6e', 'primary'), accent: colour(c.accent, '#2f6fde', 'accent'), ink: colour(c.ink, '#1d1d24', 'ink'),
        muted: colour(c.muted, '#5c5f6b', 'muted'), line: colour(c.line, '#c9cbd3', 'line'),
        tableHead: colour(c.tableHead, '#eceaf3', 'tableHead'), tableHeadInk: colour(c.tableHeadInk, '#1d1d24', 'tableHeadInk'),
      },
      fonts: { body: font(f.body, 'Liberation Sans', 'body'), heading: font(f.heading, 'Liberation Sans', 'heading'), sizePt: num(f.sizePt, 7, 14, 10) },
      logo: b.logo ? str(b.logo, 500) : null,
      page: { size: p.size === 'Letter' ? 'Letter' : 'A4', orientation: p.orientation === 'landscape' ? 'landscape' : 'portrait',
              marginsMm: { top: num(m.top, 5, 60, 32), right: num(m.right, 5, 60, 18), bottom: num(m.bottom, 5, 60, 24), left: num(m.left, 5, 60, 18) } },
      cover: blocks(b.cover, 'cover', 0),
      coverFoot: blocks(b.coverFoot, 'cover foot', 0),
      coverStyle: { background: b.coverStyle?.background ? colour(b.coverStyle.background, '#ffffff', 'cover background') : null,
                    image: b.coverStyle?.image ? str(b.coverStyle.image, 500) : null, bleed: !!b.coverStyle?.bleed, frame: b.coverStyle?.frame !== false },
      headerStyle: band(b.headerStyle, 'header'),
      footerStyle: band(b.footerStyle, 'footer'),
      header: blocks(b.header, 'header', 0),
      footer: blocks(b.footer, 'footer', 0),
      ...(b.confidentiality ? { confidentiality: str(b.confidentiality, 1000) } : {}),
      pageNumbers: b.pageNumbers !== false,
      ...(b.use === 'client' ? { use: 'client' as const } : {}),
      locale: /^[a-z]{2,3}(-[A-Z]{2})?$/.test(b.locale) ? b.locale : 'en-GB',
    },
    body: blocks(raw?.body, 'body', 0),
  };
  if (t.kind === 'daily' && Array.isArray(raw?.extraFields) && raw.extraFields.length) {
    const seen = new Set<string>();
    t.extraFields = raw.extraFields.slice(0, 60).map((x: any, i: number): ExtraField | null => {
      const key = String(x?.key || '');
      if (!/^[a-zA-Z][a-zA-Z0-9]{0,40}$/.test(key) || seen.has(key)) { problems.push(`extra field ${i + 1}: a key of letters and digits, not used twice`); return null; }
      seen.add(key);
      const type = oneOf(x?.type, EXTRA_FIELD_TYPES, 'text');
      const options = type === 'choice' ? (Array.isArray(x?.options) ? x.options : []).map((o: any) => str(o, 120).trim()).filter(Boolean).slice(0, 40) : [];
      if (type === 'choice' && !options.length) { problems.push(`extra field "${key}": the choices`); }
      return { key, label: str(x?.label, 120).trim() || key, type, ...(options.length ? { options } : {}), ...(x?.required ? { required: true } : {}),
               ...(x?.hint ? { hint: str(x.hint, 300) } : {}) };
    }).filter(Boolean) as ExtraField[];
  }
  if (!t.title) { problems.push('a title'); }
  if (problems.length) { throw new TemplateError(problems); }
  return t;
}

/** Every block of a template (cover, header, footer, body), nested ones too, with the collections they repeat over
 *  (the innermost last). */
export function eachBlock(t: ReportTemplate, fn: (b: Block, within: string[]) => void): void {
  const walk = (list: Block[], within: string[]) => list.forEach(b => {
    fn(b, within);
    if (b.type === 'repeat') { walk(b.blocks, [...within, b.source]); }
    if (b.type === 'columns') { b.columns.forEach(c => walk(c.blocks, within)); }
    if (b.type === 'box') { walk(b.blocks, within); }
  });
  walk(t.brand.cover, []); walk(t.brand.coverFoot, []); walk(t.brand.header, []); walk(t.brand.footer, []); walk(t.body, []);
}

/** The stored images a template names (image blocks, the logo, the cover photo). */
export function imagesOf(t: ReportTemplate): string[] {
  const out = new Set<string>();
  if (t.brand.logo) { out.add(t.brand.logo); }
  if (t.brand.coverStyle?.image) { out.add(t.brand.coverStyle.image); }
  eachBlock(t, b => { if (b.type === 'image' && b.src) { out.add(b.src); } });
  return [...out];
}
