"""テストに使う顔の絵を動画にする。人の写真は使わず、すべて図形で描く。

python3 scripts/draw-face.py tests/fixtures  (Pillow と ffmpeg が要る。ふだんは作り直さなくてよい)
"""
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter


def face(k: float) -> Image.Image:
    """k は 0 が真顔、1 が歯を見せた笑顔"""
    s2 = 2
    w0, h0 = 640 * s2, 480 * s2
    cx, cy = w0 // 2, h0 // 2 - 10
    im = Image.new("RGB", (w0, h0), (150, 160, 170))
    d = ImageDraw.Draw(im)
    # 肩、首、髪、顔
    d.ellipse((cx - 420, cy + 330, cx + 420, cy + 900), fill=(60, 80, 120))
    d.rectangle((cx - 90, cy + 200, cx + 90, cy + 380), fill=(196, 150, 122))
    d.ellipse((cx - 225, cy - 330, cx + 225, cy + 200), fill=(45, 32, 28))
    d.ellipse((cx - 185, cy - 260, cx + 185, cy + 275), fill=(224, 180, 152))
    im = im.filter(ImageFilter.GaussianBlur(3))
    d = ImageDraw.Draw(im)
    # 鼻と目のまわりの影
    d.polygon([(cx - 22, cy - 60), (cx + 22, cy - 60), (cx + 42, cy + 62), (cx - 42, cy + 62)], fill=(208, 162, 134))
    for s in (-1, 1):
        d.ellipse((cx + s * 82 - 62, cy - 95, cx + s * 82 + 62, cy - 20), fill=(205, 160, 134))
    im = im.filter(ImageFilter.GaussianBlur(10))
    d = ImageDraw.Draw(im)
    for s in (-1, 1):
        ex, ey, sq = cx + s * 82, cy - 55, int(5 * k)
        d.ellipse((ex - 40, ey - 17 + sq, ex + 40, ey + 17 - sq // 2), fill=(245, 243, 240), outline=(70, 45, 38), width=4)
        d.ellipse((ex - 16, ey - 16 + sq, ex + 16, ey + 16 - sq // 2), fill=(75, 48, 34))
        d.ellipse((ex - 7, ey - 7, ex + 7, ey + 7), fill=(10, 8, 8))
        d.arc((ex - 56, ey - 62, ex + 56, ey + 10), 205, 335, fill=(55, 36, 30), width=13)
        d.ellipse((cx + s * 20 - 11, cy + 52, cx + s * 20 + 11, cy + 64), fill=(130, 80, 66))
    d.arc((cx - 40, cy + 25, cx + 40, cy + 72), 20, 160, fill=(178, 128, 104), width=5)
    # 口。笑うほど横に広がり、端が上がる
    width, my, up, n = 70 + 45 * k, cy + 140, 42 * k, 40

    def curve(mid: float) -> list[tuple[float, float]]:
        ts = [-1 + 2 * i / n for i in range(n + 1)]
        return [(cx + t * width, my - up * (t * t) + mid * (1 - t * t)) for t in ts]

    d.polygon(curve(-14 + 4 * k) + curve(18 + 36 * k)[::-1], fill=(186, 92, 88))
    d.polygon(curve(-1 + 2 * k) + curve(1 + 30 * k)[::-1], fill=(246, 242, 236) if k > 0.3 else (110, 45, 45))
    if k > 0.2:
        d.arc((cx - 165, cy + 40, cx - 45, cy + 190), 200, 260, fill=(190, 140, 116), width=5)
        d.arc((cx + 45, cy + 40, cx + 165, cy + 190), 280, 340, fill=(190, 140, 116), width=5)
    return im.resize((640, 480), Image.LANCZOS).filter(ImageFilter.GaussianBlur(0.8))


def movie(path: Path, levels: list[float]) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        for i, k in enumerate(levels):
            face(k).save(f"{tmp}/{i:03}.png")
        subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-framerate", "10", "-i", f"{tmp}/%03d.png",
             "-c:v", "mjpeg", "-q:v", "5", "-pix_fmt", "yuvj420p", "-bitexact", str(path)],
            check=True,
        )


if __name__ == "__main__":
    out = Path(sys.argv[1])
    movie(out / "neutral.mjpeg", [0.0] * 10)
    # 6.5秒の真顔のあと、0.5秒かけて笑い、3秒続ける
    movie(out / "smile.mjpeg", [0.0] * 65 + [i / 5 for i in range(1, 6)] + [1.0] * 30)
