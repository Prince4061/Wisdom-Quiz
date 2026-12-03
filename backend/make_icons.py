"""Generate crisp PWA app icons (192x192 and 512x512) using Pillow."""

import os
from PIL import Image, ImageDraw, ImageFont

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUBLIC_DIR = os.path.join(ROOT_DIR, "frontend", "public")


def make_icon(size: int, out_path: str):
    img = Image.new("RGBA", (size, size), (11, 17, 32, 255))
    draw = ImageDraw.Draw(img)

    # Outer blue ring
    pad = int(size * 0.08)
    draw.ellipse([pad, pad, size - pad, size - pad], fill=(29, 78, 216, 255))

    # Inner buzzer button circle (crimson/amber glow)
    pad2 = int(size * 0.18)
    draw.ellipse([pad2, pad2, size - pad2, size - pad2], fill=(239, 68, 68, 255), outline=(255, 255, 255, 220), width=max(4, size // 48))

    # Highlight arc
    pad3 = int(size * 0.25)
    draw.ellipse([pad3, pad3, size - pad3, size - pad3], fill=(220, 38, 38, 255))

    # Draw "W" in center
    font_size = int(size * 0.34)
    try:
        font = ImageFont.truetype("arialbd.ttf", font_size)
    except OSError:
        font = ImageFont.load_default()

    text = "W"
    bbox = draw.textbbox((0, 0), text, font=font)
    tw = bbox[2] - bbox[0]
    th = bbox[3] - bbox[1]
    tx = (size - tw) / 2 - bbox[0]
    ty = (size - th) / 2 - bbox[1]
    draw.text((tx, ty), text, fill=(255, 255, 255, 255), font=font)

    img.save(out_path, "PNG")
    print(f"Created {out_path}")


if __name__ == "__main__":
    os.makedirs(PUBLIC_DIR, exist_ok=True)
    make_icon(192, os.path.join(PUBLIC_DIR, "icon-192.png"))
    make_icon(512, os.path.join(PUBLIC_DIR, "icon-512.png"))
