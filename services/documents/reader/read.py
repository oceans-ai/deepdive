"""A standard, procedure or specification read into its clauses (the standards assistant, step S1): each clause's number,
title, level, the pages it is on, its text, and the tables in it. What later steps (the language model's proposals)
work from, so every item they propose can say which clause, table and page it came from.

PDF (pdfplumber: text with its fonts and places, ruled tables; tables without lines from where the words sit,
reader/aligned.py) and Word (.docx, python-docx: heading styles, tables, and columns set with tabs).

    read(path) -> {
      version: 1, format: 'pdf' | 'docx', pages, title,
      sections: [{ id, number, title, level, page, pageEnd, text, ocr?, tables: [{ id, page, rows: [[cell]], ocr?, doubtful? }] }],
      counts: { sections, tables, words }, scanned: bool, warnings: [str], dropped: { headers, contents }
    }

Headers and footers (the same line near the top or bottom of most pages: titles, copyright lines, page numbers) and
the table of contents are left out. Pages without a text layer (scans) are read by OCR (reader/ocr.py, Tesseract):
      ocr: { pages, read, language, confidence, skipped, failed, tables } | None
"""
import re
from collections import Counter
from difflib import SequenceMatcher

from . import aligned, ocr

MAX_PAGES = 800
MAX_TEXT = 400_000          # characters of one section's text kept (a run-on document says so)

# "4", "4.2", "4.2.1" (optionally ending with a dot), "A.1", "A.1.2", then the title
NUMBERED = re.compile(r'^((?:\d{1,2}|[A-Z])(?:\.\d{1,3}){0,5})\.?\s{1,6}(\S.{0,160})$')
ANNEX = re.compile(r'^(Annex|Appendix|ANNEX|APPENDIX)\s+([A-Z0-9]{1,3})\b[\s:.\-–—]*(.{0,160})$')
CONTENTS_LINE = re.compile(r'(\.{3,}|…{2,}|\s{3,}|\.\s\.\s\.)\s*\d{1,4}\s*$')
CONTENTS_TITLE = re.compile(r'^(table of )?contents$', re.I)
PAGE_NO = re.compile(r'^(page\s*)?\d{1,4}(\s*(of|/)\s*\d{1,4})?$', re.I)


def _slug(n, i):
    return f"s{i}" if not n else 'c-' + re.sub(r'[^A-Za-z0-9]+', '-', n).strip('-').lower()


def _section(number, title, level, page, i):
    return {'id': _slug(number, i), 'number': number, 'title': title.strip(), 'level': level, 'page': page, 'pageEnd': page,
            'text': '', 'tables': []}


def _level(number):
    if not number:
        return 1
    return number.count('.') + 1


def _plausible_next(prev_numbers, number):
    """A numbered line is a clause heading only when its number could follow the clauses so far (not a list item or a
    value): its first part the same as or after the last clause's, and a deeper number only under an existing one."""
    if not prev_numbers:
        return number.split('.')[0] in ('0', '1', 'A') or '.' not in number
    head = number.split('.')
    last = prev_numbers[-1].split('.')

    def key(p):
        return (0, int(p)) if p.isdigit() else (1, ord(p[0]))
    try:
        if key(head[0]) < key(last[0]):
            return False
        if key(head[0]) > key(last[0]):
            return len(head) <= 2 and (key(head[0])[1] - key(last[0])[1] <= 3 if key(head[0])[0] == key(last[0])[0] else True)
        # same first part: a sub-clause of something seen, or the next at a level
        parent = '.'.join(head[:-1])
        return not parent or any(n == parent or n.startswith(parent + '.') for n in prev_numbers) or parent == head[0]
    except (ValueError, IndexError):
        return False


class _Builder:
    def __init__(self):
        self.sections = []
        self.numbers = []
        self.current = None
        self.words = 0
        self.warnings = []

    def start(self, number, title, level, page):
        s = _section(number, title, level, page, len(self.sections))
        ids = {x['id'] for x in self.sections}
        if s['id'] in ids:
            s['id'] = f"{s['id']}-{len(self.sections)}"
        self.sections.append(s)
        if number:
            self.numbers.append(number)
        self.current = s

    def text(self, line, page, ocr=False):
        if self.current is None:
            self.start(None, 'Front matter', 1, page)
        s = self.current
        if ocr:
            s['ocr'] = True             # some of its text was read by OCR (values in it to be checked)
        if len(s['text']) < MAX_TEXT:
            s['text'] += (('\n' if s['text'] else '') + line)
        self._pages(s, page)
        self.words += len(line.split())

    def table(self, rows, page, doubtful=None):
        """doubtful: for a table read by OCR, the cells ([row, col]) read with low confidence ([] when none)."""
        if self.current is None:
            self.start(None, 'Front matter', 1, page)
        s = self.current
        t = {'id': f"{s['id']}-t{len(s['tables']) + 1}", 'page': page, 'rows': rows}
        if doubtful is not None:
            t['ocr'], t['doubtful'] = True, doubtful
        s['tables'].append(t)
        self._pages(s, page)

    def _ocr_number(self, t):
        m = NUMBERED.match(t)
        if not m or _plausible_next(self.numbers, m.group(1)):
            return t
        first, rest = m.group(1).split('.')[0], m.group(1)[len(m.group(1).split('.')[0]):]
        want = _next_top(self.numbers)
        if want and len(first) == len(want) and first[:-1] == want[:-1] and LOOK_ALIKE.get(first[-1]) == want[-1]:
            return want + rest + t[len(m.group(1)):]
        return t

    @staticmethod
    def _pages(s, page):
        if page is not None:
            s['pageEnd'] = max(s['pageEnd'] or page, page)

    def heading(self, line, page, strong, ocr=False):
        """True when the line starts a clause (numbered, an annex, or a short strong line before any numbering). On a
        line read by OCR, a clause number's first character misread as a look-alike ('9 Measurements' after 4.5) is
        put right when the right one is the next clause."""
        t = line.strip()
        if ocr:
            t = self._ocr_number(t)
        if len(t) > 170 or CONTENTS_LINE.search(t):
            return False
        m = ANNEX.match(t)
        if m:
            self.start(f"{m.group(1).capitalize()} {m.group(2)}", (m.group(3) or '').strip() or f"{m.group(1).capitalize()} {m.group(2)}", 1, page)
            return True
        m = NUMBERED.match(t)
        if m:
            number, title = m.group(1), m.group(2).strip()
            words = title.split()
            looks_title = (title[:1].isupper() and not title.endswith((',', ';')) and len(words) <= 18
                           and not re.match(r'^[\d.,%°]+\s*(mm|m|%|°C|K|kN|MPa|bar)?\b', title))
            if looks_title and (strong or len(words) <= 10) and _plausible_next(self.numbers, number):
                self.start(number, title, _level(number), page)
                return True
        return False


LOOK_ALIKE = {'9': '5', '6': '5', '5': '6', '3': '8', '8': '3', '7': '1', '1': '7', 'l': '1', 'I': '1', 'O': '0', 'S': '5', 'B': '8', 'Z': '2'}


def _next_top(numbers):
    tops = [n.split('.')[0] for n in numbers if n.split('.')[0].isdigit()]
    return str(int(tops[-1]) + 1) if tops else None


def _ocr_rows(rows):
    """A table read by OCR, its cells cleaned (rows kept as they are: doubtful cells are found by their place)."""
    return [[_clean_cell(c) for c in r] for r in rows] if len(rows) >= 2 else None


def _clean_cell(c):
    return re.sub(r'\s+', ' ', c).strip() if isinstance(c, str) else ''


def _rows(table):
    rows = [[_clean_cell(c) for c in r] for r in table if r]
    rows = [r for r in rows if any(r)]
    return rows if len(rows) >= 2 and max(len(r) for r in rows) >= 2 else None


# ----------------------------------------------------------------------------------------- a published standard?

PUBLISHERS = (r'ISO|IEC|ISO/IEC|CEN|CENELEC|BSI|DIN|AFNOR|ASTM|ASME|API|DNV|IEEE|NORSOK|NACE|AMPP|ABS|IACS|ANSI|SAE|UL|AWS')
PUBLISHER_NAMES = (r'International Organization for Standardization|International Electrotechnical Commission|American Petroleum Institute|'
                   r'ASTM International|American Society of Mechanical Engineers|DNV AS|DNV GL|Det Norske Veritas|British Standards Institution|'
                   r'Deutsches Institut für Normung|European Committee for Standardization|Institute of Electrical and Electronics Engineers|'
                   r'Standards Norway|American Bureau of Shipping|Lloyd.s Register|Bureau Veritas|NACE International|AMPP')
# strong signs, anywhere in the document: a publisher's copyright line, its reproduction notice, a licence watermark
COPYRIGHT = re.compile(rf'(©|\(c\)|copyright)\s*(\d{{4}}\s*)?({PUBLISHERS})\b|(©|copyright).{{0,30}}({PUBLISHER_NAMES})|({PUBLISHER_NAMES}).{{0,20}}(©|copyright)', re.I)
NOTICE = re.compile(r'(no part of this publication may be reproduced|ISO copyright office|IEC Central Office|reproduction.{0,40}(prohibited|without (the )?(prior )?(written )?permission).{0,80}(ISO|IEC|API|ASTM|DNV|BSI|CEN))', re.I)
LICENCE = re.compile(r'(licensed to .{2,80}?(single|one)[- ]user|single[- ]user licen[cs]e|licensed copy|not for resale|no further reproduction or networking|'
                     r'copying and networking prohibited|for (the )?(exclusive|internal) use (only )?of (the )?licensee)', re.I)
# a weaker sign: the document's own number is a published standard's, in its running header or footer (a procedure
# citing a standard in its text is not one)
STANDARD_NO = re.compile(rf'\b({PUBLISHERS}|BS EN|DIN EN|EN|IEEE Std|API (RP|Std|Spec))[ /-]?((TS|TR|PAS|RP|ST|OS|SE|CG)[ -])?[A-Z]?-?\d{{2,6}}([-–]\d{{1,3}})?(:\d{{4}})?', re.I)


def published_signs(all_lines, running, cover):
    """Whether the document looks like a published standard, and the signs found (short quotes, at most 6):
      - anywhere: a publisher's copyright line, its reproduction notice, a licence watermark (each enough);
      - its running headers and footers (`running`): a published standard's number (enough: a standard carries its
        number on every page; a procedure citing one in its text does not);
      - its cover (`cover`, the first page): a standard's number, noted but not enough alone (an organisation's own
        procedure may be titled after the standard it follows)."""
    signs = []

    def note(kind, text):
        t = re.sub(r'\s+', ' ', text).strip()[:90]
        alike = re.sub(r'\d+', '#', t)
        if len(signs) < 6 and not any(re.sub(r'\d+', '#', x['text']) == alike for x in signs):
            signs.append({'kind': kind, 'text': t})
    for l in all_lines:
        if COPYRIGHT.search(l):
            note('copyright', l)
        elif NOTICE.search(l):
            note('notice', l)
        elif LICENCE.search(l):
            note('licence', l)
    for l in running:
        if STANDARD_NO.search(l) and not COPYRIGHT.search(l):
            note('number', l)
    likely = any(x['kind'] in ('copyright', 'notice', 'licence', 'number') for x in signs)
    for l in cover:
        if STANDARD_NO.search(l):
            note('cover', l)
    return {'likely': likely, 'signs': signs}


# --------------------------------------------------------------------------------------------------------------- PDF

def _edge_key(text):
    """A header or footer line made alike from page to page: its letters only (page numbers, and the specks OCR reads
    as punctuation, left out), or its digits made alike when it has no letters."""
    letters = re.sub(r'[^a-zà-ÿ]', '', text.lower())
    return letters if len(letters) >= 4 else re.sub(r'\d+', '#', text.strip())


def _misread_repeat(line, page_lines, repeated):
    """A header or footer OCR misread a letter or two in, on this page: at the page's top or bottom and nearly the same."""
    if not any(line is l for l in page_lines[:3] + page_lines[-3:]):
        return False
    k = _edge_key(line['text'])
    return len(k) >= 10 and any(len(r) >= 10 and SequenceMatcher(None, k, r).ratio() >= 0.85 for r in repeated)


def _near(key, keys):
    """The same as one of keys, or nearly (OCR misread a letter or two)."""
    return key in keys or (len(key) >= 10 and any(len(k) >= 10 and SequenceMatcher(None, key, k).ratio() >= 0.85 for k in keys))


def _table_key(rows):
    return _edge_key(' '.join(c for r in rows for c in r))


def _repeated_lines(pages_lines, n_pages):
    """Lines (digits made alike) near the top or bottom of at least half the pages (3 or more): headers and footers."""
    if n_pages < 3:
        return set()
    seen = Counter()
    for lines in pages_lines:
        edge = lines[:3] + lines[-3:]
        seen.update({_edge_key(l['text']) for l in edge})
    return {k for k, v in seen.items() if v >= max(3, n_pages // 2)}


def read_pdf(path):
    import pdfplumber
    b = _Builder()
    dropped = {'headers': 0, 'contents': 0}
    with pdfplumber.open(path) as pdf:
        n = len(pdf.pages)
        if n > MAX_PAGES:
            raise ValueError(f'The document has {n} pages: at most {MAX_PAGES} can be read')
        title = (pdf.metadata or {}).get('Title') or None
        need = ocr.pages_needing_ocr(pdf)
        ocr_done = ocr.ocr_pages(pdf, need) if need and ocr.available() else None
        scanned = len(need) * 2 >= n and n > 0
        pages_lines, chars_total, sizes, ocr_sizes = [], 0, Counter(), Counter()
        for i, page in enumerate(pdf.pages):
            if ocr_done is not None and i in ocr_done['pages']:
                # a scanned page: its lines and ruled tables as OCR read them
                got = ocr_done['pages'][i]
                for l in got['lines']:
                    chars_total += len(l['text'])
                    ocr_sizes[l['size']] += len(l['text'])
                pages_lines.append({'lines': got['lines'], 'tables': [(top, _ocr_rows(rows), doubtful) for top, rows, doubtful in got['tables']]})
                continue
            tables = page.find_tables()
            boxes = [t.bbox for t in tables]
            lines = []
            for l in page.extract_text_lines(return_chars=True, strip=True):
                if not l['text'].strip():
                    continue
                cx, cy = (l['x0'] + l['x1']) / 2, (l['top'] + l['bottom']) / 2
                inside = any(x0 <= cx <= x1 and top <= cy <= bottom for (x0, top, x1, bottom) in boxes)
                chars = l.get('chars') or []
                size = round(max((c.get('size') or 0) for c in chars), 1) if chars else 0
                bold = bool(chars) and sum(1 for c in chars if re.search(r'bold|black|heavy|semibold', c.get('fontname', ''), re.I)) > len(chars) / 2
                lines.append({'text': l['text'], 'top': l['top'], 'bottom': l['bottom'], 'size': size, 'bold': bold, 'inTable': inside,
                              'segs': aligned.segments(chars, size)})
                chars_total += len(l['text'])
                if not inside:
                    sizes[size] += len(l['text'])
            pages_lines.append({'lines': lines, 'tables': [(t.bbox[1], _rows(t.extract()), None) for t in tables]})
        body = sizes.most_common(1)[0][0] if sizes else 0
        aligned_count = [0]
        body_ocr = ocr_sizes.most_common(1)[0][0] if ocr_sizes else 0
        repeated = _repeated_lines([p['lines'] for p in pages_lines], n)
        # a table on most pages (a ruled box in the footer: document number, version, date) is page furniture too
        table_seen = Counter(_table_key(rows) for p in pages_lines for _, rows, _ in p['tables'] if rows)
        furniture = {k for k, v in table_seen.items() if n >= 3 and v >= max(3, n // 2)}
        every = [l['text'] for p in pages_lines for l in p['lines']]
        running = list(dict.fromkeys(l['text'] for p in pages_lines for l in p['lines'] if _edge_key(l['text']) in repeated))
        published = published_signs(every, running, [l['text'] for l in (pages_lines[0]['lines'] if pages_lines else [])][:25])

        for i, p in enumerate(pages_lines):
            page_no = i + 1
            texts = [l['text'].strip() for l in p['lines']]
            # a contents page: titled so, or most of its lines end with a page number after leaders
            leaders = sum(1 for t in texts if CONTENTS_LINE.search(t))
            if texts and (any(CONTENTS_TITLE.match(t) for t in texts[:4]) or leaders >= max(4, len(texts) // 2)):
                dropped['contents'] += 1
                continue
            body_lines = []
            for l in p['lines']:
                if l['inTable']:
                    continue
                t = l['text'].strip()
                if _edge_key(t) in repeated or PAGE_NO.match(t) or (l.get('ocr') and _misread_repeat(l, p['lines'], repeated)):
                    dropped['headers'] += 1
                    continue
                body_lines.append(l)
            # tables drawn without lines (columns by spacing), from where the words sit
            found = aligned.find([l for l in body_lines if l.get('segs') is not None]) if body_lines else []
            seg_lines = [l for l in body_lines if l.get('segs') is not None]
            used = {id(seg_lines[k]) for t in found for k in t['used']}
            items = [('line', l['top'], l) for l in body_lines if id(l) not in used]
            for top, rows, doubtful in p['tables']:
                if rows and _near(_table_key(rows), furniture):
                    dropped['headers'] += 1
                elif rows:
                    items.append(('table', top, (rows, doubtful)))
            for t in found:
                scan = all(seg_lines[k].get('ocr') for k in t['used'])
                items.append(('table', t['top'], (t['rows'], t['doubtful'] if scan else None)))
                aligned_count[0] += 1
            for kind, _top, x in sorted(items, key=lambda it: it[1]):
                if kind == 'table':
                    b.table(x[0], page_no, x[1])
                    continue
                t = x['text'].strip()
                if x.get('ocr'):
                    strong = bool(body_ocr) and x['size'] >= body_ocr * 1.2      # line heights, not font sizes
                else:
                    strong = x['bold'] or (body and x['size'] >= body + 0.9)
                if not b.heading(t, page_no, strong, bool(x.get('ocr'))):
                    b.text(t, page_no, bool(x.get('ocr')))
    o = None
    if need:
        o = {'pages': len(need), 'read': ocr_done is not None,
             **({k: ocr_done[k] for k in ('language', 'confidence', 'skipped', 'failed', 'tables')} if ocr_done else {})}
    return _result('pdf', n, title, b, scanned, dropped, published, o)


# -------------------------------------------------------------------------------------------------------------- Word

def read_docx(path):
    import docx
    from docx.table import Table
    from docx.text.paragraph import Paragraph
    d = docx.Document(path)
    b = _Builder()
    title = (d.core_properties.title or '').strip() or None
    running = []
    for sec in d.sections:
        for part in (sec.header, sec.footer, sec.first_page_header, sec.first_page_footer):
            try:
                running += [p.text for p in part.paragraphs if p.text.strip()]
                running += [c.text for t in part.tables for r in t.rows for c in r.cells if c.text.strip()]
            except Exception:
                pass
    body = [p.text for p in d.paragraphs if p.text.strip()]
    cells = [c.text for t in d.tables for r in t.rows for c in r.cells if c.text.strip()]
    published = published_signs(body + cells + running, list(dict.fromkeys(running)), body[:25])
    tabbed = []                         # paragraphs set out in columns with tabs: a table without lines, when 3 or more

    def flush():
        rows = [[c.strip() for c in re.split(r'\t+', t.strip('\t'))] for t in tabbed]
        pages = [int(r[-1]) if len(r) >= 2 and r[-1].isdigit() else None for r in rows]
        if all(p is not None for p in pages) and pages == sorted(pages) and all(NUMBERED.match(r[0]) or ANNEX.match(r[0]) for r in rows):
            tabbed.clear()              # a contents list typed with tabs (clause, then its page)
            return
        if len(rows) >= 3 and sum(1 for r in rows if len(r) >= 2) >= 3:
            width = max(len(r) for r in rows)
            b.table([r + [''] * (width - len(r)) for r in rows], None)
        else:
            for t in tabbed:
                t = re.sub(r'\t+', ' ', t).strip()
                if not b.heading(t, None, False):
                    b.text(t, None)
        tabbed.clear()
    for el in d.element.body.iterchildren():
        tag = el.tag.rsplit('}', 1)[-1]
        if tabbed and not (tag == 'p' and '\t' in Paragraph(el, d).text.strip(' ') and Paragraph(el, d).text.strip()):
            flush()
        if tag == 'tbl':
            rows = _rows([[c.text for c in r.cells] for r in Table(el, d).rows])
            if rows:
                b.table(rows, None)
            continue
        if tag != 'p':
            continue
        p = Paragraph(el, d)
        t = p.text.strip()
        if not t:
            continue
        style = (p.style.name if p.style is not None else '') or ''
        m = re.match(r'^(Heading|Überschrift|Titre)\s*(\d)$', style, re.I)
        if style.lower() == 'title' and not title:
            title = t
            continue
        if CONTENTS_TITLE.match(t) or style.lower().startswith(('toc', 'verzeichnis')):
            continue
        if not m and '\t' in p.text.strip(' ') and not style.lower().startswith(('toc', 'verzeichnis')):
            tabbed.append(p.text)
            continue
        if m:
            num, annex = NUMBERED.match(t), ANNEX.match(t)
            if annex:
                b.start(f"{annex.group(1).capitalize()} {annex.group(2)}", (annex.group(3) or '').strip() or t, 1, None)
            elif num:
                b.start(num.group(1), num.group(2), _level(num.group(1)), None)
            else:
                b.start(None, t, int(m.group(2)), None)
            continue
        strong = any(r.bold for r in p.runs if r.text.strip()) and all(r.bold for r in p.runs if r.text.strip())
        if not b.heading(t, None, strong):
            b.text(t, None)
    if tabbed:
        flush()
    return _result('docx', None, title, b, False, {'headers': 0, 'contents': 0}, published)


OCR_LANGUAGE = {'eng': 'English', 'deu': 'German', 'fra': 'French', 'nld': 'Dutch'}


def _ocr_warnings(o):
    if not o:
        return []
    if not o['read']:
        return [f"{o['pages']} page(s) have no text in them (scanned) and could not be read: OCR is not installed with the documents service"]
    done = o['pages'] - o['skipped'] - o['failed']
    w = [f"{done} scanned page(s) read by OCR ({OCR_LANGUAGE.get(o['language'], o['language'])}, confidence {o['confidence']} %): "
         "check numbers, units and table values against the file"]
    if o['confidence'] is not None and o['confidence'] < 70:
        w.append('The scan reads poorly (low OCR confidence): a cleaner copy, scanned at 300 dpi or more, will read better')
    if o['skipped']:
        w.append(f"Only the first {o['pages'] - o['skipped']} scanned pages were read by OCR: {o['skipped']} more were left out")
    if o['failed']:
        w.append(f"{o['failed']} scanned page(s) could not be read by OCR")
    return w


def _result(fmt, pages, title, b, scanned, dropped, published=None, o=None):
    warnings = _ocr_warnings(o)
    numbered = [s for s in b.sections if s['number']]
    if not (o and not o['read'] and scanned) and not numbered:
        warnings.append('No numbered clauses were found: the text is kept in one part')
    if any(len(s['text']) >= MAX_TEXT for s in b.sections):
        warnings.append('A part of the document is very long: only its first part is kept')
    first_big = next((s for s in b.sections if s['title'] and s['number'] is None and s['title'] != 'Front matter'), None)
    return {
        'version': 1, 'format': fmt, 'pages': pages, 'title': title or (first_big['title'] if first_big else None),
        'sections': b.sections,
        'counts': {'sections': len(numbered), 'tables': sum(len(s['tables']) for s in b.sections), 'words': b.words},
        'scanned': scanned, 'ocr': o, 'warnings': warnings, 'dropped': dropped, 'published': published or {'likely': False, 'signs': []},
    }


def read(path, file_name=''):
    with open(path, 'rb') as f:
        head = f.read(8)
    if head.startswith(b'%PDF'):
        return read_pdf(path)
    if head.startswith(b'PK') and file_name.lower().endswith('.docx'):
        return read_docx(path)
    if head.startswith(b'PK'):
        return read_docx(path)
    raise ValueError('Only PDF and Word (.docx) files can be read')
