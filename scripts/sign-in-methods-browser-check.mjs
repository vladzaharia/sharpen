import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import net from "node:net";
import { chromium } from "playwright";

// The sign-in page's provider buttons on a local preview. One preview holds fake Apple and Google credentials (obviously fake values; nothing leaves the machine), one holds none. With credentials: Discord, Apple, Google and the email controls share one height and width at three widths, nothing overflows, each button points at its start with the right `next`, Tab follows the visual order, and the marks keep their contrast in every theme. Without: neither button exists. Screenshots go to SHARPEN_SCREENSHOTS.
const output = process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-review";
const taken = process.env.SHARPEN_PREVIEW_URL
  ? Number(new URL(process.env.SHARPEN_PREVIEW_URL).port)
  : 0;
const WIDTHS = [390, 820, 1440];
const THEMES = ["app", "team", "lime", "teal"];
const NEXT = "/apps/player";
const GOOGLE_COLOURS = ["#4285f4", "#34a853", "#fbbc05", "#ea4335"];

const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

const fakeKey = () =>
  generateKeyPairSync("ec", { namedCurve: "prime256v1" })
    .privateKey.export({ type: "pkcs8", format: "pem" })
    .toString();

const previews = [];
const stopAll = () => {
  for (const child of previews) {
    try {
      process.kill(-child.pid);
    } catch {}
  }
};
process.once("exit", stopAll);

async function startPreview(providers) {
  let port = await freePort();
  while (port === taken) port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(
    "npx",
    [
      "cf",
      "dev",
      "--port",
      String(port),
      "--host",
      "127.0.0.1",
      "--",
      "--bypass-lock",
    ],
    {
      detached: true,
      stdio: ["ignore", "ignore", "inherit"],
      env: {
        ...process.env,
        SESSION_SECRET: randomBytes(32).toString("hex"),
        DISCORD_APPLICATION_ID: "100000000000000999",
        DISCORD_PUBLIC_KEY: "00",
        DISCORD_BOT_TOKEN: "unused",
        DISCORD_CLIENT_SECRET: "unused",
        PLATFORM_OPERATORS: "1",
        LEAGUE_LINK_KEY: randomBytes(32).toString("hex"),
        LEAGUE_LINK_KEYS: "",
        LEAGUE_URL_SERVERS: "100000000000000001",
        LEAGUE_URL_DENY: "",
        APPLE_CLIENT_ID: providers ? "fake.example.apple" : "",
        APPLE_TEAM_ID: providers ? "FAKETEAM00" : "",
        APPLE_KEY_ID: providers ? "FAKEKEY000" : "",
        APPLE_PRIVATE_KEY: providers ? fakeKey() : "",
        GOOGLE_CLIENT_ID: providers ? "fake.apps.example.invalid" : "",
        GOOGLE_CLIENT_SECRET: providers ? "fake-google-secret" : "",
      },
    },
  );
  previews.push(child);
  for (let tries = 0; ; tries++) {
    const up = await fetch(`${origin}/health`)
      .then((response) => response.ok)
      .catch(() => false);
    if (up) break;
    assert.ok(tries < 120, "the preview did not start");
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return origin;
}

const channels = (css) => {
  const found = /rgba?\(([^)]+)\)/.exec(css);
  assert.ok(found, `Unreadable colour ${css}`);
  const [r, g, b, a = 1] = found[1].split(/[ ,/]+/).map(Number);
  return { r, g, b, a };
};
const hex = (value) => ({
  r: Number.parseInt(value.slice(1, 3), 16),
  g: Number.parseInt(value.slice(3, 5), 16),
  b: Number.parseInt(value.slice(5, 7), 16),
});
const luminance = ({ r, g, b }) => {
  const [lr, lg, lb] = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const failures = [];
const browser = await chromium.launch({ headless: true });
const open = async (origin, width, theme, path = `/signin?next=${NEXT}`) => {
  const context = await browser.newContext({
    viewport: { width, height: 844 },
    reducedMotion: "reduce",
    hasTouch: width < 600,
  });
  await context.addCookies([
    { name: "sharpen_theme", value: theme, url: origin },
  ]);
  const page = await context.newPage();
  page.on("pageerror", (error) => failures.push(error.message));
  await page.goto(`${origin}${path}`);
  await page.waitForSelector(".sign-in-form");
  return { context, page };
};

try {
  await mkdir(output, { recursive: true });

  const on = await startPreview(true);
  for (const theme of THEMES)
    for (const width of WIDTHS) {
      const where = `${theme} at ${width}`;
      const { context, page } = await open(on, width, theme);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      );
      assert.ok(overflow <= 0, `Sign-in is wider than the viewport, ${where}`);

      const controls = page.locator(
        '.entry-body a.button, .sign-in-form input:not([type="hidden"]), .sign-in-form button',
      );
      const boxes = await controls.evaluateAll((nodes) =>
        nodes.map((n) => {
          const box = n.getBoundingClientRect();
          return {
            name: (n.textContent || n.getAttribute("name") || "").trim(),
            href: n.getAttribute("href"),
            width: Math.round(box.width),
            height: Math.round(box.height),
            top: box.top,
            left: box.left,
          };
        }),
      );
      assert.deepEqual(
        boxes.filter((b) => b.href).map((b) => b.name),
        [
          "Continue with Discord",
          "Continue with Apple",
          "Continue with Google",
        ],
        `Provider buttons or their order, ${where}`,
      );
      // Discord's button is taller than the email field and its button today; the providers match Discord, and the email controls match each other.
      for (const group of [
        boxes.filter((b) => b.href),
        boxes.filter((b) => !b.href),
      ])
        assert.equal(
          new Set(group.map((b) => b.height)).size,
          1,
          `Unequal control heights ${JSON.stringify(group.map((b) => [b.name, b.height]))}, ${where}`,
        );
      assert.equal(
        new Set(boxes.map((b) => b.width)).size,
        1,
        `Unequal control widths ${JSON.stringify(boxes.map((b) => b.width))}, ${where}`,
      );
      assert.equal(
        new Set(boxes.map((b) => b.left)).size,
        1,
        `Controls are not aligned, ${where}`,
      );
      for (const [name, provider] of [
        ["Continue with Discord", "discord"],
        ["Continue with Apple", "apple"],
        ["Continue with Google", "google"],
      ])
        assert.equal(
          boxes.find((b) => b.name === name)?.href,
          `/auth/${provider}?next=${encodeURIComponent(NEXT)}`,
          `${name} href, ${where}`,
        );
      const visual = boxes.toSorted((a, b) => a.top - b.top).map((b) => b.name);
      assert.deepEqual(
        visual,
        boxes.map((b) => b.name),
        `The page is not in visual order, ${where}`,
      );

      // Tab through the page; the controls must be reached top to bottom.
      const reached = [];
      for (let i = 0; i < 12 && reached.length < boxes.length; i++) {
        await page.keyboard.press("Tab");
        const name = await page.evaluate(() => {
          const el = document.activeElement;
          return (el?.textContent || el?.getAttribute("name") || "").trim();
        });
        if (boxes.some((b) => b.name === name) && !reached.includes(name))
          reached.push(name);
      }
      assert.deepEqual(reached, visual, `Tab order, ${where}`);

      // Contrast of every mark against the button it sits on.
      const paint = await page.evaluate(() => {
        const solid = (el) => {
          for (let n = el; n; n = n.parentElement) {
            const c = getComputedStyle(n).backgroundColor;
            if (!/rgba\(.*,\s*0\)$|transparent/.test(c)) return c;
          }
          return "rgb(0, 0, 0)";
        };
        return [...document.querySelectorAll("a.button")]
          .filter((a) => /Apple|Google/.test(a.textContent))
          .map((a) => ({
            name: a.textContent.trim(),
            background: solid(a),
            text: getComputedStyle(a).color,
            fills: [...a.querySelectorAll("svg path")].map(
              (p) => getComputedStyle(p).fill,
            ),
          }));
      });
      for (const button of paint) {
        const fill = channels(button.background);
        assert.ok(
          contrast(channels(button.text), fill) >= 4.5,
          `${button.name} text contrast, ${where}`,
        );
        if (button.name.endsWith("Apple"))
          for (const f of button.fills)
            assert.ok(
              contrast(channels(f), fill) >= 4.5,
              `Apple mark contrast, ${where}`,
            );
        else {
          assert.deepEqual(
            button.fills.map((f) => {
              const c = channels(f);
              return `#${[c.r, c.g, c.b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
            }),
            ["#ea4335", "#4285f4", "#fbbc05", "#34a853"],
            `Google G colours, ${where}`,
          );
          for (const colour of GOOGLE_COLOURS)
            assert.ok(
              contrast(hex(colour), fill) >= 3,
              `Google ${colour} contrast ${contrast(hex(colour), fill).toFixed(2)}, ${where}`,
            );
        }
      }
      await page.screenshot({ path: `${output}/on-${theme}-${width}.png` });
      await context.close();
    }

  const off = await startPreview(false);
  for (const theme of THEMES)
    for (const width of WIDTHS) {
      const { context, page } = await open(off, width, theme);
      const names = await page
        .locator("a.button")
        .evaluateAll((nodes) => nodes.map((n) => n.textContent.trim()));
      assert.deepEqual(
        names,
        ["Continue with Discord"],
        `Only Discord without credentials, ${theme} at ${width}`,
      );
      assert.equal(
        await page
          .locator('a[href^="/auth/apple"], a[href^="/auth/google"]')
          .count(),
        0,
      );
      assert.equal((await page.content()).includes("button--provider"), false);
      await page.screenshot({ path: `${output}/off-${theme}-${width}.png` });
      await context.close();
    }
  assert.deepEqual(failures, [], "Page errors");
  console.log("Sign-in methods check passed.");
} finally {
  await browser.close();
  stopAll();
}
