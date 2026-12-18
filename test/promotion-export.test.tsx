import { describe, expect, it } from "vitest";
import { pdfPage, rectangle } from "../web/promotion/export-pdf";

// One deflated white RGB pixel. Include binary bytes when checking offsets.
const image = {
  width: 1,
  height: 1,
  data: new Blob([
    Uint8Array.of(120, 156, 251, 255, 255, 63, 0, 5, 253, 2, 254),
  ]),
};
const link = {
  label: "Guide (print)",
  url: "https://example.org/start(game)",
  box: rectangle("110 30 200 100"),
};
const card = rectangle("10 -20 1050 600");

describe("promotion print files", () => {
  it("keeps card size and maps SVG coordinates, including nonzero origins, to PDF points", async () => {
    const page = pdfPage("card", "Trip — café", image, card, [link]);
    expect(page.type).toBe("application/pdf");
    const pdf = await page.text();
    expect(pdf).toContain("/MediaBox [0 0 252 144]");
    expect(pdf).toContain("/Rect [24 108 72 132]");
    expect(pdf).toContain("/URI (https://example.org/start\\(game\\))");
    expect(pdf).toContain("/Title <FEFF");
    expect(pdf).toContain("/PrintScaling /None");

    const bytes = new Uint8Array(await page.arrayBuffer());
    const start = Number(pdf.match(/startxref\n(\d+)/)?.[1]);
    const table = new TextDecoder().decode(bytes.slice(start));
    expect(table.startsWith("xref\n0 8\n")).toBe(true);
    const entries = [...table.matchAll(/^(\d{10}) 00000 n /gm)];
    expect(entries).toHaveLength(7);
    for (const [index, match] of entries.entries()) {
      const offset = Number(match[1]);
      const prefix = new TextDecoder().decode(bytes.slice(offset, offset + 7));
      expect(prefix).toBe(`${index + 1} 0 obj`);
    }
  });

  it("adds an eighth inch of press bleed outside trim and preserves link registration", async () => {
    const pdf = await pdfPage(
      "card-bleed",
      "Players",
      image,
      rectangle("-27.5 -57.5 1125 675"),
      [link],
    ).text();
    expect(pdf).toContain("/MediaBox [0 0 270 162]");
    expect(pdf).toContain("/TrimBox [9 9 261 153]");
    expect(pdf).toContain("/BleedBox [0 0 270 162]");
    expect(pdf).toContain("q 270 0 0 162 0 0 cm /Art Do Q");
    expect(pdf).toContain("/Rect [33 117 81 141]");
  });

  it.each(["cards-letter", "cards-a4"] as const)(
    "reuses one image and repeats the link for all ten cards on %s",
    async (layout) => {
      const pdf = await pdfPage(layout, "Team", image, card, [link]).text();
      expect(pdf.match(/\/Subtype \/Image/g)).toHaveLength(1);
      expect(pdf.match(/252 0 0 144 .* cm \/Art Do/g)).toHaveLength(10);
      expect(pdf.match(/\/Subtype \/Link/g)).toHaveLength(10);
      expect(pdf.match(/ m [\d.]+ [\d.]+ l\n/g)).toHaveLength(18);
      if (layout === "cards-letter") {
        expect(pdf).toContain("/Rect [78 144 126 168]");
        expect(pdf).toContain("/Rect [330 720 378 744]");
      }
    },
  );

  it.each(["letter", "a4"] as const)(
    "centers a proportionally scaled poster inside printer margins on %s",
    async (layout) => {
      const pdf = await pdfPage(
        layout,
        "Trip",
        image,
        rectangle("0 0 1020 1320"),
        [link],
      ).text();
      const [pw, ph] = layout === "letter" ? [612, 792] : [595.2756, 841.8898];
      expect(pdf).toContain(`/MediaBox [0 0 ${pw} ${ph}]`);
      const parts =
        pdf
          .match(/q (.+) cm \/Art Do/)?.[1]
          ?.split(" ")
          .map(Number) ?? [];
      const [w = 0, , , h = 0, x = 0, y = 0] = parts;
      expect(w / h).toBeCloseTo(1020 / 1320, 5);
      expect(2 * x + w).toBeCloseTo(pw, 3);
      expect(2 * y + h).toBeCloseTo(ph, 3);
      expect(Math.min(x, y)).toBeGreaterThanOrEqual(18);
    },
  );

  it("rejects unsafe actions, invalid boxes and misplaced annotations", () => {
    for (const url of [
      "http://example.org",
      "data:text/plain,test",
      "custom:open",
      "https://user:pass@example.org/",
    ]) {
      expect(() =>
        pdfPage("card", "Trip", image, card, [{ ...link, url }]),
      ).toThrow();
    }
    for (const box of [null, "0 0 1", "0 0 -1 8", "0 0 1 Infinity"]) {
      expect(() => rectangle(box)).toThrow();
    }
    expect(() =>
      pdfPage("card", "Trip", image, card, [{ ...link, box: [5, 0, 10, 20] }]),
    ).toThrow();
  });
});
