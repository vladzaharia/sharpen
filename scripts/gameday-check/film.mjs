import assert from "node:assert/strict";
import { openBeside, settled } from "../calendar-lines.mjs";
import { userAgent } from "../mobile-browser-fixture.mjs";
import { asSaid } from "../said.mjs";
export async function run(h, size) {
  const { now, open, url, game, shot, noOverflow } = h;
  const report = {
    role: "skater",
    number: 19,
    url: "https://skyblue-hockey.pages.dev/2026-12-13/19/",
    seconds: 420,
    shifts: 7,
    longest: 82,
    neutral: 27,
    estimatedEdges: 1,
    located: 78,
    shiftSeconds: [57, 56, 59, 82, 55, 61, 50],
    goalsFor: 1,
    goalsAgainst: 2,
    offensive: 31,
    defensive: 42,
    partners: [{ number: 7, seconds: 98 }],
  };
  const review = {
    ...report,
    personId: "p1",
    name: "Hollander",
    gameId: "g1",
    startsAt: now - 7200,
    plan: {
      before: "Agree on a change call.",
      during: "Change when the puck is deep.",
      after: "Review your longest shift.",
      drill: "Change after three laps.",
      measure: "Count clean changes.",
      strength: "Short shifts.",
    },
    official: {
      goalie: false,
      goals: 1,
      assists: 1,
      points: 2,
      pim: 0,
      saves: 0,
      goalsAgainst: 0,
    },
  };
  const jerseyColors = {
    home: { primary: "#123664", secondary: "#ff941a" },
    away: { primary: "#fffdf4", secondary: "#167dcf" },
  };
  const film = {
    jerseyColors,
    reviews: [
      review,
      {
        ...review,
        number: 7,
        name: "Dolo",
        personId: "p2",
        gameId: "older",
        startsAt: now - 86400,
        url: "",
        official: undefined,
      },
    ],
    note: "Cover the slot.",
    scout: ["Watch the left wing.", "Pressure high."].map((note, i) => ({
      gameId: `old${i}`,
      startsAt: now - (i + 1) * 86400,
      note,
    })),
  };
  const native = size[0] !== "desktop";
  let failing = false;
  const setup = (s) => {
    s.games = [
      game("g1", {
        kind: "scrimmage",
        date: "2026-12-13",
        startsAt: now - 7200,
        endsAt: now - 1800,
        film,
      }),
      game("g2", { film: { ...film, missing: "opponent" } }),
      // An old fixture can retain film after access has been withdrawn.
      game("g3", { film, method: "smart" }),
      game("g4", {
        kind: "game",
        status: "final",
        startsAt: now - 8000,
        endsAt: now - 1800,
        film: {
          reviews: [],
          scout: [],
          note: "",
          jerseyColors,
          expectedSide: "away",
        },
      }),
    ];
    for (const g of s.games) {
      if (g.id === "g3") continue;
      g.method = "smart";
      g.team.hone = "plus";
    }
    s.action = (route, p) => {
      if (p.action === "film-save" && failing)
        return route.fulfill({
          status: 500,
          json: { error: "Couldn’t save reports. Try again." },
        });
      if (p.action === "film-save")
        return route.fulfill({
          json: {
            saved: true,
            changed: true,
            current: { gameId: p.gameId },
            revision: ++s.revision,
          },
        });
    };
  };
  const t = await open(size, setup, {
    userAgent: native
      ? userAgent("Rally", size[0] === "phone" ? "iOS" : "Android")
      : undefined,
  });
  const p = t.page;
  let access = { hone: true, plus: true };
  await p.route(/\/api\/gameday\/hone\?/, (route) => {
    const query = new URL(route.request().url()).searchParams;
    return route.fulfill({
      json: {
        guildId: query.get("guild"),
        team: query.get("team"),
        ...access,
      },
    });
  });

  // A task is a sheet, or above 1100 px the side.
  const task = (name) =>
    p
      .getByRole("dialog", { name })
      .or(p.getByRole("region", { name, exact: true }));
  const button = (name) => p.getByRole("button", { name, exact: true });
  const go = async (id) => {
    await p.goto(`${url(`/${id}`)}&tab=game`);
    await p.locator(".rally-game").waitFor();
    await openBeside(p);
    await settled(p);
  };
  await go("g1");
  const panel = p.locator(".gd-film");
  const notes = task("Player notes");
  await panel
    .getByText(/Review your longest shift/)
    .first()
    .waitFor();
  await panel
    .getByRole("list", { name: "Skaters" })
    .getByRole("button")
    .first()
    .click();
  await notes.getByText("League stats").waitFor();
  assert.match(await notes.textContent(), /31% offensive/);
  assert.match(await notes.textContent(), /27% neutral/);
  assert.match(await notes.textContent(), /With Dolo\s*1:38/);
  assert.doesNotMatch(await notes.textContent(), /Located time|estimated/);
  assert.match(await notes.textContent(), /0:57, 0:56, 0:59, 1:22/);
  await notes.getByRole("button", { name: "Before", exact: true }).click();
  await notes.getByRole("heading", { name: /Agree on a change/ }).waitFor();
  await notes.getByRole("button", { name: "During", exact: true }).click();
  await notes.getByRole("heading", { name: /Change when/ }).waitFor();
  await shot(t, "film-player");
  await noOverflow(t, "player notes");
  await notes.getByRole("button", { name: "Close", exact: true }).click();
  await notes.waitFor({ state: "detached" });
  await panel.getByRole("button", { name: /Video notes/ }).click();
  const video = task("Video notes");
  await video.getByRole("combobox").click();
  await p.getByRole("option", { name: "Last game with notes" }).click();
  await video.getByText(/Pressure high/).waitFor({ state: "detached" });
  await shot(t, "film-video-notes");
  await video.getByRole("button", { name: "Close", exact: true }).click();
  await video.waitFor({ state: "detached" });
  await panel.evaluate((el) => el.scrollIntoView());
  await shot(t, "film-plan");
  await noOverflow(t, "film");
  await button("Edit reports").click();
  const dialog = task("Game reports");
  await dialog.waitFor();
  const rows = dialog.getByRole("list", { name: "Reports" });
  // One report is a task that stands over the game's reports.
  const report1 = p
    .locator(".sheet, .shell-side--task")
    .filter({ has: p.getByLabel("Focus for player") });
  const openReport = () => rows.getByRole("button").first().click();
  const done = async () => {
    await report1.getByRole("button", { name: "Done", exact: true }).click();
    await report1.waitFor({ state: "detached" });
  };
  assert.equal(await dialog.locator(".film-jerseys .sweater").count(), 2);
  assert.equal(await dialog.getByText(/Scheduled/).count(), 0);
  assert.equal(await button("Add goalie").count(), 0);
  await openReport();
  assert.equal(
    await report1.getByRole("button", { name: /^Player/ }).count(),
    1,
  );
  await button("Remove Skater #19").click();
  await p.route(/gameday\/game\?.*film=skyblue/, (route) =>
    route.fulfill({ json: { reports: [report] } }),
  );
  await dialog
    .getByLabel("Scrimmage report link")
    .fill("https://skyblue-hockey.pages.dev/2026-12-13/");
  await button("Import report").click();
  await openReport();
  await button("Remove Skater #19").click();
  const upload = (data) =>
    dialog.locator("input[type=file]").setInputFiles({
      name: "reports.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(data)),
    });
  await upload([{ ...report, role: "goalie", url: "" }]);
  await dialog.getByText(/Choose valid skater/).waitFor();
  await shot(t, "film-refused-file");
  await upload([report]);
  await button("Save reports").click();
  await dialog.getByText(/Match each jersey/).waitFor();
  await shot(t, "film-refused-match");
  await noOverflow(t, "refused");
  await openReport();
  await report1.getByRole("button", { name: /^Player/ }).click();
  await p
    .locator(".shell-pick__people")
    .getByRole("button", { name: /Dolo/ })
    .click();
  const focus = p.getByLabel("Focus for player");
  await focus.fill("Claim free Nitro https://example.org");
  await done();
  await button("Save reports").click();
  await p
    .getByText(asSaid("Remove threats or spam before sharing."))
    .first()
    .waitFor();
  await openReport();
  await focus.fill("Call for the pass.");
  await done();
  // A failure receipt stays until it is put away, over the foot of the sheet.
  const receipt = p.locator(".toast-viewport");
  await receipt.getByRole("button", { name: "Dismiss", exact: true }).click();
  await receipt.locator(".toast").waitFor({ state: "detached" });
  await shot(t, "film-edit");
  await noOverflow(t, "editor");
  if (native) {
    await button("Save reports").click();
    const terms = p.getByRole("dialog", { name: "Accept the terms?" });
    await terms.waitFor();
    await shot(t, "film-sharing");
    await button("Not now").click();
    await terms.waitFor({ state: "hidden" });
    await openReport();
    assert.equal(await focus.inputValue(), "Call for the pass.");
    await shot(t, "film-report");
    await noOverflow(t, "report");
    await done();
  }
  const body = await t.written(
    async () => {
      await button("Save reports").click();
      if (native) await button("Accept and share").click();
    },
    (p) => p.action === "film-save",
  );
  assert.equal(body.revision, 1);
  assert.equal(body.note, film.note);
  assert.deepEqual(body.reports, [
    { personId: "p2", report: { ...report, focus: "Call for the pass." } },
  ]);
  await dialog.waitFor({ state: "detached" });
  await go("g2");
  await panel.waitFor();
  assert.equal(await button("Edit reports").count(), 0);
  await panel.getByText(asSaid("The opponent is missing")).waitFor();
  await panel.getByRole("link", { name: "Order film" }).waitFor();
  await panel.evaluate((el) => el.scrollIntoView());
  await shot(t, "film-missing");
  await noOverflow(t, "missing");
  await go("g3");
  assert.equal(await panel.count(), 0);
  await go("g4");
  await button("Edit reports").click();
  await dialog.getByText("Away, scheduled").waitFor();
  const download = dialog.getByRole("link", { name: "Download colors" });
  if (!native) {
    const uri = await download.getAttribute("href");
    assert.deepEqual(JSON.parse(decodeURIComponent(uri.split(",")[1])), {
      jerseyColors,
      expectedSide: "away",
    });
  }
  await shot(t, "film-jerseys");
  await button("Add goalie").click();
  await report1.getByRole("button", { name: /^Player/ }).click();
  await p
    .locator(".shell-pick__people")
    .getByRole("button", { name: /Boone/ })
    .click();
  for (const [label, value] of [
    ["Jersey", 1],
    ["Ice time", "20:00"],
    ["Longest", "20:00"],
    ["Shifts", 1],
    ["Goals for", 2],
    ["Goals against", 1],
  ])
    await report1.getByLabel(label, { exact: true }).fill(String(value));
  // Half-typed seconds are no time, and a whole time is written out.
  const ice = report1.getByLabel("Ice time", { exact: true });
  await ice.fill("20");
  await ice.blur();
  assert.equal(await ice.inputValue(), "20:00");
  // Done points at a time that is none, and keeps what was typed.
  await ice.fill("14:5");
  await report1.getByRole("button", { name: "Done", exact: true }).click();
  await p.waitForFunction(
    () => document.activeElement?.getAttribute("aria-invalid") === "true",
  );
  assert.equal(await ice.inputValue(), "14:5");
  await ice.fill("20:00");
  await shot(t, "film-goalie");
  await noOverflow(t, "goalie");
  await done();
  const manual = await t.written(
    () => button("Save reports").click(),
    (p) => p.action === "film-save",
  );
  assert.deepEqual(manual.reports, [
    {
      personId: "p6",
      report: {
        role: "goalie",
        url: "",
        number: 1,
        seconds: 1200,
        longest: 1200,
        shifts: 1,
        goalsFor: 2,
        goalsAgainst: 1,
        partners: [],
      },
    },
  ]);
  await dialog.waitFor({ state: "detached" });
  // Neither the cached report nor a stale grant can stand in for both flags.
  for (const grant of [
    { hone: true, plus: false },
    { hone: false, plus: true },
  ]) {
    access = grant;
    const refreshed = p.waitForResponse(
      (res) => new URL(res.url()).pathname === "/api/gameday/hone",
    );
    await go("g1");
    const { hone, plus } = await (await refreshed).json();
    assert.deepEqual({ hone, plus }, grant);
    await p.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() => resolve(null)),
          ),
        ),
    );
    assert.equal(await panel.count(), 0);
  }
  // A save that fails says so over the foot, and offline nothing can be sent.
  access = { hone: true, plus: true };
  await go("g4");
  await button("Edit reports").click();
  await dialog.getByLabel("Notes on Wolves").fill("Cover the slot.");
  failing = true;
  await button("Save reports").click();
  // The terms were accepted by the save above.
  await dialog.getByRole("alert").getByText("Sharpen is down").waitFor();
  await shot(t, "film-save-failed");
  await t.context.setOffline(true);
  await button("Save reports").and(p.locator(":disabled")).waitFor();
  await shot(t, "film-offline");
  await t.context.setOffline(false);
  await t.context.close();
}
