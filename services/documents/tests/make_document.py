"""A made-up blade inspection procedure (an organisation's own, invented for the tests), as a PDF and a Word file:
a cover, a contents page, a header and footer on every page, numbered clauses to three levels, a severity table, an
annex, and numbered list items and values that are not clauses.

    python make_document.py <out dir>      writes procedure.pdf and procedure.docx
"""
import os
import sys

TITLE = 'Example Wind Services: Blade inspection procedure'
CODE = 'EWS-PR-014 rev 2'

CLAUSES = [
    ('1', 'Scope', ['This procedure sets out how rotor blades are inspected from drone photographs and how defects are categorised.',
                    'It applies to every blade inspection Example Wind Services carries out.']),
    ('2', 'References', ['EWS-QM-001 Quality manual.', 'The client\'s specification, when there is one.',
                         'ISO 12944-9 and IEC 61400-23, where the client asks for them.']),
    ('3', 'Terms', ['Root: the end of the blade at the hub. Tip: the free end.']),
    ('4', 'Defect categories', ['Each defect is given one category from 1 (cosmetic) to 5 (stop the turbine).']),
    ('4.1', 'Leading edge erosion', ['Loss of coating or laminate on the leading edge.',
                                     '1 m from the tip is where it is usually first seen.',
                                     'Record its length along the blade and its depth.']),
    ('4.2', 'Cracks', ['A crack in the laminate or the bond lines. Record its length and orientation.',
                       '2. Transverse cracks near the root are always category 4 or above.']),
    ('4.3', 'Lightning damage', ['Burn marks or holes at or near a receptor. Record the receptor and whether the tip is open.']),
    ('4.4', 'Severity', ['The category of a defect is set by the table below.']),
    ('4.5', 'Acceptance limits', ['A defect beyond the limit below is repaired; one beyond the warning is watched.',
                                  'The area of a lightning burn shall not exceed 400 mm².']),
    ('5', 'Measurements', ['Every defect is measured on the photograph scaled from the blade\'s known chord.']),
    ('5.1', 'Length', ['In millimetres, along the longest direction.']),
    ('5.2', 'Distance from the root', ['In metres, along the pitch axis.']),
    ('6', 'Reporting', ['The report shall include:']),
    ('6.1', 'Contents of the report', ['a) the turbine, the date and the inspector;', 'b) each defect with its category, blade, side and distance from the root;',
                                        'c) a photograph of every defect of category 3 or above;', 'd) the recommended action and its urgency.']),
]
SEVERITY = [['Category', 'Description', 'Action'],
            ['1', 'Cosmetic: coating only', 'No action'],
            ['2', 'Minor: coating damaged, laminate intact', 'Monitor at next inspection'],
            ['3', 'Significant: laminate exposed', 'Repair within 12 months'],
            ['4', 'Serious: laminate damaged', 'Repair within 3 months'],
            ['5', 'Critical: structural damage', 'Stop the turbine']]
LIMITS = [['Measurement', 'Warning', 'Limit'],
          ['Depth (mm)', '1', '2'],
          ['Length (mm)', '100', '300']]
ANNEX = ('Annex A', 'Example of a defect record', ['Blade B, leading edge, 23.0 m from the root, category 3.'])


def make_pdf(path, ruled=True):
    """ruled=False: its tables drawn without lines (columns by spacing only), the way many procedures lay them out: a
    description wrapping onto a second line, numbers right-aligned under their headings."""
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.platypus import PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table

    ss = getSampleStyleSheet()

    def furniture(c, doc):
        c.saveState()
        c.setFont('Helvetica', 8)
        c.drawString(56, A4[1] - 36, f'{CODE}  {TITLE}')
        c.drawString(56, 30, '© Example Wind Services. Made up for testing.')
        c.drawRightString(A4[0] - 56, 30, f'Page {doc.page}')
        c.restoreState()

    story = [Paragraph(TITLE, ss['Title']), Paragraph(CODE, ss['Normal']), Paragraph('Written to follow DNV-ST-0376.', ss['Normal']), PageBreak(),
             Paragraph('Contents', ss['Heading1'])]
    for n, t, _ in CLAUSES:
        story.append(Paragraph(f'{n} {t} ........................ {3 + int(n.split(".")[0]) // 3}', ss['Normal']))
    story.append(Paragraph('Annex A Example of a defect record ........................ 6', ss['Normal']))
    story.append(PageBreak())
    for n, t, paras in CLAUSES:
        story.append(Paragraph(f'{n} {t}', ss['Heading1'] if '.' not in n else ss['Heading2']))
        for p in paras:
            story.append(Paragraph(p, ss['Normal']))
        if n in ('4.4', '4.5'):
            story.append(Spacer(1, 6))
            if ruled:
                tb = Table(SEVERITY if n == '4.4' else LIMITS)
                tb.setStyle([('GRID', (0, 0), (-1, -1), 0.5, (0, 0, 0))])
            elif n == '4.4':
                rows = [r[:] for r in SEVERITY]
                rows[5][1] = Paragraph('Critical: structural damage to the spar cap or the shear web', ss['Normal'])
                tb = Table(rows, colWidths=[70, 190, 170])
                tb.setStyle([('VALIGN', (0, 0), (-1, -1), 'TOP'), ('FONTNAME', (0, 0), (-1, 0), 'Helvetica-Bold')])
            else:
                tb = Table(LIMITS, colWidths=[110, 70, 70])
                tb.setStyle([('ALIGN', (1, 1), (-1, -1), 'RIGHT'), ('FONTNAME', (0, 0), (-1, 0), 'Helvetica-Bold')])
            story.append(tb)
        if n in ('3', '5'):
            story.append(PageBreak())
    story.append(PageBreak())
    story.append(Paragraph(f'{ANNEX[0]} {ANNEX[1]}', ss['Heading1']))
    for p in ANNEX[2]:
        story.append(Paragraph(p, ss['Normal']))
    SimpleDocTemplate(path, pagesize=A4, title=TITLE).build(story, onFirstPage=furniture, onLaterPages=furniture)


def make_docx(path, tabbed=False):
    """tabbed=True: its tables set out with tabs in plain paragraphs (no Word table), as many procedures are typed."""
    import docx
    d = docx.Document()
    d.core_properties.title = TITLE
    d.add_paragraph(TITLE, style='Title')
    d.add_paragraph(CODE)
    for n, t, paras in CLAUSES:
        d.add_paragraph(f'{n} {t}', style='Heading 1' if '.' not in n else 'Heading 2')
        for p in paras:
            d.add_paragraph(p)
        if n in ('4.4', '4.5'):
            rows = SEVERITY if n == '4.4' else LIMITS
            if tabbed:
                for row in rows:
                    d.add_paragraph('\t'.join(row) if n == '4.4' else '\t\t'.join(row))
                continue
            tb = d.add_table(rows=len(rows), cols=3)
            for i, row in enumerate(rows):
                for j, v in enumerate(row):
                    tb.cell(i, j).text = v
    d.add_paragraph(f'{ANNEX[0]} {ANNEX[1]}', style='Heading 1')
    for p in ANNEX[2]:
        d.add_paragraph(p)
    d.save(path)


# A made-up document that looks like a published standard (a fictitious number; nothing of any real standard's text):
# its number in every page's header, a publisher's copyright line in the footer, a licence watermark on the cover.
FAKE_NO = 'ISO 99999-1:2024(E)'
FAKE_CLAUSES = [('1', 'Scope', ['This made-up document is for testing only.']),
                ('2', 'Terms', ['Made-up terms.']),
                ('3', 'Requirements', ['Made-up requirements.'])]


def make_published_pdf(path):
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.platypus import PageBreak, Paragraph, SimpleDocTemplate

    ss = getSampleStyleSheet()

    def furniture(c, doc):
        c.saveState()
        c.setFont('Helvetica', 8)
        c.drawString(56, A4[1] - 36, FAKE_NO)
        c.drawString(56, 30, '© ISO 2024 – All rights reserved')
        c.drawRightString(A4[0] - 56, 30, str(doc.page))
        c.restoreState()
    story = [Paragraph('Made-up standard for tests', ss['Title']),
             Paragraph('Licensed to Example Wind Services. Single user licence only, copying and networking prohibited.', ss['Normal']), PageBreak()]
    for n, t, paras in FAKE_CLAUSES:
        story.append(Paragraph(f'{n} {t}', ss['Heading1']))
        for p in paras:
            story.append(Paragraph(p, ss['Normal']))
        story.append(PageBreak())
    SimpleDocTemplate(path, pagesize=A4).build(story, onFirstPage=furniture, onLaterPages=furniture)


def make_licensed_docx(path):
    """A Word file with only a licence watermark in its header (a client's specification that is really a bought copy)."""
    import docx
    d = docx.Document()
    d.sections[0].header.paragraphs[0].text = 'Licensed to Example Wind Services – single-user licence – not for resale'
    for n, t, paras in FAKE_CLAUSES:
        d.add_paragraph(f'{n} {t}', style='Heading 1')
        for p in paras:
            d.add_paragraph(p)
    d.save(path)


def make_scanned(source_pdf, path, dpi=200, tilt=0.6):
    """A scan of a PDF: each page drawn as a greyscale image, tilted a little and speckled like a photocopy, then saved
    as an image-only PDF (no text layer: read by OCR). Needs pypdfium2 and Pillow."""
    import random
    import pypdfium2
    from PIL import ImageFilter
    rnd = random.Random(14)
    doc, pages = pypdfium2.PdfDocument(source_pdf), []
    for i in range(len(doc)):
        img = doc[i].render(scale=dpi / 72).to_pil().convert('L')
        img = img.rotate(tilt if i % 2 else -tilt, fillcolor=255, expand=False)
        px = img.load()
        for _ in range(img.size[0] * img.size[1] // 4000):
            px[rnd.randrange(img.size[0]), rnd.randrange(img.size[1])] = rnd.choice((0, 90))
        pages.append(img.filter(ImageFilter.GaussianBlur(0.4)))
    pages[0].save(path, save_all=True, append_images=pages[1:], resolution=dpi)


if __name__ == '__main__':
    out = sys.argv[1] if len(sys.argv) > 1 else '.'
    os.makedirs(out, exist_ok=True)
    make_pdf(os.path.join(out, 'procedure.pdf'))
    make_docx(os.path.join(out, 'procedure.docx'))
    make_published_pdf(os.path.join(out, 'published.pdf'))
    make_licensed_docx(os.path.join(out, 'licensed.docx'))
    print('written', out)
