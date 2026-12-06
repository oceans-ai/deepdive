"""An old inspection report read page by page (report import, 2026-12-02): what the platform's language model later
turns into thickness readings or findings, each pointing back at the page it came from.

Unlike a standard (reader/read.py), a report is read by its pages, not its clauses, and its running headers and
footers are kept: old reports often carry the asset, the date and the report number there. Each page is also drawn as
a picture, and the photographs on it are cut out, so a reviewer can check every value against the page and a finding
can show its own photograph.

A Word report is turned into a PDF first (LibreOffice, when installed with the service) so it has pages too; without
LibreOffice its text and tables are read with no pages and no pictures.

    read_report(path, file_name, work_dir) -> {
      version: 1, mode: 'report', format: 'pdf' | 'docx', pages, title,
      running: [str],                               header and footer lines (each once)
      pageItems: [{ page, text, tables: [{ rows, doubtful? }], image?, photos: [{ file, box: [x0, y0, x1, y1] }],
                    words: [[x0, y0, x1, y1, text]] }],      words: a PDF's text layer (none on a page read by OCR)
      scanned, ocr, warnings: [str], counts: { pages, tables, photos, words }
    }
    image and photos[].file are files written into work_dir/pages/ (p001.jpg, p001-1.jpg); the caller stores them.
    box is where the photograph sits on its page, as fractions of the page's width and height.
"""
import os
import re
import shutil
import subprocess
from collections import Counter

from . import ocr
from .read import (PAGE_NO, _edge_key, _near, _ocr_rows, _ocr_warnings, _repeated_lines, _rows, _table_key, aligned)

MAX_PAGES = 300
PAGE_DPI = 110                # the page picture: about 1300 px wide for A4, enough to read a table
PHOTO_DPI = 200               # photographs cut out sharper than the page
MIN_PHOTO_PT = 72             # an image smaller than an inch either way is a logo, an icon or a signature
MAX_PHOTOS_PAGE = 12
MARGIN = 0.08              # the top and bottom 8 % of a page: where running headers and footers sit


def soffice():
    return shutil.which('soffice') or shutil.which('libreoffice')


def to_pdf(path, work_dir):
    """A Word report as a PDF (LibreOffice), or None when LibreOffice is not installed or fails."""
    exe = soffice()
    if not exe:
        return None
    src = os.path.join(work_dir, 'report.docx')
    shutil.copyfile(path, src)
    try:
        subprocess.run([exe, '--headless', '--norestore', f'-env:UserInstallation=file://{work_dir}/lo', '--convert-to', 'pdf',
                        '--outdir', work_dir, src], check=True, timeout=240, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except (subprocess.SubprocessError, OSError):
        return None
    out = os.path.join(work_dir, 'report.pdf')
    return out if os.path.exists(out) else None


def _photos_on(page, logo_keys):
    """The photographs on a PDF page: images at least an inch each way, not the logo repeated on most pages."""
    found = []
    for im in page.images or []:
        x0, top, x1, bottom = float(im['x0']), float(im['top']), float(im['x1']), float(im['bottom'])
        x0, top, x1, bottom = max(0, x0), max(0, top), min(float(page.width), x1), min(float(page.height), bottom)
        if x1 - x0 < MIN_PHOTO_PT or bottom - top < MIN_PHOTO_PT:
            continue
        if _image_key(im) in logo_keys:
            continue
        found.append((x0, top, x1, bottom))
    # the same picture placed twice (a thumbnail over a frame) once; top to bottom, left to right
    out = []
    for b in sorted(found, key=lambda b: (round(b[1] / 20), b[0])):
        if not any(abs(b[0] - o[0]) < 4 and abs(b[1] - o[1]) < 4 for o in out):
            out.append(b)
    return out[:MAX_PHOTOS_PAGE]


def _image_key(im):
    """The same picture wherever it is placed: its bytes (a logo repeats; photographs placed alike on each page do not)."""
    import hashlib
    try:
        return hashlib.md5(im['stream'].get_rawdata()).hexdigest()
    except Exception:
        return (round(float(im['x0'])), round(float(im['top'])), round(float(im['x1']) - float(im['x0'])), round(float(im['bottom']) - float(im['top'])))


def _draw(pdf, n_pages, work_dir, warnings):
    """Each page's picture and its photographs, written into work_dir/pages/."""
    pages_dir = os.path.join(work_dir, 'pages')
    os.makedirs(pages_dir, exist_ok=True)
    seen = Counter(_image_key(im) for p in pdf.pages for im in (p.images or []))
    logo_keys = {k for k, v in seen.items() if n_pages >= 3 and v >= max(3, n_pages // 2)}
    drawn = {}
    for i, page in enumerate(pdf.pages):
        name = f'p{i + 1:03d}'
        entry = {'image': None, 'photos': []}
        try:
            page.to_image(resolution=PAGE_DPI).original.convert('RGB').save(os.path.join(pages_dir, f'{name}.jpg'), 'JPEG', quality=82)
            entry['image'] = f'pages/{name}.jpg'
            boxes = _photos_on(page, logo_keys)
            if boxes:
                big = page.to_image(resolution=PHOTO_DPI).original.convert('RGB')
                sx, sy = big.width / float(page.width), big.height / float(page.height)
                for k, (x0, top, x1, bottom) in enumerate(boxes):
                    f = f'pages/{name}-{k + 1}.jpg'
                    big.crop((int(x0 * sx), int(top * sy), int(x1 * sx), int(bottom * sy))).save(os.path.join(work_dir, f), 'JPEG', quality=88)
                    entry['photos'].append({'file': f, 'box': [round(x0 / float(page.width), 4), round(top / float(page.height), 4),
                                                               round(x1 / float(page.width), 4), round(bottom / float(page.height), 4)]})
        except Exception as e:          # a page that cannot be drawn is still read
            warnings.append(f'Page {i + 1} could not be drawn ({e.__class__.__name__})')
        drawn[i] = entry
    return drawn


def _read_pdf_pages(path, work_dir, fmt):
    import pdfplumber
    warnings = []
    with pdfplumber.open(path) as pdf:
        n = len(pdf.pages)
        if n > MAX_PAGES:
            raise ValueError(f'The report has {n} pages: at most {MAX_PAGES} can be imported')
        title = (pdf.metadata or {}).get('Title') or None
        need = ocr.pages_needing_ocr(pdf)
        ocr_done = ocr.ocr_pages(pdf, need) if need and ocr.available() else None
        scanned = len(need) * 2 >= n and n > 0
        pages = []
        for i, page in enumerate(pdf.pages):
            if ocr_done is not None and i in ocr_done['pages']:
                got = ocr_done['pages'][i]
                pages.append({'height': float(page.height), 'lines': got['lines'], 'tables': [(top, _ocr_rows(rows), doubtful) for top, rows, doubtful in got['tables']]})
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
                lines.append({'text': l['text'], 'top': l['top'], 'bottom': l['bottom'], 'size': size, 'inTable': inside,
                              'segs': aligned.segments(chars, size)})
            # each word and where it is (fractions of the page), for the text inside a box a reviewer draws
            W, H = float(page.width), float(page.height)
            words = [[round(w['x0'] / W, 4), round(w['top'] / H, 4), round(w['x1'] / W, 4), round(w['bottom'] / H, 4), w['text']]
                     for w in page.extract_words(keep_blank_chars=False)]
            pages.append({'height': H, 'lines': lines, 'words': words, 'tables': [(t.bbox[1], _rows(t.extract()), None) for t in tables]})
        # headers and footers: repeated lines in the page's top or bottom margin (a heading repeated on every page,
        # "Finding F-1", "Finding F-2", sits in the body and stays)
        def margin(l, p):
            return l['top'] < p['height'] * MARGIN or l['top'] > p['height'] * (1 - MARGIN)
        repeated = _repeated_lines([[l for l in p['lines'] if margin(l, p)] for p in pages], n)
        running, keys = [], set()
        for p in pages:
            for l in p['lines']:
                t = l['text'].strip()
                if margin(l, p) and _edge_key(t) in repeated and not PAGE_NO.match(t) and _edge_key(t) not in keys:
                    keys.add(_edge_key(t))
                    running.append(t)
        # a table on most pages (the header box: document number, revision, date) is page furniture: its cells go with
        # the running headers, once, and it leaves the pages
        seen = Counter(_table_key(rows) for p in pages for _, rows, _ in p['tables'] if rows)
        furniture = {k for k, v in seen.items() if n >= 3 and v >= max(3, n // 2)}
        for p in pages:
            for _, rows, _ in p['tables']:
                if rows and _near(_table_key(rows), furniture):
                    for cell in (' '.join(c for c in r if c) for r in rows):
                        if cell and _edge_key(cell) not in keys:
                            keys.add(_edge_key(cell))
                            running.append(cell)
            p['tables'] = [t for t in p['tables'] if not (t[1] and _near(_table_key(t[1]), furniture))]
        drawn = _draw(pdf, n, work_dir, warnings)
    items, words, n_tables, n_photos = [], 0, 0, 0
    for i, p in enumerate(pages):
        body = [l for l in p['lines'] if not l.get('inTable') and not (margin(l, p) and (_edge_key(l['text']) in repeated or PAGE_NO.match(l['text'].strip())))]
        seg_lines = [l for l in body if l.get('segs') is not None]
        found = aligned.find(seg_lines) if seg_lines else []
        used = {id(seg_lines[k]) for t in found for k in t['used']}
        parts = [('line', l['top'], l['text'].strip()) for l in body if id(l) not in used]
        parts += [('table', top, {'rows': rows, **({'doubtful': d} if d is not None else {})}) for top, rows, d in p['tables'] if rows]
        parts += [('table', t['top'], {'rows': t['rows']}) for t in found]
        text, tables = [], []
        for kind, _top, x in sorted(parts, key=lambda it: it[1]):
            if kind == 'line':
                text.append(x)
            else:
                tables.append(x)
                text.append(f'[table {len(tables)}]')          # where the table sits in the page's text
        words += sum(len(t.split()) for t in text)
        n_tables += len(tables)
        d = drawn.get(i, {})
        n_photos += len(d.get('photos', []))
        items.append({'page': i + 1, 'text': '\n'.join(text), 'tables': tables, 'image': d.get('image'), 'photos': d.get('photos', []),
                      'words': p.get('words', [])})
    o = None
    if need:
        o = {'pages': len(need), 'read': ocr_done is not None,
             **({k: ocr_done[k] for k in ('language', 'confidence', 'skipped', 'failed', 'tables')} if ocr_done else {})}
    return {'version': 1, 'mode': 'report', 'format': fmt, 'pages': n, 'title': title, 'running': running, 'pageItems': items,
            'scanned': scanned, 'ocr': o, 'warnings': _ocr_warnings(o) + warnings,
            'counts': {'pages': n, 'tables': n_tables, 'photos': n_photos, 'words': words}}


def _read_docx_flat(path):
    """A Word report without LibreOffice: its text, tables and header/footer lines, as one page with no picture."""
    import docx
    from docx.table import Table
    from docx.text.paragraph import Paragraph
    d = docx.Document(path)
    running = []
    for sec in d.sections:
        for part in (sec.header, sec.footer, sec.first_page_header, sec.first_page_footer):
            try:
                running += [p.text.strip() for p in part.paragraphs if p.text.strip()]
                running += [c.text.strip() for t in part.tables for r in t.rows for c in r.cells if c.text.strip()]
            except Exception:
                pass
    text, tables = [], []
    for el in d.element.body.iterchildren():
        tag = el.tag.rsplit('}', 1)[-1]
        if tag == 'tbl':
            rows = _rows([[c.text for c in r.cells] for r in Table(el, d).rows])
            if rows:
                tables.append({'rows': rows})
                text.append(f'[table {len(tables)}]')
        elif tag == 'p':
            t = Paragraph(el, d).text.strip()
            if t:
                text.append(re.sub(r'\t+', ' ', t))
    return {'version': 1, 'mode': 'report', 'format': 'docx', 'pages': None, 'title': (d.core_properties.title or '').strip() or None,
            'running': list(dict.fromkeys(running)),
            'pageItems': [{'page': None, 'text': '\n'.join(text), 'tables': tables, 'image': None, 'photos': []}],
            'scanned': False, 'ocr': None,
            'warnings': ['The Word report was read without its pages (LibreOffice is not installed with the documents service): '
                         'no page pictures or photographs'],
            'counts': {'pages': None, 'tables': len(tables), 'photos': 0, 'words': sum(len(t.split()) for t in text)}}


def read_report(path, file_name, work_dir):
    with open(path, 'rb') as f:
        head = f.read(8)
    if head.startswith(b'%PDF'):
        return _read_pdf_pages(path, work_dir, 'pdf')
    if head.startswith(b'PK'):
        pdf = to_pdf(path, work_dir)
        return _read_pdf_pages(pdf, work_dir, 'docx') if pdf else _read_docx_flat(path)
    raise ValueError('Only PDF and Word (.docx) files can be read')
