import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { hashPassword } from "../src/accounts/password.ts";
import { CODE_WRONG, PASSWORD_WRONG } from "../src/copy.ts";
import { linkConfirmPage } from "../src/web-routes.ts";
import { chromium } from "./browsers.mjs";
import {
  insertUserStatement,
  setCredentialStatements,
} from "./demo-account.ts";
import { identityPreview } from "./identity-preview.mjs";
import { applyLocal } from "./local-accounts.mjs";
import { asSaid } from "./said.mjs";

// The two-step email sign-in on a local preview: the address step, the code step, the demo password step, the error states, the link page in the asking browser and in another one, and an unknown address's page up to the hand-off to Discord (Discord itself is faked, and the confirm page is rendered from its template). The preview's send_email binding writes each message to a file and prints its path; the check reads the code and link from there.
// It starts its own preview with a random session secret, and stops it when it ends. SHARPEN_SCREENSHOTS is where the screenshots go.
const output = process.env.SHARPEN_SCREENSHOTS || "/private/tmp/sharpen-review";
const mail = [];
let heard = "";
const { origin, stop: stopPreview } = await identityPreview({}, (chunk) => {
  heard += chunk;
  for (;;) {
    const to = /To: (\S+)\n(?:.*\n)*?Text: (\S+\.txt)/.exec(heard);
    if (!to) break;
    mail.push({ to: to[1], path: to[2] });
    heard = heard.slice(to.index + to[0].length);
  }
});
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
// Each width is another visitor, and the preview keeps its database between runs.
const freshLimits = async () => {
  await sql('delete from "rateLimit"');
  await sql('delete from "email_requests"');
};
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
    await freshLimits();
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
    const main = page.getByRole("main");
    const code = page.getByRole("textbox", { name: "Code" });
    const signIn = main.getByRole("button", { name: "Sign in" });
    /** Nothing wider than the screen, every press large enough, and a boxed field as tall as its button. Returns where that button stands. */
    const layout = async (where, field, submit) => {
      // A new document can show its field before access.css is there.
      await page.waitForLoadState("load");
      await page.evaluate(() => document.fonts.ready);
      assert.ok(
        (await page.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        )) <= 0,
        `Wider than the viewport, ${where} at ${width}`,
      );
      await page.getByRole("heading", { level: 1 }).waitFor();
      for (const action of await main
        .getByRole("button")
        .or(main.getByRole("link"))
        .all()) {
        const box = await action.boundingBox();
        assert.ok(
          box && box.height >= 44,
          `${await action.textContent()} is ${box?.height} high, ${where} at ${width}`,
        );
      }
      const at = await submit.boundingBox();
      if (field)
        assert.equal(
          Math.round((await field.boundingBox()).height),
          Math.round(at.height),
          `Unequal control heights, ${where} at ${width}`,
        );
      return at;
    };
    /** Where the code went, or whose password is asked for: said once, whole, with the field holding the focus. */
    const saidTo = async (words, address, field, where) => {
      const said = main.getByRole("status");
      assert.equal(await said.count(), 1, `One status, ${where}`);
      assert.equal(await said.textContent(), words, `Words, ${where}`);
      const shown = main.getByTitle(address, { exact: true });
      assert.equal(await shown.textContent(), address, `Address, ${where}`);
      assert.ok(
        await shown.evaluate((node) => {
          const lines = [...node.getClientRects()];
          return (
            node.scrollWidth <= node.clientWidth + 1 &&
            lines.every(({ left, right }) => left >= 0 && right <= innerWidth)
          );
        }),
        `The whole address can be read, ${where}`,
      );
      await page.waitForFunction(
        (node) => document.activeElement === node,
        await field.elementHandle(),
      );
    };
    /** What went wrong is announced, seen, and tied to its field. */
    const failed = async (words, field, where) => {
      const alert = main.getByRole("alert");
      await alert.waitFor();
      assert.equal(await alert.textContent(), words, where);
      assert.equal(await field.getAttribute("aria-invalid"), "true", where);
      assert.equal(
        await field.getAttribute("aria-describedby"),
        await alert.getAttribute("id"),
        where,
      );
    };

    await page.goto(`${origin}/signin?next=${encodeURIComponent(NEXT)}`);
    assert.equal(
      await page.getByText(/demo/i).count(),
      0,
      "Demo wording on the page",
    );
    const email = page.getByRole("textbox", { name: "Email" });
    await layout(
      "email step",
      email,
      page.getByRole("button", { name: "Continue" }),
    );
    await shot("email");

    // The code step.
    await email.fill(address);
    await page.getByRole("button", { name: "Continue" }).click();
    await code.waitFor();
    const atCode = await layout("code step", undefined, signIn);
    await shot("code");
    await saidTo(`Sent to ${address}`, address, code, `code step at ${width}`);
    assert.ok(await signIn.isDisabled(), "Sign in waits for eight digits");
    assert.equal(
      await main.getByRole("link", { name: /Continue with/ }).count(),
      0,
      "The code is the one thing on its page",
    );
    const sent = [];
    const count = (request) => {
      if (request.method() === "POST" && request.postData()?.includes("code="))
        sent.push(request);
    };
    page.on("request", count);
    const text = await delivered(address, 1);
    const digits = /Your code is (\d{8})/.exec(text)?.[1];
    assert.ok(digits, "No code in the mail");
    const link = /(http\S*\/auth\/email\?token=[\w-]+)/.exec(text)?.[1];
    assert.ok(link, "No link in the mail");

    // The eighth digit sends the code. A wrong one keeps the step and says so.
    const refused = digits === "00000000" ? "00000001" : "00000000";
    const again = page.waitForEvent("load");
    await page.keyboard.type(refused);
    await again;
    await failed(CODE_WRONG, code, `wrong code at ${width}`);
    assert.equal(sent.length, 1, `The eighth digit sends once at ${width}`);
    assert.equal(
      (await layout("wrong code", undefined, signIn)).y,
      atCode.y,
      `Sign in moved when the code was wrong at ${width}`,
    );
    await shot("error");

    // The same digits are not sent again by themselves, only by the button.
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Backspace");
    await page.keyboard.type(refused.at(-1));
    assert.equal(await code.inputValue(), refused);
    // A post that had begun would show its button busy.
    assert.equal(await signIn.getAttribute("aria-busy"), null);
    assert.equal(sent.length, 1, `A refused code was sent again at ${width}`);
    const pressed = page.waitForEvent("load");
    await signIn.click();
    await pressed;
    await failed(CODE_WRONG, code, `wrong code, pressed at ${width}`);
    assert.equal(sent.length, 2, `Sign in sends the code at ${width}`);

    // The digits that did not work are chosen, so typing replaces them, and the last one signs in.
    await page.keyboard.type(digits);
    await page.waitForURL(
      (url) => !url.pathname.startsWith("/signin") && url.pathname !== "/",
      { waitUntil: "commit" },
    );
    assert.equal(sent.length, 3, `The right code was sent once at ${width}`);
    page.off("request", count);
    const held = (await context.cookies()).some((c) =>
      c.name.includes("session_token"),
    );
    assert.ok(held, "The code did not sign in");
    await context.clearCookies();

    // The link, in the asking browser and in another one.
    await page.goto(`${origin}/signin?next=${encodeURIComponent(NEXT)}`);
    await email.fill(address);
    await page.getByRole("button", { name: "Continue" }).click();
    await code.waitFor();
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
    // The same link in a second tab, pressed after the first.
    const late = await context.newPage();
    await late.goto(secondLink);
    await page.getByRole("button", { name: "Continue" }).click();
    await page.waitForURL((url) => !url.pathname.startsWith("/auth/email"), {
      waitUntil: "commit",
    });
    assert.ok(
      (await context.cookies()).some((c) => c.name.includes("session_token")),
      "The link did not sign in",
    );
    await context.clearCookies();
    const spent = late.getByRole("heading", { name: "This link expired" });
    await late.getByRole("button", { name: "Continue" }).click();
    await spent.waitFor();
    await late.goto(secondLink);
    await spent.waitFor();
    assert.equal(
      (await context.cookies()).some((c) => c.name.includes("session_token")),
      false,
      "A used link signed in",
    );
    await late.close();

    // An address on no account: its link offers Discord only in the browser that asked.
    const unknown = `unknown${width}-${run}@example.com`;
    await page.goto(`${origin}/signin?next=${encodeURIComponent(NEXT)}`);
    await email.fill(unknown);
    await page.getByRole("button", { name: "Continue" }).click();
    await code.waitFor();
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
    // The press has to bring the browser to the Discord start on its own. Discord itself is never reached.
    let toDiscord = "";
    await page.route(
      (url) => url.pathname === "/auth/discord",
      async (route) => {
        const start = await route.fetch({ maxRedirects: 0 });
        toDiscord = start.headers().location ?? "";
        await route.fulfill({ contentType: "text/html", body: "Discord" });
      },
    );
    await discordButton.click();
    await page.waitForURL((url) => url.pathname === "/auth/discord");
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
    await page.getByRole("button", { name: "Add", exact: true }).waitFor();
    await page.getByRole("button", { name: "Cancel" }).waitFor();
    await layout(
      "confirm page",
      undefined,
      page.getByRole("button", { name: "Add" }),
    );
    const [agree, cancel] = await Promise.all(
      ["Add", "Cancel"].map((name) =>
        page.getByRole("button", { name, exact: true }).boundingBox(),
      ),
    );
    assert.deepEqual(
      [cancel.x, cancel.width],
      [agree.x, agree.width],
      "Link and Cancel share their edges",
    );
    assert.ok(
      (await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      )) <= 0,
      `The confirm page is wider than the viewport at ${width}`,
    );
    await shot("link-confirm");
    // The address is what is being agreed to: none of it may be cut off.
    const endless = `${"skater".repeat(10)}@${"rink".repeat(12)}.${"club".repeat(12)}.example.com`;
    const agreed = await linkConfirmPage(
      endless,
      "Skater",
      "check",
      NEXT,
      origin,
    ).text();
    await page.route(`${origin}/auth/link`, (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: agreed }),
    );
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(`${origin}/auth/link`);
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    assert.deepEqual(
      await page.locator(".auth-said bdi").evaluate((address) => {
        const box = address.parentElement;
        const cut = [...address.getClientRects()].some(
          (line) => line.left < 0 || line.right > innerWidth,
        );
        return {
          cut,
          clipped:
            box.scrollWidth > box.clientWidth ||
            box.scrollHeight > box.clientHeight,
        };
      }),
      { cut: false, clipped: false },
      "Part of the address is hidden",
    );
    await page.setViewportSize({ width, height: 900 });
    await page.unroute(`${origin}/auth/link`);
    await context.clearCookies();

    // A long address is shown whole. "Send again" sends another code to it, and "Use another email" goes back to an empty field.
    const long = `${"long".repeat(8)}-${run}@example.com`;
    await page.goto(`${origin}/signin?next=${encodeURIComponent(NEXT)}`);
    await email.fill(long);
    await page.getByRole("button", { name: "Continue" }).click();
    await code.waitFor();
    await layout("long address", undefined, signIn);
    await saidTo(`Sent to ${long}`, long, code, `long address at ${width}`);
    if (width === WIDTHS[0]) {
      await delivered(long, 1);
      await main.getByRole("button", { name: "Send again" }).click();
      await delivered(long, 2);
      await code.waitFor();
      await saidTo(`New code sent to ${long}`, long, code, "sent again");
    }
    await main.getByRole("link", { name: "Use another email" }).click();
    await email.waitFor();
    assert.equal(await email.inputValue(), "");
    assert.equal(new URL(page.url()).searchParams.get("next"), NEXT);
    await context.clearCookies();

    // The demo address asks for its password and sends no mail.
    const before = mail.length;
    await page.goto(`${origin}/signin?next=${encodeURIComponent(NEXT)}`);
    await email.fill(demoName);
    await page.getByRole("button", { name: "Continue" }).click();
    const password = page.getByLabel("Password");
    await password.waitFor();
    await layout("password step", undefined, signIn);
    assert.equal(mail.length, before, "The demo address was mailed");
    await saidTo(demoName, demoName, password, `password step at ${width}`);
    await shot("password");
    // The password limit is shared by every width, so one wrong try is enough.
    if (width === WIDTHS[0]) {
      await password.fill("not the password");
      await signIn.click();
      await failed(PASSWORD_WRONG, password, "wrong password");
      await shot("password-error");
    }
    await password.fill(demoPassword);
    await signIn.click();
    await page.waitForURL(
      (url) => !url.pathname.startsWith("/signin") && url.pathname !== "/",
      { waitUntil: "commit" },
    );
    await context.close();
  }
  // A browser without `commandfor` still opens the theme picker on the way in, and moves on once it is closed.
  {
    await freshLimits();
    const older = await browser.newContext();
    await older.addInitScript(() => {
      delete HTMLButtonElement.prototype.commandForElement;
      addEventListener(
        "click",
        (event) => {
          if (event.target.closest?.("[commandfor]")) event.preventDefault();
        },
        true,
      );
    });
    const old = await older.newPage();
    await old.goto(`${origin}/signin?next=${encodeURIComponent(NEXT)}`);
    await old.getByRole("textbox", { name: "Email" }).fill(demoName);
    await old.getByRole("button", { name: "Continue", exact: true }).click();
    await old.getByLabel("Password").fill(demoPassword);
    await old.getByRole("button", { name: "Sign in" }).click();
    await old.getByRole("button", { name: "Theme picker" }).click();
    const picker = old.locator("#theme-picker[open]");
    await picker.waitFor({ timeout: 5000 });
    const held = old.url();
    await old.waitForTimeout(1500);
    assert.equal(old.url(), held, "The open picker did not hold the page");
    await picker.getByRole("button", { name: "Cancel" }).click();
    await old.waitForURL((url) => url.href !== held, { waitUntil: "commit" });
    await older.close();
  }
  assert.deepEqual(failures, []);
  console.log("Email sign-in checks passed.");
  // Forced colors drop the box shadow that draws a field, so it needs a border.
  await freshLimits();
  const forced = await browser.newContext({ forcedColors: "active" });
  const bare = await forced.newPage();
  await bare.goto(`${origin}/signin?next=${encodeURIComponent(NEXT)}`);
  assert.equal(
    await bare
      .getByRole("textbox", { name: "Email" })
      .evaluate((node) => getComputedStyle(node).borderTopWidth),
    "1px",
    "The email field has no edge in forced colors",
  );
  await forced.close();

  // The theme sheet holds the focus until it is closed, then gives it back to its button.
  const choosing = await browser.newContext({ reducedMotion: "reduce" });
  const chooser = await choosing.newPage();
  await chooser.goto(`${origin}/signin?next=${encodeURIComponent(NEXT)}`);
  const themes = chooser.getByRole("button", { name: "Theme picker" });
  await themes.click();
  const inSheet = () =>
    chooser.evaluate(
      () =>
        document.activeElement === document.body ||
        !!document.activeElement.closest("#theme-picker"),
    );
  for (const key of ["Tab", "Shift+Tab"])
    for (let press = 0; press < 8; press += 1) {
      await chooser.keyboard.press(key);
      assert.ok(await inSheet(), `${key} left the theme sheet`);
    }
  await chooser.mouse.click(2, 2);
  await chooser.keyboard.press("Escape");
  await chooser.locator("#theme-picker").waitFor({ state: "hidden" });
  assert.equal(
    await chooser.evaluate(() => document.activeElement.id),
    "theme-open",
    "Closing the theme sheet lost the focus",
  );
  await choosing.close();

  // The pages behind sign-in: large text, no signal and no scripts.
  await freshLimits();
  const walker = `walker-${run}@example.com`;
  await sql(
    'insert into "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt", "discordId", "kind") values (?, ?, ?, 1, ?, ?, ?, \'person\')',
    [
      randomUUID(),
      "Skater",
      walker,
      now,
      now,
      String(BigInt(`0x${run}`) * 10000n + 7n).padStart(17, "2"),
    ],
  );
  const signed = await browser.newContext({
    viewport: { width: 320, height: 640 },
    reducedMotion: "reduce",
  });
  const walk = await signed.newPage();
  await walk.goto(`${origin}/signin?next=${encodeURIComponent(NEXT)}`);
  await walk.getByRole("textbox", { name: "Email" }).fill(walker);
  // On a slow line, or filled in by a phone, the code can be there before the page's script is.
  const script = Promise.withResolvers();
  await walk.route("**/entry/sign-in.js", async (route) => {
    await script.promise;
    await route.continue();
  });
  await walk.getByRole("button", { name: "Continue", exact: true }).click();
  const walkCode = /\b\d{8}\b/.exec(await delivered(walker, 1))[0];
  await walk.getByRole("textbox", { name: "Code" }).fill(walkCode);
  script.resolve();
  await walk.waitForURL((url) => !url.pathname.startsWith("/signin"), {
    waitUntil: "commit",
  });

  await walk.goto(`${origin}/signin?delete=account`);
  await walk.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  assert.deepEqual(
    await walk.locator(".me-acts > *").evaluateAll((actions) =>
      actions.flatMap((action) => {
        const words = document.createTreeWalker(action, NodeFilter.SHOW_TEXT);
        const broken = [];
        for (let text = words.nextNode(); text; text = words.nextNode())
          for (const word of text.data.matchAll(/\S+/g)) {
            const range = document.createRange();
            range.setStart(text, word.index);
            range.setEnd(text, word.index + word[0].length);
            if (range.getClientRects().length > 1) broken.push(word[0]);
          }
        return broken;
      }),
    ),
    [],
    "A button's word is broken with large text",
  );

  await walk.goto(`${origin}/signin?report=abuse`);
  await walk.locator("#subject").fill("Someone");
  await walk.locator("#context").fill("Club");
  await walk.locator("#details").fill("What happened");
  await signed.setOffline(true);
  const report = walk.getByRole("button", { name: "Send report" });
  await report.click();
  await walk.getByText(asSaid("No signal.")).waitFor();
  assert.equal(
    await walk.locator("#details").inputValue(),
    "What happened",
    "A press without a signal lost what was typed",
  );
  await signed.setOffline(false);
  await report.click();
  await walk.getByRole("heading", { name: "Report received" }).waitFor();

  // A page with no line to say it lets the press go: the browser's own page says it.
  await walk.goto(`${origin}/nowhere`);
  await signed.setOffline(true);
  await Promise.all([
    walk.waitForEvent("requestfailed", (request) =>
      request.url().endsWith("/auth/logout"),
    ),
    walk.getByRole("button", { name: "Sign out" }).click(),
  ]);
  await signed.setOffline(false);

  const plain = await browser.newContext({
    javaScriptEnabled: false,
    reducedMotion: "reduce",
    storageState: await signed.storageState(),
  });
  const still = await plain.newPage();
  await still.goto(`${origin}/signin?report=abuse`);
  await still.locator("#subject").fill("Someone");
  await still.locator("#context").fill("Club");
  await still.locator("#details").fill("What happened");
  await still.getByRole("button", { name: "Send report" }).click();
  await still.locator("[data-copy]").waitFor({ state: "attached" });
  // What hides it is in the style sheet, which the page has only once it has loaded.
  await still.waitForLoadState("load");
  assert.equal(
    await still.locator("[data-copy]:visible").count(),
    0,
    "A control that needs a script is shown without one",
  );
  await plain.close();
  await signed.close();
} finally {
  await browser.close();
  await stopPreview();
}
