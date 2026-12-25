"""A pretend camera feed for test/scan.mjs. Usage: python -I test/feed.py <scenes folder> <out.y4m>"""
import sys, cv2, numpy as np
d, out = sys.argv[1:3]; W, H = 960, 1280
R = np.random.default_rng(1); a, b = (cv2.resize(cv2.imread(f'{d}/{n}.jpg'), (W, H), interpolation=cv2.INTER_AREA) for n in ('wood 1', 'wood 2')); desk = cv2.resize(cv2.GaussianBlur(a[:, :40], (0, 0), 9), (W, H))
with open(out, 'wb') as f:
    f.write(f'YUV4MPEG2 W{W} H{H} F10:1 Ip A1:1 C420jpeg\n'.encode())
    for im, n in ((desk, 12), (a, 30), (desk, 8), (b, 30)):
        for _ in range(n): j = np.roll(im, tuple(R.integers(-1, 2, 2)), (0, 1)); f.write(b'FRAME\n' + cv2.cvtColor(j, cv2.COLOR_BGR2YUV_I420).tobytes())
