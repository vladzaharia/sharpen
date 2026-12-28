# /// script
# dependencies = ["fonttools==4.69.1", "brotli==1.2.1"]
# ///
"""Keeps the hyphen of the text font at its own width among even digits.

Inter widens the hyphen to a digit's width with tabular numbers, so "Drop-in" in
a table or beside a time reads "Drop - in". The minus sign keeps its even width.

    uv run scripts/build-text-font.py
"""

from pathlib import Path

from fontTools.ttLib import TTFont

FONT = Path(__file__).resolve().parents[1] / "public/fonts/inter-latin.woff2"

font = TTFont(FONT, recalcTimestamp=False)
table = font["GSUB"].table
lookups = {
    index
    for record in table.FeatureList.FeatureRecord
    if record.FeatureTag == "tnum"
    for index in record.Feature.LookupListIndex
}
dropped = [
    subtable.mapping.pop(glyph)
    for index in lookups
    for part in table.LookupList.Lookup[index].SubTable
    for subtable in [getattr(part, "ExtSubTable", part)]
    for glyph in ("hyphen", "hyphen.case")
    if glyph in subtable.mapping
]
if dropped:
    font.save(FONT)
print(f"{len(dropped)} glyphs keep their own width, {FONT.stat().st_size} bytes")
