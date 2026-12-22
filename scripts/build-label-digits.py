# /// script
# dependencies = ["fonttools==4.69.1", "brotli==1.2.1"]
# ///
"""Extract SharpenUI's tabular Archivo numerals for offline skate labels."""

import json
from pathlib import Path

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parents[1]


def digits():
    # Match .jersey-disc in packages/ui/src/jersey-disc.css. The OFL and the
    # copyright notice accompany the source face in public/fonts.
    source = TTFont(ROOT / "public/fonts/archivo-latin.woff2")
    font = instantiateVariableFont(source, {"wght": 850, "wdth": 76})
    cmap = font.getBestCmap()
    names = [cmap[ord(digit)] for digit in "0123456789"]
    # Apply the face's tabular substitution instead of assuming glyph names.
    gsub = font["GSUB"].table
    feature = next(f for f in gsub.FeatureList.FeatureRecord if f.FeatureTag == "tnum")
    for index in feature.Feature.LookupListIndex:
        for table in gsub.LookupList.Lookup[index].SubTable:
            names = [table.mapping.get(name, name) for name in names]

    advance, = {font["hmtx"][name][0] for name in names}
    top = max(font["glyf"][name].yMax for name in names)
    bottom = min(font["glyf"][name].yMin for name in names)
    glyphs = font.getGlyphSet()
    outlines = []
    for name in names:
        pen = SVGPathPen(glyphs, ntos=lambda n: f"{round(n, 1):g}")
        glyphs[name].draw(TransformPen(pen, (1, 0, 0, -1, 0, top)))
        outlines.append(pen.getCommands())
    return {
        "height": top - bottom,
        "advance": advance - round(font["head"].unitsPerEm * 0.01),
        "paths": outlines,
    }


if __name__ == "__main__":
    data = json.dumps(digits(), indent=2)
    (ROOT / "src/label-digits.json").write_text(data + "\n")
