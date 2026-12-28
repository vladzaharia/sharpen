import assert from "node:assert/strict";
import { asSaid } from "../said.mjs";

const failedPost = {
  failed: true,
  reason: "Discord denied access to the channel.",
  retryable: true,
};
const result = {
  id: "r1",
  kind: "result",
  what: "Result",
  league: "Win 4–3",
  ours: "Loss 3–4",
  choices: [
    { decision: "apply", label: "Use league", target: null },
    { decision: "keep", label: "Keep ours", target: null },
  ],
};
const sheet2 = {
  id: "r2",
  kind: "sheet",
  what: "Game sheet",
  league: null,
  ours: null,
  choices: result.choices,
};

/** A failed post and a league change: in the top bar and its sheet, in Home's "Needs you", never for a player. */
export async function run(h, size) {
  const {
    open,
    shot,
    noOverflow,
    url,
    origin,
    lineupGame,
    alert,
    game,
    layer,
  } = h;
  const height = async (locator) => (await locator.boundingBox()).height;
  const bell = (t) =>
    t.page.getByRole("button", { name: /^Notices, \d+ new$/ });
  const sheet = (t) => layer(t, "Notices");
  const item = (t, name) =>
    sheet(t).locator(".rally-alerts-sheet__row", { hasText: name }).first();
  // A player's place on the roll call's sheet of ice, said by first name.
  const sweater = (t, name) =>
    t.page
      .locator(".ui-board__slot")
      .and(
        t.page.getByRole("button", {
          name: new RegExp(`^${name.split(" ").at(-1)}, `),
        }),
      )
      .first();
  const poll = (t, change) => {
    change(t.server.games[0]);
    t.server.revision += 1;
  };
  {
    // An alert arriving on the poll lands in the top bar and moves nothing on the lineup.
    const t = await open(size, (s) => {
      s.games = [
        lineupGame({
          alerts: [
            alert("a1", "late-out", {
              slot: "L1W1",
              personId: "p2",
              suggest: { slot: "L1W1", personId: "p7", revision: 3 },
            }),
          ],
        }),
      ];
    });
    await t.page.goto(`${url("/g1")}&tab=lineup`);
    // The alert the lineup opened with is said over the benches.
    const strip = t.page.locator(".rally-board__trouble");
    await strip.getByText("Dolo out late").waitFor();
    assert.equal(await bell(t).count(), 0);
    const seat = t.page.locator('.ui-iced__spot[aria-label*=", Hollander, "]');
    const seatBox = await seat.boundingBox();
    const alertBox = await strip.boundingBox();
    poll(t, (g) => {
      g.post = failedPost;
    });
    await bell(t)
      .and(t.page.getByRole("button", { name: "Notices, 1 new" }))
      .waitFor({ timeout: 20_000 });
    assert.deepEqual(await seat.boundingBox(), seatBox, "seat moved");
    await shot(t, "alerts-bar-1");
    poll(t, (g) => {
      g.leagueChanges = [result, sheet2];
    });
    await bell(t)
      .and(t.page.getByRole("button", { name: "Notices, 3 new" }))
      .waitFor({ timeout: 20_000 });
    assert.deepEqual(await seat.boundingBox(), seatBox, "seat moved again");
    assert.deepEqual(await strip.boundingBox(), alertBox, "placed alert moved");
    // Nothing of them is in the page flow.
    assert.equal(await t.page.getByText("Post failed").count(), 0);
    await noOverflow(t, "alerts bar");
    await shot(t, "alerts-bar-3");
    // The sheet lists them; a failure is an error, a difference is not.
    await bell(t).click();
    await item(t, "Post failed").waitFor();
    assert.ok(
      await item(t, "Post failed").evaluate((n) => n.dataset.sign === "failed"),
    );
    assert.ok(
      await item(t, "League result").evaluate(
        (n) => n.dataset.sign !== "failed",
      ),
    );
    await t.page
      .getByText(asSaid("Discord denied access to the channel."))
      .waitFor();
    await t.page.getByText("League Win 4–3 · Ours Loss 3–4").waitFor();
    await noOverflow(t, "alerts sheet");
    await shot(t, "alerts-sheet");
    // The address keeps the notices: a reload brings them back over the same page, and
    // closing them leaves the page as it was.
    await t.page.waitForURL(/[?&]side=notices/);
    await t.page.reload();
    await item(t, "Post failed").waitFor();
    await sheet(t).getByRole("button", { name: "Close" }).click();
    await sheet(t).waitFor({ state: "detached" });
    assert.doesNotMatch(t.page.url(), /side=/);
    await seat.waitFor();
    await bell(t).click();
    // Try again sends the post again; the alert stays as a receipt of the same height.
    const post = item(t, "Post failed");
    const before = await height(post);
    const retried = await t.written(
      () => post.getByRole("button", { name: "Try again" }).click(),
      (p) => p.action === "post-retry",
    );
    assert.equal(retried.gameId, "g1");
    // It says what came of it and no longer that it failed.
    const sent = item(t, "Post sent again");
    await sent.waitFor();
    assert.equal(await post.count(), 0);
    assert.equal(
      await sent.getByRole("button", { name: "Try again" }).isVisible(),
      false,
    );
    assert.equal(await height(sent), before, "post alert jumped");
    await shot(t, "alerts-post-sent");
    const change = item(t, "League result");
    const heightBefore = await height(change);
    const decided = await t.written(
      () => change.getByRole("button", { name: "Use league" }).click(),
      (p) => p.action === "league-decide",
    );
    assert.deepEqual(
      [decided.id, decided.decision, decided.gameId],
      ["r1", "apply", "g1"],
    );
    await change.getByText(asSaid("Decided")).waitFor();
    assert.equal(await height(change), heightBefore, "change jumped");
    const kept = await t.written(
      () =>
        item(t, "League game sheet")
          .getByRole("button", { name: "Keep ours" })
          .click(),
      (p) => p.action === "league-decide" && p.id === "r2",
    );
    assert.equal(kept.decision, "keep");
    await shot(t, "alerts-decided");
    // A receipt can be put away; the count is of what still needs someone.
    await sent.getByRole("button", { name: /^Put away, / }).click();
    await sent.waitFor({ state: "detached" });
    await t.context.close();
  }
  {
    // On roll call an arriving alert moves no sweater.
    const t = await open(size, (s) => {
      s.games = [lineupGame()];
    });
    await t.page.goto(`${url("/g1")}&tab=roll`);
    const kim = sweater(t, "Hollander");
    await kim.waitFor();
    const box = await kim.boundingBox();
    poll(t, (g) => {
      g.post = failedPost;
    });
    await bell(t)
      .and(t.page.getByRole("button", { name: "Notices, 1 new" }))
      .waitFor({ timeout: 20_000 });
    assert.deepEqual(await kim.boundingBox(), box, "sweater moved");
    await t.context.close();
  }
  {
    // An answer with a form of its own takes the place of the notices, and stays.
    const t = await open(size, (s) => {
      s.games = [
        lineupGame({
          reviews: [
            {
              id: "d1",
              personId: "p2",
              name: "Dolo",
              minimum: 2,
              openEnded: false,
              version: 1,
            },
          ],
        }),
      ];
    });
    await t.page.goto(`${url("/g1")}&tab=roll`);
    await bell(t).click();
    await sheet(t).getByRole("button", { name: "Add suspension" }).click();
    const form = layer(t, "Add suspension");
    await form.locator("#review-form").waitFor();
    await sheet(t).waitFor({ state: "detached" });
    assert.doesNotMatch(t.page.url(), /side=/);
    await form.getByRole("button", { name: "Close" }).click();
    await form.waitFor({ state: "detached" });
    await t.context.close();
  }
  {
    // A post that can no longer be sent is still reported, with no Try again.
    const t = await open(size, (s) => {
      s.games = [lineupGame({ post: { ...failedPost, retryable: false } })];
    });
    await t.page.goto(`${url("/g1")}&tab=roll`);
    await bell(t).click();
    await item(t, "Post failed").waitFor();
    assert.equal(
      await t.page.getByRole("button", { name: "Try again" }).count(),
      0,
    );
    await t.context.close();
  }
  {
    // Offline an answer joins the queue: the row says so, the control keeps its label.
    const t = await open(size, (s) => {
      s.games = [lineupGame({ post: failedPost, leagueChanges: [result] })];
    });
    await t.page.goto(`${url("/g1")}&tab=roll`);
    await bell(t).click();
    const post = item(t, "Post failed");
    const league = item(t, "League result");
    await post.waitFor();
    const before = await height(post);
    await t.context.setOffline(true);
    await post.getByRole("button", { name: "Try again" }).click();
    await t.page.getByText(/to send/).waitFor();
    assert.equal(
      await post.getByText("Retrying").count(),
      0,
      "no connection, so not retrying",
    );
    await league.getByRole("button", { name: "Keep ours" }).click();
    await t.page.getByText("No signal 2 to send.").waitFor();
    assert.equal(await league.getByText("Deciding").count(), 0);
    assert.equal(
      await league.getByRole("button", { name: "Keep ours" }).isDisabled(),
      true,
    );
    const retry = post.getByRole("button", { name: "Try again" });
    assert.equal(await retry.isDisabled(), true);
    assert.equal(await height(post), before, "pending row jumped");
    await shot(t, "alerts-offline-pending");
    const sent = await t.written(
      () => t.context.setOffline(false),
      (p) => p.action === "post-retry",
    );
    assert.equal(sent.gameId, "g1");
    await item(t, "Post sent again").waitFor();
    await t.context.close();
  }
  {
    // The other Captain decided first: the loser is told, then the sheet shows the server's state.
    const t = await open(size, (s) => {
      s.games = [lineupGame({ leagueChanges: [result] })];
    });
    await t.page.goto(`${url("/g1")}&tab=lineup`);
    await bell(t).click();
    await item(t, "League result").waitFor();
    poll(t, (g) => {
      g.leagueChanges = [];
    });
    await item(t, "League result")
      .getByRole("button", { name: "Keep ours" })
      .click();
    await t.page.locator(".toast", { hasText: "Already decided" }).waitFor();
    await item(t, "League result")
      .getByText(asSaid("Decided"))
      .waitFor({ timeout: 20_000 });
    assert.equal(
      await item(t, "League result")
        .getByRole("button", { name: "Keep ours" })
        .count(),
      0,
    );
    await t.page.keyboard.press("Escape");
    assert.equal(await bell(t).count(), 0);
    await t.context.close();
  }
  {
    // Home: the same needs in "Needs you", each with its answer.
    const t = await open(size, (s) => {
      s.games = [game("g1", { post: failedPost, leagueChanges: [result] })];
    });
    await t.page.goto(url());
    // With Who's in: in the side pane, or behind "Details" where there is no pane.
    const panel = t.page.locator(".gd-need-rows");
    const details = t.page.getByRole("button", {
      name: "Details",
      exact: true,
    });
    await panel.or(details).first().waitFor();
    if (await details.isVisible()) await details.click();
    await panel.getByText("Post failed").waitFor();
    await panel.getByText("League result differs").waitFor();
    await noOverflow(t, "home alerts");
    await shot(t, "alerts-home");
    const row = panel.locator(".rally-alerts-sheet__row", {
      hasText: "Post failed",
    });
    const before = await height(row);
    const retried = await t.written(
      () => row.getByRole("button", { name: "Try again" }).click(),
      (p) => p.action === "post-retry",
    );
    assert.equal(retried.gameId, "g1");
    const sent = panel.locator(".rally-alerts-sheet__row", {
      hasText: "Post sent again",
    });
    await sent.waitFor();
    assert.equal(await height(sent), before, "row jumped");
    const decided = await t.written(
      () => panel.getByRole("button", { name: "Use league" }).click(),
      (p) => p.action === "league-decide",
    );
    assert.equal(decided.decision, "apply");
    await panel.getByText("League result used").waitFor();
    await shot(t, "alerts-home-answered");
    await t.context.close();
  }
  {
    // A player is refused the game and Home, and sees none of it.
    const t = await open(size, (s) => {
      s.games = [game("g1", { post: failedPost, leagueChanges: [result] })];
      s.today = (route) =>
        route.fulfill({
          status: 403,
          json: { error: "Captains and Alternates only", code: "not-captain" },
        });
    });
    await t.page.route(`${origin}/api/gameday/game**`, (route) =>
      route.fulfill({
        status: 403,
        json: { error: "Captains and Alternates only", code: "not-captain" },
      }),
    );
    for (const path of ["/g1", ""]) {
      await t.page.goto(url(path));
      const refusal = "Captains and Alternates only";
      await t.page.getByText(asSaid(refusal)).first().waitFor();
      assert.equal(await t.page.getByText("Post failed").count(), 0);
      assert.equal(await t.page.getByText(/League .* differs/).count(), 0);
    }
    await t.context.close();
  }
}
