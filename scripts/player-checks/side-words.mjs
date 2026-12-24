import assert from "node:assert/strict";
import { fixtureMedia } from "../browser-media.mjs";
import { mockPlayer, PINNED_NOW, playerUrl } from "./fixture.mjs";
import { sample } from "./mobile-trip.mjs";

// Words that were typed beside a page and not saved: whatever would take them away asks first,
// and "Cancel" leaves the words, the side and the page. With nothing to lose nothing is asked.
const CASES = [
  { side: "settings", field: "Phone number", words: "206555", asks: true },
  { side: "profile", field: "Name", words: "Hollander Leeward", asks: true },
  // Words to look for somebody are not kept anywhere, so none are lost.
  { side: "blocked", field: "Name or number", words: "pa", asks: false },
  { side: "settings", asks: false },
  { side: "profile", asks: false },
];

const row = (page, href) =>
  page.locator(`.shell-everything__row[href*="${href}"]`).first();

/** Each way out: what it does, and what stands beside the page after it. Dispatched where a
 * sheet covers the control: a screen reader or a script can still press it. */
const WAYS = {
  Close: { press: (page) => close(page).click(), after: null },
  Escape: {
    press: async (page) => {
      // In a search field the first Escape empties the field.
      if (await page.locator("input[type=search]:focus").count())
        await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
    },
    after: null,
  },
  Back: {
    press: (page) => page.evaluate(() => history.back()),
    after: null,
  },
  Notices: {
    press: (page) =>
      page
        .getByRole("button", { name: "Notices", includeHidden: true })
        .first()
        .dispatchEvent("click"),
    after: "messages",
  },
  "a side's row": {
    press: (page) => row(page, "side=credits").dispatchEvent("click"),
    after: "credits",
  },
  "a place's row": {
    press: (page) => row(page, "/games?").dispatchEvent("click"),
    after: null,
    place: "/apps/player/games",
  },
};

const close = (page) => page.getByRole("button", { name: "Close" }).last();

const at = (page) =>
  page.evaluate(() => [
    location.pathname,
    new URLSearchParams(location.search).get("side"),
  ]);

/** Waits for the address, and says where it stood when it never came. */
const until = (page, path, side, said) =>
  page
    .waitForFunction(
      ([path, side]) =>
        location.pathname === path &&
        new URLSearchParams(location.search).get("side") === side,
      [path, side],
      { timeout: 8000 },
    )
    .catch(async () => {
      assert.deepEqual(await at(page), [path, side], said);
    });

/** A step inside the settings leaves the typed words where they are, so nothing is asked. */
async function inside(browser, origin) {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  });
  try {
    await fixtureMedia(page);
    await mockPlayer(page, origin, { player: true });
    await page.route(`${origin}/api/player/device**`, (route) =>
      route.fulfill({ json: sample(PINNED_NOW) }),
    );
    await page.goto(`${playerUrl(origin, "/schedule")}&side=settings%2Fduties`);
    const input = page.getByLabel("Phone number", { exact: true }).last();
    await input.fill("206555");
    const typed = await input.inputValue();
    const question = page.getByRole("dialog", { name: "Discard changes?" });
    const teams = page.getByRole("radiogroup", { name: "Team" });
    await teams.getByRole("radio", { name: "Purple Team" }).check();
    await page.waitForFunction(
      () =>
        /^settings\/duties\/./.test(
          new URLSearchParams(location.search).get("side"),
        ),
      undefined,
      { timeout: 8000 },
    );
    assert.equal(await question.count(), 0, "another duties team asked");
    assert.equal(await input.inputValue(), typed, "another duties team: words");
    // The trips are drawn in place of the rest, and the words would go.
    await page.getByRole("link", { name: "Trips and alarms" }).last().click();
    await question.waitFor({ timeout: 8000 });
    await question.getByRole("button", { name: "Cancel" }).click();
    assert.equal(await input.inputValue(), typed, "Trips: words");
  } finally {
    await page.close();
  }
}

export default async function ({ browser, origin, output }) {
  await inside(browser, origin);
  for (const width of [390, 1440]) {
    // Beside the page, a place's row changes the page alone.
    const beside = width >= 1100;
    for (const { side, field, words, asks } of CASES) {
      for (const [name, way] of Object.entries(WAYS)) {
        const said = `${width} ${side}${words ? " with words" : ""}, ${name}`;
        const page = await browser.newPage({
          viewport: { width, height: 900 },
          reducedMotion: "reduce",
        });
        try {
          await fixtureMedia(page);
          await mockPlayer(page, origin, { player: true });
          await page.route(`${origin}/api/people/blocks**`, (route) =>
            route.fulfill({
              json: {
                players: [{ personId: "p2", name: "Racki", number: "4" }],
                blocked: [],
              },
            }),
          );
          await page.goto(playerUrl(origin, "/schedule"));
          await page.locator("main h1, main h2").first().waitFor();
          await page.waitForLoadState("networkidle");
          const path = "/apps/player/schedule";
          await row(page, `side=${side}`).dispatchEvent("click");
          await close(page).waitFor();
          await page.waitForLoadState("networkidle");
          const [, opened] = await at(page);
          const input = field && page.getByLabel(field, { exact: true }).last();
          if (input) await input.fill(words);
          const typed = await input?.inputValue();
          const question = page.getByRole("dialog", {
            name: "Discard changes?",
          });
          const stays = beside && way.place;

          if (asks && !stays) {
            await way.press(page);
            await question.waitFor({ timeout: 8000 }).catch(async () => {
              if (output)
                await page.screenshot({ path: `${output}/side-words.png` });
              throw new Error(`${said}: no question at ${page.url()}`);
            });
            await question.getByRole("button", { name: "Cancel" }).click();
            await question.waitFor({ state: "detached" });
            assert.deepEqual(await at(page), [path, opened], `${said}: kept`);
            assert.equal(await input.inputValue(), typed, `${said}: words`);
          }
          await way.press(page);
          if (asks && !stays)
            await question.getByRole("button", { name: "Discard" }).click();
          await until(
            page,
            way.place ?? path,
            stays ? opened : way.after,
            `${said}: after it`,
          );
          await page.waitForLoadState("networkidle");
          assert.equal(await question.count(), 0, `${said}: asked`);
          if (stays && input)
            assert.equal(await input.inputValue(), typed, `${said}: words`);
        } finally {
          await page.close();
        }
      }
    }
  }
}
