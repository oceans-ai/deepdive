"""Tables drawn without lines: columns made by spacing alone, found from where the words sit (typed pages: pdfplumber's
characters; scanned pages: the words OCR read, reader/ocr.py). Ruled tables are found from their lines elsewhere.

Each line comes split into segments where a gap wider than about a character's height separates its words (a column
gap: word spaces, even in justified text, are narrower). A table is a run of three or more rows, two or more of them with
several segments, the segments of each row falling in the same columns:

  - a row whose segments start in a later column (its first cell empty) carries on the row above (a wrapped cell);
  - columns are the stretches between blank channels running down the block; columns no row has two of (a
    right-aligned number under a left-aligned heading) are one column;
  - lists kept out: a first column of list markers only (1. 2. 3., a) b), bullets) is a list with a hanging indent;
  - prose kept out: cells of a few words each on average, no column of sentences running on in lower case, at least
    half the cells filled (not words scattered over a map), no column of lines filling its width (a paragraph
    wrapped beside a picture), and the run ends at a line across the columns or a single
    line starting in the first column (a heading, the next paragraph).

    segments(chars, size) -> [(x0, x1, text, conf)]          typed: characters of one line
    find(lines) -> [{ top, rows, doubtful, used: {line index} }]
       lines: [{ top, bottom, size, segs: [(x0, x1, text, conf)] }] in reading order (page points)
"""

import re

LIST_MARK = re.compile(r'^(\(?\d{1,2}[.)]|\(?[a-zA-Z][.)]|\(?[ivx]{1,4}[.)]|[•·▪◦‣○●■□\-–—*])$')
MAX_WORDS = 7           # average words in a cell, above which it is prose in columns, not a table
MIN_ROWS = 3            # rows with several cells (the heading row counts)
UNSURE = 85             # an OCR word below this confidence makes its cell doubtful (as in reader/ocr.py)


def segments(chars, size):
    """A typed line's characters → segments split at gaps wider than the font size."""
    gap = max(4.0, (size or 10) * 0.9)
    out, cur = [], None
    for c in sorted((c for c in chars if str(c.get('text', '')).strip()), key=lambda c: c['x0']):
        if cur and c['x0'] - cur[1] > gap:
            out.append(tuple(cur))
            cur = None
        if cur is None:
            cur = [c['x0'], c['x1'], '', -1]
        elif c['x0'] - cur[1] > (size or 10) * 0.15:
            cur[2] += ' '
        cur[1], cur[2] = max(cur[1], c['x1']), cur[2] + c['text']
    if cur:
        out.append(tuple(cur))
    return [(a, b, t.strip(), conf) for a, b, t, conf in out]


def _overlaps(seg, col, slack):
    return seg[0] < col[1] + slack and seg[1] > col[0] - slack


def _rows_of(lines):
    """Lines on the same level (OCR reads columns as separate lines) joined into rows: (line indexes, segments)."""
    rows = []
    for i, l in enumerate(lines):
        mid = (l['top'] + l['bottom']) / 2
        for r in rows[-3:]:
            if r['top'] <= mid <= r['bottom'] and not any(_overlaps(s, t, 0) for s in l['segs'] for t in r['segs']):
                r['idx'].append(i)
                r['segs'] = sorted(r['segs'] + list(l['segs']))
                r['top'], r['bottom'] = min(r['top'], l['top']), max(r['bottom'], l['bottom'])
                break
        else:
            rows.append({'idx': [i], 'segs': sorted(l['segs']), 'top': l['top'], 'bottom': l['bottom'], 'size': l['size'] or 10})
    return rows


def _table(block, slack):
    """A run of rows → (rows of cells, doubtful cells) or None when it isn't a table."""
    # columns: the stretches the rows' segments cover, between blank channels running down the whole block
    spans = sorted([s[0], s[1]] for r in block for s in r['segs'])
    cols = []
    for x0, x1 in spans:
        if cols and x0 <= cols[-1][1] + slack:
            cols[-1][1] = max(cols[-1][1], x1)
        else:
            cols.append([x0, x1])

    def col_of(s):
        mid = (s[0] + s[1]) / 2
        return min(range(len(cols)), key=lambda i: 0 if cols[i][0] <= mid <= cols[i][1] else min(abs(mid - cols[i][0]), abs(mid - cols[i][1])))
    # columns no row has two of are one column (numbers aligned right under a heading aligned left)
    merged = True
    while merged and len(cols) > 1:
        merged = False
        for i in range(len(cols) - 1):
            if not any({i, i + 1} <= {col_of(s) for s in r['segs']} for r in block):
                cols[i] = [cols[i][0], max(cols[i][1], cols[i + 1][1])]
                del cols[i + 1]
                merged = True
                break
    if len(cols) < 2:
        return None
    rows, doubtful, words, cells = [], [], 0, 0
    widths = {}                         # column → widths of its lines' text
    for r in block:
        got = {}
        for s in r['segs']:
            got.setdefault(col_of(s), []).append(s)
        for ci, ss in got.items():
            widths.setdefault(ci, []).append((max(x[1] for x in ss) - min(x[0] for x in ss), sum(len(x[2].split()) for x in ss)))
        if rows and 0 not in got:       # its first cell empty: a wrapped cell of the row above
            row = rows[-1]
        else:
            row = [''] * len(cols)
            rows.append(row)
        for ci, ss in got.items():
            text = ' '.join(x[2] for x in sorted(ss))
            row[ci] = (row[ci] + ' ' + text).strip()
            if any(0 <= x[3] < UNSURE for x in ss) and [len(rows) - 1, ci] not in doubtful:
                doubtful.append([len(rows) - 1, ci])
    full = [r for r in rows if sum(1 for c in r if c) >= 2]
    if len(full) < MIN_ROWS:
        return None
    firsts = [r[0] for r in rows if r[0]]
    if firsts and all(LIST_MARK.match(c) for c in firsts):
        return None                     # a numbered or bulleted list with a hanging indent, not a table
    for r in rows:
        for c in r:
            if c:
                words, cells = words + len(c.split()), cells + 1
    if words / max(1, cells) > MAX_WORDS:
        return None
    if cells < 0.5 * len(rows) * len(cols):
        return None                     # mostly empty: words scattered over a picture or a map, not a table
    for ci in range(len(cols)):
        col = [r[ci] for r in rows if r[ci]]
        if len(col) >= 3 and sum(len(c.split()) for c in col) / len(col) >= 4 \
                and sum(1 for c in col[1:] if c[:1].islower()) >= len(col[1:]) / 2:
            return None                 # sentences running on from cell to cell: prose set in columns
    for ci, ws in widths.items():
        width = cols[ci][1] - cols[ci][0]
        full_lines = sum(1 for w, n in ws if n >= 4 and w >= 0.85 * width)
        if full_lines >= 3 and full_lines >= 0.6 * len(ws):
            return None                 # line after line filling the column: a paragraph wrapped beside something
    return rows, doubtful


def find(lines):
    rows = _rows_of(lines)
    out, i = [], 0
    while i < len(rows):
        if len(rows[i]['segs']) < 2:
            i += 1
            continue
        block, j = [rows[i]], i + 1
        first_x = rows[i]['segs'][0][0]
        while j < len(rows):
            r, prev = rows[j], block[-1]
            size = prev['size']
            if r['top'] - prev['bottom'] > size * 2.2:
                break                   # a gap: the table has ended
            if len(r['segs']) == 1 and r['segs'][0][0] <= first_x + size:
                break                   # one line from the left margin: a heading or the next paragraph
            block.append(r)
            j += 1
        best = None
        # the longest run from the top that is a table (a last row of prose falls off)
        for end in range(len(block), MIN_ROWS - 1, -1):
            t = _table(block[:end], slack=block[0]['size'] * 0.3)
            if t:
                best = (end, t)
                break
        if best:
            end, (cells, doubtful) = best
            used = {k for r in block[:end] for k in r['idx']}
            out.append({'top': block[0]['top'], 'rows': cells, 'doubtful': doubtful, 'used': used})
            i += end
        else:
            i += 1
    return out
