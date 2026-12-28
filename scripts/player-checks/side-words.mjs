import assert from "node:assert/strict";
import { fixtureMedia } from "../browser-media.mjs";
import { mockPlayer, openGroup, playerUrl } from "./fixture.mjs";

// Words that were typed beside a page and not saved: whatever would take them away asks first,
// and "Cancel" leaves the words, the side and the page. With nothing to lose nothing is asked.
const CASES = [
  // Words to look for somebody are not kept anywhere, so none are lost.
  { side: "blocked", field: "Name or number", words: "pa", asks: false },
  // Every setting is saved as it is chosen: nothing is typed there.
  { side: "settings", asks: false },
  { side: "sub-requests", asks: false },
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
    // A panel that a row of Settings opened goes back to Settings.
    listed: "settings",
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

/** The same on My profile, where one group is open at a time. */
async function groups(browser, origin, width) {
  const me = "/apps/player/me";
  const ways = {
    Close: [(page) => page.locator(".layer-heading button").click(), me],
    // A sheet keeps the page behind it from being pressed; the press is sent to the row.
    "another group": [
      (page) =>
        page
          .locator(".stride-me__row > button")
          .filter({ hasText: "Positions" })
          .dispatchEvent("click"),
      me,
    ],
    // Back takes back the last change first: it closes the edit and leaves the page.
    Back: [(page) => page.evaluate(() => history.back()), me],
    "a place's row": [
      (page) => row(page, "/games?").dispatchEvent("click"),
      "/apps/player/games",
    ],
  };
  for (const [group, field, words] of [
    ["Phone", "Phone number", "206555"],
    ["Name and number", "Name", "Shane Hollander"],
  ])
    for (const [name, [press, after]] of Object.entries(ways)) {
      const said = `${width} My profile, ${group}, ${name}`;
      const page = await browser.newPage({
        viewport: { width, height: 900 },
        reducedMotion: "reduce",
      });
      try {
        await fixtureMedia(page);
        await mockPlayer(page, origin, { player: true });
        await page.goto(playerUrl(origin, "/schedule"));
        await page.locator("main h1, main h2").first().waitFor();
        await row(page, `${me}?`).dispatchEvent("click");
        await openGroup(page, group);
        const input = page.getByLabel(field, { exact: true }).last();
        await input.fill(words);
        const typed = await input.inputValue();
        const question = page.getByRole("dialog", { name: "Discard changes?" });
        await press(page);
        await question.waitFor({ timeout: 8000 }).catch(() => {
          throw new Error(`${said}: no question at ${page.url()}`);
        });
        await question
          .getByRole("button", { name: /^(Cancel|Keep editing)$/ })
          .click();
        await question.waitFor({ state: "detached" });
        assert.deepEqual(await at(page), [me, null], `${said}: kept`);
        assert.equal(await input.inputValue(), typed, `${said}: words`);
        await press(page);
        await question.getByRole("button", { name: "Discard" }).click();
        await until(page, after, null, `${said}: after it`);
        await input.waitFor({ state: "detached" });
        if (name === "Back") {
          await press(page);
          await until(page, "/apps/player/schedule", null, `${said}: again`);
        }
      } finally {
        await page.close();
      }
    }
}

/** A later read of the saved number leaves what is being typed, and Back still asks. */
async function late(browser, origin, width) {
  const me = "/apps/player/me";
  const said = `${width} My profile, Phone, a late read`;
  const page = await browser.newPage({
    viewport: { width, height: 900 },
    reducedMotion: "reduce",
  });
  try {
    await fixtureMedia(page);
    const state = await mockPlayer(page, origin, {
      player: true,
      meFields: {},
    });
    await page.goto(playerUrl(origin, "/schedule"));
    await page.locator("main h1, main h2").first().waitFor();
    await row(page, `${me}?`).dispatchEvent("click");
    await openGroup(page, "Phone");
    const input = page.getByLabel("Phone number", { exact: true }).last();
    await input.fill("206555");
    const typed = await input.inputValue();
    state.meFields = { phone: "+12065550199" };
    // Past the age at which coming back to the page reads again.
    await page.clock.fastForward(60_000);
    const read = page.waitForResponse((response) =>
      response.url().startsWith(`${origin}/api/player/me?`),
    );
    await page.evaluate(() =>
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true })),
    );
    await (await read).finished();
    // Two frames on, the read is on the page.
    await page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done)),
        ),
    );
    await page.clock.runFor(1000);
    assert.equal(await input.inputValue(), typed, `${said}: words`);
    await page.evaluate(() => history.back());
    await page
      .getByRole("dialog", { name: "Discard changes?" })
      .waitFor({ timeout: 8000 })
      .catch(() => {
        throw new Error(`${said}: no question at ${page.url()}`);
      });
  } finally {
    await page.close();
  }
}

export default async function ({ browser, origin, output }) {
  for (const width of [390, 1440]) await groups(browser, origin, width);
  for (const width of [390, 1440]) await late(browser, origin, width);
  for (const width of [390, 1440]) {
    // Beside the page, a place's row changes the page alone.
    const beside = width >= 1100;
    for (const { side, field, words, asks } of CASES) {
      for (const [name, way] of Object.entries(WAYS)) {
        const said = `${width} ${side}${words ? `, ${field}` : ""}, ${name}`;
        const page = await browser.newPage({
          viewport: { width, height: 900 },
          reducedMotion: "reduce",
        });
        try {
          await fixtureMedia(page);
          await mockPlayer(page, origin, { player: true, meFields: {} });
          await page.route(`${origin}/api/people/blocks**`, (route) =>
            route.fulfill({
              json: {
                players: [{ personId: "p2", name: "Racki", number: "7" }],
                blocked: [],
              },
            }),
          );
          await page.goto(playerUrl(origin, "/schedule"));
          await page.locator("main h1, main h2").first().waitFor();
          await page.waitForLoadState("networkidle");
          const path = "/apps/player/schedule";
          // Settings lists its panels; the menu has only Settings.
          const listed = side === "sub-requests";
          await row(page, `side=${listed ? "settings" : side}`).dispatchEvent(
            "click",
          );
          if (listed)
            await page
              .locator('.stride-settings a[href*="side=sub-requests"]')
              .dispatchEvent("click");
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
            await question
              .getByRole("button", { name: /^(Cancel|Keep editing)$/ })
              .click();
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
            stays ? opened : ((listed ? way.listed : null) ?? way.after),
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
