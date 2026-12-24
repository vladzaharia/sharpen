import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { originOf } from "../src/hosts.ts";
import { chromium } from "./browsers.mjs";
import { identityPreview } from "./identity-preview.mjs";
import { applyLocal, localSession } from "./local-accounts.mjs";

// Every form whose answer leads to another host, pressed in a browser and followed to where it ends, on *.sharpen.localhost names. A page's `form-action 'self'` stops a redirect that leaves the host, and only a browser shows that: a request that reads the Location passes.
// The provider credentials are fake, every https address is answered here, and nothing leaves the machine. It starts its own preview with a random session secret, and stops it when it ends.
const secret = randomBytes(32).toString("hex");
process.env.SESSION_SECRET = secret;
const mail = [];
let heard = "";
const { origin, stop } = await identityPreview(
  {
    SESSION_SECRET: secret,
    APPLE_CLIENT_ID: "fake.example.apple",
    APPLE_TEAM_ID: "FAKETEAM00",
    APPLE_KEY_ID: "FAKEKEY000",
    APPLE_PRIVATE_KEY: generateKeyPairSync("ec", { namedCurve: "prime256v1" })
      .privateKey.export({ type: "pkcs8", format: "pem" })
      .toString(),
    GOOGLE_CLIENT_ID: "fake.apps.example.invalid",
    GOOGLE_CLIENT_SECRET: "fake-google-secret",
  },
  (chunk) => {
    heard += chunk;
    for (;;) {
      const to = /To: (\S+)\n(?:.*\n)*?Text: (\S+\.txt)/.exec(heard);
      if (!to) break;
      mail.push({ to: to[1], path: to[2] });
      heard = heard.slice(to.index + to[0].length);
    }
  },
);
const { port } = new URL(origin);
await applyLocal(origin);

const at = (role, path = "/") =>
  `${originOf(`http://sharpen.localhost:${port}`, role)}${path}`;
const run = randomBytes(4).toString("hex");
let people = 0;
/** Nobody of an earlier run, whose address would still be on the account. */
const discordId = (person) =>
  String(BigInt(`0x${run}`) * 100n + BigInt(person)).padStart(18, "1");
const token = () => randomBytes(32).toString("base64url");

async function sql(text, params = []) {
  const base = `${origin}/cdn-cgi/local/explorer/api/d1/database`;
  const { result } = await (await fetch(base)).json();
  const { uuid } = result.find(({ name }) => name === "ACCOUNTS");
  const response = await fetch(`${base}/${uuid}/raw`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sql: text, params }),
  });
  assert.equal((await response.json()).success, true, text);
}
// The preview keeps its database between runs, so a run starts with fresh limits.
await sql('delete from "rateLimit"');
await sql('delete from "email_requests"');

/** The link of the newest mail to an address. */
async function mailed(to, path) {
  for (let tries = 0; tries < 60; tries++) {
    const found = mail.findLast((message) => message.to === to);
    if (found) {
      const text = await readFile(found.path, "utf8");
      const link = text.match(/http\S+/g)?.find((url) => url.includes(path));
      assert.ok(link, `No ${path} link in the mail`);
      return { link, code: /\b\d{8}\b/.exec(text)?.[0] };
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`No mail for ${to}`);
}

// A route handler never sees a request that a redirect made, so no outside name resolves at all.
const browser = await chromium.launch({
  headless: true,
  args: ["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE *.localhost"],
});
/** A new visitor. Whatever a page's policy refuses is kept, so that a stopped form says why. */
async function visitor() {
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const refused = [];
  await context.route(/^https:\/\//, (route) =>
    route.fulfill({ contentType: "text/html", body: "<title>Outside</title>" }),
  );
  // Discord's start leads on with a redirect, so it is read here and ends the visit.
  await context.route(
    (url) => url.pathname === "/auth/discord",
    async (route) => {
      const start = await route.fetch({ maxRedirects: 0 });
      assert.equal(
        new URL(start.headers().location).hostname,
        "discord.com",
        "The Discord start",
      );
      await route.fulfill({ contentType: "text/html", body: "Discord" });
    },
  );
  const page = await context.newPage();
  page.on("console", (message) => {
    if (message.text().includes("form-action")) refused.push(message.text());
  });
  return { context, page, refused };
}
/** Discord's answer, faked: the session a sign-in there leaves. */
async function signIn(context) {
  const pair = await localSession(
    {
      discordId: discordId(++people),
      name: "Skater",
    },
    origin,
  );
  await sql(`update "session" set "method" = 'discord' where "method" is null`);
  const cut = pair.indexOf("=");
  await context.addCookies([
    {
      name: pair.slice(0, cut),
      value: pair.slice(cut + 1),
      domain: ".sharpen.localhost",
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
}
/** Presses, and waits until the browser stands where the form leads. */
async function leads({ page, refused }, button, host, path, what) {
  await button.click();
  await page
    .waitForURL((url) => url.hostname === host && url.pathname === path, {
      timeout: 15_000,
    })
    .catch(() => {
      assert.fail(
        `${what} stays on ${page.url()}\n${refused.join("\n") || "Nothing was refused"}`,
      );
    });
  assert.deepEqual(refused, [], what);
}
const askByEmail = async (page, address) => {
  await page.getByLabel("Email").fill(address);
  await page.getByLabel("Email").press("Enter");
  await page.getByLabel("Code").waitFor();
};

try {
  // An unknown address goes to Discord, and the last Link goes on to the app.
  {
    const guest = await visitor();
    const { context, page } = guest;
    const address = `unknown-${run}@example.com`;
    await page.goto(at("auth", "/signin?next=/apps/player"));
    await askByEmail(page, address);
    await page.goto((await mailed(address, "/auth/email?")).link);
    await leads(
      guest,
      page.getByRole("button", { name: "Link with Discord" }),
      "auth.sharpen.localhost",
      "/auth/discord",
      "Link with Discord",
    );
    await signIn(context);
    await page.goto(at("auth", "/auth/link"));
    await leads(
      guest,
      page.getByRole("button", { name: "Add", exact: true }),
      "stride.sharpen.localhost",
      "/",
      "The last Add",
    );
  }

  // A mailed link adds an address and ends on the account page, which shows it.
  {
    const member = await visitor();
    const { context, page } = member;
    await signIn(context);
    await page.goto(at("auth", "/signin"));
    const address = `added-${run}@example.com`;
    const asked = await page.evaluate(async (address) => {
      const csrf = document.querySelector('input[name="csrf"]').value;
      const response = await fetch("/api/account/email", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
        body: JSON.stringify({ address }),
      });
      return response.status;
    }, address);
    assert.equal(asked, 200, "Asking to add an address");
    await page.goto((await mailed(address, "/auth/email/add?")).link);
    await leads(
      member,
      page.getByRole("button", { name: "Add", exact: true }),
      "auth.sharpen.localhost",
      "/",
      "Add",
    );
    await page.getByText(address).waitFor();
  }

  // Linking Apple or Google goes to the provider.
  for (const [id, host, path] of [
    ["google", "accounts.google.com", "/o/oauth2/v2/auth"],
    ["apple", "appleid.apple.com", "/auth/authorize"],
  ]) {
    const member = await visitor();
    const { context, page } = member;
    await signIn(context);
    await page.goto(at("auth", "/signin"));
    const name = id === "google" ? "Link Google" : "Link Apple";
    await leads(
      member,
      page.getByRole("button", { name, exact: true }),
      host,
      path,
      name,
    );
  }

  // Linking from the account beside Home: Auth has the form, and the way back is that side.
  {
    const member = await visitor();
    const { context, page } = member;
    await signIn(context);
    // Which apps Home offers is Discord's answer, so it is faked like the rest of Discord.
    await page.route(/\/api\/apps(\?|$)/, (route) =>
      route.fulfill({ json: { apps: [] } }),
    );
    await page.goto(at("home", "/?from=app&side=account"));
    await leads(
      member,
      page.getByRole("link", { name: "Link Google", exact: true }),
      "auth.sharpen.localhost",
      "/",
      "Link on Home",
    );
    const next = await page
      .locator('form[action$="/auth/link/google"] input[name="next"]')
      .inputValue();
    await leads(
      member,
      page.getByRole("button", { name: "Link Google", exact: true }),
      "accounts.google.com",
      "/o/oauth2/v2/auth",
      "Link Google from Home",
    );
    assert.ok(
      next.startsWith("/apps?from=app&side=account"),
      `Linking returns to ${next}`,
    );
    // Where Auth sends the person afterwards opens that side on Home again.
    await page.goto(at("auth", next));
    await page
      .getByRole("link", { name: "Link Google", exact: true })
      .waitFor();
    assert.equal(new URL(page.url()).hostname, "home.sharpen.localhost");
  }

  // A code typed in an app's sheet goes back to the app, and its session stays out of the browser.
  {
    const sheet = await visitor();
    const { context, page } = sheet;
    const address = `sheet-${run}@example.com`;
    const now = new Date().toISOString();
    await sql(
      'insert into "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt", "discordId", "kind") values (?, ?, ?, 1, ?, ?, ?, \'person\')',
      [crypto.randomUUID(), "Skater", address, now, now, discordId(++people)],
    );
    const start = new URLSearchParams({
      app: "stride",
      state: token(),
      code_challenge: token(),
      next: "/apps/player",
      via: "/auth/email",
    });
    await page.goto(at("auth", `/auth/native/start?${start}`));
    await askByEmail(page, address);
    const { code } = await mailed(address, "/auth/email?");
    await page.getByLabel("Code").fill(code);
    await leads(
      sheet,
      page.getByRole("button", { name: "Sign in", exact: true }),
      "stride.sharpen.localhost",
      "/native/callback",
      "The code in an app's sheet",
    );
    assert.ok(
      new URL(page.url()).searchParams.get("code"),
      "The app gets its code",
    );
    assert.deepEqual(
      (await context.cookies())
        .map(({ name }) => name)
        .filter((name) => name.includes("session")),
      [],
      "The sheet leaves no session in the browser",
    );
  }
  // A refused "Send again" leaves the field for the code already mailed.
  {
    const { context, page } = await visitor();
    await signIn(context);
    await page.goto(at("auth", "/signin"));
    await page.locator('[data-turn="add"]').first().click();
    await page.locator("#add-email").fill(`again-${run}@example.com`);
    await page.locator("#add-email").press("Enter");
    await page.locator("#add-code").waitFor();
    await context.setOffline(true);
    await page.locator("[data-again]").click();
    await page.locator("#add-code-error").waitFor();
    assert.ok(
      await page.locator("#add-code").isVisible(),
      "A refused Send again keeps the code's field",
    );
    await context.close();
  }
  console.log("Posted forms check passed.");
} finally {
  await browser.close();
  await stop();
}
