"""Photos of paper with known corners, for the edge finder. Usage: python -I test/scenes.py <page.pdf> <out folder>"""
import sys, os, json, numpy as np, cv2, fitz
src, out = sys.argv[1:3]; os.makedirs(out, exist_ok=True); R = np.random.default_rng(7)
d = fitz.open(src); pages = []
for i in range(min(4, len(d))):
    p = d[i].get_pixmap(dpi=130); pages.append(np.frombuffer(p.samples, np.uint8).reshape(p.h, p.w, 3)[:, :, ::-1].copy())
W, H = 1200, 1600
def noise(s, a): n = cv2.resize(R.normal(0, 1, (H // s + 2, W // s + 2)).astype(np.float32), (W, H), interpolation=cv2.INTER_CUBIC); return n[..., None] * a
def wood(base):
    g = cv2.GaussianBlur(R.normal(0, 1, (H, W)).astype(np.float32), (0, 0), sigmaX=60, sigmaY=1.2); im = np.array(base, np.float32) + (g / g.std())[..., None] * 9
    for y in range(int(R.integers(80, 200)), H, 330): im[y:y + 5] *= .55
    return im
def tiles(): im = np.full((H, W, 3), (188, 196, 200), np.float32); im[::260] = im[1::260] = im[2::260] = 120; im[:, ::260] = im[:, 1::260] = im[:, 2::260] = 120; return im + noise(3, 3)
def cloth(): im = np.full((H, W, 3), (120, 90, 70), np.float32); yy, xx = np.mgrid[:H, :W]; im[((xx // 40) + (yy // 40)) % 2 == 0] *= 1.35; return im
grounds = {'dark desk': lambda: np.full((H, W, 3), (52, 58, 66), np.float32) + noise(2, 5), 'wood': lambda: wood((70, 110, 160)), 'pale wood': lambda: wood((165, 195, 215)), 'white desk': lambda: np.full((H, W, 3), (214, 216, 218), np.float32) + noise(4, 2), 'cream desk': lambda: np.full((H, W, 3), (205, 222, 232), np.float32) + noise(4, 2), 'tiles': tiles, 'check cloth': cloth}
truth = {}
for name, g in grounds.items():
    for k in range(10):
        pg = pages[k % len(pages)]; h, w = pg.shape[:2]; bg = g(); s = R.uniform(.62, .9); pw = W * s; ph = min(H * .93, pw * h / w); pw = ph * w / h
        cx, cy = W / 2 + R.uniform(-1, 1) * (W - pw) * .2, H / 2 + R.uniform(-1, 1) * (H - ph) * .2; a = np.radians(R.uniform(-14, 14)); j = .055 * pw
        q = np.array([[-pw / 2, -ph / 2], [pw / 2, -ph / 2], [pw / 2, ph / 2], [-pw / 2, ph / 2]]) @ np.array([[np.cos(a), np.sin(a)], [-np.sin(a), np.cos(a)]]) + (cx, cy) + R.uniform(-j, j, (4, 2)); q = np.clip(q, 6, (W - 7, H - 7)).astype(np.float32)
        M = cv2.getPerspectiveTransform(np.float32([[0, 0], [w, 0], [w, h], [0, h]]), q); im = cv2.warpPerspective(pg, M, (W, H)).astype(np.float32); m = cv2.warpPerspective(np.full((h, w), 1, np.float32), M, (W, H))
        sh = cv2.GaussianBlur(np.roll(m, (9, 7), (0, 1)), (0, 0), 9)[..., None]; m = cv2.GaussianBlur(m, (0, 0), .8)[..., None]
        o = bg * (1 - .3 * sh) * (1 - m) + im * .95 * m
        yy, xx = np.mgrid[:H, :W]; t = R.uniform(0, 6.28); o *= (1 + .24 * ((xx / W - .5) * np.cos(t) + (yy / H - .5) * np.sin(t)))[..., None]
        if k % 3 == 0: o *= 1 - .28 * cv2.GaussianBlur((xx * np.cos(t) + yy * np.sin(t) > W * R.uniform(.2, .8)).astype(np.float32), (0, 0), 35)[..., None]
        o = np.clip(cv2.GaussianBlur(o, (0, 0), R.uniform(.5, 1.6)) + R.normal(0, 4, o.shape), 0, 255).astype(np.uint8)
        f = f'{name} {k}'; cv2.imwrite(f'{out}/{f}.jpg', o, [1, 90]); truth[f] = q.tolist()
        for side, tag in ((256, 's'), (900, 'l')): z = side / H; cv2.cvtColor(cv2.resize(o, None, fx=z, fy=z, interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2RGBA).tofile(f'{out}/{f}.{tag}')
for name, g in grounds.items():  # nothing to find
    o = np.clip(g() + R.normal(0, 4, (H, W, 3)), 0, 255).astype(np.uint8); cv2.cvtColor(cv2.resize(o, (192, 256), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2RGBA).tofile(f'{out}/empty {name}.s')
json.dump(truth, open(f'{out}/truth.json', 'w'))
