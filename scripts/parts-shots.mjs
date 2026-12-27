// Pictures of web/parts, or with --check the rules every part has to keep.
// Usage: node scripts/parts-shots.mjs [part] [--check] [--shard=1/2]
// SHARPEN_SCREENSHOTS picks the folder. A part that answers to the keyboard has
// scripts/parts/<part>.mjs with `check({ page })`, which --check runs as well.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "vite";
import { volumes } from "../packages/ui/src/tokens.ts";
import { chromium } from "./browsers.mjs";
import { buildTokens } from "./build-tokens.mjs";
import { deal, takeShard } from "./ci/deal.mjs";
import { keepFailure } from "./failed-page.mjs";

const shard = takeShard();
const args = process.argv.slice(2);
const check = args.includes("--check");
const wanted = args.find((arg) => !arg.startsWith("--"));
const folder = resolve(import.meta.dirname, "../web/parts");
// A .tsx with a page of its own is a harness, not a part.
const parts = deal(
  readdirSync(folder)
    .filter((file) => file.endsWith(".tsx") && file !== "main.tsx")
    .map((file) => file.slice(0, -4))
    .filter((name) => !existsSync(join(folder, `${name}.html`)))
    .filter((name) => !wanted || name === wanted),
  shard,
);
assert(parts.length, `No web/parts/${wanted}.tsx`);
const output =
  process.env.SHARPEN_SCREENSHOTS || join(tmpdir(), "sharpen-parts");
mkdirSync(output, { recursive: true });

const loud = { volume: "loud" };
const views = [
  ...Object.keys(volumes).flatMap((volume) =>
    [390, 820, 1440].map((width) => ({
      name: `${volume}-${width}`,
      volume,
      width,
    })),
  ),
  { name: "still", ...loud, width: 390, reducedMotion: "reduce" },
  { name: "forced", ...loud, width: 390, forcedColors: "active" },
  { name: "large", ...loud, width: 320, text: "200%" },
];

/** Overflow and small targets, measured in the page. */
function layoutProblems(touch) {
  const problems = [];
  const name = (node) =>
    `${node.localName} "${(node.textContent || node.getAttribute("aria-label") || "").trim().slice(0, 40)}"`;
  if (document.documentElement.scrollWidth > innerWidth)
    problems.push(
      `${document.documentElement.scrollWidth}px wide in ${innerWidth}px`,
    );
  if (!touch) return problems;
  for (const node of document.querySelectorAll(
    "main :is(a[href], button, input, select, textarea, summary, [role=button], [role=slider], [tabindex='0'])",
  )) {
    // A library keeps the value for a form in a field that nobody can press.
    if (node.closest("p, [aria-hidden=true]") || !node.checkVisibility())
      continue;
    const { width, height } = (
      node.closest("label") ?? node
    ).getBoundingClientRect();
    if (Math.min(width, height) < 43.5)
      problems.push(
        `${name(node)} is ${Math.round(width)} by ${Math.round(height)}`,
      );
  }
  return problems;
}

/** The ring of the focused element: drawn, and inside whatever clips it. */
function focusProblem() {
  const node = document.activeElement;
  if (!node?.closest("main")) return null;
  const label = `${node.localName} "${node.textContent.trim().slice(0, 40)}"`;
  // An input that is hidden in its label gives the ring to the words beside it.
  const beside = node.localName === "input" ? node.parentElement.children : [];
  const ring = [
    node,
    ...node.querySelectorAll("*"),
    node.parentElement,
    ...beside,
  ].find((item) => {
    const { outlineStyle, outlineWidth } = getComputedStyle(item);
    return outlineStyle !== "none" && Number.parseFloat(outlineWidth) > 0;
  });
  if (!ring) return `${label} shows no focus`;
  const style = getComputedStyle(ring);
  const out =
    Number.parseFloat(style.outlineWidth) +
    Number.parseFloat(style.outlineOffset);
  const box = ring.getBoundingClientRect();
  for (let at = ring; at; at = at.parentElement) {
    if (getComputedStyle(at).clipPath === "none") continue;
    const clip = at.getBoundingClientRect();
    if (
      box.left - out < clip.left ||
      box.right + out > clip.right ||
      box.top - out < clip.top ||
      box.bottom + out > clip.bottom
    )
      return `${label} has its focus ring cut by clip-path`;
  }
  return null;
}

async function checkFocus(page) {
  const count = await page
    .locator("main :is(a[href], button, input, select, textarea, summary)")
    .count();
  const problems = new Set();
  for (let step = 0; step < count + 20; step++) {
    await page.keyboard.press("Tab");
    const problem = await page.evaluate(focusProblem);
    if (problem) problems.add(problem);
    if (await page.evaluate(() => document.activeElement === document.body))
      break;
  }
  return [...problems];
}

const controls =
  /^(button|link|textbox|searchbox|combobox|checkbox|radio|switch|slider|spinbutton|menuitem|tab|option)$/;
async function unnamed(page) {
  const session = await page.context().newCDPSession(page);
  const { nodes } = await session.send("Accessibility.getFullAXTree");
  return nodes
    .filter(
      ({ ignored, role, name }) =>
        !ignored && controls.test(role?.value) && !name?.value?.trim(),
    )
    .map(({ role }) => `a ${role.value} without a name`);
}

await buildTokens();
const server = await createServer({
  configFile: join(folder, "vite.config.ts"),
  logLevel: "error",
  // Nothing is edited while a check runs, and a page must not change under a press.
  server: {
    host: "127.0.0.1",
    port: 0,
    open: false,
    hmr: false,
    watch: null,
  },
});
await server.listen();
const browser = await chromium.launch();
const failed = [];
try {
  const { port } = server.httpServer.address();
  const waiting = parts.flatMap((part) =>
    views.map((view) => ({ part, view })),
  );
  // Every page has a browser context of its own, so two share the time and nothing else.
  async function take() {
    for (let next = waiting.shift(); next; next = waiting.shift())
      await look(next.part, next.view);
  }
  /** @param {string} part */
  async function look(part, { name, volume, width, text, ...media }) {
    const touch = width < 1440;
    const context = await browser.newContext({
      viewport: { width, height: 844 },
      hasTouch: touch,
      ...media,
    });
    const page = await context.newPage();
    const problems = [];
    page.on("pageerror", (error) => problems.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") problems.push(message.text());
    });
    await page.goto(
      `http://127.0.0.1:${port}/web/parts/index.html?part=${part}&volume=${volume}`,
    );
    await page.locator("main").waitFor();
    if (text)
      await page.evaluate((size) => {
        document.documentElement.style.fontSize = size;
      }, text);
    await page.evaluate(() => document.fonts.ready);
    if (check) {
      problems.push(
        ...(await page.evaluate(layoutProblems, touch)),
        ...(await unnamed(page)),
        ...(await checkFocus(page)),
      );
      const drive = new URL(`./parts/${part}.mjs`, import.meta.url);
      if (existsSync(drive))
        try {
          await (await import(drive.href)).check({ page });
        } catch (error) {
          await keepFailure(page, `${part} ${name}`);
          throw error;
        }
    } else
      await page.screenshot({
        path: join(output, `${part}-${name}.png`),
        fullPage: true,
        animations: "disabled",
      });
    failed.push(...problems.map((text) => `${part} ${name}: ${text}`));
    await context.close();
  }
  await Promise.all([take(), take()]);
} finally {
  await browser.close();
  await server.close();
}
assert.deepEqual(failed, []);
console.log(
  check
    ? `${parts.length} parts in ${views.length} views`
    : `${parts.length * views.length} pictures in ${output}`,
);
