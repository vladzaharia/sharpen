import sharp from "sharp";
import { people, roster, slots } from "./cast.mjs";
import {
  capture,
  contextOptions,
  guildId,
  origin,
  pinned,
  pinnedMs,
  sizes,
} from "./common.mjs";

/** The loaded harness and a way to set the viewport kind, for gameday-more.mjs, which closes the browser. */
export let shared = null;
const iceTeam = { id: "t1", name: "Ice Owls" };

export async function run(kinds) {
  // The harness reads the clock once when it loads, for every time it builds.
  const realNow = Date.now;
  Date.now = () => pinnedMs;
  const loaded = await import("../gameday-harness.mjs");
  Date.now = realNow;
  // Every shot answers the Captain tour as already seen; only its own shot opens it.
  const h = {
    ...loaded,
    open: (size, setup) =>
      loaded.open(size, (s) => {
        s.tours = {
          progress: {
            "gameday-captain": {
              status: "done",
              step: 6,
              version: 1,
              updatedAt: 1,
            },
          },
          available: ["gameday-captain"],
          saved: [],
        };
        setup?.(s);
      }),
  };
  const { browser } = h;
  const make = browser.newContext.bind(browser);
  let kind = "desktop";
  browser.newContext = (options) =>
    make({ ...options, ...contextOptions(kind), viewport: sizes[kind] });
  const logo = "/team-logos/ice-owls.png";
  // The same crest image the Player shots show for Northshore.
  const opponentLogo = `data:image/png;base64,${(
    await sharp(
      Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" rx="20" fill="#0f766e"/><text x="48" y="64" font-size="52" font-family="Helvetica" font-weight="700" text-anchor="middle" fill="#fff">N</text></svg>',
      ),
    )
      .png()
      .toBuffer()
  ).toString("base64")}`;
  const team = { ...iceTeam, logo, minDressed: 8 };
  const answers = people.map((p) => ({
    personId: p.id,
    status: "in",
    timing: "",
    note: "",
    runningLateAt: p.id === "p11" ? pinned + 18 * 60 : null,
    by: null,
    at: pinned - 3600,
    version: 0,
  }));
  const northshore = (over = {}) =>
    h.game("g1", {
      teamId: "t1",
      team,
      opponent: "Northshore",
      opponentLogo,
      startsAt: pinned + 42 * 60,
      date: "2026-12-17",
      time: "21:30",
      rink: "Kirkland, Rink 2",
      lockerRoom: "3",
      jersey: "dark",
      people,
      answers,
      nudgeable: [],
      roster: {
        state: "published",
        revision: 3,
        slots,
        staged: 0,
        published: {
          at: pinned - 7200,
          by: "Kim",
          slots: slots.map((x) => ({ slot: x.slot, personId: x.personId })),
          open: [],
        },
      },
      mvpCandidates: people.map((p) => p.id),
      method: "smart",
      leagueLinked: true,
      ...over,
    });
  const later = (id, opponent, rink, days, hour, minute, over = {}) =>
    h.game(id, {
      teamId: "t1",
      team,
      opponent,
      opponentLogo: null,
      startsAt:
        pinned + days * 86400 + (hour - 20) * 3600 + (Number(minute) - 48) * 60,
      time: `${hour}:${minute}`,
      rink,
      people,
      answers: answers.slice(0, 9),
      nudgeable: ["p10", "p11", "p12"],
      ...over,
    });
  const games = () => [
    northshore(),
    later("g2", "Fog Hawks", "Kirkland, Rink 1", 6, 21, "30", {
      date: "2026-12-23",
      lockerRoom: "1",
      jersey: "light",
    }),
    later("g3", "Wolves", "Renton", 21, 21, "30", {
      date: "2027-01-07",
    }),
  ];

  shared = { h, setKind: (next) => (kind = next), team, northshore, games };
  if (process.env.DOCS_MORE_ONLY) return;
  for (kind of kinds) {
    const size = [kind, sizes[kind].width, sizes[kind].height];
    const open = async (setup) => {
      const t = await h.open(size, (s) => {
        s.teams = [team];
        s.games = games();
        s.viewer = { discordId: "d1", personId: "p1" };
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
    const game = kind === "desktop" ? { column: 1040 } : {};
    const list = kind === "desktop" ? { column: 680 } : {};

    const viewer = { discordId: "d1", personId: "p1" };
    const seat = (id) => {
      const who = people.find((p) => p.id === id);
      return { personId: id, name: who.name };
    };
    const serveDuties = (t) =>
      t.page.route(`${origin}/api/gameday/bench/duties**`, (route) =>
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
    shared.serveDuties = serveDuties;
    const wait = (t) => t.page.waitForTimeout(1200);

    // Home, with Duties
    {
      const t = await open();
      await serveDuties(t);
      await t.page.goto(h.url());
      await t.page.locator(".gd-duty-name").first().waitFor();
      await wait(t);
      await shot(t, "home", { fit: true });
      await t.page
        .locator(".gd-duties")
        .evaluate((el) => el.scrollIntoView({ block: "center" }));
      await shot(t, "duties", { selector: ".gd-duties" });
      await t.context.close();
    }
    // Lineup
    {
      const t = await open();
      await t.page.goto(`${h.url("/g1")}&tab=lineup`);
      await t.page.getByText("Lineup").first().waitFor();
      await wait(t);
      await shot(t, "lineup", game);
      await t.context.close();
    }
    // Roll call
    {
      const t = await open((s) => {
        for (const [id, status] of [
          ["p1", "here"],
          ["p2", "here"],
          ["p3", "here"],
          ["p5", "here"],
          ["p7", "here"],
          ["p12", "here"],
        ])
          s.attendance.set(id, {
            personId: id,
            status,
            source: "app",
            by: "Kim",
            byId: "d1",
            at: pinned,
            deviceAt: null,
            sheetPlayed: null,
            disagreement: null,
            version: 1,
          });
      });
      await t.page.goto(`${h.url("/g1")}&tab=roll`);
      await wait(t);
      await shot(t, "roll-call", game);
      await t.context.close();
    }
    // Wrap-up
    {
      const t = await open((s) => {
        s.games = [
          northshore({
            status: "final",
            result: { us: 5, them: 3 },
            rollCall: { by: "Kim", at: pinned + 1800 },
          }),
        ];
        for (const p of people)
          s.attendance.set(p.id, {
            personId: p.id,
            status: p.id === "p11" ? "late" : "here",
            source: "app",
            by: "Kim",
            byId: "d1",
            at: pinned - 3 * 3600,
            deviceAt: null,
            sheetPlayed: null,
            disagreement: null,
            version: 1,
          });
      });
      await t.context.clock.setFixedTime(pinnedMs + 3 * 3600_000);
      await t.page.goto(`${h.url("/g1")}&tab=after`);
      await wait(t);
      await shot(t, "wrap-up", game);
      await t.context.close();
    }
    // Players
    {
      const t = await open();
      const player = (id, name, number, positions, over = {}) => ({
        personId: id,
        name,
        number,
        rank: "player",
        positions,
        hasContact: true,
        suspended: false,
        ...over,
      });
      const list = roster.map(([id, name, number, positions, rank]) =>
        player(id, name, number, [positions[0]], {
          rank,
          suspended: id === "p6",
          hasContact: id !== "p10",
        }),
      );
      const kinds2 = { C: "skater", W: "skater", D: "skater", G: "goalie" };
      await t.page.route(`${origin}/api/gameday/players**`, (route) =>
        route.fulfill({
          json: {
            team: { id: "t1", name: "Ice Owls", logo },
            teams: [],
            count: list.length,
            groups: ["C", "W", "D", "G"].map((position) => ({
              kind: kinds2[position],
              position,
              players: list.filter((x) => x.positions[0] === position),
            })),
            viewer,
            csrf: "csrf",
            timeZone: "America/Los_Angeles",
          },
        }),
      );
      await t.page.goto(h.url("/team/players"));
      await t.page
        .getByRole("heading", { name: /Ice Owls/, level: 2 })
        .waitFor();
      await wait(t);
      await shot(t, "players", { fit: true, ...list });
      await t.context.close();
    }
    // Suspensions
    {
      const t = await open();
      const match = (id, date, opponent, state = null, version = 0) => ({
        gameId: id,
        date,
        opponent,
        state,
        version,
      });
      await t.page.route(`${origin}/api/gameday/discipline**`, (route) =>
        route.fulfill({
          json: {
            teamId: "t1",
            open: [
              {
                id: "s1",
                personId: "p6",
                name: "Tay",
                onDate: "2026-12-03",
                games: 3,
                openEnded: false,
                served: 1,
                remaining: 2,
                appealSentOn: null,
                appealDeadline: "2026-12-19",
                version: 1,
                canAppeal: true,
                canMark: true,
                matches: [
                  match("m1", "2026-12-10", "Lakers", "served", 1),
                  match("m2", "2026-12-17", "Northshore"),
                  match("m3", "2026-12-23", "Fog Hawks"),
                ],
              },
              {
                id: "s2",
                personId: "p10",
                name: "Lu",
                onDate: "2026-12-10",
                games: 1,
                openEnded: false,
                served: 0,
                remaining: 1,
                appealSentOn: "2026-12-11",
                appealDeadline: "2026-12-17",
                version: 1,
                canAppeal: false,
                canMark: true,
                matches: [match("m2", "2026-12-17", "Northshore")],
              },
            ],
            csrf: "csrf",
            viewer,
            timeZone: "America/Los_Angeles",
          },
        }),
      );
      await t.page.goto(h.url("/team/discipline"));
      await wait(t);
      await shot(t, "suspensions", { fit: true, ...list });
      await t.context.close();
    }
  }
}
