# /// script
# dependencies = ["fonttools==4.69.1", "brotli==1.2.1"]
# ///
"""Outlines for the level lines of the Discord pictures: Inter 700, and the name in Archivo.

Everything that climbs comes from src/pictures/glyphs.json, as on the tickets.
"""

import json
from pathlib import Path

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parents[1]
CHARACTERS = (
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 .,:/–’″"
)


def outlines(file, axes, characters):
    font = instantiateVariableFont(TTFont(ROOT / "public/fonts" / file), axes)
    cmap = font.getBestCmap()
    k = 1000 / font["head"].unitsPerEm
    glyphs = font.getGlyphSet()
    out = {}
    for ch in characters:
        if ord(ch) not in cmap:
            continue
        name = cmap[ord(ch)]
        pen = SVGPathPen(glyphs, ntos=lambda n: f"{round(n, 1):g}")
        glyphs[name].draw(TransformPen(pen, (k, 0, 0, -k, 0, 0)))
        out[ch] = [round(font["hmtx"][name][0] * k, 1), pen.getCommands()]
    return {"cap": round(font["OS/2"].sCapHeight * k, 1), "glyphs": out}


if __name__ == "__main__":
    data = {
        "facts": outlines("inter-latin.woff2", {"wght": 700}, CHARACTERS),
        "name": outlines("archivo-latin.woff2", {"wght": 850, "wdth": 82}, "Sharpen"),
    }
    (ROOT / "scripts/activity-reel/lettering.json").write_text(
        json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    )
