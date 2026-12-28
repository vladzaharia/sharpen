import assert from "node:assert/strict";
import {
  guildId,
  mePayload,
  mockPlayer,
  PINNED_NOW,
  playerUrl,
  settle,
} from "./fixture.mjs";
import { payload } from "./game.mjs";

/** Everything the page keeps: the saved answers, the changes that wait, and the note of the person. */
export const kept = (page) =>
  page.evaluate(async () => {
    const all = (request) =>
      new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const answers = [];
    for (const { name } of await indexedDB.databases()) {
      const db = await all(indexedDB.open(name));
      for (const store of db.objectStoreNames)
        answers.push(
          ...(await all(db.transaction(store).objectStore(store).getAll())),
        );
      db.close();
    }
    return { answers, holder: localStorage.getItem("sharpen-holder") };
  });
export const keptReads = async (page) =>
  (await kept(page)).answers.map(({ key }) => JSON.parse(key).at(-1));

async function until(run, message) {
  for (let i = 0; i < 100; i++) {
    if (await run()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail(message);
}

/** A kept answer goes with the token of the person who gave it, also under a new session.
 * `next` says who signs in while there is no signal, and how their profile read behaves. */
async function keptAnswer({ browser, origin }, next) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  const signIn = (session) =>
    context.addCookies([
      { name: "sharpen_marker", value: session.repeat(22), url: origin },
    ]);
  await signIn("a");
  const page = await context.newPage();
  const state = await mockPlayer(page, origin);
  state.csrf = "csrf-a";
  // The jar, not the request's headers: WebKit shows a route no Cookie header.
  const sessionOf = async () =>
    (await context.cookies(origin)).some(
      ({ value }) => value === "b".repeat(22),
    )
      ? "b"
      : "a";
  const other = next !== "same person";
  await page.route(`${origin}/api/player/me?*`, async (route) => {
    const session = await sessionOf();
    await route.fulfill({
      json: {
        ...mePayload(),
        ...(session === "b" && other && { personId: "p9", name: "Moreau" }),
        csrf: `csrf-${session}`,
        guildId,
      },
    });
  });
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  let failed = false;
  await page.route(`${origin}/api/profile?*`, async (route) => {
    if ((await sessionOf()) === "a") return route.fallback();
    if (next === "slow profile") await held;
    if (next === "failed profile" && !failed) {
      failed = true;
      return route.fulfill({ status: 503, json: { error: "Try again." } });
    }
    return route.fallback();
  });
  const sent = [];
  // Like the server, a token is good for its own session only.
  await page.route(`${origin}/api/player/action?*`, async (route) => {
    const session = await sessionOf();
    const token = route.request().headers()["x-csrf-token"];
    const accepted = token === `csrf-${session}`;
    sent.push({ session, token, accepted });
    await route.fulfill(
      accepted
        ? { json: { saved: true, game: null } }
        : { status: 403, json: { error: "Reload.", code: "stale-page" } },
    );
  });
  await page.goto(playerUrl(origin));
  const main = page.getByRole("main");
  await main.getByText("Running late", { exact: true }).waitFor();
  await context.setOffline(true);
  await main.getByText("Maybe", { exact: true }).first().click();
  await page.getByRole("button", { name: "Maybe", exact: true }).click();
  await main
    .getByRole("button", { name: "Maybe", pressed: true })
    .first()
    .waitFor();
  await page.clock.fastForward(600_000);
  assert.deepEqual(sent, []);

  await signIn("b");
  state.csrf = "csrf-b";
  if (other)
    state.profileExtra = {
      discord_id: "200000000000000009",
      name: "Moreau",
      display_name: "Moreau",
      person: { id: "p9", name: "Moreau", number: "18", team_override: null },
    };
  const header = page.waitForResponse((response) =>
    response.url().startsWith(`${origin}/api/player/me?`),
  );
  await context.setOffline(false);
  await header;
  await settle(page);
  // Coming back to the page sends what waits.
  const replay = () =>
    page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  if (!other) {
    await until(async () => {
      await replay();
      return sent.some(({ accepted }) => accepted);
    }, "The same person's answer is sent under their new session");
  } else {
    const before = sent.length;
    // One that comes while the answer is still on its way asks for nothing.
    await until(async () => {
      await replay();
      return sent.length > before;
    }, "The kept answer was tried");
    release();
    await settle(page);
    await replay();
    await settle(page);
    assert.deepEqual(
      sent.filter(({ token }) => token !== "csrf-a"),
      [],
      `${next}: nothing of one person goes out with another's token`,
    );
  }
  release();
  await context.close();
}

/** What was read stays without a signal, and signing out leaves nothing of it. */
export default async function offline({ browser, origin, output }) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  await context.addCookies([
    { name: "sharpen_marker", value: "a".repeat(22), url: origin },
  ]);
  const page = await context.newPage();
  await mockPlayer(page, origin);
  await page.route(`${origin}/api/player/games/g1?*`, (route) =>
    route.fulfill({
      json: { csrf: "csrf", guildId, ...payload("upcoming", PINNED_NOW) },
    }),
  );
  await page.goto(playerUrl(origin, "/games/g1"));
  const versus = page.getByRole("main").getByText("Northshore").first();
  await versus.waitFor();
  // The next page does not read the game again: leave once its copy is written.
  await until(
    async () => (await keptReads(page)).includes("g1"),
    "The game is kept",
  );
  await page.goto(playerUrl(origin));
  await versus.waitFor();
  await until(async () => {
    const reads = await keptReads(page);
    return ["self", "home", "g1", "me"].every((read) => reads.includes(read));
  }, "The person, their week, the game and the header are kept");
  assert.doesNotMatch(
    JSON.stringify(await kept(page)),
    /csrf|"phone|reliability|discipline/,
  );

  // A page that is open keeps its content through a failed refresh.
  await context.setOffline(true);
  await page.clock.fastForward(21_000);
  await settle(page);
  assert.ok(await versus.isVisible());
  await context.setOffline(false);

  // A new start finds no server, only what was saved.
  const down = (route) => route.abort("internetdisconnected");
  await page.route(`${origin}/api/**`, down);
  for (const path of ["", "/games/g1"]) {
    await page.goto(playerUrl(origin, path));
    await versus.waitFor();
    await page.locator(".shell-header__team").waitFor();
    // The strip says how old it is. The page itself shows no failure.
    await page
      .getByText(/^No signal Saved at/)
      .first()
      .waitFor();
    assert.equal(
      await page
        .getByRole("main")
        .getByRole("button", { name: "Try again" })
        .count(),
      0,
    );
  }
  await page.screenshot({ path: `${output}/player-offline-game.png` });
  await page.unroute(`${origin}/api/**`, down);

  await page.route(`${origin}/api/session*`, (route) =>
    route.fulfill({ json: { csrf: "csrf" } }),
  );
  await page.route(`${origin}/api/logout*`, (route) =>
    route.fulfill({
      headers: { "Set-Cookie": "sharpen_marker=; Path=/; Max-Age=0" },
      json: { signedOut: true },
    }),
  );
  await page.goto(`${playerUrl(origin, "/settings")}&tab=account`);
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/apps/player"));
  assert.deepEqual(await kept(page), { answers: [], holder: null });
  await context.close();

  for (const next of ["slow profile", "failed profile", "same person"])
    await keptAnswer({ browser, origin }, next);
}
