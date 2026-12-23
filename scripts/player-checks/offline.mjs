import assert from "node:assert/strict";
import {
  guildId,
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
  const versus = page.getByRole("main").getByText("Ice Hogs").first();
  await versus.waitFor();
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
      .getByText(/^No signal\. Saved at/)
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
}
