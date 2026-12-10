// Renders every brand kit piece in every size and state on one static page, screenshots it
// at phone, tablet and desktop widths, and fails on horizontal overflow or console errors.
// Sections are independent: each BR3 part adds its own entry to `sections` and nothing else.
// No preview server and no network: the page is bundled with esbuild and served from memory.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright";

const root = path.resolve(import.meta.dirname, "..");
const output =
  process.env.SHARPEN_SCREENSHOTS ||
  path.join(os.tmpdir(), "sharpen-brand-kit");

/** One entry per kit part: `source` is the body of a React component named `Section`. */
const sections = [
  {
    name: "BR3a core",
    imports: `
import { CalendarDays, DoorOpen, Shirt, MapPin } from "lucide-react";
import { useState } from "react";
import { AnswerControl, Crest, FactsRow, GameHero, JerseyDisc } from "./web/brand";
import { Badge } from "./web/ui";`,
    source: `
const teams = [
  { name: "Blue Team", colour: "#2557b8" },
  { name: "Wolves" },
  { name: "Owls", colour: "#c9973a" },
  { name: "Ice Hogs", logoUrl: "/brand/four-favicon-32.svg" },
];
const sizes = [24, 32, 40, 44, 48, 92];
const states = ["notMarked", "here", "late", "noShow", "excused"];
const opts3 = [{ value: "in", label: "In" }, { value: "maybe", label: "Maybe" }, { value: "out", label: "Out" }];
function Answers() {
  const [a, setA] = useState("maybe");
  const [b, setB] = useState(null);
  return (<>
    <AnswerControl label="Your answer" options={opts3} value={a} onChange={setA} />
    <AnswerControl label="Going" options={[opts3[0], opts3[2]]} value={b} onChange={setB} />
  </>);
}
function Section() {
  return (<section data-section="BR3a core">
    <h2>Crest</h2>
    <div className="row">{[22, 48, 56].flatMap((s) => teams.map((t) => <Crest key={s + t.name} team={t} size={s} />))}</div>
    <h2>Jersey disc</h2>
    {["7", "00", "93"].map((n) => (
      <div className="row" key={n}>{sizes.map((s) => <JerseyDisc key={s} number={n} size={s} />)}
        <JerseyDisc number={n} variant="me" size={48} /><JerseyDisc number="" variant="gap" size={48} /></div>))}
    <div className="row">{sizes.map((s) => <JerseyDisc key={s} number="00" size={s} variant="gap" />)}</div>
    {sizes.map((s) => (<div className="row" key={s}>{states.map((st) => <JerseyDisc key={st} number="00" size={s} rollCall={st} />)}
      {states.map((st) => <JerseyDisc key={"me" + st} number="7" size={s} variant="me" rollCall={st} />)}
      <JerseyDisc number="7" size={s} variant="me" /><JerseyDisc number="" size={s} variant="gap" rollCall="here" /></div>))}
    <h2>Game hero</h2>
    <GameHero left={teams[0]} right={teams[1]} top={{ icon: CalendarDays, text: "Tomorrow \\u00b7 Thu Dec 10" }} under="Puck drop in 2 h" rink="Rink 2 at Oak Arena"><b style={{fontSize:"3rem"}}>10:15 PM</b></GameHero>
    <GameHero left={teams[2]} right={teams[3]} top={{ text: "Final" }} rink="Rink 1"><b style={{fontSize:"3rem"}}>5-3</b></GameHero>
    <h2>Facts</h2>
    <FactsRow items={[{ icon: CalendarDays, text: "Thu Dec 10, 10:15 PM" }, { icon: MapPin, text: "Rink 2 at Oak Arena" }, { icon: DoorOpen, text: "Locker room 3" }, { icon: Shirt, text: "Dark jersey" }]} />
    <h2>Answer</h2>
    <Answers />
    <h2>Badges, chosen, rail</h2>
    <div className="row"><Badge fill="warning">Low</Badge><Badge fill="danger">Empty</Badge><Badge fill="neutral">Excused</Badge><Badge tone="success">Sharpened</Badge>
      <button className="button">Normal</button><button className="button is-chosen" aria-pressed="true">Chosen</button></div>
    <div className="rail" style={{padding:"0.75rem 1rem"}}>Needs your answer</div>
    <div className="rail rail--alert" style={{padding:"0.75rem 1rem"}}>Alert</div>
  </section>);
}`,
  },
  {
    name: "BR3b data",
    imports: `
import { CapacityTicks, DayBlock, HeadcountBar, IceSheet, SegmentScore, SegmentTime } from "./web/brand/data";`,
    source: `
function Section() {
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
        await page
          .locator(".nr-capacity__ticks")
          .nth(1)
          .locator("i.on")
          .count(),
        1,
        "partially filled tick row",
      );
      assert.equal(
        await page.locator(".nr-capacity__ticks").nth(1).locator("i").count(),
        2,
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

const entry = `
import { createRoot } from "react-dom/client";
${sections.map((s) => s.imports).join("\n")}
${sections.map((s, i) => s.source.replace(/\bSection\b/g, `Section${i}`)).join("\n")}
createRoot(document.getElementById("root")).render(<>${sections.map((_, i) => `<Section${i} />`).join("")}</>);
`;

const bundle = await build({
  stdin: { contents: entry, resolveDir: root, loader: "tsx" },
  bundle: true,
  write: false,
  outdir: "out",
  format: "esm",
  jsx: "automatic",
  target: "es2022",
  loader: { ".svg": "dataurl", ".woff2": "dataurl" },
  logLevel: "error",
});
const files = new Map(
  bundle.outputFiles.map((f) => [path.basename(f.path), f]),
);
const js = files.get("stdin.js");
const css = files.get("stdin.css");
assert(js, "bundle produced no script");

const page = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Brand kit</title>
<link rel="stylesheet" href="/web/styles.css"><link rel="stylesheet" href="/kit.css">
<style>@layer features{body{padding:1rem}h2{margin:1.25rem 0 .5rem}.row{display:flex;flex-wrap:wrap;align-items:center;gap:.75rem;padding:.4rem 0}.kit{padding:1rem}.kit-pad{display:grid;gap:1.25rem;padding:1.25rem}.kit-row{display:flex;flex-wrap:wrap;align-items:flex-end;gap:1.5rem}}</style>
</head><body><div id="root"></div><script type="module" src="/kit.js"></script></body></html>`;

const static_ = {
  "/": ["text/html", page],
  "/kit.js": ["text/javascript", js.text],
  "/kit.css": ["text/css", css?.text ?? ""],
};
const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://x").pathname;
  const hit = static_[url];
  if (hit) return res.writeHead(200, { "content-type": hit[0] }).end(hit[1]);
  const file = url.startsWith("/web/")
    ? path.join(root, url)
    : path.join(root, "public", url);
  try {
    const body = await fs.readFile(file);
    const type = file.endsWith(".css")
      ? "text/css"
      : file.endsWith(".woff2")
        ? "font/woff2"
        : file.endsWith(".svg")
          ? "image/svg+xml"
          : "application/octet-stream";
    res.writeHead(200, { "content-type": type }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const isOrigin = (url) => {
  try {
    return new URL(url).origin === origin;
  } catch {
    return false;
  }
};

await fs.mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true });
const failures = [];
try {
  for (const [name, width, height] of [
    ["phone", 390, 844],
    ["tablet", 820, 1180],
    ["desktop", 1440, 1000],
  ]) {
    const context = await browser.newContext({
      viewport: { width, height },
      reducedMotion: "reduce",
    });
    const tab = await context.newPage();
    const errors = [];
    tab.on("pageerror", (e) => errors.push(e.message));
    tab.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    const external = [];
    tab.on("request", (r) => {
      if (!isOrigin(r.url()) && !/^(data|blob):/.test(r.url()))
        external.push(r.url());
    });
    await tab.route("**/*", (route) =>
      isOrigin(route.request().url()) ? route.continue() : route.abort(),
    );
    await tab.goto(origin);
    await tab.waitForSelector("[data-section]");
    await tab.evaluate(() => document.fonts.ready);
    const overflow = await tab.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    if (overflow > 0)
      failures.push(`${name}: horizontal overflow ${overflow}px`);
    if (external.length)
      failures.push(`${name}: external requests ${external.join(", ")}`);
    const discs = await tab.locator(".jersey-disc").count();
    if (discs < 6 * 12) failures.push(`${name}: only ${discs} jersey discs`);
    if (errors.length) failures.push(`${name}: ${errors.join("; ")}`);
    // Keyboard: arrows move and choose in the answer group.
    if (name === "phone") {
      const group = tab.getByRole("radiogroup", { name: "Your answer" });
      await group.getByRole("radio", { name: "Maybe" }).focus();
      await tab.keyboard.press("ArrowRight");
      const chosen = await group.locator(".is-chosen").textContent();
      if ((chosen ?? "").trim() !== "Out")
        failures.push(`answer: arrow chose "${chosen}"`);
    }
    for (const section of sections) {
      try {
        await section.check?.(tab);
      } catch (e) {
        failures.push(`${name}: ${section.name}: ${e.message}`);
      }
    }
    await tab.screenshot({
      path: path.join(output, `br3a-${name}-${width}.png`),
      fullPage: true,
    });
    await context.close();
  }
} finally {
  await browser.close();
  server.close();
}
assert.deepEqual(failures, [], failures.join("\n"));
console.log(`brand kit check passed; screenshots in ${output}`);
