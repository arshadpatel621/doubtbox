#!/usr/bin/env python3
"""Generate the DoubtBox WhatsApp/social preview image (1200x630).

Design goal: stay crisp and readable when WhatsApp/Facebook crush the
image into a small thumbnail. One idea only -- a huge DoubtBox logo and
wordmark, the tagline, and a simple chat/question illustration flanking
them -- on a deep navy background with white/blue high contrast. No
dashboard screenshots, no small text.

Output: public/og-image.png  (served at /public/og-image.png)

Usage:
    python generate-og-image.py [--output public/og-image.png]
"""

import argparse
import re
import tempfile
import urllib.request
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

LOGICAL_W, LOGICAL_H = 1200, 630
SS = 3  # supersample, then downscale: keeps big edges/text razor sharp
W, H = LOGICAL_W * SS, LOGICAL_H * SS
ROOT = Path(__file__).resolve().parent

# Navy-blue + white palette only (plus the authentic logo mark itself)
NAVY_DEEP = (7, 14, 44)      # #070E2C
NAVY = (11, 23, 64)          # #0B1740
NAVY_BLUE = (16, 36, 96)     # #102460
BLUE = (43, 127, 255)        # #2B7FFF
BLUE_LIGHT = (125, 190, 255) # #7DBEFF
SKY = (56, 189, 248)
WHITE = (255, 255, 255)
BUBBLE_BLUE = (37, 99, 235)  # #2563EB


def s(v):
    return int(round(v * SS))


# ---------------------------------------------------------------- fonts
def _inter_paths():
    """Download/cache static Inter TTFs (Google Fonts serves TTF to an
    empty user-agent). Returns {weight: Path} (possibly empty)."""
    cache = Path(tempfile.gettempdir()) / "doubtbox-inter-fonts"
    cache.mkdir(parents=True, exist_ok=True)
    have = {int(p.stem.split("-")[1]): p for p in cache.glob("Inter-*.ttf")}
    if len(have) >= 5:
        return have
    try:
        req = urllib.request.Request(
            "https://fonts.googleapis.com/css2?"
            "family=Inter:wght@500;600;700;800;900&display=swap",
            headers={"User-Agent": ""},
        )
        css = urllib.request.urlopen(req, timeout=30).read().decode()
        for weight, url in re.findall(
            r"font-weight:\s*(\d+).*?url\((https://[^)]+\.ttf)\)", css, re.S
        ):
            dest = cache / f"Inter-{weight}.ttf"
            if not dest.exists():
                urllib.request.urlretrieve(url, dest)
        return {int(p.stem.split("-")[1]): p for p in cache.glob("Inter-*.ttf")}
    except Exception:
        return have


_INTER = _inter_paths()
_SYSTEM = [
    (r"C:\Windows\Fonts\segoeuib.ttf", r"C:\Windows\Fonts\segoeui.ttf"),
    ("/System/Library/Fonts/Supplemental/Arial Bold.ttf",
     "/System/Library/Fonts/Supplemental/Arial.ttf"),
    ("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
     "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"),
]


def font(weight, size):
    size = s(size)
    if weight in _INTER:
        return ImageFont.truetype(str(_INTER[weight]), size)
    for bold, regular in _SYSTEM:
        path = bold if weight >= 700 else regular
        if Path(path).exists():
            return ImageFont.truetype(path, size)
    return ImageFont.load_default(size=size)


# ---------------------------------------------------------------- helpers
def h_gradient(w, h, stops):
    small = Image.new("RGB", (256, 1))
    px = small.load()
    for x in range(256):
        t = x / 255
        for i in range(len(stops) - 1):
            p0, c0 = stops[i]
            p1, c1 = stops[i + 1]
            if p0 <= t <= p1:
                f = 0 if p1 == p0 else (t - p0) / (p1 - p0)
                px[x, 0] = tuple(int(c0[k] + (c1[k] - c0[k]) * f) for k in range(3))
                break
    return small.resize((w, h), Image.BICUBIC)


def gradient_text(base, x, y, text, fnt, stops):
    """Draw text filled with a horizontal gradient. Returns end x (logical)."""
    tmp = ImageDraw.Draw(Image.new("RGB", (4, 4)))
    bbox = tmp.textbbox((0, 0), text, font=fnt)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    mask = Image.new("L", (tw, th), 0)
    ImageDraw.Draw(mask).text((-bbox[0], -bbox[1]), text, font=fnt, fill=255)
    grad = h_gradient(tw, th, stops)
    base.paste(grad, (s(x) + bbox[0], s(y) + bbox[1]), mask)
    return x + tw / SS


def centered_text(draw, y, text, fnt, fill):
    w = draw.textlength(text, font=fnt) / SS
    draw.text((s((LOGICAL_W - w) / 2), s(y)), text, font=fnt, fill=fill)
    return w


def logo_icon():
    """Crop just the DB-box mark from logo.png (its background is white)."""
    logo = Image.open(ROOT / "logo.png").convert("RGB")
    gray = logo.convert("L")
    # icon band ends well above the wordmark (first text band) in this asset
    top = gray.crop((0, 0, gray.width, int(gray.height * 0.61)))
    mask = top.point(lambda p: 255 if p < 245 else 0)
    bbox = mask.getbbox()
    return logo.crop((bbox[0], bbox[1], bbox[2], bbox[3]))


def paste_logo_tile(base, cx, y, size, radius=30):
    icon = logo_icon()
    tile = Image.new("RGBA", (s(size), s(size)), (255, 255, 255, 255))
    mask = Image.new("L", tile.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, *tile.size], radius=s(radius), fill=255)
    inner = s(size) - s(16)
    icon = icon.copy()
    icon.thumbnail((inner, inner), Image.LANCZOS)
    tile.paste(icon, ((tile.width - icon.width) // 2, (tile.height - icon.height) // 2))
    base.paste(tile, (s(cx - size / 2), s(y)), mask)


def chat_bubble(base, x, y, w, h, fill, tail_side):
    """Rounded chat bubble with a tail; tail_side is 'left' or 'right'."""
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    # soft shadow
    d.rounded_rectangle(
        [s(x), s(y + 14), s(x + w), s(y + h + 14)], radius=s(38), fill=(2, 6, 24, 120))
    layer = layer.filter(ImageFilter.GaussianBlur(s(14)))
    base.alpha_composite(layer)

    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    if tail_side == "left":
        tail = [(x + 30, y + h - 8), (x + 84, y + h - 8), (x + 26, y + h + 34)]
    else:
        tail = [(x + w - 84, y + h - 8), (x + w - 30, y + h - 8), (x + w - 26, y + h + 34)]
    d.polygon([[s(px), s(py)] for px, py in tail], fill=(*fill, 255))
    d.rounded_rectangle([s(x), s(y), s(x + w), s(y + h)], radius=s(38), fill=(*fill, 255))
    base.alpha_composite(layer)
    return ImageDraw.Draw(base)


# ---------------------------------------------------------------- scene
def render():
    # deep navy diagonal gradient, blue/navy only
    small = Image.new("RGB", (300, 158))
    spx = small.load()
    stops = [(0.0, NAVY_DEEP), (0.5, NAVY), (1.0, NAVY_BLUE)]
    for yy in range(158):
        for xx in range(300):
            t = (xx + yy) / (300 + 158)
            for i in range(len(stops) - 1):
                p0, c0 = stops[i]
                p1, c1 = stops[i + 1]
                if p0 <= t <= p1:
                    f = (t - p0) / (p1 - p0) if p1 > p0 else 0
                    spx[xx, yy] = tuple(int(c0[k] + (c1[k] - c0[k]) * f) for k in range(3))
                    break
    img = small.resize((W, H), Image.BICUBIC).convert("RGBA")

    # one soft blue glow behind the centre content (keeps contrast high)
    glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(glow).ellipse(
        [s(330), s(-180), s(870), s(470)], fill=(29, 78, 216, 70))
    img.alpha_composite(glow.filter(ImageFilter.GaussianBlur(s(110))))

    d = ImageDraw.Draw(img)
    # a few small accent dots (large enough to survive thumbnailing)
    for cx, cy, r, a in ((252, 486, 11, 120), (948, 512, 8, 100), (1042, 176, 10, 90),
                         (168, 176, 8, 90)):
        d.ellipse([s(cx - r), s(cy - r), s(cx + r), s(cy + r)], fill=(125, 190, 255, a))

    # ---- chat/question illustration flanking the brand block
    # left: blue bubble with typing dots
    d = chat_bubble(img, 64, 292, 196, 132, BUBBLE_BLUE, "left")
    for i, dx in enumerate((-44, 0, 44)):
        r = 12
        cx, cy = 64 + 98 + dx, 292 + 66
        d.ellipse([s(cx - r), s(cy - r), s(cx + r), s(cy + r)], fill=(*WHITE, 255))

    # right: white bubble with a giant blue question mark
    d = chat_bubble(img, 940, 292, 196, 132, WHITE, "right")
    f_q = font(900, 96)
    q = "?"
    qw = d.textlength(q, font=f_q) / SS
    qbbox = d.textbbox((0, 0), q, font=f_q)
    qh = (qbbox[3] - qbbox[1]) / SS
    d.text((s(940 + (196 - qw) / 2 - qbbox[0] / SS),
            s(292 + (132 - qh) / 2 - qbbox[1] / SS)), q, font=f_q, fill=(*BUBBLE_BLUE, 255))

    # ---- brand block, centred so it survives WhatsApp's smallest crop
    paste_logo_tile(img, LOGICAL_W / 2, 100, 122, radius=30)
    d = ImageDraw.Draw(img)

    f_word = font(800, 122)
    w_doubt = d.textlength("Doubt", font=f_word) / SS
    w_box = d.textlength("Box", font=f_word) / SS
    x0 = (LOGICAL_W - (w_doubt + w_box)) / 2
    d.text((s(x0), s(248)), "Doubt", font=f_word, fill=(*WHITE, 255))
    gradient_text(img, x0 + w_doubt - 2, 248, "Box", f_word,
                  [(0.0, SKY), (1.0, BLUE)])
    d = ImageDraw.Draw(img)

    # small blue accent bar under the wordmark
    d.rounded_rectangle([s(558), s(390), s(642), s(398)], radius=s(4), fill=(*BLUE, 255))

    # tagline -- exact wording, two large lines
    centered_text(d, 420, "Ask Without Fear.", font(600, 44), (*WHITE, 255))
    centered_text(d, 476, "Learn Without Limits.", font(600, 44), (*BLUE_LIGHT, 255))

    return img.convert("RGB").resize((LOGICAL_W, LOGICAL_H), Image.LANCZOS)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--output", default=str(ROOT / "public" / "og-image.png"))
    args = ap.parse_args()
    out = Path(args.output)
    out.parent.mkdir(parents=True, exist_ok=True)
    render().save(out, "PNG", optimize=True)
    print(f"Wrote {out} (1200x630)")


if __name__ == "__main__":
    main()
