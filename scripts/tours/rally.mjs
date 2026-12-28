import assert from "node:assert/strict";
import { fixtureMedia } from "../browser-media.mjs";
import { server as subServer } from "../gameday-check/subs.mjs";
import { game, now, people, slots } from "../gameday-fixture.mjs";
import {
  guildId,
  mockPlayer,
  setTextScale,
} from "../player-checks/fixture.mjs";
import { asSaid } from "../said.mjs";
import {
  button,
  checkCue,
  chooseTour,
  coach,
  mockTours,
  offer,
  target,
} from "./harness.mjs";

const before = () =>
  game("g1", {
    startsAt: now + 3 * 3600,
    answers: people
      .slice(0, 4)
      .map(({ id }) => ({ personId: id, status: "in", at: now, version: 0 })),
    nudgeable: ["p5", "p6"],
  });
const draft = (gap = "L1W2") =>
  game("g1", {
    ...before(),
    method: "smart",
    roster: {
      state: "draft",
      revision: 1,
      slots: slots.map((row) =>
        row.slot === gap ? { ...row, personId: null } : row,
      ),
    },
  });
const final = () => game("g1", { startsAt: now - 7200, status: "final" });

/** A read-only captain's view. No Save, Nudge, attendance or bench action is allowed. */
async function mockRally(page, origin) {
  const club = { guildId, name: "Owls Hockey", icon: null, context: "" };
  await mockPlayer(page, origin, {
    // Two, since one app has no menu, and the tours are asked for in the menu.
    apps: [
      { id: "gameday", route: "/apps/gameday", servers: [club] },
      { id: "player", route: "/apps/player", servers: [club] },
    ],
    enabledModules: ["team"],
  });
  const bench = subServer({ origin, guildId, now });
  const state = { current: before(), writes: [], denied: false, bench };
  await bench.install({
    page,
    server: {
      now,
      get games() {
        return state.current ? [state.current] : [];
      },
    },
  });
  const base = {
    now,
    guildId,
    csrf: "csrf",
    timeZone: "America/Los_Angeles",
    viewer: { discordId: "200000000000000001", personId: "p1" },
  };
  await page.route(`${origin}/api/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() !== "GET") {
      state.writes.push(url.pathname);
      return route.abort();
    }
    if (!url.pathname.startsWith("/api/gameday/")) return route.fallback();
    if (state.denied)
      return route.fulfill({
        status: 403,
        json: { code: "not-captain", error: "Captains and Alternates only" },
      });
    const match = state.current;
    const team =
      match?.teamId === "t2"
        ? { id: "t2", name: "Barn Owls", logo: null }
        : { id: "t1", name: "Ice Owls", logo: null };
    const reply = (json) => route.fulfill({ json: { ...base, ...json } });
    switch (url.pathname.slice("/api/gameday/".length)) {
      case "today":
        return reply({
          teams: [team],
          games: match ? [match] : [],
          calledOff: [],
        });
      case "home": {
        const missing = match?.nudgeable ?? [];
        const next = match && {
          ...match,
          team,
          opponentLogo: null,
          standing: {
            in: match.answers.filter((a) => a.status === "in").length,
            skaters: match.answers.filter((a) => a.status === "in").length,
            skatersOf: people.length,
            goalie: null,
            noReply: missing.length,
            lineup: match.roster?.state ?? null,
            duties: 0,
            hasGoalie: match.roster?.slots.some(
              (row) => row.slot.startsWith("G") && row.personId,
            ),
            nudge: {
              count: missing.length,
              people: people.filter(({ id }) => missing.includes(id)),
            },
          },
        };
        const later = next && next.startsAt > now + 86400;
        return reply({
          team,
          teams: [team],
          today: later ? null : next,
          upcoming: later ? [next] : [],
          played: [],
          calledOff: [],
          players: people.length,
          subs: 0,
          attention: [],
        });
      }
      case "game":
        assert.equal(url.searchParams.get("id"), match.id);
        return reply({ ...match, team, opponentLogo: null });
      case "bench/subs":
        assert.equal(url.searchParams.get("team"), team.id);
        assert.equal(url.searchParams.get("game"), match.id);
        return route.fallback();
      case "bench/duties":
        return reply({ game: match.id, duties: [], eligible: [] });
      case "bench/events":
        return reply({ events: [], mayManage: true });
      case "bench/waitlist":
        return reply({ game: match.id, whoIsIn: { groups: [] } });
      default:
        return route.fulfill({ status: 404, json: { error: "Not found." } });
    }
  });
  return state;
}

export async function rally({
  browser,
  origin,
  output,
  width,
  height,
  scale = 100,
  filtersOnly,
}) {
  const context = await browser.newContext({
    viewport: { width, height },
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort(),
  );
  await fixtureMedia(page);
  const server = await mockRally(page, origin);
  const state = await mockTours(page, origin, [
    "rallyReplies",
    "rallyScore",
    "rallyRoll",
    "rallyGoalie",
    "rallyLine",
    "gameday-captain",
  ]);
  const shot = (id) =>
    page.screenshot({ path: `${output}/rally-${width}-${scale}-${id}.png` });
  const show = async (tab = "") => {
    const path = tab ? `/${server.current.id}` : "";
    await page.goto(
      `${origin}/apps/gameday${path}?guild=${guildId}&team=${server.current?.teamId ?? "t1"}${tab ? `&tab=${tab}` : ""}`,
    );
    await setTextScale(page, scale);
  };
  const start = async (label) => {
    await offer(page)
      .getByRole("heading", { name: label, exact: true })
      .waitFor();
    assert.equal(await coach(page).count(), 0);
    assert.equal(
      await offer(page).evaluate((el) => el.contains(document.activeElement)),
      false,
    );
    await button(offer(page), "Start tour").click();
  };
  const uncovered = async (name) => {
    const node = target(page, name);
    assert.equal(
      await node.evaluate((el) => {
        const node = el.dataset.tourControl
          ? el.querySelector(el.dataset.tourControl)
          : el;
        const box = node.getBoundingClientRect();
        const hit = document.elementFromPoint(
          box.x + box.width / 2,
          box.y + box.height / 2,
        );
        return el.contains(hit);
      }),
      true,
      name,
    );
  };
  const cue = async (name, position, at) => {
    await checkCue(page, name, position, at);
    await shot(name);
  };
  const next = () => button(coach(page), "Next").click();
  const done = async () => {
    const saved = page.waitForRequest(
      (req) => req.method() === "POST" && req.postDataJSON().status === "done",
    );
    await button(coach(page), "Done").click();
    await saved;
    await coach(page).waitFor({ state: "detached" });
  };
  // Below the desktop the list and its filters stand behind "List", on a game's page "Details".
  const filters = async () => {
    const details = page.getByRole("button", { name: /^(List|Details)$/ });
    const behind = await details.isVisible();
    if (behind) await details.click();
    const chips = page.locator('[data-tour="gd-roll-filter"] button');
    await chips.first().waitFor();
    const rows = await chips.evaluateAll(async (nodes) => {
      await document.fonts.ready;
      return nodes.map((chip) =>
        chip.scrollWidth > chip.clientWidth + 1 ||
        chip.getBoundingClientRect().height > 56
          ? `Overflow: ${chip.textContent}`
          : // The count is its own dimmed span, with no space in the words.
            chip.textContent.trim().replace(/\s*\d+$/, " #"),
      );
    });
    // One with nobody in it is left out; the others keep their order.
    const every = ["All", "Not marked", "Here", "Late", "No-show", "Excused"];
    const shown = every
      .map((name) => `${name} #`)
      .filter((name) => rows.includes(name));
    assert.deepEqual(rows, shown, `filters at ${page.viewportSize().width}px`);
    assert.equal(rows[0], "All #");
    assert(rows.length > 1, "no filter but All");
    return behind;
  };
  const closeDetails = async () => {
    await page.keyboard.press("Escape");
    await page.getByRole("dialog", { name: "Players" }).waitFor({
      state: "detached",
    });
  };
  try {
    if (filtersOnly) {
      state.available = [];
      server.current = game("g1");
      await show("roll");
      await target(page, "gd-roll-total").waitFor();
      await filters();
      await page
        .locator('[data-tour="gd-roll-filter"]')
        .scrollIntoViewIfNeeded();
      await shot("filters");
      assert.deepEqual(errors, []);
      assert.deepEqual(server.writes, []);
      return;
    }
    await show();
    await offer(page).waitFor();
    assert.deepEqual(state.writes, []);
    await shot("invite");
    await start("Check replies");
    await cue("gd-game-time", "1 of 3");
    await next();
    await cue("gd-reply-counts", "2 of 3");
    await next();
    await cue("gd-no-reply", "3 of 3");
    await done();
    assert.equal(state.progress.rallyReplies.status, "done");
    assert.equal(
      await target(page, "gd-no-reply").textContent(),
      "Nudge 2 players",
    );

    server.current = draft();
    await show("lineup");
    await start("Build a lineup");
    await cue("gd-line-method", "1 of 3");
    await uncovered("gd-line-method");
    await next();
    await cue("gd-line-short", "2 of 3");
    await next();
    await cue("gd-line-preview", "3 of 3");
    await done();
    // The method stands behind "Lineup setup": the tour points there and opens nothing.
    assert.equal(await page.getByRole("dialog").count(), 0);
    assert.equal(
      await target(page, "gd-line-short")
        .getByRole("button", { name: /^Open/ })
        .getAttribute("aria-pressed"),
      "false",
    );

    server.current = draft("G1");
    await show("lineup");
    // The goalie finder opens from the board: its tour is offered there.
    await button(page, "Goal, open").click();
    await start("Find a goalie");
    await cue("gd-goalie-options", "1 of 2");
    await next();
    await cue("gd-goalie-mode", "2 of 2");
    await uncovered("gd-goalie-mode");
    await done();
    assert.equal(
      await page.getByRole("radio", { name: "All at once" }).isChecked(),
      true,
    );
    assert.deepEqual(server.bench.state.posts, []);

    // Neither the live board nor the dedicated list may interrupt roll call.
    server.current = game("g1", {
      attendance: [
        { personId: "p6", status: "here", version: 1, byId: "someone" },
      ],
    });
    for (const tab of ["roll", ""]) {
      const progress = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === "/api/tours" &&
          response.request().method() === "GET",
      );
      await show(tab);
      // Home names the game; the roll call and its total are a step further in.
      await target(page, tab ? "gd-roll-total" : "gd-game-time").waitFor();
      await progress;
      if (tab && (await filters())) await closeDetails();
      assert.deepEqual(await offer(page).allTextContents(), []);
      const picker = await chooseTour(page);
      await button(picker, "Mark arrivals").click();
      await cue("gd-roll-total", "1 of 3");
      if (tab) await shot("roll-tab");
      await next();
      const filter = (await target(page, "gd-roll-filter").isVisible())
        ? "gd-roll-filter"
        : "gd-roll-left";
      await cue("gd-roll-filter", "2 of 3", filter);
      await uncovered(filter);
      await next();
      await cue("gd-roll-status", "3 of 3");
      await uncovered("gd-roll-status");
      if (tab) await shot("mark-tab");
      // The next player to mark is named on the board, with the mark it takes.
      await button(page, "Dolo, 3, not marked").waitFor();
      assert.equal(
        await target(page, "gd-roll-status").textContent(),
        "HereLateNo-showExcused",
      );
      await done();
      await uncovered("gd-roll-status");
      // The tour points at the filters or the way to them and presses neither.
      assert.equal(new URL(page.url()).searchParams.get("attendance"), null);
      assert.equal(
        (await target(page, "gd-roll-total").textContent()).trim(),
        "1 here",
      );
    }
    assert.equal(state.progress.rallyRoll.status, "done");
    assert.deepEqual(
      state.writes
        .filter((w) => w.tour === "rallyRoll" && w.status === "done")
        .map((w) => w.step),
      [2, 2],
    );

    server.current = final();
    await show("after");
    // The board is what is pressed now: the tour waits in the menu, without an offer.
    assert.equal(await offer(page).count(), 0);
    await button(await chooseTour(page), "Enter the result").click();
    // The board stands on the page, so the tour walks it and saves nothing itself.
    await cue("gd-score-fields", "1 of 3");
    const goals = (team) =>
      page.getByRole("textbox", { name: `${team}, goals`, exact: true });
    await goals("Ice Owls").fill("3");
    await next();
    await cue("gd-score-decision", "2 of 3");
    await button(coach(page), "Back").click();
    await checkCue(page, "gd-score-fields", "1 of 3");
    await next();
    await checkCue(page, "gd-score-decision", "2 of 3");
    await next();
    await cue("gd-enter-score", "3 of 3");
    await done();
    assert.equal(await page.getByRole("dialog").count(), 0);
    assert.equal(await goals("Ice Owls").inputValue(), "3");
    assert.equal(await goals("Wolves").inputValue(), "0");
    await page
      .getByRole("radio", { name: "Regulation", checked: true })
      .waitFor();
    assert.equal(state.progress.rallyScore.status, "done");

    const unavailable = async (...labels) => {
      const picker = await chooseTour(page);
      await button(picker, "Run a game").waitFor();
      for (const label of labels)
        assert.equal(await button(picker, label).count(), 0, label);
      await page.goBack();
      await picker.waitFor({ state: "detached" });
      await page.keyboard.press("Escape");
      await page
        .getByRole("dialog", { name: "Switch apps" })
        .waitFor({ state: "detached" });
    };

    // Beside the board the header stays within reach, so a tour is asked for over an open finder.
    if (width === 1440) {
      server.current = draft("G1");
      await show("lineup");
      await button(page, "Goal, open").click();
      await page.getByRole("radio", { name: "In order" }).check();
      await chooseTour(page, "Find a goalie");
      await checkCue(page, "gd-goalie-options", "1 of 2");
      await next();
      await cue("gd-goalie-order", "2 of 2");
      await done();

      const { state: subs, who } = server.bench;
      const acceptedBy = who("s1");
      subs.asks = [
        {
          askId: "first",
          kind: "goalie",
          state: "filled",
          current: null,
          acceptedBy,
          askedPeople: [{ ...acceptedBy, state: "yes", at: now }],
          next: [],
          skipped: [],
        },
      ];
      await show("lineup");
      await button(page, "Goal, open").click();
      // The sheet says it itself: who said yes, and the way on.
      await page.getByText("Gaffney said yes", { exact: true }).waitFor();
      assert.equal(
        await button(page, /^Ask (all \d+|\d+ (team subs?|from .+))$/).count(),
        0,
      );
      await unavailable("Find a goalie");
      subs.asks = [];

      server.current = { ...draft("G1"), startsAt: now + 15 * 60 };
      await show("lineup");
      await button(page, "Goal, open").click();
      await page.getByText(asSaid("Too close to the game to ask.")).waitFor();
      assert.ok(
        await button(
          page,
          /^Ask (all \d+|\d+ (team subs?|from .+))$/,
        ).isDisabled(),
      );
      await unavailable("Find a goalie");

      server.current = draft("G1");
      const sub = server.bench.state;
      const goalies = sub.candidates.goalie;
      sub.candidates.goalie = goalies.map((row) => ({ ...row, off: true }));
      await show("lineup");
      await button(page, "Goal, open").click();
      await page.getByText("Requests off").first().waitFor();
      // With nobody to ask, the sheet offers no start at all.
      assert.equal(
        await button(page, /^Ask (all \d+|\d+ (team subs?|from .+))$/).count(),
        0,
      );
      await unavailable("Find a goalie");
      sub.candidates.goalie = goalies;

      sub.asks = [
        {
          askId: "pending",
          kind: "goalie",
          state: "asking",
          asked: 1,
          of: 1,
          current: null,
          acceptedBy: null,
          askedPeople: [],
          next: [],
          skipped: [],
        },
      ];
      await show("lineup");
      await button(page, "Goal, open").click();
      await button(page, "Stop asking").waitFor();
      await unavailable("Find a goalie");
      sub.asks = [];
    }

    if (width === 390) {
      server.current = before();
      await show("lineup");
      await chooseTour(page, "Build a lineup");
      await cue("gd-line-published");
      await done();
      server.current = { ...before(), roster: null };
      await show("lineup");
      await chooseTour(page, "Build a lineup");
      await checkCue(page, "gd-line-in", "1 of 2");
      await next();
      await cue("gd-line-build", "2 of 2");
      await done();
    }

    if (width === 390 || scale === 200) {
      server.current = game("g2", { startsAt: now + 172800, nudgeable: [] });
      await show();
      await chooseTour(page, "Check replies");
      await checkCue(page, "gd-game-time", "1 of 2");
      await next();
      await checkCue(page, "gd-reply-counts", "2 of 2");
      assert.match(
        await target(page, "gd-reply-counts").textContent(),
        new RegExp(`^Skaters in\\s*1 of ${people.length}\\s*$`),
      );
      await shot("next-game");
      await page.keyboard.press("Escape");
      await coach(page).waitFor({ state: "detached" });

      if (width === 320 && scale === 200) {
        // The bar keeps each of its places, and the way to the rest, within reach.
        for (const size of [
          { width, height },
          { width: 360, height: 320 },
        ]) {
          await page.setViewportSize(size);
          await page.evaluate(() => document.fonts.ready);
          const bar = page.getByRole("navigation", { name: "Places" });
          await bar.getByRole("button", { name: "Everything" }).waitFor();
          const places = await bar.evaluate((nav) =>
            [...nav.querySelectorAll("a, button")]
              .filter((a) => a.checkVisibility())
              .map((a) => {
                const rect = a.getBoundingClientRect();
                return {
                  left: rect.left,
                  right: rect.right,
                  reachable: a.contains(
                    document.elementFromPoint(
                      rect.x + rect.width / 2,
                      rect.y + rect.height / 2,
                    ),
                  ),
                };
              }),
          );
          assert.ok(places.length >= 3);
          for (const [i, place] of places.entries()) {
            assert.ok(place.reachable);
            assert.ok(place.left >= 0 && place.right <= size.width);
            if (i) assert.ok(place.left >= places[i - 1].right - 0.5);
          }
        }
        await page.setViewportSize({ width, height });
      }

      server.current = {
        ...final(),
        result: {
          source: "league",
          goalsFor: 3,
          goalsAgainst: 2,
          words: "3–2",
          decidedIn: "REG",
        },
      };
      await show("after");
      // A game with a score opens on it.
      await target(page, "gd-saved-score").waitFor();
      await chooseTour(page, "Enter the result");
      await cue("gd-saved-score");
      assert.equal(await target(page, "gd-enter-score").count(), 0);
      await done();
    }

    // Eligibility changes must remove unavailable tasks without writing progress.
    if (width === 390) {
      // A captain who chooses Traditional sees advice about the selected method.
      server.current = { ...draft(), method: "traditional" };
      await show("lineup");
      await target(page, "gd-line-traditional").waitFor();
      await chooseTour(page, "Build a lineup");
      await cue("gd-line-traditional", "1 of 3");
      await uncovered("gd-line-traditional");
      await page.keyboard.press("Escape");
      await coach(page).waitFor({ state: "detached" });

      const saved = state.writes.length;
      server.current = { ...draft(), startsAt: now + 2 * 86400 };
      await show("lineup");
      await page.getByText(/Lineup edits open/).waitFor();
      await unavailable("Build a lineup", "Find a goalie");

      server.current = game("g1", { rollCall: { by: "Hollander", at: now } });
      await show("roll");
      await target(page, "gd-roll-total").waitFor();
      await unavailable("Mark arrivals");

      server.current = { ...final(), kind: "practice" };
      await show("after");
      await page.getByText("0 of 6 came").first().waitFor();
      await unavailable("Enter the result", "Mark arrivals");
      assert.equal(await offer(page).count(), 0);
      assert.equal(state.writes.length, saved);

      // A new game replacing the current one has the same targets, but the
      // coach must not continue to the replacement or mark its tour done.
      server.current = before();
      await show();
      await chooseTour(page, "Check replies");
      await checkCue(page, "gd-game-time", "1 of 3");
      server.current = { ...before(), id: "g2", opponent: "Fog Hawks" };
      await page.evaluate(() =>
        document.dispatchEvent(
          new Event("visibilitychange", { bubbles: true }),
        ),
      );
      await page
        .getByText(/\bHawks$/)
        .filter({ visible: true })
        .first()
        .waitFor();
      await coach(page).waitFor({ state: "detached" });
      assert.ok(state.writes.slice(saved).every((w) => w.status !== "done"));

      server.current = null;
      await show();
      await page.getByRole("heading", { name: "No upcoming games" }).waitFor();
      assert.equal(await offer(page).count(), 0);
      assert.equal(await target(page, "gd-game-time").count(), 0);

      // The legacy manager walkthrough does not imply captain permissions.
      const available = state.available;
      state.available = ["gameday-captain"];
      server.current = draft("G1");
      await show("lineup");
      await button(page, "Goal, open").waitFor();
      await unavailable(
        "Build a lineup",
        "Find a goalie",
        "Check replies",
        "Mark arrivals",
        "Enter the result",
      );
      state.available = available;
      const reads = state.reads.length;
      server.denied = true;
      await show("lineup");
      await page
        .getByText("Captains and Alternates only", { exact: true })
        .first()
        .waitFor();
      assert.equal(state.reads.length, reads);
      assert.equal(await page.locator(".coach").count(), 0);
    }
    assert.ok(
      [...state.reads, ...state.writes].every(
        (r) => r.surface === "gameday" && r.team === "t1",
      ),
    );
    if (width === 390) {
      // Same account, same server, another team. Its dismissal stays local.
      const previous = structuredClone(state.progress.rallyReplies);
      server.denied = false;
      server.current = { ...before(), id: "g3", teamId: "t2" };
      await show();
      await offer(page)
        .getByRole("heading", { name: "Check replies" })
        .waitFor();
      assert.equal(state.reads.at(-1).team, "t2");
      const dismissed = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === "/api/tours" &&
          response.request().method() === "POST" &&
          response.request().postDataJSON().status === "dismissed",
      );
      await button(offer(page), "Not now").click();
      await dismissed;
      await offer(page).waitFor({ state: "detached" });
      assert.equal(state.writes.at(-1).team, "t2");
      assert.deepEqual(state.progress.rallyReplies, previous);
    }
    assert.deepEqual(server.writes, []);
    assert.deepEqual(server.bench.state.posts, []);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}
