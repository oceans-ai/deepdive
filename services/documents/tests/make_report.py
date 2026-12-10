"""Made-up old inspection reports (invented for the tests, report import), as PDF and Word:

  ut-report.pdf / ut-report.docx    a thickness survey: the vessel and date in the running header, a company logo on
                                    every page, a readings table across two pages
  findings-report.pdf               a visual inspection: three findings, each with a photograph (its caption under it),
                                    severity and action; a general view on the first page; its conclusions and
                                    recommendations, and a remark

    python make_report.py <out dir>
"""
import io
import os
import sys

ASSET, TAG, DATE, NO = 'Separator V-101', 'V-101', '14 March 2019', 'NWE-UT-2019-031'
READINGS = [('CML-01', 'Shell, north, 1.0 m', '12.0', '11.4'), ('CML-02', 'Shell, east, 1.0 m', '12.0', '11.6'),
            ('CML-03', 'Shell, south, 1.0 m', '12.0', '10.9'), ('CML-04', 'Shell, west, 1.0 m', '12.0', '11.5'),
            ('CML-05', 'Bottom head, centre', '14.0', '13.2'), ('CML-06', 'Bottom head, knuckle', '14.0', '12.8'),
            ('CML-07', 'Top head, centre', '14.0', '13.7'), ('CML-08', 'Nozzle N1, 6 in', '7.1', '6.2'),
            ('CML-09', 'Nozzle N2, 4 in', '6.0', '5.8'), ('CML-10', 'Shell, north, 2.5 m', '12.0', '11.7')] + \
           [(f'CML-{i:02d}', f'Shell, band {i - 10}, 3.5 m', '12.0', f'{11.0 + (i % 5) / 10:.1f}') for i in range(11, 41)]
FINDINGS = [('F-1', 'Coating breakdown with surface rust on the bottom head, about 300 x 200 mm', 'Medium', 'Repaint within 12 months', (150, 90, 60)),
            ('F-2', 'Pitting at nozzle N1 weld, deepest pit 1.2 mm', 'High', 'UT the nozzle and assess within 3 months', (110, 70, 50)),
            ('F-3', 'Missing bolt on the platform handrail clamp', 'Low', 'Replace at next maintenance', (90, 100, 110))]

CAPTIONS = {'F-1': 'Bottom head, south side', 'F-2': 'Nozzle N1 from below', 'F-3': 'Platform handrail at the ladder'}
CONCLUSIONS = ['The vessel is in fair condition for its age.', 'Re-inspect the bottom head coating at the next outage.']


def logo():
    from PIL import Image, ImageDraw
    im = Image.new('RGB', (120, 40), (60, 40, 120))
    ImageDraw.Draw(im).text((10, 12), 'NWE', fill=(255, 255, 255))
    return im


def photo(colour, label):
    from PIL import Image, ImageDraw
    im = Image.new('RGB', (480, 320), colour)
    d = ImageDraw.Draw(im)
    for k in range(0, 480, 40):
        d.line([(k, 0), (k + 120, 320)], fill=tuple(min(255, c + 40) for c in colour), width=6)
    d.text((16, 16), label, fill=(255, 255, 255))
    return im


def _png(im):
    b = io.BytesIO()
    im.save(b, 'PNG')
    b.seek(0)
    return b


def make_ut_pdf(path):
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.lib.utils import ImageReader
    from reportlab.platypus import PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
    st = getSampleStyleSheet()
    lg = ImageReader(_png(logo()))

    def furniture(c, doc):
        c.saveState()
        c.drawImage(lg, 40, A4[1] - 60, width=60, height=20)
        c.setFont('Helvetica', 8)
        c.drawString(110, A4[1] - 50, f'Northwind Engineering · Report {NO} · {ASSET} · Surveyed {DATE}')
        c.drawString(40, 30, 'Northwind Engineering Ltd, confidential')
        c.drawRightString(A4[0] - 40, 30, f'Page {doc.page}')
        c.restoreState()
    rows = [['CML', 'Location', 'Nominal (mm)', 'Measured (mm)']] + [list(r) for r in READINGS]
    t = Table(rows, repeatRows=1)
    t.setStyle(TableStyle([('GRID', (0, 0), (-1, -1), 0.5, (0, 0, 0)), ('FONTSIZE', (0, 0), (-1, -1), 8)]))
    story = [Paragraph('Ultrasonic thickness survey', st['Title']),
             Paragraph(f'Asset: {ASSET} (tag {TAG}). Method: UT, single-element probe 5 MHz, calibrated on a step block. '
                       'Minimum allowed thickness for the shell: 9.5 mm.', st['Normal']), Spacer(1, 12),
             Paragraph('Summary: all readings above the minimum allowed thickness. Lowest reading CML-08 at nozzle N1.', st['Normal']),
             PageBreak(), Paragraph('Readings', st['Heading2']), t]
    SimpleDocTemplate(path, pagesize=A4, topMargin=80, bottomMargin=60).build(story, onFirstPage=furniture, onLaterPages=furniture)


def make_ut_docx(path):
    import docx
    from docx.shared import Mm
    d = docx.Document()
    sec = d.sections[0]
    sec.header.paragraphs[0].text = f'Northwind Engineering · Report {NO} · {ASSET} · Surveyed {DATE}'
    sec.footer.paragraphs[0].text = 'Northwind Engineering Ltd, confidential'
    d.add_heading('Ultrasonic thickness survey', 0)
    d.add_paragraph(f'Asset: {ASSET} (tag {TAG}). Method: UT, single-element probe 5 MHz. Minimum allowed thickness for the shell: 9.5 mm.')
    d.add_picture(_png(photo((120, 120, 130), 'V-101 general view')), width=Mm(90))
    d.add_page_break()
    d.add_heading('Readings', 1)
    t = d.add_table(rows=1, cols=4)
    t.style = 'Table Grid'
    for c, h in zip(t.rows[0].cells, ['CML', 'Location', 'Nominal (mm)', 'Measured (mm)']):
        c.text = h
    for r in READINGS:
        for c, v in zip(t.add_row().cells, r):
            c.text = v
    d.save(path)


def make_findings_pdf(path):
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.lib.utils import ImageReader
    from reportlab.platypus import Image, PageBreak, Paragraph, SimpleDocTemplate, Spacer
    st = getSampleStyleSheet()
    lg = ImageReader(_png(logo()))

    def furniture(c, doc):
        c.saveState()
        c.drawImage(lg, 40, A4[1] - 60, width=60, height=20)
        c.setFont('Helvetica', 8)
        c.drawString(110, A4[1] - 50, f'Northwind Engineering · Visual inspection · {ASSET} · {DATE}')
        c.drawRightString(A4[0] - 40, 30, f'Page {doc.page}')
        c.restoreState()
    # a general view on the first page, its caption under it (no finding: kept as the photograph's caption if wanted)
    story = [Paragraph('Visual inspection report', st['Title']),
             Paragraph(f'Asset: {ASSET} (tag {TAG}). External visual inspection from the ground and the platforms.', st['Normal']), Spacer(1, 8),
             Image(_png(photo((120, 120, 130), 'general view')), width=240, height=160), Paragraph(f'General view of {ASSET} from the east', st['Normal'])]
    for no, text, sev, action, colour in FINDINGS:
        # each photograph with a plain caption under it (no "Photo No." log)
        story += [PageBreak(), Paragraph(f'Finding {no}', st['Heading2']), Paragraph(text, st['Normal']),
                  Paragraph(f'Severity: {sev}. Recommended action: {action}.', st['Normal']), Spacer(1, 8),
                  Image(_png(photo(colour, f'{no} photo')), width=240, height=160), Paragraph(CAPTIONS[no], st['Normal'])]
        if no == 'F-3':      # a defect the report mentions only in passing: found when the reviewer asks for it
            story += [Spacer(1, 8), Paragraph('Note: paint flaking on the stair stringer next to the platform.', st['Normal'])]
    # what the report says besides its findings: its conclusions and recommendations, and a remark
    story += [Spacer(1, 14), Paragraph('5. Conclusions and recommendations', st['Heading2'])]
    story += [Paragraph(f'- {t}', st['Normal']) for t in CONCLUSIONS]
    story += [Paragraph('6. Limitations', st['Heading2']), Paragraph('Remarks: access to the top platform was restricted by scaffolding.', st['Normal'])]
    SimpleDocTemplate(path, pagesize=A4, topMargin=80, bottomMargin=60).build(story, onFirstPage=furniture, onLaterPages=furniture)


if __name__ == '__main__':
    out = sys.argv[1] if len(sys.argv) > 1 else '.'
    os.makedirs(out, exist_ok=True)
    make_ut_pdf(os.path.join(out, 'ut-report.pdf'))
    make_ut_docx(os.path.join(out, 'ut-report.docx'))
    make_findings_pdf(os.path.join(out, 'findings-report.pdf'))
    print('written', out)
