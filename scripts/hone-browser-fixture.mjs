// @ts-check
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { filmDrill, filmPlan } from "../src/team/film-plan.ts";
import catalog from "../src/training/catalog.json" with { type: "json" };
import { selectSession } from "../src/training/summary.ts";
import { game } from "./gameday-fixture.mjs";
import {
  gameId,
  scoutClip,
  serveReplay,
  sessions,
  viewer,
} from "./hone-replay-fixture.mjs";
import {
  guildId,
  hero,
  mockPlayer,
  PINNED_NOW as now,
  person,
  zone,
} from "./player-checks/fixture.mjs";

// The public UI guide's animated rink exercises actual decoding without private footage.
const rink = fileURLToPath(
  new URL("../public/sharpen-ui-media/breakout.webm", import.meta.url),
);
/** @typedef {{staff?: boolean, tier?: "training" | "plus", theme?: "team" | "app" | "team-light" | "team-dark", archive?:boolean, scenario?: "day" | "final"}} Scenario */
/** @typedef {Awaited<ReturnType<typeof import("./gameday-harness.mjs").open>>} Harness */
/** @typedef {import("../src/team/coaching/view").HoneData & {guildId:string, csrf:string}} Hub */
/** @typedef {import("../src/team/coaching/practice-api").PracticeChange} Change */
/** @typedef {{team:string,requestId:string} & (import("../src/team/coaching/scrimmage-types").ScrimmageChange|{action:"dispute",game:string,version:string}|{action:"practice",revision:number,change:Change})} Write */
/** @typedef {{clips:string[],writes:Write[],reads:number,replays:import("./hone-replay-fixture.mjs").ReplayRead[]}} Traffic */
const self = { id: person.personId, name: person.name, number: person.numeral };
const day = hero("day", now);
const roster = [
  self,
  ...(day.lineup?.mates ?? []).map((p) => ({
    id: p.personId,
    name: p.name,
    number: p.numeral,
  })),
];
const upcoming = day.game;
const final = hero("final", now).game;
export const teamColor = "#ffca46";
export const teamKits = {
  home: { primary: "#043254", secondary: "#e7d7b2" },
  away: { primary: "#f6f6ff", secondary: "#ce4934" },
};

/** @param {{id:string,name:string,hone:Scenario["tier"]}} team @param {boolean} staff */
function fixture(team, staff) {
  const plus = team.hone === "plus";
  /** @param {typeof upcoming & {myLine?:import("../src/team/stats").GameLine}} row */
  const match = (row) => ({
    id: row.id,
    title: row.opponent,
    opponent: "hogs",
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    kind: "game",
    spot: row.spot,
    official: row.myLine ?? null,
    unit: row.spot
      ? roster.map(({ name, number }, i) => ({
          name,
          number,
          position: ["Left wing", "Center", "Right wing"][i] ?? "Skater",
          self: i === 0,
        }))
      : [],
  });
  /** @type {Hub} */
  const data = {
    team: team.id,
    name: team.name,
    guildId,
    csrf: "csrf",
    now,
    hone: team.hone !== "training",
    plus,
    next: match(upcoming),
    last: match(final),
    practice: {
      revision: 0,
      plan: null,
      roster,
      self,
      favorites: [],
      priorities: [],
      log: [],
      shared: [],
    },
  };
  if (!plus) return data;
  /** @type {import("../src/team/coaching/topics").EvidenceGame} */
  const recent = {
    id: final.id,
    title: final.opponent,
    at: final.startsAt,
    hits: 1,
    seen: 2,
    unclear: 1,
    clips: [
      { id: "first", at: 37, angle: "rink", matched: true, score: 94 },
      { id: "second", at: 92, angle: "rink", matched: false, score: 87 },
    ],
  };
  const earlier = {
    id: "old",
    title: "Falcons",
    at: now - 40 * 86400,
    hits: 2,
    seen: 3,
    unclear: 0,
    clips: [],
  };
  const stats = { hits: 3, seen: 5, unclear: 1, games: [recent, earlier] };
  /** @type {import("../src/team/coaching/topics").Finding[]} */
  const personal = [{ ...stats, key: "onTime" }];
  /** @type {import("../src/team/coaching/topics").Finding} */
  const scout = {
    key: "scout4",
    hits: 3,
    seen: 5,
    unclear: 1,
    games: [
      { ...recent, id: "scouting-game", title: team.name, clips: [scoutClip] },
      earlier,
    ],
  };
  data.evidence = {
    personal,
    team: [
      {
        ...stats,
        key: "support",
        games: [
          {
            ...recent,
            clips: recent.clips.map((c, i) => ({
              ...c,
              id: `team-${i}`,
              reel: gameId,
              replay: { start: c.at - 4, end: c.at + 4 },
            })),
          },
          earlier,
        ],
      },
    ],
    scouts: [
      {
        id: "hogs",
        name: upcoming.opponent,
        played: 2,
        last: recent.at,
        findings: [scout],
      },
    ],
    matchups: [],
    players: staff ? [{ id: self.id, findings: personal }] : [],
  };
  const review = {
    gameId: recent.id,
    startsAt: recent.at,
    title: recent.title,
    personId: self.id,
    name: self.name,
    number: Number(self.number),
    role: /** @type {const} */ ("skater"),
    seconds: 720,
    shifts: 15,
    longest: 82,
    goalsFor: 2,
    goalsAgainst: 1,
    partners: [],
    url: "",
    official: data.last?.official ?? null,
  };
  const plan = filmPlan([review]);
  data.reviews = [{ ...review, plan, drill: filmDrill(plan) }];
  if (!staff)
    data.reviewVersions = {
      [recent.id]: "a".repeat(24),
      [earlier.id]: "b".repeat(24),
    };
  data.practice.priorities = staff ? [1, 2] : [0, 1, 2];
  return data;
}

/** @param {Hub} data @param {Write} body @param {boolean} staff */
function save(data, body, staff) {
  const { practice } = data;
  assert.equal(body.team, data.team);
  assert.ok(body.requestId);
  if (body.action === "scrimmage-link") {
    const archive = data.scrimmages;
    assert.ok(
      staff && data.plus && archive && archive.version === body.version,
    );
    assert.equal(body.number, 0);
    for (const date of body.dates) {
      /** @type {import("../src/team/coaching/scrimmage-types").Scrimmage | undefined} */
      const session = archive.sessions.find((s) => s.date === date);
      assert.ok(session);
      session.links = body.person
        ? [{ number: body.number, personId: body.person }]
        : [];
    }
    archive.version = "b".repeat(24);
    return;
  }
  if (body.action === "dispute") {
    assert.ok(!staff && data.plus && data.evidence && data.last);
    assert.equal(body.game, data.last.id);
    assert.equal(body.version, data.reviewVersions?.[body.game]);
    data.reviewVersions = {};
    data.evidence.personal = [];
    data.reviews = [];
    data.practice.priorities = [];
    return;
  }
  assert.equal(body.action, "practice");
  assert.equal(body.revision, practice.revision);
  const change = body.change;
  switch (change.op) {
    case "favorite":
      practice.favorites = change.save ? [change.drill] : [];
      break;
    case "build":
      assert.deepEqual(change.participants, []);
      practice.plan = {
        ...change.setup,
        participants: [],
        drills: selectSession({
          ...change.setup,
          group: change.setup.people > 1,
          team: staff && practice.priorities.length > 0,
          personal: !staff && practice.priorities.length > 0,
          priority: [
            ...(change.priority ?? []),
            ...practice.priorities,
            ...practice.favorites,
          ],
        }),
      };
      break;
    case "edit":
      assert.deepEqual(change.participants, []);
      practice.plan = {
        ...change.setup,
        drills: change.drills,
        participants: [],
      };
      break;
    case "complete":
      practice.log = [
        {
          ...change,
          id: "session",
          at: now,
          minutes: change.drills.reduce((total, i) => {
            const drill = catalog[i];
            assert.ok(drill);
            return total + drill.summary.minutes;
          }, 0),
        },
      ];
      break;
    default:
      assert.fail("Unexpected practice write");
  }
  practice.revision++;
}

/** @param {Harness} t @param {string} origin @param {Scenario} options */
export async function mockHone(
  t,
  origin,
  { staff = false, tier, archive, theme = "app", scenario = "day" },
) {
  const { page, context, server } = t;
  const team = {
    id: "t1",
    name: "Blue Team",
    logo: null,
    color: teamColor,
    ...(theme.startsWith("team-") && { jerseyColors: teamKits }),
    hone: tier,
  };
  const data = fixture(team, staff);
  if (data.plus && archive) {
    data.next = null;
    data.last = null;
    data.reviews = [];
    data.reviewVersions = {};
    data.practice.priorities = [];
    delete data.evidence;
    data.scrimmages = {
      sessions: sessions(staff),
      ...(staff && {
        version: "a".repeat(24),
        roster: [{ id: "skater", name: "Test skater", number: "0" }],
      }),
    };
  } else if (data.plus) {
    data.replays = [
      {
        id: gameId,
        game: final.id,
        startsAt: final.startsAt,
        opponent: final.opponent,
        seconds: final.endsAt - final.startsAt,
      },
    ];
  }
  const base = staff ? "/api/gameday/hone" : "/api/player/hone";
  /** @type {Traffic} */
  const traffic = { clips: [], writes: [], reads: 0, replays: [] };
  await context.clock.install({ time: now * 1000 });
  await context.addCookies([
    { name: "sharpen_theme", value: theme, url: origin },
    { ...viewer, url: origin },
  ]);
  Object.assign(server, {
    teams: [team],
    tours: { progress: {}, available: [], saved: [] },
  });
  server.now = now;
  server.games = [
    game(upcoming.id, {
      team,
      now,
      opponent: upcoming.opponent,
      startsAt: upcoming.startsAt,
      endsAt: upcoming.endsAt,
      timeZone: zone,
      date: "2026-12-10",
      time: "15:45",
      minutes: 60,
      answers: [],
    }),
  ];
  if (!staff)
    await mockPlayer(page, origin, {
      scenario,
      homeTeams: [team],
      meFields: { teams: [team], gameDay: false },
    });
  // Other API paths fall back to the app harness, which also mocks unknown calls.
  await page.route("**/*", async (route) => {
    const req = route.request();
    const { origin: host, pathname, searchParams } = new URL(req.url());
    if (host !== origin) {
      t.errors.push(`External request: ${host}`);
      return route.abort();
    }
    if (!/^\/api\/[^/]+\/hone(?:\/|$)/.test(pathname)) return route.fallback();
    try {
      assert.equal(searchParams.get("guild"), guildId);
      if (req.method() === "POST") {
        assert.equal(pathname, base);
        assert.equal(req.headers()["x-csrf-token"], data.csrf);
        const body = req.postDataJSON();
        save(data, body, staff);
        traffic.writes.push(body);
      } else {
        assert.equal(req.method(), "GET");
        assert.equal(searchParams.get("team"), team.id);
        if (pathname === `${base}/replay`)
          return await serveReplay(route, data, traffic.replays);
        if (pathname === `${base}/clip`) {
          const id = searchParams.get("id");
          assert.ok(data.plus && id && ["first", "second"].includes(id));
          traffic.clips.push(id);
          return route.fulfill({ path: rink, contentType: "video/webm" });
        }
        assert.equal(pathname, base);
        traffic.reads++;
      }
      return route.fulfill({ json: data });
    } catch (error) {
      t.errors.push(String(error));
      return route.fulfill({
        status: 403,
        json: { error: "Unexpected coaching request." },
      });
    }
  });
  return traffic;
}
