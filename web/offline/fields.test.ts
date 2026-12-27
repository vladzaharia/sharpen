import { SELF } from "cloudflare:test";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { PlayerGame } from "../../src/player/views";
import { teamModule } from "../../src/team/module";
import {
  blue,
  gathering,
  inServer,
  now,
  people,
  seedGameExtras,
  write,
} from "../../test/game-extras-fixture";
import { guildId } from "../../test/helpers";
import { signedIn } from "../../test/session";
import { outbound } from "../../test/setup";
import { useTeamModule } from "../../test/team-stub";
import {
  gameQuery,
  homeQuery,
  iceQuery,
  scheduleQuery,
} from "../apps/player/api";
import { keepGame, keepHeader } from "../apps/player/keep";
import { appsQuery, profileQuery, serversQuery } from "../client";
import type { Kept, KeptPart } from "./policy";
import type { Ahead } from "./read";

/*
 * Real answers of the server, reduced to what stays on the phone. A type
 * cannot stop a function from keeping too much, so every field that reaches
 * the store is named here.
 */

vi.hoisted(() => {
  vi.stubGlobal("location", { origin: "https://sharpen.example", search: "" });
});

const ROW =
  "id rink room.label room.source room.reportedAt room.revision room.canReport jersey teamId teamName opponent opponentLogo kind home startsAt endsAt timeZone state previousStartsAt reconfirm place duties spot clash teamLogo teamColor opponentTeamLogo opponentColor mine.status mine.late mine.runningLate.at mine.runningLate.minutes mine.leavesEarly mine.note mine.away mine.version waitlist.place waitlist.seat clashWith.id clashWith.name clashWith.startsAt clashWith.out result.score result.unofficial result.goalsFor result.goalsAgainst result.decidedIn result.forfeit dutyCount.covered dutyCount.total myLine.goalie myLine.goals myLine.assists myLine.points myLine.pim myLine.saves myLine.goalsAgainst guest.state guest.seat guest.position guest.askId guest.until guest.closesAt guest.turnEnded guest.line".split(
    " ",
  );
const EVENT =
  "gameId id teamId teamName timeZone myAnswerVersion title startsAt endsAt place cancelled myAnswer canAnswer note counts.in counts.maybe counts.out game.id game.opponent game.kind game.status game.startsAt game.endsAt game.timeZone game.linkedStartsAt".split(
    " ",
  );
const under = (path: string, fields: string[]) =>
  fields.map((field) => `${path}.${field}`);
const ASK = [
  ..."seat position askId line until closesAt turnEnded".split(" "),
  ...under("game", ROW),
];
const ICE = [
  ..."key kind kindName title rinkId rinkName monday startsAt endsAt surface lockerRooms gear name group spots goingCount goingSkaters goingGoalies mine as state canGo wentUntil goingAs defaultAs source.url source.areaName source.timeZone".split(
    " ",
  ),
];
const OFFER =
  "sessionId gameId description startsAt free hollow hollowId expiresAt".split(
    " ",
  );
const MVP = under("result", ["mvp", "mvpPersonId", "mvpNumeral"]);
const HERO = [
  ..."stage lockerRoom jersey until counts.skaters.in counts.skaters.max counts.goalies.in counts.goalies.max counts.waitlist.skaters counts.waitlist.goalies lineup.slot lineup.label lineup.mates.slot lineup.mates.personId lineup.mates.name lineup.mates.numeral lineup.mates.position lineup.goalie.personId lineup.goalie.name lineup.goalie.numeral".split(
    " ",
  ),
  ...under("game", [...ROW, ...MVP]),
  ...under("events", EVENT),
  ...under(
    "announcements",
    "id gameId audience createdAt updatedAt version dismissed text by".split(
      " ",
    ),
  ),
];
const COMMON =
  "guildId serverClock.serverSeconds serverClock.receivedAtMs gameDay now".split(
    " ",
  );
const HEADER = [
  ..."guildId serverClock.serverSeconds serverClock.receivedAtMs personId name numeral timeZone".split(
    " ",
  ),
  ...["teams", "memberships"].flatMap((list) =>
    "id name numeral logo color role hone jerseyColors.home.primary jerseyColors.home.secondary jerseyColors.away.primary jerseyColors.away.secondary"
      .split(" ")
      .map((field) => `${list}.${field}`),
  ),
];
const ALLOWED = {
  header: HEADER,
  apps: "apps.id apps.name apps.route apps.embedded apps.fallback apps.servers.guildId apps.servers.name apps.servers.icon apps.servers.identity.name apps.servers.identity.number apps.servers.identity.jersey.jerseyColors.home.primary apps.servers.identity.jersey.jerseyColors.home.secondary apps.servers.identity.jersey.jerseyColors.away.primary apps.servers.identity.jersey.jerseyColors.away.secondary".split(
    " ",
  ),
  servers:
    "servers.id servers.name servers.icon servers.member servers.administrator servers.manager servers.operator servers.scheduler".split(
      " ",
    ),
  profile:
    "now timeZone enabledModules administrator manager operator scheduler settings gameday player guildId hollows.id hollows.label hollows.kind hollows.guide.position hollows.guide.bite hollows.guide.glide hollows.guide.summary hollows.guide.source clock.serverSeconds clock.receivedAtMs server.id server.name server.icon server.member server.administrator server.manager server.operator server.scheduler teams.id teams.name teams.role_ids teams.logo_emoji_id teams.logo_emoji_name teams.label_color profile.discord_id profile.discord_name profile.name profile.avatar profile.registered_at profile.preferred_hollow profile.current_hollow profile.team_name profile.person.id profile.person.name profile.person.number profile.person.team_id profile.person.team_override profile.team.id profile.team.name profile.team.role_ids profile.team.logo_emoji_id profile.team.logo_emoji_name profile.team.label_color profile.reservations.session_id profile.reservations.description profile.reservations.channel_id profile.reservations.starts_at profile.reservations.session_starts_at profile.reservations.slot profile.reservations.hollow_id profile.reservations.completed_at profile.reservations.actual_hollow_id profile.reservations.actual_cycles_per_blade profile.reservations.actual_pairs profile.reservations.outcome profile.reservations.cancelled profile.reservations.hollow_change profile.history.id profile.history.session_id profile.history.description profile.history.hollow_id profile.history.created_at profile.history.cycles profile.history.passes_per_blade profile.used_hollows.hollow_id profile.used_hollows.completed profile.used_hollows.last_used".split(
      " ",
    ),
  home: [
    ...COMMON,
    "timeZone",
    "teams.id",
    "teams.name",
    "stream.kind",
    "stream.actBy",
    "stream.startsAt",
    ...under("hero", HERO),
    ...under("stream.game", ROW),
    ...under("stream.ask", ASK),
    ...under("stream.event", EVENT),
    ...under("stream.session", ICE),
    ...under("lastGame", ROW),
    ...under("sharpening", OFFER),
    ...under(
      "availableIce",
      "key kind kindName rinkId rinkName surface group startsAt endsAt".split(
        " ",
      ),
    ),
  ],
  ice: [
    ..."guildId serverClock.serverSeconds serverClock.receivedAtMs from to now timeZone iceTimeZone status types areaName regions.id regions.name arenas.rinkId arenas.region arenas.name arenas.listings.kind arenas.listings.url arenas.listings.weeks.monday arenas.listings.weeks.through arenas.listings.weeks.stale".split(
      " ",
    ),
    ...under("sessions", ICE),
  ],
  schedule: [
    ...COMMON,
    "timeZone",
    "from",
    "to",
    "iceTimeZone",
    "teams.id",
    "teams.name",
    "items.type",
    "items.startsAt",
    ..."items.sessionId items.description items.slot items.hollow regions.id regions.name".split(
      " ",
    ),
    ...under("items.game", ROW),
    ...under("items.event", EVENT),
    ...under("items.session", ICE),
    ..."arenas.rinkId arenas.name arenas.region arenas.count arenas.knownThrough arenas.urls.stick-puck arenas.urls.drop-in".split(
      " ",
    ),
  ],
  game: [
    ...COMMON,
    ..."statsFor runningLate lockerRoom jersey rink room.label room.source room.reportedAt room.revision room.canReport duties.duty duties.personId duties.mine duties.mayPass duties.mayTake duties.version duties.holder".split(
      " ",
    ),
    ...under("game", [...ROW, ...MVP]),
    ...under("hero", HERO),
    ...under("ask", ASK),
    ...under("sharpening", OFFER),
    ...under(
      "whoIsIn",
      "header.skaters.in header.skaters.max header.goalies groups.key groups.rows.personId groups.rows.numeral groups.rows.name groups.rows.position groups.rows.sub groups.rows.late groups.rows.lateMinutes groups.rows.leavesEarly groups.rows.reconfirm groups.rows.duties groups.rows.place gap.maybe gap.maybeName duties.duty duties.personId duties.name viewerIsSub skatersTogether".split(
        " ",
      ),
    ),
    ...under(
      "lineup",
      ["lines.slots", "goalies"].flatMap((place) =>
        under(place, "slot personId name numeral position mine".split(" ")),
      ),
    ),
    "lineup.lines.label",
    ...under(
      "played",
      "goalies.personId goalies.numeral goalies.position goalies.name goalies.saves goalies.savePct skaters.personId skaters.numeral skaters.position skaters.name skaters.g skaters.a skaters.p skaters.pim goals goalRows.period goalRows.overtime goalRows.time goalRows.scorer goalRows.numeral goalRows.mine goalRows.assists".split(
        " ",
      ),
    ),
    ..."opponent.name opponent.skaters.name opponent.skaters.games opponent.skaters.goals opponent.skaters.assists opponent.skaters.points".split(
      " ",
    ),
  ],
};

/** The path of every value, without the places in a list. Null says nothing. */
function paths(value: unknown, at = ""): string[] {
  if (Array.isArray(value)) return value.flatMap((item) => paths(item, at));
  if (value === null || typeof value !== "object")
    return value == null ? [] : [at];
  return Object.entries(value).flatMap(([key, item]) =>
    paths(item, at ? `${at}.${key}` : key),
  );
}

const NEW = "a field nobody listed";
/** The same answer from a later server that says more in every object. */
function grown(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(grown);
  if (value === null || typeof value !== "object") return value;
  return {
    ...Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, grown(item)]),
    ),
    later: NEW,
    phone: NEW,
    discord_id_of_other: NEW,
  };
}

type Fielded<Data, Fields> =
  Kept<Data, Fields> | KeptPart<Data, unknown, Fields>;
function keptOf<Data, Fields>(keep: Fielded<Data, Fields>, answer: unknown) {
  // Dates and undefined are gone, as in the database.
  return JSON.parse(JSON.stringify(keep.fields(answer as Data))) as unknown;
}
function check<Data, Fields>(
  keep: Fielded<Data, Fields>,
  answer: unknown,
  allowed: string[],
) {
  const kept = keptOf(keep, answer);
  expect(paths(kept).filter((path) => !allowed.includes(path))).toEqual([]);
  expect(JSON.stringify(keptOf(keep, grown(answer)))).not.toContain(NEW);
  return JSON.stringify(kept);
}

const keepOf = <Data, Fields, Key extends readonly unknown[]>({
  ahead: { keep },
}: {
  ahead: Ahead<Data, Fields, Key>;
}) => {
  if (keep === "never") throw new Error("This read keeps nothing.");
  return keep;
};

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
beforeEach(() => {
  vi.stubGlobal("location", { origin: "https://sharpen.example", search: "" });
});

const PHONES = { cap: "+12065550142", player: "+12065550187" };
const MATE_NOTE = "Private note of a teammate";

it("keeps only listed fields of what the server really answers", async () => {
  await seedGameExtras(guildId);
  await inServer((sql) => {
    for (const [person, phone] of Object.entries(PHONES))
      sql.exec(
        "INSERT INTO person_phones (person_id, phone, set_by, set_at) VALUES (?, ?, 'test', 0)",
        person,
        phone,
      );
    for (const [person, note] of [
      ["cap", "My own note"],
      ["player", MATE_NOTE],
    ])
      sql.exec(
        "INSERT INTO availability (game_id, person_id, status, note, source, set_by, set_at, first_set_at) VALUES ('g1', ?, 'in', ?, 'web', ?, 0, 0)",
        person,
        note,
        person,
      );
    // Somebody whose name was never set carries an id as a name.
    sql.exec("UPDATE people SET name = ? WHERE id = 'alt'", people.alt.id);
    sql.exec(
      "INSERT INTO availability (game_id, person_id, status, source, set_by, set_at, first_set_at) VALUES ('g1', 'alt', 'in', 'web', 'alt', 0, 0)",
    );
    sql.exec(
      `INSERT INTO games (id, team_id, starts_at, ends_at, time_zone, local_date, local_time, opponent, source, status, goals_for, goals_against, created_at, updated_at)
       VALUES ('last', 't1', ?, ?, 'America/Los_Angeles', '2029-12-31', '05:00', 'Hogs', 'manual', 'final', 4, 2, 0, 0)`,
      now - 90_000,
      now - 86_400,
    );
  });
  await write(people.cap, {
    ...gathering({ place: "The lobby" }),
    game: "g1",
  });
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith(`/members/${people.cap.id}`))
      return Response.json({
        roles: people.cap.roles,
        user: { username: "Kim" },
      });
    if (url.endsWith("/roles"))
      return Response.json([
        { id: guildId, name: "everyone", permissions: "0" },
        { id: blue, name: "Blue", permissions: "0" },
      ]);
    if (url.endsWith(`/guilds/${guildId}`))
      return Response.json({
        id: guildId,
        name: "Ice Owls",
        owner_id: "100000000000000099",
      });
    if (url.includes("/users/@me/guilds") || url.includes("/guilds?"))
      return Response.json([]);
    throw new Error(`Unexpected request to ${url}`);
  });
  const { cookie, csrf } = await signedIn({ id: people.cap.id, name: "Kim" });
  const get = async (path: string) => {
    const url = new URL(path, "https://sharpen.example");
    url.searchParams.set("guild", guildId);
    const response = await SELF.fetch(url, { headers: { Cookie: cookie } });
    expect(response.status, path).toBe(200);
    return response.json();
  };
  const stored = [
    check(
      keepOf(profileQuery(guildId)),
      await get("/api/profile"),
      ALLOWED.profile,
    ),
    check(keepOf(homeQuery(guildId)), await get("/api/player"), ALLOWED.home),
    check(
      keepOf(scheduleQuery(guildId)),
      await get("/api/player/schedule?from=2029-12-20&to=2030-01-20"),
      ALLOWED.schedule,
    ),
    check(
      keepOf(gameQuery(guildId, "g1")),
      await get("/api/player/games/g1"),
      ALLOWED.game,
    ),
    check(
      keepOf(gameQuery(guildId, "last")),
      await get("/api/player/games/last"),
      ALLOWED.game,
    ),
  ];
  const me = (await get("/api/player/me")) as Parameters<
    typeof keepHeader.fields
  >[0];
  expect(me).toMatchObject({ phone: PHONES.cap, stats: expect.any(Array) });
  stored.push(check(keepHeader, me, HEADER));
  const text = stored.join("\n");
  // The answers had something to say.
  for (const shown of ["Bo", "Wolves", "Drinks", "My own note"])
    expect(text).toContain(shown);
  for (const secret of [
    csrf,
    MATE_NOTE,
    ...Object.values(PHONES),
    ...Object.values(people)
      .filter((person) => person !== people.cap)
      .map(({ id }) => id),
  ])
    expect(text).not.toContain(secret);
  // The reader's own id is in their own profile, and nowhere else.
  expect(stored.slice(1).join()).not.toContain(people.cap.id);
});

/**
 * An answer that fills every place of a list: `ID` names a value the app reads
 * as an identifier, a state or an address; every other text is words somebody
 * may have written.
 */
const OTHER = people.both.id;
const IDENTIFIERS = new Set(
  "id statsFor key kind type state stage status source teamId gameId personId askId rinkId sessionId hollowId target mvpPersonId opponentLogo teamLogo opponentTeamLogo teamColor opponentColor logo color role hone timeZone iceTimeZone guildId url urls stick-puck drop-in monday from to knownThrough through types region as goingAs defaultAs seat position slot numeral mvpNumeral jersey duties duty myAnswer audience time savePct score decidedIn maybe discord_id avatar preferred_hollow current_hollow team_id number role_ids logo_emoji_id logo_emoji_name label_color enabledModules icon session_id channel_id hollow_id actual_hollow_id outcome bite glide home away primary secondary".split(
    " ",
  ),
);
/** Writes another person's id into every text that is words. */
function mentioned(value: unknown, field = ""): unknown {
  if (typeof value === "string")
    return IDENTIFIERS.has(field) ? value : `${value} <@${OTHER}> ${OTHER}`;
  if (Array.isArray(value)) return value.map((item) => mentioned(item, field));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, mentioned(item, key)]),
  );
}

const teamRow = { id: "t1", name: "Blue" };
const row = {
  id: "g1",
  rink: "Rink 2",
  room: {
    label: "3",
    source: "rink",
    reportedAt: 1,
    revision: 1,
    canReport: true,
    reportedBy: "Reporter",
  },
  jersey: "dark",
  teamId: "t1",
  teamName: "Blue",
  opponent: "Wolves",
  opponentLogo: "/l.png",
  kind: "league",
  home: true,
  startsAt: now,
  endsAt: now + 3600,
  timeZone: "America/Los_Angeles",
  state: "scheduled",
  previousStartsAt: 1,
  reconfirm: false,
  place: "<:rink:100000000000000777> Rink 2",
  duties: ["pucks"],
  spot: "Line 1",
  clash: true,
  teamLogo: "/l.png",
  teamColor: "#000",
  opponentTeamLogo: "/l.png",
  opponentColor: "#000",
  mark: "No-show",
  mine: {
    status: "in",
    late: false,
    runningLate: { at: now, minutes: 5 },
    leavesEarly: false,
    note: "My own note",
    away: false,
    version: 1,
  },
  waitlist: { place: 1, seat: "skater" },
  clashWith: { id: "g2", name: "Hogs", startsAt: now, out: "Out" },
  result: {
    score: "Won 5–3",
    unofficial: false,
    goalsFor: 5,
    goalsAgainst: 3,
    decidedIn: "OT",
    forfeit: false,
    mvp: "Lee Most Valuable",
    mvpPersonId: "p2",
    mvpNumeral: "9",
  },
  dutyCount: { covered: 1, total: 2 },
  myLine: {
    goalie: false,
    goals: 1,
    assists: 1,
    points: 2,
    pim: 2,
    saves: 0,
    goalsAgainst: 0,
  },
  guest: {
    state: "asked",
    seat: "skater",
    position: "C",
    askId: "a",
    line: "line 2",
    until: 1,
    closesAt: 1,
    turnEnded: false,
  },
};
const event = {
  gameId: "g1",
  id: "e1",
  teamId: "t1",
  teamName: "Blue",
  timeZone: "America/Los_Angeles",
  myAnswerVersion: 1,
  title: "Drinks",
  startsAt: now,
  endsAt: now,
  place: "Back door",
  note: "Bring cash",
  cancelled: false,
  myAnswer: "in",
  canAnswer: true,
  counts: { in: 1, maybe: 1, out: 1 },
  game: {
    id: "g1",
    opponent: "Wolves",
    kind: "league",
    status: "scheduled",
    startsAt: now,
    endsAt: now,
    timeZone: "America/Los_Angeles",
    linkedStartsAt: now,
  },
};
const session = {
  key: "k",
  kind: "drop-in",
  kindName: "Drop-in",
  title: "Friday",
  rinkId: "r1",
  rinkName: "Iceplex",
  monday: "2029-12-31",
  startsAt: now,
  endsAt: now,
  surface: "Rink 1",
  lockerRooms: "1 and 2",
  gear: "Full",
  name: "Morning",
  group: "Adults",
  spots: "2 left",
  goingCount: 1,
  goingSkaters: 1,
  goingGoalies: 0,
  mine: true,
  as: "skater",
  state: "open",
  canGo: true,
  wentUntil: now,
  goingAs: ["skater"],
  defaultAs: "skater",
  source: { url: "https://x.example", areaName: "Seattle", timeZone: "UTC" },
};
const offer = {
  sessionId: "s1",
  gameId: "g1",
  description: "Before the game",
  startsAt: now,
  free: 1,
  hollow: "1/2",
  hollowId: "h1",
  expiresAt: now,
};
const { guest, ...plain } = row;
const ask = { ...guest, game: row };
const slot = {
  slot: "C",
  personId: "p2",
  name: "Lee",
  numeral: "9",
  position: "C",
  mine: false,
};
const hero = {
  stage: "final",
  lockerRoom: "3",
  jersey: "dark",
  until: now,
  game: row,
  events: [event],
  announcements: [
    {
      id: "a",
      gameId: "g1",
      audience: "team",
      createdAt: 1,
      updatedAt: 1,
      version: 1,
      dismissed: false,
      text: "Bring pucks",
      by: "Kim",
      canBlock: true,
    },
  ],
  counts: {
    skaters: { in: 1, max: 10 },
    goalies: { in: 1, max: 1 },
    waitlist: { skaters: 0, goalies: 0 },
  },
  lineup: { slot: "C", label: "L1", mates: [slot], goalie: slot },
};
const team = {
  ...teamRow,
  numeral: "19",
  logo: "/l.png",
  color: "#000",
  role: "C",
  hone: "plus",
  jerseyColors: {
    home: { primary: "#111111", secondary: "#222222" },
    away: { primary: "#333333", secondary: "#444444" },
  },
};
const envelope = {
  csrf: "secret-token",
  guildId,
  gameDay: true,
  now,
  timeZone: "America/Los_Angeles",
  serverClock: { serverSeconds: now, receivedAtMs: 0 },
};
const FULL = {
  home: {
    ...envelope,
    hero,
    stream: [
      { kind: "ask", actBy: 1, ask },
      { kind: "time-changed", actBy: 1, game: plain },
      { kind: "unanswered", actBy: 1, game: row },
      { kind: "game", actBy: null, startsAt: now, game: row },
      { kind: "ice", actBy: null, startsAt: now, session },
      { kind: "event", actBy: null, startsAt: now, event },
    ],
    availableIce: [session],
    lastGame: row,
    sharpening: [offer],
    teams: [teamRow],
  },
  schedule: {
    ...envelope,
    from: "2029-12-31",
    to: "2030-01-31",
    iceTimeZone: "UTC",
    teams: [teamRow],
    items: [
      { type: "game", startsAt: now, game: row },
      ...["accepted", "closed"].map((state) => ({
        type: "game",
        startsAt: now,
        game: { ...row, guest: { ...guest, state } },
      })),
      {
        type: "sharpening",
        startsAt: now,
        sessionId: "s1",
        description: "Before the game",
        slot: 1,
        hollow: "1/2",
      },
      { type: "ice", startsAt: now, session },
      { type: "event", startsAt: now, event },
    ],
    arenas: [
      {
        rinkId: "r1",
        name: "Iceplex",
        region: "north",
        count: 1,
        knownThrough: "2030-01-31",
        urls: {
          "stick-puck": "https://x.example",
          "drop-in": "https://x.example",
        },
      },
    ],
    regions: [{ id: "north", name: "North" }],
  },
  ice: {
    ...envelope,
    from: "2030-01-01",
    to: "2030-01-31",
    now,
    timeZone: "UTC",
    iceTimeZone: "UTC",
    areaName: "Seattle",
    status: "available",
    types: ["drop-in"],
    sessions: [session],
    arenas: [
      {
        rinkId: "r1",
        name: "Iceplex",
        region: "north",
        listings: [
          {
            kind: "drop-in",
            url: "https://x.example",
            weeks: [
              { monday: "2029-12-31", through: "2030-01-06", stale: false },
            ],
          },
        ],
      },
    ],
    regions: [{ id: "north", name: "North" }],
  },
  game: {
    ...envelope,
    statsFor: "p1",
    runningLate: true,
    lockerRoom: "3",
    jersey: "dark",
    rink: "Rink 2",
    room: row.room,
    game: row,
    hero,
    whoIsIn: {
      header: { skaters: { in: 1, max: 10 }, goalies: 1 },
      groups: [
        {
          key: "in",
          rows: [
            {
              ...slot,
              sub: true,
              late: true,
              lateMinutes: 5,
              leavesEarly: true,
              reconfirm: true,
              duties: ["pucks"],
              place: 1,
            },
          ],
        },
      ],
      gap: { maybe: "p2", maybeName: "Lee" },
      duties: [{ duty: "pucks", personId: "p2", name: "Lee" }],
      viewerIsSub: false,
      skatersTogether: true,
    },
    duties: [
      {
        duty: "pucks",
        personId: "p2",
        holder: "Lee",
        mine: false,
        mayPass: true,
        mayTake: true,
        version: 1,
      },
    ],
    sharpening: offer,
    ask,
    lineup: { lines: [{ label: "L1", slots: [slot] }], goalies: [slot] },
    played: {
      goalies: [{ ...slot, saves: 20, savePct: ".900" }],
      skaters: [{ ...slot, g: 1, a: 1, p: 2, pim: 4 }],
      goals: ["Lee"],
      goalRows: [
        {
          period: 1,
          overtime: true,
          time: "1:00",
          scorer: "Lee",
          numeral: "9",
          mine: false,
          assists: ["Kim"],
        },
      ],
    },
    opponent: {
      name: "Wolves",
      skaters: [{ name: "Max", games: 3, goals: 1, assists: 1, points: 2 }],
    },
  },
  profile: {
    ...envelope,
    enabledModules: ["team"],
    administrator: false,
    manager: false,
    operator: false,
    scheduler: false,
    settings: false,
    gameday: true,
    player: true,
    server: {
      id: guildId,
      name: "Ice Owls",
      icon: "/i.png",
      member: true,
      administrator: false,
      manager: false,
      operator: false,
      scheduler: false,
    },
    hollows: [
      {
        id: "h1",
        label: "1/2",
        kind: "standard",
        guide: {
          position: "all",
          bite: 3,
          glide: 3,
          summary: "Even",
          source: "Shop",
        },
      },
    ],
    teams: [
      {
        ...teamRow,
        role_ids: ["1"],
        logo_emoji_id: "1",
        logo_emoji_name: "blue",
        label_color: "#000",
      },
    ],
    profile: {
      discord_id: people.cap.id,
      discord_name: "Kim",
      name: "Kim",
      avatar: "abc",
      registered_at: 1,
      preferred_hollow: "h1",
      current_hollow: "h1",
      team_name: "Blue",
      person: {
        id: "p1",
        name: "Kim",
        number: "19",
        team_id: "t1",
        team_override: "Reds",
      },
      team: {
        ...teamRow,
        role_ids: ["1"],
        logo_emoji_id: "1",
        logo_emoji_name: "blue",
        label_color: "#000",
      },
      codes: [{ code: "SECRETCODE" }],
      reservations: [
        {
          session_id: "s1",
          description: "Before the game",
          channel_id: "1",
          starts_at: 1,
          session_starts_at: 1,
          slot: 1,
          hollow_id: "h1",
          completed_at: 1,
          actual_hollow_id: "h1",
          actual_cycles_per_blade: 1,
          actual_pairs: 1,
          outcome: "done",
          cancelled: 0,
          hollow_change: 0,
        },
      ],
      history: [
        {
          id: "1",
          session_id: "s1",
          description: "Before the game",
          hollow_id: "h1",
          created_at: 1,
          cycles: 1,
          passes_per_blade: 1,
        },
      ],
      used_hollows: [{ hollow_id: "h1", completed: 1, last_used: 1 }],
    },
  },
  header: {
    ...envelope,
    personId: "p1",
    name: "Kim",
    numeral: "19",
    phone: "+12065550142",
    registration: { number: "19", memberships: [team] },
    teams: [team],
    accessAsks: [],
  },
  apps: {
    installUrl: "https://discord.com/install",
    apps: [
      {
        id: "player",
        name: "Stride",
        route: "/player",
        embedded: "frame",
        fallback: true,
        servers: [
          {
            guildId,
            name: "Ice Owls",
            icon: "/i.png",
            identity: {
              name: "Pat Rivers",
              number: "19",
              jersey: {
                jerseyColors: {
                  home: { primary: "#1f6feb", secondary: "#ffffff" },
                  away: { primary: "#ffffff", secondary: "#1f6feb" },
                },
              },
            },
            context: "vs Northshore",
            today: true,
            teams: [{ id: "t1", name: "Owls" }],
          },
        ],
      },
    ],
  },
  servers: {
    servers: [
      {
        id: guildId,
        name: "Ice Owls",
        icon: "/i.png",
        member: true,
        administrator: false,
        manager: false,
        operator: false,
        scheduler: false,
      },
    ],
    installUrl: "https://discord.com/install",
  },
};

describe.each([
  ["header", keepHeader],
  ["apps", keepOf(appsQuery())],
  ["servers", keepOf(serversQuery(true))],
  ["profile", keepOf(profileQuery(guildId))],
  ["home", keepOf(homeQuery(guildId))],
  ["schedule", keepOf(scheduleQuery(guildId))],
  ["game", keepOf(gameQuery(guildId, "g1"))],
  ["ice", keepOf(iceQuery(guildId, { from: "2030-01-01", to: "2030-01-31" }))],
] as [keyof typeof FULL, Kept<unknown>][])(
  "%s, with everything in it",
  (name, keep) => {
    const kept = () => check(keep, FULL[name], ALLOWED[name]);

    it("keeps the listed fields, each of them filled here", () => {
      const text = kept();
      const filled = new Set(paths(keptOf(keep, FULL[name])));
      expect(ALLOWED[name].filter((path) => !filled.has(path))).toEqual([]);
      for (const secret of [
        "secret-token",
        "SECRETCODE",
        "No-show",
        "Reporter",
        "canBlock",
        "discord.com/install",
        "+12065550142",
      ])
        expect(text).not.toContain(secret);
    });

    it("keeps nobody else's id, whatever somebody wrote", () => {
      const text = JSON.stringify(keptOf(keep, mentioned(FULL[name])));
      expect(text).not.toContain(OTHER);
      if (name === "game") expect(text).toContain("<:rink:100000000000000777>");
    });
  },
);

it("names the most valuable player only in what ends a day after the game", () => {
  const text = (keep: Kept<unknown>, answer: unknown) =>
    JSON.stringify(keptOf(keep, answer));
  const home = keepOf(homeQuery(guildId)) as unknown as Kept<unknown>;
  const schedule = keepOf(scheduleQuery(guildId)) as unknown as Kept<unknown>;
  expect(text(schedule, FULL.schedule)).not.toContain("Most Valuable");
  expect(text(home, { ...FULL.home, hero: null })).not.toContain(
    "Most Valuable",
  );
  expect(text(home, FULL.home)).toContain("Most Valuable");
  const day = 86_400_000;
  expect(home.until(FULL.home, row.endsAt * 1000)).toBe(
    row.endsAt * 1000 + day,
  );
});

it("keeps the reader's note until the game is over", () => {
  if (keepGame === "never") throw new Error("This read keeps nothing.");
  const over = {
    ...FULL.game,
    game: { ...row, state: "final" },
    hero: null,
    ask: null,
  };
  const open = keptOf(keepGame, FULL.game) as Parameters<
    typeof keepGame.restore
  >[0];
  expect(JSON.stringify(open)).toContain("My own note");
  const noted = JSON.stringify(
    keptOf(keepGame, { ...over, hero: { ...hero, game: over.game } }),
  );
  expect(noted).not.toContain("My own note");
  const restored = keepGame.restore(open) as PlayerGame & { csrf: string };
  expect(restored.csrf).toBe("");
  expect(restored.lineup?.lines[0]?.slots[0]?.personId).toBe("p2");
});
