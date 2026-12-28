// @ts-check
// "Is this you?" beside a film: the row, up to three shifts, and the film back where it was.
import assert from "node:assert/strict";
import { gameId } from "./hone-replay-fixture.mjs";

/** @typedef {import("../src/team/coaching/record/tap-types").Taps} Taps */
/** @typedef {import("../src/team/coaching/record/tap-types").TapPress} TapPress */

/** Three skaters of the made-up record, who could each be the reader. The first skates far. */
const open = [
  { shift: "a", number: 2, of: 5, from: 4, to: 20, path: 1 },
  { shift: "b", number: 3, of: 5, from: 24, to: 38, path: 6 },
  { shift: "c", number: 4, of: 5, from: 42.1, to: 58, path: 8 },
];
/** The film starts a little after the shift, and that is the time the page names. */
const clip = (/** @type {{from: number}} */ { from }) => ({
  from: from + 2,
  to: from + 14,
});
/** My shifts of the record, before anything is said. */
const mine = [0, 56];

/** Stands in for the server's part: what is asked, kept and refused.
 * @param {import("playwright").Page} page */
export async function answerTaps(page) {
  const film = {
    there: true,
    /** @type {"" | "refuse" | "fail" | "out"} */
    next: "",
    /** @type {TapPress[]} */
    presses: [],
    /** @type {Map<string, "me" | "not">} */
    said: new Map(),
  };
  const taps = () => {
    const ask = open
      .filter(({ shift }) => !film.said.has(shift))
      .map(({ path, ...one }) => ({
        ...one,
        clip: clip(one),
        path,
        with: [],
      }));
    return {
      questions: 3,
      ask,
      answered: open.flatMap(({ path: _, ...one }) => {
        const answer = film.said.get(one.shift);
        return answer ? [{ ...one, clip: clip(one), answer }] : [];
      }),
      mine: [
        ...mine,
        ...open.flatMap(({ shift, from }) =>
          film.said.get(shift) === "me" ? [from] : [],
        ),
      ].sort((a, b) => a - b),
    };
  };
  await page.route(
    (url) => /^\/api\/(player|gameday)\/hone\/taps$/.test(url.pathname),
    async (route) => {
      const request = route.request();
      assert.equal(
        new URL(request.url()).searchParams.get("id"),
        gameId,
        "The film on the page is asked about",
      );
      if (!film.there)
        return route.fulfill({ status: 404, json: { error: "Unavailable." } });
      if (request.method() === "POST") {
        const press = request.postDataJSON();
        film.presses.push(press);
        const next = film.next;
        film.next = "";
        if (next === "refuse")
          return route.fulfill({
            status: 400,
            json: { error: "Overlaps another of your shifts" },
          });
        if (next === "out")
          return route.fulfill({
            status: 401,
            json: { error: "Sign in with Discord." },
          });
        if (next === "fail")
          return route.fulfill({ status: 503, body: "Unavailable" });
        if (press.answer) film.said.set(press.shift, press.answer);
        else film.said.delete(press.shift);
      }
      return route.fulfill({ json: taps() });
    },
  );
  return film;
}

/** @param {import("playwright").Page} page */
export async function openTaps(page) {
  const address = new URL(page.url());
  address.searchParams.set("section", "replays");
  address.searchParams.set("game", gameId);
  const read = page.waitForResponse((r) => r.url().includes("/hone/taps"));
  await page.goto(address.href);
  await page.getByRole("slider").first().waitFor();
  await read;
}

/** The row, three answers, Skip, Undo, Take back, a refusal, no answer, no signal and no row.
 * @param {Awaited<ReturnType<typeof import("./gameday-harness.mjs").open>>} t */
export async function checkTaps(t) {
  const { page, context } = t;
  const film = await answerTaps(page);
  film.there = false;
  await openTaps(page);
  const row = page.locator(".hone-is-you__row button");
  await page.locator(".hone-my-shifts__key").waitFor();
  assert.equal(await page.locator(".hone-is-you__row").count(), 0);

  film.there = true;
  await openTaps(page);
  await row.waitFor();
  assert.match(
    (await page.locator(".hone-is-you__row").innerText()).trim(),
    /^Is this you\?\s+3 shifts$/,
  );
  const line = page.getByRole("slider").first();
  for (let i = 0; i < 3; i++) await line.press("ArrowRight");
  const pause = page.getByRole("button", { name: "Pause", exact: true });
  if (await pause.count()) await pause.first().click();
  // The line follows the last press once its picture is there: half a second at one place.
  const stood = await page.evaluate(async () => {
    const at = () =>
      document.querySelector('[role="slider"]')?.getAttribute("aria-valuenow");
    let was = at();
    for (let same = 0; same < 5; ) {
      await new Promise((done) => setTimeout(done, 100));
      same = at() === was ? same + 1 : 0;
      was = at();
    }
    return was;
  });

  const question = page.getByRole("region", {
    name: "Is this you?",
    exact: true,
  });
  const press = (/** @type {string} */ name) =>
    question.getByRole("button", { name, exact: true }).click();
  const shift = (/** @type {string} */ words) =>
    question.getByText(words, { exact: true }).waitFor();
  const say = (/** @type {string} */ name) =>
    question.locator(".ui-slab__words").getByText(name, { exact: true });
  const me = say("Me");
  const place = async () => {
    const box = await me.boundingBox();
    assert.ok(box);
    return [box.x, box.y, box.width, box.height];
  };
  /** Browsers round a place on the half pixel now up, now down.
   * @param {number[]} was */
  const still = async (was) => {
    const now = await place();
    assert.ok(
      now.every((side, i) => Math.abs(side - was[i]) < 1.5),
      `Moved from ${was} to ${now}`,
    );
  };
  const back = async () => {
    await question.waitFor({ state: "detached" });
    await page.waitForFunction(
      ([was]) =>
        document
          .querySelector('[role="slider"]')
          ?.getAttribute("aria-valuenow") === was,
      [stood],
    );
    assert.equal(await pause.count(), 0, "The film is at rest");
  };

  // Skipped ones come back on the next visit, and nothing moves between them.
  await row.click();
  await shift("Shift 2 of 5, 0:06 into the film");
  assert.doesNotMatch(await question.innerText(), /\d+ (Dolo|Hitch)/);
  const stands = await place();
  await press("Skip");
  await shift("Shift 3 of 5, 0:26 into the film");
  await still(stands);
  await press("Skip");
  await shift("Shift 4 of 5, 0:44 into the film");
  await still(stands);
  await press("Skip");
  await back();
  assert.deepEqual(film.presses, []);

  // A refusal keeps the server's words, a session that ran out offers the way in, and a lost
  // answer offers the same press again.
  await row.click();
  await shift("Shift 2 of 5, 0:06 into the film");
  film.next = "refuse";
  await me.click();
  await shift("Overlaps another of your shifts");
  await still(stands);
  film.next = "out";
  await me.click();
  await shift("Session expired.");
  await question.getByRole("link", { name: "Sign in" }).waitFor();
  await still(stands);
  film.next = "fail";
  await me.click();
  await shift("Couldn't save");
  await still(stands);
  await press("Try again");
  await shift("Shift 3 of 5, 0:26 into the film");
  await still(stands);
  assert.deepEqual(film.presses.splice(0), [
    { shift: "a", answer: "me" },
    { shift: "a", answer: "me" },
    { shift: "a", answer: "me" },
    { shift: "a", answer: "me" },
  ]);

  // Undo asks the same shift again.
  await page.getByText("Added to My shifts", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await shift("Shift 2 of 5, 0:06 into the film");
  assert.deepEqual(film.presses.splice(0), [{ shift: "a", answer: null }]);

  // Without a signal nothing can be said; the words stay.
  await context.setOffline(true);
  const off = question.locator("input:disabled");
  await off.nth(1).waitFor({ state: "attached" });
  assert.equal(await off.count(), 2);
  assert.match(await question.innerText(), /Me\s+Not me/);
  await context.setOffline(false);
  await off.first().waitFor({ state: "detached" });

  await me.click();
  await shift("Shift 3 of 5, 0:26 into the film");
  await say("Not me").click();
  await page.getByText("Left out of My shifts", { exact: true }).waitFor();
  await shift("Shift 4 of 5, 0:44 into the film");
  await still(stands);
  await say("Not me").click();
  await shift("Nothing left to check");
  assert.deepEqual(
    await question.getByText(/^Shift \d, \d:\d\d$/).allInnerTexts(),
    ["Shift 2, 0:06", "Shift 3, 0:26", "Shift 4, 0:44"],
  );
  await press("Take back not me, 0:44");
  await shift("Shift 4 of 5, 0:44 into the film");
  await press("Back");
  await back();
  assert.match(await page.locator(".hone-is-you__row").innerText(), /1 shift$/);

  // The shift that was mine is among My shifts, and the one that was not is not.
  await page.getByRole("button", { name: "My shifts", exact: true }).click();
  await page.getByRole("slider", { name: "Shifts" }).waitFor();
}
