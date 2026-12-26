"""Montage the island screenshots into three labelled contact sheets."""
from PIL import Image, ImageDraw, ImageFont
import os

SRC = '/tmp/render/island'
font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 13)

def sheet(names, out, cols, pad=18, label_h=22):
    imgs = [(n, Image.open(os.path.join(SRC, n + '.jpg')).convert('RGB')) for n in names]
    cw = max(i.width for _, i in imgs) + pad * 2
    ch = max(i.height for _, i in imgs) + pad * 2 + label_h
    rows = (len(imgs) + cols - 1) // cols
    W, H = cw * cols, ch * rows
    canvas = Image.new('RGB', (W, H), (120, 120, 120))  # neutral grey so light/dark islands both read
    d = ImageDraw.Draw(canvas)
    for idx, (n, im) in enumerate(imgs):
        x = (idx % cols) * cw + pad
        y = (idx // cols) * ch + label_h + pad
        d.text((x, (idx // cols) * ch + 4), n, fill=(255, 255, 255), font=font)
        canvas.paste(im, (x, y))
    canvas.save(os.path.join(SRC, out), 'JPEG', quality=72)
    print(out, canvas.size)

sheet(['d-success', 'd-error', 'd-warning', 'd-progress', 'd-indeterminate', 'd-failed',
       'd-setup', 'd-dictation', 'd-refining', 'd-mixed', 'd-mixed-expanded'], 'sheet1-desktop-light.jpg', 3)
sheet(['dk-dictation', 'dk-error', 'dk-progress', 'dk-mixed-expanded', 't-failed-crop'], 'sheet2-dark-tablet.jpg', 3)
# Mobile frames: stack side by side at native size.
m = [('m390-success', Image.open(f'{SRC}/m390-success.jpg')), ('m390-dictation', Image.open(f'{SRC}/m390-dictation.jpg')),
     ('m390-mixed', Image.open(f'{SRC}/m390-mixed.jpg')), ('m360-error', Image.open(f'{SRC}/m360-error.jpg'))]
# crop the bottom 330px of each (the island sits there) to keep the sheet small
crops = [(n, im.convert('RGB').crop((0, im.height - 330, im.width, im.height))) for n, im in m]
W = sum(c.width for _, c in crops) + 16 * (len(crops) + 1)
H = 330 + 40
canvas = Image.new('RGB', (W, H), (120, 120, 120))
d = ImageDraw.Draw(canvas)
x = 16
for n, c in crops:
    d.text((x, 6), n, fill=(255, 255, 255), font=font)
    canvas.paste(c, (x, 30))
    x += c.width + 16
canvas.save(f'{SRC}/sheet3-mobile.jpg', 'JPEG', quality=72)
print('sheet3-mobile.jpg', canvas.size)
