import { runInDurableObject } from "cloudflare:test";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Core, Post } from "../src/core/module";
import { ALERT_POSTS, detectAlerts } from "../src/team/alerts";
import { answer } from "../src/team/availability";
import { cardMessage } from "../src/team/card";
import { teamModule } from "../src/team/module";
import { noticeReady, planNotices } from "../src/team/nudges";
import { savePositions } from "../src/team/positions";
import { cardPostId } from "../src/team/posts";
import { readRoster } from "../src/team/roster";
import { saveGameSettings } from "../src/team/settings";
import {
  readDivisionPrior,
  readEvidence,
} from "../src/team/smartmatch/evidence";
import { recompute } from "../src/team/smartmatch/store";
import type { Workshop } from "../src/workshop";
import { registerDivisionFake } from "./division-fake";
import { channelId, guildId, interaction, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

// By day: at night a message waits for the morning.
beforeEach(() => vi.setSystemTime(new Date("2030-01-01T20:00:00Z")));

// The owner's hardest rule: nobody receives a rating, level, band or tier, or the reason for a seat, and only a
// Captain, an Alternate or a manager acting for the team is told the method's name. This file collects what each
// kind of person can receive and scans every value of it.

let restore = () => {};
let unregister = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
  unregister = registerDivisionFake();
});
afterAll(() => {
  unregister();
  restore();
});

const teamRole = "100000000000000031";
const captainRole = "100000000000000032";
const alternateRole = "100000000000000033";
const otherRole = "100000000000000034";
const managerRole = "100000000000000036";
type Who = { id: string; name: string; roles: string[]; permissions: string };
const actor = (id: string, name: string, roles: string[]): Who => ({
  id,
  name,
  roles,
  permissions: "0",
});
const captain = actor("100000000000000001", "Skater", [teamRole, captainRole]);
const alternate = actor("100000000000000008", "Alt", [teamRole, alternateRole]);
const rival = actor("100000000000000009", "Rival", [otherRole, captainRole]);
const bystander = actor("100000000000000010", "Member", [teamRole]);
const manager = actor("100000000000000012", "Manager", [managerRole]);

type Sql = SqlStorage;
const inServer = <T>(run: (sql: Sql, core: Core) => T) =>
  runInDurableObject(workshop(), async (_, state) =>
    run(state.storage.sql, { storage: state.storage } as Core),
  );
const nowSeconds = () => Math.floor(Date.now() / 1000);
const DAY = 86400;
const SKATERS = 13;

type Ranks = Partial<Record<"C" | "W" | "D" | "G", number>>;
const C: Ranks = { C: 1, W: 2 };
const W: Ranks = { W: 1, C: 2 };
const D: Ranks = { D: 1 };
const G: Ranks = { G: 1 };
const LINEUP_SHAPE = [C, W, C, W, C, W, C, W, D, D, D, D, D, G];

let games = 0;
let finals = 0;
const discordOf = (n: number) =>
  `1000000000000003${String(n).padStart(2, "0")}`;

/** Two teams, five kinds of caller, and fourteen players, each with a Discord account and ranked positions. */
async function seed() {
  await inServer((sql) => {
    sql.exec(
      "INSERT INTO teams (id, name) VALUES ('t1', 'Blue Team'), ('t2', 'Red Team')",
    );
    for (const [team, role] of [
      ["t1", teamRole],
      ["t2", otherRole],
    ])
      sql.exec(
        "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
        team,
        role,
      );
    for (const [who, person] of [
      [captain, "cap"],
      [alternate, "alt"],
      [rival, "riv"],
      [bystander, "mem"],
      [manager, "man"],
    ] as const) {
      sql.exec("INSERT INTO people (id, name) VALUES (?, ?)", person, who.name);
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        who.id,
        person,
        JSON.stringify(who.roles),
      );
    }
    saveGameSettings(sql, "t1", { max_lines: 2, max_pairs: 2, goalies: 1 });
    sql.exec(
      "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t1', 'p', 'l', 's', 'mine', 't', 0)",
    );
  });
  await runInDurableObject(workshop(), (_, state) => {
    state.storage.kv.put("guild-id", guildId);
    const stored = state.storage.kv.get<Record<string, unknown>>("settings");
    const hour = (n: number) =>
      `${String((new Date().getUTCHours() - 8 + 24 + n) % 24).padStart(2, "0")}:00`;
    state.storage.kv.put("settings", {
      ...stored,
      captainRoleId: captainRole,
      alternateRoleId: alternateRole,
      managerRoleIds: [managerRole],
      team: { state: "on", quietStart: hour(10), quietEnd: hour(11) },
    });
  });
}

/** The players, in the order of LINEUP_SHAPE, on the team's roster and linked to the league's player refs. */
const players = () =>
  inServer((sql) =>
    LINEUP_SHAPE.map((rank, n) => {
      const id = `p${n + 1}`;
      sql.exec(
        "INSERT INTO people (id, name, number) VALUES (?, ?, ?)",
        id,
        `Player ${n + 1}`,
        String(n + 1),
      );
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id, roles) VALUES (?, ?, ?)",
        discordOf(n + 1),
        id,
        JSON.stringify([teamRole]),
      );
      sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES ('t1', ?, 't', 0)",
        id,
      );
      sql.exec(
        "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES (?, 'p', 'l', ?, 't', 0)",
        id,
        `ref-${id}`,
      );
      savePositions(
        sql,
        id,
        {
          kind: rank.G === 1 ? "goalie" : "skater",
          C: null,
          W: null,
          D: null,
          ...rank,
        },
        "self",
        id,
      );
      return id;
    }),
  );

/** A finished game: the skaters seated as the shift says, with a goals and assists line each. */
function played(
  sql: Sql,
  ids: string[],
  daysAgo: number,
  shift: number,
  stats: (index: number) => [number, number],
) {
  const id = `f${++finals}`;
  sql.exec(
    "INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, provider, league_ref, game_ref, created_at, updated_at) VALUES (?, 't1', ?, ?, 'America/Los_Angeles', '2029-12-01', '12:00', 'Wolves', 'manual', 'final', 'p', 'l', ?, 0, 0)",
    id,
    nowSeconds() - daysAgo * DAY,
    nowSeconds() - daysAgo * DAY + 3600,
    id,
  );
  const forwards = ids.slice(0, 8);
  const defence = ids.slice(8, 13);
  const seats = [
    ...["L1C", "L1W1", "L1W2", "L2C", "L2W1", "L2W2"].map((slot, at) => ({
      slot,
      personId: forwards[(at + shift) % 8],
      rankUsed: 1,
    })),
    ...["P1L", "P1R", "P2L", "P2R"].map((slot, at) => ({
      slot,
      personId: defence[(at + shift) % 5],
      rankUsed: 1,
    })),
  ];
  sql.exec(
    "INSERT INTO rosters (game_id, state, published_slots, updated_at) VALUES (?, 'published', ?, 1)",
    id,
    JSON.stringify(seats),
  );
  ids.slice(0, SKATERS).forEach((personId, index) => {
    const [goals, assists] = stats(index);
    sql.exec(
      "INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, sheet_name, sheet_number, goalie, goals, assists, pim, source, sheet_hash, fetched_at) VALUES ('p', 'l', ?, ?, 'mine', ?, ?, 0, ?, ?, 0, 'league', 'h', 0)",
      id,
      `ref-${personId}`,
      personId,
      String(index + 1),
      goals,
      assists,
    );
  });
}

/** A division read of the team's league, with a record of two of its people under a team it does not link, so a carried record and a scaled centre feed the stored ratings. */
function divisionRecords(sql: Sql, ids: string[]) {
  sql.exec(
    "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t1', 'divfake', 'l', 's', 'mine-dv', 't', 0)",
  );
  sql.exec(
    "INSERT INTO league_teams (provider, league_ref, season_ref, league_team_ref, name, division, seen_at) VALUES ('divfake', 'l', 's', 'mine-dv', 'Mine', 'B', 0)",
  );
  for (const division of ["A", "B", "C"])
    sql.exec(
      "INSERT INTO division_reads (provider, league_ref, season_ref, division_ref, fetched_at) VALUES ('divfake', 'l', 's', ?, 0)",
      division,
    );
  ids.slice(0, 6).forEach((personId, index) => {
    sql.exec(
      "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES (?, 'divfake', 'l', ?, 't', 0)",
      personId,
      `dv-${personId}`,
    );
    sql.exec(
      "INSERT INTO division_skaters (provider, league_ref, season_ref, division_ref, league_team_ref, player_ref, games, goals, assists, points, pim, fetched_at) VALUES ('divfake', 'l', 's', ?, 'other', ?, ?, ?, ?, ?, 0, 0)",
      index % 2 ? "A" : "C",
      `dv-${personId}`,
      12 + index,
      4 + index,
      index,
      4 + 2 * index,
    );
  });
}

/** Finished games in which the first forwards score a lot and the last ones do not, so the stored ratings differ. */
function history(sql: Sql, ids: string[]) {
  divisionRecords(sql, ids);
  const line = (index: number): [number, number] =>
    index < 8
      ? [Math.max(0, 3 - Math.floor(index / 2)), index % 3]
      : [index === 8 ? 1 : 0, index % 2];
  for (let n = 0; n < 6; n++)
    played(sql, ids, 6 * 7 - n * 7, n % 2, (index) => line(index));
  recompute(sql, "t1", nowSeconds());
  // The division records reached the model: a linked member's neighbour-division row is stored as a carried record.
  const ev = readEvidence(sql, "t1", new Set());
  expect(
    readDivisionPrior(
      sql,
      "t1",
      new Set(),
      ev.members,
      ev.firstChoice,
      ev.links,
    ).carried,
  ).not.toHaveLength(0);
  // Counts that are plain integers are made distinctive, so a leaked one cannot pass for a harmless small number.
  sql.exec(
    "UPDATE lineup_ratings SET n_eff = 5003 + rowid * 13 WHERE team_id = 't1'",
  );
  sql.exec(
    "UPDATE lineup_pairs SET together = 7001 + rowid * 17 WHERE team_id = 't1'",
  );
}

type Rating = { mu: number; n_eff: number };
const stored = (sql: Sql) => ({
  ratings: sql
    .exec<Rating>("SELECT mu, n_eff FROM lineup_ratings WHERE team_id = 't1'")
    .toArray(),
  pairs: sql
    .exec<{ score: number; together: number }>(
      "SELECT score, together FROM lineup_pairs WHERE team_id = 't1'",
    )
    .toArray(),
});
/** The hidden numbers as the store holds them, read straight from its tables. */
const secretNumbers = (sql: Sql) => {
  const { ratings, pairs } = stored(sql);
  return [
    ...new Set(
      [
        ...ratings.flatMap((row) => [row.mu, row.n_eff]),
        ...pairs.flatMap((row) => [row.score, row.together]),
      ].filter((value) => !Number.isInteger(value) || value > 9),
    ),
  ];
};

// What a person must never receive.
const FORBIDDEN_KEYS =
  /^(rating|ratings|rated|level|levels|band|bands|tier|tiers|mu|sigma|neff|n_eff|pairscore|pair_score|pairscores|seatreason|seat_reason|reason|reasons|why|model|modelversion|generator|inputhash|input_hash|lineup_ratings|lineup_pairs|lean|leans|pf|p_f|centre|center|spread|carried|borrowed|neighbours|divisionrank)$/i;
const FORBIDDEN_TEXT =
  /smartmatch|traditional-1|smartmatch-1|lineup-1|\bratings?\b|\bbands?\b|\btiers?\b|\bseat reason/i;
/** Words only a Captain, an Alternate or a manager reads, and not in Discord. */
const METHOD_TEXT = /\bsmart\b|smart ?match|\btraditional\b/i;

/**
 * Fields named like a hidden one that are about something else:
 * why a Discord post stopped, and why a member is not linked to an account or a role.
 * A seat's reason never has a field of its own in a read.
 */
const OTHER_REASONS = [/\.post\.reason$/, /^\$\.members\[\*\]\.reason$/];
const flat = (path: string) => path.replace(/\[\d+\]/g, "[*]");

// All outputs for a stage are checked against the same stored numbers.
const storedValues = (numbers: number[]) => ({
  numbers,
  strings: numbers.flatMap((n) => [String(n), n.toFixed(4)]),
});
type StoredValues = ReturnType<typeof storedValues>;
type Finding = string;
/** Walks one output and names every forbidden key, text, method name and hidden number found in it. */
function scan(
  value: unknown,
  secrets: StoredValues,
  methodAllowedAt: readonly string[],
  methodTextAllowed: boolean,
  path = "$",
  found: Finding[] = [],
): Finding[] {
  if (typeof value === "number") {
    for (const secret of secrets.numbers)
      if (Math.abs(value - secret) < 1e-6)
        found.push(`${path}: the number ${value} is a stored rating value`);
  } else if (typeof value === "string") {
    if (FORBIDDEN_TEXT.test(value))
      found.push(`${path}: forbidden text in "${value.slice(0, 80)}"`);
    if (!methodTextAllowed && METHOD_TEXT.test(value))
      found.push(`${path}: a method name in "${value.slice(0, 80)}"`);
    // A Discord id (a person's, a message's, an emoji's) may hold any four digits in a row.
    const words = value.replace(/\d{17,20}/g, "");
    for (const text of secrets.strings)
      if (words.includes(text))
        found.push(`${path}: the text ${text} is a stored rating value`);
  } else if (Array.isArray(value)) {
    value.forEach((item, at) => {
      scan(
        item,
        secrets,
        methodAllowedAt,
        methodTextAllowed,
        `${path}[${at}]`,
        found,
      );
    });
  } else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      const at = `${path}.${key}`;
      if (
        FORBIDDEN_KEYS.test(key) &&
        !OTHER_REASONS.some((pattern) => pattern.test(flat(at)))
      )
        found.push(`${at}: forbidden key`);
      if (key === "method" && !methodAllowedAt.includes(flat(at)))
        found.push(`${at}: the method is not for this reader`);
      scan(item, secrets, methodAllowedAt, methodTextAllowed, at, found);
    }
  }
  return found;
}

type Kind = "player" | "other-team" | "captain" | "alternate" | "manager";
const MAY_KNOW_METHOD: Kind[] = ["captain", "alternate", "manager"];
type Output = {
  label: string;
  kind: Kind;
  value: unknown;
  /** Where in this output the method's name may be, for a reader who may know it. */
  methodAt?: string[];
  discord?: boolean;
};

const person = (n: number) => actor(discordOf(n), `Player ${n}`, [teamRole]);
/** A player with a seat in the published lineup reads their own place; only the stages that publish read as them. */
const SEATED = { kind: "player" as Kind, who: person(8) };
const READERS: { kind: Kind; who: Who }[] = [
  { kind: "player", who: bystander },
  { kind: "player", who: person(1) },
  { kind: "player", who: person(14) },
  { kind: "other-team", who: rival },
  { kind: "captain", who: captain },
  { kind: "alternate", who: alternate },
  { kind: "manager", who: manager },
];

const member = (who: Who) => ({
  user: { id: who.id, username: who.name },
  roles: who.roles,
  permissions: who.permissions,
});
const click = (customId: string, who: Who, extra: { values?: string[] } = {}) =>
  interaction({
    member: member(who),
    channel_id: channelId,
    type: 3,
    message: { id: "100000000000000050", flags: 64 },
    data: {
      custom_id: customId,
      ...(extra.values ? { values: extra.values } : {}),
    },
  });

const reply = (gameId: string, people: string[], status: "in" | "out") =>
  inServer((sql) => {
    for (const personId of people)
      answer(
        sql,
        { personId, rank: () => "player", onTeam: () => true },
        nowSeconds(),
        { gameId, status },
      );
  });
const roster = (gameId: string) => inServer((sql) => readRoster(sql, gameId));

const game = (startsAt: number) =>
  inServer((sql) => {
    const id = `g${++games}`;
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, created_at, updated_at)
       VALUES (?, 't1', ?, ?, 'America/Los_Angeles', '2030-01-01', '12:00', 'Wolves', 'manual', 'scheduled', 0, 0)`,
      id,
      startsAt,
      startsAt + 3600,
    );
    sql.exec(
      "INSERT INTO posts (id, kind, channel_id, message_id, expires_at, publish_at, next_attempt, module, subject, active) VALUES (?, 'game-card', ?, 'm1', ?, 0, 0, 'team', ?, 1)",
      cardPostId(id),
      channelId,
      (startsAt + 3600) * 1000,
      id,
    );
    return id;
  });

/** A read that refuses by throwing is an output too: its message is what the person is shown. */
const safe = async (read: () => unknown) => {
  try {
    return await read();
  } catch (error) {
    return { thrown: error instanceof Error ? error.message : String(error) };
  }
};

/** What each kind of person can receive from the web and app reads, as the data stands. */
const reads = (gameId: string, readers = READERS) =>
  runInDurableObject(workshop(), (server) => readsOf(server, gameId, readers));
async function readsOf(
  server: Workshop,
  gameId: string,
  readers: typeof READERS,
): Promise<Output[]> {
  const out: Output[] = [];
  for (const { kind, who } of readers) {
    const own = /^1000000000000003/.test(who.id)
      ? `p${Number(who.id.slice(-2))}`
      : "cap";
    const add = (name: string, value: unknown, methodAt: string[] = []) =>
      out.push({ label: `${who.name} ${name}`, kind, value, methodAt });
    const team = { team: "t1", game: gameId };
    add("player me", await safe(() => server.player(who, "me")));
    add("player home", await safe(() => server.player(who, "home")));
    add("player games", await safe(() => server.player(who, "games")));
    add(
      "player game",
      await safe(() => server.player(who, "game", { id: gameId })),
    );
    add(
      "player person",
      await safe(() => server.player(who, "person", { id: own })),
    );
    add("player schedule", await safe(() => server.player(who, "schedule")));
    add("team me", await safe(() => server.teamMe(who)));
    add("gameday today", await safe(() => server.gamedayToday(who)), [
      "$.view.games[*].method",
    ]);
    add(
      "gameday game",
      await safe(() => server.gamedayGame(who, gameId, null)),
      ["$.game.method"],
    );
    add("gameday home", await safe(() => server.gamedayHome(who, "t1")), [
      "$.view.today.method",
    ]);
    add(
      "gameday calendar",
      await safe(() => server.gamedayCalendar(who, { team: "t1" })),
    );
    add("gameday players", await safe(() => server.gamedayPlayers(who, "t1")));
    add("gameday subs", await safe(() => server.gamedaySubs(who, team)));
    add(
      "gameday waitlist",
      await safe(() => server.gamedayWaitlist(who, team)),
    );
    add("gameday duties", await safe(() => server.gamedayDuties(who, team)));
    add(
      "gameday events",
      await safe(() =>
        server.gamedayEvents(who, {
          team: "t1",
          from: nowSeconds() - 90 * DAY,
          to: nowSeconds() + 90 * DAY,
        }),
      ),
    );
    add("team page", await safe(() => server.teamPage(who, "t1")), [
      "$.method",
    ]);
    add("team game", await safe(() => server.teamGame(who, gameId)));
    add("team games", await safe(() => server.teamGames(who, {} as never)));
    add(
      "team games view",
      await safe(() => server.teamGamesView(who, {} as never)),
    );
    add("teams", await safe(() => server.teams(who)));
    add(
      "gameday discipline",
      await safe(() => server.gamedayDiscipline(who, "t1")),
    );
    add("team league", await safe(() => server.teamLeague(who)));
    add("team overview", await safe(() => server.teamOverview(who)));
    add("team overview games", await safe(() => server.teamOverviewGames(who)));
    add("team players", await safe(() => server.teamPlayers(who, {} as never)));
    add("team discipline", await safe(() => server.teamDiscipline(who, "t1")));
  }
  return out;
}

/** The method's name is a Captain's, an Alternate's and a manager's, and only where a read names it. */
const decide = (output: Output, secrets: StoredValues) =>
  scan(
    output.value,
    secrets,
    MAY_KNOW_METHOD.includes(output.kind)
      ? [...(output.methodAt ?? []), "$.result.current.method"]
      : [],
    MAY_KNOW_METHOD.includes(output.kind) && !output.discord,
  );

const text = (value: unknown) => JSON.stringify(value);
const op = (who: Who, body: Record<string, unknown>) =>
  workshop().submitGameday(who, { opId: crypto.randomUUID(), ...body });

describe("the scan", () => {
  it("names a forbidden key, a method name for the wrong reader and a stored rating", () => {
    const secrets = storedValues([0.48372615]);
    expect(scan({ a: { band: 2 } }, secrets, [], false)).toEqual([
      "$.a.band: forbidden key",
    ]);
    expect(scan({ method: "smart" }, secrets, [], false)).toHaveLength(2);
    expect(scan({ method: "smart" }, secrets, ["$.method"], true)).toEqual([]);
    expect(scan([{ x: 0.48372615 }], secrets, [], false)).toHaveLength(1);
    expect(scan({ x: "0.4837" }, secrets, [], false)).toHaveLength(1);
    expect(scan({ x: "0.48" }, secrets, [], false)).toHaveLength(0);
    expect(scan({ x: "score 0.48372615" }, secrets, [], false)).toHaveLength(2);
    expect(scan({ x: "smartmatch-1" }, secrets, [], true)).not.toEqual([]);
    expect(scan({ x: "traditional" }, secrets, [], false)).toHaveLength(1);
    expect(scan({ x: "traditional" }, secrets, [], true)).toEqual([]);
    for (const key of [
      "lean",
      "leans",
      "pf",
      "p_f",
      "centre",
      "center",
      "spread",
      "carried",
      "borrowed",
      "neighbours",
      "divisionRank",
    ])
      expect(scan({ a: { [key]: 1 } }, secrets, [], false)).toEqual([
        `$.a.${key}: forbidden key`,
      ]);
  });
});

type Method = "smart" | "traditional";
const STAGES = [
  "draft",
  "published",
  "late out",
  "updated",
  "switched",
  "updated after switch",
  "dashboard switch",
  "refusals",
  "game day",
] as const;
type Stage = (typeof STAGES)[number];

/**
 * One lineup's life under the method the team starts with: draft, publish, a late Out and its update, a switch of
 * method on the published lineup and its update, and the answers to every refusal on the way. Everything a person
 * can receive is collected at each step.
 */
async function lifeUnder(start: Method, until: Stage) {
  const other: Method = start === "smart" ? "traditional" : "smart";
  await seed();
  const ids = await players();
  await inServer((sql) => history(sql, ids));
  const secrets = await inServer((sql) => secretNumbers(sql));
  const collected: Output[] = [];
  const finish = () => ({ collected, secrets });
  const discord = (label: string, who: Who, value: unknown) =>
    collected.push({
      label,
      kind: MAY_KNOW_METHOD.includes(
        who === captain
          ? "captain"
          : who === alternate
            ? "alternate"
            : who === manager
              ? "manager"
              : "player",
      )
        ? "captain"
        : "player",
      value,
      discord: true,
    });
  const press = async (label: string, id: string, who = captain) =>
    discord(label, who, await workshop().handle(click(id, who)));
  const g = await game(nowSeconds() + DAY);
  await reply(g, ids, "in");
  const setMethod = (who: Who, method: Method) =>
    op(who, { action: "lineup-method", teamId: "t1", method, gameId: g });
  const take = async (label: string) => {
    if (label === until)
      for (const output of await reads(
        g,
        label === "published" || label === "game day"
          ? [...READERS, SEATED]
          : READERS,
      ))
        collected.push({ ...output, label: `${label}: ${output.label}` });
    const found = await inServer((sql, core) => {
      const rows = sql
        .exec<{ id: string }>("SELECT id FROM notices ORDER BY id")
        .toArray();
      for (const row of rows) noticeReady(core, row.id, Date.now());
      return [
        ...sql
          .exec<{ id: string; message: string | null }>(
            "SELECT id, message FROM notices ORDER BY id",
          )
          .toArray()
          .filter((row) => row.message)
          .map((row) => ({
            label: `${label}: notice ${row.id}`,
            kind: "player" as Kind,
            value: JSON.parse(row.message as string),
            discord: true,
          })),
        ...sql
          .exec<{ id: string }>("SELECT id FROM ca_alerts ORDER BY id")
          .toArray()
          .map((row) => ({
            label: `${label}: alert ${row.id}`,
            kind: "captain" as Kind,
            value: ALERT_POSTS["ca-alert"].render(core, {
              id: `ca:${row.id}`,
            } as Post),
            discord: true,
          })),
        {
          label: `${label}: card`,
          kind: "player" as Kind,
          value: cardMessage(
            core,
            sql
              .exec(
                "SELECT games.*, teams.name AS team_name, teams.logo_emoji_id, teams.logo_emoji_name FROM games JOIN teams ON teams.id = games.team_id WHERE games.id = ?",
                g,
              )
              .one() as never,
            nowSeconds(),
          ),
          discord: true,
        },
      ];
    });
    collected.push(...found);
  };
  const revision = async () => (await roster(g))?.revision ?? 0;

  if (start === "traditional") await setMethod(captain, "traditional");
  await take("draft");
  if (until === "draft") return finish();
  await press("tab", `tm:game:${g}:lineup`);
  await press("tab as player", `tm:game:${g}:lineup`, person(1));
  await press("tab as player", `tm:game:${g}:lineup`, bystander);
  await press("rebuild", `tm:game:${g}:rebuild:${await revision()}`);
  await press(
    "rebuild confirm",
    `tm:game:${g}:rebuild-confirm:${await revision()}`,
  );
  await press("publish", `tm:game:${g}:publish:${await revision()}`);
  await take("published");
  if (until === "published") return finish();

  // Someone drops out of a published lineup: a late alert and the staged change.
  await reply(g, [ids[2] as string], "out");
  await inServer((_sql, core) => detectAlerts(core, nowSeconds()));
  await take("late out");
  if (until === "late out") return finish();
  await press("update", `tm:game:${g}:update:${await revision()}`);
  await take("updated");
  if (until === "updated") return finish();

  // The method switches on the published lineup: what players were told stays, the rebuild waits as edits.
  await setMethod(alternate, other);
  await take("switched");
  if (until === "switched") return finish();
  await press("update after switch", `tm:game:${g}:update:${await revision()}`);
  await take("updated after switch");
  if (until === "updated after switch") return finish();
  await op(manager, {
    action: "lineup-method",
    teamId: "t1",
    method: start,
    gameId: g,
  });
  await workshop().submitTeam(manager, {
    requestId: crypto.randomUUID(),
    action: "lineup-method",
    teamId: "t1",
    method: other,
  });
  await take("dashboard switch");
  if (until === "dashboard switch") return finish();

  // Refusals: every message a lineup action can answer with.
  const refusals: Output[] = [];
  const refuse = async (label: string, who: Who, run: () => unknown) =>
    refusals.push({
      label,
      kind:
        who === captain
          ? "captain"
          : who === alternate
            ? "alternate"
            : who === manager
              ? "manager"
              : "player",
      value: await safe(run),
    });
  const stale = (await revision()) + 7;
  for (const who of [bystander, person(2), rival, captain, manager]) {
    for (const body of [
      { action: "roster-publish", gameId: g, expectedRevision: stale },
      { action: "roster-update", gameId: g, expectedRevision: stale },
      { action: "roster-rebuild", gameId: g, expectedRevision: stale },
      {
        action: "roster-publish",
        gameId: g,
        expectedRevision: await revision(),
      },
      {
        action: "roster-move",
        gameId: g,
        expectedRevision: stale,
        from: "L1C",
        to: "P1L",
      },
      {
        action: "roster-move",
        gameId: g,
        expectedRevision: await revision(),
        from: "L1C",
        to: "nowhere",
      },
      {
        action: "availability-for",
        gameId: g,
        personId: "p1",
        status: "perhaps",
      },
      {
        action: "lineup-method",
        teamId: "t1",
        method: "smartmatch",
        gameId: g,
      },
      { action: "lineup-method", teamId: "t1", method: "hidden", gameId: g },
      { action: "lineup-method", teamId: "t2", method: "smart", gameId: g },
      {
        action: "lineup-method",
        teamId: "t1",
        method: "smart",
        gameId: "nope",
      },
    ])
      await refuse(`${who.name} ${body.action}`, who, () => op(who, body));
    await refuse(`${who.name} dashboard lineup-method`, who, () =>
      workshop().submitTeam(who, {
        requestId: crypto.randomUUID(),
        action: "lineup-method",
        teamId: "t1",
        method: "smartmatch",
      }),
    );
    for (const id of [
      `tm:game:${g}:publish:${stale}`,
      `tm:game:${g}:update:${stale}`,
      `tm:game:${g}:rebuild-confirm:${stale}`,
      `tm:game:${g}:move:${stale}`,
    ])
      await refuse(`${who.name} ${id}`, who, async () => {
        const answer = await workshop().handle(click(id, who));
        return answer;
      });
  }
  // The refusals of Discord are Discord messages, the others are API answers.
  for (const output of refusals)
    collected.push({
      ...output,
      discord: /tm:game:/.test(output.label),
    });
  if (until === "refusals") return finish();

  // A game close to its start: the game-day message with the player's place in it.
  const soon = await game(nowSeconds() + 3 * 3600);
  await reply(soon, ids, "in");
  await press(
    "publish soon",
    `tm:game:${soon}:publish:${(await roster(soon))?.revision}`,
  );
  await inServer((_sql, core) => planNotices(core, nowSeconds()));
  await take("game day");
  return finish();
}

describe.each(["smart", "traditional"] as const)(
  "nothing a person receives shows a rating or a seat's reason, under %s",
  (start) => {
    it.each(STAGES)(
      "at %s: no rating, band, level, tier, model, generator, reason or method name reaches the wrong reader",
      async (stage) => {
        const { collected, secrets } = await lifeUnder(start, stage);
        expect(collected.length).toBeGreaterThan(
          stage === "refusals" ? 100 : 150,
        );
        expect(
          secrets.filter((n) => !Number.isInteger(n)).length,
        ).toBeGreaterThan(8);
        expect(secrets.some((n) => Number.isInteger(n))).toBe(true);
        const values = storedValues(secrets);
        const problems = [
          ...new Set(
            collected.flatMap((output) =>
              decide(output, values).map(
                (finding) =>
                  `${output.kind} ${output.label.replace(/^\S+: /, "").replace(/^.*? (player|team|gameday)/, "$1")} ${finding.replace(/\[\d+\]/g, "[*]")}`,
              ),
            ),
          ),
        ];
        expect(problems).toEqual([]);

        const named = (output: Output) =>
          /"method":"(smart|traditional)"/.test(text(output.value));
        for (const output of collected) {
          if (MAY_KNOW_METHOD.includes(output.kind) || output.discord) continue;
          expect(named(output), output.label).toBe(false);
          expect(text(output.value), output.label).not.toMatch(
            /smartmatch|traditional/i,
          );
        }
        if (stage !== "published") return;
        const gameday = collected.filter(
          (o) =>
            /^published: .*gameday game$/.test(o.label) &&
            MAY_KNOW_METHOD.includes(o.kind),
        );
        expect(gameday.length).toBe(3);
        for (const output of gameday)
          expect(
            (output.value as { game: { method: string } }).game.method,
            output.label,
          ).toMatch(/^(smart|traditional)$/);
        const pages = collected.filter(
          (o) =>
            /^published: .*team page$/.test(o.label) &&
            MAY_KNOW_METHOD.includes(o.kind),
        );
        expect(pages.some((o) => named(o))).toBe(true);
        expect(pages.length).toBe(3);
      },
    );
  },
);
