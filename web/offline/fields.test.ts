import { SELF } from "cloudflare:test";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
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
import { gameQuery, homeQuery, scheduleQuery } from "../apps/player/api";
import { keepGame, keepHeader } from "../apps/player/keep";
import { profileQuery, serversQuery } from "../client";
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
  "id rink room.label room.source room.reportedBy room.reportedAt room.revision room.canReport jersey teamId teamName opponent opponentLogo kind home startsAt endsAt timeZone state previousStartsAt reconfirm place duties spot clash teamLogo teamColor opponentTeamLogo opponentColor mark mine.status mine.late mine.runningLate.at mine.runningLate.minutes mine.leavesEarly mine.note mine.away mine.version waitlist.place waitlist.seat clashWith.id clashWith.name clashWith.startsAt clashWith.out result.score result.unofficial result.goalsFor result.goalsAgainst result.decidedIn result.forfeit result.mvp result.mvpPersonId result.mvpNumeral dutyCount.covered dutyCount.total myLine.goalie myLine.goals myLine.assists myLine.points myLine.pim myLine.saves myLine.goalsAgainst guest.state guest.seat guest.position guest.askId guest.until guest.closesAt guest.turnEnded".split(
    " ",
  );
const EVENT =
  "gameId id teamId teamName timeZone myAnswerVersion title startsAt endsAt place cancelled myAnswer canAnswer note counts.in counts.maybe counts.out game.id game.opponent game.kind game.status game.startsAt game.endsAt game.timeZone game.linkedStartsAt".split(
    " ",
  );
const under = (path: string, fields: string[]) =>
  fields.map((field) => `${path}.${field}`);
const ASK = [
  ..."seat position askId until closesAt turnEnded".split(" "),
  ...under("game", ROW),
];
const HERO = [
  ..."stage lockerRoom jersey until counts.skaters.in counts.skaters.max counts.goalies.in counts.goalies.max counts.waitlist.skaters counts.waitlist.goalies lineup.slot lineup.label lineup.mates.slot lineup.mates.personId lineup.mates.name lineup.mates.numeral lineup.mates.position lineup.goalie.personId lineup.goalie.name lineup.goalie.numeral".split(
    " ",
  ),
  ...under("game", ROW),
  ...under("events", EVENT),
  ...under(
    "announcements",
    "id gameId audience createdAt updatedAt version dismissed text by".split(
      " ",
    ),
  ),
];
const COMMON =
  "guildId serverClock.serverSeconds serverClock.receivedAtMs gameDay now timeZone".split(
    " ",
  );
const ALLOWED = {
  servers:
    "servers.id servers.name servers.icon servers.member servers.administrator servers.manager servers.operator servers.scheduler".split(
      " ",
    ),
  profile:
    "now timeZone enabledModules administrator manager operator scheduler settings gameday player guildId hollows.id hollows.label hollows.kind hollows.guide.position hollows.guide.bite hollows.guide.glide hollows.guide.summary hollows.guide.source clock.serverSeconds clock.receivedAtMs server.id server.name server.icon server.member server.administrator server.manager server.operator server.scheduler teams.id teams.name teams.role_ids teams.logo_emoji_id teams.logo_emoji_name teams.label_color profile.discord_id profile.discord_name profile.avatar profile.registered_at profile.preferred_hollow profile.current_hollow profile.team_name profile.person.id profile.person.name profile.person.number profile.person.team_id profile.person.team_override profile.team.id profile.team.name profile.team.role_ids profile.team.logo_emoji_id profile.team.logo_emoji_name profile.team.label_color ".split(
      " ",
    ),
  home: [
    ...COMMON,
    "teams.id",
    "teams.name",
    "stream.kind",
    "stream.actBy",
    "stream.startsAt",
    ...under("hero", HERO),
    ...under("stream.game", ROW),
    ...under("stream.event", EVENT),
    ...under("lastGame", ROW),
  ],
  schedule: [
    ...COMMON,
    "from",
    "to",
    "iceTimeZone",
    "teams.id",
    "teams.name",
    "items.type",
    "items.startsAt",
    ...under("items.game", ROW),
    ...under("items.event", EVENT),
  ],
  game: [
    ...COMMON,
    ..."statsFor runningLate lockerRoom jersey rink room.label room.source room.reportedBy room.reportedAt room.revision room.canReport duties.duty duties.personId duties.mine duties.mayPass duties.holder".split(
      " ",
    ),
    ...under("game", ROW),
    ...under("hero", HERO),
    ...under("ask", ASK),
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
const HEADER = [
  ..."guildId serverClock.serverSeconds serverClock.receivedAtMs personId name numeral timeZone".split(
    " ",
  ),
  ...["teams", "memberships"].flatMap((list) =>
    "id name numeral logo color role hone jerseyColors.home jerseyColors.away jerseyColors.light jerseyColors.dark"
      .split(" ")
      .map((field) => `${list}.${field}`),
  ),
];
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
  | Kept<Data, Fields>
  | KeptPart<Data, unknown, Fields>;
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
  const keepOf = <Data, Fields, Key extends readonly unknown[]>({
    ahead: { keep },
  }: {
    ahead: Ahead<Data, Fields, Key>;
  }) => {
    if (keep === "never") throw new Error("This read keeps nothing.");
    return keep;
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

it("keeps only listed fields of the server list", () => {
  const { keep } = serversQuery(true).ahead;
  if (keep === "never") throw new Error("This read keeps nothing.");
  check(
    keep,
    {
      servers: [
        { id: guildId, name: "Ice Owls", icon: null, member: true },
        { id: "1", name: "Hogs", manager: true, operator: false },
      ],
      installUrl: "https://discord.com/install",
    },
    ALLOWED.servers,
  );
});

it("keeps only listed fields of a game with everything in it", () => {
  const slot = {
    slot: "C",
    personId: "p2",
    name: `Lee <@${people.both.id}>`,
    numeral: "9",
    position: "C",
    mine: false,
  };
  const row = {
    id: "g1",
    teamId: "t1",
    startsAt: now,
    endsAt: now + 3600,
    mark: "No-show",
    room: { label: "3", reportedBy: "Reporter", canReport: true },
    mine: { status: "in", runningLate: { at: now, minutes: 5 } },
    waitlist: { place: 1, seat: "skater" },
    clashWith: { id: "g2", name: "Hogs", startsAt: now, out: "Out" },
    result: { score: "Won 5–3", mvp: "Lee" },
    dutyCount: { covered: 1, total: 2 },
    myLine: { goals: 1, pim: 2 },
    guest: { state: "asked", askId: "a" },
  };
  const full = {
    csrf: "secret-token",
    guildId,
    room: row.room,
    game: row,
    hero: {
      stage: "final",
      game: row,
      counts: {
        skaters: { in: 1, max: null },
        goalies: { in: 1, max: 1 },
        waitlist: { skaters: 0, goalies: 0 },
      },
      announcements: [
        {
          id: "a",
          text: `Ask <@${people.both.id}>`,
          by: "Kim",
          canBlock: true,
        },
      ],
      lineup: { slot: "C", label: "L1", mates: [slot], goalie: slot },
    },
    whoIsIn: {
      header: { skaters: { in: 1, max: null }, goalies: 1 },
      groups: [{ key: "in", rows: [{ ...slot, late: true }] }],
      gap: { maybe: "p2", maybeName: "Lee" },
      duties: [{ duty: "pucks", personId: "p2", name: "Lee" }],
      viewerIsSub: false,
    },
    duties: [{ duty: "pucks", personId: "p2", holder: "Lee", mine: false }],
    sharpening: null,
    ask: { askId: "a", seat: "skater", game: row },
    lineup: { lines: [{ label: "L1", slots: [slot] }], goalies: [slot] },
    played: {
      goalies: [{ ...slot, saves: 20 }],
      skaters: [{ ...slot, g: 1, a: 1, p: 2, pim: 4 }],
      goals: ["Lee"],
      goalRows: [{ period: 1, time: "1:00", scorer: "Lee", assists: ["Kim"] }],
    },
    opponent: { name: "Wolves", skaters: [{ name: "Max", games: 3 }] },
  };
  if (keepGame === "never") throw new Error("This read keeps nothing.");
  const text = check(keepGame, full, ALLOWED.game);
  for (const secret of [
    "secret-token",
    "No-show",
    "Reporter",
    "canBlock",
    people.both.id,
  ])
    expect(text).not.toContain(secret);
  const restored = keepGame.restore(
    keptOf(keepGame, full) as Parameters<typeof keepGame.restore>[0],
  ) as PlayerGame & { csrf: string };
  expect(restored.csrf).toBe("");
  expect(restored.lineup?.lines[0]?.slots[0]?.personId).toBe("p2");
});
