#!/usr/bin/env python3
"""Turns the PNGs from capture.mjs into the pictures the page shows on machines without a GPU.

    python3 scripts/desktop-frames/encode.py out-dir desktop

Reads out-dir/f000.png ... and out-dir/sp.json (the story position of each), crops every frame to the area the board ever
covers, drops the frames that a cross-fade of their neighbours reproduces (the page blends the two nearest pictures),
and writes desktop/f-000.webp ... plus desktop/frames.json. Needs Pillow and numpy.
"""
import json, os, sys
import numpy as np
from PIL import Image

src, dst = sys.argv[1], sys.argv[2]
TOL = float(os.environ.get('TOL', 5))        # mean error (0-255) over the board's pixels a dropped frame may have against the blend of its neighbours
BTOL = float(os.environ.get('BTOL', 18))      # neighbouring pictures that differ more than this are not blended (that would show two copies of a moving part)
Q = int(os.environ.get('Q', 80))              # WebP quality
SCALE = float(os.environ.get('SCALE', 1))     # shrink the pictures (the page scales them back up)
K = 1920 / 1440 * SCALE                       # the pictures are the 1440 x 900 stage at this scale
sp = json.load(open(os.path.join(src, 'sp.json')))
n = len(sp)
files = [os.path.join(src, 'f%03d.png' % i) for i in range(n)]

ims = [Image.open(f).convert('RGBA') for f in files]
fw, fh = ims[0].size
# the area any frame touches (a faint glow counts: alpha above 6 of 255)
x0, y0, x1, y1 = fw, fh, 0, 0
for im in ims:
    a = np.asarray(im.split()[3])
    ys, xs = np.where(a > 6)
    if len(xs):
        x0, y0, x1, y1 = min(x0, xs.min()), min(y0, ys.min()), max(x1, xs.max() + 1), max(y1, ys.max() + 1)
pad = 4
x0, y0, x1, y1 = max(0, x0 - pad), max(0, y0 - pad), min(fw, x1 + pad), min(fh, y1 + pad)
# every frame cropped to the same box, so the page draws them all at one place
crops = [im.crop((x0, y0, x1, y1)) for im in ims]

def small(im):                                  # premultiplied, a sixth the size: what a blend is judged on
    a = np.asarray(im.resize(((x1 - x0) // 6, (y1 - y0) // 6), Image.BILINEAR)).astype(np.float32)
    a[..., :3] *= a[..., 3:4] / 255.0
    return a
sm = [small(c) for c in crops]

def err(a, b):                                  # how far frames a..b are from the blend of a and b, over the pixels the board covers
    worst = 0.0
    for j in range(a + 1, b):
        t = (sp[j] - sp[a]) / (sp[b] - sp[a])
        blend = (1 - t) * sm[a] + t * sm[b]
        mask = (sm[j][..., 3] > 10) | (blend[..., 3] > 10)
        if mask.any():
            worst = max(worst, np.abs(sm[j] - blend)[mask].mean())
    return worst

# the story has two stretches with the board on screen; never blend across the gap between them
gap = [i for i in range(1, n) if sp[i] - sp[i - 1] > 1.0]
keep = [0]
start = 0
while start < n - 1:
    end = start + 1
    limit = next((g - 1 for g in gap if g > start), n - 1)    # the last frame of this stretch
    while end + 1 <= limit and err(start, end + 1) <= TOL:
        end += 1
    keep.append(end)
    start = end
# a stretch begins on its own frame
keep = sorted(set(keep) | set([0, n - 1] + gap + [g - 1 for g in gap]))

os.makedirs(dst, exist_ok=True)
for f in os.listdir(dst):
    if f.startswith('f-') and f.endswith('.webp'):
        os.remove(os.path.join(dst, f))
total = 0
for out_i, i in enumerate(keep):
    p = os.path.join(dst, 'f-%03d.webp' % out_i)
    c = crops[i] if SCALE == 1 else crops[i].resize((round((x1 - x0) * SCALE), round((y1 - y0) * SCALE)), Image.LANCZOS)
    c.save(p, 'WEBP', quality=Q, alpha_quality=80, method=6)
    total += os.path.getsize(p)
def diff(a, b):
    m = (sm[a][..., 3] > 10) | (sm[b][..., 3] > 10)
    return float(np.abs(sm[a] - sm[b])[m].mean()) if m.any() else 0.0
blend = [1 if (sp[b] - sp[a] < 1 and diff(a, b) <= BTOL) else 0 for a, b in zip(keep, keep[1:])]
man = {'k': K, 'fw': round(fw * SCALE), 'fh': round(fh * SCALE), 'x': round(x0 * SCALE), 'y': round(y0 * SCALE), 'w': round((x1 - x0) * SCALE), 'h': round((y1 - y0) * SCALE),
       'sp': [sp[i] for i in keep], 'b': blend, 'files': 'f-%.webp'}
json.dump(man, open(os.path.join(dst, 'frames.json'), 'w'), separators=(',', ':'))
print('%d of %d frames kept, box %dx%d at %d,%d, %.1f KB in total (%.1f KB a frame)' % (len(keep), n, x1 - x0, y1 - y0, x0, y0, total / 1024, total / 1024 / len(keep)))
