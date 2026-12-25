"""make: a two-page form (second page turned 90 degrees). check: the copy a viewer sent back."""
import sys, fitz
what, f = sys.argv[1:3]
if what == 'make':
    d = fitz.open()
    p = d.new_page(); p.insert_text((60, 70), 'Site visit consent', fontsize=22); p.insert_text((60, 120), 'Full name'); p.insert_text((60, 170), 'I agree to the rules')
    for t, r, n in ((fitz.PDF_WIDGET_TYPE_TEXT, (150, 105, 380, 128), 'Full name'), (fitz.PDF_WIDGET_TYPE_CHECKBOX, (190, 157, 208, 175), 'Agree')):
        w = fitz.Widget(); w.field_type = t; w.rect = fitz.Rect(r); w.field_name = n
        if n == 'Full name': w.text_fontsize = 12
        p.add_widget(w)
    q = d.new_page(width=842, height=595); q.set_rotation(90); q.insert_text((60, 90), 'Turned page', fontsize=22)
    d.save(f)
else:
    d = fitz.open(f); vals = {w.field_name: w.field_value for p in d for w in p.widgets()}
    print('fields', vals)
    for p in d:
        for i in p.get_image_info():
            b = fitz.Rect(i['bbox']) * p.rotation_matrix; a = fitz.Matrix(i['transform']) * p.rotation_matrix
            print('sign', p.number, [round(x) for x in b], 'upright' if a.a > 0 and a.d > 0 and abs(a.b) < 1 and abs(a.c) < 1 else 'TURNED ' + str(a))
