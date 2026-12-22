"""產生 App 圖示（槓鈴＋向上箭頭）。改圖示時跑一次：python tools/make_icons.py"""
from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "icons"
BG = (17, 20, 24)
BAR = (232, 236, 241)
UP = (57, 196, 122)


def draw(size: int) -> Image.Image:
    s = size / 512
    im = Image.new("RGB", (size, size), BG)
    d = ImageDraw.Draw(im)
    # 槓
    d.rounded_rectangle([96 * s, 300 * s, 416 * s, 324 * s], radius=10 * s, fill=BAR)
    # 槓片（左右各兩片）
    for x0, h in ((112, 150), (156, 110)):
        for x in (x0, 512 - x0 - 32):
            d.rounded_rectangle([x * s, (312 - h / 2) * s, (x + 32) * s, (312 + h / 2) * s], radius=8 * s, fill=BAR)
    # 向上箭頭
    d.polygon([(256 * s, 96 * s), (326 * s, 176 * s), (186 * s, 176 * s)], fill=UP)
    d.rectangle([236 * s, 170 * s, 276 * s, 236 * s], fill=UP)
    return im


def main() -> None:
    OUT.mkdir(exist_ok=True)
    big = draw(1024)
    for n in (180, 192, 512):
        big.resize((n, n), Image.LANCZOS).save(OUT / f"icon-{n}.png")
    print("ok", [p.name for p in OUT.glob("*.png")])


if __name__ == "__main__":
    main()
