import assert from "node:assert/strict";
import { assertToastClear } from "../browser-media.mjs";

/** Words a lineup panel never shows: a level, tier, rating, band, seat reason or score. Read from the lineup's own panels, never the page body. */
const hidden = /\b(levels?|tiers?|ratings?|bands?|reasons?|scores?)\b/i;

/** Hone+'s reasons for a drafted lineup, with one swap it offers. */
const advice = {
  revision: 3,
  evidenceVersion: 10,
  open: 2,
  locked: 1,
  skaters: 6,
  goalies: 1,
  lines: [
    {
      slot: "L1C",
      filled: 3,
      locked: 0,
      vacancies: [],
      first: 3,
      sharedIce: true,
    },
    {
      slot: "L2C",
      filled: 1,
      locked: 0,
      vacancies: ["L2W1", "L2W2"],
      first: 1,
    },
    {
      slot: "P1L",
      filled: 2,
      locked: 1,
      vacancies: [],
      first: 2,
      familiar: true,
    },
    { slot: "G1", filled: 1, locked: 0, vacancies: [] },
  ],
  alternative: { from: "L1C", to: "L2C" },
  matchup: { pressure: "two", games: 2, attempts: 3, reviewedOnly: true },
  highlights: ["6 play where they prefer"],
  comparison: {
    gains: ["Scoring is more evenly distributed"],
    costs: ["Less experience together"],
    caution: "Removing one game changes the comparison",
  },
  tradeoffs: ["Compare centers on line 1 and line 2"],
};

/** Lineup and Wrap-up. */
export async function run(h, size) {
  const { open, shot, noOverflow, url, now, lineupGame, alert, layer, slots } =
    h;
  // A player's sweater on the ice, by name.
  const sweater = (t, name) =>
    t.page
      .getByRole("region", { name: "Lineup", exact: true })
      .getByRole("button", {
        name: new RegExp(`, ${name.split(" ").at(-1)}, \\d`),
      });
  const openSetup = async (t) => {
    await t.page.getByRole("button", { name: "Lineup setup" }).click();
    const setup = layer(t, "Lineup setup");
    await setup.waitFor();
    const method = setup.getByRole("radiogroup", { name: "Lineup method" });
    const radio = (name) => method.getByRole("radio", { name, exact: true });
    // A held control is aria-disabled and still takes the press, to say why.
    const pick = (name) => radio(name).click({ force: true });
    return { setup, method, radio, pick };
  };
  /** The draft the other method made, once the page has it. */
  const expectRedrawn = async (places, drafted) => {
    await assert.doesNotReject(async () => {
      const end = Date.now() + 5000;
      while (JSON.stringify(await places()) === JSON.stringify(drafted))
        if (Date.now() > end) throw new Error("draft did not redraw");
    });
  };
  // A goalie who dropped out can still stand in net: the strip is the way to another.
  {
    const t = await open(size, (s) => {
      const game = lineupGame({
        alerts: [alert("a3", "goalie-out", { personId: "p6" })],
      });
      game.answers = [
        ...game.answers.filter(({ personId }) => personId !== "p6"),
        { personId: "p6", status: "out" },
      ];
      s.games = [game];
    });
    await t.page.goto(`${url("/g1")}&team=t1&tab=lineup`);
    const strip = t.page.getByRole("status").filter({ hasText: "Boone out" });
    await strip.getByRole("button", { name: "Find goalie" }).waitFor();
    // The sweater in the net says so too: nobody reads her as playing.
    await t.page
      .getByRole("button", { name: /^Goal, Boone, 8, out$/ })
      .waitFor();
    // The strip stands under the sweaters: no name or number is covered, also
    // where the ice is as wide as its column or as tall as the screen allows.
    const uncovered = () =>
      t.page
        .getByRole("region", { name: "Lineup", exact: true })
        .getByRole("button", { name: /, \d+(, late)?$/ })
        .evaluateAll((sweaters) =>
          sweaters.flatMap((sweater) => {
            const box = sweater.getBoundingClientRect();
            const at = document.elementFromPoint(
              box.x + box.width / 2,
              box.bottom - 3,
            );
            return sweater.contains(at)
              ? []
              : [sweater.getAttribute("aria-label")];
          }),
        );
    const shapes =
      size[0] === "desktop"
        ? [
            [1440, 900],
            [1280, 800],
            [size[1], size[2]],
          ]
        : size[0] === "phone"
          ? // A small phone, and two phones on their side.
            [
              [360, 640],
              [844, 390],
              [640, 360],
              [size[1], size[2]],
            ]
          : [[size[1], size[2]]];
    for (const [width, height] of shapes) {
      await t.page.setViewportSize({ width, height });
      assert.deepEqual(await uncovered(), [], `covered at ${width}x${height}`);
    }
    await noOverflow(t, "lone goalie");
    await shot(t, "lineup-lone-goalie");
    await strip.getByRole("button", { name: "Find goalie" }).click();
    const finding = layer(t, "Find goalie");
    await finding.getByText("Boone is out").waitFor();
    await shot(t, "lineup-find-goalie");
  }
  // Lineup and After tabs.
  {
    const t = await open(size, (s) => {
      s.games = [
        lineupGame({
          endsAt: now + 113 * 60,
          alerts: [
            alert("a1", "late-out", {
              slot: "L1W1",
              personId: "p2",
              suggest: { slot: "L1W1", personId: "p7", revision: 3 },
            }),
            alert("a2", "late-in", { personId: "p3" }),
            alert("a3", "goalie-out", {
              personId: "p6",
              claimedBy: "Dolo",
              claimedById: "dp2",
              claimedAt: now,
            }),
            alert("a4", "below-min"),
            alert("a5", "sheet-differs"),
          ],
        }),
      ];
    });
    // The page of the game offers all three of its steps.
    await t.page.goto(`${url("/g1")}&team=t1&tab=game`);
    const ways = t.page.locator(".rally-game__foot");
    for (const name of ["Edit lineup", "Roll call", "Wrap-up"])
      await ways.getByRole("link", { name, exact: true }).waitFor();
    await ways.getByRole("link", { name: "Edit lineup", exact: true }).click();
    await t.page.waitForURL(/tab=lineup/);
    await t.page
      .getByRole("heading", { name: "Lineup", exact: true })
      .waitFor();
    // The goal still has its goalie, so all five wait behind the strip over the benches.
    const strip = t.page.getByRole("status").filter({ hasText: "notices" });
    await strip.getByText("5 notices").waitFor();
    await noOverflow(t, "lineup");
    await shot(t, "lineup-alerts");
    await strip.getByRole("button", { name: "Review" }).click();
    const settle = layer(t, "Notices");
    await settle.getByText("Dolo dropped out late").waitFor();
    await settle.getByText("Dunlop can make it after all").waitFor();
    await settle.getByText("Boone is out").waitFor();
    await settle.getByText("Dolo is on it").waitFor();
    await settle.getByText("In 1, need 8").waitFor();
    await settle.getByText("Game sheet differs").waitFor();
    await shot(t, "lineup-settle");
    // Someone else's claim never stops this Captain: the goalie alert keeps Dismiss.
    const goalie = settle
      .getByRole("listitem")
      .filter({ hasText: "Boone is out" });
    assert.equal(await goalie.getByRole("button").count(), 1);
    // The offer applies on the revision it was made for.
    const applied = t.answered((p) => p.action === "alert-apply");
    const apply = await t.written(
      () => settle.getByRole("button", { name: /^Move Reilly to / }).click(),
      (p) => p.action === "alert-apply",
    );
    await applied;
    // The server claims it when the offer applies: a fix that fails leaves no claim behind.
    assert.equal(
      t.writes.some((p) => p.action === "alert-claim"),
      false,
    );
    assert.deepEqual(
      [apply.slot, apply.personId, apply.revision],
      ["L1W1", "p7", 3],
    );
    // Dealt with, it leaves what there is to settle.
    await settle
      .getByText("Dolo dropped out late")
      .waitFor({ state: "detached" });
    // Putting it away hides it here only; the rest stay in the list.
    const differs = settle
      .getByRole("listitem")
      .filter({ hasText: "Game sheet differs" });
    await differs.getByRole("button", { name: /^Put away/ }).click();
    await differs.waitFor({ state: "detached" });
    await settle.getByText("Dunlop can make it after all").waitFor();
    await t.page.keyboard.press("Escape");
    await settle.waitFor({ state: "detached" });
    await shot(t, "lineup");
    // What was answered stays in the bell until it is put away.
    await t.page.getByRole("button", { name: /^Notices/ }).click();
    const notices = layer(t, "Notices");
    const receipt = notices
      .getByRole("listitem")
      .filter({ hasText: "Dolo dropped out late" });
    await receipt.getByText("Dealt with").waitFor();
    await shot(t, "lineup-dealt");
    await receipt.getByRole("button", { name: /^Put away/ }).click();
    await receipt.waitFor({ state: "detached" });
    await t.page.keyboard.press("Escape");
    await notices.waitFor({ state: "detached" });
    // A move from the player sheet goes out on the revision the apply saved.
    const lineupUrl = t.page.url();
    await sweater(t, "Wu").click();
    const alex = layer(t, "Wu");
    await alex.waitFor();
    const alexUrl = t.page.url();
    assert.match(
      new URL(alexUrl).searchParams.get("place") ?? "",
      /^player-p\d+$/,
    );
    await t.page.goBack();
    await alex.waitFor({ state: "hidden" });
    assert.equal(t.page.url(), lineupUrl);
    await t.page.goForward();
    await alex.waitFor();
    assert.equal(t.page.url(), alexUrl);
    await noOverflow(t, "lineup sheet");
    await shot(t, "lineup-sheet");
    const moved = t.answered((p) => p.action === "roster-move");
    const swap = await t.written(
      () =>
        layer(t, "Wu")
          .getByRole("button", { name: /swap with Conway$/ })
          .click(),
      (p) => p.action === "roster-move",
    );
    assert.deepEqual(
      [swap.from, swap.to, swap.expectedRevision],
      ["P1L", "P1R", 4],
    );
    await moved;
    await layer(t, "Wu").waitFor({ state: "detached" });
    // Two answers in a row: the second waits for the first's version.
    await sweater(t, "Conway").click();
    const sheet = layer(t, "Conway");
    await sheet.waitFor();
    // The word takes the press, as under a finger; the radio itself takes none.
    const reply = (name) =>
      sheet
        .getByRole("radiogroup", { name: "Answer" })
        .getByText(name, { exact: true })
        .click();
    const out = await t.written(
      () => reply("Out"),
      (p) => p.action === "availability-for",
    );
    assert.deepEqual([out.status, out.expectedVersion], ["out", null]);
    const back = await t.written(
      () => reply("In"),
      (p) => p.action === "availability-for" && p.status === "in",
    );
    assert.equal(back.expectedVersion, 0);
    await t.page.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
    assert.equal(
      t.server.games[0].answers.find((a) => a.personId === "p5")?.status,
      "in",
    );
    // Update goes out after everything before it, on the revision the two answers left (each moves it).
    await t.page.getByText("Saving…").waitFor({ state: "detached" });
    const foot = () =>
      t.page
        .locator(".rally-board__bar")
        .evaluate((bar) => Math.round(bar.getBoundingClientRect().bottom));
    // A press while a sheet is on its way out would scroll the page to reach it.
    await t.page.waitForFunction(
      () => !document.querySelector(".layer-leaving"),
    );
    const stood = await foot();
    // What goes out is shown first; Update sends it.
    await t.page.getByRole("button", { name: "Update lineup" }).click();
    const update = await t.written(
      () => t.page.getByRole("button", { name: "Update", exact: true }).click(),
      (p) => p.action === "roster-update",
    );
    assert.equal(update.expectedRevision, 7);
    await t.page.getByText("Lineup updated").waitFor();
    // The bar stays where it was, under the receipt and after it.
    assert.equal(await foot(), stood, `bar moved ${size[0]}`);
    await assertToastClear(t.page, `lineup ${size[0]}`);
    // After: correct a mark, then choose the MVP.
    await t.page.goBack();
    await ways.getByRole("link", { name: "Wrap-up", exact: true }).click();
    assert.match(t.page.url(), /tab=after/);
    // A receipt from the Lineup tab does not follow to After.
    await t.page.locator(".toast").waitFor({ state: "detached" });
    // It is shut until the puck drops.
    await t.page.getByText(/^Opens /).waitFor();
    t.server.games[0].startsAt = now - 600;
    await t.page.reload();
    // Who played: the counts stand over the list of players, behind "Details" below the desktop.
    await t.page.getByRole("button", { name: /^Who played\?/ }).click();
    const behind = size[0] !== "desktop";
    if (behind)
      await t.page
        .getByRole("button", { name: "Details", exact: true })
        .click();
    // The summary cells are apart and each holds its own text.
    const chips = t.page.getByRole("group", { name: "Show" });
    const cells = await chips.locator("button").evaluateAll((buttons) =>
      buttons.map((b) => {
        const r = b.getBoundingClientRect();
        return {
          text: b.textContent,
          left: r.left,
          right: r.right,
          top: r.top,
          bottom: r.bottom,
          fits: b.scrollWidth <= b.clientWidth,
        };
      }),
    );
    assert.deepEqual(
      cells.map((c) => c.text),
      ["All 6", "Not marked 6"],
    );
    cells.forEach((c, i) => {
      assert.ok(c.fits, `after ${size[0]}: summary cell ${i} overflows`);
      for (const [j, other] of cells.slice(0, i).entries())
        assert.ok(
          c.top >= other.bottom ||
            other.top >= c.bottom ||
            c.left - other.right >= 4 ||
            other.left - c.right >= 4,
          `after ${size[0]}: summary cells ${j} and ${i} touch`,
        );
    });
    await noOverflow(t, "after");
    await shot(t, "after");
    await t.page.getByRole("button", { name: "Mark, Hollander" }).click();
    const here = await t.written(
      () => h.markAs(layer(t, "Hollander"), "Here"),
      (p) => p.action === "attendance-mark",
    );
    assert.equal(here.status, "here");
    await layer(t, "Hollander").waitFor({ state: "detached" });
    if (behind) await t.page.keyboard.press("Escape");
    await t.page.getByRole("button", { name: "MVP", exact: true }).click();
    const picker = t.page.getByRole("group", { name: "MVP" });
    // The candidates are the server's list, by number.
    assert.deepEqual(
      await picker
        .getByRole("button")
        .evaluateAll((buttons) =>
          buttons.map((b) => b.getAttribute("aria-label")?.split(",")[0]),
        ),
      ["Dolo", "Dunlop", "Boone", "Wu", "Hollander"],
    );
    await picker.getByRole("button", { name: /^Hollander, 24/ }).click();
    await shot(t, "after-mvp");
    const mvp = await t.written(
      () => t.page.getByRole("button", { name: "Save MVP" }).click(),
      (p) => p.action === "mvp-set",
    );
    assert.deepEqual([mvp.personId, mvp.expectedVersion], ["p1", null]);
    await t.page.getByRole("button", { name: "MVP Hollander" }).waitFor();
    await t.context.close();
  }
  // Lineup method, in the board's setup: the control is the Captain's, switching redraws the draft, locks stay, the control never moves.
  {
    const base = lineupGame();
    const t = await open(size, (s) => {
      s.games = [
        lineupGame({
          roster: {
            ...base.roster,
            slots: base.roster.slots.map((x) =>
              x.slot === "L1W1" ? { ...x, locked: true } : x,
            ),
          },
        }),
      ];
    });
    await t.page.goto(`${url("/g1")}&tab=lineup`);
    // Who stands where, read from the board's sweaters, also behind the sheet.
    const places = () =>
      t.page
        .getByRole("region", {
          name: "Lineup",
          exact: true,
          includeHidden: true,
        })
        .getByRole("button", { includeHidden: true })
        .evaluateAll((buttons) =>
          buttons.map((b) => b.getAttribute("aria-label")).filter(Boolean),
        );
    await sweater(t, "Dolo").waitFor();
    const drafted = await places();
    const { setup, method, radio, pick } = await openSetup(t);
    await radio("Hone").waitFor();
    assert.equal(await radio("Hone").isChecked(), true);
    assert.equal(await method.getAttribute("aria-disabled"), null);
    const place = () => method.boundingBox();
    const before = await place();
    await shot(t, "lineup-method-hone-on");
    // Keyboard: an arrow reaches the other method, Space takes it.
    await radio("Hone").focus();
    await t.page.keyboard.press("ArrowRight");
    const sent = await t.written(
      () => t.page.keyboard.press("Space"),
      (p) => p.action === "lineup-method",
    );
    assert.deepEqual(
      [sent.method, sent.gameId, sent.teamId],
      ["traditional", "g1", "t1"],
    );
    await radio("Traditional").and(t.page.locator(":checked")).waitFor();
    await method.and(t.page.locator(":not([aria-disabled])")).waitFor();
    assert.deepEqual(await place(), before, `method ${size[0]}: control moved`);
    await noOverflow(t, "lineup method");
    await shot(t, "lineup-method-traditional-on");
    assert.doesNotMatch((await setup.allInnerTexts()).join(" "), hidden);
    assert.doesNotMatch(
      await t.page
        .getByRole("region", {
          name: "Lineup",
          exact: true,
          includeHidden: true,
        })
        .innerText(),
      hidden,
    );
    await expectRedrawn(places, drafted);
    const after = await places();
    const lock = (list) => list.find((name) => name.includes(", Dolo, "));
    assert.ok(lock(drafted), "the locked player is not on the board");
    assert.equal(lock(after), lock(drafted), "locked player moved");
    // A published lineup keeps what was published: the rebuild waits as staged changes, and the control stays usable.
    await t.page.getByText(/Published .*, \d+ changes? since/).waitFor();
    assert.ok(
      await t.page
        .getByRole("button", { name: "Update lineup", includeHidden: true })
        .isEnabled(),
      "Update lineup is not offered for the staged rebuild",
    );
    await t.written(
      () => pick("Hone"),
      (p) => p.action === "lineup-method" && p.method === "smart",
    );
    await method.and(t.page.locator(":not([aria-disabled])")).waitFor();
    assert.equal(await radio("Hone").isChecked(), true);
    // Offline: the choice shows at once, the control holds still and says why, and the change goes out on reconnect.
    await t.context.setOffline(true);
    await pick("Traditional");
    await method.and(t.page.locator("[aria-disabled=true]")).waitFor();
    assert.equal(await radio("Traditional").isChecked(), true);
    const writes = t.server.methodWrites ?? 0;
    await pick("Hone");
    await t.page
      .locator(".toast-title", {
        hasText: "Your last change is still being saved",
      })
      .waitFor();
    assert.equal(
      await radio("Traditional").isChecked(),
      true,
      "a held control changed",
    );
    assert.deepEqual(await place(), before, "the control moved while held");
    await shot(t, "lineup-method-pending");
    const resent = await t.written(
      () => t.context.setOffline(false),
      (p) => p.action === "lineup-method",
    );
    assert.equal(resent.method, "traditional");
    await method.and(t.page.locator(":not([aria-disabled])")).waitFor();
    assert.equal(
      (t.server.methodWrites ?? 0) - writes,
      1,
      "a held control wrote another change",
    );
    // A refused change returns to the saved value and says so.
    t.server.methodRefused = true;
    await pick("Hone");
    await t.page
      .locator(".toast-title", { hasText: "Couldn’t change the lineup method" })
      .waitFor();
    await radio("Traditional").and(t.page.locator(":checked")).waitFor();
    assert.deepEqual(await place(), before);
    await shot(t, "lineup-method-failed");
    await t.context.close();
  }
  // A game that is not open to change: the control is held and says why, whatever is pressed.
  for (const overrides of [{ startsAt: now - 600 }, { status: "cancelled" }]) {
    const t = await open(size, (s) => {
      s.games = [lineupGame(overrides)];
    });
    await t.page.goto(`${url("/g1")}&tab=lineup`);
    const { method, radio, pick } = await openSetup(t);
    await method.waitFor();
    assert.equal(await method.getAttribute("aria-disabled"), "true");
    assert.equal(await radio("Hone").isChecked(), true);
    await pick("Traditional");
    await t.page
      .locator(".toast-title", {
        hasText: "The method can’t change for this game",
      })
      .waitFor();
    await radio("Hone").focus();
    await t.page.keyboard.press("ArrowRight");
    await t.page.keyboard.press("Space");
    assert.equal(await radio("Hone").isChecked(), true);
    assert.equal(
      t.server.methodWrites ?? 0,
      0,
      "a held control wrote a change",
    );
    await noOverflow(t, "lineup method held");
    if (overrides.startsAt) await shot(t, "lineup-method-started");
    await t.context.close();
  }
  // A player's read carries no method: no control, no method name, no hidden value.
  {
    const t = await open(size, (s) => {
      s.games = [lineupGame({ method: undefined })];
    });
    await t.page.goto(`${url("/g1")}&tab=lineup`);
    await sweater(t, "Dolo").waitFor();
    const { setup, method } = await openSetup(t);
    await setup.getByRole("button", { name: "Waitlist" }).waitFor();
    assert.equal(await method.count(), 0);
    const text = (await t.page.locator("body").allInnerTexts()).join(" ");
    assert.doesNotMatch(text, /Hone|SmartMatch|Traditional/);
    assert.doesNotMatch((await setup.allInnerTexts()).join(" "), hidden);
    assert.doesNotMatch(
      await t.page
        .getByRole("region", {
          name: "Lineup",
          exact: true,
          includeHidden: true,
        })
        .innerText(),
      hidden,
    );
    await noOverflow(t, "lineup without method");
    await t.context.close();
  }
  // Hone+'s reasons for the drafted lines stand with the lineup's setup. A swap it shows is noted once and moves nothing until confirmed.
  {
    const team = lineupGame().team;
    const t = await open(size, (s) => {
      s.games = [
        lineupGame({
          team: { ...team, hone: "plus" },
          draftInsights: advice,
          roster: {
            state: "draft",
            revision: advice.revision,
            slots: [
              ...slots,
              {
                slot: "L2C",
                personId: "p7",
                line: 2,
                position: "C",
                locked: false,
              },
              ...["L2W1", "L2W2"].map((slot) => ({
                slot,
                personId: null,
                line: 2,
                position: "W",
                locked: false,
              })),
            ],
          },
        }),
      ];
    });
    const { page } = t;
    await page.goto(`${url("/g1")}&team=t1&tab=lineup`);
    await page.getByRole("button", { name: "Lineup setup" }).click();
    await page.getByRole("button", { name: /^Why these lines/ }).click();
    assert.equal(new URL(page.url()).searchParams.get("tab"), "lineup");
    const sheet = layer(t, "Why these lines");
    await sheet.getByText("Hollander", { exact: true }).waitFor();
    await sheet.getByText(/shared ice in multiple sessions/).waitFor();
    await sheet.getByText("Less experience together").waitFor();
    await sheet.getByText("Scouting only").waitFor();
    assert.doesNotMatch((await sheet.textContent()) ?? "", /rating/);
    await noOverflow(t, "why these lines");
    await shot(t, "lineup-why");
    await sheet.getByRole("button", { name: "Swap players" }).click();
    const confirm = page.getByRole("dialog", {
      name: "Swap Hollander and Reilly?",
    });
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await sheet.getByRole("button", { name: "Swap players" }).waitFor();
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
    assert.deepEqual(
      t.writes.map(({ opId, ...write }) => write),
      [
        {
          action: "roster-advice-seen",
          gameId: "g1",
          evidenceVersion: advice.evidenceVersion,
          expectedRevision: advice.revision,
        },
      ],
    );
    assert.deepEqual(t.errors, []);
    await t.context.close();
  }
  // What belongs to this game stands together; the game's name in the head is the way to another.
  {
    const t = await open(size, (s) => {
      s.games = [lineupGame()];
    });
    const { page } = t;
    await page.goto(`${url("/g1")}&tab=lineup`);
    await sweater(t, "Dolo").waitFor();
    await page.getByRole("link", { name: "Change game, Wolves" }).waitFor();
    if (size[0] !== "desktop")
      await page.getByRole("button", { name: "Details" }).click();
    const own = page.locator(".rally-day__pane .ui-actions-row");
    await own.getByRole("link", { name: "Game details" }).waitFor();
    assert.deepEqual(await own.locator("a, button").allInnerTexts(), [
      "Game details",
      "Edit game",
      "More",
    ]);
    await own.getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: "Cancel game" }).waitFor();
    await page.getByRole("menuitem", { name: "Add game" }).click();
    await layer(t, "Add game").waitFor();
    await noOverflow(t, "game's own buttons");
    await t.context.close();
  }
}
