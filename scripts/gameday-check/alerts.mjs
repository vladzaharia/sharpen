import assert from "node:assert/strict";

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
const sheet = {
  id: "r2",
  kind: "sheet",
  what: "Game sheet",
  league: null,
  ours: null,
  choices: result.choices,
};

/** A failed post and a league change: on the game screen, in Home's "Needs you", never for a player. */
export async function run(h, size) {
  const { open, shot, noOverflow, url, origin, lineupGame, alert, game } = h;
  const seen = (t, name) =>
    t.page.locator(".gd-alert", { hasText: name }).first();
  const height = async (locator) => (await locator.boundingBox()).height;
  {
    // The game screen: a failed post, two league changes, and a lineup alert in its group.
    const t = await open(size, (s) => {
      s.games = [
        lineupGame({
          post: failedPost,
          leagueChanges: [result, sheet],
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
    await t.page.getByText("Post failed").waitFor();
    await t.page.getByText("Discord denied access to the channel.").waitFor();
    await t.page.getByText("League result differs").waitFor();
    await t.page.getByText("League Win 4–3 · Ours Loss 3–4").waitFor();
    await t.page.getByText("League game sheet differs").waitFor();
    // The failure is an error; the differences are not.
    assert.ok(
      await seen(t, "Post failed").evaluate((n) => n.matches(".notice--error")),
    );
    assert.ok(
      await seen(t, "League result").evaluate((n) =>
        n.matches(".notice--warning"),
      ),
    );
    // The lineup alert sits in the group it is about, not above the lineup.
    const line = t.page.locator(".player-section", { hasText: "Line 1" });
    await line.locator(".gd-alert", { hasText: "Late out" }).waitFor();
    await noOverflow(t, "alerts");
    await shot(t, "alerts-game");
    // Retry sends the post again; the alert stays as a receipt of the same height.
    const post = seen(t, "Post failed");
    const before = await height(post);
    const retried = await t.written(
      () => post.getByRole("button", { name: "Retry" }).click(),
      (p) => p.action === "post-retry",
    );
    assert.equal(retried.gameId, "g1");
    await post.getByText("Post sent again.").waitFor();
    assert.equal(
      await post.getByRole("button", { name: "Retry" }).isVisible(),
      false,
    );
    assert.ok(Math.abs((await height(post)) - before) < 1, "post alert jumped");
    await shot(t, "alerts-post-sent");
    // Use league sends the league's side.
    const change = seen(t, "League result");
    const heightBefore = await height(change);
    const decided = await t.written(
      () => change.getByRole("button", { name: "Use league" }).click(),
      (p) => p.action === "league-decide",
    );
    assert.deepEqual(
      [decided.id, decided.decision, decided.gameId],
      ["r1", "apply", "g1"],
    );
    await change.getByText("Use league.").waitFor();
    assert.ok(
      Math.abs((await height(change)) - heightBefore) < 1,
      "change jumped",
    );
    // Keep ours on the other.
    const kept = await t.written(
      () =>
        seen(t, "League game sheet")
          .getByRole("button", { name: "Keep ours" })
          .click(),
      (p) => p.action === "league-decide" && p.id === "r2",
    );
    assert.equal(kept.decision, "keep");
    await seen(t, "League game sheet").getByText("Keep ours.").waitFor();
    await shot(t, "alerts-decided");
    // A receipt goes with Dismiss.
    await post.getByRole("button", { name: "Dismiss" }).click();
    await t.page.getByText("Post failed").waitFor({ state: "detached" });
    await t.context.close();
  }
  {
    // A post that can no longer be sent is still reported, with no Retry.
    const t = await open(size, (s) => {
      s.games = [lineupGame({ post: { ...failedPost, retryable: false } })];
    });
    await t.page.goto(`${url("/g1")}&tab=roll`);
    await t.page.getByText("Post failed").waitFor();
    assert.equal(
      await t.page.getByRole("button", { name: "Retry" }).count(),
      0,
    );
    await shot(t, "alerts-post-closed");
    await t.context.close();
  }
  {
    // The other Captain decided first: the refusal is shown as it comes, and the alert stays.
    const t = await open(size, (s) => {
      s.games = [lineupGame({ leagueChanges: [result] })];
    });
    await t.page.goto(`${url("/g1")}&tab=lineup`);
    await t.page.getByText("League result differs").waitFor();
    t.server.games[0].leagueChanges = [];
    await t.page.getByRole("button", { name: "Keep ours" }).click();
    await t.page.locator(".toast", { hasText: "Already decided." }).waitFor();
    await t.context.close();
  }
  {
    // Home: the same needs in "Needs you", each with its answer.
    const t = await open(size, (s) => {
      s.games = [game("g1", { post: failedPost, leagueChanges: [result] })];
    });
    await t.page.goto(url());
    const panel = t.page.locator(".gd-needs");
    await panel.getByText("Post failed").waitFor();
    await panel.getByText("League result differs").waitFor();
    await noOverflow(t, "home alerts");
    await shot(t, "alerts-home");
    const row = panel.locator(".gd-need--alert", { hasText: "Post failed" });
    const before = await height(row);
    const retried = await t.written(
      () => row.getByRole("button", { name: "Retry" }).click(),
      (p) => p.action === "post-retry",
    );
    assert.equal(retried.gameId, "g1");
    await row.getByText("Post sent again.").waitFor();
    const after = await height(row);
    assert.ok(
      Math.abs(after - before) < 2,
      `row jumped ${before} ${after} ${size.width}`,
    );
    const decided = await t.written(
      () => panel.getByRole("button", { name: "Use league" }).click(),
      (p) => p.action === "league-decide",
    );
    assert.equal(decided.decision, "apply");
    await panel.getByText("Use league.").waitFor();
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
          json: { error: "Captains and alternates only.", code: "not-captain" },
        });
    });
    await t.page.route(`${origin}/api/gameday/game**`, (route) =>
      route.fulfill({
        status: 403,
        json: { error: "Captains and alternates only.", code: "not-captain" },
      }),
    );
    for (const path of ["/g1", ""]) {
      await t.page.goto(url(path));
      await t.page.getByText("Captains and alternates only.").first().waitFor();
      assert.equal(await t.page.getByText("Post failed").count(), 0);
      assert.equal(await t.page.getByText(/League .* differs/).count(), 0);
    }
    await t.context.close();
  }
}
