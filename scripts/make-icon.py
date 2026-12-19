#!/usr/bin/env python3
"""Generate the app icon (512x512 PNG) with Pillow. No external assets."""
from PIL import Image, ImageDraw

SIZE = 512
img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))

# Vertical gradient background, clipped to a rounded square.
gradient = Image.new("RGBA", (SIZE, SIZE))
for y in range(SIZE):
    t = y / SIZE
    r = int(109 + (224 - 109) * t)   # violet -> pink
    g = int(93 + (122 - 93) * t)
    b = int(240 + (200 - 240) * t)
    ImageDraw.Draw(gradient).line([(0, y), (SIZE, y)], fill=(r, g, b, 255))

mask = Image.new("L", (SIZE, SIZE), 0)
ImageDraw.Draw(mask).rounded_rectangle([8, 8, SIZE - 8, SIZE - 8], radius=104, fill=255)
img.paste(gradient, (0, 0), mask)

# Four-point spark, centred.
cx = cy = SIZE // 2
outer, inner = 168, 46
spark = [
    (cx, cy - outer), (cx + inner, cy - inner), (cx + outer, cy),
    (cx + inner, cy + inner), (cx, cy + outer), (cx - inner, cy + inner),
    (cx - outer, cy), (cx - inner, cy - inner),
]
ImageDraw.Draw(img).polygon(spark, fill=(255, 255, 255, 255))

import os
os.makedirs("build", exist_ok=True)
img.save("build/icon.png")
print("wrote build/icon.png")
