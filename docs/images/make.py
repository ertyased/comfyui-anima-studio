"""Puts the raw screenshots of tests/e2e/shots.mjs into frames on a soft background.

    <ComfyUI>/.venv/Scripts/python docs/images/make.py <raw folder> [en|ru]

Writes docs/images/<name>.<language>.webp next to this file.
"""

import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

raw = Path(sys.argv[1])
language = sys.argv[2] if len(sys.argv) > 2 else "en"
here = Path(__file__).parent


def background(width, height):
    """A diagonal wash from deep blue to violet, with a warm glow in a corner."""
    base = Image.new("RGB", (width, height))
    pixels = base.load()
    for y in range(height):
        for x in range(width):
            t = (x / width * 0.55 + y / height * 0.45)
            pixels[x, y] = (int(24 + 34 * t), int(28 + 18 * t), int(58 + 52 * t))
    glow = Image.new("RGB", (width, height), (0, 0, 0))
    ImageDraw.Draw(glow).ellipse((width * 0.55, -height * 0.5, width * 1.3, height * 0.55), fill=(70, 46, 26))
    glow = glow.filter(ImageFilter.GaussianBlur(max(width, height) // 6))
    return ImageChops.add(base, glow)


def rounded(image, radius):
    mask = Image.new("L", image.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, *image.size), radius, fill=255)
    out = image.convert("RGBA")
    out.putalpha(mask)
    return out


def shadow(canvas, box, radius, blur, offset=(0, 18), opacity=140):
    layer = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    x0, y0, x1, y1 = box
    ImageDraw.Draw(layer).rounded_rectangle((x0 + offset[0], y0 + offset[1], x1 + offset[0], y1 + offset[1]), radius, fill=(0, 0, 0, opacity))
    canvas.alpha_composite(layer.filter(ImageFilter.GaussianBlur(blur)))


def window(shot, width=1900, pad=70, title=True):
    """A desktop screenshot in a window with a title bar of three dots."""
    shot = Image.open(shot).convert("RGB")
    shot = shot.resize((width, round(shot.height * width / shot.width)), Image.LANCZOS)
    bar = 44 if title else 0
    frame = Image.new("RGB", (width, shot.height + bar), (38, 38, 38))
    frame.paste(shot, (0, bar))
    if title:
        draw = ImageDraw.Draw(frame)
        for i, colour in enumerate(((238, 106, 114), (242, 201, 92), (110, 190, 130))):
            draw.ellipse((20 + i * 28, 14, 36 + i * 28, 30), fill=colour)
    frame = rounded(frame, 22)
    canvas = background(width + pad * 2, frame.height + pad * 2).convert("RGBA")
    shadow(canvas, (pad, pad, pad + width, pad + frame.height), 22, 34)
    canvas.alpha_composite(frame, (pad, pad))
    return canvas.convert("RGB")


def phone(shot, height=1500):
    """A phone screenshot in a body with a camera island."""
    shot = Image.open(shot).convert("RGB")
    inner_h = height
    inner_w = round(shot.width * inner_h / shot.height)
    shot = shot.resize((inner_w, inner_h), Image.LANCZOS)
    # The island of the camera and the clock stand over a band of their own, not over the page
    band = round(inner_h * 0.034)
    framed = Image.new("RGB", (inner_w, inner_h + band), (20, 20, 20))
    framed.paste(shot, (0, band))
    shot, inner_h = framed, inner_h + band
    bezel = 22
    body = Image.new("RGBA", (inner_w + bezel * 2, inner_h + bezel * 2), (0, 0, 0, 0))
    draw = ImageDraw.Draw(body)
    draw.rounded_rectangle((0, 0, *body.size), 96, fill=(18, 18, 20), outline=(78, 78, 84), width=4)
    body.alpha_composite(rounded(shot, 76), (bezel, bezel))
    ImageDraw.Draw(body).rounded_rectangle((body.width // 2 - 70, bezel + 16, body.width // 2 + 70, bezel + 54), 19, fill=(10, 10, 12))
    return body


def phones(names, gap=90, pad=110):
    bodies = [phone(raw / f"{name}.{language}.png") for name in names]
    width = sum(b.width for b in bodies) + gap * (len(bodies) - 1) + pad * 2
    height = bodies[0].height + pad * 2
    canvas = background(width, height).convert("RGBA")
    x = pad
    for body in bodies:
        shadow(canvas, (x, pad, x + body.width, pad + body.height), 96, 40, (0, 24), 170)
        canvas.alpha_composite(body, (x, pad))
        x += body.width + gap
    return canvas.convert("RGB")


def save(image, name, width):
    image = image.resize((width, round(image.height * width / image.width)), Image.LANCZOS)
    target = here / f"{name}.{language}.webp"
    image.save(target, quality=86, method=6)
    print(target.name, image.size, target.stat().st_size // 1024, "KB")


save(window(raw / f"desktop-generate.{language}.png"), "generate", 1600)
save(window(raw / f"desktop-inpaint.{language}.png"), "inpaint", 1400)
save(window(raw / f"desktop-canvas.{language}.png"), "canvas", 1400)
save(window(raw / f"desktop-library.{language}.png"), "library", 1400)
save(phones(["phone-generate", "phone-library", "phone-inpaint"]), "phone", 1600)
