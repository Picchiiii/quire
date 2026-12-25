# Judges the engine's output with other people's PDF libraries.
import fitz, sys, os, io, numpy as np
from pypdf import PdfReader
from PIL import Image
fix, out = sys.argv[1:3]; F = lambda n: os.path.join(fix, n); O = lambda n: os.path.join(out, n)
bad = 0
def ok(n, c, x=''):
    global bad; bad += not c; print(('ok   ' if c else 'FAIL ') + n, x)
def T(n):
    def w(f):
        try: f()
        except Exception as e: ok(n, False, repr(e))
    return w
src = fitz.open(F('doc.pdf')); tab = fitz.open(F('table.pdf'))
px = lambda p, m=1.5: np.frombuffer((x := p.get_pixmap(matrix=fitz.Matrix(m, m), alpha=False)).samples, np.uint8).reshape(x.h, x.w, 3).astype(int)
same = lambda a, b, tol=12: (x := px(a)).shape == (y := px(b)).shape and np.abs(x - y).mean() < tol / 10
for n in sorted(os.listdir(out)):
    if n.endswith('.pdf') and n != 'protect.pdf':
        try: PdfReader(O(n), strict=True).pages[0].extract_text()
        except Exception as e: ok('strict parse ' + n, False, repr(e))
@T('merge')
def _():
    d = fitz.open(O('merge.pdf')); ok('merge pages', len(d) == 8); ok('merge looks same', all(same(d[i + 1], src[i]) for i in range(6)) and same(d[0], tab[0]))
    ok('merge toc', [t[1] for t in d.get_toc()][:3] == ['T', 'D', 'Chapter 1'] and d.get_toc()[2][2] == 2, d.get_toc()[:3])
    l = d[1].get_links(); ok('merge links', any(x.get('page') == 5 for x in l) and any(x.get('uri') == 'https://example.com' for x in l), l); ok('merge form look', len(list(d[7].widgets() or [])) in (0, 3))
    ok('image bytes untouched', open(F('photo.jpg'), 'rb').read() == d.extract_image(d[1].get_images()[0][0])['image'])
@T('order')
def _():
    d = fitz.open(O('order.pdf')); ok('order', len(d) == 5 and [p.rotation for p in d] == [0, 90, 0, 180, 0], [p.rotation for p in d]); ok('order text', 'Chapter 6' in d[0].get_text() and 'Chapter 1' in d[4].get_text() and same(d[4], src[0]))
@T('graft')
def _():
    d = fitz.open(O('graft.pdf')); ok('graft pages', len(d) == 7); l = d[2].get_links(); ok('graft link', any(f'[{d[3].xref} 0 R/Fit]' in d.xref_object(x['xref'], compressed=True) for x in l) and any(x.get('uri') for x in l), l); ok('graft highlight', len(list(d[3].annots())) == 1 and same(d[3], src[4]))
@T('compress')
def _():
    s0 = os.path.getsize(F('doc.pdf')); z = {n: os.path.getsize(O(n + '.pdf')) for n in ['lossless', 'balanced', 'small', 'target']}; ok('compress sizes', s0 >= z['lossless'] > z['balanced'] > z['small'] and z['target'] <= 150000, (s0, z))
    ok('lossless identical pixels', all((px(a) == px(b)).all() for a, b in zip(fitz.open(O('lossless.pdf')), src))); ok('balanced looks same', all(same(a, b, 30) for a, b in zip(fitz.open(O('balanced.pdf')), src))); ok('compress keeps text', fitz.open(O('small.pdf'))[0].get_text() == src[0].get_text())
@T('edit')
def _():
    d = fitz.open(O('edit.pdf')); t = d[0].get_text(); ok('edit text real', 'Added “text” é' in t and 'Chapter 1' not in t and 'quick brown' in t)
    for i in (0, 3, 4):
        r = d[i].search_for('Added'); a = px(d[i], 1); ok(f'edit placed p{i}', len(r) == 1 and abs((r[0] * d[i].rotation_matrix).x0 - 100) < 2 and (np.abs(a[19:21, 405:445] - [0, 153, 0]).max() < 60), r)
@T('redact')
def _():
    raw = fitz.open(O('redact.pdf')); t = ''.join(p.get_text() for p in raw); ok('redact text gone', not any(s in t for s in ['example.com or', 'ravi', '98765', 'ABCDE1234F']) and 'quick brown' in t); im = raw[0].get_images(); ok('redact image pixels', not im or raw.extract_image(im[0][0])['image'] != open(F('photo.jpg'), 'rb').read()); ok('redact image box black', px(raw[0], 1)[500, 100].max() < 10 and px(raw[0], 1)[500, 300].max() > 30)
@T('security')
def _():
    d = fitz.open(O('protect.pdf')); ok('protect', d.needs_pass and not d.authenticate('no') and d.authenticate('p,w 1') and not d.permissions & fitz.PDF_PERM_COPY and d.permissions & fitz.PDF_PERM_PRINT, d.metadata['encryption']); ok('unlock', not fitz.open(O('unlock.pdf')).needs_pass and not fitz.open(O('unlock.pdf')).metadata['encryption']); m = fitz.open(O('lockedmerge.pdf')); ok('merged file opens without a password', not m.needs_pass)
    ok('repair', len(fitz.open(O('repair.pdf'))) == 6 and not fitz.open(O('repair.pdf')).is_repaired); ok('meta', fitz.open(O('meta.pdf')).metadata['title'] == 'नया'); ok('clean', b'Secret' not in open(O('clean.pdf'), 'rb').read() and not fitz.open(O('clean.pdf')).metadata['author'])
@T('geometry')
def _():
    d = fitz.open(O('crop.pdf')); ok('crop', all(abs(d[i].rect.width - src[i].rect.width * .8) < 1 and abs(d[i].rect.height - src[i].rect.height * .5) < 1 for i in (0, 3, 4)), [d[i].rect for i in (0, 3, 4)]); a, b = px(d[3]), px(src[3]); y, x = round(b.shape[0] * .2), round(b.shape[1] * .1); ok('crop right place (rotated)', np.abs(a[5:-5, 5:-5] - b[y:y + a.shape[0], x:x + a.shape[1]][5:-5, 5:-5]).mean() < 12)
    n = fitz.open(O('nup.pdf')); ok('nup', len(n) == 3 and 'Chapter 1' in n[0].get_text() and 'Chapter 2' in n[0].get_text() and n[0].rect.width > n[0].rect.height); ok('nup4', len(fitz.open(O('nup4.pdf'))) == 2); k = fitz.open(O('booklet.pdf')); ok('booklet', len(k) == 4 and 'Chapter 1' in k[0].get_text() and 'Chapter 2' in k[1].get_text(), [x.get_text().count('Chapter') for x in k])
    r = fitz.open(O('resize.pdf')); ok('resize', all({round(p.rect.width), round(p.rect.height)} == {420, 595} for p in r)); n[1].get_pixmap(dpi=70).save(O('_nup.png')); r[3].get_pixmap(dpi=70).save(O('_resize3.png'))
@T('gray')
def _():
    d = fitz.open(O('gray.pdf')); a = px(d[0]); ok('gray', np.abs(a[..., 0] - a[..., 2]).max() < 4 and 'quick brown' in d[0].get_text() and len(d) == 6)
@T('images')
def _():
    i = Image.open(O('p.jpg')); ok('image limit', os.path.getsize(O('p.jpg')) <= 2 * 1048576, i.size); ok('pulled original', open(O('pulled.jpg'), 'rb').read() == open(F('photo.jpg'), 'rb').read()); d = fitz.open(O('images.pdf')); ok('jpeg passthrough', d.extract_image(d[0].get_images()[0][0])['image'] == open(F('photo.jpg'), 'rb').read())
    a = px(d[1]); ok('exif upright', d[1].rect.height > d[1].rect.width and a[20, -20, 0] > 200 and a[20, -20, 1] < 90 and a[20, 20, 1] > 200, a[20, -20]); ok('webp', len(d) == 4 and px(d[3])[20, 20, 0] > 240)
@T('forms')
def _():
    w = list(fitz.open(O('fill.pdf'))[0].widgets()); ok('fill', [x.field_value for x in w][0::2] == ['Hello Quire', 'Green'] and w[1].field_value not in ('Off', False), [x.field_value for x in w]); f = fitz.open(O('fillflat.pdf')); ok('fill flat', not list(f[0].widgets()) and 'Hello Quire' in f[0].get_text(), f[0].get_text())
@T('ocr')
def _():
    d = fitz.open(O('ocr.pdf')); t = d[0].get_text(); ok('ocr text', 'quick brown fox' in t and 'Chapter 1' in t, t[:60]); ok('ocr looks identical', (px(d[0]) == px(fitz.open(F('scan.pdf'))[0])).all()); a, b = d[0].search_for('Chapter')[0], src[0].search_for('Chapter')[0]; ok('ocr aligned', abs(a.x0 - b.x0) < 4 and abs(a.x1 - b.x1) < 6 and abs(a.y1 - b.y1) < 8, (a, b))
@T('office')
def _():
    import docx, openpyxl, pptx
    w = docx.Document(O('o.docx')); ok('docx', any('Chapter 1 heading' in p.text for p in w.paragraphs) and len(w.inline_shapes) == 2); x = [[c.value for c in r] for r in openpyxl.load_workbook(O('o.xlsx')).active.rows]; ok('xlsx', x == [['Item', 'Qty', 'Price'], ['Paper ream', 12, 1250.5], ['Ink', 3, 899], ['Stapler', '007', -45.5]], x)
    p = pptx.Presentation(O('o.pptx')); ok('pptx', len(p.slides) == 6 and any('Chapter 1' in s.text_frame.text for s in p.slides[0].shapes if s.has_text_frame)); m = open(O('o.md'), encoding='utf8').read(); ok('md', m.startswith('# Chapter 1') or m.startswith('## Chapter 1'), m[:40])
@T('cards')
def _(): d = fitz.open(O('cards.pdf')); r = [i['bbox'] for i in d[0].get_image_info()]; ok('cards', len(d) == 2 and len(r) == 2 and all(abs(max((x[2] - x[0]) / 242.65, (x[3] - x[1]) / 153.07) - 1) < .01 for x in r) and r[0][3] < r[1][1], r)
@T('bookmarks')
def _(): ok('toc', [t[:3] for t in fitz.open(O('toc.pdf')).get_toc()] == [[1, 'One', 1], [2, 'अध्याय', 2], [3, 'Deep', 3], [1, 'Two', 6]])
@T('notes')
def _():
    d = fitz.open(O('notes.pdf'))
    for i in (0, 3, 4):
        pg = d[i]; a = [x for x in pg.annots() if x.type[1] != 'Highlight' or x.info['content']]; ok(f'notes p{i}', [x.type[1] for x in a] == ['Highlight', 'Underline', 'Text'] and a[0].info['content'] == 'why?' and a[2].info['content'] == 'नोट'); hl = a[0].rect * d[i].rotation_matrix; ok(f'note placed p{i}', abs(hl.x0 - 72) < 6 and abs(hl.y0 - 120) < 6, hl)
    ok('notes on top only', d[1].get_text() == src[1].get_text()); e = fitz.open(O('notes2.pdf')); ok('notes edited', not any(x.type[1] == 'Underline' for p in e for x in p.annots()) and all(x.info['content'].endswith('!') for p in e for x in p.annots())); d[0].get_pixmap(dpi=70).save(O('_notes.png'))
@T('form builder')
def _():
    d = fitz.open(O('built.pdf')); w = list(d[0].widgets()); ok('built', [x.field_type_string for x in w] == ['Text', 'Text', 'CheckBox', 'ComboBox'] and w[0].field_flags & 2 and w[3].choice_values == ['Red', 'Green'], [x.field_type_string for x in w]); p3 = d[3]; w3 = list(p3.widgets()); r = w3[0].rect * p3.rotation_matrix; ok('built on rotated page', abs(r.x0 - 100) < 1 and abs(r.y0 - 640) < 1 and w3[0].field_name == 'text 2', r)
    f = fitz.open(O('builtfill.pdf')); ok('built and filled', [x.field_value for x in f[3].widgets()] == ['Asha', 'two\nlines', 'Yes', 'Green'], [x.field_value for x in f[3].widgets()]); f[0].get_pixmap(dpi=80).save(O('_form0.png')); f[3].get_pixmap(dpi=80).save(O('_form3.png')); ok('names kept apart', sorted(x.field_name for x in fitz.open(O('formmore.pdf'))[0].widgets()) == ['f0', 'f0 2', 'f1', 'f2'])
@T('signatures')
def _():
    from pyhanko.pdf_utils.reader import PdfFileReader; from pyhanko.sign.validation import validate_pdf_signature; from pyhanko.sign import SimpleSigner; import logging; logging.disable(50)
    for n, k in [('signed', 1), ('signed2', 2), ('signedbroken', 1)]:
        with open(O(n + '.pdf'), 'rb') as fh:
            sg = PdfFileReader(fh, strict=False).embedded_signatures; st = [validate_pdf_signature(s) for s in sg]; ok(n, len(st) == k and all(s.intact and s.valid for s in st), [(s.intact, s.valid, str(s.coverage), s.signing_cert.subject.native.get('common_name')) for s in st])
    b = bytearray(open(O('signed.pdf'), 'rb').read()); ok('signing only appends', b.startswith(open(F('doc.pdf'), 'rb').read())); i = b.find(b'stream') + 40; b[i] ^= 1; s = PdfFileReader(io.BytesIO(bytes(b)), strict=False).embedded_signatures[0]; ok('tampering shows', not validate_pdf_signature(s).intact); fitz.open(O('signed.pdf'))[0].get_pixmap(dpi=80).save(O('_signed.png')); fitz.open(O('signed2.pdf'))[3].get_pixmap(dpi=80).save(O('_signed3.png'))
    ok('p12 opens elsewhere', SimpleSigner.load_pkcs12(O('me.p12'), passphrase=b'pw 1') is not None)
@T('PDF/A')
def _():
    names = ['doc', 'form', 'table', 'scan', 'hard', 'ocr']
    for n in names:
        a, b = fitz.open(O(f'a.{n}.pdf')), fitz.open(O('ocr.pdf') if n == 'ocr' else F(n + '.pdf')); ok(f'pdfa looks same {n}', len(a) == len(b) and all(same(x, y, 20) for x, y in zip(a, b)), [round(float(np.abs(px(x) - px(y)).mean()), 2) if px(x).shape == px(y).shape else (px(x).shape, px(y).shape) for x, y in zip(a, b)]); ok(f'pdfa text {n}', ''.join(''.join(p.get_text().split()) for p in a) == ''.join(''.join(p.get_text().split()) for p in b))
    a = fitz.open(O('a.doc.pdf')); ok('pdfa extras', len(a.get_toc()) == 6 and len(a[0].get_links()) == 2 and a.metadata['title'] == 'Test', (a[0].get_links(), a.metadata['title']))
    v = os.environ.get('VERAPDF')
    if not v: return print('skip  no VERAPDF set, PDF/A not validated')
    import subprocess, re
    r = subprocess.run([v, '--flavour', '2b', '--format', 'xml'] + [O(f'a.{n}.pdf') for n in names], capture_output=True, text=True, shell=True).stdout
    jobs = re.findall(r'<job>(.*?)</job>', r, re.S); ok('veraPDF ran', len(jobs) == len(names), r[:300])
    for n, j in zip(names, jobs): ok(f'veraPDF {n}', 'isCompliant="true"' in j, re.findall(r'clause="([^"]+)" testNumber="(\d+)" status="failed".*?<description>(.*?)</description>', j, re.S)[:6])
print('FAILED', bad); sys.exit(bool(bad))
