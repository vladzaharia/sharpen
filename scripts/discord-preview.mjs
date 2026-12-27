// Lays the built Discord messages beside the drawn ones, phone width, dark and light, and the built one once more at
// desktop width, one page for each page of the design, outside the repository.
// npm run discord:preview -- --design <the design's final folder> [--out <folder>] [--only 04]
//   --list            names every drawn scene, a name drawn twice with its section before it, and stops
//   --shots <folder>  also writes one PNG a scene: drawn left, built right, dark and then light, built on desktop last
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { CRESTS } from "../test/scenes/crests.ts";
import { chromium } from "./browsers.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const { values } = parseArgs({
  options: {
    design: { type: "string" },
    out: { type: "string" },
    only: { type: "string" },
    list: { type: "boolean" },
    shots: { type: "string" },
  },
});
if (!values.design) throw new Error("Pass --design <path to final>");
const design = resolve(values.design);
const outside = (path) => {
  const folder = resolve(path);
  if (!relative(root, folder).startsWith(".."))
    throw new Error("The preview is written outside the repository");
  mkdirSync(folder, { recursive: true });
  return folder;
};
const out = outside(values.out ?? join(tmpdir(), "sharpen-discord-preview"));
const shots = values.shots && outside(values.shots);
const url = (path) => pathToFileURL(path).href;
const json = (value) => JSON.stringify(value).replaceAll("<", "\\u003c");

/** The design's own pages, by number: 04 is 04-ice.html. */
const pages = readdirSync(design)
  .filter((name) => /^\d\d-.*\.html$/.test(name))
  .map((name) => ({ page: name.slice(0, 2), html: join(design, name) }))
  .filter(({ page }) => !values.only || page === values.only);
if (!pages.length) throw new Error(`No drawn page ${values.only ?? ""}`);

// Runs before the page's own scripts. A page hands its scenes to Page.draw, or to Book.add one group at a time; both
// are taken here and neither draws.
function collect() {
  window.drawn = [];
  const take = (name, change) => {
    let held;
    Object.defineProperty(window, name, {
      get: () => held,
      set: (value) => {
        held = value;
        change(value);
      },
    });
  };
  take("Page", (page) => {
    page.draw = ({ sections }) => window.drawn.push(...sections);
  });
  take("Book", (book) => {
    book.add = (id, title, ...shots) => window.drawn.push({ id, title, shots });
    book.show = () => {};
  });
}

// Runs after them: draws both sides of each scene.
function compare(scenes, art) {
  const main = document.createElement("main");
  main.className = "bench";
  // Our own styles stand at the end of the body, which is emptied here.
  document.head.append(document.querySelector("#bench"));
  document.body.replaceChildren(main);
  const add = (parent, tag, text = "") => {
    const node = parent.appendChild(document.createElement(tag));
    node.textContent = text;
    return node;
  };
  const cast = {
    me: Cast.me,
    app: Cast.app,
    server: Cast.server,
    users: Cast.users,
    roles: Cast.roles,
    channels: Cast.channels,
    files: Parts.files,
  };
  const base = {
    data: cast,
    now: Cast.START - 7 * 3600,
    timeZone: "America/Los_Angeles",
  };
  const named = (ids = {}, from = {}) =>
    Object.fromEntries(
      Object.entries(ids).flatMap(([id, key]) =>
        // The design's cast is smaller than the bench's club.
        from[key] ? [[id, from[key]]] : [],
      ),
    );
  const emoji = (value) =>
    Object.fromEntries(
      [...JSON.stringify(value).matchAll(/<a?:(\w+):\d+>|"name":"(\w+)"/g)]
        .map(([, text, button]) => text ?? button)
        .map((name) => [
          name,
          art[name] ?? art[name.replace(/_[a-f\d]{6}$/, "")],
        ]),
    );
  for (const { title, message, shown } of scenes) {
    const found = window.drawn.flatMap((section) =>
      section.shots.filter((x) =>
        [x.title, `${section.title}: ${x.title}`].includes(title),
      ),
    );
    const shot = found.length === 1 ? found[0] : undefined;
    const drawn = shot && { ...(shot.scene ?? { form: shot.form }) };
    const built = shown ?? { messages: [{ message }] };
    const files = shown ? (shown.files ?? {}) : Parts.files;
    const section = add(main, "section");
    add(section, "h2", title);
    const errors = built.form
      ? KitCheck.form(built.form).errors
      : built.messages
          .filter((entry) => !entry.author)
          .flatMap(
            (entry) => KitCheck.message(entry.message, { files }).errors,
          );
    if (!shot)
      errors.push({
        path: "scene",
        text: found.length
          ? "is drawn more than once: name its section first"
          : "is not drawn",
      });
    if (errors.length)
      add(
        section,
        "pre",
        errors.map(({ path, text }) => `${path} ${text}`).join("\n"),
      );
    const row = add(section, "div");
    row.className = "row";
    const data = {
      ...cast,
      ...(built.me && { me: built.me }),
      users: { ...Cast.users, ...named(built.people, Cast.users) },
      roles: { ...Cast.roles, ...named(built.roles, Cast.roles) },
      channels: { ...Cast.channels, ...built.channels },
      files,
      emoji: emoji(built),
    };
    const sides = {
      Drawn: drawn && { ...base, ...drawn },
      Built: {
        ...base,
        place: drawn?.place ?? { kind: "dm", name: "Sharpen" },
        ...built,
        messages: (built.messages ?? []).map((entry) => ({
          time: drawn?.messages?.at(-1)?.time,
          ...entry,
        })),
        data,
      },
    };
    for (const theme of ["dark", "light"])
      for (const [side, scene] of Object.entries(sides)) {
        const figure = add(row, "figure");
        add(figure, "figcaption", `${side}, ${theme}`);
        const phone = add(figure, "div");
        if (!scene) continue;
        // Without the phone's frame nothing is scrolled away; a lock screen is nothing but its frame.
        Kit.draw(phone, {
          ...scene,
          theme,
          frame: scene.lock ? "phone" : "none",
        });
      }
    const desktop = add(row, "figure");
    desktop.className = "desktop";
    add(desktop, "figcaption", "Built, desktop");
    Kit.draw(add(desktop, "div"), {
      ...sides.Built,
      theme: "dark",
      frame: "none",
    });
  }
}

const style = `<style id="bench">
  :root { color-scheme: dark; background: #0b0c0e; }
  body { margin: 0; }
  .bench { inline-size: max-content; color: #e6e7ea; font: 15px/21px system-ui, sans-serif; }
  .bench > section { padding: 16px; }
  .bench > section > .row { display: grid; grid-template-columns: repeat(4, 390px) 660px; gap: 16px; align-items: start; }
  .bench > section > .row > figure { margin: 0; min-inline-size: 0; }
  .bench > section > h2 { margin: 0 0 8px; font: 600 20px/26px system-ui, sans-serif; }
  .bench > section > pre { margin: 0 0 8px; white-space: pre-wrap; color: #ffb4a9; }
</style>`;
/** The design's page as it stands, with its own styles and scripts in their order, and ours around them. */
const write = ({ page, html }, scenes, art) => {
  const path = join(out, `${page}.html`);
  const own = readFileSync(html, "utf8");
  writeFileSync(
    path,
    own.replace(
      /<head>/i,
      () =>
        `<head><base href="${url(join(design, "/"))}"><script>(${collect})();</script>`,
    ) + `${style}<script>(${compare})(${json(scenes)}, ${json(art)});</script>`,
  );
  return path;
};

function builtScenes() {
  const file = join(out, "scenes.json");
  const run = (command, args) =>
    execFileSync(command, args, {
      cwd: root,
      stdio: "inherit",
      env: { ...process.env, SCENES_OUT: file },
    });
  run(process.execPath, ["scripts/build-client.mjs"]);
  run("npx", [
    "vitest",
    "run",
    "test/discord-scenes",
    "--mode=preview",
    "--testTimeout=60000",
    "--reporter=default",
    "--reporter=./scripts/scene-reporter.mjs",
  ]);
  return JSON.parse(readFileSync(file, "utf8"));
}

const scenes = values.list ? [] : builtScenes();
// The built side shows the pictures that are uploaded, which carry the outline, under the plain name and under an uploaded one.
const folder = join(root, "assets/emojis");
const art = Object.fromEntries(
  readdirSync(folder)
    .sort((a, b) => a.endsWith(".png") - b.endsWith(".png"))
    .map((name) => [name.replace(/\.\w+$/, ""), url(join(folder, name))]),
);
const browser =
  values.list || shots ? await chromium.launch({ headless: true }) : undefined;
try {
  for (const drawn of pages) {
    const mine = scenes.filter(({ page }) => page === drawn.page);
    if (!values.list && !mine.length) continue;
    const path = write(drawn, mine, art);
    if (!browser) {
      console.log(`Preview: ${path}`);
      continue;
    }
    const tab = await browser.newPage({
      viewport: { width: 2332, height: 1000 },
    });
    // A page's last scripts may look for what Page.draw left out here; that costs no scene.
    const faults = [];
    tab.on("pageerror", (error) => faults.push(String(error)));
    // An opponent's logo has a web address; its crest answers for it here.
    await tab.route(/\/team-logos\/\d+\.png$/, (route) => {
      const at = Number(/(\d\d)\.png$/.exec(route.request().url())?.[1]);
      const png = Object.values(CRESTS)[at];
      return png
        ? route.fulfill({
            contentType: "image/png",
            body: Buffer.from(png, "base64"),
          })
        : route.abort();
    });
    await tab.goto(url(path));
    if (values.list) {
      const sections = await tab.evaluate(() =>
        window.drawn.map(({ title, shots }) => ({
          title,
          shots: shots.map((shot) => shot.title),
        })),
      );
      if (!sections.length)
        throw new Error(`${drawn.page} gave no scene: ${faults.join("; ")}`);
      const names = sections.flatMap((section) => section.shots);
      const twice = (title) => names.filter((x) => x === title).length > 1;
      for (const section of sections) {
        console.log(`${drawn.page}  ${section.title}`);
        for (const title of section.shots)
          console.log(
            `      ${twice(title) ? `${section.title}: ` : ""}${title}`,
          );
      }
    } else {
      await tab.evaluate(() => document.fonts.ready);
      await tab.waitForLoadState("networkidle");
      const sections = await tab.locator(".bench > section").all();
      if (sections.length !== mine.length)
        throw new Error(`${drawn.page} broke off: ${faults.join("; ")}`);
      for (const [n, section] of sections.entries()) {
        const name = mine[n].title.toLowerCase().replace(/[^a-z\d]+/g, "-");
        const png = join(
          shots,
          `${drawn.page}-${name.replace(/^-|-$/g, "")}.png`,
        );
        await section.screenshot({ path: png });
        console.log(png);
      }
    }
    await tab.close();
  }
} finally {
  await browser?.close();
}
