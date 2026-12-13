# /// script
# dependencies = ["fonttools==4.69.1", "brotli==1.2.1"]
# ///
"""Build the plain and two-tone Sharpen Clock faces with uv."""

from math import atan2, ceil, cos, pi, sin, tan
from pathlib import Path
from sys import argv
from xml.etree import ElementTree

from fontTools.colorLib.builder import ColorPaletteType
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

# Slot Cut's 16-unit artboard has ink between 1 and 15. Keep the same cap
# line, radius and 45-degree cuts. Add a unit above and below for leading.
UNIT = 64
WIDTH = 9.5
ROOT = Path(__file__).resolve().parents[1]

# Starting at the top, a–f run clockwise around the perimeter. g is the middle.
SEGMENTS = (
    "abcdef", "bc", "abged", "abgcd", "fgbc", "afgcd", "afgedc", "abc", "abcdefg", "abcdfg"
)


def digit(number):
    # One has a shoulder. Its stem and both uprights of zero share the blade cut.
    if number == 1:
        yield [(1, 3.875), (3.875, 1), (6.5, 1), (6.5, 6.0625), (3.75, 8.8125), (3.75, 3.875)]
        yield [(3.75, 9.9375), (6.5, 7.1875), (6.5, 15), (3.75, 15)]
        return

    lit = SEGMENTS[number]
    # Leave slightly more space in the two counters of eight.
    thickness, tip = (2.5, 1.8125) if number == 8 else (2.625, 1.875)
    half = thickness / 2

    def end(joined):
        if joined:
            return [(tip + half, -half), (tip, 0), (tip + half, half)]
        return [(tip, -half), (0, tip - half), (0, half)]

    # Top, middle and bottom. Free ends have a single angled terminal.
    for bar, y, left, right in (
        ("a", 1 + half, "f", "b"),
        ("g", 8, "fe", "bc"),
        ("d", 15 - half, "e", "c"),
    ):
        if bar in lit:
            start = end(set(left).intersection(lit))
            finish = end(set(right).intersection(lit))
            yield [(x, y + dy) for x, dy in start] + [(WIDTH - x, y - dy) for x, dy in finish]

    for bar in "fbec":
        if bar not in lit:
            continue
        upper = bar in "fb"
        joined = ("a" if upper else "d") in lit
        top = 1 + tip + half
        if joined:
            edge = [(0, top), (half, 1 + tip), (thickness, top)]
        else:
            edge = [(0, 2.75), (1.75, 1), (thickness, 1)]
        mid = [(thickness, 7.625 - half), (half, 7.625), (0, 7.625 - half)]
        if not upper:
            edge = [(x, 16 - y) for x, y in edge]
            mid = [(x, 16 - y) for x, y in mid]
        if bar in "bc":
            edge = [(WIDTH - x, y) for x, y in edge]
            mid = [(WIDTH - x, y) for x, y in mid]
        if number == 0:
            left = 0 if bar in "fe" else WIDTH - thickness
            y = 8.75 if upper else 9.875
            mid = [(x, y - (x - left)) for x, _ in (edge[-1], edge[0])]
        yield edge + mid


def contour(pen, points, bearing):
    """Round each vertex with tangent quadratic arcs, at most 45 degrees each."""
    def pos(p):
        return round((p.real + bearing) * UNIT), round((15 - p.imag) * UNIT)

    # Screen coordinates, clockwise outer contours.
    vertices = [complex(x, y) for x, y in points]
    if sum((a.conjugate() * b).imag for a, b in zip(vertices[-1:] + vertices[:-1], vertices)) < 0:
        vertices.reverse()
    for i, b in enumerate(vertices):
        a, c = vertices[i - 1], vertices[(i + 1) % len(vertices)]
        u, v = (b - a) / abs(b - a), (c - b) / abs(c - b)
        turn = v / u
        angle = atan2(turn.imag, turn.real)
        count = ceil(abs(angle) / (pi / 4))
        delta = angle / count
        rotation = complex(cos(delta), sin(delta))
        radius = min(0.375, min(abs(b - a), abs(c - b)) / (2 * tan(abs(angle) / 2)))
        p = b - u * radius * tan(abs(angle) / 2)
        (pen.lineTo if i else pen.moveTo)(pos(p))
        reach = radius * tan(abs(delta) / 2)
        for _ in range(count):
            control = p + u * reach
            u *= rotation
            p = control + u * reach
            pen.qCurveTo(pos(control), pos(p))
    pen.closePath()


def cut(points, direction, limit):
    """Keep one side of the 45-degree line x + y = constant."""
    kept = []
    for a, b in zip(points[-1:] + points[:-1], points):
        start, end = direction * sum(a) - limit, direction * sum(b) - limit
        if start * end < 0:
            t = start / (start - end)
            kept.append(tuple(x + t * (y - x) for x, y in zip(a, b)))
        if end <= 0:
            kept.append(b)
    return kept


def inlay(number):
    """Cut a small blade from the foot of an existing stroke."""
    body = list(digit(number))
    # Most figures have a bottom bar. The 1, 4 and 7 end in an upright.
    foot = max(body, key=lambda path: min(y for _, y in path))
    body.remove(foot)
    direction = -1 if number in (1, 4, 7) else 1
    # Match the ink area on the square 1, the joined corners and the free ends.
    width = 1.8125 if "e" in SEGMENTS[number] else 1.625
    if number == 1:
        width = 2.75
    edge = min(direction * sum(p) for p in foot) + width
    # The gap keeps the cut visible even when the whole display is lime.
    body.append(cut(foot, -direction, -edge - 0.75))
    return body, cut(foot, direction, edge)


def blade_color(path):
    blade = ElementTree.parse(ROOT / path).find(".//*[@id='blade']")
    rgb = bytes.fromhex(blade.attrib["fill"].removeprefix("#"))
    return [tuple(channel / 255 for channel in rgb) + (1.0,)]


def build(path, color=False):
    font = FontBuilder(18 * UNIT, isTTF=True)
    cmap = {}
    metrics = {".notdef": (11 * UNIT, 0)}
    outlines = {".notdef": TTGlyphPen(None).glyph()}

    def add(chars, name, advance, bearing, paths):
        pen = TTGlyphPen(None)
        for points in paths:
            contour(pen, points, bearing)
        glyph = pen.glyph()
        glyph.recalcBounds(None)
        outlines[name] = glyph
        metrics[name] = (round(advance * UNIT), glyph.xMin)
        for char in chars:
            cmap[ord(char)] = name

    layers = {}
    for n in range(10):
        add(str(n), f"d{n}", 11, 0.75, digit(n))
        if color:
            body, blade = inlay(n)
            add("", f"body{n}", 11, 0.75, body)
            add("", f"blade{n}", 11, 0.75, [blade])
            # COLR's foreground index follows the product or team text color.
            layers[f"d{n}"] = [(f"body{n}", 0xFFFF), (f"blade{n}", 0)]
    dots = [[(0, y), (2.5, y), (2.5, y + 2.5), (0, y + 2.5)] for y in (4, 9.5)]
    dash = [(0, 9.25), (0, 8.125), (1.375, 6.75), (6, 6.75), (6, 7.875), (4.625, 9.25)]
    add(":", "colon", 5, 1.25, dots)
    add("-–", "endash", 9, 1.5, [dash])
    font.setupGlyphOrder(list(outlines))
    font.setupCharacterMap(cmap)
    font.setupGlyf(outlines)
    if color:
        font.setupCOLR(layers, version=0)
        font.setupCPAL(
            [
                blade_color("assets/interface/slot-cut.svg"),
                blade_color("public/app-icons/launcher/ink.svg"),
            ],
            paletteTypes=[
                ColorPaletteType.USABLE_WITH_DARK_BACKGROUND,
                ColorPaletteType.USABLE_WITH_LIGHT_BACKGROUND,
            ],
        )
    font.setupHorizontalMetrics(metrics)
    font.setupHorizontalHeader(ascent=16 * UNIT, descent=-2 * UNIT)
    family = "Sharpen Clock Blade" if color else "Sharpen Clock"
    font.setupNameTable({
        "familyName": family,
        "styleName": "Regular",
        "fullName": family,
        "psName": family.replace(" ", ""),
        "version": "Version 1.0",
        "designer": "Sharpen",
    })
    font.setupOS2(
        sTypoAscender=16 * UNIT, sTypoDescender=-2 * UNIT,
        usWinAscent=16 * UNIT, usWinDescent=2 * UNIT,
        sCapHeight=14 * UNIT, sxHeight=14 * UNIT,
    )
    font.setupPost()
    # Fixed OpenType timestamp (2026-12-13) for reproducible output.
    font.font.recalcTimestamp = False
    font.font["head"].created = font.font["head"].modified = 3879964800
    if path.suffix == ".woff2":
        font.font.flavor = "woff2"
    elif path.suffix != ".ttf":
        raise ValueError("Choose a .woff2 or .ttf file.")
    font.save(path)


if __name__ == "__main__":
    plain = Path(argv[1]) if len(argv) > 1 else ROOT / "public/fonts/sharpen-clock.woff2"
    build(plain)
    build(plain.with_stem(plain.stem + "-blade"), color=True)
