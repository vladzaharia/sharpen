import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { Temporal } from "@js-temporal/polyfill";
import { serverIcon } from "../browser-media.mjs";
import { creditFixture } from "../credit-checks.mjs";
import { mockAccount } from "../my-sign-in-check.mjs";
import { goalsPayload, withLoss } from "../season-goals-fixture.mjs";

// The seeded member for every Player check: a fixture-mocked API, since the preview signs nobody in.
// Two teams, an upcoming game, a final game, a duty, a sub ask and one ice pick.
/** The rules lookup's fixture rulebook. */
export const RULES = [
  {
    rule_set_id: "set1",
    topic: "penalties",
    key: "three-penalties",
    title: "Three penalties in a game",
    body: "A player with three penalties in one game is ejected and sits the next game.",
    source: "KHL rules p.13",
    group: "league",
    citation: "KHL rules p.13",
    page: 13,
    url: "https://example.com/rules.pdf#page=13",
    leagueDecides: false,
    replaces: "USAH 401(b)",
  },
  {
    rule_set_id: "set1",
    topic: "suspensions",
    key: "late-sub",
    title: "Subs after the roster lock",
    body: "A sub who is not on the roster by the lock may not play unless the league approves.",
    source: "KHL rules p.7",
    group: "league",
    citation: "KHL rules p.7",
    page: 7,
    url: "https://example.com/rules.pdf#page=7",
    leagueDecides: true,
    replaces: null,
  },
  {
    rule_set_id: "set2",
    topic: "equipment",
    key: "equipment",
    title: "Equipment check",
    body: "Helmets and cages are mandatory. Neck guards are strongly advised.",
    source: "USAH 201(a)",
    group: "usah",
    citation: "USAH 201(a)",
    page: null,
    url: "https://example.com/rules.pdf#page=3",
    leagueDecides: false,
    replaces: null,
  },
];

export const guildId = "100000000000000002";
export const zone = "America/Los_Angeles";
const HOUR = 3600;
const DAY = 86400;

/** The one instant every check sees as now (epoch seconds); the runner pins the page clock to it. */
export const PINNED_NOW = Date.parse("2026-12-10T20:00:00Z") / 1000;

export const person = { personId: "p1", name: "Kim Lee", numeral: "19" };
export const teams = [
  { id: "t1", name: "Blue Team" },
  { id: "t2", name: "Purple Team" },
];

/** A duty stays readable as text and its decorative mark scales with that text. */
export async function assertDuty(line, duty, icon) {
  const words = line.getByText(`You’re on ${duty}`, { exact: true });
  await words.waitFor();
  const mark = words.locator(`svg.player-duty-icon.lucide-${icon}`);
  assert.equal(await mark.count(), 1, `Missing mark for ${duty}`);
  assert.equal(await mark.getAttribute("aria-hidden"), "true");
  assert.ok(
    await mark.evaluate((svg) => {
      const size =
        1.25 * parseFloat(getComputedStyle(document.documentElement).fontSize);
      const box = svg.getBoundingClientRect();
      return (
        box.width === size && box.height === size && svg.getBBox().width > 0
      );
    }),
    `Empty or incorrectly sized mark for ${duty}`,
  );
}

const line = (o = {}) => ({
  goalie: false,
  goals: 2,
  assists: 1,
  points: 3,
  pim: 0,
  saves: 0,
  goalsAgainst: 0,
  ...o,
});

export function game(id, now, o = {}) {
  return {
    id,
    teamId: "t1",
    teamName: "Blue Team",
    opponent: "Ice Hogs",
    opponentLogo: null,
    teamLogo: "/team-logos/blue.png",
    teamColor: "#2a6fdb",
    opponentTeamLogo: null,
    opponentColor: null,
    kind: "league",
    startsAt: now + 2 * DAY,
    endsAt: now + 2 * DAY + HOUR,
    timeZone: zone,
    state: "scheduled",
    previousStartsAt: null,
    reconfirm: false,
    rink: "Iceplex Rink 2",
    place: "Iceplex Rink 2",
    mine: {
      status: "in",
      late: false,
      runningLate: null,
      leavesEarly: false,
      note: "",
      away: false,
      version: 1,
    },
    waitlist: null,
    duties: [],
    spot: null,
    clash: false,
    clashWith: null,
    result: null,
    mark: null,
    ...o,
  };
}

const counts = (o = {}) => ({
  skaters: { in: 15, max: 15 },
  goalies: { in: 0, max: 2 },
  waitlist: { skaters: 0, goalies: 0 },
  ...o,
});

/** Two games an hour apart, both answered In: tonight's and the one after it. */
const CLASH = {
  other: {
    id: "g-after",
    name: "Purple Team vs Wolves",
    out: "Out vs Wolves",
  },
  tonight: {
    id: "g-hero",
    name: "Blue Team vs Ice Hogs",
    out: "Out vs Ice Hogs",
  },
};
const clashing = (stage) => stage === "clash" || stage === "clash-one";

/** Every hero stage, built from the one clock. */
export function hero(scenario, now) {
  // The same evening with one thing about it: a second game, or a full team.
  const stage =
    clashing(scenario) || scenario === "waitlist" ? "day" : scenario;
  const at = {
    far: now + 9 * DAY,
    week: now + 2 * DAY,
    day: now + 3 * HOUR + 45 * 60,
    started: now - 20 * 60,
    final: now - 20 * HOUR,
  }[stage];
  const base = {
    startsAt: at,
    endsAt: at + HOUR,
  };
  if (stage === "final")
    return {
      stage,
      game: game("g-final", now, {
        ...base,
        state: "final",
        result: {
          score: "Won 5–3",
          unofficial: false,
          goalsFor: 5,
          goalsAgainst: 3,
          mvp: "Sam Ortiz",
        },
        myLine: line(),
      }),
      counts: null,
      lockerRoom: null,
      jersey: null,
      until: now + 4 * HOUR,
    };
  return {
    stage,
    game: game("g-hero", now, {
      ...base,
      state: stage === "started" ? "started" : "scheduled",
      mine:
        stage === "far"
          ? null
          : {
              status: "in",
              late: false,
              runningLate: null,
              leavesEarly: false,
              note: "",
              away: false,
              version: 1,
            },
      waitlist: scenario === "waitlist" ? { place: 2, seat: "skater" } : null,
      clash: clashing(scenario),
      clashWith: clashing(scenario)
        ? { ...CLASH.other, startsAt: at + HOUR }
        : null,
      spot:
        scenario !== "waitlist" && (stage === "day" || stage === "started")
          ? "Line 2, left wing"
          : null,
      opponentTeamLogo: "/team-logos/hogs.png",
      opponentColor: "#d6541f",
      duties: stage === "day" ? ["beer"] : [],
      dutyCount: stage === "day" ? { covered: 2, total: 2 } : null,
    }),
    counts:
      stage === "far"
        ? null
        : counts(
            scenario === "waitlist" && { waitlist: { skaters: 2, goalies: 0 } },
          ),
    lockerRoom: stage === "day" || stage === "started" ? "Locker room 3" : null,
    jersey: stage === "day" || stage === "started" ? "dark" : null,
    until: null,
    lineup:
      scenario !== "waitlist" && (stage === "day" || stage === "started")
        ? {
            slot: "L2W1",
            label: "L2",
            mates: [
              { personId: "p3", name: "Jo Park", numeral: "7", position: "C" },
              {
                personId: "p4",
                name: "Alex Wu",
                numeral: "22",
                position: "RW",
              },
            ],
            goalie: { personId: "p6", name: "Remy Boucher", numeral: "31" },
          }
        : null,
  };
}

export const iceSession = (now, o = {}) => ({
  key: "ice-1",
  kind: "drop-in",
  kindName: "Drop-in",
  title: "Friday drop in",
  rinkId: "r1",
  rinkName: "Iceplex",
  monday: "2026-12-07",
  startsAt: now + 3 * DAY,
  endsAt: now + 3 * DAY + HOUR,
  wentUntil: (o.startsAt ?? now + 3 * DAY) + 7 * DAY,
  surface: null,
  name: "Rink 1",
  group: null,
  spots: null,
  goingCount: 6,
  goingSkaters: 5,
  goingGoalies: 1,
  mine: false,
  as: null,
  state: "open",
  canGo: true,
  goingAs: ["skater", "goalie"],
  defaultAs: "skater",
  ...o,
});

const OPPONENTS = ["Wolves", "Owls", "Hawks", "Bears", "Stars", "Ice Hogs"];

/**
 * The schedule for any asked range, made from the calendar so every month has the same pattern:
 * a game on days 1, 5, 9 and so on (the 21st is cancelled), a team dinner on days 2, 11 and 20,
 * a Drop-in on Wednesdays and Fridays and a Stick and Puck on Saturdays, only up to what each arena has published.
 * `today` is the plain date the page treats as today.
 */
/** Four team events: one open to answer, one answered, one ended, one cancelled. `answers` overlays what the person has answered. */
export function eventFixtures(startsAt, answers = {}) {
  const make = (id, title, extra) => {
    const answer = answers[id] ?? extra.myAnswer;
    const counts = { ...extra.counts };
    if (answers[id] && answers[id] !== extra.myAnswer) {
      if (extra.myAnswer) counts[extra.myAnswer] -= 1;
      counts[answers[id]] += 1;
    }
    return {
      id,
      teamId: "t1",
      teamName: "Blue Team",
      myAnswerVersion: answer ? 0 : null,
      title,
      startsAt: startsAt[id],
      endsAt: startsAt[id] + HOUR,
      place: "Hockey Pub",
      note: "",
      cancelled: false,
      canAnswer: true,
      ...extra,
      myAnswer: answer,
      counts,
    };
  };
  return [
    make("ev-open", "Team dinner", {
      myAnswer: null,
      counts: { in: 0, maybe: 0, out: 0 },
    }),
    make("ev-answered", "Skills night", {
      myAnswer: "in",
      counts: { in: 6, maybe: 2, out: 0 },
    }),
    make("ev-ended", "Film review", {
      myAnswer: "maybe",
      canAnswer: false,
      counts: { in: 4, maybe: 1, out: 1 },
    }),
    make("ev-cancelled", "Pond hockey", {
      myAnswer: null,
      canAnswer: false,
      cancelled: true,
      counts: { in: 0, maybe: 0, out: 0 },
    }),
  ];
}

export function schedulePayload({
  from,
  to,
  types,
  arenas,
  today,
  ice = true,
  regions = false,
  sharpening = false,
  waitlistSeat = "skater",
  events = false,
  eventAnswers = {},
  now,
}) {
  const start = Temporal.PlainDate.from(from ?? today);
  const end = Temporal.PlainDate.from(to ?? start.add({ days: 13 }));
  const kraken = Temporal.PlainDate.from(today).add({ days: 10 });
  const iceplex = Temporal.PlainDate.from(today).add({ days: 40 });
  const rinks = [
    {
      rinkId: "r1",
      name: "Kraken",
      through: kraken,
      urls: {
        "stick-puck": "https://kraken.example/stick",
        "drop-in": "https://kraken.example/drop",
      },
    },
    {
      rinkId: "r2",
      name: "Iceplex",
      through: iceplex,
      urls: {
        "stick-puck": "https://iceplex.example/stick",
        "drop-in": "https://iceplex.example/drop",
      },
    },
  ];
  if (regions) {
    // Two regions listed South first, and one arena that has none.
    rinks[0].region = "north";
    rinks[1].region = "south";
    rinks.push({
      rinkId: "r3",
      name: "Glacier",
      through: iceplex,
      urls: {
        "stick-puck": "https://glacier.example/stick",
      },
    });
  }
  const at = (date, time) =>
    date.toZonedDateTime({ timeZone: zone, plainTime: time })
      .epochMilliseconds / 1000;
  const ask = types ? types.split(",") : null;
  const rinkFilter = arenas ? arenas.split(",") : null;
  const items = [];
  for (
    let date = start;
    Temporal.PlainDate.compare(date, end) <= 0;
    date = date.add({ days: 1 })
  ) {
    const past =
      Temporal.PlainDate.compare(date, Temporal.PlainDate.from(today)) < 0;
    const startsAt = at(date, "19:15");
    if (date.day % 4 === 1 && (!ask || ask.includes("game"))) {
      const opponent = OPPONENTS[date.day % OPPONENTS.length];
      const cancelled = date.day === 21;
      items.push({
        type: "game",
        startsAt,
        game: game(`g-${date}`, startsAt, {
          opponent,
          startsAt,
          endsAt: startsAt + HOUR,
          state: cancelled ? "cancelled" : past ? "final" : "scheduled",
          result:
            past && !cancelled
              ? {
                  score: "Won 5–3",
                  unofficial: false,
                  goalsFor: 5,
                  goalsAgainst: 3,
                  mvp: null,
                }
              : null,
          mine:
            past || cancelled
              ? null
              : date.day % 3 === 0
                ? null
                : {
                    status: date.day % 3 === 1 ? "in" : "maybe",
                    late: false,
                    runningLate: null,
                    leavesEarly: false,
                    note: "",
                    away: false,
                    version: 1,
                  },
          waitlist: date.day === 13 ? { place: 2, seat: waitlistSeat } : null,
        }),
      });
    }
    const eventDay = ["ev-open", "ev-answered", "ev-ended", "ev-cancelled"][
      date.day - 11
    ];
    if (events && eventDay && (!ask || ask.includes("event"))) {
      const event = eventFixtures(
        Object.fromEntries(
          ["ev-open", "ev-answered", "ev-ended", "ev-cancelled"].map((id) => [
            id,
            at(date, "18:30"),
          ]),
        ),
        eventAnswers,
      ).find((one) => one.id === eventDay);
      items.push({ type: "event", startsAt: event.startsAt, event });
    }
    if (
      !events &&
      [2, 11, 20].includes(date.day) &&
      (!ask || ask.includes("event"))
    )
      items.push({
        type: "event",
        startsAt: at(date, "18:30"),
        event: {
          id: `e-${date}`,
          teamId: "t1",
          teamName: "Blue Team",
          myAnswerVersion: null,
          title: "Team dinner",
          startsAt: at(date, "18:30"),
          endsAt: at(date, "20:00"),
          place: "Hockey Pub",
          note: "",
          cancelled: false,
          myAnswer: null,
          canAnswer: false,
          counts: { in: 0, maybe: 0, out: 0 },
        },
      });
    if (!ice) continue;
    for (const rink of rinks) {
      if (Temporal.PlainDate.compare(date, rink.through) > 0) continue;
      if (rinkFilter && !rinkFilter.includes(rink.rinkId)) continue;
      const slots = [];
      if (rink.rinkId === "r1" && date.dayOfWeek === 3)
        slots.push(["drop-in", "12:00"]);
      if (rink.rinkId === "r1" && date.dayOfWeek === 6)
        slots.push(["stick-puck", "07:00"]);
      if (rink.rinkId === "r2" && date.dayOfWeek === 5)
        slots.push(["drop-in", "21:00"]);
      for (const [kind, time] of slots) {
        if (ask && !ask.includes(kind)) continue;
        const full = rink.rinkId === "r2";
        items.push({
          type: "ice",
          startsAt: at(date, time),
          session: iceSession(at(date, time), {
            key: `${kind}-${date}`,
            kind,
            kindName: kind === "drop-in" ? "Drop-in" : "Stick and Puck",
            title: `${kind === "drop-in" ? "Drop-in" : "Stick and Puck"} · ${rink.name}`,
            rinkId: rink.rinkId,
            rinkName: rink.name,
            monday: date.subtract({ days: date.dayOfWeek - 1 }).toString(),
            startsAt: at(date, time),
            endsAt: at(date, time) + HOUR,
            name: null,
            goingCount: full ? 20 : 9,
            state: full ? "full" : "open",
            goingAs: kind === "drop-in" ? ["skater", "goalie"] : ["skater"],
          }),
        });
      }
    }
  }
  // Player app profile fields: my own reservation, two days after today.
  if (sharpening && (!ask || ask.includes("sharpening"))) {
    const when = at(Temporal.PlainDate.from(today).add({ days: 2 }), "20:00");
    if (when >= at(start, "00:00") && when < at(end.add({ days: 1 }), "00:00"))
      items.push({
        type: "sharpening",
        startsAt: when,
        sessionId: "sh1",
        description: "Thursday night",
        slot: 2,
        hollow: "1/2 inch",
      });
  }
  items.sort((a, b) => a.startsAt - b.startsAt);
  const count = (rinkId) =>
    items.filter((i) => i.type === "ice" && i.session.rinkId === rinkId).length;
  return {
    from: start.toString(),
    to: end.toString(),
    teams: !ask || ask.includes("game") || ask.includes("event") ? teams : [],
    items,
    arenas: ice
      ? rinks.map((rink) => ({
          rinkId: rink.rinkId,
          name: rink.name,
          ...(rink.region ? { region: rink.region } : {}),
          count: count(rink.rinkId),
          knownThrough: rink.through.toString(),
          urls: rink.urls,
        }))
      : [],
    regions:
      ice && regions
        ? [
            { id: "south", name: "South Sound" },
            { id: "north", name: "North Sound" },
          ]
        : [],
    iceTimeZone: ice ? zone : null,
    timeZone: zone,
    ...(now === undefined ? {} : { now }),
    gameDay: false,
  };
}

/** The personal read carries no names or IDs of people going to a session. */
export function calendarIcePayload({
  openSkaters = false,
  now = PINNED_NOW,
  picks = {},
  empty = false,
  ...options
} = {}) {
  const today =
    options.today ??
    Temporal.Instant.fromEpochMilliseconds(now * 1000)
      .toZonedDateTimeISO(zone)
      .toPlainDate()
      .toString();
  const read = schedulePayload({
    ...options,
    today,
    now,
    types: "stick-puck,drop-in",
  });
  const first = Temporal.PlainDate.from(read.from);
  const weeks = [];
  for (
    let date = first.subtract({ days: first.dayOfWeek - 1 });
    date.toString() <= read.to;
    date = date.add({ weeks: 1 })
  )
    weeks.push(date);
  const types = read.iceTimeZone ? ["stick-puck", "drop-in"] : [];
  const sessions = empty
    ? []
    : read.items
        .filter((item) => item.type === "ice")
        .map(({ session }) => {
          const { kind, key, startsAt } = session;
          const skatersFull = !openSkaters && session.state === "full";
          const as = picks[key];
          const mine = !!as;
          const goingCount = session.goingCount + Number(mine);
          const goingGoalies =
            kind === "drop-in" ? Number(as === "goalie") + 1 : 0;
          return {
            ...session,
            mine,
            as: mine && kind === "drop-in" ? as : null,
            goingCount,
            goingGoalies,
            goingSkaters: goingCount - goingGoalies,
            spots: skatersFull ? "Skaters full · 1 goalie spot left" : null,
            canGo: startsAt > now,
            state: startsAt > now ? (skatersFull ? "full" : "open") : "started",
            goingAs:
              kind === "drop-in" && startsAt > now
                ? skatersFull
                  ? ["goalie"]
                  : ["skater", "goalie"]
                : [],
          };
        });
  return {
    from: read.from,
    to: read.to,
    timeZone: read.timeZone,
    now,
    areaName: types.length ? "Seattle" : null,
    iceTimeZone: read.iceTimeZone,
    status: types.length ? "available" : "off",
    regions: read.regions,
    sessions,
    types,
    arenas: read.arenas.map(({ rinkId, name, region, urls, knownThrough }) => ({
      rinkId,
      name,
      region,
      listings: types
        .filter((kind) => urls[kind])
        .map((kind) => ({
          kind,
          url: urls[kind],
          weeks: weeks.map((date) => ({
            monday: date.toString(),
            through: [knownThrough, date.add({ days: 6 }).toString()].sort()[0],
            stale: false,
          })),
        })),
    })),
  };
}

export function homePayload(
  stage,
  now,
  events = false,
  eventAnswers = {},
  picks = {},
) {
  const heroGame =
    stage === "quiet" || stage === "quiet-ice" ? null : hero(stage, now);
  const askGame = game("g-ask", now, {
    teamId: "t2",
    teamName: "Purple Team",
    opponent: "Wolves",
    jersey: "light",
    startsAt: now + 3 * DAY,
    endsAt: now + 3 * DAY + HOUR,
    mine: null,
  });
  const moved = game("g-moved", now, {
    startsAt: now + 4 * DAY + 2 * HOUR,
    endsAt: now + 4 * DAY + 3 * HOUR,
    previousStartsAt: now + 4 * DAY,
    reconfirm: true,
    opponent: "Hawks",
  });
  const unanswered = game("g-open", now, {
    startsAt: now + 5 * DAY,
    endsAt: now + 5 * DAY + HOUR,
    opponent: "Bears",
    mine: null,
  });
  const last = game("g-last", now, {
    startsAt: now - 6 * DAY,
    endsAt: now - 6 * DAY + HOUR,
    state: "final",
    opponent: "Falcons",
    result: {
      score: "Won 5–3",
      unofficial: false,
      goalsFor: 5,
      goalsAgainst: 3,
      mvp: null,
    },
    myLine: line(),
  });
  return {
    hero: heroGame,
    stream: (stage === "quiet-ice"
      ? (items) => items.filter((item) => item.kind === "ice")
      : (items) => items)([
      ...(stage === "clash"
        ? [
            {
              kind: "game",
              actBy: null,
              game: game("g-after", now, {
                teamId: "t2",
                teamName: "Purple Team",
                teamLogo: null,
                teamColor: "#6b3fa0",
                opponent: "Wolves",
                startsAt: heroGame.game.startsAt + HOUR,
                endsAt: heroGame.game.startsAt + 2 * HOUR,
                rink: "Iceplex Rink 1",
                place: "Iceplex Rink 1",
                clash: true,
                clashWith: {
                  ...CLASH.tonight,
                  startsAt: heroGame.game.startsAt,
                },
              }),
            },
          ]
        : []),
      {
        kind: "ask",
        actBy: now + 12 * HOUR,
        ask: {
          askId: "ask-1",
          game: askGame,
          seat: "skater",
          position: "Defense",
          until: now + 12 * HOUR,
          closesAt: askGame.startsAt - 1800,
          turnEnded: false,
          asker: "Vic",
          counts: {
            skaters: { in: 11, max: 15 },
            goalies: { in: 1, max: 1 },
            waitlist: { skaters: 0, goalies: 0 },
          },
        },
      },
      { kind: "time-changed", actBy: now + 20 * HOUR, game: moved },
      { kind: "unanswered", actBy: now + 24 * HOUR, game: unanswered },
      {
        kind: "ice",
        actBy: null,
        startsAt: now + 3 * DAY,
        session: iceSession(now, {
          mine: true,
          as: picks["ice-1"] ?? "goalie",
          source: {
            url: "https://iceplex.example/drop",
            areaName: "Seattle",
            timeZone: zone,
          },
        }),
      },
      ...(events
        ? eventFixtures(
            {
              "ev-open": now + 2 * DAY + HOUR,
              "ev-answered": now + 2 * DAY + 3 * HOUR,
              "ev-ended": now + 6 * DAY,
              "ev-cancelled": now + 6 * DAY + HOUR,
            },
            eventAnswers,
          ).map((event) => ({
            kind: "event",
            actBy: null,
            startsAt: event.startsAt,
            event,
          }))
        : []),
    ]).filter(
      (item) => item.kind !== "ice" || picks[item.session.key] !== null,
    ),
    lastGame: heroGame?.stage === "final" ? null : last,
    sharpening:
      stage === "quiet-ice"
        ? []
        : [
            {
              sessionId: "s1",
              gameId: "g-hero",
              description: "Before puck drop",
              // An hour before puck drop of the game beside it.
              startsAt: (heroGame?.game.startsAt ?? now + 2 * DAY) - HOUR,
              free: 2,
              hollow: null,
              expiresAt: now + DAY,
            },
          ],
    teams,
    timeZone: zone,
    now,
    gameDay: true,
  };
}

export const seasons = [
  { id: "s2", name: "Winter 2026" },
  { id: "s1", name: "Fall 2026" },
];

export function gamesPayload(segment, now, team, season) {
  const all = [
    game("u1", now, {
      startsAt: now + DAY,
      endsAt: now + DAY + HOUR,
      duties: ["beer"],
    }),
    game("u2", now, {
      teamId: "t2",
      teamName: "Purple Team",
      opponent: "Wolves",
      startsAt: now + 2 * DAY,
      endsAt: now + 2 * DAY + HOUR,
      mine: {
        status: "in",
        late: false,
        runningLate: null,
        leavesEarly: false,
        note: "",
        away: false,
        version: 3,
      },
      waitlist: { place: 2, seat: "skater" },
    }),
    game("u3", now, {
      opponent: "Hawks",
      startsAt: now + 3 * DAY + 2 * HOUR,
      endsAt: now + 3 * DAY + 3 * HOUR,
      previousStartsAt: now + 3 * DAY,
      reconfirm: true,
    }),
    game("u4", now, {
      opponent: "Bears",
      startsAt: now + 4 * DAY,
      endsAt: now + 4 * DAY + HOUR,
      mine: null,
    }),
    game("u5", now, {
      opponent: "Owls",
      startsAt: now + 40 * DAY,
      endsAt: now + 40 * DAY + HOUR,
    }),
    game("u6", now, {
      opponent: "Stars",
      startsAt: now + 47 * DAY,
      endsAt: now + 47 * DAY + HOUR,
      state: "cancelled",
    }),
  ];
  const results = [
    game("r1", now, {
      startsAt: now - 3 * DAY,
      endsAt: now - 3 * DAY + HOUR,
      state: "final",
      result: {
        score: "Won 5–3",
        unofficial: false,
        goalsFor: 5,
        goalsAgainst: 3,
        mvp: null,
      },
      myLine: line({ goals: 1, assists: 2, points: 3 }),
    }),
    game("r2", now, {
      teamId: "t2",
      teamName: "Purple Team",
      opponent: "Wolves",
      startsAt: now - 10 * DAY,
      endsAt: now - 10 * DAY + HOUR,
      state: "final",
      result: {
        score: "Lost 2–4",
        unofficial: false,
        goalsFor: 2,
        goalsAgainst: 4,
        mvp: null,
      },
      opponentTeamLogo: "/team-logos/wolves.png",
      myLine: line({ goals: 0, assists: 0, points: 0 }),
    }),
    game("r3", now, {
      opponent: "Hawks",
      startsAt: now - 17 * DAY,
      endsAt: now - 17 * DAY + HOUR,
      state: "final",
      mark: "No-show",
      result: {
        score: "Won 4–1",
        unofficial: false,
        goalsFor: 4,
        goalsAgainst: 1,
        mvp: null,
      },
    }),
    game("r4", now, {
      opponent: "Eagles",
      startsAt: now - 24 * DAY,
      endsAt: now - 24 * DAY + HOUR,
      state: "final",
      result: {
        score: "Won 3–0",
        unofficial: false,
        goalsFor: 3,
        goalsAgainst: 0,
        mvp: null,
      },
      myLine: line({
        goalie: true,
        goals: 0,
        assists: 0,
        points: 0,
        saves: 24,
      }),
    }),
  ];
  const skaters = [
    ["p2", "Sam Ortiz", 12, 9, 4],
    ["p1", "Kim Lee", 12, 7, 6],
    ["p3", "Jo Park", 11, 5, 8],
    ["p4", "Alex Wu", 12, 4, 6],
    ["p5", "Riley Fox", 10, 4, 3],
    ["p7", "Max Hill", 12, 2, 5],
    ["p8", "Dana Cruz", 9, 1, 2],
  ].map(([personId, name, games, goals, assists], index) => ({
    personId,
    name,
    games,
    goals,
    assists,
    points: goals + assists,
    numeral: String(10 + index * 3),
    mine: personId === "p1",
  }));
  const rows = (
    segment === "results" ? results : segment === "upcoming" ? all : []
  ).filter((row) => !team || row.teamId === team);
  return {
    segment,
    teams,
    timeZone: zone,
    seasons,
    season: season ?? seasons[0].id,
    games: rows,
    now,
    skip: rows
      .filter((row) => row.state === "scheduled")
      .map(({ id, teamId, teamName, opponent, timeZone, startsAt, mine }) => ({
        id,
        teamId,
        teamName,
        opponent,
        timeZone,
        startsAt,
        version: mine?.version ?? null,
        away: false,
        published: id === "u1",
      })),
    divider: segment === "upcoming" ? now + 30 * DAY : null,
    leaders:
      segment === "leaders"
        ? {
            teamId: team ?? "t1",
            points: skaters,
            goalies: [
              {
                personId: "p6",
                name: "Remy Boucher",
                games: 10,
                saves: 220,
                savePct: ".912",
                numeral: "31",
                shutouts: 2,
              },
            ],
          }
        : null,
    gameDay: true,
  };
}

/** The register form's saved values and choices, as the `me` read carries them. */
export const registration = {
  memberships: [],
  name: "Kim Lee",
  number: "19",
  teamId: "t1",
  customTeam: "",
  hollow: "radius-1_2",
  teams,
  hollows: [
    { id: "radius-1_2", label: "1/2″" },
    { id: "radius-5_8", label: "5/8″" },
    { id: "radius-3_4", label: "3/4″" },
  ],
};

export function mePayload() {
  return {
    registered: true,
    registration,
    ...person,
    kind: "skater",
    positions: [],
    leagueSuggestions: [],
    accessAsks: [],
    teams,
    stats: [],
    lastGames: [],
    dutyOptIns: [],
    gameDay: true,
  };
}

/** Player app profile fields: the `me` read with the saved phone, prefs, next game, roles and scored last games. `o` overrides any field. */
export function meFields(now, o = {}) {
  const day = (n) => now - n * DAY;
  const last = (id, n, opponent, score, result, extra = {}) => ({
    gameId: id,
    teamId: "t1",
    startsAt: day(n),
    opponent,
    goalie: false,
    goals: 1,
    assists: 1,
    points: 2,
    saves: 0,
    goalsAgainst: 0,
    score,
    result,
    opponentLogo: null,
    ...extra,
  });
  return {
    ...mePayload(),
    phone: "+12065550142",
    prefs: {
      subRequests: "any",
      subPositions: ["C", "D"],
      reminders: "gameday",
    },
    nextGame: game("g-next", now, { opponent: "Hawks" }),
    timeZone: zone,
    teams: [
      {
        ...teams[0],
        logo: "/team-logos/blue.png",
        role: "captain",
        numeral: "19",
      },
      { ...teams[1], logo: null, role: null, numeral: "19" },
    ],
    lastGames: [
      last("lg1", 3, "Wolves", "Won 5–3", "won"),
      last("lg2", 10, "Owls", "Lost 1–2", "lost", {
        points: 0,
        assists: 0,
        goals: 0,
      }),
      last("lg3", 17, "Bears", "Tied 2–2", "tied"),
    ],
    ...o,
  };
}

/** The Sharpening read: a registered player with one booked slot, three sessions, a request and history. `o` overrides any field. */
export function sharpeningPayload(now, o = {}) {
  const DAY = 86400;
  const label = (id) => hollows.find((h) => h.id === id)?.label ?? id;
  const hollows = [
    { id: "radius-7_16", label: '7/16"', available: true },
    { id: "radius-1_2", label: '1/2"', available: true },
    { id: "radius-5_8", label: '5/8"', available: true },
    { id: "radius-3_4", label: '3/4"', available: false },
    { id: "fire-3_8", label: 'FIRE 3/8"', available: false },
  ];
  return {
    viewer: { discordId: "200000000000000001" },
    registered: true,
    saved: { id: "radius-5_8", label: label("radius-5_8") },
    current: { id: "radius-7_16", label: label("radius-7_16") },
    hollows,
    sessions: [
      {
        id: "s-game",
        description: "Before puck drop",
        startsAt: now + 3 * DAY,
        endsAt: now + 3 * DAY + 3600,
        channelId: "c1",
        capacity: 6,
        free: 3,
        full: false,
        closed: false,
        opensAt: null,
        mine: false,
        game: {
          id: "g1",
          teamId: "t1",
          teamName: "Blue Team",
          opponent: "Wolves",
          teamLogo: "/team-logos/blue.png",
          opponentLogo: null,
          name: "Blue Team vs Wolves",
        },
      },
      {
        id: "s-open",
        description: "Open skate",
        startsAt: now + 4 * DAY,
        endsAt: now + 4 * DAY + 3600,
        channelId: "c1",
        capacity: 6,
        free: 1,
        full: false,
        closed: false,
        opensAt: null,
        mine: false,
        game: null,
      },
      {
        id: "s-full",
        description: "Practice",
        startsAt: now + 5 * DAY,
        endsAt: now + 5 * DAY + 3600,
        channelId: "c1",
        capacity: 6,
        free: 0,
        full: true,
        closed: false,
        opensAt: null,
        mine: false,
        game: null,
      },
      {
        id: "s-closed",
        description: "Thursday",
        startsAt: now + 3600,
        endsAt: now + 7200,
        channelId: "c1",
        capacity: 6,
        free: 2,
        full: false,
        closed: true,
        opensAt: null,
        mine: false,
        game: null,
      },
      {
        id: "s-mine",
        description: "Friday",
        startsAt: now + 6 * DAY,
        endsAt: now + 6 * DAY + 3600,
        channelId: "c1",
        capacity: 6,
        free: 2,
        full: false,
        closed: false,
        opensAt: null,
        mine: true,
        game: null,
      },
    ],
    reservations: [
      {
        sessionId: "s-mine",
        description: "Friday",
        startsAt: now + 6 * DAY,
        slot: 3,
        at: now + 6 * DAY + 600,
        hollowId: "radius-5_8",
        hollow: label("radius-5_8"),
        change: true,
        canChange: true,
        canCancel: true,
      },
    ],
    requests: [
      {
        hollowId: "fire-3_8",
        hollow: label("fire-3_8"),
        note: "For outdoor ice",
        createdAt: now - 8 * DAY,
      },
    ],
    history: [
      {
        sessionId: "s-old",
        description: "Tuesday",
        at: now - 7 * DAY,
        hollowId: "radius-5_8",
        hollow: label("radius-5_8"),
        outcome: "sharpened",
        passes: 2,
      },
      {
        sessionId: "manual:1",
        description: "Walk-in",
        at: now - 14 * DAY,
        hollowId: "radius-1_2",
        hollow: label("radius-1_2"),
        outcome: "sharpened",
        passes: null,
      },
      {
        sessionId: "s-skip",
        description: "Tuesday",
        at: now - 20 * DAY,
        hollowId: "radius-1_2",
        hollow: label("radius-1_2"),
        outcome: "not-sharpened",
        passes: null,
      },
    ],
    timeZone: zone,
    now,
    ...o,
  };
}

/** Answers the sharpening writes against `state.sharpening`, so the next read shows the change. Returns a result, or null for any other action. */
function sharpeningWrite(state, body) {
  const s = state.sharpening;
  if (!s) return null;
  const label = (id) => s.hollows.find((h) => h.id === id)?.label ?? id;
  if (body.action === "reserve") {
    const session = s.sessions.find((x) => x.id === body.sessionId);
    s.reservations = s.reservations.filter(
      (r) => r.sessionId !== body.sessionId,
    );
    const at = session?.startsAt ?? s.now;
    s.reservations.push({
      sessionId: body.sessionId,
      description: session?.description ?? "",
      startsAt: at,
      slot: 1,
      at,
      hollowId: body.hollow,
      hollow: label(body.hollow),
      change: Boolean(body.changeConfirmed),
      canChange: true,
      canCancel: true,
    });
    if (session && !session.mine) {
      session.mine = true;
      session.free -= 1;
    }
    return {
      reserved: { sessionId: body.sessionId, slot: 1, hollow: body.hollow, at },
    };
  }
  if (body.action === "cancel-reservation") {
    const row = s.reservations.find((r) => r.sessionId === body.sessionId);
    s.reservations = s.reservations.filter((r) => r !== row);
    const session = s.sessions.find((x) => x.id === body.sessionId);
    if (session) {
      session.mine = false;
      session.free += 1;
    }
    return { cancelled: { sessionId: body.sessionId, slot: row?.slot ?? 1 } };
  }
  if (body.action === "request-hollow") {
    s.requests.push({
      hollowId: body.hollow,
      hollow: label(body.hollow),
      note: body.note ?? "",
      createdAt: s.now,
    });
    return { requested: { hollow: body.hollow } };
  }
  if (body.action === "withdraw-request") {
    s.requests = s.requests.filter((r) => r.hollowId !== body.hollow);
    return { withdrawn: { hollow: body.hollow } };
  }
  return null;
}

/** Shows how late I said I am running: every game I said it for has my late state on its answer. */
export function lateShown(state, value) {
  if (!state.late || Object.keys(state.late).length === 0) return value;
  if (Array.isArray(value)) return value.map((one) => lateShown(state, one));
  if (value && typeof value === "object") {
    const next = Object.fromEntries(
      Object.entries(value).map(([key, one]) => [key, lateShown(state, one)]),
    );
    const late = state.late[next.id];
    if (late && next.mine && typeof next.mine === "object")
      return { ...next, mine: { ...next.mine, late: true, runningLate: late } };
    return next;
  }
  return value;
}

/** Shows the answers written so far: an answered game has my answer and no pending time change. */
function answered(state, value) {
  if (!state.answers) return value;
  if (Array.isArray(value)) return value.map((one) => answered(state, one));
  if (value && typeof value === "object") {
    const next = Object.fromEntries(
      Object.entries(value).map(([key, one]) => [key, answered(state, one)]),
    );
    const status = state.answers[next.id];
    if (status && "reconfirm" in next)
      return {
        ...next,
        reconfirm: false,
        mine: {
          status,
          late: false,
          runningLate: null,
          leavesEarly: false,
          note: "",
          away: false,
          version: 2,
        },
      };
    return next;
  }
  return value;
}

/**
 * Mocks every API call a Player page makes. `state.scenario` picks the Home hero, and `state.refuse` makes the next write answer with a refusal:
 * "changed" (answers moved), "confirm" (drop out of the lineup) or "fail".
 */
export async function mockPlayer(page, origin, initial = {}) {
  const state = {
    scenario: "day",
    now: PINNED_NOW,
    actions: [],
    refuse: null,
    gamesFail: false,
    reads: [],
    empty: false,
    slow: 0,
    gamesRequests: [],
    eventAnswers: {},
    icePicks: {},
    ...initial,
  };
  // Every team carries a logo of its own, so the home team's is never shown for another.
  for (const [team, crest] of [
    ["blue", "ice-owls"],
    ["wolves", "wolves"],
    ["hogs", "northshore"],
  ])
    await page.route(`${origin}/team-logos/${team}.png`, (route) =>
      route.fulfill({
        path: fileURLToPath(
          new URL(
            `../../test/fixtures/media/crest-${crest}.png`,
            import.meta.url,
          ),
        ),
      }),
    );
  await page.route(`${origin}/api/**`, async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const base = { csrf: state.csrf ?? "csrf", guildId };
    if (path === "/api/servers" || path === "/api/profile-servers")
      return route.fulfill({
        json: {
          servers:
            path === "/api/servers"
              ? []
              : [{ id: guildId, name: "Ice Owls", icon: serverIcon }],
        },
      });
    if (path === "/api/profile")
      return route.fulfill({
        json: {
          ...base,
          operator: false,
          settings: false,
          administrator: false,
          manager: false,
          scheduler: false,
          player: state.player,
          enabledModules: state.enabledModules ?? [
            "team",
            "sharpening",
            "stick-puck",
          ],
          timeZone: zone,
          server: { id: guildId, name: "Ice Owls", icon: serverIcon },
          profile: {
            discord_id: "200000000000000001",
            name: "Kim",
            display_name: "Kim",
            person: {
              id: "p1",
              name: "Kim",
              number: "19",
              team_override: null,
            },
            team: null,
            registered_at: PINNED_NOW,
            current_hollow: null,
            preferred_hollow: null,
            avatar: null,
            reservations: [],
            history: [],
            used_hollows: [],
            ...state.profileExtra,
          },
          equipment: { epoch: 0, cyclesPerBlade: 6 },
          events: [],
          teams: [],
          hollows: state.hollows ?? [],
        },
      });
    if (path.startsWith("/api/player") && state.slow)
      await new Promise((r) => setTimeout(r, state.slow));
    if (path === "/api/player") {
      if (state.homeFail)
        return route.fulfill({
          status: 500,
          json: { error: "Couldn’t load that." },
        });
      if (state.empty)
        return route.fulfill({
          json: {
            ...base,
            hero: null,
            stream: [],
            lastGame: null,
            sharpening: [],
            teams: state.homeTeams ?? teams,
            availableIce: state.availableIce,
            timeZone: zone,
            now: state.now,
          },
        });
      return route.fulfill({
        json: lateShown(
          state,
          answered(state, {
            ...base,
            ...homePayload(
              state.scenario,
              state.now,
              state.events,
              state.eventAnswers,
              state.icePicks,
            ),
            ...(state.offers ? { sharpening: state.offers } : {}),
            ...(state.availableIce && { availableIce: state.availableIce }),
            sharpening: (
              state.offers ?? homePayload(state.scenario, state.now).sharpening
            ).filter((offer) => !state.declined?.includes(offer.sessionId)),
          }),
        ),
      });
    }
    if (path === "/api/player/rules") {
      state.reads.push(url.search);
      if (state.rulesFail)
        return route.fulfill({
          status: 500,
          json: { error: "Couldn’t load that." },
        });
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      return route.fulfill({
        json: {
          ...base,
          rulebookUrl: "https://example.com/rules.pdf",
          groups: state.ruleGroups ?? [
            {
              id: "set1",
              title: "Kraken Hockey League guidelines",
              federation: "USA Hockey",
              url: "https://example.com/rules.pdf",
            },
            {
              id: "set2",
              title: "USA Hockey rules",
              federation: "USA Hockey",
              url: "https://example.com/usah.pdf",
            },
          ],
          entries: RULES.filter((rule) =>
            q
              .split(/\s+/)
              .every((word) =>
                `${rule.title} ${rule.body}`.toLowerCase().includes(word),
              ),
          ),
        },
      });
    }
    if (path === "/api/player/sharpening") {
      if (state.sharpeningFail)
        return route.fulfill({
          status: 500,
          json: { error: "Couldn’t load that." },
        });
      return route.fulfill({ json: { ...base, ...state.sharpening } });
    }
    if (path === "/api/player/games") {
      if (state.gamesFail)
        return route.fulfill({
          status: 500,
          json: { error: "Couldn’t load that." },
        });
      const segment = url.searchParams.get("segment") ?? "upcoming";
      const team = url.searchParams.get("team") || undefined;
      state.gamesRequests?.push(url.search);
      // `goals` names the set of season goals the Blue Team has.
      if (segment === "goals")
        return route.fulfill({
          json: {
            ...base,
            ...goalsPayload(
              (team === "t1" && state.goals) || "none",
              state.now,
              {
                team,
                season: url.searchParams.get("season") || seasons[0].id,
                seasons,
              },
            ),
          },
        });
      if (state.empty)
        return route.fulfill({
          json: {
            ...base,
            segment,
            teams: state.homeTeams ?? teams,
            timeZone: zone,
            games: [],
            divider: null,
            leaders: null,
          },
        });
      return route.fulfill({
        json: answered(state, {
          ...base,
          ...(state.goals && segment === "results"
            ? withLoss(gamesPayload(segment, state.now, team), state.now)
            : gamesPayload(
                segment,
                state.now,
                team,
                url.searchParams.get("season") || undefined,
              )),
        }),
      });
    }
    if (path === "/api/player/ice") {
      if (state.iceFail)
        return route.fulfill({
          status: 503,
          json: { error: "Rink times unavailable." },
        });
      const today = state.today;
      const now =
        state.scheduleNow && today
          ? Temporal.PlainDate.from(today).toZonedDateTime({
              timeZone: zone,
              plainTime: "09:00",
            }).epochMilliseconds / 1000
          : state.now;
      const read = calendarIcePayload({
        openSkaters: state.openSkaters,
        from: url.searchParams.get("from") ?? undefined,
        to: url.searchParams.get("to") ?? undefined,
        today,
        now,
        ice: !state.scheduleNoIce,
        regions: state.scheduleRegions,
        picks: state.icePicks,
        empty: state.empty,
      });
      if (state.iceSessions) read.sessions = state.iceSessions;
      return route.fulfill({ json: { ...base, ...read } });
    }
    if (path === "/api/player/schedule") {
      if (state.scheduleFail)
        return route.fulfill({
          status: 500,
          json: { error: "Couldn’t load that." },
        });
      const today =
        state.today ??
        Temporal.Instant.fromEpochMilliseconds(state.now * 1000)
          .toZonedDateTimeISO(zone)
          .toPlainDate()
          .toString();
      const read = schedulePayload({
        from: url.searchParams.get("from") ?? undefined,
        to: url.searchParams.get("to") ?? undefined,
        types: url.searchParams.get("types") ?? undefined,
        arenas: url.searchParams.get("arenas") ?? undefined,
        today,
        ice: !state.scheduleNoIce,
        regions: state.scheduleRegions,
        sharpening: state.scheduleSharpening,
        waitlistSeat: state.waitlistSeat,
        events: state.events,
        eventAnswers: state.eventAnswers,
        now: state.scheduleNow
          ? Math.floor(
              Temporal.PlainDate.from(today).toZonedDateTime({
                timeZone: zone,
                plainTime: "09:00",
              }).epochMilliseconds / 1000,
            )
          : undefined,
      });
      state.reads?.push(url.search);
      return route.fulfill({
        json: {
          ...base,
          ...read,
          items: state.empty
            ? []
            : lateShown(state, answered(state, read.items)),
          teams: state.calendarTeams ?? read.teams,
        },
      });
    }
    if (path === "/api/tours" && route.request().method() === "GET")
      return route.fulfill({
        json: { progress: {}, available: [], csrf: "csrf" },
      });
    if (path === "/api/apps")
      return route.fulfill({
        json: {
          apps: state.apps ?? [
            {
              id: "player",
              route: "/apps/player",
              servers: [
                { guildId, name: "Ice Owls", icon: serverIcon, context: "" },
              ],
            },
            {
              id: "gameday",
              route: "/apps/gameday",
              servers: [
                { guildId, name: "Ice Owls", icon: serverIcon, context: "" },
              ],
            },
          ],
        },
      });
    if (path === "/api/player/credits")
      return route.fulfill({ json: creditFixture(url, true) });
    if (path === "/api/player/me" && state.meFail)
      return route.fulfill({
        status: 500,
        json: { error: "Couldn’t load that." },
      });
    if (path === "/api/player/me")
      return route.fulfill({
        json: {
          ...base,
          ...(state.meFields
            ? meFields(state.now, state.meFields)
            : mePayload()),
        },
      });
    if (path === "/api/player/action") {
      const body = route.request().postDataJSON();
      state.actions.push(body);
      const refuse = state.refuse;
      if (refuse) {
        state.refuse = null;
        if (refuse === "changed")
          return route.fulfill({
            status: 409,
            json: { error: "Answers changed." },
          });
        if (refuse === "confirm" && !body.confirmed)
          return route.fulfill({
            status: 409,
            json: { error: "Drop out of the lineup?", field: "confirmed" },
          });
        if (refuse === "fail")
          return route.fulfill({
            status: 400,
            json: { error: "Couldn’t save that." },
          });
      }
      const sharpened = sharpeningWrite(state, body);
      if (sharpened) {
        state.onReserve?.(body);
        return route.fulfill({ json: sharpened });
      }
      if (body.action === "running-late" || body.action === "on-time") {
        const { [body.gameId]: _gone, ...rest } = state.late ?? {};
        state.late =
          body.action === "on-time"
            ? rest
            : {
                ...rest,
                [body.gameId]: { at: state.now, minutes: body.minutes ?? null },
              };
        return route.fulfill({
          json: {
            answer: {
              gameId: body.gameId,
              status: "in",
              timing: body.action === "on-time" ? "on_time" : "late",
              note: "",
              version: 2,
              waitlisted: null,
              changed: true,
            },
            offer: null,
          },
        });
      }
      if (body.action === "answer" || body.action === "still-in") {
        state.answers = {
          ...state.answers,
          [body.gameId]: body.status ?? "in",
        };
      }
      if (body.action === "event-answer") {
        state.eventAnswers = {
          ...state.eventAnswers,
          [body.eventId]: body.answer,
        };
        return route.fulfill({
          json: {
            answer: {
              eventId: body.eventId,
              status: body.answer,
              version: 0,
              changed: true,
            },
            counts: { in: 0, maybe: 0, out: 0 },
          },
        });
      }
      if (body.action === "answer" || body.action === "still-in")
        return route.fulfill({
          json: {
            answer: {
              gameId: body.gameId,
              status: body.status ?? "in",
              timing: "on_time",
              note: "",
              version: (body.expectedVersion ?? -1) + 1,
              waitlisted: null,
              changed: true,
            },
            offer: null,
          },
        });
      if (body.action === "offer-decline") {
        state.declined = [...(state.declined ?? []), body.sessionId];
        return route.fulfill({
          json: { declined: { sessionId: body.sessionId } },
        });
      }
      if (body.action === "register" || body.action === "appeal")
        return route.fulfill({ json: { saved: true } });
      if (body.action === "league-claim")
        return route.fulfill({
          json: { claim: state.claimResult ?? "linked" },
        });
      if (body.action === "league-not-me")
        return route.fulfill({ json: { dismissed: true } });
      if (body.action === "access-ask")
        return route.fulfill({ json: { asked: true } });
      if (body.action === "skip-games")
        return route.fulfill({ json: { skipped: body.gameIds.length } });
      if (body.action === "reserve") {
        state.onReserve?.(body);
        return route.fulfill({
          json: {
            reserved: {
              sessionId: body.sessionId,
              slot: 1,
              hollow: body.hollow,
            },
          },
        });
      }
      if (body.action === "settings-save" && body.subWindow && state.meFields) {
        const { until, expectedVersion } = body.subWindow;
        state.meFields.prefs = {
          ...state.meFields.prefs,
          subVersion: expectedVersion + 1,
          subAvailableUntil: until ?? undefined,
        };
      }
      if (body.action === "ice-pick") {
        state.icePicks[body.key] = body.going ? (body.as ?? "going") : null;
        return route.fulfill({
          json: {
            going: body.going,
            goalies: 1,
            mine: body.going,
            as: body.as ?? null,
          },
        });
      }
      if (body.action === "sub-reply")
        return route.fulfill({
          json: { state: body.reply === "accept" ? "subbing" : "passed" },
        });
      return route.fulfill({ json: { answer: null, offer: null } });
    }
    return route.fulfill({ status: 404, json: { error: "Not found." } });
  });
  await mockAccount(page, origin);
  return state;
}

export const playerUrl = (origin, path = "") =>
  `${origin}/apps/player${path}?guild=${guildId}`;

/** The address changes before the outgoing page unmounts on a cold tab. */
/** Opens one group of My profile, by the line that names it. */
export const openGroup = (page, name) =>
  page.locator(".stride-me__row > button").filter({ hasText: name }).click();

export async function whileTabLoads(page, name, finish) {
  const tab = page
    .getByRole("navigation", { name: "Places" })
    .getByRole("link", { name, exact: true });
  const target = new URL(await tab.getAttribute("href"), page.url());
  const hold = Promise.withResolvers();
  const script = (request) => request.resourceType() === "script";
  const delay = async (route) => {
    if (script(route.request())) await hold.promise;
    return route.fallback();
  };
  await page.route("**/*", delay);
  try {
    await Promise.all([
      page.waitForRequest(script),
      page.waitForURL(target.href),
      tab.press("Enter"),
    ]);
    await finish();
    assert.equal(
      page.url(),
      target.href,
      "The previous page replaced the selected tab",
    );
  } finally {
    hold.resolve();
    await page.unroute("**/*", delay);
  }
  await page.getByRole("heading", { level: 1, name, exact: true }).waitFor();
  assert.equal(new URL(page.url()).pathname, target.pathname);
}

/** Resolves once the player action matching `test` has been answered; start it before the click. */
export const actionDone = (page, test = () => true) =>
  page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/player/action" &&
      test(response.request().postDataJSON()),
  );

/** Resolves when fonts are loaded and every finite animation has finished. */
export const settle = (page) =>
  page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      document
        .getAnimations()
        .filter(
          // One that follows the scroll has no end to wait for.
          (animation) =>
            animation.timeline instanceof DocumentTimeline &&
            animation.effect?.getComputedTiming().iterations !== Infinity,
        )
        .map((animation) => animation.finished.catch(() => undefined)),
    );
  });

/** Exercise live text scaling without injecting a stylesheet into the document. */
export const setTextScale = (page, percent) =>
  page.evaluate((scale) => {
    const root = document.documentElement;
    if (scale == null) root.style.removeProperty("font-size");
    else root.style.setProperty("font-size", `${scale}%`, "important");
  }, percent);
