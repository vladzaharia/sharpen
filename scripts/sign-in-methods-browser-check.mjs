import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdir } from "node:fs/promises";
import net from "node:net";
import { chromium } from "playwright";
import { applyLocal } from "./local-accounts.mjs";

// The sign-in page's method layout: Discord full width, Google and Apple in one row of equal halves (one alone takes the full width, none leaves no row), then "or" and the email field. Below is the older description of the buttons on a local preview. One preview holds fake Apple and Google credentials (obviously fake values; nothing leaves the machine), one holds none. With credentials: Discord, Apple, Google and the email controls share one height and width at three widths, nothing overflows, each button points at its start with the right `next`, Tab follows the visual order, and the marks keep their contrast in every theme. Without: neither button exists. Screenshots go to SHARPEN_SCREENSHOTS.
const output = process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-review";
const taken = process.env.SHARPEN_PREVIEW_URL
  ? Number(new URL(process.env.SHARPEN_PREVIEW_URL).port)
  : 0;
const WIDTHS = [320, 390, 820, 1440];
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

async function startPreview({ apple = false, google = false } = {}) {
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
        APPLE_CLIENT_ID: apple ? "fake.example.apple" : "",
        APPLE_TEAM_ID: apple ? "FAKETEAM00" : "",
        APPLE_KEY_ID: apple ? "FAKEKEY000" : "",
        APPLE_PRIVATE_KEY: apple ? fakeKey() : "",
        GOOGLE_CLIENT_ID: google ? "fake.apps.example.invalid" : "",
        GOOGLE_CLIENT_SECRET: google ? "fake-google-secret" : "",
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

/** Every box the layout is about, measured in the page. */
const measure = (page) =>
  page.evaluate(() => {
    const rect = (el) => {
      const b = el.getBoundingClientRect();
      return {
        left: b.left,
        right: b.right,
        top: b.top,
        bottom: b.bottom,
        width: b.width,
        height: b.height,
      };
    };
    const name = (n) =>
      (n.getAttribute("aria-label") || n.textContent || "").trim();
    const labelOf = (a) => {
      const visible = [...a.querySelectorAll("span")].find(
        (s) => getComputedStyle(s).display !== "none",
      );
      const lines = visible ? visible.getClientRects().length : 0;
      const box = visible?.getBoundingClientRect();
      const mark = a.querySelector("svg")?.getBoundingClientRect();
      return {
        text: visible?.textContent ?? a.textContent.trim(),
        lines,
        short: visible?.classList.contains("provider-short") ?? false,
        clipped: a.scrollWidth > a.clientWidth + 0.5,
        mark: mark ? [mark.width, mark.height] : null,
        gap: box && mark ? box.left - mark.right : null,
        fits:
          box && mark
            ? box.right <= a.getBoundingClientRect().right &&
              mark.left >= a.getBoundingClientRect().left
            : true,
      };
    };
    const discord = document.querySelector("a.button--discord");
    const row = document.querySelector(".provider-row");
    const email = document.querySelector(
      ".sign-in-form input:not([type=hidden])",
    );
    const submit = document.querySelector(".sign-in-form button[type=submit]");
    const ors = [...document.querySelectorAll(".sign-in-or")];
    return {
      discord: discord && rect(discord),
      row: row && {
        ...rect(row),
        pair: row.classList.contains("provider-row--pair"),
      },
      providers: row
        ? [...row.querySelectorAll("a")].map((a) => ({
            name: name(a),
            ...rect(a),
            ...labelOf(a),
            href: a.getAttribute("href"),
          }))
        : [],
      email: email && rect(email),
      submit: submit && rect(submit),
      ors: ors.map((el) => ({
        ...rect(el),
        text: el.textContent.trim(),
        before: getComputedStyle(el, "::before").content,
        after: getComputedStyle(el, "::after").content,
      })),
      overflow: document.documentElement.scrollWidth - innerWidth,
    };
  });

const near = (a, b, label, slack = 1) =>
  assert.ok(Math.abs(a - b) <= slack, `${label}: ${a} vs ${b}`);

/** The layout the owner asked for, at one width. Returns whether the short labels are in use. */
async function assertLayout(page, variant, where) {
  const m = await measure(page);
  assert.ok(m.overflow <= 0, `Wider than the viewport, ${where}`);
  assert.equal(m.ors.length, 1, `One divider, ${where}`);
  const [or] = m.ors;
  assert.equal(or.text, "or", `Divider word, ${where}`);
  assert.equal(or.before, '""', `Hairlines carry no text, ${where}`);
  assert.equal(or.after, '""', `Hairlines carry no text, ${where}`);
  const heard = await page.locator(".access-actions").ariaSnapshot();
  assert.equal(
    heard.match(/\bor\b/g)?.length,
    1,
    `"or" is announced once, ${where}\n${heard}`,
  );
  near(m.discord.left, m.email.left, `Discord and email left edges, ${where}`);
  near(
    m.discord.right,
    m.email.right,
    `Discord and email right edges, ${where}`,
  );
  assert.ok(or.top >= m.discord.bottom, `Divider below the buttons, ${where}`);
  assert.ok(
    or.bottom <= m.email.top,
    `Divider above the email field, ${where}`,
  );
  if (variant === "none") {
    assert.equal(m.row, null, `No provider row, ${where}`);
    assert.deepEqual(m.providers, [], where);
    assert.ok(or.top >= m.discord.bottom, where);
    return false;
  }
  const want = {
    both: ["Continue with Google", "Continue with Apple"],
    google: ["Continue with Google"],
    apple: ["Continue with Apple"],
  }[variant];
  assert.deepEqual(
    m.providers.map((p) => p.name),
    want,
    `Provider order, ${where}`,
  );
  assert.ok(m.row.top >= m.discord.bottom, `Row below Discord, ${where}`);
  assert.ok(or.top >= m.row.bottom, `Divider below the row, ${where}`);
  near(m.row.left, m.discord.left, `Row left edge, ${where}`);
  near(m.row.right, m.discord.right, `Row right edge, ${where}`);
  for (const p of m.providers) {
    assert.equal(p.lines, 1, `${p.name} label on one line, ${where}`);
    assert.equal(p.clipped, false, `${p.name} label truncated, ${where}`);
    assert.ok(p.fits, `${p.name} label outside its button, ${where}`);
    assert.deepEqual(p.mark, [20, 20], `${p.name} mark size, ${where}`);
    near(p.height, m.discord.height, `${p.name} height, ${where}`);
  }
  if (variant === "both") {
    const [left, right] = m.providers;
    assert.ok(
      left.name.endsWith("Google") && right.name.endsWith("Apple"),
      where,
    );
    near(left.top, right.top, `Providers on one line, ${where}`);
    near(left.width, right.width, `Equal halves, ${where}`);
    near(left.left, m.discord.left, `Google left edge, ${where}`);
    near(right.right, m.discord.right, `Apple right edge, ${where}`);
    near(right.left - left.right, 10, `Gap between the halves, ${where}`);
    assert.equal(
      left.short,
      right.short,
      `Both labels use the same form, ${where}`,
    );
    for (const p of m.providers)
      assert.equal(
        p.text,
        p.short ? p.name.replace("Continue with ", "") : p.name,
        `${p.name} label text, ${where}`,
      );
    return left.short;
  }
  const [only] = m.providers;
  near(only.width, m.discord.width, `Single provider is full width, ${where}`);
  near(only.left, m.discord.left, where);
  assert.equal(
    only.short,
    false,
    `Single provider keeps its full label, ${where}`,
  );
  return false;
}

const tabOrder = async (page, count) => {
  const order = [];
  for (let i = 0; i < count; i++) {
    await page.keyboard.press("Tab");
    order.push(
      await page.evaluate(() => {
        const el = document.activeElement;
        return (
          el?.getAttribute("aria-label") ||
          el?.textContent ||
          el?.getAttribute("name") ||
          ""
        ).trim();
      }),
    );
  }
  return order;
};

const VARIANTS = {
  both: { apple: true, google: true },
  google: { google: true },
  apple: { apple: true },
  none: {},
};

try {
  await mkdir(output, { recursive: true });
  const shortAt = {};
  for (const [variant, config] of Object.entries(VARIANTS)) {
    const preview = await startPreview(config);
    if (variant === "both") await applyLocal(preview);
    for (const theme of variant === "both" ? THEMES : ["app"])
      for (const width of WIDTHS) {
        const where = `${variant}, ${theme} at ${width}`;
        const { context, page } = await open(preview, width, theme);
        const short = await assertLayout(page, variant, where);
        if (variant === "both") {
          shortAt[theme] ??= {};
          shortAt[theme][width] = short;
        }

        // Focus follows the visual order, and the divider adds no stop.
        const expected = [
          "Continue with Discord",
          ...(variant === "both" || variant === "google"
            ? ["Continue with Google"]
            : []),
          ...(variant === "both" || variant === "apple"
            ? ["Continue with Apple"]
            : []),
          "email",
          "Continue",
        ];
        const reached = (await tabOrder(page, 12)).filter((n) =>
          expected.includes(n),
        );
        assert.deepEqual(
          [...new Set(reached)].slice(0, expected.length),
          expected,
          `Tab order, ${where}`,
        );

        for (const link of await page.locator("a.button").all()) {
          assert.equal(
            await link.evaluate((n) => getComputedStyle(n).cursor),
            "pointer",
            where,
          );
          const href = await link.getAttribute("href");
          const id = href.match(/^\/auth\/(\w+)/)?.[1];
          assert.equal(
            href,
            `/auth/${id}?next=${encodeURIComponent(NEXT)}`,
            `href, ${where}`,
          );
        }

        if (variant === "both") {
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
              .filter((a) =>
                /Apple|Google/.test(a.getAttribute("aria-label") ?? ""),
              )
              .map((a) => ({
                name: a.getAttribute("aria-label"),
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
                  `Google ${colour} contrast, ${where}`,
                );
            }
          }
        }
        if (theme === "app")
          await page.screenshot({ path: `${output}/${variant}-${width}.png` });

        if (variant === "both" && theme === "app") {
          // The code step keeps the same row and the same single divider.
          if (width === 390) {
            await page.fill("#sign-in-email", "skater@example.com");
            await page.click(".sign-in-form button[type=submit]");
            await page.waitForSelector("#sign-in-code");
            await assertLayout(page, "both", `code step, ${where}`);
            await page.screenshot({ path: `${output}/both-code-${width}.png` });
          }
        }
        await context.close();
      }
    stopAll();
    previews.length = 0;
  }
  console.log("Short labels used at:", JSON.stringify(shortAt));
  assert.deepEqual(failures, [], "Page errors");
  console.log("Sign-in methods check passed.");
} finally {
  await browser.close();
  stopAll();
}
