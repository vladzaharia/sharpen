// Renders the brand kit into one static page (no server, no network), screenshots it at phone, tablet
// and desktop widths and asserts nothing overflows sideways. Each package adds its own section below.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright";

const root = path.resolve(import.meta.dirname, "..");
const output =
  process.env.SHARPEN_SCREENSHOTS ||
  "/Users/vlad/kb/projects/sharpen/work/brand/impl/BR3";
const widths = [390, 820, 1440];
await fs.mkdir(output, { recursive: true });

// Sections: a name, the React source that draws it, and checks run in the page.
const sections = [
  {
    name: "data",
    source: `
import { CapacityTicks, DayBlock, HeadcountBar, IceSheet, SegmentScore, SegmentTime } from "${root}/web/brand/data";
export default function Data() {
  return (
    <section className="kit" data-section="data">
      <IceSheet className="kit-pad">
        <div className="kit-row"><SegmentTime time="10:15" period="PM" /><SegmentScore home={5} away={3} /></div>
        <div className="kit-row"><SegmentTime time="9:30" period="AM" size="compact" /><SegmentScore home={12} away={10} size="compact" /><SegmentTime time="11:11" size="compact" /></div>
        <CapacityTicks label="Skaters" filled={15} capacity={15} />
        <CapacityTicks label="Goalies" filled={1} capacity={2} />
        <HeadcountBar counts={{ in: 12, waitlist: 2, maybe: 3, out: 1, noReply: 5 }} />
        <HeadcountBar counts={{ in: 30, maybe: 0, out: 1, noReply: 0 }} />
        <div className="kit-row"><DayBlock weekday="Wed" date={9} /><DayBlock weekday="Thu" date={10} today /><DayBlock weekday="Fri" date={11} /></div>
      </IceSheet>
    </section>
  );
}`,
    async check(page) {
      const widthOf = (selector) =>
        page.$$eval(selector, (nodes) =>
          nodes.map((n) => n.getBoundingClientRect().width),
        );
      const heights = await page.$$eval(".nr-seg--hero", (n) =>
        n.map((e) => e.getBoundingClientRect().height),
      );
      assert.ok(
        heights.every((h) => Math.abs(h - 52) < 1),
        `hero height ${heights}`,
      );
      const compact = await page.$$eval(".nr-seg--compact", (n) =>
        n.map((e) => e.getBoundingClientRect().height),
      );
      assert.ok(
        compact.every((h) => Math.abs(h - 32) < 1),
        `compact height ${compact}`,
      );
      assert.equal(
        await page
          .locator(".nr-seg path")
          .evaluateAll(
            (p) =>
              p.filter((e) => getComputedStyle(e).fill === "rgba(0, 0, 0, 0)")
                .length,
          ),
        0,
        "every segment is filled",
      );
      const bars = await widthOf(".nr-headcount__bar > i");
      assert.ok(
        bars.every((w) => w >= 4),
        `segment widths ${bars}`,
      );
      assert.equal(
        await page
          .locator(".nr-capacity__ticks")
          .first()
          .locator("i.on")
          .count(),
        15,
      );
      assert.equal(
        await page.locator(".nr-headcount__bar").nth(1).locator("i").count(),
        2,
        "zero segments omitted",
      );
      assert.equal(await page.locator(".nr-day--today").count(), 1);
      assert.equal(
        await page
          .locator(".nr-ice")
          .evaluate((e) => getComputedStyle(e).boxShadow),
        "none",
      );
    },
  },
];

const dir = await fs.mkdtemp(path.join(os.tmpdir(), "brand-kit-"));
const entry = path.join(dir, "entry.tsx");
await fs.writeFile(
  entry,
  `${sections.map((_s, i) => `import S${i} from "./section-${i}";`).join("\n")}
import { createRoot } from "react-dom/client";
createRoot(document.getElementById("root")!).render(<>${sections.map((_, i) => `<S${i} />`).join("")}</>);`,
);
for (const [i, s] of sections.entries())
  await fs.writeFile(path.join(dir, `section-${i}.tsx`), s.source);
const bundled = await build({
  entryPoints: [entry],
  bundle: true,
  write: false,
  outdir: dir,
  format: "esm",
  jsx: "automatic",
  nodePaths: [path.join(root, "node_modules")],
  loader: { ".css": "css" },
  external: ["/fonts/*"],
  target: "es2022",
});
const js = bundled.outputFiles.find((f) => f.path.endsWith(".js")).text;
const css = bundled.outputFiles
  .filter((f) => f.path.endsWith(".css"))
  .map((f) => f.text)
  .join("\n");
const base = await fs.readFile(path.join(root, "web/styles.css"), "utf8");
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${base}</style><style>${css}
.kit{padding:1rem}.kit-pad{display:grid;gap:1.25rem;padding:1.25rem}.kit-row{display:flex;flex-wrap:wrap;align-items:flex-end;gap:1.5rem}</style></head><body><div id="root"></div><script type="module">${js.replaceAll("</script", "<\\/script")}</script></body></html>`;
const file = path.join(dir, "kit.html");
await fs.writeFile(file, html);

const browser = await chromium.launch();
try {
  for (const width of widths) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const external = [];
    page.on("request", (r) => {
      if (!r.url().startsWith("file:") && !r.url().startsWith("data:"))
        external.push(r.url());
    });
    await page.goto(`file://${file}`);
    await page.waitForSelector(".kit");
    for (const s of sections) await s.check(page);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    assert.ok(overflow <= 0, `horizontal overflow ${overflow}px at ${width}`);
    await page.screenshot({
      path: path.join(output, `kit-data-${width}.png`),
      fullPage: true,
    });
    await page.close();

    // Reduced motion: the motion classes run no animation and sit at their end state.
    const calm = await browser.newPage({
      viewport: { width, height: 900 },
      reducedMotion: "reduce",
    });
    await calm.goto(`file://${file}`);
    await calm.waitForSelector(".kit");
    const names = await calm.evaluate(() => {
      const probe = document.createElement("div");
      document.body.append(probe);
      return ["nr-enter", "nr-pop", "nr-receipt", "nr-count"].map((c) => {
        probe.className = c;
        return getComputedStyle(probe).animationName;
      });
    });
    assert.deepEqual(names, ["none", "none", "none", "none"]);
    await calm.close();
  }
} finally {
  await browser.close();
  await fs.rm(dir, { recursive: true, force: true });
}
console.log(`brand kit ok: ${widths.join(", ")} px, screenshots in ${output}`);
