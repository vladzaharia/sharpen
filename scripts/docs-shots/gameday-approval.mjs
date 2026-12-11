// Captain shots for Needs you with eligibility rows, approving a player and the forfeit warning.
import { people } from "./cast.mjs";
import {
  capture,
  guildId,
  origin,
  pinned,
  pinnedMs,
  sizes,
} from "./common.mjs";
import { shared } from "./gameday.mjs";

const viewer = { discordId: "d1", personId: "p1" };
const offRoster = { kind: "not-on-roster", hard: false, personId: "p5" };
const withOffRoster = (list) =>
  list.map((p) => (p.id === "p5" ? { ...p, issues: [offRoster] } : p));
const withSuspended = (list) =>
  list.map((p) =>
    p.id === "p2"
      ? {
          ...p,
          suspended: true,
          issues: [
            { kind: "suspended", hard: true, personId: "p2", game: 1, of: 2 },
          ],
        }
      : p,
  );
const seat = (id) => ({
  personId: id,
  name: people.find((p) => p.id === id).name,
});
const dates = Array.from({ length: 15 }, (_, back) =>
  new Date((pinned - back * 86400) * 1000).toISOString().slice(0, 10),
);

export async function run(kinds) {
  const { h, setKind, team, northshore } = shared;
  for (const kind of kinds) {
    if (kind !== "phone") continue;
    setKind(kind);
    const size = [kind, sizes[kind].width, sizes[kind].height];
    const open = async (setup) => {
      const t = await h.open(size, (s) => {
        s.teams = [team];
        s.games = shared.games();
        s.viewer = viewer;
        setup?.(s);
      });
      await t.context.clock.install({ time: pinnedMs });
      await t.page.route(`${origin}/api/profile`, (route) =>
        route.fulfill({
          json: {
            csrf: "csrf",
            guildId,
            operator: false,
            settings: false,
            enabledModules: ["team", "sharpening"],
            server: { id: guildId, name: "Owls Hockey" },
            profile: { discord_id: "d1", name: "Kim", display_name: "Kim" },
            equipment: { epoch: 0, cyclesPerBlade: 4 },
            events: [],
            teams: [],
            hollows: [],
          },
        }),
      );
      await t.page.route(`${origin}/api/gameday/bench/duties**`, (route) =>
        route.fulfill({
          json: {
            game: "g1",
            duties: [
              { duty: "beer", holder: seat("p4"), version: 2, mayEdit: true },
              { duty: "pucks", holder: seat("p2"), version: 1, mayEdit: true },
              { duty: "water", holder: null, version: null, mayEdit: true },
              {
                duty: "scorekeeper",
                holder: seat("p6"),
                version: 1,
                mayEdit: true,
              },
            ],
            eligible: people.map((p) => seat(p.id)),
            csrf: "csrf",
            viewer,
            timeZone: "America/Los_Angeles",
          },
        }),
      );
      return t;
    };
    const shot = (t, name, options) =>
      capture(t.page, `captain-${name}-${kind}`, options);
    const wait = (t) => t.page.waitForTimeout(1200);
    const draft = (over) =>
      northshore({
        inSeason: true,
        opponentLogo: null,
        approvals: [],
        ...over,
        roster: { ...northshore().roster, state: "draft", staged: 0 },
      });

    // Needs you on Home: an eligibility row and a likely suspension.
    {
      const t = await open((s) => {
        s.games = [
          northshore({
            eligibility: {
              lineup: [{ kind: "suspended", personId: "p2", game: 1, of: 2 }],
              belowStart: null,
            },
            reviews: [
              {
                id: "w1",
                personId: "p6",
                name: "Tay",
                minimum: 2,
                openEnded: false,
              },
            ],
            reviewDates: dates,
          }),
          ...shared.games().slice(1),
        ];
      });
      await t.page.goto(h.url());
      const panel = t.page.locator(".gd-needs");
      await panel.getByText("Suspended player in the lineup").waitFor();
      await panel.getByText("Likely suspension").waitFor();
      await wait(t);
      await panel.evaluate((el) => {
        el.style.scrollMarginTop = "76px";
        el.scrollIntoView({ block: "start" });
      });
      await shot(t, "needs-you");
      await t.context.close();
    }
    // Approve: the form in the sheet of a player who is not on the roster.
    {
      const t = await open((s) => {
        s.games = [draft({ people: withOffRoster(people) })];
      });
      await t.page.goto(`${h.url("/g1")}&tab=lineup`);
      await t.page
        .locator(".player-row-label", { hasText: "Rae" })
        .getByText("Not on roster")
        .waitFor();
      await t.page.getByRole("button", { name: /Rae/ }).first().click();
      const sheet = t.page.getByRole("dialog", { name: "Rae" });
      await sheet.getByRole("button", { name: "Approve" }).click();
      await sheet
        .getByLabel("Note, shown to Captains and Alternates")
        .fill("Spare for tonight");
      await wait(t);
      await shot(t, "approve", {
        clip: { x: 0, y: 0, width: 390, height: 680 },
      });
      await t.context.close();
    }
    // Approved: the same sheet after approval.
    {
      const t = await open((s) => {
        s.games = [
          draft({
            people: people.map((p) =>
              p.id === "p5"
                ? {
                    ...p,
                    issues: [{ kind: "approved", hard: false, personId: "p5" }],
                  }
                : p,
            ),
            approvals: [
              {
                personId: "p5",
                scope: "game",
                note: "Spare for tonight",
                by: "Kim",
                at: pinned - 600,
              },
            ],
          }),
        ];
      });
      await t.page.goto(`${h.url("/g1")}&tab=lineup`);
      await t.page.getByRole("button", { name: /Rae/ }).first().click();
      const sheet = t.page.getByRole("dialog", { name: "Rae" });
      await sheet.getByText(/Approved by Kim/).waitFor();
      await t.page.evaluate(() => document.activeElement?.blur());
      await wait(t);
      await shot(t, "approved", {
        clip: { x: 0, y: 0, width: 390, height: 540 },
      });
      await t.context.close();
    }
    // Publish anyway: the forfeit lines.
    {
      const t = await open((s) => {
        s.gate = {
          hash: "aaaa1111",
          lines: ["Sam is suspended · game 1 of 2"],
        };
        s.games = [
          draft({
            people: withSuspended(withOffRoster(people)),
            forfeit: {
              games: 2,
              repeat: { ordinal: 2, effect: "playoff-ban", games: 10 },
            },
          }),
        ];
      });
      await t.page.goto(`${h.url("/g1")}&tab=lineup`);
      await t.page.getByText("Suspended · 1 of 2").first().waitFor();
      await t.page.getByRole("button", { name: "Publish lineup" }).click();
      await t.page.getByRole("dialog", { name: "Publish anyway?" }).waitFor();
      await wait(t);
      await shot(t, "publish-forfeit");
      await t.context.close();
    }
  }
}
