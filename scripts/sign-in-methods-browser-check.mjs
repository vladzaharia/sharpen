import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { chromium } from "./browsers.mjs";
import { identityPreview } from "./identity-preview.mjs";
import { applyLocal } from "./local-accounts.mjs";

// The ways to sign in on a local preview. One preview holds fake Apple and Google credentials (obviously fake values; nothing leaves the machine), others hold one of them or none. Discord comes first at full width, then Google and Apple in one row of equal halves (one alone takes the full width, none leaves nothing), then one "or" and the email field. Every name is whole and on one line, each button points at its start with the right `next`, Tab follows the visual order, and the marks keep their own paint and contrast in every theme. The code step offers none of them. Screenshots go to SHARPEN_SCREENSHOTS.
const output = process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-review";
const WIDTHS = [320, 390, 820, 1440];
const THEMES = ["app", "team", "lime", "teal"];
const NEXT = "/apps/player";
const GOOGLE_COLOURS = ["#4285f4", "#34a853", "#fbbc05", "#ea4335"];

const fakeKey = () =>
  generateKeyPairSync("ec", { namedCurve: "prime256v1" })
    .privateKey.export({ type: "pkcs8", format: "pem" })
    .toString();

async function startPreview({ apple = false, google = false } = {}) {
  return identityPreview({
    APPLE_CLIENT_ID: apple ? "fake.example.apple" : "",
    APPLE_TEAM_ID: apple ? "FAKETEAM00" : "",
    APPLE_KEY_ID: apple ? "FAKEKEY000" : "",
    APPLE_PRIVATE_KEY: apple ? fakeKey() : "",
    GOOGLE_CLIENT_ID: google ? "fake.apps.example.invalid" : "",
    GOOGLE_CLIENT_SECRET: google ? "fake-google-secret" : "",
  });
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
  await page.getByRole("textbox", { name: "Email" }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  return { context, page };
};

const PROVIDERS = {
  google: "Continue with Google",
  apple: "Continue with Apple",
};
const edges = async (locator) => {
  const { x, y, width, height } = await locator.boundingBox();
  return {
    left: x,
    right: x + width,
    top: y,
    bottom: y + height,
    width,
    height,
  };
};
/** A button's visible name: its words, on how many lines, and whether they and the mark stand inside it. */
const label = (link) =>
  link.evaluate((node) => {
    const words = [...node.querySelectorAll("span")].find(
      (span) => getComputedStyle(span).display !== "none",
    );
    const box = words.getBoundingClientRect();
    const mark = node.querySelector("svg").getBoundingClientRect();
    const own = node.getBoundingClientRect();
    return {
      text: words.textContent,
      lines: words.getClientRects().length,
      mark: [mark.width, mark.height],
      fits:
        node.scrollWidth <= node.clientWidth + 0.5 &&
        mark.left >= own.left &&
        mark.right < box.left &&
        box.right <= own.right,
    };
  });

const near = (a, b, label, slack = 1) =>
  assert.ok(Math.abs(a - b) <= slack, `${label}: ${a} vs ${b}`);

/** The layout the owner asked for, at one width. */
async function assertLayout(page, variant, where) {
  assert.ok(
    (await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    )) <= 0,
    `Wider than the viewport, ${where}`,
  );
  const main = page.getByRole("main");
  const heard = await main.ariaSnapshot();
  assert.equal(
    heard.match(/\bor\b/g)?.length,
    1,
    `"or" is announced once, ${where}\n${heard}`,
  );
  const want = {
    both: ["google", "apple"],
    google: ["google"],
    apple: ["apple"],
    none: [],
  }[variant];
  const links = await main
    .getByRole("link", { name: /^Continue with/ })
    .evaluateAll((nodes) =>
      nodes.map((node) =>
        (node.getAttribute("aria-label") ?? node.textContent).trim(),
      ),
    );
  assert.deepEqual(
    links,
    ["Continue with Discord", ...want.map((id) => PROVIDERS[id])],
    `Ways to sign in and their order, ${where}`,
  );
  const link = (name) => main.getByRole("link", { name, exact: true });
  const discord = await edges(link("Continue with Discord"));
  const or = await edges(main.getByText("or", { exact: true }));
  const email = await edges(main.getByRole("textbox", { name: "Email" }));
  const submit = await edges(main.getByRole("button", { name: "Continue" }));
  // From a tablet up to the split the email stands beside the other ways; elsewhere it is under them.
  const beside = email.left >= discord.right;
  assert.equal(beside, page.viewportSize().width === 820, `Columns, ${where}`);
  if (beside) near(discord.width, email.width, `Equal columns, ${where}`);
  else {
    near(discord.left, email.left, `Discord and email left edges, ${where}`);
    near(discord.right, email.right, `Discord and email right edges, ${where}`);
    assert.ok(or.bottom <= email.top, `Divider above the email, ${where}`);
  }
  near(submit.width, email.width, `Email and Continue widths, ${where}`);
  near(submit.height, email.height, `Email and Continue heights, ${where}`);
  let above = discord;
  const row = [];
  for (const id of want) {
    const name = PROVIDERS[id];
    const box = await edges(link(name));
    const drawn = await label(link(name));
    row.push(box);
    assert.equal(
      drawn.text,
      variant === "both" ? name.replace("Continue with ", "") : name,
      `${name} words, ${where}`,
    );
    assert.equal(drawn.lines, 1, `${name} on one line, ${where}`);
    assert.ok(drawn.fits, `${name} inside its button, ${where}`);
    assert.deepEqual(drawn.mark, [22, 22], `${name} mark size, ${where}`);
    near(box.height, email.height, `${name} height, ${where}`);
    assert.ok(box.top >= discord.bottom, `${name} below Discord, ${where}`);
    above = box;
  }
  if (beside)
    assert.ok(
      or.left >= discord.right && or.right <= email.left,
      `Divider between the columns, ${where}`,
    );
  else assert.ok(or.top >= above.bottom, `Divider below the buttons, ${where}`);
  if (!row.length) return;
  near(row[0].left, discord.left, `Row left edge, ${where}`);
  near(row.at(-1).right, discord.right, `Row right edge, ${where}`);
  if (variant === "both") {
    const [left, right] = row;
    near(left.top, right.top, `Google and Apple on one line, ${where}`);
    near(left.width, right.width, `Equal halves, ${where}`);
    near(right.left - left.right, 8, `Gap between the halves, ${where}`);
  }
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

let active;
try {
  await mkdir(output, { recursive: true });
  for (const [variant, config] of Object.entries(VARIANTS)) {
    active = await startPreview(config);
    const preview = active.origin;
    if (variant === "both") await applyLocal(preview);
    for (const theme of variant === "both" ? THEMES : ["app"])
      for (const width of WIDTHS) {
        const where = `${variant}, ${theme} at ${width}`;
        const { context, page } = await open(preview, width, theme);
        await assertLayout(page, variant, where);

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

        for (const link of await page
          .getByRole("link", { name: /^Continue with/ })
          .all()) {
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
            return [...document.querySelectorAll("main a[aria-label]")].map(
              (a) => ({
                name: a.getAttribute("aria-label"),
                background: solid(a),
                text: getComputedStyle(a).color,
                fills: [...a.querySelectorAll("svg path")].map(
                  (p) => getComputedStyle(p).fill,
                ),
              }),
            );
          });
          assert.equal(paint.length, 2, `Google and Apple painted, ${where}`);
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
          // The code is the one thing on its page: the other ways are one step back.
          if (width === 390) {
            await page
              .getByRole("textbox", { name: "Email" })
              .fill("skater@example.com");
            await page.getByRole("button", { name: "Continue" }).click();
            await page.getByRole("textbox", { name: "Code" }).waitFor();
            // The POST returns a new document. Its field can be visible before access.css loads.
            await page.waitForLoadState("load");
            assert.equal(
              await page.getByRole("link", { name: /^Continue with/ }).count(),
              0,
              `code step, ${where}`,
            );
            await page
              .getByRole("link", { name: "Use another email" })
              .waitFor();
            await page.screenshot({ path: `${output}/both-code-${width}.png` });
          }
        }
        await context.close();
      }
    await active.stop();
    active = undefined;
  }
  assert.deepEqual(failures, [], "Page errors");
  console.log("Sign-in methods check passed.");
} finally {
  await browser.close();
  await active?.stop();
}
