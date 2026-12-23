// Renders every brand kit piece in every size and state on one static page, screenshots it
// at phone, tablet and desktop widths, and fails on horizontal overflow or console errors.
// No preview server and no network: the page is bundled with esbuild and served from memory.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { fixtureMedia } from "./browser-media.mjs";
import { chromium } from "./browsers.mjs";
import { checkHockeyMotion } from "./motion-browser-check.mjs";
import { writePartStyles } from "./ui-styles.ts";

const root = path.resolve(import.meta.dirname, "..");
const output =
  process.env.SHARPEN_SCREENSHOTS ||
  path.join(os.tmpdir(), "sharpen-brand-kit");

/** One entry per kit part: `source` is the body of a React component named `Section`. */
const sections = [
  {
    name: "Shared game and session",
    imports: `
import { LineDiagram, SessionHero, TacticalRink } from "./web/brand";`,
    source: `
const startsAt = Date.UTC(2026,11,13,5,30) / 1000;
const game = {
  left: {name:"Ice Owls", logoUrl:"/team-logos/1.png"},
  right: {name:"Northshore", logoUrl:"/team-logos/2.png"},
  startsAt, timeZone:"America/Los_Angeles", now:startsAt - 38*60,
  rink:"Iceplex · Rink 2", lockerRoom:"4", jersey:"dark",
};
const shifts = [
  {position:"LW",number:"7",name:"Sam Ortiz"},
  {position:"C",number:"19",name:"Kim Lee"},
  {position:"RW",number:"12",name:"Jo Park",lateMinutes:15},
  {position:"LD",number:"88",name:"Alex Wu"},
  {position:"RD",number:"31",name:"Riley Fox"},
];
function Section() {
  const [chosen,choose] = useState("in");
  const [filled,fill] = useState(false);
  const [count,review] = useState(3);
  const [score,finish] = useState(null);
  const [minutes,tick] = useState(38);
  const [puckDrop,reschedule] = useState(startsAt);
  const [players,answer] = useState(9);
  const slots = [...shifts, {position:"G",name:filled?"Cole Reed":null,number:filled?"00":null,onSelect:()=>fill(!filled)}];
  return (
    <section data-section="sport">
      <div data-match><GameHero {...game} startsAt={puckDrop} now={puckDrop - minutes*60} score={score} /></div>
      <div className="kit-content">
        <div className="kit-grid">
          <div className="kit-tools">
            <div className="kit-row">
              <JerseyDisc number="19" size={44}/><b>Kim Lee</b><LineDiagram position="C" />
            </div>
            <AnswerControl label="Availability" options={opts3} value={chosen} onChange={choose}/>
            <HeadcountBar counts={{in:players,maybe:0,out:2,noReply:10-players}} roll />
            <AnswerControl label="Closed" options={opts3} value="in" disabled onChange={choose}/>
          </div>
          <TacticalRink slots={slots} />
        </div>
      </div>
      <div data-session><SessionHero title="Saturday skate" when="Tonight · 7–9 PM" rink={game.rink} staff="Kim Lee" reviewed={count} total={4} heading="h2" /></div>
      <div className="kit-content kit-row">
        <button type="button" className="button" data-move onClick={()=>reschedule(startsAt+3600)}>Change time</button>
        <button type="button" className="button" data-answer onClick={()=>answer(10)}>Join</button>
        <button type="button" className="button" data-review onClick={()=>review(count===3?4:3)}>Review</button>
        <button type="button" className="button" data-final onClick={()=>finish({left:(score?.left??0)+1,right:0})}>Score</button>
        <button type="button" className="button" data-tick onClick={()=>tick(minutes-1)}>Minute</button>
      </div>
      <div data-stress>
        <GameHero {...game} heading="h2" left={{name:"Port Angeles Long Hockey Club"}} right={{name:"NorthshoreWinterHockeyClubWithAnExceptionallyLongName"}} startsAt={startsAt+3600} now={startsAt+1800} rink="LongArenaLocationWithoutWordBreaksLongArenaLocationWithoutWordBreaks" />
        <GameHero {...game} heading="h2" score={{left:10,right:12}} compact />
        <GameHero {...game} heading="h2" right={null} compact />
        <div className="kit-content">
          <TacticalRink slots={[
            {...shifts[0],name:"Avery Johnson-Washington"},
            {...shifts[1],number:"100",name:"UnbrokenPlayerNameWithManyLetters"},
            {...shifts[2],number:null},
            ...shifts.slice(3),{position:"G",name:"Taylor Armstrong",number:"0"},
          ]} />
        </div>
        <SessionHero title="Very long session name at the local community center" reviewed={112} total={124} heading="h2" />
      </div>
    </section>
  );
}`,
    async check(page) {
      const match = page.locator("[data-match]");
      assert.equal(
        await match.locator(".sport-detail").textContent(),
        "In 38 min",
      );
      assert.equal(
        await match.locator(".game-hero__top").textContent(),
        "Sat Dec 12 · PT",
      );
      assert.equal(await page.locator(".sport-dial, [data-lit]").count(), 0);
      assert.equal(await match.locator(".facts-row__item").count(), 3);
      assert.equal(await match.locator(".crest--logo").count(), 2);
      assert.equal(
        await page.locator("[data-session] .session-reviewed").textContent(),
        "3 of 4 reviewed",
      );
      assert.equal(await page.locator(".rink-line button").count(), 1);
      assert.equal(
        await page
          .getByRole("radiogroup", { name: "Closed" })
          .locator(":disabled")
          .count(),
        3,
      );
      assert.equal(
        await page
          .locator(".rink-line button")
          .evaluate((node) => getComputedStyle(node).cursor),
        "pointer",
      );
      const keys = page.getByRole("radiogroup", { name: "Availability" });
      await keys.getByRole("radio", { name: "In" }).focus();
      await page.keyboard.press("ArrowRight");
      const focused = keys.getByRole("radio", { name: "Maybe" });
      // An arrow key moves the focus. A press sends the reply.
      assert.equal(await focused.isChecked(), false);
      assert.ok(
        await focused.evaluate(
          (node) =>
            node.matches(":focus-visible") &&
            getComputedStyle(node).outlineStyle !== "none",
        ),
      );
      await page.keyboard.press("ArrowLeft");
    },
  },
  {
    name: "Published lineup",
    imports: `
import { PublishedRink, PublishedLineup } from "./web/brand/published-lineup";`,
    source: `
function Section() {
  const [updated, refresh] = useState(false);
  const slots = [
    {slot:"L1W1",name:"Sam Ortiz",number:"00"},
    {slot:"L1C",name:"Jo Park",number:"7"},
    {slot:"L1W2",name:"Frankie Lee",number:"14",lateMinutes:updated ? 15 : null},
    {slot:"L3W2",name:"Kim Lee",number:"0",mine:true},
    {slot:"P1L",name:"Alex Wu",number:"88"},
    {slot:"P1R",name:"Avery Johnson-Washington",number:"31"},
    {slot:"G1",name:null}
  ];
  return <section className="kit-content" data-section="published">
    <h2>Published lineup</h2>
    <div className="kit-grid">
      <PublishedRink slots={slots} />
      <PublishedLineup slots={slots} />
    </div>
    <button type="button" className="button" onClick={()=>refresh(true)}>Refresh lineup</button>
  </section>;
}`,
    async check(page) {
      const root = page.locator('[data-section="published"]');
      const rink = root.locator(".published-rink");
      assert.equal(
        await rink.locator('[aria-pressed="true"]').textContent(),
        "Line 3",
      );
      await rink.getByRole("img", { name: /, 0, you$/ }).waitFor();
      assert.equal(await rink.locator("[data-place=RD]").count(), 0);
      const first = rink.getByRole("button", { name: "Line 1" });
      await first.focus();
      await page.keyboard.press("Enter");
      await root.getByRole("button", { name: "Refresh lineup" }).click();
      await rink.getByText("15 minutes late").waitFor();
      assert.equal(await first.getAttribute("aria-pressed"), "true");
      await rink.getByRole("img", { name: /^Left wing, .+, 00\b/ }).waitFor();
    },
  },
  {
    name: "Core",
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
  { name: "Ice Hogs", logoUrl: "/app-icons/launcher/favicon.svg" },
  { name: "Friday League", logoUrl: "data:image/png;base64,AA==" },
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
  return (<section data-section="core" className="kit-content">
    <h2>Crest</h2>
    <div className="row">{[22, 48, 56].flatMap((s) => teams.map((t) => <Crest key={s + t.name} team={t} size={s} />))}</div>
    <h2>Jersey number</h2>
    {["7", "0", "00", "93", "100"].map((n) => (
      <div className="row" key={n}>{sizes.map((s) => <JerseyDisc key={s} number={n} size={s} />)}
        <JerseyDisc number={n} variant="me" size={48} /><JerseyDisc number="" variant="gap" size={48} /></div>))}
    <div className="row">{sizes.map((s) => <JerseyDisc key={s} number="00" size={s} variant="gap" />)}</div>
    {sizes.map((s) => (<div className="row" key={s}>{states.map((st) => <JerseyDisc key={st} number="00" size={s} rollCall={st} />)}
      {states.map((st) => <JerseyDisc key={"me" + st} number="7" size={s} variant="me" rollCall={st} />)}
      <JerseyDisc number="7" size={s} variant="me" /><JerseyDisc number="" size={s} variant="gap" rollCall="here" /></div>))}
    <h2>Game hero</h2>
    <GameHero left={teams[0]} right={teams[1]} top={{ icon: CalendarDays, text: "Tomorrow \\u00b7 Thu Dec 10" }} under="Puck drop in 2 h" rink="Rink 2 at Oak Arena"><SegmentTime time="10:15" period="PM" /></GameHero>
    <GameHero left={teams[2]} right={teams[3]} top={{ text: "Final" }} rink="Rink 1"><SegmentScore home={5} away={3} /></GameHero>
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
    name: "Data",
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
      const rootSize = await page.evaluate(() =>
        Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
      );
      const heights = await page.$$eval(".kit .nr-seg--hero", (n) =>
        n.map((e) => e.getBoundingClientRect().height),
      );
      assert.ok(
        heights.length === 2 &&
          heights.every((h) => Math.abs(h - rootSize * 3.25) < 1),
        `hero height ${heights}`,
      );
      const compact = await page.$$eval(".nr-seg--compact", (n) =>
        n.map((e) => e.getBoundingClientRect().height),
      );
      assert.ok(
        compact.length === 3 &&
          compact.every((h) => Math.abs(h - rootSize * 2) < 1),
        `compact height ${compact}`,
      );
      assert.deepEqual(await page.locator(".kit .nr-seg").allTextContents(), [
        "10:15 PM",
        "5–3",
        "9:30 AM",
        "12–10",
        "11:11",
      ]);
      assert.ok(
        await page.$$eval(".kit .nr-seg", async (readings) => {
          const face = "Sharpen Clock";
          const fonts = await document.fonts.load(
            `36px "${face}"`,
            "0123456789:–",
          );
          const pen = document.createElement("canvas").getContext("2d");
          // Canvas uses a case-sensitive enum. Computed CSS lowercases it.
          pen.textRendering = "geometricPrecision";
          return (
            fonts.length > 0 &&
            readings.every((node) => {
              const style = getComputedStyle(node);
              const suffix = node.querySelector("small");
              pen.font = `${style.fontSize} ${style.fontFamily}`;
              const width = pen.measureText(node.firstChild.textContent).width;
              const digits = document.createRange();
              digits.selectNodeContents(node.firstChild);
              const column = Number.parseFloat(style.gridTemplateColumns);
              return (
                style.fontFamily.includes(face) &&
                (!suffix ||
                  !getComputedStyle(suffix).fontFamily.includes(face)) &&
                Math.abs(width - column) < 1 &&
                Math.abs(digits.getBoundingClientRect().width - column) < 1
              );
            })
          );
        }),
        "Clock digits fit their reserved space and AM/PM stays in the display face",
      );
      const counts = page.locator("[data-section=data] .nr-headcount");
      assert.deepEqual(await counts.first().locator("li").allTextContents(), [
        "In 12",
        "Waitlist 2",
        "Maybe 3",
        "Out 1",
        "No reply 5",
      ]);
      assert.ok(
        await counts
          .first()
          .locator("b")
          .evaluateAll((totals) =>
            totals.every((node) => {
              const style = getComputedStyle(node);
              const label = getComputedStyle(node.parentElement);
              return (
                style.fontVariantNumeric === "tabular-nums" &&
                Number.parseFloat(style.fontSize) >
                  Number.parseFloat(label.fontSize) &&
                style.color !== label.color
              );
            }),
          ),
        "readable tabular totals beside each label",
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
      assert.deepEqual(await counts.nth(1).locator("li").allTextContents(), [
        "In 30",
        "Maybe 0",
        "Out 1",
        "No reply 0",
      ]);
      assert.equal(await counts.locator("i").count(), 0);
      assert.equal(await page.locator(".nr-day--today").count(), 1);
      assert.equal(
        await page
          .locator(".nr-ice")
          .evaluate((e) => getComputedStyle(e).boxShadow),
        "none",
      );
    },
  },
  {
    name: "Game travel details",
    imports: "",
    source: `
function Section() {
  return <section className="kit-content" data-section="travel">
    <GameHero heading="h2" left={{name:"Ice Owls"}} right={{name:"Northshore"}}
      startsAt={Date.UTC(2030,0,8,5,30)/1000} now={Date.UTC(2030,0,1,20)/1000}
      timeZone="America/Los_Angeles" rink="Kraken Community Iceplex · Rink 2"
      lockerRoom="3" jersey="dark" />
  </section>;
}`,
  },
];

const entry = `
import { createRoot } from "react-dom/client";
${sections.map((s) => s.imports).join("\n")}
${sections.map((s, i) => s.source.replace(/\bSection\b/g, `Section${i}`)).join("\n")}
createRoot(document.getElementById("root")).render(<>${sections.map((_, i) => `<Section${i} />`).join("")}</>);
`;

// The kit draws parts the app may not use, so it takes every part's sheet.
await writePartStyles();
const bundle = await build({
  stdin: { contents: entry, resolveDir: root, loader: "tsx" },
  bundle: true,
  write: false,
  outdir: "out",
  format: "esm",
  jsx: "automatic",
  target: "es2022",
  loader: { ".svg": "dataurl", ".woff2": "dataurl" },
  // The kit wears no holiday: Vite's way of finding their files finds none.
  define: { "import.meta.glob": "noFiles" },
  banner: { js: "const noFiles = () => ({});" },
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
<link rel="stylesheet" href="/web/generated/parts.css">
<link rel="stylesheet" href="/web/brand/css/motion.css">
<link rel="stylesheet" href="/web/brand/css/core.css">
<link rel="stylesheet" href="/web/brand/css/data.css">
<link rel="stylesheet" href="/web/brand/css/published-lineup.css">
<link rel="stylesheet" href="/web/styles.css"><link rel="stylesheet" href="/kit.css">
<style>@layer features{.kit-content{padding:1rem var(--gutter,1rem)}.kit-content > h2{margin:1.25rem 0 .5rem}
.kit-grid{display:grid;gap:1rem}.kit-grid > *{min-inline-size:0;width:100%}
.kit-tools{display:grid;align-content:start;gap:1rem}
@media(min-width:64rem){.kit-grid{grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:clamp(20px,3.2vi,3.125rem)}}
.row{display:flex;flex-wrap:wrap;align-items:center;gap:.75rem;padding:.4rem 0}.kit{padding:1rem}.kit-pad{display:grid;gap:1.25rem;padding:1.25rem}.kit-row{display:flex;flex-wrap:wrap;align-items:flex-end;gap:1.5rem}}</style>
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
  const file =
    url.startsWith("/web/") || /^\/packages\/ui\/src\/[a-z-]+\.css$/.test(url)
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
async function checkLayout(tab, name, scale) {
  const problems = await tab.evaluate(async (scale) => {
    document.documentElement.style.fontSize = scale;
    // Choices that no longer fit side by side stack in the next frame.
    for (let frame = 0; frame < 3; frame++)
      await new Promise((done) => requestAnimationFrame(done));
    const problems = [];
    const all = (selector) => Array.from(document.querySelectorAll(selector));
    const overflow = document.documentElement.scrollWidth - innerWidth;
    if (overflow > 0) {
      const nodes = all("*")
        .filter(
          (el) =>
            el.getBoundingClientRect().right > innerWidth + 1 &&
            !el.closest(".sport-ice"),
        )
        .map((el) => el.getAttribute("class") || el.tagName);
      problems.push(
        `horizontal overflow ${overflow}px in ${nodes.slice(0, 5).join(", ")}`,
      );
    }
    for (const el of all(
      ".game-hero__name, .sport-session, .sport-reading, .nr-headcount li, .rink-slot, .rink-name, .published-place, .facts-row__item, .ui-slab__option",
    )) {
      if (el.scrollWidth > el.clientWidth + 1)
        problems.push(
          `${el.className} overflows its column by ${el.scrollWidth - el.clientWidth}px`,
        );
    }
    for (const el of all(".rink-slot:is(button), .ui-slab__option")) {
      const { width, height } = el.getBoundingClientRect();
      if (width < 44 || height < 44)
        problems.push(`${el.className} too small at ${width}x${height}`);
    }
    for (const el of all(".rink-line")) {
      const boxes = Array.from(el.querySelectorAll(".rink-slot"), (slot) =>
        slot.getBoundingClientRect(),
      );
      for (const [i, box] of boxes.entries()) {
        if (
          boxes
            .slice(i + 1)
            .some(
              (other) =>
                box.right > other.left + 1 &&
                box.left < other.right - 1 &&
                box.bottom > other.top + 1 &&
                box.top < other.bottom - 1,
            )
        )
          problems.push("overlapping places");
      }
    }
    return problems;
  }, scale);
  failures.push(...problems.map((problem) => `${name} ${scale}: ${problem}`));
}

try {
  for (const [name, width, height] of [
    ["narrow", 320, 750],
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
    await fixtureMedia(tab);
    await tab.goto(origin);
    await tab.waitForSelector("[data-section=travel] .facts-row__item");
    await tab.evaluate(() => document.fonts.ready);
    assert.deepEqual(
      await tab
        .locator('svg.crest[aria-label="Friday League"]')
        .allTextContents(),
      ["FL", "FL", "FL"],
      "broken crest images fall back to team initials",
    );
    await checkLayout(tab, name, "");
    const discs = await tab.locator(".jersey-disc").count();
    if (discs < 6 * 12) failures.push(`${name}: only ${discs} jersey discs`);
    // Keyboard: an arrow moves the focus in the answer group and sends nothing; a press chooses.
    if (name === "phone") {
      const group = tab.getByRole("radiogroup", { name: "Your answer" });
      const answer = (label) =>
        group.getByRole("radio", { name: label, exact: true });
      await answer("Maybe").focus();
      await tab.keyboard.press("Space");
      await tab.keyboard.press("ArrowRight");
      try {
        assert.ok(
          await answer("Out").evaluate((el) => el === document.activeElement),
          "the arrow moves the focus",
        );
        assert.ok(await answer("Maybe").isChecked(), "the arrow sends nothing");
        await tab.keyboard.press("Space");
        await group
          .getByRole("radio", { name: "Out", checked: true })
          .waitFor();
      } catch (e) {
        failures.push(`answer: ${e.message}`);
      }
    }
    for (const section of sections) {
      try {
        await section.check?.(tab);
      } catch (e) {
        failures.push(`${name}: ${section.name}: ${e.message}`);
      }
    }
    await tab
      .locator("[data-match]")
      .screenshot({ path: path.join(output, `game-${width}.png`) });
    await tab
      .locator("[data-session]")
      .screenshot({ path: path.join(output, `session-${width}.png`) });
    await tab
      .locator(".tactical-rink")
      .first()
      .screenshot({ path: path.join(output, `rink-${width}.png`) });
    await tab.locator("[data-section=published]").screenshot({
      path: path.join(output, `published-${width}.png`),
    });
    await tab.screenshot({
      path: path.join(output, `br3a-${name}-${width}.png`),
      fullPage: true,
    });
    for (const scale of ["150%", "200%"]) {
      await checkLayout(tab, name, scale);
      if (width === 320 && scale === "200%") {
        const next = tab
          .locator("[data-section=travel] .facts-row__item")
          .first();
        const header = tab.locator("[data-section=travel] .game-hero");
        assert.equal(
          await header.locator(".game-hero__top").textContent(),
          "Mon Jan 7 · PT",
        );
        assert.equal(
          await header
            .locator(".sport-reading .nr-seg")
            .getAttribute("aria-label"),
          "9:30 PM",
        );
        assert.deepEqual(
          await header.locator(".facts-row__item").allTextContents(),
          ["Kraken Community Iceplex · Rink 2", "Locker room 3", "Dark jersey"],
        );
        assert.ok(
          await next.evaluate((el) => {
            const { right, left, height } = el.getBoundingClientRect();
            return (
              left >= 0 &&
              right <= innerWidth &&
              el.scrollWidth <= el.clientWidth + 1 &&
              height > Number.parseFloat(getComputedStyle(el).lineHeight)
            );
          }),
          "the full venue wraps within the panel",
        );
        await tab
          .locator("[data-section=travel]")
          .screenshot({ path: path.join(output, "travel-320-200.png") });
      }
      if (width === 320 || width === 820)
        await tab.locator("[data-section=sport]").screenshot({
          path: path.join(output, `scaled-${width}-${scale}.png`),
        });
    }
    await tab.emulateMedia({ forcedColors: "active" });
    await checkLayout(tab, name, "100%");
    assert.ok(
      await tab
        .locator("[data-match] .game-hero")
        .evaluate(
          (stage) =>
            getComputedStyle(stage.querySelector(".sport-matchup")).color !==
            getComputedStyle(stage).backgroundColor,
        ),
      "team names stay legible in forced colors",
    );
    if (width === 390)
      await tab
        .locator("[data-section=sport]")
        .screenshot({ path: path.join(output, "contrast.png") });
    const userMark = tab
      .locator(".jersey-disc--me:not(.jersey-disc--blank)")
      .first();
    const face = (plate) =>
      plate
        .locator("path")
        .first()
        .evaluate((node) => {
          const { fill, strokeWidth } = getComputedStyle(node);
          return `${fill} ${strokeWidth}`;
        });
    const otherMark = tab.locator(".jersey-disc--default").first();
    assert.notEqual(await face(userMark), await face(otherMark));
    await tab.emulateMedia({ forcedColors: "none", media: "print" });
    assert.equal(
      await tab.locator("[data-match] .sport-ice").isVisible(),
      false,
    );
    assert.notEqual(await face(userMark), await face(otherMark));
    assert.equal(
      await tab
        .locator("[data-match] .sport-detail")
        .evaluate((node) => getComputedStyle(node).color),
      "rgb(0, 0, 0)",
    );
    await tab.emulateMedia({ media: "screen" });
    await checkHockeyMotion(tab);
    if (external.length)
      failures.push(`${name}: external requests ${external.join(", ")}`);
    if (errors.length) failures.push(`${name}: ${errors.join("; ")}`);
    await context.close();
  }
} finally {
  await browser.close();
  server.close();
}
assert.deepEqual(failures, [], failures.join("\n"));
console.log(`brand kit check passed; screenshots in ${output}`);
