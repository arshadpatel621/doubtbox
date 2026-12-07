#!/usr/bin/env python3
"""Generate the DoubtBox social preview image (og-image.png, 1200x630).

Renders the premium blue/navy branded card deterministically with Pillow:
DoubtBox wordmark, tagline, a live-classroom dashboard mockup, QR join tile
and the existing logo mark. Text shapes are drawn with the Inter font
(the same family the site uses), fetched from Google Fonts at build time
with a system-font fallback.

Usage:
    python generate-og-image.py [--output og-image.png]
"""

import argparse
import random
import re
import tempfile
import urllib.request
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

LOGICAL_W, LOGICAL_H = 1200, 630
SS = 2  # supersample factor; final image is downscaled to 1200x630
W, H = LOGICAL_W * SS, LOGICAL_H * SS
ROOT = Path(__file__).resolve().parent

# Brand palette (matches styles.css + logo.png)
NAVY_DEEP = (6, 10, 38)
NAVY = (11, 18, 54)
NAVY_BLUE = (18, 32, 86)
INDIGO = (99, 102, 241)
INDIGO_LIGHT = (129, 140, 248)
VIOLET = (167, 139, 250)
SKY = (56, 189, 248)
BLUE_SOFT = (147, 197, 253)
WHITE = (255, 255, 255)
MUTED = (178, 190, 224)
GREEN = (74, 222, 128)
AMBER = (251, 191, 36)


def s(v):
    """Scale a logical (1200x630) coordinate/size to render pixels."""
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
    """Horizontal gradient image from [(pos0to1, rgb), ...]."""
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


def tracked_width(draw, text, fnt, tracking):
    return sum(draw.textlength(ch, font=fnt) for ch in text) / SS + tracking * (len(text) - 1)


def tracked_text(draw, x, y, text, fnt, fill, tracking):
    cx = s(x)
    for ch in text:
        draw.text((cx, s(y)), ch, font=fnt, fill=fill)
        cx += draw.textlength(ch, font=fnt) + s(tracking)
    return x + tracked_width(draw, text, fnt, tracking)


def wrap(draw, text, fnt, max_width):
    lines, cur = [], ""
    for word in text.split():
        trial = f"{cur} {word}".strip()
        if draw.textlength(trial, font=fnt) <= s(max_width):
            cur = trial
        else:
            lines.append(cur)
            cur = word
    if cur:
        lines.append(cur)
    return lines


def overlay(base, draw_fn):
    """Draw translucent shapes on a fresh layer and composite."""
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    draw_fn(ImageDraw.Draw(layer))
    base.alpha_composite(layer)


def rrect(draw, xy, radius, **kw):
    draw.rounded_rectangle([s(v) for v in xy], radius=s(radius), **kw)


def pill(draw, x, y, text, fnt, fg, fill=None, outline=None, padx=14, h=34, tracking=0):
    tw = tracked_width(draw, text, fnt, tracking) if tracking else draw.textlength(text, font=fnt) / SS
    w = tw + padx * 2
    if fill or outline:
        rrect(draw, (x, y, x + w, y + h), h / 2, fill=fill, outline=outline, width=s(1))
    ty = y + (h - (fnt.size / SS)) / 2 - 1
    if tracking:
        tracked_text(draw, x + padx, ty, text, fnt, fg, tracking)
    else:
        draw.text((s(x + padx), s(ty)), text, font=fnt, fill=fg)
    return x + w


def logo_icon():
    """Crop just the DB-box mark from logo.png (its background is white)."""
    logo = Image.open(ROOT / "logo.png").convert("RGB")
    gray = logo.convert("L")
    # icon band ends well above the wordmark (first text band) in this asset
    top = gray.crop((0, 0, gray.width, int(gray.height * 0.61)))
    mask = top.point(lambda p: 255 if p < 245 else 0)
    bbox = mask.getbbox()
    return logo.crop((bbox[0], bbox[1], bbox[2], bbox[3]))


def paste_logo_tile(base, x, y, size, radius=12):
    icon = logo_icon()
    tile = Image.new("RGBA", (s(size), s(size)), (255, 255, 255, 255))
    mask = Image.new("L", tile.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, *tile.size], radius=s(radius), fill=255)
    inner = s(size) - s(10)
    icon = icon.copy()
    icon.thumbnail((inner, inner), Image.LANCZOS)
    tile.paste(icon, ((tile.width - icon.width) // 2, (tile.height - icon.height) // 2))
    base.paste(tile, (s(x), s(y)), mask)


def avatar(base, cx, cy, d, stops, glyph="?"):
    """Gradient circle avatar with a glyph (or person silhouette)."""
    box = Image.new("RGBA", (s(d), s(d)), (0, 0, 0, 0))
    mask = Image.new("L", box.size, 0)
    md = ImageDraw.Draw(mask)
    md.ellipse([0, 0, box.width - 1, box.height - 1], fill=255)
    grad = h_gradient(box.width, box.height, stops).convert("RGBA")
    box.paste(grad, (0, 0), mask)
    bd = ImageDraw.Draw(box)
    if glyph == "person":
        r = box.width
        bd.ellipse([r * 0.38, r * 0.22, r * 0.62, r * 0.46], fill=(219, 229, 255, 255))
        bd.pieslice([r * 0.20, r * 0.48, r * 0.80, r * 1.05], 180, 360,
                    fill=(219, 229, 255, 255))
    else:
        f = font(800, d * 0.52)
        bd.text(((box.width - bd.textlength(glyph, font=f)) / 2, box.height * 0.14),
                glyph, font=f, fill=(255, 255, 255, 255))
    base.alpha_composite(box, (s(cx - d / 2), s(cy - d / 2)))


def draw_qr(draw, x, y, size):
    """Decorative stand-in QR (deterministic modules + finder patterns)."""
    rrect(draw, (x, y, x + size, y + size), 12, fill=(255, 255, 255, 255))
    n, pad = 25, 9
    cell = (size - pad * 2) / n
    rng = random.Random(20251207)
    ink = (10, 16, 48, 255)
    finders = [(0, 0), (n - 7, 0), (0, n - 7)]

    def in_finder(gx, gy):
        return any(fx - 1 <= gx <= fx + 7 and fy - 1 <= gy <= fy + 7 for fx, fy in finders)

    for gy in range(n):
        for gx in range(n):
            if not in_finder(gx, gy) and rng.random() < 0.42:
                draw.rectangle(
                    [s(x + pad + gx * cell), s(y + pad + gy * cell),
                     s(x + pad + (gx + 1) * cell) - 1, s(y + pad + (gy + 1) * cell) - 1],
                    fill=ink,
                )
    for fx, fy in finders:
        draw.rectangle(
            [s(x + pad + fx * cell), s(y + pad + fy * cell),
             s(x + pad + (fx + 7) * cell), s(y + pad + (fy + 7) * cell)],
            fill=ink,
        )
        draw.rectangle(
            [s(x + pad + (fx + 1) * cell), s(y + pad + (fy + 1) * cell),
             s(x + pad + (fx + 6) * cell), s(y + pad + (fy + 6) * cell)],
            fill=(255, 255, 255, 255),
        )
        draw.rectangle(
            [s(x + pad + (fx + 2) * cell), s(y + pad + (fy + 2) * cell),
             s(x + pad + (fx + 5) * cell), s(y + pad + (fy + 5) * cell)],
            fill=ink,
        )


# ---------------------------------------------------------------- scene
def render():
    # -- background: diagonal navy gradient + soft blue/indigo glows
    small = Image.new("RGB", (300, 158))
    spx = small.load()
    stops = [(0.0, NAVY_DEEP), (0.45, NAVY), (0.75, NAVY_BLUE), (1.0, (10, 16, 48))]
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

    glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([s(760), s(-260), s(1420), s(400)], fill=(79, 70, 229, 110))   # indigo, top-right
    gd.ellipse([s(-320), s(380), s(320), s(950)], fill=(29, 78, 216, 95))      # blue, bottom-left
    gd.ellipse([s(880), s(330), s(1300), s(700)], fill=(124, 58, 237, 55))     # violet, mid-right
    img.alpha_composite(glow.filter(ImageFilter.GaussianBlur(s(90))))

    d = ImageDraw.Draw(img)
    # decorative rings + dot grids
    for r, a in ((120, 26), (185, 18)):
        d.ellipse([s(1150 - r), s(-70 - r), s(1150 + r), s(-70 + r)],
                  outline=(165, 180, 252, a), width=s(1))

    # ------------------------------------------------ left column
    # live badge
    def _badge(dd):
        pill(dd, 72, 56, "LIVE CLASSROOM Q&A", font(700, 16), (199, 210, 254, 255),
             fill=(99, 102, 241, 46), outline=(150, 160, 255, 90), padx=30, h=38, tracking=2)
    overlay(img, _badge)
    d = ImageDraw.Draw(img)
    d.ellipse([s(83), s(70), s(93), s(80)], fill=(*GREEN, 255))

    tracked_text(d, 72, 126, "FOR TEACHERS & STUDENTS", font(800, 18), (147, 197, 253, 255), 4)

    # wordmark: Doubt (white) + Box (blue->indigo->violet gradient)
    f_word = font(800, 104)
    d.text((s(70), s(150)), "Doubt", font=f_word, fill=(*WHITE, 255))
    w_doubt = d.textlength("Doubt", font=f_word) / SS
    gradient_text(img, 70 + w_doubt - 2, 150, "Box", f_word,
                  [(0.0, SKY), (0.55, INDIGO), (1.0, VIOLET)])
    d = ImageDraw.Draw(img)

    # tagline
    f_tag = font(700, 37)
    d.text((s(72), s(282)), "Ask doubts without fear.", font=f_tag, fill=(*WHITE, 255))
    gradient_text(img, 72, 330, "Teach without guessing.", f_tag,
                  [(0.0, (125, 211, 252)), (0.6, INDIGO_LIGHT), (1.0, VIOLET)])
    d = ImageDraw.Draw(img)

    # description
    f_desc = font(500, 21)
    desc = ("Create a class in seconds. Students join via QR code "
            "and ask questions anonymously — live.")
    for i, line in enumerate(wrap(d, desc, f_desc, 560)):
        d.text((s(72), s(396 + i * 31)), line, font=f_desc, fill=(*MUTED, 255))

    # feature chips
    def _chips(dd):
        x = 72
        for label in ("✓ Anonymous questions", "✓ QR or code to join", "✓ Real-time answers"):
            x = pill(dd, x, 486, label, font(600, 15), (219, 229, 255, 255),
                     fill=(255, 255, 255, 18), outline=(255, 255, 255, 42), padx=13, h=34) + 10
    overlay(img, _chips)
    d = ImageDraw.Draw(img)

    # url pill
    def _url(dd):
        pill(dd, 72, 538, "doubtbox-39044.web.app  →", font(700, 19), (191, 219, 254, 255),
             fill=(13, 22, 66, 200), outline=(120, 140, 255, 110), padx=18, h=42)
    overlay(img, _url)

    # ------------------------------------------------ right: dashboard card
    CX, CY, CW, CH = 688, 78, 440, 492
    shadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    rrect(ImageDraw.Draw(shadow), (CX, CY + 16, CX + CW, CY + CH + 16), 26, fill=(2, 4, 20, 130))
    img.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(s(22))))

    card = Image.new("RGBA", (s(CW), s(CH)), (0, 0, 0, 0))
    grad = h_gradient(s(CW), s(CH), [(0.0, (19, 27, 69)), (1.0, (12, 17, 48))]).convert("RGBA")
    cmask = Image.new("L", card.size, 0)
    ImageDraw.Draw(cmask).rounded_rectangle([0, 0, card.width - 1, card.height - 1],
                                            radius=s(26), fill=255)
    card.paste(grad, (0, 0), cmask)
    cd = ImageDraw.Draw(card)
    cd.rounded_rectangle([0, 0, card.width - 1, card.height - 1], radius=s(26),
                         outline=(165, 180, 252, 90), width=s(2))
    img.alpha_composite(card, (s(CX), s(CY)))
    d = ImageDraw.Draw(img)
    PX = CX + 24  # card content x

    paste_logo_tile(img, PX, CY + 22, 46, radius=12)
    d.text((s(PX + 62), s(CY + 24)), "Physics — Chapter 5", font=font(700, 21), fill=(*WHITE, 255))
    d.text((s(PX + 62), s(CY + 52)), "Live classroom", font=font(500, 15), fill=(*MUTED, 255))

    def _live(dd):
        pill(dd, CX + CW - 24 - 86, CY + 24, "● LIVE", font(800, 13), (134, 239, 172, 255),
             fill=(34, 197, 94, 38), outline=(74, 222, 128, 90), padx=12, h=28)
        dd.line([s(PX), s(CY + 86), s(CX + CW - 24), s(CY + 86)], fill=(255, 255, 255, 28), width=s(1))
    overlay(img, _live)
    d = ImageDraw.Draw(img)

    # stats row
    stats = [("12", "TOTAL", INDIGO_LIGHT), ("8", "SOLVED", GREEN), ("4", "PENDING", AMBER)]
    sw = (CW - 48 - 20) / 3
    for i, (num, label, color) in enumerate(stats):
        bx = PX + i * (sw + 10)
        def _stat(dd, bx=bx, color=color, num=num, label=label):
            rrect(dd, (bx, CY + 100, bx + sw, CY + 154), 14,
                  fill=(255, 255, 255, 16), outline=(255, 255, 255, 30), width=s(1))
            dd.text((s(bx + 14), s(CY + 108)), num, font=font(800, 22), fill=(*color, 255))
            dd.text((s(bx + 14), s(CY + 134)), label, font=font(700, 11), fill=(*MUTED, 255))
        overlay(img, _stat)
    d = ImageDraw.Draw(img)

    # question bubbles
    bubbles = [
        ("?", [(56, 189, 248), (99, 102, 241)], "Why is acceleration negative?",
         "Anonymous student · just now", "PENDING", AMBER),
        ("?", [(167, 139, 250), (124, 58, 237)], "Can you re-explain Kirchhoff’s law?",
         "Anonymous student · 2m ago", "SOLVED", GREEN),
        ("person", [(100, 116, 181), (71, 85, 133)], "Please explain step 2 again",
         "Anonymous student · 4m ago", "ANONYMOUS", BLUE_SOFT),
    ]
    by = CY + 170
    for glyph, stops, qtext, meta, ptext, pcolor in bubbles:
        def _bubble(dd, by=by, ptext=ptext, pcolor=pcolor):
            rrect(dd, (PX, by, CX + CW - 24, by + 64), 16,
                  fill=(255, 255, 255, 15), outline=(255, 255, 255, 32), width=s(1))
            tw = dd.textlength(ptext, font=font(800, 11)) / SS + 20
            rrect(dd, (CX + CW - 24 - 10 - tw, by + 36, CX + CW - 24 - 10, by + 56), 10,
                  fill=(*pcolor, 38), outline=(*pcolor, 120), width=s(1))
            dd.text((s(CX + CW - 24 - 10 - tw + 10), s(by + 40)), ptext,
                    font=font(800, 11), fill=(*pcolor, 255))
        overlay(img, _bubble)
        d = ImageDraw.Draw(img)
        avatar(img, PX + 34, by + 32, 36, [(0.0, stops[0]), (1.0, stops[1])], glyph)
        d = ImageDraw.Draw(img)
        d.text((s(PX + 64), s(by + 11)), qtext, font=font(600, 17), fill=(*WHITE, 255))
        d.text((s(PX + 64), s(by + 38)), meta, font=font(500, 13), fill=(*MUTED, 255))
        by += 74

    # QR join row
    d = ImageDraw.Draw(img)
    qr_box = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    draw_qr(ImageDraw.Draw(qr_box), PX, CY + 392, 74)
    img.alpha_composite(qr_box)
    d = ImageDraw.Draw(img)
    d.text((s(PX + 92), s(CY + 402)), "Join this class", font=font(700, 19), fill=(*WHITE, 255))
    d.text((s(PX + 92), s(CY + 430)), "Scan — no sign-up needed", font=font(500, 15),
           fill=(*MUTED, 255))

    # floating badges over the card corners
    def _float1(dd):
        pill(dd, 940, 58, "Anonymous questions", font(700, 15), (255, 255, 255, 255),
             fill=(15, 23, 77, 235), outline=(150, 160, 255, 110), padx=42, h=38)
    overlay(img, _float1)
    avatar(img, 961, 77, 26, [(0.0, SKY), (1.0, INDIGO)])
    def _float2(dd):
        pill(dd, 596, 538, "Doubts solved live", font(700, 15), (255, 255, 255, 255),
             fill=(15, 23, 77, 235), outline=(150, 160, 255, 110), padx=44, h=38)
        dd.ellipse([s(608), s(545), s(628), s(565)], fill=(*GREEN, 255))
    overlay(img, _float2)
    d = ImageDraw.Draw(img)
    d.text((s(613), s(550)), "✓", font=font(800, 13), fill=(6, 40, 24, 255))

    # bottom gradient bar
    bar = h_gradient(W, s(8), [(0.0, SKY), (0.5, INDIGO), (1.0, VIOLET)])
    img.paste(bar, (0, H - s(8)))

    return img.convert("RGB").resize((LOGICAL_W, LOGICAL_H), Image.LANCZOS)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--output", default=str(ROOT / "og-image.png"))
    args = ap.parse_args()
    out = Path(args.output)
    render().save(out, "PNG", optimize=True)
    print(f"Wrote {out} (1200x630)")


if __name__ == "__main__":
    main()
