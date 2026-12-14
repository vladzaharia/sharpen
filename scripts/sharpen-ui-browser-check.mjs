import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";
import { unzipSync } from "fflate";
import { chromium, firefox, webkit } from "playwright";
import { articlePath, resources } from "../packages/ui/llms.mjs";
import ui from "../packages/ui/package.json" with { type: "json" };
import { publicUrl } from "../src/hosts.ts";
import { articles, names } from "../web/docs/development/catalog.ts";
import { uiOutput } from "./build-ui.mjs";
import { check as actions } from "./sharpen-ui/actions.mjs";
import { check as charts } from "./sharpen-ui/charts.mjs";
import { check as color } from "./sharpen-ui/color.mjs";
import { check as conversation } from "./sharpen-ui/conversation.mjs";
import { check as data } from "./sharpen-ui/data.mjs";
import { check as dates } from "./sharpen-ui/dates.mjs";
import { check as display } from "./sharpen-ui/display.mjs";
import { check as editor } from "./sharpen-ui/editor.mjs";
import { check as fields } from "./sharpen-ui/fields.mjs";
import { check as files } from "./sharpen-ui/files.mjs";
import { checkReply, check as hockey } from "./sharpen-ui/hockey.mjs";
import { check as inputs } from "./sharpen-ui/inputs.mjs";
import { check as maps } from "./sharpen-ui/maps.mjs";
import { check as media } from "./sharpen-ui/media.mjs";
import { check as navigation } from "./sharpen-ui/navigation.mjs";
import { check as overlays } from "./sharpen-ui/overlays.mjs";
import { check as selection } from "./sharpen-ui/selection.mjs";
import { button, checkLayout, focused } from "./sharpen-ui/shared.mjs";
import { check as status } from "./sharpen-ui/status.mjs";
import { check as structure } from "./sharpen-ui/structure.mjs";
import { check as transitions } from "./sharpen-ui/transitions.mjs";
import { check as typography } from "./sharpen-ui/typography.mjs";
import { check as utilities } from "./sharpen-ui/utilities.mjs";

const checks = {
  inputs,
  actions,
  fields,
  selection,
  dates,
  color,
  navigation,
  overlays,
  display,
  typography,
  status,
  data,
  structure,
  charts,
  media,
  maps,
  files,
  editor,
  conversation,
  transitions,
  utilities,
  hockey,
};
const requested = new Set(process.argv.slice(2));
for (const key of requested)
  assert(
    articles.some((article) => article.key === key),
    `Unknown Guide article: ${key}`,
  );
const selected = articles.filter(
  ({ key }) => !requested.size || requested.has(key),
);
// Exercise the published articles, package and scripts on the Guide host.
const preview = new URL(
  process.env.SHARPEN_PREVIEW_URL || "http://127.0.0.1:8794",
);
const url = (path) => new URL(publicUrl(path, preview.origin), preview);
const guide = url(resources.guide);
const archiveName = `sharpen-ui-${ui.version}.tgz`;
const starterName = `sharpen-ui-starter-${ui.version}.zip`;
const examplePath = ({ file }) =>
  join(import.meta.dirname, "../web/docs/development/examples", file);
const requestedEngine = process.env.SHARPEN_BROWSER || "chromium";
const engine = [chromium, firefox, webkit].find(
  (candidate) => candidate.name() === requestedEngine,
);
assert(engine, `Unknown browser: ${requestedEngine}`);
const screenshots = process.env.SHARPEN_SCREENSHOTS;
// Option-Tab reaches buttons with the default macOS WebKit settings.
const tab =
  engine === webkit && process.platform === "darwin" ? "Alt+Tab" : "Tab";
// All articles link to the same complete package reference.
let reference;
async function examplesMarkdown(page) {
  if (reference !== undefined) return reference;
  const resource = await page.request.get(url(resources.examples).href);
  assert.equal(resource.status(), 200);
  reference = await resource.text();
  return reference;
}

async function checkScript(page, response, script) {
  const src = await script.getAttribute("src");
  const integrity = await script.getAttribute("integrity");
  assert.match(src, /^\/assets\/sharpen-ui-[\da-f]{8}\.js$/);
  assert(
    response.headers()["content-security-policy"].includes(`'${integrity}'`),
  );
  const assets = await page.request.get(new URL(src, guide).href);
  assert(assets.ok());
  assert.equal(
    integrity,
    `sha384-${createHash("sha384")
      .update(await assets.body())
      .digest("base64")}`,
  );
}

async function checkReference(page, response, { key, examples }) {
  const scripts = await page.locator("script[defer][src][integrity]").all();
  assert.equal(scripts.length, 2);
  for (const script of scripts) await checkScript(page, response, script);
  if (key === "setup") await checkPackage(page);
  const markdown = await examplesMarkdown(page);
  for (const example of examples) {
    const source = await readFile(examplePath(example), "utf8");
    assert.equal(
      await page.locator(`#code-${example.id}`).textContent(),
      source,
      example.file,
    );
    assert(markdown.includes(`\`\`\`tsx\n${source}\`\`\``), example.file);
    for (const name of names(example)) {
      assert.equal(await page.locator(`#${name}`).textContent(), name);
      const component = name in example.api && /^[A-Z]/.test(name);
      const link = `(${url(articlePath(key)).href}#${name})`;
      assert.equal(markdown.includes(link), component, name);
      if (!component) {
        assert(markdown.includes(`- \`${name}\` —`), name);
        assert.equal(await page.locator(`a[href="#${name}"]`).count(), 0, name);
        assert.equal(
          await page.locator(`.kit-detail dt#${name}`).count(),
          1,
          name,
        );
      }
    }
  }
}
async function checkPackage(page) {
  const links = page.getByRole("navigation", { name: "SharpenUI files" });
  const article = await page
    .locator('link[rel="alternate"][type="text/markdown"]')
    .getAttribute("href");
  assert.equal(new URL(article, guide).href, url(resources.examples).href);
  const get = async (path, type, name) => {
    const href = url(path).href;
    assert.equal(
      await links
        .locator("a")
        .evaluateAll(
          (items, expected) => items.filter((a) => a.href === expected).length,
          href,
        ),
      1,
    );
    const resource = await page.request.get(href, { maxRedirects: 0 });
    assert.equal(resource.status(), 200, href);
    const headers = resource.headers();
    assert.match(headers["content-type"], type);
    const bytes = await resource.body();
    if (!name) return bytes;
    assert.equal(
      headers["content-disposition"],
      `attachment; filename="${name}"`,
    );
    assert.equal(
      headers["content-digest"],
      `sha-256=:${createHash("sha256").update(bytes).digest("base64")}:`,
      name,
    );
    return bytes;
  };
  const markdown = await get(resources.examples, /^text\/markdown/);
  reference = markdown.toString("utf8");
  await get(resources.instructions, /^text\/markdown/);
  await get(resources.index, /^text\/plain/);
  const archive = await get(
    resources.archive,
    /^application\/(?:gzip|x-gzip|octet-stream)/,
    archiveName,
  );
  const starter = await get(
    resources.starter,
    /^application\/zip$/,
    starterName,
  );
  await checkStarter(unzipSync(starter), archive);
  await checkStarterReply(archive);
}

async function checkStarter(files, archive) {
  const text = (file) => {
    assert(files[file]?.length, `Starter ZIP missing ${file}`);
    return Buffer.from(files[file]).toString("utf8");
  };
  assert(
    files[archiveName] && archive.equals(files[archiveName]),
    `Starter ZIP must contain the same ${archiveName}`,
  );
  for (const file of ["AGENTS.md", "llms.txt", "tsconfig.json"]) text(file);
  assert.match(
    text("index.html"),
    /<script\b[^>]*\bsrc=["'](?:\.?\/)?examples\/main\.tsx["']/,
  );
  const project = JSON.parse(text("package.json"));
  assert.equal(project.private, true);
  assert.equal(project.dependencies["@sharpen/ui"], `file:./${archiveName}`);
  for (const name of ["@types/react", "@types/react-dom", "typescript", "vite"])
    assert(project.devDependencies?.[name], `Starter ZIP needs ${name}`);

  const examples = articles.flatMap((article) => article.examples);
  assert.equal(
    Object.keys(files).filter((file) => file.endsWith(".tsx")).length,
    examples.length,
    "Starter ZIP example count",
  );
  for (const example of examples) {
    const path = `examples/${example.file}`;
    assert.equal(
      text(path),
      await readFile(examplePath(example), "utf8"),
      path,
    );
  }
  // Inspect the local examples without executing the ZIP or resolving
  // imports from the package's own dependencies.
  const { metafile } = await build({
    entryPoints: examples.map(examplePath),
    outdir: "out",
    write: false,
    metafile: true,
  });
  for (const { entryPoint, imports } of Object.values(metafile.outputs)) {
    for (const { path } of imports) {
      if (path.startsWith(".")) continue;
      const name = path
        .split("/")
        .slice(0, path.startsWith("@") ? 2 : 1)
        .join("/");
      assert(
        project.dependencies[name],
        `${entryPoint} needs ${name} in Starter ZIP dependencies`,
      );
    }
  }
}

// Run the verified local entry point against the same unpacked package the
// Guide uses. The downloaded ZIP never executes and no server is needed.
async function checkStarterReply(archive) {
  const { outputFiles } = await build({
    entryPoints: [examplePath({ file: "main.tsx" })],
    alias: { "@sharpen/ui": uiOutput(archive).directory },
    bundle: true,
    minify: true,
    loader: { ".woff2": "dataurl" },
    outdir: "out",
    write: false,
  });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await page.route("**/*", (route) => route.abort());
    await page.setContent(
      '<!doctype html><html data-sharpen-ui><main id="root"></main></html>',
    );
    for (const { path, text: content } of outputFiles) {
      if (path.endsWith(".css")) await page.addStyleTag({ content });
      else await page.addScriptTag({ content });
    }
    await checkReply(page.getByRole("main"), 1);
  } finally {
    await page.close();
  }
}

async function checkHeaderClearance(page) {
  const { height, padding } = await page
    .locator("header.top")
    .evaluate((bar) => {
      const root = document.documentElement;
      const previous = root.style.fontSize;
      root.style.fontSize = "200%";
      const height =
        getComputedStyle(bar).position === "sticky"
          ? bar.getBoundingClientRect().height
          : 0;
      const padding = Number.parseFloat(
        getComputedStyle(root).scrollPaddingTop,
      );
      root.style.fontSize = previous;
      return { height, padding };
    });
  // Leave room for the 2px focus ring and its 2px offset.
  assert(
    !height || padding >= height + 4,
    `At doubled text, ${padding}px scroll padding clips focus under the ${height}px header`,
  );
}

async function checkGuideRails(page, scripts) {
  // The directory has enough links for both rails to scroll. Firefox tabs
  // to the scroll container itself, so its whole outline needs to fit.
  await page.goto(guide.href);
  await checkLayout(page, scripts);
  for (const [width, height, scale] of [
    [1440, 900, 100],
    [1440, 320, 100],
    [2560, 900, 200],
  ]) {
    await page.setViewportSize({ width, height });
    await page.evaluate((scale) => {
      document.documentElement.style.fontSize = `${scale}%`;
      scrollTo({ top: 0, behavior: "instant" });
    }, scale);
    await page.locator(".top .add").press(tab);
    await page.locator(".side:focus-within").waitFor();
    for (const top of [0, 500]) {
      const rails = await page.evaluate((top) => {
        scrollTo({ top, behavior: "instant" });
        const header = document.querySelector(".top").getBoundingClientRect();
        return Array.from(document.querySelectorAll(".side, .toc"), (nav) => {
          const box = nav.getBoundingClientRect();
          return {
            name: nav.getAttribute("aria-label"),
            above: box.top - Math.max(0, header.bottom),
            below: innerHeight - box.bottom,
          };
        });
      }, top);
      assert.equal(rails.length, 2);
      for (const { name, above, below } of rails)
        assert(
          Math.min(above, below) >= 4,
          `${width}×${height} at ${scale}%, scroll ${top}: ${name} has ${above}px above and ${below}px below`,
        );
    }
    await page.locator(".top .add").focus();
    await page.evaluate(() =>
      scrollTo({ top: document.body.scrollHeight, behavior: "instant" }),
    );
    await page.keyboard.press(tab);
    await page.locator(".side:focus-within").waitFor();
    if (scripts) await page.evaluate(() => new Promise(requestAnimationFrame));
    const room = await page.evaluate(() => {
      const header = document.querySelector(".top").getBoundingClientRect();
      return (
        document.activeElement.getBoundingClientRect().top -
        Math.max(0, header.bottom)
      );
    });
    assert(room >= 4, `Footer left ${room}px for navigation focus`);
  }
}

async function checkFields(page) {
  const invalid = await page
    .locator("#ui-examples label")
    .evaluateAll((labels) =>
      labels
        .filter((label) => {
          const control = label.control;
          if (!control) return true;
          const target =
            control.type === "radio" || control.type === "checkbox"
              ? label
              : control;
          return target.getBoundingClientRect().height < 44;
        })
        .map((label) => label.textContent),
    );
  assert.deepEqual(invalid, [], "Missing or undersized label targets");
}

// A failed download reports a network error in the console. Isolate it
// from the healthy article's checks, but still catch script exceptions.
async function checkMissingScripts(page) {
  const scripts = await page
    .locator("script[defer][src][integrity]")
    .evaluateAll((tags) => tags.map((tag) => tag.src));
  assert.equal(scripts.length, 2);
  const [runtime, article] = scripts;
  assert.notEqual(runtime, article);
  const reader = await page.context().newPage();
  const errors = [];
  reader.on("pageerror", (error) => errors.push(error.message));
  const example = reader.locator(".kit-example:has(#game-reply)");
  const enabled = reader.locator("#ui-examples fieldset:enabled");
  const reply = example.getByRole("radio", { name: "In", exact: true });
  try {
    for (const [missing, available] of [
      [runtime, article],
      [article, runtime],
    ]) {
      await reader.route(missing, (route) => route.abort(), { times: 1 });
      const [loaded] = await Promise.all([
        reader.waitForResponse(available),
        reader.goto(page.url()),
      ]);
      assert(loaded.ok(), available);
      assert.equal(await enabled.count(), 0);
      assert(await reply.isDisabled());
      await example.locator("summary").press("Enter");
      const source = example.locator("#code-game-reply");
      assert(await source.isVisible());
      assert.match(await source.textContent(), /<AnswerControl/);
      await example.locator('.kit-names a[href="#AnswerControl"]').click();
      await example.locator("h2#AnswerControl:target").waitFor();
      await example
        .getByText("AnswerControl", { exact: true })
        .and(example.locator("dt"))
        .waitFor();
      assert(await source.isVisible());
      assert.deepEqual(errors, [], missing);

      await reader.reload();
      await example.locator("fieldset:enabled").waitFor();
      await reply.press("ArrowRight");
      await example.getByText("Maybe 1", { exact: true }).waitFor();
      assert.deepEqual(errors, []);
    }
  } finally {
    await reader.close();
  }
}

async function checkSource(page) {
  const first = page.locator("details.kit-source").first();
  await first.locator("summary").press("Enter");
  const copy = button(page, "Copy GameReply.tsx");
  await copy.press("Enter");
  await page.getByText("Copied.", { exact: true }).waitFor();
  const text = await first.locator("code").textContent();
  assert.equal(await page.evaluate(() => window.lastCopy), text);
  await focused(page, copy);
  await page.evaluate(() => {
    window.denyCopy = true;
  });
  await copy.press("Enter");
  await page
    .getByText("Code selected. Copy it manually.", { exact: true })
    .waitFor();
  assert.equal(
    await page.evaluate(() => getSelection().toString().trimEnd()),
    text.trimEnd(),
  );
  await button(page, "Dismiss").click();

  await page.locator("details.kit-source").evaluateAll((list) => {
    for (const item of list) item.open = false;
  });
}

async function checkInstall(page, scripts) {
  for (const [name, path] of [
    [`Download ${ui.version}`, resources.archive],
    ["Starter ZIP", resources.starter],
  ]) {
    const link = page.getByRole("link", { name, exact: true });
    assert(await link.isVisible(), name);
    assert.equal(
      await link.evaluate((a) => a.hasAttribute("download") && a.href),
      url(path).href,
      name,
    );
  }
  const entry = await page.locator("#dependency").textContent();
  assert.equal(entry, `"@sharpen/ui": "file:./${archiveName}"`);
  if (!scripts) return;
  // A late refusal from the previous copy must leave the newer result alone.
  await page.evaluate(() => {
    window.delayCopy = true;
  });
  const copy = button(page, "Copy package.json");
  await copy.press("Enter");
  await copy.press("Enter");
  await page.getByText("Copied.", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.lastCopy), entry);
  await page.evaluate(() => {
    window.refuseCopy();
  });
  assert.equal(await page.evaluate(() => getSelection().toString()), "");
  assert(await page.getByText("Copied.", { exact: true }).isVisible());
}

// Several components use this example. Each link should focus its own
// name and expose only its examples, even in the static article.
async function checkComponentViews(page, scripts, width) {
  const title = (name) => page.locator(`.kit-topic h2#${name}:target`);
  const group = page.getByRole("link", { name: "All in this group" });
  const examples = page.locator(".kit-example > h3:visible");
  const travel = page.getByRole("form", { name: "Travel dates" });
  await page.locator("#Agenda a").press("Enter");
  await title("Agenda").waitFor();
  if (scripts) assert(await bookmarkVisible(title("Agenda")));
  assert.deepEqual(await examples.allTextContents(), [
    "Practice plan",
    "Road trip",
  ]);
  const agenda = page.getByRole("region", { name: "Ice plan" });
  const calendar = page.getByRole("grid", { name: "Practice day" });
  assert((await agenda.boundingBox()).y <= (await calendar.boundingBox()).y);
  assert.equal(
    await page.locator("#import-Agenda").textContent(),
    'import { Agenda } from "@sharpen/ui";',
  );
  await checkLayout(page, scripts);
  if (scripts) {
    const copy = button(page, "Copy Agenda import");
    await copy.press("Enter");
    await page.getByText("Copied.", { exact: true }).waitFor();
    assert.equal(
      await page.evaluate(() => window.lastCopy),
      'import { Agenda } from "@sharpen/ui";',
    );
    await focused(page, copy);
    await button(travel, "Plan travel").press("Enter");
    await page.getByText("Outbound bus", { exact: true }).waitFor();
  }
  if (width === 1440) {
    const contents = page.locator(".toc");
    await contents.locator('a[href="#Agenda"][aria-current]').waitFor();
    await contents.locator('a[href="#Calendar"]').click();
  } else {
    await group.press("Enter");
    await page.locator("#Calendar a").press("Enter");
  }
  await title("Calendar").waitFor();
  if (scripts) assert(await bookmarkVisible(title("Calendar")));
  if (width === 1440) {
    for (const rail of await page.locator(".side, .toc").all())
      assert(
        await bookmarkVisible(rail),
        "A short preview put the navigation under the header",
      );
  }
  assert.deepEqual(await examples.allTextContents(), ["Practice plan"]);
  assert(await calendar.isVisible());
  assert(!(await travel.isVisible()));
  await page.locator(".kit-example:visible .kit-source summary").press("Enter");
  await page.locator("#code-practice-day").waitFor();
  if (scripts) {
    await button(page, "Copy PracticeDay.tsx").press("Enter");
    await page.waitForFunction(
      () =>
        window.lastCopy ===
        document.getElementById("code-practice-day").textContent,
    );
  }
  await page.goBack();
  if (width !== 1440) await page.goBack();
  await title("Agenda").waitFor();
  if (scripts)
    assert(await page.getByText("Outbound bus", { exact: true }).isVisible());
  await group.click();
  assert.deepEqual(await examples.allTextContents(), [
    "Practice plan",
    "Road trip",
    "Pacific ice time",
    "Shift clock",
  ]);
  // A bookmarked type remains reachable inside its source disclosure.
  await page.goto("about:blank");
  await page.goto(url(`${articlePath("dates")}#AgendaEntry`).href);
  await page.locator(".kit-source[open] dt#AgendaEntry:target").waitFor();
}

async function checkDirectory(page) {
  const directory = page.getByRole("navigation", { name: "Components" });
  const input = directory.getByRole("searchbox", { name: "Find a component" });
  const links = directory.locator("li a:visible");
  const expectedComponents = articles.flatMap(({ examples }) =>
    examples.flatMap(({ api }) =>
      Object.keys(api).filter((name) => /^[A-Z]/.test(name)),
    ),
  );
  assert.deepEqual(
    (await links.allTextContents()).sort(),
    expectedComponents.sort(),
  );
  const total = expectedComponents.length;
  for (const [term, expected] of [
    ["drawer", ["Sheet"]],
    ["o-t-p", ["CodeInput"]],
    ["shot   clock", ["SegmentScore", "SegmentTime"]],
    ["tree table", ["TreeGrid"]],
    ["speed dial", ["FloatingActions"]],
    ["file picker", ["FileInput"]],
    ["bar chart", ["Chart"]],
    ["Team colors", ["ThemePicker"]],
    ["LayerProps", []],
    ["useChangeMotion", []],
    ["TeamColor.tsx", []],
  ]) {
    await input.fill(term);
    assert.deepEqual(await links.allTextContents(), expected, term);
  }
  await input.fill("Game reply");
  assert((await links.allTextContents()).includes("AnswerControl"));
  await input.fill("shot clock");
  await input.press("Enter");
  await focused(page, input);
  await input.fill("jeRsey  disc");
  assert.deepEqual(await links.allTextContents(), ["JerseyDisc"]);
  assert.equal(await directory.locator("output").textContent(), "1 component");
  await input.press("Escape");
  await focused(page, input);
  assert.equal(await links.count(), total);
  await input.fill("no such component");
  assert.equal(await links.count(), 0);
  await button(directory, "Clear").click();
  await focused(page, input);
  await input.fill("hockey");
  assert((await links.allTextContents()).includes("AnswerControl"));
  const jump = page.locator(".guide-heading .jump:visible");
  if (await jump.count()) await jump.click();
  await page.locator('.toc a[href="#inputs"]').click();
  await page.locator("#inputs:target").waitFor();
  assert.equal(await input.inputValue(), "");
  assert.equal(await links.count(), total);
  await input.fill("file picker");
  await input.press("Enter");
  await page.waitForURL(url(`${articlePath("files")}#FileInput`).href);
  await page.locator("#FileInput:target").waitFor();
  await page.goto(guide.href);
  await button(page, "Copy package.json").waitFor();
}

// The inline bookmark redirect can interrupt the first navigation in
// Firefox. Observe the destination before asking the browser to navigate.
async function followOldBookmark(page, source, destination) {
  await Promise.all([
    page.waitForURL(destination),
    page.evaluate((href) => location.assign(href), source),
  ]);
}

async function checkSourceLinks(page, scripts) {
  const first = page.locator("details.kit-source").first();
  await first.locator("summary").click();
  await first.getByRole("link", { name: "main.tsx" }).click();
  await page.waitForURL(url(`${resources.guide}#source-setup`).href);
  await page.locator("#source-setup").waitFor();
  await page.getByRole("link", { name: "GameReply.tsx", exact: true }).click();
  await page.waitForURL(url(`${articlePath("hockey")}#source-game-reply`).href);
  await page.locator("#source-game-reply").waitFor();
  const source = `${guide.href}#SelectField`;
  const destination = url(`${articlePath("inputs")}#SelectField`).href;
  if (scripts) await followOldBookmark(page, source, destination);
  else {
    await page.goto(source);
    await page.locator(".kit-directory #SelectField").click();
    await page.waitForURL(destination);
  }
  await page.locator("#SelectField:target").waitFor();
}

function bookmarkVisible(heading) {
  return heading.evaluate(async (node) => {
    await document.fonts.ready;
    await new Promise((done) =>
      requestAnimationFrame(() => requestAnimationFrame(done)),
    );
    const edge = document.querySelector(".top").getBoundingClientRect().bottom;
    const { top } = node.getBoundingClientRect();
    return top >= edge && top < innerHeight;
  });
}

// A shorter article can clamp the scroll position to its new maximum
// and put an API bookmark behind the header. The reader hasn't scrolled.
async function checkApiBookmark(page, width) {
  const anchor = width === 820 ? "useEnvironment" : "useContainerQuery";
  await page.goto(url(`${articlePath("utilities")}#${anchor}`).href);
  const target = page.locator(`#${anchor}:target`);
  const checklist = page.locator("#bag-check + fieldset:enabled");
  await checklist.waitFor();
  assert(await bookmarkVisible(target), `${anchor} hidden on load`);
  await checklist.evaluate((node) => {
    document.documentElement.style.overflowAnchor = "none";
    node.hidden = true;
  });
  assert(await bookmarkVisible(target), `${anchor} hidden after resize`);
  assert.equal(
    await page.locator(".toc a[aria-current]").getAttribute("href"),
    "#ClientOnly",
  );

  // A scrollbar or assistive technology can also move to the end without
  // a wheel, key or touch event. A later resize must leave the reader there.
  await checklist.evaluate((node) => {
    node.hidden = false;
  });
  assert(await bookmarkVisible(target), anchor);
  const atEnd = await checklist.evaluate(async (node) => {
    const root = document.documentElement;
    const settle = () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      );
    scrollTo({ top: root.scrollHeight, behavior: "instant" });
    await settle();
    node.hidden = true;
    await settle();
    return Math.abs(root.scrollHeight - innerHeight - scrollY) <= 1;
  });
  assert(atEnd, "The bookmark moved a reader away from the end");
}

// Let the reader reach the static article before React can measure its grids.
async function checkBookmark(page) {
  const bundle = /\/assets\/sharpen-ui-[a-f0-9]+\.js$/;
  const heading = page.locator("#sharpen-queue");
  const grid = page.locator("#bench-picks + fieldset");
  for (const arrival of ["native", "late", "partial"]) {
    const held = Promise.withResolvers();
    await page.route(bundle, async (route) => {
      await held.promise;
      await route.fallback();
    });
    try {
      // A cold link mustn't restore the previous reader's scroll position.
      if (arrival === "partial") await page.goto("about:blank");
      if (arrival === "late") await page.reload({ waitUntil: "commit" });
      else
        await page.goto(url(`${articlePath("structure")}#sharpen-queue`).href, {
          waitUntil: "commit",
        });
      await heading.evaluate((node, arrival) => {
        document.documentElement.style.overflowAnchor = "none";
        node.scrollIntoView();
        // WebKit can fire pageshow with the heading outside the viewport
        // or already visible, a line short of its final fragment alignment.
        if (arrival !== "native")
          addEventListener(
            "pageshow",
            () => {
              const top = arrival === "late" ? innerHeight : -22;
              scrollBy({ top, behavior: "instant" });
            },
            { once: true },
          );
      }, arrival);
    } finally {
      held.resolve();
    }
    await page.waitForLoadState("load");
    await page.unroute(bundle);
    await page.locator("#ui-examples fieldset:enabled").first().waitFor();
    if (arrival !== "native")
      await heading.evaluate((node) =>
        node.scrollIntoView({ behavior: "instant" }),
      );
    assert(
      await bookmarkVisible(heading),
      "The grid above the bookmark changed height",
    );
    // A second reflow can arrive independently of hydration, as with web fonts.
    await grid.evaluate((node, adjust) => {
      node.hidden = true;
      // WebKit can also adjust the scroll partway as the grid shrinks.
      if (adjust) scrollBy({ top: -39, behavior: "instant" });
    }, arrival === "late");
    assert(
      await bookmarkVisible(heading),
      "The bookmark moved behind the header",
    );
    if (arrival === "native") await page.keyboard.press("Home");
    // A reader can scroll up in the same frame as an article reflow.
    const destination = arrival === "partial" ? 200 : 0;
    await grid.evaluate((node, top) => {
      scrollTo({ top, behavior: "instant" });
      node.hidden = false;
    }, destination);
    assert(
      !(await bookmarkVisible(heading)),
      "Resizing pulled the reader back to the bookmark",
    );
    assert.equal(await page.evaluate(() => Math.round(scrollY)), destination);
  }
}

const browser = await engine.launch();
try {
  for (const [width, height, scale, scripts, reduced] of [
    [390, 844, 100, true, false],
    [820, 1180, 100, true, true],
    [1440, 900, 100, true, false],
    [320, 568, 200, true, true],
    [320, 568, 200, false, true],
  ]) {
    const context = await browser.newContext({
      viewport: { width, height },
      javaScriptEnabled: scripts,
      reducedMotion: reduced ? "reduce" : "no-preference",
    });
    const page = await context.newPage();
    const problems = [];
    page.on("pageerror", (error) => problems.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") problems.push(message.text());
    });
    await context.route("**/*", (route) => {
      const requested = new URL(route.request().url());
      if (requested.origin === guide.origin) return route.continue();
      problems.push(requested.href);
      return route.abort();
    });
    // Exercise permission refusal without writing to the reader's clipboard.
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: {
          async writeText(text) {
            if (window.delayCopy) {
              window.delayCopy = false;
              return new Promise((_, reject) => {
                window.refuseCopy = () => reject(new Error("Clipboard denied"));
              });
            }
            if (window.denyCopy) throw new Error("Clipboard denied");
            window.lastCopy = text;
          },
        },
      });
    });
    if (
      scripts &&
      width === 390 &&
      selected.some(({ key }) => key === "structure")
    )
      await checkBookmark(page);
    if (
      scripts &&
      (width === 820 || width === 1440) &&
      selected.some(({ key }) => key === "utilities")
    )
      await checkApiBookmark(page, width);
    for (const article of selected) {
      const { key } = article;
      const response = await page.goto(url(articlePath(key)).href);
      assert.equal(response.status(), 200);
      await page.evaluate((scale) => {
        document.documentElement.style.fontSize = `${scale}%`;
      }, scale);
      if (scripts) {
        if (key === "setup") await button(page, "Copy package.json").waitFor();
        else
          await page.locator("#ui-examples fieldset:enabled").first().waitFor();
      }
      await checkLayout(page, scripts);
      if (key === "setup") {
        await page
          .locator('.kit-directory li a[href="#ComponentProvider"]')
          .press("Enter");
        await page.locator("#ComponentProvider:target").waitFor();
        await checkLayout(page, scripts);
        if (scripts)
          await checkReply(
            page.locator('fieldset[aria-labelledby="starter"]'),
            3,
          );
      }
      await checkFields(page);
      if (key === "setup") await page.locator(".kit-topic > a").click();
      if (scripts && width === 390 && key === "hockey")
        await checkMissingScripts(page);
      if (key !== "setup") {
        const names = article.examples.flatMap(({ api }) =>
          Object.keys(api).filter((name) => /^[A-Z]/.test(name)),
        );
        assert.deepEqual(
          await page.locator(".kit-names h2 a").allTextContents(),
          names,
        );
        assert.deepEqual(
          await page.locator(".toc li a").allTextContents(),
          names,
        );
      }
      if (width === 1440) await checkHeaderClearance(page);
      if (!scripts) {
        await checkReference(page, response, article);
        if (key === "setup") {
          await checkInstall(page, scripts);
          assert.equal(await page.locator(".kit-find").isVisible(), false);
        }
        assert.equal(await page.locator("button[commandfor]").count(), 0);
        assert.equal(
          await page.locator("#ui-examples fieldset:enabled").count(),
          0,
        );
      } else {
        if (screenshots && engine !== webkit) {
          await mkdir(screenshots, { recursive: true });
          const suffix = engine === chromium ? "" : `-${engine.name()}`;
          await page.screenshot({
            path: join(screenshots, `sharpen-ui-${key}${suffix}-${width}.png`),
            fullPage: true,
          });
        }
        if (key === "setup") {
          await checkInstall(page, scripts);
          await checkDirectory(page);
        } else
          await checks[key]({
            page,
            width,
            scale,
            reduced,
            tab,
            button,
            focused,
          });
        if (key === "hockey") await checkSource(page);
      }
      await page.locator("details.kit-source").evaluateAll((list) => {
        for (const item of list) item.open = true;
      });
      await checkLayout(page, scripts);
      if (key === "hockey") {
        await page
          .locator("details.kit-source")
          .first()
          .evaluate((item) => {
            item.open = false;
          });
        await checkSourceLinks(page, scripts);
      }
      if (key === "dates") {
        await page.locator("details.kit-source").evaluateAll((list) => {
          for (const item of list) item.open = false;
        });
        await checkComponentViews(page, scripts, width);
      }
      assert.deepEqual(problems, [], `${key}: ${problems.join(", ")}`);
    }
    if (
      scripts &&
      width === 820 &&
      (!requested.size || requested.has("setup"))
    ) {
      await page.goto(url(`${articlePath("overlays")}#period-tools`).href);
      await page.locator("#ui-examples fieldset:enabled").first().waitFor();
      await button(page, "Update game").waitFor();
      await page
        .locator('.toc a[href="#Menubar"][aria-current]')
        .waitFor({ state: "attached" });
      // Old bookmarks should resolve before the directory hydrates. Keep
      // the query and do not interpret inherited object keys as routes.
      await followOldBookmark(
        page,
        `${guide.href}?view=api#source-game-reply`,
        url(`${articlePath("hockey")}?view=api#source-game-reply`).href,
      );
      await page.locator("#source-game-reply:target").waitFor();
      await followOldBookmark(
        page,
        `${guide.href}#LayerProps`,
        url(`${articlePath("navigation")}#LayerProps`).href,
      );
      await page.locator(".kit-source[open] dt#LayerProps:target").waitFor();
      await page.goto(`${guide.href}#constructor`);
      await button(page, "Copy package.json").waitFor();
      assert.equal(page.url(), `${guide.href}#constructor`);
      // Following a fragment while the directory is already open uses the
      // same destinations as a cold bookmark.
      await page.evaluate(() => {
        location.hash = "SelectField";
      });
      await page.waitForURL(url(`${articlePath("inputs")}#SelectField`).href);
      await page.locator("#SelectField:target").waitFor();
      // A source prefix belongs to an example, never an arbitrary API key.
      await page.goto(url(`${articlePath("setup")}#code-SelectField`).href);
      await button(page, "Copy package.json").waitFor();
      assert.equal(
        page.url(),
        url(`${articlePath("setup")}#code-SelectField`).href,
      );
      for (const [key, id, component] of [
        ["inputs", "forms", "SelectField"],
        ["display", "motion", "Person"],
      ]) {
        await page.goto(url(`${articlePath(key)}#${id}`).href);
        await page.locator(`#${id}:target`).waitFor();
        assert.equal(
          await page.locator(".toc a[aria-current]").getAttribute("href"),
          `#${component}`,
        );
      }
      assert.deepEqual(problems, []);
    }
    if (
      (!scripts || width === 1440) &&
      selected.some(({ key }) => key === "setup")
    ) {
      await checkGuideRails(page, scripts);
      assert.deepEqual(problems, []);
    }
    await context.close();
    console.log(
      `SharpenUI ${engine.name()} ${width}px ${scale}% ${scripts ? "interactive" : "without scripts"}`,
    );
  }
} finally {
  await browser.close();
}
