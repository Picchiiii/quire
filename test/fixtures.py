import fitz, io, sys, os
from PIL import Image, ImageDraw, ImageFilter
import random
out = sys.argv[1]; os.makedirs(out, exist_ok=True); p = lambda n: os.path.join(out, n)
random.seed(4)
def photo(w, h):
    s = Image.effect_noise((w // 8, h // 8), 90).convert('RGB').resize((w, h), Image.BICUBIC)
    g = Image.merge('RGB', [Image.linear_gradient('L').resize((w, h)), Image.radial_gradient('L').resize((w, h)), Image.new('L', (w, h), 120)])
    return Image.blend(s, g, .6)
def jpg(im, q=95, **k): b = io.BytesIO(); im.save(b, 'JPEG', quality=q, **k); return b.getvalue()
ph = jpg(photo(3000, 2000)); open(p('photo.jpg'), 'wb').write(ph)
ex = Image.Exif(); ex[0x0112] = 6
t = Image.new('RGB', (400, 200), 'white'); ImageDraw.Draw(t).rectangle([0, 0, 60, 60], fill='red'); open(p('rotated.jpg'), 'wb').write(jpg(t, exif=ex))
a = Image.new('RGBA', (200, 200), (0, 0, 0, 0)); ImageDraw.Draw(a).ellipse([20, 20, 180, 180], fill=(20, 90, 200, 160)); a.save(p('alpha.png')); Image.new('RGB', (300, 200), 'orange').save(p('pic.webp'))
d = fitz.open()
for i in range(6):
    pg = d.new_page(width=595, height=842)
    pg.insert_text((72, 90), f'Chapter {i+1} heading', fontsize=22, fontname='hebo', color=(.1, .2, .6))
    pg.insert_textbox((72, 120, 520, 400), 'The quick brown fox jumps over the lazy dog. ' * 9 + 'Contact ravi.k@example.com or 98765 43210. PAN ABCDE1234F.', fontsize=11, fontname='tiro')
    if i < 2: pg.insert_image((72, 420, 372, 620), stream=ph)
    if i == 0: pg.insert_link({'kind': fitz.LINK_URI, 'from': fitz.Rect(72, 700, 200, 720), 'uri': 'https://example.com'})
    if i == 3: pg.set_rotation(90)
    if i == 4: pg.add_highlight_annot(fitz.Rect(72, 75, 250, 95)); pg.set_cropbox(fitz.Rect(30, 40, 560, 800))
d[0].insert_link({'kind': fitz.LINK_GOTO, 'from': fitz.Rect(72, 70, 250, 95), 'page': 4, 'to': fitz.Point(0, 0)})
d.set_toc([[1, f'Chapter {i+1}', i + 1] for i in range(6)]); d.set_metadata({'author': 'Secret Author', 'title': 'Test'}); d.save(p('doc.pdf'))
d.save(p('locked.pdf'), encryption=fitz.PDF_ENCRYPT_AES_256, user_pw='open me', owner_pw='own')
b = open(p('doc.pdf'), 'rb').read(); i = b.rfind(b'xref'); open(p('broken.pdf'), 'wb').write(b[:i] + b'garbage')
s = fitz.open(); pix = d[0].get_pixmap(dpi=200); pg = s.new_page(width=595, height=842); pg.insert_image(pg.rect, stream=pix.tobytes('jpeg')); s.save(p('scan.pdf'))
f = fitz.open(); pg = f.new_page()
for n, (ty, r) in enumerate([(fitz.PDF_WIDGET_TYPE_TEXT, (72, 72, 300, 92)), (fitz.PDF_WIDGET_TYPE_CHECKBOX, (72, 110, 90, 128)), (fitz.PDF_WIDGET_TYPE_COMBOBOX, (72, 150, 300, 170))]):
    w = fitz.Widget(); w.field_type = ty; w.field_name = f'f{n}'; w.rect = fitz.Rect(r)
    if n == 2: w.choice_values = ['Red', 'Green']; w.field_value = 'Red'
    pg.add_widget(w)
f.save(p('form.pdf'))
t = fitz.open(); pg = t.new_page()
for r, row in enumerate([['Item', 'Qty', 'Price'], ['Paper ream', '12', '1,250.50'], ['Ink', '3', '899'], ['Stapler', '007', '(45.5)']]):
    for c, x in enumerate(row): pg.insert_text(([72, 260, 400][c], 100 + r * 22), x, fontsize=11, fontname='hebo' if r == 0 else 'helv')
t.save(p('table.pdf'))
# awkward for PDF/A: CMYK and spot colour, transparency, fonts not embedded, script on open, Devanagari
h = fitz.open(); pg = h.new_page(); pg.draw_rect((50, 50, 200, 200), color=(0, 1, 1, 0), fill=(1, 0, 0, .2), fill_opacity=.5); pg.insert_text((60, 300), 'Plain Helvetica, not embedded', fontname='helv'); pg.insert_htmlbox((60, 320, 500, 400), '<p>नमस्ते दुनिया <i>and more</i></p>')
x = h.get_new_xref(); h.update_object(x, '<</FunctionType 2/Domain[0 1]/C0[1 1 1]/C1[0.8 0.1 0.1]/N 1>>'); pg.clean_contents(); rx = pg.xref; h.xref_set_key(rx, 'Resources/ColorSpace/Spot', f'[/Separation/Brand/DeviceRGB {x} 0 R]'); c = pg.get_contents()[0]; h.update_stream(c, h.xref_stream(c) + b'\nq /Spot cs 1 scn 300 600 80 80 re f Q\n'); h.xref_set_key(h.pdf_catalog(), 'OpenAction', '<</S/JavaScript/JS(app.alert\\(1\\))>>')
cm = Image.new('CMYK', (80, 80), (200, 0, 0, 0)); cb = io.BytesIO(); cm.save(cb, 'JPEG'); pg.insert_image((400, 400, 480, 480), stream=cb.getvalue()); h.save(p('hard.pdf'))
desk = Image.new('RGB', (1600, 1200), (70, 55, 45)); paper = Image.new('RGB', (800, 1000), 'white'); ImageDraw.Draw(paper).text((80, 80), 'SCANNED PAPER', fill='black', font_size=60)
desk.paste(paper.rotate(8, expand=True, fillcolor=(70, 55, 45)), (330, 40)); desk.filter(ImageFilter.GaussianBlur(1)).save(p('desk.jpg'), quality=92)
import docx, openpyxl
from pptx import Presentation
w = docx.Document(); w.add_heading('Word heading', 1); w.add_paragraph('Body text नमस्ते ₹500 ' * 60); tb = w.add_table(2, 2); tb.cell(0, 0).text = 'cellA'; w.add_picture(p('photo.jpg'), width=3000000); w.save(p('w.docx'))
x = openpyxl.Workbook(); x.active.append(['Name', 'Total']); x.active.append(['Asha', 1234.5]); x.active['B2'].number_format = '₹#,##0.00'; x.save(p('x.xlsx'))
q = Presentation(); sl = q.slides.add_slide(q.slide_layouts[0]); sl.shapes.title.text = 'Slide title'; sl = q.slides.add_slide(q.slide_layouts[1]); sl.shapes.title.text = 'Second slide'; q.save(p('p.pptx'))
print(sorted(os.listdir(out)))
