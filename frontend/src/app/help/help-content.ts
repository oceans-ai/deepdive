/**
 * The help's articles (help/README.md: their format; dev/help/build.py writes assets/help/index.json): rendering their
 * Markdown with deepdive's extensions, searching them, and finding the article for a screen.
 *
 * Rendering is done here, not by a library: the articles are ours, everything is escaped first and only the Markdown
 * below becomes markup, so no HTML from an article reaches the page.
 */
export interface HelpArticle {
  id: string; title: string; summary: string; area: string; screens: string[]; industries: string[]; edition: string;
  keywords: string[]; public: boolean; order: number; body: string;
}
export const INDUSTRY_NAMES: Record<string, string> = {
  wind: 'Wind', solar: 'Solar', offshore: 'Offshore', process: 'Oil & gas and process', generic: 'Generic',
};
export const AREA_NAMES: Record<string, string> = {
  'getting-started': 'Getting started', install: 'Installing deepdive', home: 'Home, clients and sites', assets: 'Assets',
  inspections: 'Inspections', review: 'Review', assess: 'Assess and decide', reports: 'Reports', weather: 'Weather and environment',
  sensors: 'Sensors and data feeds', ai: 'AI', admin: 'Administration', operator: 'Running the installation', integrations: 'Integrations and the API',
  account: 'Your account', reference: 'Reference',
};
export const EDITION_NAMES: Record<string, string> = { community: 'Community', professional: 'Professional and Enterprise', enterprise: 'Enterprise' };
const NEEDS_WHO: Record<string, string> = {
  edit: "the organisation's owners, administrators and engineers", settings: "the organisation's owners and administrators",
  standards: "those who keep the organisation's standards", operator: "the installation's operators",
};

/** What the reader is: their organisation's words, industries, edition and what they may do (null: outside the app). */
export interface HelpContext {
  words: Record<string, string>;            // asset, assets, site, sites, client, clients
  industries: string[];                     // the screen's (an asset's) or the organisation's
  edition: string | null;
  may: Record<string, boolean>;             // edit, settings, standards, operator
}
export const NO_CONTEXT: HelpContext = {
  words: { asset: 'asset', assets: 'assets', site: 'site', sites: 'sites', client: 'client', clients: 'clients' }, industries: [], edition: null,
  may: { edit: true, settings: true, standards: true, operator: true },
};

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const slug = (s: string) => s.toLowerCase().replace(/<[^>]+>/g, '').replace(/&[a-z]+;/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** The organisation's words put in ({{asset}}, {{Assets}} …). */
export function words(text: string, ctx: HelpContext): string {
  return text.replace(/\{\{(\w+)\}\}/g, (_, w: string) => {
    const v = ctx.words[w.toLowerCase()] || w;
    return w[0] === w[0].toUpperCase() ? v.charAt(0).toUpperCase() + v.slice(1) : v.toLowerCase();
  });
}

function inline(s: string, link: (href: string) => string): string {
  const code: string[] = [];
  s = s.replace(/`([^`]+)`/g, (_, c) => { code.push(c); return `\u0000${code.length - 1}\u0000`; });
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, h) => {
    const href = h.replace(/&amp;/g, '&');
    if (href.startsWith('help:')) { return `<a class="hl" href="${esc(link(href.slice(5)))}" data-help="${esc(href.slice(5))}">${t}</a>`; }
    // a path in the app opens there (no page reload: the help panel and page follow data-route)
    if (href.startsWith('/') && !href.startsWith('//')) { return `<a href="${esc(href)}" data-route="${esc(href)}">${t}</a>`; }
    if (/^(https?:|mailto:)/.test(href)) { return `<a href="${esc(href)}"${href.startsWith('http') ? ' target="_blank" rel="noopener"' : ''}>${t}</a>`; }
    return t;
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[\s(])_([^_]+)_(?=[\s).,;:!?]|$)/g, '$1<i>$2</i>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${code[+i]}</code>`);
}

/**
 * The article's body as HTML for this reader: their words; industry blocks for their industries open, others folded
 * under "Other industries" (or all open outside the app); edition blocks labelled; actions they can't take greyed.
 */
export function render(body: string, ctx: HelpContext, link: (id: string) => string, opts: { allIndustries?: boolean } = {}): string {
  const lines = esc(words(body, ctx)).split('\n');
  const out: string[] = [];
  let list: 'ul' | 'ol' | null = null, para: string[] = [], inCode = false, code: string[] = [];
  let block: { kind: string, keys: string[], html: string[] } | null = null;
  const others: string[] = [];
  const emit = (h: string) => (block ? block.html : out).push(h);
  const flushPara = () => { if (para.length) { emit(`<p>${inline(para.join(' '), link)}</p>`); para = []; } };
  const flushList = () => { if (list) { emit(`</${list}>`); list = null; } };
  const flush = () => { flushPara(); flushList(); };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (inCode) { if (/^```/.test(l)) { emit(`<pre><code>${code.join('\n')}</code></pre>`); inCode = false; code = []; } else { code.push(l); } continue; }
    if (/^```/.test(l)) { flush(); inCode = true; continue; }
    const open = l.match(/^:::(industry|edition)\s+(.+)$/);
    if (open) { flush(); block = { kind: open[1], keys: open[2].trim().split(/\s+/), html: [] }; continue; }
    if (/^:::\s*$/.test(l) && block) {
      flush();
      const b = block; block = null;
      if (b.kind === 'industry') {
        const mine = opts.allIndustries || !ctx.industries.length || b.keys.some(k => ctx.industries.includes(k));
        const head = `<div class="hb-tag">${b.keys.map(k => INDUSTRY_NAMES[k] || k).join(' · ')}</div>`;
        const html = `<div class="hb hb-ind" data-industry="${b.keys.join(' ')}">${head}${b.html.join('')}</div>`;
        if (mine) { out.push(html); } else { others.push(html); }
      } else {
        const ok = !ctx.edition || EDITIONS_ORDER.indexOf(ctx.edition) >= EDITIONS_ORDER.indexOf(b.keys[0]);
        out.push(`<div class="hb hb-ed${ok ? '' : ' off'}" data-edition="${b.keys[0]}"><div class="hb-tag">${EDITION_NAMES[b.keys[0]] || b.keys[0]}${ok ? '' : ' (not in your edition)'}</div>${b.html.join('')}</div>`);
      }
      continue;
    }
    const h = l.match(/^(#{2,4})\s+(.+)$/);
    if (h) {
      flush();
      // the other industries' blocks go at the end of the section they were in ("For your industry")
      if (others.length) { out.push(`<details class="hb-other"><summary>Other industries</summary>${others.join('')}</details>`); others.length = 0; }
      const n = h[1].length, text = inline(h[2], link);
      emit(`<h${n} id="${slug(h[2])}">${text}</h${n}>`); continue;
    }
    if (/^\s*$/.test(l)) { flush(); continue; }
    if (/^---+\s*$/.test(l)) { flush(); emit('<hr>'); continue; }
    if (/^&gt;\s?/.test(l)) { flush(); emit(`<blockquote>${inline(l.replace(/^&gt;\s?/, ''), link)}</blockquote>`); continue; }
    if (/^\|/.test(l)) {
      flush();
      const rows: string[] = [];
      let j = i;
      while (j < lines.length && /^\|/.test(lines[j])) { rows.push(lines[j]); j++; }
      i = j - 1;
      const cells = (r: string) => r.replace(/^\||\|\s*$/g, '').split('|').map(c => c.trim());
      const body = rows.filter((r, k) => !(k === 1 && /^\|[\s:|-]+\|?\s*$/.test(r)));
      emit(`<table><thead><tr>${cells(body[0]).map(c => `<th>${inline(c, link)}</th>`).join('')}</tr></thead><tbody>${body.slice(1)
        .map(r => `<tr>${cells(r).map(c => `<td>${inline(c, link)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      continue;
    }
    const li = l.match(/^(\s*)([-*]|\d+\.)\s+(.*)$/);
    if (li) {
      flushPara();
      const kind = /\d/.test(li[2]) ? 'ol' : 'ul';
      if (list !== kind) { flushList(); emit(`<${kind}>`); list = kind; }
      let text = li[3], cls = li[1].length >= 2 ? ' class="sub"' : '';
      const need = text.match(/^\{needs:\s*([a-z]+)\}\s*/);
      if (need) {
        text = text.slice(need[0].length);
        const allowed = ctx.may[need[1]] !== false;
        cls = ` class="${li[1].length >= 2 ? 'sub ' : ''}needs${allowed ? '' : ' off'}" data-needs="${need[1]}"` +
          (allowed ? '' : ` title="Only ${NEEDS_WHO[need[1]] || need[1]} can do this"`);
        text += allowed ? '' : ` <span class="hb-who">(${NEEDS_WHO[need[1]] || need[1]})</span>`;
      }
      emit(`<li${cls}>${inline(text, link)}</li>`); continue;
    }
    flushList();
    para.push(l);
  }
  flush();
  if (others.length) { out.push(`<details class="hb-other"><summary>Other industries</summary>${others.join('')}</details>`); }
  return out.join('');
}
const EDITIONS_ORDER = ['community', 'professional', 'enterprise'];

// ---------------------------------------------------------------- search

/** Words people use for the same thing (integrity, wind, solar): either finds the other. */
const SYNONYMS: string[][] = [
  ['cml', 'tml', 'thickness monitoring location', 'condition monitoring location'], ['finding', 'anomaly', 'defect', 'observation'],
  ['inspection', 'survey', 'visit', 'campaign'], ['ut', 'ultrasonic', 'thickness'], ['asset', 'equipment', 'turbine', 'vessel', 'structure'],
  ['site', 'farm', 'plant', 'field', 'facility'], ['client', 'customer', 'owner'], ['report', 'pdf', 'deliverable'],
  ['profile', 'template', 'standard'], ['class', 'defect class', 'category'], ['sign in', 'login', 'log in', 'sso'],
  ['user', 'person', 'people', 'member'], ['role', 'permission', 'access', 'rights'], ['upload', 'import', 'add'],
  ['weather', 'environment', 'climate', 'exposure'], ['sensor', 'scada', 'historian', 'iot', 'telemetry'],
  ['recommendation', 'action', 'work order', 'work request'], ['photo', 'image', 'picture'], ['tag', 'location', 'component', 'part'],
  ['severity', 'criticality', 'rating', 'level'], ['ai', 'machine learning', 'model', 'detector'], ['install', 'deploy', 'setup', 'set up'],
];
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const plain = (md: string) => md.replace(/```[\s\S]*?```/g, ' ').replace(/\{needs:[^}]*\}/g, '').replace(/^:::.*$/gm, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  .replace(/[#*_`>|]/g, ' ');

export interface Hit { article: HelpArticle; score: number; snippet: string; heading: string | null }

/** Articles for a query: every word (or its synonym, or a word starting with it) somewhere; title, keywords and headings first. */
export function search(articles: HelpArticle[], query: string, ctx: HelpContext = NO_CONTEXT): Hit[] {
  const q = norm(query);
  if (!q) { return []; }
  const terms = q.split(' ').filter(w => w.length > 1 || /\d/.test(w));
  const alts = (t: string) => {
    const group = SYNONYMS.find(g => g.some(x => x === t || (t.length > 3 && x.startsWith(t))));
    return Array.from(new Set([t, ...(group || [])]));
  };
  const has = (hay: string, t: string) => alts(t).some(a => hay.includes(' ' + a) || hay.startsWith(a));
  const hits: Hit[] = [];
  for (const a of articles) {
    const title = ' ' + norm(words(a.title, ctx)), keys = ' ' + norm(a.keywords.join(' ')), summary = ' ' + norm(words(a.summary, ctx));
    const heads = (a.body.match(/^#{2,4} .+$/gm) || []).map(h => h.replace(/^#+\s*/, ''));
    const headsN = ' ' + norm(heads.join(' ')), text = ' ' + norm(words(plain(a.body), ctx));
    let score = 0, ok = true;
    for (const t of terms) {
      const s = (has(title, t) ? 10 : 0) + (has(keys, t) ? 6 : 0) + (has(headsN, t) ? 4 : 0) + (has(summary, t) ? 3 : 0) + (has(text, t) ? 1 : 0);
      if (!s) { ok = false; break; }
      score += s;
    }
    if (!ok) { continue; }
    if (title.includes(' ' + q)) { score += 15; }
    if (ctx.industries.length && a.industries.some(i => ctx.industries.includes(i))) { score += 2; }
    // the snippet: the first sentence holding a word, its heading
    const body = words(plain(a.body), ctx);
    const sentences = body.split(/(?<=[.!?])\s+|\n+/).map(s => s.trim()).filter(Boolean);
    const first = sentences.find(s => terms.some(t => alts(t).some(x => norm(s).includes(x)))) || a.summary;
    const hd = heads.find(h => terms.some(t => norm(h).includes(t))) || null;
    hits.push({ article: a, score, snippet: first.slice(0, 220), heading: hd });
  }
  return hits.sort((x, y) => y.score - x.score || x.article.order - y.article.order);
}

/** Words of a query marked in a text (escaped). */
export function mark(text: string, query: string): string {
  const t = esc(text);
  const ws = norm(query).split(' ').filter(w => w.length > 1).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return ws.length ? t.replace(new RegExp(`\\b(${ws.join('|')})`, 'gi'), '<mark>$1</mark>') : t;
}

// ---------------------------------------------------------------- the article for a screen

const patternOf = (screen: string) => {
  const [path, tab] = screen.split('#');
  return { re: new RegExp('^' + path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:[A-Za-z]+/g, '[^/]+') + '/?$'), tab: tab || null, len: path.length };
};

/** The articles explaining a screen (its path and the tab open, #key), the best first: the tab's own, then the page's. */
export function forScreen(articles: HelpArticle[], path: string, tab: string | null): HelpArticle[] {
  const scored: { a: HelpArticle, s: number }[] = [];
  for (const a of articles) {
    let best = -1;
    for (const sc of a.screens) {
      const p = patternOf(sc);
      if (!p.re.test(path)) { continue; }
      const s = p.tab ? (p.tab === tab ? 2000 : -1) : 1000;
      if (s >= 0) { best = Math.max(best, s + p.len); }
    }
    if (best >= 0) { scored.push({ a, s: best }); }
  }
  // a tabbed page opened without a tab: its first tab's article
  if (!scored.length && !tab) {
    for (const a of articles) {
      const sc = a.screens.find(x => x.includes('#') && patternOf(x).re.test(path));
      if (sc) { scored.push({ a, s: 1 }); break; }
    }
  }
  return scored.sort((x, y) => y.s - x.s).map(x => x.a);
}

/** An industry key for an asset class's word set (models/hierarchy.ts presetId). */
export function industryOfPreset(presetId: string | null | undefined): string | null {
  return ({ 'offshore-wind': 'wind', solar: 'solar', 'offshore-oil-gas': 'offshore', 'process-plant': 'process' } as Record<string, string>)[presetId || '']
    || (presetId ? 'generic' : null);
}
