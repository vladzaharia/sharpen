import assert from "node:assert/strict";
import { assertToastClear } from "../browser-media.mjs";

/** Words a lineup panel never shows: a level, tier, rating, band, seat reason or score. Read from the lineup's own panels, never the page body. */
const hidden = /\b(levels?|tiers?|ratings?|bands?|reasons?|scores?)\b/i;
const lineupPanels = ".method-switch, .player-panel";

/** Lineup and Wrap-up. */
export async function run(h, size) {
  const {
    open,
    shot,
    noOverflow,
    url,
    now,
    lineupGame,
    alert,
    step,
    row,
    layer,
  } = h;
  // A player's sweater on the ice, by name.
  const sweater = (t, name) =>
    t.page
      .getByRole("region", { name: "Lineup", exact: true })
      .getByRole("button", {
        name: new RegExp(`, ${name.split(" ")[0]}, \\d`),
      });
  // A goalie who dropped out can still stand in net: the strip is the way to another.
  {
    const t = await open(size, (s) => {
      s.games = [
        lineupGame({ alerts: [alert("a3", "goalie-out", { personId: "p6" })] }),
      ];
    });
    await t.page.goto(`${url("/g1")}&team=t1&tab=lineup`);
    const strip = t.page.getByRole("status").filter({ hasText: "Dana out" });
    await strip.getByRole("button", { name: "Find goalie" }).waitFor();
    await noOverflow(t, "lone goalie");
    await shot(t, "lineup-lone-goalie");
    await strip.getByRole("button", { name: "Find goalie" }).click();
    const finding = layer(t, "Find goalie");
    await finding.getByText("Dana Cruz is out").waitFor();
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
              claimedBy: "Sam",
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
    for (const name of ["Lineup", "Roll call", "Wrap-up"])
      await ways.getByRole("link", { name, exact: true }).waitFor();
    await ways.getByRole("link", { name: "Lineup", exact: true }).click();
    await t.page.waitForURL(/tab=lineup/);
    await t.page
      .getByRole("heading", { name: "Lineup", exact: true })
      .waitFor();
    // The goal still has its goalie, so all five wait behind the strip over the benches.
    const strip = t.page.getByRole("status").filter({ hasText: "to settle" });
    await strip.getByText("5 to settle").waitFor();
    await noOverflow(t, "lineup");
    await shot(t, "lineup-alerts");
    await strip.getByRole("button", { name: "Review" }).click();
    const settle = layer(t, "To settle");
    await settle.getByText("Sam Ortiz dropped out late").waitFor();
    await settle.getByText("Jo Park can make it after all").waitFor();
    await settle.getByText("Dana Cruz is out").waitFor();
    await settle.getByText("Sam is on it").waitFor();
    await settle.getByText("In 1 · need 8").waitFor();
    await settle.getByText("Game sheet differs").waitFor();
    await shot(t, "lineup-settle");
    // Someone else's claim never stops this Captain: the goalie alert keeps Dismiss.
    const goalie = settle
      .getByRole("listitem")
      .filter({ hasText: "Dana Cruz is out" });
    assert.equal(await goalie.getByRole("button").count(), 1);
    // The offer applies on the revision it was made for.
    const applied = t.answered((p) => p.action === "alert-apply");
    const apply = await t.written(
      () => settle.getByRole("button", { name: /^Move Max Hill to / }).click(),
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
      .getByText("Sam Ortiz dropped out late")
      .waitFor({ state: "detached" });
    // Putting it away hides it here only; the rest stay in the list.
    const differs = settle
      .getByRole("listitem")
      .filter({ hasText: "Game sheet differs" });
    await differs.getByRole("button", { name: /^Put away/ }).click();
    await differs.waitFor({ state: "detached" });
    await settle.getByText("Jo Park can make it after all").waitFor();
    await t.page.keyboard.press("Escape");
    await settle.waitFor({ state: "detached" });
    await shot(t, "lineup");
    // What was answered stays in the bell until it is put away.
    await t.page.getByRole("button", { name: /^Notices/ }).click();
    const notices = layer(t, "Notices");
    const receipt = notices
      .getByRole("listitem")
      .filter({ hasText: "Sam Ortiz dropped out late" });
    await receipt.getByText("Dealt with").waitFor();
    await shot(t, "lineup-dealt");
    await receipt.getByRole("button", { name: /^Put away/ }).click();
    await receipt.waitFor({ state: "detached" });
    await t.page.keyboard.press("Escape");
    await notices.waitFor({ state: "detached" });
    // A move from the player sheet goes out on the revision the apply saved.
    const lineupUrl = t.page.url();
    await sweater(t, "Alex Wu").click();
    const alex = t.page.getByRole("dialog", { name: "Alex Wu" });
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
        t.page
          .getByRole("dialog", { name: "Alex Wu" })
          .getByRole("button", { name: /swap with Riley$/ })
          .click(),
      (p) => p.action === "roster-move",
    );
    assert.deepEqual(
      [swap.from, swap.to, swap.expectedRevision],
      ["P1L", "P1R", 4],
    );
    await moved;
    await t.page
      .getByRole("dialog", { name: "Alex Wu" })
      .waitFor({ state: "detached" });
    // Two answers in a row: the second waits for the first's version.
    await sweater(t, "Riley Fox").click();
    const sheet = t.page.getByRole("dialog", { name: "Riley Fox" });
    await sheet.waitFor();
    const out = await t.written(
      () => sheet.getByRole("radio", { name: "Out", exact: true }).check(),
      (p) => p.action === "availability-for",
    );
    assert.deepEqual([out.status, out.expectedVersion], ["out", null]);
    const back = await t.written(
      () => sheet.getByRole("radio", { name: "In", exact: true }).check(),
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
    const update = await t.written(
      () => t.page.getByRole("button", { name: "Update lineup" }).click(),
      (p) => p.action === "roster-update",
    );
    assert.equal(update.expectedRevision, 7);
    await t.page.getByText("Lineup updated").waitFor();
    await assertToastClear(t.page, `lineup ${size[0]}`);
    // After: correct a mark, then choose the MVP.
    await t.page.goBack();
    await ways.getByRole("link", { name: "Wrap-up", exact: true }).click();
    assert.match(t.page.url(), /tab=after/);
    // A receipt from the Lineup tab does not follow to After.
    await t.page.locator(".toast").waitFor({ state: "detached" });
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
      ["All 6", "Not marked 6", "Here 0", "Late 0", "No-show 0", "Excused 0"],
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
    await t.page.getByRole("button", { name: "Mark, Kim Lee" }).click();
    const here = await t.written(
      () =>
        t.page
          .getByRole("dialog", { name: "Kim Lee" })
          .getByRole("button", { name: "Here", exact: true })
          .click(),
      (p) => p.action === "attendance-mark",
    );
    assert.equal(here.status, "here");
    await t.page
      .getByRole("dialog", { name: "Kim Lee" })
      .waitFor({ state: "detached" });
    if (behind) await t.page.keyboard.press("Escape");
    await t.page.getByRole("button", { name: "MVP", exact: true }).click();
    const picker = t.page.getByRole("group", { name: "MVP" });
    // The candidates are the server's list, never a list the app builds.
    assert.deepEqual(
      await picker
        .getByRole("button")
        .evaluateAll((buttons) =>
          buttons.map((b) => b.getAttribute("aria-label")?.split(",")[0]),
        ),
      ["Kim", "Sam", "Jo", "Alex", "Dana"],
    );
    await picker.getByRole("button", { name: /^Kim, 19/ }).click();
    await shot(t, "after-mvp");
    const mvp = await t.written(
      () => t.page.getByRole("button", { name: "Save MVP" }).click(),
      (p) => p.action === "mvp-set",
    );
    assert.deepEqual([mvp.personId, mvp.expectedVersion], ["p1", null]);
    await t.page.getByRole("button", { name: "MVP Kim" }).waitFor();
    await t.context.close();
  }
  // Lineup method: the control is the Captain's, switching redraws the draft, locks stay, the control never moves.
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
    const control = t.page.getByRole("switch", { name: "Hone" });
    const line = t.page.locator(".method-switch-line");
    const HONE = "Learns from previous games and league records.";
    const TRADITIONAL = "Puts the strongest line first.";
    const SAVING = "Your last change is still being saved.";
    await control.waitFor();
    assert.equal(await control.getAttribute("aria-checked"), "true");
    assert.equal(await control.getAttribute("aria-description"), HONE);
    assert.equal(await line.isVisible(), false);
    assert.equal(
      await t.page
        .getByRole("button", { name: "About lineup methods" })
        .count(),
      0,
      "the info button is gone",
    );
    assert.deepEqual(
      await control.locator(".method-switch-side").allTextContents(),
      ["Hone", "Traditional"],
    );
    const honeMark = control.locator("img.method-switch-mark");
    await honeMark.evaluate((mark) => mark.decode());
    assert.equal(
      await honeMark.getAttribute("src"),
      "/app-icons/gameday/hone-mono.svg",
    );
    const honeOpacity = () =>
      honeMark.evaluate((mark) => getComputedStyle(mark).opacity);
    assert.equal(await honeOpacity(), "1");
    const geometry = await t.page.evaluate(() => {
      const box = (el) => el.getBoundingClientRect();
      const c = document.querySelector(".method-switch-control");
      const [a, b] = [...c.querySelectorAll(".method-switch-side")];
      const marks = [...c.querySelectorAll(".method-switch-mark")].map((m) => [
        m.getAttribute("aria-hidden"),
        box(m).width,
      ]);
      const parent = c.parentElement.getBoundingClientRect();
      return {
        height: box(c).height,
        width: box(c).width,
        parent: parent.width,
        halves: [box(a).width, box(b).width],
        marks,
        cursor: getComputedStyle(c).cursor,
        radius: getComputedStyle(c).borderRadius,
        sharedRadius: getComputedStyle(c).getPropertyValue("--radius-control"),
        control: (() => {
          const probe = c.parentElement.appendChild(
            document.createElement("i"),
          );
          probe.style.cssText = "display:block;height:var(--control-height)";
          const { height } = box(probe);
          probe.remove();
          return height;
        })(),
        thumbHeight: box(c.querySelector(".method-switch-thumb")).height,
      };
    });
    assert.equal(geometry.height, geometry.control + 8);
    assert.equal(
      parseFloat(geometry.radius),
      parseFloat(geometry.sharedRadius) + 4,
    );
    assert.equal(geometry.thumbHeight, geometry.control);
    assert.equal(Math.round(geometry.width), Math.round(geometry.parent));
    assert.ok(
      Math.abs(geometry.halves[0] - geometry.halves[1]) < 1,
      "halves differ",
    );
    assert.deepEqual(geometry.marks, [
      ["true", 20],
      ["true", 18],
    ]);
    assert.equal(geometry.cursor, "pointer");
    const place = async () => ({
      control: await control.boundingBox(),
      filters: await t.page
        .getByRole("group", { name: "Show", exact: true })
        .boundingBox(),
    });
    const before = await place();
    const thumbLeft = () =>
      t.page.evaluate(
        () =>
          document.querySelector(".method-switch-thumb").getBoundingClientRect()
            .left,
      );
    const thumbHone = await thumbLeft();
    const places = () =>
      t.page.evaluate(() =>
        [...document.querySelectorAll(".player-row")].map((r) => [
          r.closest(".player-section")?.querySelector("h3")?.textContent,
          r.querySelector("strong")?.textContent,
        ]),
      );
    const drafted = await places();
    await shot(t, "lineup-method-hone-on");
    // Keyboard: focus the switch and press Enter.
    await control.focus();
    const sent = await t.written(
      () => t.page.keyboard.press("Enter"),
      (p) => p.action === "lineup-method",
    );
    assert.deepEqual(
      [sent.method, sent.gameId, sent.teamId],
      ["traditional", "g1", "t1"],
    );
    await t.page.waitForFunction(
      () => !document.querySelector(".method-switch[data-queued]"),
    );
    await control.and(t.page.locator("[aria-checked=false]")).waitFor();
    assert.equal(await honeOpacity(), "0.7");
    assert.equal(await control.getAttribute("aria-description"), TRADITIONAL);
    assert.equal(await line.isVisible(), false);
    await t.page.waitForTimeout(400);
    assert.ok((await thumbLeft()) > thumbHone + 20, "the thumb did not slide");
    const after = await places();
    assert.notDeepEqual(
      after,
      drafted,
      `method ${size[0]}: draft did not redraw`,
    );
    // A published lineup keeps what was published: the rebuild waits as staged changes, and the control stays usable.
    await t.page.getByText(/Published .* · \d+ changes?/).waitFor();
    assert.ok(
      await t.page.getByRole("button", { name: "Update lineup" }).isEnabled(),
      "Update lineup is not offered for the staged rebuild",
    );
    assert.equal(await control.getAttribute("aria-disabled"), null);
    const lock = (list) => list.find(([, name]) => name === "Sam Ortiz");
    assert.deepEqual(lock(after), lock(drafted), "locked player moved");
    assert.deepEqual(await place(), before, `method ${size[0]}: control moved`);
    await noOverflow(t, "lineup method");
    await shot(t, "lineup-method-traditional-on");
    assert.doesNotMatch(
      (await t.page.locator(lineupPanels).allInnerTexts()).join(" "),
      hidden,
    );
    // Space toggles back; a click toggles again.
    await control.focus();
    await t.written(
      () => t.page.keyboard.press("Space"),
      (p) => p.action === "lineup-method" && p.method === "smart",
    );
    await t.page.waitForFunction(
      () => !document.querySelector(".method-switch[data-queued]"),
    );
    assert.equal(await control.getAttribute("aria-checked"), "true");
    assert.equal(await control.getAttribute("aria-description"), HONE);
    assert.equal(await line.isVisible(), false);
    // Offline: the choice shows at once, the switch holds still and says why, and the change goes out on reconnect.
    await t.context.setOffline(true);
    await control.click({ position: { x: 20, y: 28 } });
    await t.page.locator(".method-switch[data-queued]").waitFor();
    assert.equal(await control.getAttribute("aria-checked"), "false");
    assert.equal(await control.getAttribute("aria-disabled"), "true");
    assert.equal(
      await control.getAttribute("aria-describedby"),
      "method-switch-line",
    );
    assert.equal(await line.isVisible(), true);
    assert.equal(await line.textContent(), SAVING);
    assert.deepEqual(
      await control.locator(".method-switch-side").allTextContents(),
      ["Hone", "Traditional"],
      "the control was relabelled",
    );
    const writes = t.server.methodWrites ?? 0;
    await control.click({ force: true });
    await control.focus();
    await t.page.keyboard.press("Enter");
    await t.page.keyboard.press("Space");
    assert.equal(
      await control.getAttribute("aria-checked"),
      "false",
      "a held switch toggled",
    );
    assert.equal(
      await t.page.evaluate(() => document.activeElement?.getAttribute("role")),
      "switch",
      "a held switch lost focus",
    );
    const held = await place();
    assert.equal(held.control.height, before.control.height);
    assert.deepEqual(held.filters, before.filters, "filters moved while held");
    assert.equal(
      await control.evaluate((el) => getComputedStyle(el).cursor),
      "not-allowed",
    );
    await shot(t, "lineup-method-pending");
    const resent = await t.written(
      () => t.context.setOffline(false),
      (p) => p.action === "lineup-method",
    );
    assert.equal(resent.method, "traditional");
    await t.page.waitForFunction(
      () => !document.querySelector(".method-switch[data-queued]"),
    );
    assert.equal(
      (t.server.methodWrites ?? 0) - writes,
      1,
      "a held switch wrote another change",
    );
    await t.page.waitForFunction(
      () => !document.querySelector(".method-switch[data-queued]"),
    );
    // A refused change returns to the saved value and says so.
    t.server.methodRefused = true;
    await control.click();
    await t.page
      .locator(".toast-title", { hasText: "Couldn't change the lineup method" })
      .waitFor();
    await t.page.waitForFunction(
      () => !document.querySelector(".method-switch[data-queued]"),
    );
    assert.equal(await control.getAttribute("aria-checked"), "false");
    assert.equal(await control.getAttribute("aria-description"), TRADITIONAL);
    assert.equal(await line.isVisible(), false);
    assert.deepEqual((await place()).filters, before.filters);
    await shot(t, "lineup-method-failed");
    await t.context.close();
  }
  // A game that is not open to change: the switch is held and says so, whatever is pressed.
  for (const overrides of [{ startsAt: now - 600 }, { status: "cancelled" }]) {
    const t = await open(size, (s) => {
      s.games = [lineupGame(overrides)];
    });
    await t.page.goto(`${url("/g1")}&tab=lineup`);
    const control = t.page.getByRole("switch", { name: "Hone" });
    await control.waitFor();
    const line = t.page.locator(".method-switch-line");
    assert.equal(await line.isVisible(), true);
    assert.equal(
      await control.getAttribute("aria-describedby"),
      "method-switch-line",
    );
    assert.equal(
      await line.textContent(),
      "The method can't change for this game.",
    );
    assert.equal(await control.getAttribute("aria-disabled"), "true");
    assert.equal(await control.getAttribute("aria-checked"), "true");
    await control.click({ force: true });
    await control.focus();
    await t.page.keyboard.press("Enter");
    await t.page.keyboard.press("Space");
    assert.equal(await control.getAttribute("aria-checked"), "true");
    assert.equal(t.server.methodWrites ?? 0, 0, "a held switch wrote a change");
    assert.equal(
      await control.evaluate((el) => getComputedStyle(el).cursor),
      "not-allowed",
    );
    assert.equal((await control.boundingBox()).height, 56);
    await noOverflow(t, "lineup method held");
    if (overrides.startsAt) await shot(t, "lineup-method-started");
    await t.context.close();
  }
  // A team with no league source: the Hone line names only its own games.
  {
    const t = await open(size, (s) => {
      s.games = [lineupGame({ leagueLinked: false })];
    });
    await t.page.goto(`${url("/g1")}&tab=lineup`);
    const control = t.page.getByRole("switch", { name: "Hone" });
    await control.waitFor();
    assert.equal(
      await t.page.locator(".method-switch-line").isVisible(),
      false,
    );
    assert.equal(
      await control.getAttribute("aria-description"),
      "Learns from previous games.",
    );
    assert.equal(await t.page.getByText(/stronger and newer/).count(), 0);
    await t.context.close();
  }
  // A player's read carries no method: no control, no method name, no hidden value.
  {
    const t = await open(size, (s) => {
      s.games = [lineupGame({ method: undefined })];
    });
    await t.page.goto(`${url("/g1")}&tab=lineup`);
    await t.page.locator(".player-panel").waitFor();
    assert.equal(await t.page.getByRole("switch", { name: "Hone" }).count(), 0);
    const text = (await t.page.locator("body").allInnerTexts()).join(" ");
    assert.doesNotMatch(text, /Hone|SmartMatch|Traditional/);
    assert.doesNotMatch(
      (await t.page.locator(lineupPanels).allInnerTexts()).join(" "),
      hidden,
    );
    await noOverflow(t, "lineup without method");
    await t.context.close();
  }
}
