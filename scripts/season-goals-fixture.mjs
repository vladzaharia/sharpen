// The goals of one team's season, for the checks and pictures of Rally and Stride.
const DAY = 86400;
const OPPONENTS = [
  "Northshore",
  "Wolves",
  "Fog Hawks",
  "Eagles",
  "Bears",
  "Stars",
];
// One number a game, the last game last. Its games are the results both apps list where they have them.
const BROUGHT = {
  wins: [1, 0, 1, 1, 0, 1, 1, 0, 1, 0, 1],
  points: [2, 0, 2, 2, 1, 2, 2, 0, 2, 0, 2],
  gf: [4, 2, 5, 3, 1, 4, 6, 3, 3, 2, 5],
  ga: [2, 4, 3, 1, 4, 2, 3, 5, 0, 4, 3],
  pp: [1, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1],
  pk: [0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0],
  pen: [2, 1, 3, 0, 2, 1, 2, 1, 1, 2, 1],
  in: [11, 9, 12, 13, 10, 9, 12, 11, 13, 10, 12],
};
const AVERAGES = ["gf", "ga", "pen", "in"];
const RESULTS = { 10: "r1", 9: "lost", 8: "r3", 7: "r4" };

function count(kind, now, played, all) {
  const games = BROUGHT[kind].slice(0, Math.min(11, played));
  while (games.length < played) games.push(BROUGHT[kind][games.length % 11]);
  const sum = games.reduce((a, b) => a + b, 0);
  const average = AVERAGES.includes(kind);
  return {
    kind,
    now: !played ? null : average ? Math.round((sum / played) * 10) / 10 : sum,
    played,
    left: all - played,
    rate: average || !played ? null : Math.round((sum / played) * all),
    games: games.map((value, index) => ({
      id: (played === 11 && RESULTS[index]) || `g${index}`,
      startsAt: now - (3 + 7 * (played - 1 - index)) * DAY,
      opponent: OPPONENTS[(played - 1 - index) % OPPONENTS.length],
      value,
    })),
  };
}

const goal = (
  now,
  kind,
  number,
  { state = "going", played = 11, all = 18 } = {},
) => {
  const counted = count(kind, now, played, all);
  return {
    ...counted,
    number,
    version: 1,
    state,
    reachedGame: state === "reached" ? counted.games.at(-1).id : null,
  };
};
const over = { played: 18 };
const SETS = {
  none: () => [],
  one: (now) => [goal(now, "wins", 12)],
  two: (now) => [goal(now, "wins", 12), goal(now, "ga", 2.5)],
  three: (now) => [
    goal(now, "wins", 12),
    goal(now, "ga", 2.5),
    goal(now, "pp", 6),
  ],
  reached: (now) => [
    goal(now, "wins", 12),
    goal(now, "ga", 2.5),
    goal(now, "pp", 4, { state: "reached" }),
  ],
  out: (now) => [
    goal(now, "wins", 15, { state: "out" }),
    goal(now, "ga", 2.5),
    goal(now, "pp", 6),
  ],
  over: (now) => [
    goal(now, "wins", 11, { ...over, state: "reached" }),
    goal(now, "ga", 2.5, { ...over, state: "settled" }),
    goal(now, "pp", 6, { ...over, state: "reached" }),
  ],
  // The first evening is still to come.
  before: (now) => [goal(now, "wins", 12, { played: 0 })],
};

/** The team's results with the evening it lost, so every game of a goal has its score. */
export function withLoss(payload, now) {
  const [won] = payload.games;
  if (!won) return payload;
  const lost = {
    ...won,
    id: "lost",
    opponent: "Wolves",
    startsAt: now - 10 * DAY,
    endsAt: now - 10 * DAY + 3600,
    result: { ...won.result, score: "Lost 2–4", goalsFor: 2, goalsAgainst: 4 },
  };
  return { ...payload, games: [won, lost, ...payload.games.slice(1)] };
}

/** The answer to `/api/player/games?segment=goals`. */
export function goalsPayload(
  name,
  now,
  { team = "t1", canEdit = false, season = "s1", seasons = [] } = {},
) {
  const over = name === "over";
  const offered = over ? [] : Object.keys(BROUGHT);
  const edits = canEdit && !over;
  return {
    segment: "goals",
    teams: [],
    games: [],
    gameDay: true,
    timeZone: "America/Los_Angeles",
    now,
    seasons,
    season,
    goals: {
      teamId: team,
      season,
      over,
      most: 3,
      offered,
      canEdit: edits,
      ...(edits && {
        counts: offered.map((kind) => {
          const { games, ...rest } = count(kind, now, 11, 18);
          return rest;
        }),
      }),
      goals: SETS[name](now),
    },
  };
}

/** What a write leaves in the answer above, the way the server keeps it. */
export function writeGoal(payload, { action, kind, number }) {
  const held = payload.goals;
  const before = held.goals.find((row) => row.kind === kind);
  if (action === "goal-remove") {
    held.goals = held.goals.filter((row) => row !== before);
    return { saved: true, changed: true, current: null };
  }
  const version = (before?.version ?? 0) + 1;
  const row = {
    ...(before ?? goal(payload.now, kind, number)),
    number,
    version,
  };
  held.goals = before
    ? held.goals.map((one) => (one === before ? row : one))
    : [...held.goals, row];
  return { saved: true, changed: true, current: { kind, number, version } };
}
