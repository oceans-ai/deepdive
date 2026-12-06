"""OCR for PDF pages with no text layer (scans): each page drawn as an image (pdfplumber's renderer, pypdfium2),
straightened, its ruled tables found, and read by Tesseract (Apache-2.0, a separate program in the image) into lines
with their places and heights, and tables as rows of cells: the shape read_pdf uses for a page's own text. So clause
headings, tables, headers and footers, the contents page and the published-standard check work the same on a scan.

Ruled tables (cells drawn with lines) are found from their lines; the lines are then erased (Tesseract skips most of a
gridded table otherwise) and each word read goes into the cell it sits in. A ruled table ends where its column lines
change (a footer box drawn under it); rows without column lines found, and tables without lines, are left to the
words' own alignment (reader/aligned.py).

The language is worked out from the first two scanned pages (read with every installed language, then common words
counted) and the other pages are read in it (with English too: standards quote English titles and units).

    pages_needing_ocr(pdf) -> [page index]
    ocr_pages(pdf, indexes) -> { 'pages': { index: { lines: [line], tables: [(top, rows, doubtful [[row, col]])] } }, 'language': 'eng',
                                 'confidence': 0..100, 'skipped': n, 'failed': n, 'tables': n }
"""
import os
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from statistics import median

import numpy as np
from PIL import Image

DPI = int(os.environ.get('OCR_DPI', '300'))
MAX_PAGES = int(os.environ.get('OCR_MAX_PAGES', '400'))          # pages read by OCR in one document
WORKERS = max(1, int(os.environ.get('OCR_WORKERS', str(min(6, os.cpu_count() or 2)))))
LANGUAGES = os.environ.get('OCR_LANGUAGES', 'eng+deu+fra+nld')   # installed in the image (Dockerfile)
PAGE_SECONDS = 180
UNSURE = 85             # a table cell with a word read below this confidence is marked for checking
MIN_CHARS = 40          # a page with fewer characters in its text layer is read by OCR

COMMON = {   # frequent short words, to tell the language of a scan
    'eng': {'the', 'and', 'of', 'to', 'shall', 'is', 'be', 'with', 'for', 'in', 'on', 'or', 'are', 'by', 'this'},
    'deu': {'der', 'die', 'und', 'das', 'ist', 'nicht', 'mit', 'von', 'zu', 'den', 'des', 'ein', 'eine', 'für', 'auf', 'sind', 'muss'},
    'fra': {'le', 'la', 'les', 'et', 'des', 'est', 'doit', 'du', 'une', 'un', 'pour', 'dans', 'sur', 'par', 'au', 'être'},
    'nld': {'het', 'een', 'en', 'van', 'is', 'moet', 'voor', 'niet', 'op', 'met', 'zijn', 'wordt', 'aan', 'bij', 'dat'},
}


def pages_needing_ocr(pdf):
    """Pages whose text layer is (nearly) empty: scanned pages, in a scan or mixed in with typed ones."""
    out = []
    for i, page in enumerate(pdf.pages):
        try:
            chars = sum(1 for c in page.chars if not str(c.get('text', '')).isspace())
        except Exception:
            chars = 0
        if chars < MIN_CHARS:
            out.append(i)
    return out


def available():
    try:
        r = subprocess.run(['tesseract', '--list-langs'], capture_output=True, text=True, timeout=20)
        return r.returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        return False


def installed_languages():
    r = subprocess.run(['tesseract', '--list-langs'], capture_output=True, text=True, timeout=20)
    have = {l.strip() for l in r.stdout.splitlines()[1:]}
    return [l for l in LANGUAGES.split('+') if l in have] or ['eng']


# ------------------------------------------------------------------------------------------------- the page image

def _skew(img):
    """The page's tilt in degrees (rows of text line up best when it is turned back by it): a projection profile on a
    small copy, coarse then fine."""
    small = img.resize((max(1, img.width // 4), max(1, img.height // 4)))

    def score(a):
        dark = np.asarray(small.rotate(a, fillcolor=255)) < 128
        return float(np.var(dark.sum(axis=1)))
    best = max(np.arange(-3, 3.01, 0.25), key=score)
    return float(max(np.arange(best - 0.25, best + 0.26, 0.05), key=score))


def _runs(dark, min_len):
    """Long runs of dark pixels along each row: [(row, start, end)], small gaps (blur, specks) bridged."""
    d = dark.copy()
    d[1:, :] |= dark[:-1, :]          # a line still tilted a little stays in one band of rows
    d[:-1, :] |= dark[1:, :]
    e = d.copy()
    d[:, 1:] |= e[:, :-1]
    d[:, :-1] |= e[:, 1:]
    out = []
    for y in np.nonzero(d.sum(axis=1) >= min_len)[0]:
        row = np.concatenate(([0], d[y].astype(np.int8), [0]))
        edges = np.diff(row)
        starts, ends = np.nonzero(edges == 1)[0], np.nonzero(edges == -1)[0]
        for s, e in zip(starts, ends):
            if e - s >= min_len:
                out.append((int(y), int(s), int(e)))
    return out


def _merge(runs):
    """Runs on neighbouring rows with overlapping extents → lines: [(position, start, end, first row, last row)]."""
    lines = []
    for y, s, e in sorted(runs):
        for l in lines:
            if y - l[4] <= 3 and s < l[2] and e > l[1]:
                l[1], l[2], l[4] = min(l[1], s), max(l[2], e), y
                break
        else:
            lines.append([y, s, e, y, y])
    # pieces of one line (broken by a tilt, a speck or a crossing line) joined: same position, ends meeting
    joined = True
    while joined:
        joined = False
        for a in lines:
            for b in lines:
                if a is not b and abs((a[3] + a[4]) / 2 - (b[3] + b[4]) / 2) <= 5 and b[1] <= a[2] + 15 and b[2] >= a[1] - 15:
                    a[1], a[2], a[3], a[4] = min(a[1], b[1]), max(a[2], b[2]), min(a[3], b[3]), max(a[4], b[4])
                    lines.remove(b)
                    joined = True
                    break
            if joined:
                break
    return [((l[3] + l[4]) / 2, l[1], l[2], l[3], l[4]) for l in lines if l[4] - l[3] <= 12]


def _tables(img):
    """Ruled tables on a straightened page: [{ box, rows: [y], cols: [x] }] and the rule lines found (to erase)."""
    dark = np.asarray(img) < 150
    h_lines = _merge(_runs(dark, max(120, img.width // 20)))
    v_lines = _merge(_runs(dark.T, max(60, img.height // 60)))
    tables, used = [], set()
    for i, h in enumerate(sorted(h_lines)):
        if i in used:
            continue
        group = [h]
        for j, o in enumerate(sorted(h_lines)):
            if j > i and j not in used and abs(o[1] - h[1]) < 40 and abs(o[2] - h[2]) < 40 and o[0] - group[-1][0] < 400:
                group.append(o)
                used.add(j)
        if len(group) < 3:
            continue
        x0, x1 = min(g[1] for g in group), max(g[2] for g in group)
        ys = [g[0] for g in group]
        # each row band's column lines (those crossing most of it); a table ends where they change (a different ruled
        # box drawn right under it: a footer with its own columns). A band with fewer of them (merged cells, a filled
        # heading row where lines don't show) still belongs.
        bands = []
        for a, b in zip(ys, ys[1:]):
            xs = []
            for x in sorted(v[0] for v in v_lines if x0 - 15 <= v[0] <= x1 + 15 and v[1] <= a + (b - a) * 0.2 and v[2] >= b - (b - a) * 0.2):
                if not xs or x - xs[-1] > 15:
                    xs.append(x)
            bands.append((a, b, xs))

        def within(small, big):
            return all(any(abs(x - y) <= 15 for y in big) for x in small)
        runs = []
        for a, b, xs in bands:
            r = runs[-1] if runs else None
            blank = len(xs) < 2               # no column lines found across it (faint ones, or a filled heading row)
            if r and (blank == r['blank']) and (blank or within(xs, r['xs']) or within(r['xs'], xs)):
                r['ys'].append(b)
                if len(xs) > len(r['xs']):
                    r['xs'] = xs
            else:
                runs.append({'ys': [a, b], 'xs': xs, 'blank': blank})
        # a single blank band next to a ruled run is its filled heading row (or last row)
        for k, r in enumerate(runs):
            if r['blank'] and len(r['ys']) == 2:
                if k + 1 < len(runs) and not runs[k + 1]['blank'] and runs[k + 1]['ys'][0] == r['ys'][1]:
                    runs[k + 1]['ys'].insert(0, r['ys'][0])
                elif k > 0 and not runs[k - 1]['blank'] and runs[k - 1]['ys'][-1] == r['ys'][0]:
                    runs[k - 1]['ys'].append(r['ys'][1])
        # runs without column lines are left to the words' own alignment (reader/aligned.py)
        runs = [r for r in runs if not r['blank']]
        for r in runs:
            if len(r['ys']) >= 3 and len(r['xs']) >= 3:
                tables.append({'box': (r['xs'][0], r['ys'][0], r['xs'][-1], r['ys'][-1]), 'rows': r['ys'], 'cols': r['xs']})
    return tables, h_lines, v_lines


def _erase(img, h_lines, v_lines):
    a = np.array(img)
    for _, s, e, f, l in h_lines:
        a[max(0, f - 2):l + 3, max(0, s - 2):e + 2] = 255
    for _, s, e, f, l in v_lines:
        a[max(0, s - 2):e + 2, max(0, f - 2):l + 3] = 255
    return Image.fromarray(a)


# ------------------------------------------------------------------------------------------------------- reading

def _tesseract(image, lang):
    env = {**os.environ, 'OMP_THREAD_LIMIT': '1'}        # one core per page; pages run side by side
    r = subprocess.run(['tesseract', image, 'stdout', '-l', lang, '--psm', '1', 'tsv'],
                       capture_output=True, text=True, timeout=PAGE_SECONDS, env=env)
    if r.returncode != 0:
        raise RuntimeError((r.stderr or '').strip()[-200:] or 'tesseract failed')
    return r.stdout


def _page(tsv, tables, scale):
    """Tesseract's TSV (one row per page, block, paragraph, line and word) → lines { text, top, size, bold, inTable,
    conf } in PDF points (scale = 72 / dpi), and the tables' cells filled with the words inside them. A line's size is
    its box height (not a font size: compared only with other OCR lines)."""
    lines, words = {}, {}
    cells = [[[[] for _ in t['cols'][1:]] for _ in t['rows'][1:]] for t in tables]
    for row in tsv.splitlines()[1:]:
        f = row.split('\t')
        if len(f) < 12:
            continue
        level, key = f[0], (f[2], f[3], f[4])
        left, top, width, height = int(f[6]), int(f[7]), int(f[8]), int(f[9])
        if level == '4':
            lines[key] = {'top': top * scale, 'bottom': (top + height) * scale, 'size': round(height * scale), 'h': height * scale}
        elif level == '5' and f[11].strip():
            word, conf, cx, cy = f[11].strip(), float(f[10]), left + width / 2, top + height / 2
            if not any(ch.isalnum() for ch in word):
                conf = -1               # specks and bits of rule lines: not a reason to doubt a cell
            for t, tc in zip(tables, cells):
                x0, y0, x1, y1 = t['box']
                if x0 <= cx <= x1 and y0 <= cy <= y1:
                    r = max(0, sum(1 for y in t['rows'][1:-1] if cy > y))
                    c = max(0, sum(1 for x in t['cols'][1:-1] if cx > x))
                    tc[r][c].append((lines[key]['top'] if key in lines else top * scale, left, word, conf,   # by Tesseract's line
                                     key, left * scale, (left + width) * scale))
                    break
            else:
                words.setdefault(key, []).append((word, conf, left * scale, (left + width) * scale))
    # a ruled "table" mostly empty, or with a column of nothing, is lines over a picture (a map's grid, a frame round a
    # logo): its words go back to their lines
    kept = []
    for t, tc in zip(tables, cells):
        filled = sum(1 for r in tc for c in r if c)
        every_column = all(any(r[ci] for r in tc) for ci in range(len(tc[0]))) if tc else False
        if filled >= 0.35 * sum(len(r) for r in tc) and every_column:
            kept.append((t, tc))
            continue
        for r in tc:
            for c in r:
                for _, _, word, conf, key, x0, x1 in c:
                    words.setdefault(key, []).append((word, conf, x0, x1))
    out = []
    for key, l in sorted(lines.items(), key=lambda kv: kv[1]['top']):
        ws = sorted(words.get(key) or [], key=lambda w: w[2])
        text = ' '.join(w[0] for w in ws).strip(' |_—–~')       # bits of erased rule lines read as characters
        if not text or set(text) <= set('|-_—–.,:;\'"`~ '):
            continue
        confs = [w[1] for w in ws if w[1] >= 0]
        out.append({'text': text, 'top': l['top'], 'bottom': l['bottom'], 'size': l['size'], 'bold': False, 'inTable': False, 'ocr': True,
                    'conf': (sum(confs) / len(confs)) if confs else 0, 'segs': _segments(ws, l['h'])})
    found = []
    for t, tc in kept:
        rows, doubtful = [], []
        for r in tc:
            if not any(r):
                continue
            row = []
            for ci, c in enumerate(r):
                # words in reading order: Tesseract's lines top to bottom, then left to right
                row.append(' '.join(x[2] for x in sorted(c)).strip(' |.,\'’‘`_~—–'))
                if any(0 <= x[3] < UNSURE for x in c):
                    doubtful.append([len(rows), ci])
            rows.append(row)
        found.append((t['box'][1] * scale, rows, doubtful))
    return out, found


def _segments(ws, height):
    """A line's words (text, conf, x0, x1) split where a gap is wider than about the line's height (a column gap, for
    tables drawn without lines: reader/aligned.py): [(x0, x1, text, lowest conf)]."""
    out = []
    for w, conf, x0, x1 in sorted((w for w in ws if any(ch.isalnum() for ch in w[0])), key=lambda w: w[2]):
        if out and x0 - out[-1][1] <= height * 0.75:
            a, _, t, c = out[-1]
            out[-1] = (a, x1, f'{t} {w}', min(c, conf) if c >= 0 and conf >= 0 else max(c, conf))
        else:
            out.append((x0, x1, w, conf))
    return out


def _language(lines, langs):
    words = [w.lower().strip('.,;:()') for l in lines for w in l['text'].split()]
    scores = {k: sum(1 for w in words if w in v) for k, v in COMMON.items() if k in langs}
    best = max(scores, key=scores.get) if scores else 'eng'
    return best if scores.get(best, 0) >= 3 else 'eng'


def ocr_pages(pdf, indexes):
    langs = installed_languages()
    todo, skipped = indexes[:MAX_PAGES], max(0, len(indexes) - MAX_PAGES)
    result = {'pages': {}, 'language': None, 'confidence': None, 'skipped': skipped, 'failed': 0, 'tables': 0}
    if not todo:
        return result
    scale = 72 / DPI
    with tempfile.TemporaryDirectory() as d:
        def image(i):
            # drawn one after another in this thread (pdfium is not thread-safe); straightened and read side by side
            path = os.path.join(d, f'p{i}.png')
            pdf.pages[i].to_image(resolution=DPI).original.convert('L').save(path)
            return path

        def read(i, path, lang):
            try:
                img = Image.open(path)
                img.load()
                tilt = _skew(img)
                if abs(tilt) >= 0.1:
                    img = img.rotate(tilt, fillcolor=255, resample=Image.BILINEAR)
                tables, h_lines, v_lines = _tables(img)
                if h_lines or v_lines:
                    img = _erase(img, h_lines, v_lines)
                img.save(path)
                return i, _page(_tesseract(path, lang), tables, scale)
            except Exception:
                return i, None
            finally:
                try:
                    os.remove(path)
                except OSError:
                    pass

        # the language from the first two pages (a cover has few words), read with every language
        results = {}
        with ThreadPoolExecutor(2) as pool:
            drawn = [(i, image(i)) for i in todo[:2]]          # drawn here: pdfium is not thread-safe
            for i, got in pool.map(lambda d: read(d[0], d[1], '+'.join(langs)), drawn):
                results[i] = got
        lang = _language([l for g in results.values() if g for l in g[0]], langs)
        result['language'] = lang
        use = lang if lang == 'eng' else f'{lang}+eng'
        with ThreadPoolExecutor(WORKERS) as pool:
            futures = []
            for i in todo[2:]:
                futures.append(pool.submit(read, i, image(i), use))
                while sum(1 for f in futures if not f.done()) > WORKERS * 2:     # few page images waiting (memory)
                    next(f for f in futures if not f.done()).result()
            for f in futures:
                i, got_i = f.result()
                results[i] = got_i
    for i, got in results.items():
        if got is None:
            result['failed'] += 1
        lines, tables = got or ([], [])
        result['pages'][i] = {'lines': lines, 'tables': tables}
        result['tables'] += len(tables)
    confs = [l['conf'] for p in result['pages'].values() for l in p['lines'] for _ in range(max(1, len(l['text']) // 20))]
    result['confidence'] = round(median(confs)) if confs else 0
    return result
