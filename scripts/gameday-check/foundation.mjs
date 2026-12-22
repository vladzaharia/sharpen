import assert from "node:assert/strict";
import {
  accountTrigger,
  openAccount,
  openTeams,
} from "../account-controls.mjs";
import { checkKeyboardDraft, checkRail } from "../native-browser-check.mjs";

const HOUR = 3600;

/** The frame every game shares: the steps track, the dock's one line, the states, and the team switch. */
export async function run(h, size) {
  const { open, shot, noOverflow, url, origin, guildId, game, now, logo } = h;
  const name = size[0];

  // The steps track: the default follows the clock, only the active step is marked, keys move between steps.
  for (const [label, startsAt, want, states] of [
    ["soon", now + 38 * 60, "roll", ["done", "now", "next"]],
    ["later", now + 3 * HOUR, "lineup", ["now", "next", "next"]],
    ["over", now - 3 * HOUR, "after", ["done", "done", "now"]],
  ]) {
    const t = await open(size, (s) => (s.games = [game("g1", { startsAt })]));
    await t.page.goto(url("/g1"));
    const current = t.page.locator(
      `[data-step="${want}"][aria-current="step"]`,
    );
    await current.waitFor();
    assert.deepEqual(
      await t.page
        .locator(".gd-steps li")
        .evaluateAll((items) => items.map((item) => item.dataset.state)),
      states,
      `${label}: the track marks done, now and next`,
    );
    assert.deepEqual(
      await t.page.locator("[data-step] strong").allTextContents(),
      ["Lineup", "Roll call", "Wrap-up"],
    );
    for (const button of await t.page.locator("[data-step]").all()) {
      const box = await button.boundingBox();
      assert.ok(
        box && box.height >= 43.5,
        `${label} ${name}: a step is a full control`,
      );
    }
    const cuts = await t.page.locator("[data-step]").evaluateAll((buttons) =>
      buttons.flatMap((button) => {
        const style = getComputedStyle(button, "::before");
        if (style.content === "none") return [];
        const width = Number.parseFloat(style.width);
        return [
          {
            step: button.dataset.step,
            inside: width > 0 && width < button.clientWidth,
            centered:
              Math.abs(
                Number.parseFloat(style.marginLeft) -
                  Number.parseFloat(style.marginRight),
              ) < 0.1,
            still: button.getAnimations({ subtree: true }).length === 0,
          },
        ];
      }),
    );
    assert.deepEqual(
      cuts,
      [{ step: want, inside: true, centered: true, still: true }],
      `${label}: only the current step has a centered, static rule under reduced motion`,
    );
    await noOverflow(t, `steps ${label}`);
    if (label === "soon") {
      await shot(t, "game-roll");
      await t.page.locator('[data-step="lineup"]').click();
      await t.page
        .locator('[data-step="lineup"][aria-current="step"]')
        .waitFor();
      assert.match(t.page.url(), /tab=lineup/);
      assert.equal(
        await t.page.locator("#game-panel").getAttribute("aria-label"),
        "Lineup",
      );
      await shot(t, "game-lineup");
      await t.page.locator('[data-step="lineup"]').focus();
      await t.page.keyboard.press("ArrowRight");
      await t.page.locator('[data-step="roll"][aria-current="step"]').waitFor();
      assert.equal(
        await t.page.evaluate(() =>
          document.activeElement?.getAttribute("data-step"),
        ),
        "roll",
      );
      await t.page.keyboard.press("End");
      await t.page
        .locator('[data-step="after"][aria-current="step"]')
        .waitFor();
      await shot(t, "game-after");
      await t.page.keyboard.press("Home");
      await t.page
        .locator('[data-step="lineup"][aria-current="step"]')
        .waitFor();
      if (name === "phone") {
        await t.page.setViewportSize({ width: 320, height: 568 });
        await t.page.evaluate(() => {
          document.documentElement.style.fontSize = "200%";
        });
        const times = await t.page
          .locator(".gd-steps small")
          .evaluateAll((notes) =>
            notes.slice(1).map((note) => {
              const start = note.textContent.search(/\d+:\d\d\s[AP]M/);
              if (start < 0) return false;
              const time = document.createRange();
              time.selectNodeContents(note);
              time.setStart(note.firstChild, start);
              return time.getClientRects().length === 1;
            }),
          );
        assert.deepEqual(times, [true, true], "Step times stay with AM or PM");
        await noOverflow(t, "enlarged steps");
        await t.page.locator('[data-step="lineup"]').press("ArrowDown");
        await t.page
          .locator('[data-step="roll"][aria-current="step"]:focus')
          .waitFor();
        await t.page.keyboard.press("ArrowUp");
        await t.page
          .locator('[data-step="lineup"][aria-current="step"]:focus')
          .waitFor();
      }
    }
    await t.context.close();
  }

  // The dock: one line, a state each, and the dock never changes height between them.
  const heights = {};
  const measure = async (t, key) => {
    await t.page
      .locator(`.gd-dock-line[data-line="${key}"]`)
      .waitFor({ timeout: 15_000 });
    const dock = await t.page.locator(".app-dock").boundingBox();
    const line = await t.page.locator(".gd-dock-line").boundingBox();
    heights[key] = [
      Math.round(dock.height),
      Math.round(line.height),
      Math.round(dock.y),
    ];
    assert.equal(
      await t.page.locator(".gd-dock-line").count(),
      1,
      "one status line",
    );
    await shot(t, `dock-${key}`);
  };
  const kim = (t) => t.page.getByRole("button", { name: "Kim Lee: " });
  {
    const t = await open(size);
    await t.page.goto(url("/g1"));
    await kim(t).waitFor();
    await measure(t, "quiet");
    await kim(t).click();
    await measure(t, "now");
    await t.page.getByRole("button", { name: "Undo" }).waitFor();
    await t.context.setOffline(true);
    await t.context.close();
  }
  {
    const t = await open(size);
    await t.page.goto(url("/g1"));
    await kim(t).waitFor();
    await t.context.setOffline(true);
    await measure(t, "offline");
    await t.context.close();
  }
  {
    const t = await open(size, (s) => {
      s.action = () => new Promise((resolve) => setTimeout(resolve, 9000));
    });
    await t.page.goto(url("/g1"));
    await kim(t).click();
    await measure(t, "saving");
    await t.context.close();
  }
  {
    const t = await open(size, (s) => {
      s.action = (route) =>
        route.fulfill({
          status: 403,
          json: { error: "Not allowed.", code: "not-captain" },
        });
    });
    await t.page.goto(url("/g1"));
    await kim(t).click();
    await measure(t, "held");
    await t.context.close();
  }
  {
    const t = await open(size, h.samMarkedKim);
    await t.page.goto(url("/g1"));
    await kim(t).click();
    await measure(t, "conflict");
    await t.page.locator(".gd-dock-line.conflict-line").waitFor();
    await t.context.close();
  }
  const [first, ...rest] = Object.entries(heights);
  for (const [key, value] of rest)
    assert.deepEqual(
      value,
      first[1],
      `${name}: the dock keeps its size and place in ${key} as in ${first[0]}`,
    );

  // The states: a game that is gone and a view that is not there offer a direct path Home and one app switcher.
  for (const [path, text] of [
    ["/nope", "Game not found."],
    ["/team/nope", "Page not found."],
  ]) {
    const t = await open(size);
    await t.page.goto(url(path));

    await t.page.getByText(text).waitFor();
    assert.equal(
      await t.page
        .getByRole("banner")
        .getByRole("button", { name: "Rally, switch app", exact: true })
        .count(),
      1,
    );
    await shot(t, path === "/nope" ? "missing-game" : "missing-page");
    const home = t.page.getByRole("link", { name: "Back to Game day" });
    assert.equal(new URL(await home.getAttribute("href"), origin).href, url());
    await home.click();
    // Home immediately resolves the only team and replaces the server-only URL.
    await t.page.waitForURL(`${url()}&team=t1`);
    await t.page.getByRole("button", { name: "Roll call 0 of 6" }).waitFor();
    await t.context.close();
  }

  // The team switch: one team has none; two teams switch, and the pick is remembered.
  {
    const t = await open(
      size,
      undefined,
      name === "phone"
        ? {
            hasTouch: true,
            userAgent: "Mozilla/5.0 SharpenNative/1 iOS Rally",
            // A visitor sees both the rink time and the time back home.
            timezoneId: "UTC",
          }
        : undefined,
    );
    await t.page.goto(url());
    await t.page.getByRole("button", { name: "Roll call 0 of 6" }).waitFor();
    const panel = await openAccount(t.page);
    assert.equal(
      await panel.getByRole("button", { name: /^Switch team/ }).count(),
      0,
    );
    assert.equal(
      await panel.getByRole("switch", { name: /sub|Goalies/ }).count(),
      0,
    );
    await panel.getByRole("link", { name: "Settings", exact: true }).waitFor();
    await shot(t, "rally-account");
    await t.page.keyboard.press("Escape");
    await panel.waitFor({ state: "hidden" });
    assert.equal(await t.page.locator(".gd-chooser").count(), 0);
    if (name === "phone") {
      await checkRail(t.page, 4);
      await t.page.getByRole("button", { name: "Details" }).tap();
      await t.page.getByRole("button", { name: "Announce" }).tap();
      await checkKeyboardDraft(t.page);
    }
    await t.context.close();
  }
  {
    const membership = Promise.withResolvers();
    const red = { id: "t2", name: "Red Team", logo: logo("#dc2626") };
    const t = await open(size, (s) => {
      s.teams = [{ id: "t1", name: "Blue Team", logo: logo("#2f6fed") }, red];
      s.games = [
        game("g1"),
        game("g2", {
          teamId: "t2",
          team: { ...red, minDressed: 8 },
          opponent: "Hawks",
        }),
      ];
    });
    // Keep membership pending across a reload or a replacement request.
    // Otherwise the selector can already have a real team at the assertion.
    const today = (url) => url.pathname === "/api/gameday/today";
    await t.page.route(today, async (route) => {
      await membership.promise;
      await route.fallback();
    });
    const loading = t.page.waitForRequest((request) =>
      today(new URL(request.url())),
    );
    const apps = t.page.waitForResponse(
      (response) => new URL(response.url()).pathname === "/api/apps",
    );
    await t.page.goto(url(), { waitUntil: "domcontentloaded" });
    await Promise.all([apps, loading]);
    const account = accountTrigger(t.page);
    await account.waitFor();
    await t.page.evaluate(() => document.fonts.ready);
    const box = await account.boundingBox();
    assert.equal(
      await t.page
        .getByRole("banner")
        .getByText(/Team|server/)
        .count(),
      0,
      "No provisional club in the team selector",
    );
    membership.resolve();
    await t.page.getByRole("banner").getByText("Blue Team").waitFor();
    await t.page.getByRole("button", { name: "Roll call 0 of 6" }).waitFor();
    assert.deepEqual(await account.boundingBox(), box);
    await noOverflow(t, "team switch");
    await shot(t, "team-blue");
    await openTeams(t.page, "Blue Team");
    await t.page.getByRole("radio", { name: /Red Team/ }).click();
    await t.page.waitForURL(/team=t2/);
    assert.match(t.page.url(), /team=t2/);
    await t.page.getByText("vs Hawks").first().waitFor();
    await shot(t, "team-red");
    await t.page.goto(url());
    await openTeams(t.page, "Red Team");
    assert.equal(
      await t.page.getByRole("radio", { name: /Red Team/ }).isChecked(),
      true,
      "the pick is remembered",
    );
    await t.context.close();
  }
  assert.ok(origin && guildId);
}
