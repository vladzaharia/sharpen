// @ts-check
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { playKey } from "../src/team/coaching/rating-types.ts";
import { recordStrength } from "../src/team/coaching/strength.ts";
import { filmDrill, filmPlan } from "../src/team/film-plan.ts";
import { scrimmageSource } from "../src/team/scrimmage-source.ts";
import catalog from "../src/training/catalog.json" with { type: "json" };
import { selectSession } from "../src/training/summary.ts";
import { game, people, slots } from "./gameday-fixture.mjs";
import { drawn } from "./hone-drawn-fixture.mjs";
import { iceCatalog } from "./hone-ice-fixture.mjs";
import { filmPractice, focusChange } from "./hone-learning-fixture.mjs";
import { honePrivacy } from "./hone-privacy-fixture.mjs";
import {
  gameId,
  outlet,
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
// The app's own imports leave off ".ts" and the kind of a JSON file (the bundler knows both).
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.endsWith(".json"))
      return {
        ...next(specifier, context),
        importAttributes: { type: "json" },
      };
    try {
      return next(specifier, context);
    } catch (error) {
      const missing =
        error?.code === "ERR_MODULE_NOT_FOUND" ||
        error?.code === "ERR_UNSUPPORTED_DIR_IMPORT";
      if (!missing || !specifier.startsWith(".")) throw error;
      return next(`${specifier}.ts`, context);
    }
  },
});
const { changeRiver } = await import("../src/team/coaching/rivers.ts");

const rink = fileURLToPath(
  new URL("./fixtures/breakout.webm", import.meta.url),
);
/** @typedef {{staff?: boolean, tier?: "training" | "plus", theme?: "team" | "app" | "team-light" | "team-dark", archive?:boolean, skating?:boolean, scouting?:boolean, figures?:NonNullable<NonNullable<import("../src/team/coaching/view").HoneData["evidence"]>["skating"]>, strength?: import("../src/team/strength/shown").Strengths, openIce?:boolean, legacyLogs?:boolean, learning?:boolean, goalie?:boolean, starter?:boolean, progress?:boolean, jerseyFrames?: boolean, underway?: boolean, clipless?: boolean, clipped?: boolean, ends?: boolean, record?: boolean | number, found?: boolean, rates?: boolean, done?: string[], focus?: string, behind?: boolean, sends?: boolean | import("../src/team/coaching/clip-drawing").Drawing, scenario?: "day" | "final" | "quiet-ice"}} Scenario */
/** @typedef {Awaited<ReturnType<typeof import("./gameday-harness.mjs").open>>} Harness */
/** @typedef {import("../src/team/coaching/view").HoneData & {guildId:string, csrf:string}} Hub */
/** @typedef {import("../src/team/coaching/practice-api").PracticeChange} Change */
/** @typedef {{team:string,requestId:string} & (import("../src/team/coaching/learning-types").FocusChange|import("../src/team/coaching/learning-types").KitChange|import("../src/team/coaching/scrimmage-types").ScrimmageChange|{action:"clip-send",player:string,habit:string,game:string,clip:string,words:string,drawing?:import("../src/team/coaching/clip-drawing").Drawing}|{action:"dispute",game:string,version:string}|{action:"practice",revision:number,change:Change})} Write */
/** @typedef {{clips:string[],writes:Write[],rated:import("../src/team/coaching/rating-types").RatingWrite[],reads:number,camera?:string[],usual?:"goalie",replays:import("./hone-replay-fixture.mjs").ReplayRead[],reading?:string}} Traffic */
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
/** Two goals of the score sheet on the film; the film shows the first as well. */
const foundGoals = [
  { at: 12, stamp: 37, forTeam: true, score: "1–0" },
  { at: 62, stamp: 87, forTeam: false, score: "1–1" },
];
const seenGoal = { kind: "goal", before: 35.5, at: 36.8, after: 38 };
/** What the room calls the final game. */
export const gameName = `${new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  timeZone: "America/Los_Angeles",
})
  .format(final.startsAt * 1000)
  .replace(",", "")}, ${final.opponent}`;
export const teamColor = "#ffca46";
export const teamKits = {
  home: { primary: "#043254", secondary: "#e7d7b2" },
  away: { primary: "#f6f6ff", secondary: "#ce4934" },
};

/** @param {{id:string,name:string,hone:Scenario["tier"]}} team @param {boolean} staff */
export function fixture(team, staff, jerseyFrames = false) {
  const plus = team.hone === "plus";
  /** @param {typeof upcoming & {myLine?:import("../src/team/stats").GameLine}} row */
  const match = (row) => ({
    id: row.id,
    title: row.opponent,
    opponent: "hogs",
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    kind: "game",
    color: "#0b6b46",
    home: true,
    ...(row === final && { score: [5, 3] }),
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
  const personal = [
    {
      ...stats,
      key: "onTime",
      games: [
        {
          ...recent,
          print: { number: 24 },
          clips: recent.clips.map((c, i) =>
            i
              ? c
              : {
                  ...c,
                  sourceStart: 35,
                  print: { number: 24, seenAt: [36, 37.4] },
                },
          ),
        },
        earlier,
      ],
    },
  ];
  if (!staff && jerseyFrames)
    personal.push({
      key: "touch",
      hits: 1,
      seen: 1,
      unclear: 0,
      games: [
        {
          ...recent,
          hits: 1,
          seen: 1,
          unclear: 0,
          print: { number: 24 },
          clips: [
            {
              id: "personal-wall",
              angle: "rink",
              matched: true,
              score: 93,
              reel: gameId,
              at: 117,
              control: [{ start: 116.4, end: 117.2, control: "player" }],
              replay: { start: 113, end: 121 },
              sourceStart: 113,
              sequence: { before: 114, after: 120 },
              print: {
                number: 24,
                color: 9,
                seenAt: [114.2, 118],
                points: [
                  [960, 960],
                  [2850, 960],
                ],
              },
            },
          ],
        },
      ],
    });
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
              ...(i === 0 && {
                sequence: { before: 34, after: 40 },
                control: [
                  { start: 34, end: 34.8, control: "theirs" },
                  { start: 36, end: 37.2, control: "ours" },
                ],
              }),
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
    kind: "game",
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

/** Teammates with a clip of their own in the first film, for a Captain; for a
 * player the clip a Captain sent, with a drawing or without.
 * @param {Hub} data @param {boolean} staff @param {NonNullable<Scenario["sends"]>} sends */
function sendable(data, staff, sends) {
  const reel = data.replays?.[0];
  const [first] = data.evidence?.personal ?? [];
  const [game] = first?.games ?? [];
  assert.ok(reel && data.evidence && first && game);
  /** @param {string} id @param {number} start @param {number} end */
  const about = (id, start, end) => ({
    ...first,
    games: [
      {
        ...game,
        id: reel.game,
        at: reel.startsAt,
        clips: [
          {
            id,
            at: (start + end) / 2,
            angle: /** @type {const} */ ("rink"),
            matched: true,
            score: 94,
            reel: reel.id,
            replay: { start, end },
          },
        ],
      },
    ],
  });
  if (staff) {
    data.evidence.players = [
      ...(data.evidence.players ?? []),
      ...roster.slice(1, 4).map(({ id }, i) => ({
        id,
        findings: [about(`sent-${i}`, 10 + i, 40 + i)],
      })),
    ];
    return;
  }
  const [, captain] = roster;
  assert.ok(captain);
  data.evidence.personal = [about("told", 14, 34)];
  data.cues = [
    {
      clip: "told",
      game: reel.game,
      habit: first.key,
      words: "Wait here for the pass",
      from: captain.name,
      person: captain.id,
      ...(typeof sends === "object" && { drawing: sends }),
    },
  ];
}

/** What was counted in one meeting, for the team or for one line.
 * @param {import("../src/team/coaching/topics").EvidenceGame} game
 * @param {[import("../src/team/coaching/topics").Metric, number, number][]} counts */
const together = (game, counts) =>
  counts.map(([key, hits, seen]) => ({
    key,
    hits,
    seen,
    unclear: 0,
    games: [{ ...game, hits, seen, unclear: 0, clips: [] }],
  }));
/** @param {Hub["practice"]} practice @param {string[]} ids */
function skaters({ roster }, ids) {
  return ids.map((id) => {
    const person = roster.find((p) => p.id === id);
    assert.ok(person, "Only the team skates");
    return person;
  });
}

/** The viewer rates what is read: every clip has the key its thumbs send. */
function ratable(/** @type {Hub} */ data) {
  data.rate = {
    mine: {},
    last: { drills: [], topics: [] },
    first: { drills: [], topics: [] },
  };
  const { personal = [], team = [], scouts = [] } = data.evidence ?? {};
  for (const [side, findings] of /** @type {const} */ ([
    ["us", [...personal, ...team]],
    ["them", scouts.flatMap((s) => s.findings)],
  ]))
    for (const { key, games } of findings)
      for (const clip of games.flatMap((g) => g.clips))
        clip.rate = playKey(clip.id, side, key);
}

/** A write as the server keeps it.
 * @param {NonNullable<Hub["rate"]>} rate @param {import("../src/team/coaching/rating-types").RatingWrite} write */
function rated(rate, { subject, verdict, reason, comment }) {
  const before = rate.mine[subject];
  if (!verdict) {
    delete rate.mine[subject];
    return null;
  }
  const kept = reason === undefined ? before?.reason : reason;
  const noted = comment === undefined ? before?.noted : !!comment;
  rate.mine[subject] = {
    verdict,
    ...(verdict === "down" && kept && { reason: kept }),
    ...(noted && { noted }),
  };
  return rate.mine[subject];
}

/** @param {Hub} data @param {Write} body @param {boolean} staff */
function save(data, body, staff) {
  // What is stored holds more than what a page is sent: the focus Done cleared.
  const practice =
    /** @type {Hub["practice"] & {left?: Hub["practice"]["goals"]}} */ (
      data.practice
    );
  assert.equal(body.team, data.team);
  assert.ok(body.requestId);
  if (body.action === "focus" || body.action === "study-colors")
    return focusChange(data, body, staff);
  if (body.action === "clip-send") {
    assert.ok(staff);
    data.sent = [...(data.sent ?? []), `${body.player}.${body.clip}`];
    return;
  }
  if (body.action === "film-side") {
    assert.ok(data.filmSides && ["left", "right"].includes(body.side));
    data.filmSides = { ...data.filmSides, [body.game]: body.side };
    return;
  }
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
    const session = data.scrimmages?.sessions.find(
      (s) => body.game === `scrimmage-${s.date}`,
    );
    if (session) {
      assert.ok(
        !staff &&
          data.plus &&
          data.reviewVersions &&
          session.myNumber !== undefined,
      );
      assert.equal(body.version, data.reviewVersions[body.game]);
      delete data.reviewVersions[body.game];
      delete session.myNumber;
      delete session.myColor;
      delete session.routes;
      data.reviews = data.reviews?.filter((r) => r.gameId !== body.game);
      for (const card of data.learning?.cards ?? [])
        for (const sample of card.samples)
          if (sample.game === body.game) delete sample.shift;
      return;
    }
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
  if (staff)
    assert.ok(
      [
        "build",
        "edit",
        "favorite",
        "copy",
        "note",
        "share",
        "unshare",
      ].includes(change.op),
    );
  switch (change.op) {
    case "position":
      practice.position = change.position;
      break;
    case "goal":
    case "step":
    case "start":
      Object.assign(
        practice,
        changeRiver(
          {
            goals: practice.goals ?? {},
            steps: practice.steps,
            left: practice.left,
          },
          change,
          data.now,
        ),
      );
      break;
    case "forget-rally": {
      const saved = practice.rallyHistory;
      assert.ok(saved && saved.revision === change.revision);
      const prior = saved[change.kind];
      assert.ok(prior?.length === 1 && prior[0]?.id === change.id);
      delete saved[change.kind];
      saved.revision++;
      return;
    }
    case "watch": {
      const result = change.result;
      assert.equal(body.requestId, result.id);
      const recipe = result.recipe;
      assert.ok(recipe.kind === "hockey");
      const drills = recipe.drills.slice(0, result.done);
      practice.log = [
        {
          id: result.id,
          at: result.at,
          started: result.started,
          pauses: result.pauses,
          drills,
          people: recipe.counts[0] ?? 1,
          counts: recipe.counts.slice(0, result.done),
          goalie: recipe.goalie,
          minutes: drills.reduce(
            (n, i) => n + (catalog[i]?.summary.minutes ?? 0),
            0,
          ),
        },
        ...practice.log,
      ];
      break;
    }
    case "workout":
    case "strength":
      assert.ok(data.plus && data.hone);
      practice.strength = recordStrength(practice.strength, change, data.now);
      break;
    case "favorite":
      practice.favorites = change.save ? [change.drill] : [];
      break;
    case "build":
      practice.plan = {
        ...change.setup,
        participants: skaters(practice, change.participants),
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
    case "note":
      assert.ok(practice.plan);
      practice.plan = { ...practice.plan, note: change.note.trim() };
      break;
    case "edit":
      practice.plan = {
        ...(practice.plan?.note && { note: practice.plan.note }),
        ...change.setup,
        drills: change.drills,
        participants: skaters(practice, change.participants),
      };
      break;
    case "share": {
      const { plan, self } = practice;
      assert.ok(plan && self && plan.participants.length === plan.people);
      practice.shared = [
        { ...plan, id: "mine", mine: true, owner: self.name, at: data.now },
        ...practice.shared.filter((s) => !s.mine),
      ];
      break;
    }
    case "unshare":
      practice.shared = practice.shared.filter((s) => s.id !== change.id);
      break;
    case "copy": {
      const from = practice.shared.find((s) => s.id === change.id);
      assert.ok(from);
      const { id, mine, owner, at, ...plan } = from;
      practice.plan = plan;
      break;
    }
    case "complete":
      practice.log = [
        {
          ...change,
          id: "12345678-9999-4444-bbbb-000000000000",
          at: data.now,
          ...(change.elapsed && { started: data.now - change.elapsed }),
          minutes: change.drills.reduce((total, i) => {
            const drill = catalog[i];
            assert.ok(drill);
            return total + drill.summary.minutes;
          }, 0),
        },
      ];
      break;
    case "remark":
      practice.log = practice.log.map((entry) =>
        entry.id === change.id
          ? { ...entry, feel: change.feel, note: change.note }
          : entry,
      );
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
  {
    staff = false,
    tier,
    archive,
    skating,
    scouting,
    figures,
    strength,
    openIce,
    legacyLogs,
    learning,
    goalie,
    starter,
    progress,
    jerseyFrames,
    underway,
    clipless,
    clipped,
    drawn: draw,
    record,
    found,
    saves,
    alone,
    ends,
    rates,
    done,
    focus,
    behind,
    sends,
    theme = "app",
    scenario = "day",
  },
) {
  const { page, context, server } = t;
  const team = {
    id: "t1",
    name: "Ice Owls",
    logo: null,
    color: teamColor,
    ...(theme.startsWith("team-") && { jerseyColors: teamKits }),
    hone: tier,
  };
  const data = fixture(team, staff, jerseyFrames);
  const film = draw
    ? found
      ? { ...drawn, highlights: drawn.highlights.toSpliced(7, 0, seenGoal) }
      : drawn
    : undefined;
  if (film) {
    team.name = "Ice Owls";
    team.color = "#7fd6f7";
    team.logo = "/drawn-logos/ice-owls.svg";
  }
  if (scouting) {
    const side = data.evidence?.scouts[0];
    const [recent, earlier] = side?.findings[0]?.games ?? [];
    assert.ok(staff && data.evidence && side && recent && earlier);
    // Only Inside pressure has film. Wide entries happened only against the Falcons.
    const extra = /** @type {const} */ ([
      ["scout0", 2, 1],
      ["scout1", 0, 3],
      ["scout11", 1, 2],
      ["scout7", 2, 1],
      ["scout3", 1, 1],
    ]);
    for (const [key, hits, prior] of extra) {
      const unclear = hits ? 0 : 2;
      side.findings.push({
        key,
        hits: hits + prior,
        seen: 6,
        unclear,
        games: [
          { ...recent, hits, seen: 3, unclear, clips: [] },
          { ...earlier, hits: prior },
        ],
      });
    }
    data.evidence.matchups.push({
      id: side.id,
      name: side.name,
      meetings: [{ id: recent.id, at: recent.at, title: side.name }],
      findings: together(recent, [
        ["support", 3, 7],
        ["onTime", 4, 9],
        ["press1", 2, 6],
      ]),
      units: [roster.slice(0, 3), roster.slice(1, 4)]
        .filter((line) => line.length > 1)
        .map((line, i) => ({
          players: line.map((p) => p.id),
          findings: together(recent, [
            ["support", 2 - i, 3],
            ["onTime", 1 + i, 3],
            ["press1", 1, 2],
          ]),
        })),
    });
  }
  if (figures && data.evidence) data.evidence.skating = figures;
  if (strength && data.evidence) data.evidence.strength = strength;
  if (legacyLogs) {
    assert.ok(!staff && data.plus);
    const at = now - 86400;
    const sample = { id: "old", at, started: at - 600 };
    data.practice.rallyHistory = {
      revision: 12,
      ice: [{ ...sample, drills: [0], minutes: 10, people: 2, goalie: false }],
      away: [{ ...sample, key: "squat" }],
    };
  }
  if (staff && data.plus && !archive) {
    data.draft = {
      revision: 3,
      evidenceVersion: 10,
      open: 2,
      locked: 1,
      skaters: 6,
      goalies: 1,
      lines: [
        {
          slot: "L1C",
          filled: 3,
          locked: 0,
          vacancies: [],
          first: 3,
          sharedIce: true,
        },
        {
          slot: "L2C",
          filled: 1,
          locked: 0,
          vacancies: ["L2W1", "L2W2"],
          first: 1,
        },
        {
          slot: "P1L",
          filled: 2,
          locked: 1,
          vacancies: [],
          first: 2,
          familiar: true,
        },
        { slot: "G1", filled: 1, locked: 0, vacancies: [] },
      ],
      alternative: { from: "L1C", to: "L2C" },
      matchup: { pressure: "two", games: 2, attempts: 3, reviewedOnly: true },
      highlights: ["6 play where they prefer"],
      comparison: {
        gains: ["Scoring is more evenly distributed"],
        costs: ["Less experience together"],
        caution: "Removing one game changes the comparison",
      },
      tradeoffs: ["Compare centers on line 1 and line 2"],
    };
  }
  if (!data.plus && goalie && data.next) data.next.role = "goalie";
  if (data.plus && goalie) {
    const old = data.evidence?.personal?.[0];
    const review = data.reviews?.[0];
    assert.ok(data.evidence && old && review && data.next && data.last);
    data.next.role = "goalie";
    data.next.spot = "Goalie";
    data.last.role = "goalie";
    const reads = /** @type {const} */ (["goalieSet", "hold", "reset"]);
    const own = reads.map((key, i) => ({
      ...old,
      key,
      hits: old.hits + i,
      games: old.games.map((g, j) => ({
        ...g,
        hits: g.hits + Number(i > j),
        clips: g.clips.map((c, k) => ({
          ...c,
          // One of them is on the rink view: the home draws a goalie's clip.
          // Not the first, which the report's check opens from the net.
          angle: /** @type {"rink" | "goalie"} */ (
            !i && !j && k === 1 ? "rink" : "goalie"
          ),
          matched: i > 0 || c.matched,
          ...(!i &&
            !j &&
            k === 1 && { reel: gameId, replay: { start: 88, end: 98 } }),
        })),
      })),
    }));
    data.evidence.personal = own;
    if (staff) data.evidence.players = [{ id: self.id, findings: own }];
    const r = {
      ...review,
      role: /** @type {const} */ ("goalie"),
      seconds: 3180,
      shifts: 1,
      longest: 3180,
      official: null,
    };
    const plan = filmPlan([r], "goalieSet");
    data.reviews = [{ ...r, plan, drill: filmDrill(plan) }];
  }
  if (data.plus && progress) {
    const review = data.reviews?.[0];
    const latest = data.evidence?.personal[0]?.games[0];
    assert.ok(review && latest && data.evidence);
    const games = [
      latest.title,
      "Falcons",
      "Fog Hawks",
      "Cranes",
      "Lakers",
      "Wolves",
    ].map((title, i) => ({
      ...latest,
      title,
      id: i ? `round-${i}` : latest.id,
      at: latest.at - i * 7 * 86400,
      seen: 5,
      unclear: 0,
      clips: i ? [] : latest.clips,
    }));
    const keys = goalie
      ? /** @type {const} */ (["goalieSet", "hold"])
      : /** @type {const} */ (["onTime", "touch"]);
    const reads = keys.map((key, k) => {
      const rows = games.map((g, i) => {
        const hits = (k ? [3, 2, 3, 4, 5, 4] : [4, 5, 4, 2, 1, 2])[i] ?? 0;
        return {
          ...g,
          hits,
          clips: k ? [] : g.clips,
        };
      });
      return {
        key,
        games: rows,
        seen: 30,
        hits: rows.reduce((sum, g) => sum + g.hits, 0),
        unclear: 0,
      };
    });
    data.evidence.personal = reads;
    if (staff)
      data.evidence.players = [{ id: review.personId, findings: reads }];
    // Rally receives the three most recent ice-time reports. Older
    // reviewed decisions can still open the corresponding game.
    const timed = staff ? games.slice(0, 3) : games;
    data.reviews = timed.map(({ title, id, at }, i) => {
      const r = {
        ...review,
        title,
        gameId: id,
        startsAt: at,
        seconds: review.seconds + i * 7,
        official: i ? null : review.official,
      };
      const plan = filmPlan([r]);
      return { ...r, plan, drill: filmDrill(plan) };
    });
  }
  if (data.plus && archive) {
    data.next = null;
    data.last = null;
    data.reviews = [];
    data.reviewVersions = {};
    data.practice.priorities = [];
    delete data.evidence;
    data.scrimmages = {
      sessions: sessions(staff).map((s, i) =>
        i === 0 && !learning
          ? { ...s, venue: scrimmageSource.venue, rink: scrimmageSource.rink }
          : s,
      ),
      ...(!staff && !learning && { reviewRoster: true }),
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
  if (openIce && data.plus) {
    const played = data.replays?.[0];
    if (played && !staff) {
      played.kind = "scrimmage";
      played.sessionId = "b".repeat(32);
    }
    data.replays?.push({
      id: "game-10000000-0000-4000-8000-000000000002",
      game: "ice-10000000-0000-4000-8000-000000000002",
      kind: "practice",
      opponent: "Stick and Puck, Paper Lake Arena",
      sessionId: "a".repeat(32),
      myNumber: 85,
      myColor: 14,
      startsAt: now - 10800,
      seconds: 3000,
    });
    data.replays?.push({
      id: "game-10000000-0000-4000-8000-000000000007",
      game: "ice-10000000-0000-4000-8000-000000000007",
      kind: "scrimmage",
      opponent: "Drop-in, Blue Lake Arena",
      sessionId: "f".repeat(32),
      going: true,
      startsAt: now - 144000,
      seconds: 4500,
    });
  }
  if (learning && archive) {
    const s = data.scrimmages?.sessions[0];
    assert.ok(s);
    s.study = { plays: 1, highlights: 3 };
    if (!staff) {
      // The roster number differs, one class is missing and another used a spare jersey.
      const earlier = data.scrimmages?.sessions[2];
      const first = data.scrimmages?.sessions[5];
      assert.ok(earlier && first);
      // A scrimmage someone went through: three habits with a clip each.
      const seen = /** @type {const} */ ([
        ["onTime", 40, false],
        ["touch", 145, true],
        ["support", 268, false],
      ]);
      data.evidence = {
        personal: clipped
          ? seen.map(([key, at, matched]) => ({
              key,
              hits: matched ? 3 : 1,
              seen: 4,
              unclear: 0,
              games: [
                {
                  id: `scrimmage-${s.date}`,
                  title: "Scrimmage",
                  session: "scrimmage",
                  at: s.startsAt,
                  hits: matched ? 3 : 1,
                  seen: 4,
                  unclear: 0,
                  clips: [
                    {
                      id: `ice-${key}`,
                      at,
                      angle: "rink",
                      matched,
                      score: 91,
                      replay: { start: at - 4, end: at + 4 },
                    },
                  ],
                },
              ],
            }))
          : [],
        team: [],
        players: [],
        scouts: [],
        matchups: [],
      };
      for (const session of [s, earlier, first]) {
        const number = session === earlier ? 8 : 0;
        const row = session.skaters.find((p) => p.number === number);
        assert.ok(row && data.reviewVersions && data.reviews);
        session.myNumber = number;
        session.myColor = 14;
        const gameId = `scrimmage-${session.date}`;
        data.reviewVersions[gameId] = (
          session === s ? "a" : session === earlier ? "b" : "c"
        ).repeat(24);
        const plan = filmPlan([row]);
        data.reviews.push({
          ...row,
          personId: self.id,
          name: self.name,
          gameId,
          kind: "scrimmage",
          title: "Scrimmage",
          startsAt: session.startsAt,
          official: null,
          plan,
          drill: filmDrill(plan),
        });
      }
    }
    const source = `scrimmage-${s.date}`;
    data.learning = {
      version: "b".repeat(24),
      cards: [
        {
          id: "c".repeat(16),
          source: "highlight",
          kind: "pass",
          title: "Completed pass",
          role: "skater",
          lesson: {
            cue: "Watch for a lane to pass the puck back.",
            check: "Show your blade as the puck arrives.",
            ice: { i: 24, count: 2, net: false, detail: "2s" },
            away: 4,
            awayFocus: "Stay low as you receive.",
          },
          samples: [
            {
              game: source,
              title: "Scrimmage",
              session: "scrimmage",
              startsAt: s.startsAt,
              ...(!staff && { shift: 1 }),
              jump: { kind: "replay", id: source, at: 14, highlight: "pass" },
            },
          ],
        },
        {
          id: "d".repeat(16),
          source: "play",
          title: outlet.title,
          role: "skater",
          lesson: {
            cue: outlet.cue,
            check: outlet.rep,
            ice: {
              i: outlet.drill,
              count: outlet.count,
              net: false,
              detail: "3s",
            },
            away: 4,
            awayFocus: "Hold your hips level.",
          },
          samples: [
            {
              game: source,
              title: "Scrimmage",
              session: "scrimmage",
              startsAt: s.startsAt,
              jump: {
                kind: "replay",
                id: source,
                at: 34,
                start: outlet.start,
                play: 0,
                step: 1,
              },
            },
          ],
        },
      ],
    };
    if (!staff && data.reviews) {
      // The real guide puts dated reports first. These have no replay jump.
      const report = data.reviews[0];
      assert.ok(report);
      const item = catalog[report.drill]?.summary;
      assert.ok(item);
      data.learning.cards.unshift({
        id: "e".repeat(16),
        role: "skater",
        source: "report",
        title: item.title,
        lesson: {
          cue: report.plan.during,
          check: report.plan.measure,
          ice: { i: report.drill, count: 2, net: false, detail: "2s" },
          away: 4,
          awayFocus: report.plan.before,
        },
        samples: [
          {
            game: source,
            title: "Scrimmage",
            startsAt: s.startsAt,
            session: "scrimmage",
            jump: { kind: "report", game: source },
          },
        ],
      });
      if (skating) {
        const play = data.learning.cards.find((c) => c.source === "play");
        const sample = play?.samples[0];
        const read = outlet.steps[1]?.read;
        assert.ok(play && sample && read);
        play.scene = { focus: outlet.focus, read, limit: outlet.limit };
        sample.shift = 1;
        const skater = s.skaters.find((p) => p.number === s.myNumber);
        assert.ok(skater);
        report.number = 85;
        skater.number = 85;
        s.myNumber = 85;
        for (const session of data.scrimmages?.sessions ?? []) {
          if (session.myNumber === undefined) continue;
          session.observations = [
            {
              at: 4,
              kind: "wide",
              read: "Two skaters head up the ice on opposite sides.",
            },
            {
              at: 18.4,
              kind: "draw",
              read: "The near winger turns as the centres leave the circle.",
            },
            {
              at: 150,
              kind: "wall",
              read: "Two skaters meet by the boards beside the bench.",
            },
          ];
          session.positions = [
            {
              number: session.myNumber,
              color: 14,
              shift: 1,
              at: 8.2,
              end: 9.4,
              kind: "close",
              line: Array.from({ length: 7 }, (_, i) => [-110 + 15 * i, 80]),
              peer: Array.from({ length: 7 }, (_, i) => [-90 + 13 * i, 30]),
            },
            {
              number: session.myNumber,
              color: 14,
              shift: 1,
              at: 15.2,
              end: 16.4,
              kind: "outlet",
              line: Array.from({ length: 7 }, (_, i) => [110 + 15 * i, 110]),
              peer: Array.from({ length: 7 }, (_, i) => [230 + 13 * i, 310]),
            },
          ];
          session.routes = [
            {
              number: session.myNumber,
              color: 14,
              shift: 1,
              move: "inside",
              at: 2.2,
              end: 4.4,
              line: Array.from({ length: 12 }, (_, i) => [
                100 + i * 10,
                Math.max(70, 390 - 33 * i),
              ]),
            },
            {
              number: session.myNumber,
              color: 14,
              shift: 1,
              move: "wide",
              at: 5.2,
              end: 7.4,
              line: Array.from({ length: 12 }, (_, i) => [
                210 + i * 12,
                Math.min(370, 70 + 30 * i),
              ]),
            },
          ];
        }
      }
    }
  } else if (learning) filmPractice(data, staff);
  if (staff && learning && !archive) {
    const captain = roster[1];
    assert.ok(captain && captain.id !== self.id);
    data.practice.self = captain;
    Object.assign(server.viewer, { personId: captain.id });
    await page.route(`${origin}/api/gameday/players**`, (route) =>
      route.fulfill({
        json: {
          guildId,
          timeZone: zone,
          csrf: "csrf",
          teams: [team],
          team,
          viewer: server.viewer,
          count: 2,
          groups: [
            {
              kind: "skater",
              position: "C",
              players: [self, captain].map((p) => ({
                personId: p.id,
                name: p.name,
                number: p.number,
                rank: p === captain ? "captain" : "player",
                positions: ["C"],
                suspended: false,
                hasContact: false,
                known: { discord: p.name, league: null, missing: null },
              })),
            },
          ],
        },
      }),
    );
  }
  const cameraGame = {
    id: final.id,
    opponent: final.opponent,
    side: "home",
    startsAt: final.startsAt,
    endsAt: final.endsAt,
    kind: "game",
    rink: "Olympic",
  };
  const cameraId = "new-net-camera";
  const dropIn = {
    id: "b".repeat(32),
    kind: "drop-in",
    venue: "Kraken Community Iceplex",
    surface: "Rink 2",
    startsAt: final.startsAt,
    endsAt: final.endsAt,
  };
  if (starter && !staff) {
    for (const finding of data.evidence?.personal ?? []) {
      const first = finding.games[0];
      if (first)
        Object.assign(first, {
          id: `ice-goalie-${dropIn.id}`,
          title: "Drop-in",
          session: "scrimmage",
        });
    }
    data.reviews = [];
  }
  if (starter) {
    const rinkReplay = data.replays?.[0];
    assert.ok(rinkReplay);
    if (!staff)
      Object.assign(rinkReplay, {
        sessionId: dropIn.id,
        game: "ice-rink",
        kind: "scrimmage",
      });
    for (const finding of data.evidence?.personal ?? []) {
      const [first, second] = finding.games[0]?.clips ?? [];
      if (first && second) {
        first.net = { start: 33.25, end: 37.25 };
        first.matched = second.matched;
        second.matched = true;
      }
    }
  }
  const afterReview = {
    replays: data.replays,
    next: data.next,
    last: data.last,
    evidence: data.evidence,
    reviews: data.reviews,
    reviewVersions: data.reviewVersions,
  };
  if (starter && !staff) {
    delete data.replays;
    data.next = null;
    data.last = null;
    data.reviewVersions = {};
    data.reviews = [];
    delete data.evidence;
    data.practice.priorities = [];
  }
  if (done)
    data.practice.steps = Object.fromEntries(done.map((id) => [id, now - 1]));
  if (focus) data.practice.goals = { [goalie ? "goalie" : "skater"]: focus };
  const base = staff ? "/api/gameday/hone" : "/api/player/hone";
  /** @type {Traffic} */
  const traffic = { clips: [], writes: [], rated: [], reads: 0, replays: [] };
  if (rates && data.plus) ratable(data);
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
      answers: data.draft
        ? people.map((p) => ({
            personId: p.id,
            status: "in",
            timing: "",
            note: "",
            runningLateAt: null,
            by: null,
            at: now,
            version: 0,
          }))
        : [],
      ...(data.draft && {
        draftInsights: data.draft,
        method: "smart",
        rollCall: { by: "Dolo", at: now },
        roster: {
          state: "draft",
          revision: data.draft.revision,
          slots: [
            ...slots.map((s) => ({ ...s, locked: s.slot === "P1L" })),
            {
              slot: "L2C",
              personId: "p7",
              line: 2,
              position: "C",
              locked: false,
            },
            ...["L2W1", "L2W2"].map((slot) => ({
              slot,
              personId: null,
              line: 2,
              position: "W",
              locked: false,
            })),
          ],
        },
      }),
    }),
  ];
  if (!staff)
    await mockPlayer(page, origin, {
      scenario,
      homeTeams: [team],
      meFields: {
        get teams() {
          if (!data.hone || !data.plus) return [team];
          return [
            {
              ...team,
              coachingView: {
                position:
                  data.practice.position ??
                  data.practice.usual ??
                  traffic.usual ??
                  "skater",
                revision: data.practice.revision,
              },
            },
          ];
        },
        gameDay: false,
        ...(data.scrimmages?.reviewRoster && {
          leagueSuggestions: [
            {
              target: "p:l:123456",
              name: "Wu Test",
              numeral: "16",
              teamName: team.name,
              league: "Test League",
              logo: null,
              claimed: false,
              contested: false,
            },
          ],
        }),
      },
    });
  if (clipless) data.replays = [];
  if (underway)
    data.practice.strength = recordStrength(
      data.practice.strength,
      { op: "strength", move: "start", key: "steady-start" },
      data.now,
    );
  // Other API paths fall back to the app harness, which also mocks unknown calls.
  film?.dress(data, saves, alone);
  // The net's camera has the first minute of the first film.
  const reel = behind && data.replays?.[0];
  const about = reel && data.evidence?.personal[0]?.games[0];
  if (about)
    Object.assign(about, {
      id: reel.game,
      at: reel.startsAt,
      clips: [
        {
          id: "first",
          at: 4,
          angle: "goalie",
          matched: true,
          score: 94,
          net: { start: 0, end: 60 },
        },
      ],
    });
  if (sends) sendable(data, staff, sends);
  // Which way the viewer's team shoots: asked until it is answered.
  if (ends) data.filmSides = {};
  // Safari keeps a sent file's bytes from the check, so the page says how many
  // it hands to each request.
  await page.addInitScript(() => {
    const send = window.fetch;
    window.fetch = (input, init) => {
      if (!(init?.body instanceof Blob)) return send(input, init);
      const headers = new Headers(init.headers);
      headers.set("X-Sent-Bytes", String(init.body.size));
      return send(input, { ...init, headers });
    };
  });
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
      // The text belongs to the person, so its read names no team.
      if (pathname === `${base}/privacy`)
        return route.fulfill({ json: honePrivacy });
      if (starter && staff && pathname === `${base}/video`) {
        const meters = { downloads: 0, downloadMinutes: 0, footageMinutes: 0 };
        return route.fulfill({
          json: {
            teamId: team.id,
            games: [cameraGame],
            upload: true,
            colors: teamKits,
            month: "2026-12",
            enabled: true,
            livebarn: false,
            teams: [],
            jobs: [],
            used: meters,
          },
        });
      }
      if (starter && !staff && pathname === `${base}/ice`) {
        assert.equal(searchParams.get("team"), team.id);
        assert.equal(req.method(), "GET");
        return route.fulfill({
          json: {
            teamId: team.id,
            events: [
              {
                ...dropIn,
                id: "a".repeat(32),
                kind: "stick-puck",
                surface: "Rink 1",
                going: true,
                requestable: false,
              },
              {
                ...dropIn,
                going: false,
                requestable: false,
                goalieCamera: "upload",
              },
            ],
          },
        });
      }
      if (starter && pathname === `${base}/goalie`) {
        traffic.camera ??= [];
        const camera = traffic.camera;
        const id = cameraId;
        if (req.method() === "GET") {
          assert.equal(searchParams.get("team"), team.id);
          assert.equal(searchParams.get("session"), staff ? null : dropIn.id);
          assert.equal(searchParams.get("game"), staff ? final.id : null);
          const submitted = camera.includes("finish");
          const reviewed = camera.includes("running");
          if (submitted) camera.push(reviewed ? "reviewed" : "running");
          if (reviewed) Object.assign(data, afterReview);
          return route.fulfill({
            json: {
              teamId: team.id,
              upload: true,
              ...(!staff && { self: self.id }),
              colors: teamKits,
              games: staff ? [cameraGame] : [],
              ...(!staff && { session: dropIn }),
              clips: submitted
                ? [
                    {
                      id,
                      gameId: staff ? final.id : `ice-goalie-${dropIn.id}`,
                      personId: self.id,
                      state: reviewed ? "complete" : "running",
                      reviewed,
                      offset: 33,
                      seconds: 4,
                    },
                  ]
                : [],
            },
          });
        }
        assert.equal(req.method(), "POST");
        assert.equal(req.headers()["x-csrf-token"], data.csrf);
        if (searchParams.has("part")) {
          assert.equal(searchParams.get("team"), team.id);
          assert.equal(searchParams.get("id"), id);
          assert.equal(searchParams.get("part"), "1");
          assert.ok(Number(req.headers()["x-sent-bytes"]) > 1024);
          camera.push("part");
        } else {
          const body = req.postDataJSON();
          assert.equal(body.team, team.id);
          camera.push(body.action);
          if (body.action === "start") {
            assert.equal(body.camera.gameId, staff ? final.id : undefined);
            assert.equal(body.camera.sessionId, staff ? undefined : dropIn.id);
            assert.equal(body.camera.personId, self.id);
            assert.equal(body.camera.number, 35);
            assert.equal(body.camera.offset, 33);
            assert.equal(body.camera.syncMs, 250);
            assert.ok(body.camera.seconds > 0);
            assert.equal(body.camera.expectedSide, "home");
            if (staff)
              assert.equal(
                body.camera.colors.away.primary.toLowerCase(),
                "#ee1010",
              );
            else assert.equal(body.camera.color, 4);
            return route.fulfill({ json: { id, chunk: 1048576 } });
          }
          assert.equal(body.action, "finish");
          assert.equal(body.id, id);
        }
        return route.fulfill({ json: { ok: true } });
      }
      if (pathname === `${base}/rating`) {
        assert.equal(req.method(), "POST");
        assert.equal(req.headers()["x-csrf-token"], data.csrf);
        const body = req.postDataJSON();
        assert.ok(data.rate && body.team === team.id);
        traffic.rated.push(body);
        return route.fulfill({ json: { rating: rated(data.rate, body) } });
      }
      if (req.method() === "POST") {
        assert.equal(pathname, base);
        assert.equal(req.headers()["x-csrf-token"], data.csrf);
        const body = req.postDataJSON();
        if (body.action === "practice")
          data.now = await page.evaluate(() => Math.floor(Date.now() / 1000));
        save(data, body, staff);
        traffic.writes.push(body);
      } else {
        assert.equal(req.method(), "GET");
        assert.equal(searchParams.get("team"), team.id);
        // What is told of a film's paths is of the reading that stands, as on the server.
        if (
          (["figures", "number", "taps"].some(
            (what) => pathname === `${base}/${what}`,
          ) ||
            ["map", "motion", "sightings", "record"].some((what) =>
              searchParams.has(what),
            )) &&
          (searchParams.get("make") ?? undefined) !== traffic.reading
        )
          return route.fulfill({
            status: 409,
            json: { error: "Film changed. Try again." },
          });
        // No film here has counts; hone-figures-check.mjs answers with some.
        if (pathname === `${base}/figures`)
          return route.fulfill({ json: { about: "team", figures: [] } });
        // Nothing was put right; hone-figures-check.mjs answers with changes.
        if (pathname === `${base}/number`) return route.fulfill({ json: [] });
        // No shift is open; hone-taps-check.mjs answers with some.
        if (pathname === `${base}/taps`)
          return route.fulfill({
            status: 404,
            json: { error: "Unavailable." },
          });
        if (pathname === `${base}/replay`)
          return await serveReplay(
            route,
            data,
            traffic.replays,
            film,
            record,
            traffic.reading,
            found ? foundGoals : [],
          );
        // No pictures here: every still falls back to its dark field.
        if (pathname === `${base}/stills`)
          return route.fulfill(
            film
              ? {
                  json: {
                    pictures: film.stills(
                      searchParams.get("ids")?.split(",") ?? [],
                    ),
                  },
                }
              : { status: 200, body: "" },
          );
        if (pathname === `${base}/clip`) {
          const id = searchParams.get("id");
          if (film)
            return route.fulfill({ body: film.net, contentType: "video/mp4" });
          assert.ok(data.plus && id && ["first", "second"].includes(id));
          traffic.clips.push(id);
          return route.fulfill({ path: rink, contentType: "video/webm" });
        }
        if (pathname === `${base}/ice`)
          return route.fulfill({ json: iceCatalog().catalog });
        assert.equal(pathname, base);
        traffic.reads++;
        if (traffic.usual) data.practice.usual = traffic.usual;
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
  if (film) await film.logos(page);
  return traffic;
}
