import assert from "node:assert/strict";
import { assertToastClear } from "../browser-media.mjs";

/** The roll-call disc that marks a player. */
const disc = (page, name) =>
  page
    .getByRole("button", { name: `${name}: `, exact: false })
    .filter({ has: page.locator(".roll-disc__face") })
    .first();

/** Someone else changed it first. */
export async function run(h, size) {
  const { open, shot, noOverflow, url, now, lineupGame, row } = h;
  // After, offline then back online: the receipt leaves After's content clear.
  {
    const t = await open(size);
    await t.page.goto(`${url("/g1")}&tab=after`);
    await row(t, "Kim Lee").waitFor();
    await t.context.setOffline(true);
    await row(t, "Kim Lee").click();
    await t.page
      .getByRole("dialog", { name: "Kim Lee" })
      .getByRole("button", { name: "Here", exact: true })
      .click();
    await t.page.keyboard.press("Escape");
    await t.page
      .getByText(/not saved/)
      .first()
      .waitFor();
    await t.context.setOffline(false);
    await t.page.locator(".toast").waitFor();
    await assertToastClear(t.page, `after ${size[0]}`);
    await t.context.close();
  }

  // Someone else got there first: a move offers Try again or Discard.
  {
    const t = await open(size, (s) => {
      const seen = lineupGame();
      s.games = [lineupGame()];
      s.games[0].roster = { ...s.games[0].roster, revision: 4 };
      s.shown.set("g1", seen);
    });
    await t.page.goto(`${url("/g1")}&tab=lineup`);
    await row(t, "Alex Wu").click();
    const first = await t.written(
      () =>
        t.page
          .getByRole("dialog", { name: "Alex Wu" })
          .getByLabel("Slot")
          .selectOption("P1R"),
      (p) => p.action === "roster-move",
    );
    assert.equal(first.expectedRevision, 3);
    await t.page.locator(".conflict-line").waitFor();
    await t.page.getByRole("button", { name: "Review" }).click();
    await t.page
      .getByRole("dialog")
      .getByText("Sam changed the lineup")
      .waitFor();
    await t.page.getByText("You moved Alex Wu to Pair 1").waitFor();
    await noOverflow(t, "move conflict");
    await shot(t, "move-conflict");
    const retried = await t.written(
      () => t.page.getByRole("button", { name: "Try again" }).click(),
      (p) => p.action === "roster-move",
    );
    assert.equal(retried.expectedRevision, 4);
    await t.page.locator(".conflict-line").waitFor({ state: "detached" });
    assert.equal(t.server.games[0].roster.revision, 5);
    await t.context.close();
  }

  // An answer someone else changed: taps while it is held join the same
  // review, and Replace sends the latest one on their version.
  {
    const t = await open(size, (s) => {
      const seen = lineupGame();
      s.games = [lineupGame()];
      s.games[0].answers = s.games[0].answers.map((a) =>
        a.personId === "p7" ? { ...a, status: "in", by: "Sam", version: 1 } : a,
      );
      s.shown.set("g1", seen);
    });
    await t.page.goto(`${url("/g1")}&tab=lineup`);
    await t.page.getByText(/^Out · 1/).click();
    await row(t, "Max Hill").click();
    const sheet = t.page.getByRole("dialog", { name: "Max Hill" });
    await t.written(
      () => sheet.getByRole("button", { name: "Maybe", exact: true }).click(),
      (p) => p.action === "availability-for",
    );
    await t.page.locator(".conflict-line").waitFor();
    const before = t.writes.length;
    await sheet.getByRole("button", { name: "Out", exact: true }).click();
    await sheet
      .getByRole("button", { name: "Out", exact: true })
      .and(t.page.locator("[aria-pressed=true]"))
      .waitFor();
    await t.page.keyboard.press("Escape");
    // The lineup waits for the answer: Publish keeps its label and looks disabled; the dock says why.
    const publish = t.page.getByRole("button", {
      name: /^(Publish|Update) lineup$/,
    });
    await publish.and(t.page.locator(":disabled")).waitFor();
    await t.page
      .locator(".conflict-line")
      .getByText("Sam changed an answer")
      .waitFor();
    await noOverflow(t, "held lineup");
    await shot(t, "lineup-held");
    await t.page.getByRole("button", { name: "Review" }).click();
    await t.page.getByText("Sam answered In").waitFor();
    await t.page.getByText("You answered out").waitFor();
    assert.equal(t.writes.length, before, "a held row sends nothing more");
    await noOverflow(t, "answer conflict");
    await shot(t, "answer-conflict");
    const replaced = await t.written(
      () => t.page.getByRole("button", { name: "Replace" }).click(),
      (p) => p.action === "availability-for",
    );
    assert.deepEqual([replaced.status, replaced.expectedVersion], ["out", 1]);
    await t.page.locator(".conflict-line").waitFor({ state: "detached" });
    await t.context.close();
  }

  // The MVP someone else chose: Keep leaves theirs.
  {
    const t = await open(size, (s) => {
      const seen = lineupGame();
      s.games = [
        lineupGame({
          mvp: {
            personId: "p3",
            by: "Sam",
            byId: "dp2",
            at: now,
            version: 0,
          },
        }),
      ];
      s.shown.set("g1", seen);
    });
    await t.page.goto(`${url("/g1")}&tab=after`);
    await t.page.getByRole("button", { name: "Choose MVP" }).first().click();
    const picker = t.page.getByRole("dialog", { name: "MVP" });
    await picker.getByText("Kim Lee").click();
    await t.written(
      () => picker.getByRole("button", { name: "Save MVP" }).click(),
      (p) => p.action === "mvp-set",
    );
    await t.page.locator(".conflict-line").waitFor();
    await t.page.getByRole("button", { name: "Review" }).click();
    await t.page.getByText("Sam chose Jo Park").waitFor();
    await t.page.getByText("You chose Kim Lee").waitFor();
    await shot(t, "mvp-conflict");
    const before = t.writes.length;
    await t.page.getByRole("button", { name: "Keep" }).click();
    await t.page.locator(".conflict-line").waitFor({ state: "detached" });
    assert.equal(t.writes.length, before);
    assert.equal(t.server.games[0].mvp.personId, "p3");
    await t.context.close();
  }
  // A refused change with more behind it: Discard drops only the held one.
  {
    const t = await open(size, (s) => {
      s.action = (route, payload) => {
        if (payload.personId === "p1")
          return route.fulfill({
            status: 403,
            json: { error: "Not allowed.", code: "not-captain" },
          });
      };
    });
    await t.page.goto(url("/g1"));
    await disc(t.page, "Kim Lee").click();
    await t.page
      .locator(".player-row", { hasText: "Kim Lee" })
      .locator(".badge", { hasText: "Couldn’t save" })
      .waitFor();
    await disc(t.page, "Jo Park").click();
    await t.page.getByRole("button", { name: "Discard" }).click();
    const jo = await t.written(
      () =>
        t.page.getByRole("button", { name: "Discard the held change" }).click(),
      (p) => p.personId === "p3",
    );
    assert.equal(jo.status, "late");
    await t.page.getByText("Saving…").waitFor({ state: "detached" });
    assert.equal(t.server.attendance.get("p3").status, "late");
    assert.equal(t.server.attendance.has("p1"), false);
    await t.context.close();
  }
}
