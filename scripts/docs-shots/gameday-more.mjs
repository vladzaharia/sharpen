// Added captain shots: subs, find sub, late out, add game, add event, changed by others, players to watch.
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
const sub = (personId, position, name, numeral) => ({
  personId,
  position,
  name,
  numeral,
});
const subList = [
  sub("s1", "G", "Remy", "30"),
  sub("s2", "G", "Cole", "35"),
  sub("s3", "C", "Dana", "10"),
  sub("s4", "C", "Ravi", "15"),
  sub("s5", "W", "Mika", "18"),
  sub("s6", "W", "Pia", "11"),
  sub("s7", "D", "Otto", "6"),
].map((x, at, all) => ({
  ...x,
  place: all.slice(0, at).filter((y) => y.position === x.position).length + 1,
}));
const mate = (personId, name, numeral, positions = []) => ({
  personId,
  name,
  numeral,
  positions,
});
const candidate = (personId, name, source, over = {}) => ({
  personId,
  name,
  source,
  position: null,
  clash: false,
  off: false,
  ...over,
});
const at = (iso) => Math.floor(Date.parse(iso) / 1000);

export async function run(kinds) {
  const { h, setKind, team, northshore } = shared;
  // The later games start at the same 9:30 PM as Northshore.
  const games = () =>
    shared
      .games()
      .map((g, at) =>
        at === 0
          ? g
          : { ...g, startsAt: pinned + 42 * 60 + (at === 1 ? 6 : 21) * 86400 },
      );
  for (const kind of kinds) {
    setKind(kind);
    const size = [kind, sizes[kind].width, sizes[kind].height];
    const open = async (setup) => {
      const t = await h.open(size, (s) => {
        s.teams = [team];
        s.games = games();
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
      return t;
    };
    const shot = (t, name, options) =>
      capture(t.page, `captain-${name}-${kind}`, options);
    const wait = (t) => t.page.waitForTimeout(1200);
    const list = kind === "desktop" ? { column: 680 } : {};
    const sheet =
      kind === "desktop" ? { selector: "[role=dialog]", fit: true } : {};
    const subsRead = (extra = {}) => ({
      list: subList,
      version: 4,
      addable: [mate("x1", "Nils", "21", ["D"])],
      candidates: { skater: [], goalie: [] },
      asks: [],
      timeZone: "America/Los_Angeles",
      csrf: "csrf",
      viewer: { personId: "p1" },
      ...extra,
    });
    const serveSubs = (t, extra) =>
      t.page.route(`${origin}/api/gameday/bench/subs**`, (route) =>
        route.fulfill({ json: subsRead(extra) }),
      );

    // Subs
    {
      const t = await open();
      await serveSubs(t);
      await t.page.goto(h.url("/team/subs"));
      await t.page.getByRole("button", { name: "Add sub" }).waitFor();
      await wait(t);
      await shot(t, "subs", { fit: true, ...list });
      await t.context.close();
    }
    // Find sub, with an ask under way
    {
      const t = await open();
      const asked = [
        { ...mate("s5", "Mika", "18", ["W"]), state: "no", at: pinned - 600 },
        { ...mate("s6", "Pia", "11", ["W"]), state: "asked", at: pinned - 300 },
        {
          ...mate("s4", "Ravi", "15", ["C"]),
          state: "no-reply",
          at: pinned - 900,
        },
        {
          ...mate("s3", "Dana", "10", ["C"]),
          state: "asked",
          at: pinned - 300,
        },
      ];
      await serveSubs(t, {
        candidates: {
          skater: [
            candidate("s5", "Mika", "team", { position: "W" }),
            candidate("s6", "Pia", "team", { position: "W" }),
            candidate("s4", "Ravi", "team", { position: "C" }),
            candidate("s3", "Dana", "team", { position: "C" }),
            candidate("w1", "Ola", "waitlist"),
          ],
          goalie: [],
        },
        asks: [
          {
            askId: "a1",
            kind: "skater",
            position: "W",
            asked: 4,
            of: 4,
            current: null,
            state: "asking",
            askedPeople: asked,
            upPersonId: null,
            skipped: [],
            next: [],
            acceptedBy: null,
          },
        ],
      });
      await t.page.goto(
        `${h.url("/team/find-sub")}&team=t1&game=g1&kind=skater&position=W`,
      );
      await t.page.getByText(/Asked 4 of 4/).waitFor();
      await wait(t);
      await shot(t, "find-sub", { fit: true, ...list });
      await t.context.close();
    }
    // Late out, in its lineup group
    {
      const t = await open((s) => {
        s.games = [
          northshore({
            alerts: [
              h.alert("a1", "late-out", {
                slot: "L1W1",
                personId: "p2",
                suggest: { slot: "L1W1", personId: "p11", revision: 3 },
              }),
            ],
          }),
          ...games().slice(1),
        ];
      });
      await t.page.goto(`${h.url("/g1")}&tab=lineup`);
      await t.page.locator(".gd-alert", { hasText: "Late out" }).waitFor();
      await t.page
        .locator(".gd-alert", { hasText: "Late out" })
        .evaluate((el) => el.scrollIntoView({ block: "center" }));
      await wait(t);
      await shot(t, "late-out", {
        selector: ".player-section:has(.gd-alert)",
      });
      await t.context.close();
    }
    // Add game
    {
      const t = await open();
      await t.page.goto(h.url("/team/games"));
      await t.page.getByRole("button", { name: "Add game" }).first().click();
      const dialog = t.page.getByRole("dialog", { name: "Add game" });
      await dialog.getByLabel("Team name").waitFor();
      await dialog.getByLabel("Team name").fill("Lakers");
      await dialog.getByLabel("Date").fill("2027-01-14");
      await dialog.getByLabel("Time").fill("21:30");
      await dialog.getByLabel("Rink").fill("Kirkland, Rink 2");
      await wait(t);
      await shot(t, "add-game", sheet);
      await t.context.close();
    }
    // Add event
    {
      const t = await open();
      const event = (id, title, start, end, place) => ({
        id,
        teamId: "t1",
        title,
        place,
        note: "",
        startsAt: at(start),
        endsAt: at(end),
        cancelled: false,
        version: 1,
      });
      await t.page.route(`${origin}/api/gameday/bench/events**`, (route) =>
        route.fulfill({
          json: {
            events: [
              event(
                "e1",
                "Team dinner",
                "2026-12-20T18:00:00-08:00",
                "2026-12-20T20:00:00-08:00",
                "Kirkland Taproom",
              ),
            ],
            mayManage: true,
            timeZone: "America/Los_Angeles",
            csrf: "csrf",
            guildId,
            viewer,
          },
        }),
      );
      await t.page.goto(h.url("/team/games"));
      await t.page.getByRole("button", { name: "Add event" }).click();
      const dialog = t.page.getByRole("dialog", { name: "Add event" });
      await dialog.getByLabel("Title").waitFor();
      await dialog.getByLabel("Title").fill("Skills clinic");
      await dialog.getByLabel("Date").fill("2026-12-27");
      await dialog.getByLabel("Start").fill("19:00");
      await dialog.getByLabel("End").fill("20:00");
      await dialog.getByLabel("Place").fill("Kirkland, Rink 2");
      await wait(t);
      await shot(t, "add-event", sheet);
      await t.context.close();
    }
    // Changed by others: Sam answered for Nik first
    {
      const t = await open((s) => {
        const seen = northshore({
          answers: northshore().answers.map((a) =>
            a.personId === "p7" ? { ...a, status: "out" } : a,
          ),
        });
        s.games = [
          northshore({
            answers: northshore().answers.map((a) =>
              a.personId === "p7" ? { ...a, by: "Sam", version: 1 } : a,
            ),
          }),
          ...games().slice(1),
        ];
        s.shown.set("g1", seen);
      });
      await t.page.goto(`${h.url("/g1")}&tab=lineup`);
      await h.row(t, "Nik").click();
      const sheet = t.page.getByRole("dialog", { name: "Nik" });
      await sheet.getByRole("button", { name: "Maybe", exact: true }).click();
      await t.page.locator(".conflict-line").waitFor();
      await t.page.keyboard.press("Escape");
      await t.page.getByRole("button", { name: "Review" }).click();
      await t.page.getByText("Changed by others").waitFor();
      await wait(t);
      await shot(t, "changed-by-others", sheet);
      await t.context.close();
    }
    // Players to look out for
    {
      const t = await open((s) => {
        s.games = [
          northshore({
            watch: [
              { name: "Dane", games: 9, goals: 8, assists: 5, points: 13 },
              { name: "Mo", games: 7, goals: 3, assists: 6, points: 9 },
              { name: "Lee", games: 8, goals: 0, assists: 7, points: 7 },
            ],
          }),
          ...games().slice(1),
        ];
      });
      const seat = (id) => ({
        personId: id,
        name: people.find((p) => p.id === id).name,
      });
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
      await t.page.goto(h.url());
      await t.page.locator(".gd-duty-name").first().waitFor();
      await t.page.locator(".gd-watch").waitFor();
      await wait(t);
      if (kind === "phone") {
        // The bottom of Home: the watch panel and the Players, Subs and Rules rows.
        await t.page
          .locator(".gd-watch")
          .evaluate((el) => el.scrollIntoView({ block: "center" }));
        await shot(t, "watch");
      } else await shot(t, "watch", { fit: true });
      await t.context.close();
    }
  }
}
