import assert from "node:assert/strict";
import { openBeside, settled } from "../calendar-lines.mjs";
import { userAgent } from "../mobile-browser-fixture.mjs";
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
    name: "Kim Lee",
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
        name: "Sam Ortiz",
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
  const setup = (s) => {
    s.games = [
      game("g1", {
        kind: "scrimmage",
        date: "2026-12-13",
        startsAt: now - 7200,
        endsAt: now - 1800,
        film,
      }),
      game("g2", { film }),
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

  const button = (name) => p.getByRole("button", { name, exact: true });
  const go = async (id) => {
    await p.goto(`${url(`/${id}`)}&tab=game`);
    await p.locator(".rally-game").waitFor();
    await openBeside(p);
    await settled(p);
  };
  await go("g1");
  const panel = p.locator(".gd-film");
  await panel
    .getByText(/Review your longest shift/)
    .first()
    .click();
  await panel.getByText("League stats").waitFor();
  assert.match(await panel.textContent(), /31% offensive/);
  assert.match(await panel.textContent(), /27% neutral/);
  assert.match(await panel.textContent(), /Located time 78%/);
  assert.match(await panel.textContent(), /1 estimated start or end/);
  assert.match(await panel.textContent(), /0:57 · 0:56 · 0:59 · 1:22/);
  await button("Before").click();
  await panel
    .getByText(/Agree on a change/)
    .first()
    .waitFor();
  await button("During").click();
  await panel
    .getByText(/Change when/)
    .first()
    .waitFor();
  await panel.getByRole("combobox").click();
  await p.getByRole("option", { name: "Last game with notes" }).click();
  await panel.getByText(/Pressure high/).waitFor({ state: "detached" });
  await panel.evaluate((el) => el.scrollIntoView());
  await shot(t, "film-plan");
  await noOverflow(t, "film");
  await button("Edit reports").click();
  const dialog = p.getByRole("dialog", { name: "This game’s reports" });
  await dialog.waitFor();
  assert.equal(await dialog.locator(".film-jerseys .sweater").count(), 2);
  assert.equal(await dialog.getByText(/Scheduled/).count(), 0);
  assert.equal(await button("Add goalie").count(), 0);
  assert.equal(await dialog.getByRole("combobox").count(), 1);
  await button("Remove Skater #19").click();
  await p.route(/gameday\/game\?.*film=skyblue/, (route) =>
    route.fulfill({ json: { reports: [report] } }),
  );
  await dialog
    .getByLabel("Scrimmage report URL")
    .fill("https://skyblue-hockey.pages.dev/2026-12-13/");
  await button("Import report").click();
  await button("Remove Skater #19").click();
  const upload = (data) =>
    dialog.locator("input[type=file]").setInputFiles({
      name: "reports.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(data)),
    });
  await upload([{ ...report, role: "goalie", url: "" }]);
  await dialog.getByText(/Choose valid skater/).waitFor();
  await upload([report]);
  await button("Save reports").click();
  await dialog.getByText(/Match each jersey/).waitFor();
  await dialog.getByRole("combobox").click();
  await p.getByRole("option", { name: /Sam Ortiz/ }).click();
  const focus = dialog.getByLabel("Focus for player");
  await focus.fill("Claim free Nitro https://example.org");
  await button("Save reports").click();
  await p.getByText("Remove threats or spam before sharing.").first().waitFor();
  await focus.fill("Call for the pass.");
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
    assert.equal(await focus.inputValue(), "Call for the pass.");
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
  await go("g3");
  assert.equal(await panel.count(), 0);
  await go("g4");
  await button("Edit reports").click();
  await dialog.getByText("Away · Scheduled").waitFor();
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
  await dialog.getByRole("combobox").click();
  await p.getByRole("option", { name: /Dana Cruz/ }).click();
  for (const [label, value] of [
    ["Jersey", 1],
    ["Ice time (sec)", 1200],
    ["Longest (sec)", 1200],
    ["Shifts", 1],
    ["Goals for", 2],
    ["Goals against", 1],
  ])
    await dialog.getByLabel(label, { exact: true }).fill(String(value));
  await shot(t, "film-goalie");
  await noOverflow(t, "goalie");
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
  await t.context.close();
}
