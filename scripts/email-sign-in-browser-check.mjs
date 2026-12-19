import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import net from "node:net";
import { chromium } from "playwright";
import { hashPassword } from "../src/accounts/password.ts";
import { linkConfirmPage } from "../src/web-routes.ts";
import {
  insertUserStatement,
  setCredentialStatements,
} from "./demo-account.ts";
import { applyLocal } from "./local-accounts.mjs";

// The two-step email sign-in on a local preview: the address step, the code step, the demo password step, the error states, the link page in the asking browser and in another one, and an unknown address's page up to the hand-off to Discord (Discord itself is faked, and the confirm page is rendered from its template). The preview's send_email binding writes each message to a file and prints its path; the check reads the code and link from there.
// It starts its own preview with a random session secret, and stops it when it ends. SHARPEN_PREVIEW_URL is only a port to avoid. SHARPEN_SCREENSHOTS is where the screenshots go.
const output = process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-review";
const taken = process.env.SHARPEN_PREVIEW_URL
  ? Number(new URL(process.env.SHARPEN_PREVIEW_URL).port)
  : 0;
const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
let port = await freePort();
while (port === taken) port = await freePort();
const origin = `http://127.0.0.1:${port}`;
const mail = [];
let heard = "";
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
    stdio: ["ignore", "pipe", "inherit"],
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
    },
  },
);
child.stdout.on("data", (chunk) => {
  heard += chunk;
  for (;;) {
    const to = /To: (\S+)\n(?:.*\n)*?Text: (\S+\.txt)/.exec(heard);
    if (!to) break;
    mail.push({ to: to[1], path: to[2] });
    heard = heard.slice(to.index + to[0].length);
  }
});
const stopPreview = () => {
  try {
    process.kill(-child.pid);
  } catch {}
};
process.once("exit", stopPreview);
for (let tries = 0; ; tries++) {
  const up = await fetch(`${origin}/health`)
    .then((response) => response.ok)
    .catch(() => false);
  if (up) break;
  assert.ok(tries < 120, "the preview did not start");
  await new Promise((resolve) => setTimeout(resolve, 1000));
}
await applyLocal(origin);

async function sql(text, params = []) {
  const base = `${origin}/cdn-cgi/local/explorer/api/d1/database`;
  const list = await (await fetch(base)).json();
  const accounts = list.result.find(({ name }) => name === "ACCOUNTS");
  const response = await fetch(`${base}/${accounts.uuid}/raw`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sql: text, params }),
  });
  const body = await response.json();
  assert.ok(body.success, JSON.stringify(body.errors));
  return body.result[0].results.rows;
}
const now = new Date().toISOString();
const demoName = "review@sharpen.here";
const demoPassword = "correct horse battery staple";
const demoId = randomUUID();
// A preview keeps its database between runs.
await sql(
  'delete from "account" where "userId" in (select "id" from "user" where "username" = ?)',
  [demoName],
);
await sql('delete from "user" where "username" = ?', [demoName]);
for (const { sql: text, params } of [
  insertUserStatement(demoId, demoName, now),
  ...setCredentialStatements(
    demoId,
    randomUUID(),
    await hashPassword(demoPassword),
    now,
  ),
])
  await sql(text, params);
const WIDTHS = [390, 820, 1440];
// The preview keeps its database between runs, so a run starts with fresh limits.
await sql('delete from "rateLimit"');
const run = randomBytes(4).toString("hex");
const addressAt = (width) => `skater${width}-${run}@example.com`;
for (const width of WIDTHS)
  await sql(
    'insert into "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt", "discordId", "kind") values (?, ?, ?, 1, ?, ?, ?, \'person\')',
    [
      randomUUID(),
      "Skater",
      addressAt(width),
      now,
      now,
      String(BigInt(`0x${run}`) * 10000n + BigInt(width)).padStart(17, "1"),
    ],
  );

const delivered = async (to, count) => {
  for (let tries = 0; tries < 60; tries++) {
    const found = mail.filter((m) => m.to === to);
    if (found.length >= count) return readFile(found[count - 1].path, "utf8");
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`No mail for ${to}`);
};
const NEXT = "/apps/player";
const failures = [];
const browser = await chromium.launch({ headless: true });
try {
  await mkdir(output, { recursive: true });
  for (const width of WIDTHS) {
    const address = addressAt(width);
    const context = await browser.newContext({
      viewport: { width, height: 844 },
      reducedMotion: "reduce",
      hasTouch: width < 600,
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => failures.push(error.message));
    const shot = (name) =>
      page.screenshot({ path: `${output}/${name}-${width}.png` });
    const layout = async () => {
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      );
      assert.ok(
        overflow <= 0,
        `Sign-in is wider than the viewport at ${width}`,
      );
      const heights = await page
        .locator(".sign-in-form input:not([type=hidden]), .sign-in-form button")
        .evaluateAll((nodes) =>
          nodes.map((n) => Math.round(n.getBoundingClientRect().height)),
        );
      assert.equal(
        new Set(heights).size,
        1,
        `Unequal control heights ${heights}`,
      );
      return page.getByRole("heading", { level: 1 }).boundingBox();
    };

    /** The address notice: one, one line, informational, and the field below it stays put. */
    const noticeAt = async (address) => {
      await page.waitForFunction(() => {
        const notice = document.querySelector(".sign-in-form .notice");
        return (
          notice &&
          getComputedStyle(notice).borderInlineStartWidth === "3px" &&
          document.activeElement?.matches("#sign-in-code, #sign-in-password")
        );
      });
      return page.evaluate((expected) => {
        const notices = [...document.querySelectorAll(".sign-in-form .notice")];
        const notice = notices[0];
        const bdi = notice?.querySelector("bdi");
        const rect = (el) => {
          const b = el.getBoundingClientRect();
          return { x: b.x, y: b.y, width: b.width, height: b.height };
        };
        const style = getComputedStyle(notice);
        const tops = [...notice.querySelectorAll(".address-line > *")].map(
          (el) => Math.round(el.getBoundingClientRect().top),
        );
        const code = document.querySelector("#sign-in-code, #sign-in-password");
        return {
          count: notices.length,
          role: notice.getAttribute("role"),
          neutral: notice.classList.contains("notice--neutral"),
          filled: !/rgba\(.*,\s*0\)$|transparent/.test(style.backgroundColor),
          rule: style.borderInlineStartWidth,
          oneLine: new Set(tops).size === 1,
          title: bdi.getAttribute("title"),
          shown: bdi.textContent,
          cut: bdi.scrollWidth > bdi.clientWidth,
          expected,
          notice: rect(notice),
          field: rect(code),
          focused: document.activeElement === code,
        };
      }, address);
    };
    const assertNotice = (n, address, where) => {
      assert.equal(n.count, 1, `One notice, ${where}`);
      assert.equal(n.role, "status", `Notice is a status, ${where}`);
      assert.ok(
        n.neutral && n.filled && n.rule === "3px",
        `Informational styling, ${where} ${JSON.stringify(n)}`,
      );
      assert.ok(n.oneLine, `Notice on one line, ${where}`);
      assert.equal(n.title, address, `Full address in the title, ${where}`);
      assert.equal(n.shown, address, `Address text, ${where}`);
      assert.ok(n.focused, `Focus stays on the field, ${where}`);
    };

    await page.goto(`${origin}/signin?next=${encodeURIComponent(NEXT)}`);
    assert.equal(
      await page.getByText(/demo/i).count(),
      0,
      "Demo wording on the page",
    );
    const headingAtEmail = await layout();
    await shot("email");

    // The code step.
    await page.getByLabel("Email").fill(address);
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByLabel("Code").waitFor();
    await page.waitForFunction(
      () => document.activeElement?.id === "sign-in-code",
      undefined,
      { timeout: 3000 },
    );
    const headingAtCode = await layout();
    assert.equal(
      headingAtCode.y,
      headingAtEmail.y,
      "The heading moved between steps",
    );
    await shot("code");
    const codeNotice = await noticeAt(address);
    assertNotice(codeNotice, address, `code step at ${width}`);
    assert.equal(
      await page.locator(".sign-in-form .notice").textContent(),
      `Check ${address} for a code.`,
    );
    const text = await delivered(address, 1);
    const code = /Your code is (\d{6})/.exec(text)?.[1];
    assert.ok(code, "No code in the mail");
    const link = /(http\S*\/auth\/email\?token=[\w-]+)/.exec(text)?.[1];
    assert.ok(link, "No link in the mail");

    // A wrong code keeps the step and says so.
    await page.getByLabel("Code").fill(code === "000000" ? "000001" : "000000");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.locator("#sign-in-error").waitFor();
    await layout();
    await shot("error");

    // The right code signs in.
    await page.getByLabel("Code").fill(code);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(
      (url) => !url.pathname.startsWith("/signin") && url.pathname !== "/",
      { waitUntil: "commit" },
    );
    const held = (await context.cookies()).some((c) =>
      c.name.includes("session_token"),
    );
    assert.ok(held, "The code did not sign in");
    await context.clearCookies();

    // The link, in the asking browser and in another one.
    await page.goto(`${origin}/signin?next=${encodeURIComponent(NEXT)}`);
    await page.getByLabel("Email").fill(address);
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByLabel("Code").waitFor();
    const second = await delivered(address, 2);
    const secondLink = /(http\S*\/auth\/email\?token=[\w-]+)/.exec(second)?.[1];
    const elsewhere = await browser.newContext({
      viewport: { width, height: 844 },
    });
    const away = await elsewhere.newPage();
    await away.goto(secondLink);
    assert.equal(
      await away.getByRole("button", { name: "Continue" }).count(),
      0,
      "The link offers to sign in elsewhere",
    );
    await away.screenshot({ path: `${output}/link-elsewhere-${width}.png` });
    assert.equal(
      (await elsewhere.cookies()).some((c) => c.name.includes("session_token")),
      false,
    );
    await elsewhere.close();
    await page.goto(secondLink);
    await page.getByRole("button", { name: "Continue" }).waitFor();
    assert.equal(
      (await context.cookies()).some((c) => c.name.includes("session_token")),
      false,
      "Opening the link signed in",
    );
    await shot("link-asking");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.waitForURL((url) => !url.pathname.startsWith("/auth/email"), {
      waitUntil: "commit",
    });
    assert.ok(
      (await context.cookies()).some((c) => c.name.includes("session_token")),
      "The link did not sign in",
    );
    await context.clearCookies();

    // An address on no account: its link offers Discord only in the browser that asked.
    const unknown = `unknown${width}-${run}@example.com`;
    await page.goto(`${origin}/signin?next=${encodeURIComponent(NEXT)}`);
    await page.getByLabel("Email").fill(unknown);
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByLabel("Code").waitFor();
    const unknownLink = /(http\S*\/auth\/email\?token=[\w-]+)/.exec(
      await delivered(unknown, 1),
    )?.[1];
    assert.ok(unknownLink, "No link in the not-linked mail");
    const stranger = await browser.newContext({
      viewport: { width, height: 844 },
    });
    const strangerPage = await stranger.newPage();
    await strangerPage.goto(unknownLink);
    assert.equal(
      await strangerPage
        .getByRole("button", { name: "Link with Discord" })
        .count(),
      0,
      "Another browser is offered Discord",
    );
    await stranger.close();
    await page.goto(unknownLink);
    const discordButton = page.getByRole("button", {
      name: "Link with Discord",
    });
    await discordButton.waitFor();
    assert.ok(
      (await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      )) <= 0,
      `The unknown-email page is wider than the viewport at ${width}`,
    );
    await shot("unknown");
    let toDiscord = "";
    await page.route(
      (url) => url.pathname === "/auth/email/attach",
      async (route) => {
        const sent = await route.fetch({ maxRedirects: 0 });
        const { location, ...headers } = sent.headers();
        await route.fulfill({
          status: 200,
          headers,
          contentType: "text/html",
          body: "Attached",
        });
        const onward = await context.request.get(
          new URL(location, origin).href,
          { maxRedirects: 0 },
        );
        toDiscord = onward.headers().location ?? "";
      },
    );
    await discordButton.click();
    await page.waitForURL((url) => url.pathname === "/auth/email/attach", {
      waitUntil: "commit",
    });
    for (let tries = 0; !toDiscord && tries < 50; tries++)
      await page.waitForTimeout(100);
    assert.ok(
      toDiscord.startsWith("https://discord.com/"),
      "Link with Discord did not go to Discord",
    );
    assert.ok(
      (await context.cookies()).some((c) => c.name === "__Host-sharpen_link"),
      "Link with Discord set no link cookie",
    );
    assert.equal(
      (await context.cookies()).some((c) => c.name.includes("session_token")),
      false,
      "Link with Discord signed in",
    );
    const confirmed = await linkConfirmPage(
      unknown,
      "Skater",
      "check",
      NEXT,
      origin,
    ).text();
    await page.route(`${origin}/auth/link`, (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: confirmed }),
    );
    await page.goto(`${origin}/auth/link`);
    await page.getByRole("button", { name: "Link", exact: true }).waitFor();
    await page.getByRole("button", { name: "Cancel" }).waitFor();
    const confirmHeights = await page
      .locator('form[action$="/auth/link"] button')
      .evaluateAll((nodes) =>
        nodes.map((n) => Math.round(n.getBoundingClientRect().height)),
      );
    assert.equal(new Set(confirmHeights).size, 1, "Unequal confirm buttons");
    assert.ok(
      (await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      )) <= 0,
      `The confirm page is wider than the viewport at ${width}`,
    );
    await shot("link-confirm");
    await page.unroute(`${origin}/auth/link`);
    await context.clearCookies();

    // A long address shortens inside one line; the notice and the field keep their size and place.
    const long = `${"long".repeat(8)}-${run}@example.com`;
    await page.goto(`${origin}/signin?next=${encodeURIComponent(NEXT)}`);
    await page.getByLabel("Email").fill(long);
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByLabel("Code").waitFor();
    const longNotice = await noticeAt(long);
    assertNotice(longNotice, long, `long address at ${width}`);
    assert.ok(long.length >= 40, "The long address is 40 characters or more");
    assert.deepEqual(
      longNotice.notice,
      codeNotice.notice,
      `The notice changed size with a long address at ${width}`,
    );
    assert.deepEqual(
      longNotice.field,
      codeNotice.field,
      `The Code field moved with a long address at ${width}`,
    );
    if (width === WIDTHS[0])
      assert.ok(longNotice.cut, "The long address is cut with an ellipsis");
    await context.clearCookies();

    // The demo address asks for its password and sends no mail.
    const before = mail.length;
    await page.goto(`${origin}/signin?next=${encodeURIComponent(NEXT)}`);
    await page.getByLabel("Email").fill(demoName);
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByLabel("Password").waitFor();
    await page.waitForFunction(
      () => document.activeElement?.id === "sign-in-password",
      undefined,
      { timeout: 3000 },
    );
    const headingAtPassword = await layout();
    assert.equal(
      headingAtPassword.y,
      headingAtEmail.y,
      "The heading moved to the password step",
    );
    assert.equal(mail.length, before, "The demo address was mailed");
    const passwordNotice = await noticeAt(demoName);
    assertNotice(passwordNotice, demoName, `password step at ${width}`);
    await shot("password");
    // The password limit is shared by every width, so one wrong try is enough.
    if (width === WIDTHS[0]) {
      await page.getByLabel("Password").fill("not the password");
      await page.getByRole("button", { name: "Sign in" }).click();
      await page.locator("#sign-in-error").waitFor();
      await shot("password-error");
    }
    await page.getByLabel("Password").fill(demoPassword);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(
      (url) => !url.pathname.startsWith("/signin") && url.pathname !== "/",
      { waitUntil: "commit" },
    );
    await context.close();
  }
  assert.deepEqual(failures, []);
  console.log("Email sign-in checks passed.");
} finally {
  await browser.close();
  stopPreview();
}
