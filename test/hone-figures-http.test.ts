import { env, runInDurableObject, SELF } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";
import { forgetFilm } from "../src/team/coaching/forget";
import { markForgotten } from "../src/team/coaching/forgotten";
import type {
  FiguresAnswer,
  SeasonAnswer,
} from "../src/team/coaching/record/figures";
import {
  type Head,
  headKey,
  type PartName,
  type PathRow,
  recordKey,
  type Shift,
  type Tally,
  unpackPart,
} from "../src/team/coaching/record/form";
import { writeNumbers } from "../src/team/coaching/record/numbers";
import { Busy, Places } from "../src/team/coaching/record/places";
import list from "../src/team/coaching/record/stats.json";
import { archivePrefix } from "../src/team/coaching/replays";
import { teamModule } from "../src/team/module";
import madeUp from "./fixtures/record/made-up.json";
import { guildId, userId, workshop } from "./helpers";
import { signedIn } from "./session";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const member = "100000000000000011",
  alternate = "100000000000000012",
  admin = "100000000000000013",
  other = "100000000000000014",
  captain = "100000000000000015",
  teammate = "200000000000000002";
const job = "10000000-0000-4000-8000-000000000001";
const full = `game-${job}`;
const prefix = archivePrefix(guildId, "t", job, true);
const job2 = "10000000-0000-4000-8000-000000000002";
const film = () => (env as Env).HONE_FILM;
const db = <T>(fn: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, state) => fn(state.storage.sql));

const head = {
  ...madeUp.head,
  parts: {
    ...madeUp.head.parts,
    tally: {
      make: "0123456789ab",
      of: { code: "made-up-1" },
      from: {
        shifts: madeUp.head.parts.shifts.make,
        paths: madeUp.head.parts.paths.make,
      },
      files: 1,
    },
  },
} as unknown as Head;
const files = madeUp.files as unknown as Record<
  PartName,
  Record<string, string>
>;
const raw = (gz: string) =>
  Uint8Array.from(atob(gz), (c) => c.charCodeAt(0)).buffer;
const pack = (value: unknown) =>
  new Response(
    new Blob([JSON.stringify(value)])
      .stream()
      .pipeThrough(new CompressionStream("gzip")),
  ).arrayBuffer();

// Path 1 is 22, path 2 the teammate 10. Play starts at 10.0: the first shift of each is the warm-up.
const shift = (id: number, path: number, on: number, off: number) => ({
  ...{ id, side: "a", kind: "skater", on, off },
  parts: [[path, on, off]],
  sure: [[95, off - on + 1]],
  fill: [],
});
const shifts = [
  shift(1, 1, 50, 90),
  shift(11, 1, 100, 200),
  shift(12, 1, 260, 290),
  shift(13, 1, 300, 450),
  shift(14, 1, 470, 500),
  shift(15, 1, 520, 690),
  shift(2, 2, 0, 90),
  shift(22, 2, 150, 200),
] as unknown as Shift[];
const clock = { periods: [{ from: 100, to: 700, left: "a" }], stops: [] };
const rows = [
  [1, 22, 1, 50, 95, 50, 690],
  [2, 10, 1, 40, 94, 0, 350],
] as unknown as Parameters<typeof writeNumbers>[3];

const inPlay = [11, 12, 13, 14, 15];
/**
 * Every sum of 1000 moments. Shift 12 is the slow and the still one. Shift 15 has a fast early part and no
 * `late`: it must not be in that ratio.
 */
const value = (shift: number, sum: string) => {
  if (sum === "early") return shift === 15 ? 9000 : 1000;
  if (sum === "late" || sum === "long") return shift === 12 ? 100 : 600;
  return shift === 12 ? 900 : 100 + shift;
};
const tally: Tally = {
  list: list.version,
  keys: list.sums.map((s) => s.key),
  rows: [0, ...inPlay, 22].flatMap((id) =>
    list.sums.flatMap(({ key }, at): Tally["rows"] =>
      key === "late" && id === 15 ? [] : [[id, 1, at, value(id, key), 1000]],
    ),
  ),
  bins: [0, ...inPlay, 22].flatMap((id) =>
    list.sums.map((_, at): Tally["bins"][number] => [
      ...([id, 1, at] as [number, number, number]),
      Array.from({ length: 16 }, (_, i) => (i === 4 ? 400 : 0)),
    ]),
  ),
};

const put = (name: PartName, data: ArrayBuffer, n = 0, at = prefix) => {
  const { make, files: many } = head.parts[name] ?? { make: "", files: 0 };
  return film().put(recordKey(at, name, make, n, many), data, {
    customMetadata: name === "tally" ? { side: "a" } : undefined,
  });
};

async function setup() {
  await workshop().bootstrap(guildId);
  const now = Math.floor(Date.now() / 1000);
  await runInDurableObject(workshop(), (_, state) => {
    const { kv, sql } = state.storage;
    kv.put("settings", {
      ...kv.get<Record<string, unknown>>("settings"),
      alternateRoleId: alternate,
      captainRoleId: captain,
    });
    sql.exec("INSERT INTO teams(id,name) VALUES ('t','Blue'),('u','White')");
    sql.exec(
      "INSERT INTO team_roles(team_id,role_id,confirmed_by,confirmed_at) VALUES ('t',?,'test',0),('u',?,'test',0)",
      ...[member, other],
    );
    sql.exec("INSERT INTO people(id,name) VALUES ('p','Skater'),('q','Mate')");
    sql.exec(
      "INSERT INTO profiles(discord_id,person_id,roles) VALUES (?,'p',?),(?,'q',?)",
      ...[userId, JSON.stringify([member])],
      ...[teammate, JSON.stringify([member])],
    );
    sql.exec(
      "INSERT INTO team_hone(team_id,enabled,plus_enabled,plus_granted) VALUES ('t',1,1,1),('u',1,1,1)",
    );
    sql.exec(
      `INSERT INTO games(id,team_id,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,status,created_at,updated_at)
        VALUES ('game','t',?1,?1+3600,'America/Los_Angeles','2030-01-01','02:00','Red','manual','final',?1,?1)`,
      now - 7200,
    );
    sql.exec(
      `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,home_ref,away_ref,home_name,away_name,our_side,request,quote,active,coverage)
        VALUES (?1,'t','game','f','own','game','p','complete',?2,?2,?2,?2+3600,'t',json_array('name','red'),'Blue','Red','home','{}','{}',1,?3)`,
      ...[job, now - 7200],
      JSON.stringify({ complete: false, replay: { parts: 3, mapped: true } }),
    );
    sql.exec(
      "UPDATE hone_studies SET home_color=1,away_color=6 WHERE source=?",
      full,
    );
    sql.exec(
      "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES (?1,22,'p',0),(?1,10,'q',0)",
      job,
    );
  });
  await film().put(headKey(prefix), JSON.stringify(head));
  for (const [name, some] of Object.entries(files))
    for (const [n, gz] of Object.entries(some))
      await put(name as PartName, raw(gz), Number(n));
  await put("shifts", await pack(shifts));
  await put("clock", await pack(clock));
  await put("tally", await pack(tally));
  const paths = (await unpackPart(
    "paths",
    raw(files.paths[0] ?? ""),
    head,
  )) as PathRow[];
  await db((sql) =>
    expect(writeNumbers(sql, "t", full, rows, { paths, shifts })).toBe(true),
  );

  let roles = [member];
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith(`/guilds/${guildId}/members/${userId}`))
      return Response.json({ roles, user: { username: "Skater" } });
    if (url.endsWith(`/guilds/${guildId}/roles`))
      return Response.json([
        { id: guildId, name: "Everyone", permissions: "0" },
        { id: admin, name: "Admin", permissions: "8" },
      ]);
    if (url.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: "100000000000000099" });
    throw new Error("Unexpected provider request");
  });
  const session = await signedIn({ id: userId });
  const get = (
    query: string,
    { app = "player", team = "t", path = "figures", cookie = true } = {},
  ) =>
    SELF.fetch(
      `https://sharpen.example/api/${app}/hone/${path}?guild=${guildId}&team=${team}&id=${full}${query}`,
      { headers: cookie ? { Cookie: session.cookie } : {} },
    );
  const read = async <T>(path: string) => {
    const at = `https://sharpen.example/api/${path}&guild=${guildId}`;
    const reply = await SELF.fetch(at, {
      headers: { Cookie: session.cookie },
    });
    expect(reply.status, path).toBe(200);
    return (await reply.json()) as T;
  };
  const post = (body: object, token = session.csrf, id = full) =>
    SELF.fetch(
      `https://sharpen.example/api/gameday/hone/number?guild=${guildId}&team=t&id=${id}`,
      {
        method: "POST",
        headers: {
          Cookie: session.cookie,
          Origin: "https://sharpen.example",
          "Content-Type": "application/json",
          "X-CSRF-Token": token,
        },
        body: JSON.stringify(body),
      },
    );
  return {
    get,
    read,
    post,
    as: (...next: string[]) => {
      roles = next;
    },
  };
}
type Get = Awaited<ReturnType<typeof setup>>["get"];

/** The same film once more, a day before: a season's figures start at two. */
async function another() {
  const at = archivePrefix(guildId, "t", job2, true);
  const then = Math.floor(Date.now() / 1000) - 93_600;
  await db((sql) => {
    sql.exec(
      `INSERT INTO games(id,team_id,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,status,created_at,updated_at)
        VALUES ('game2','t',?1,?1+3600,'America/Los_Angeles','2029-12-31','02:00','Red','manual','final',?1,?1)`,
      then,
    );
    sql.exec(
      `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,home_ref,away_ref,home_name,away_name,our_side,request,quote,active,coverage)
        VALUES (?1,'t','game2','f2','own','game','p','complete',?2,?2,?2,?2+3600,'t',json_array('name','red'),'Blue','Red','home','{}','{}',1,?3)`,
      ...[job2, then],
      JSON.stringify({ complete: false, replay: { parts: 3, mapped: true } }),
    );
    sql.exec(
      "UPDATE hone_studies SET home_color=1,away_color=6 WHERE source=?",
      `game-${job2}`,
    );
    sql.exec(
      "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES (?1,22,'p',0),(?1,10,'q',0)",
      job2,
    );
  });
  await film().put(headKey(at), JSON.stringify(head));
  for (const [name, some] of Object.entries(files))
    for (const [n, gz] of Object.entries(some))
      await put(name as PartName, raw(gz), Number(n), at);
  await put("shifts", await pack(shifts), 0, at);
  await put("clock", await pack(clock), 0, at);
  await put("tally", await pack(tally), 0, at);
  const paths = (await unpackPart(
    "paths",
    raw(files.paths[0] ?? ""),
    head,
  )) as PathRow[];
  await db((sql) =>
    expect(
      writeNumbers(sql, "t", `game-${job2}`, rows, { paths, shifts }),
    ).toBe(true),
  );
}

const jersey = (number: number, color = 1) =>
  `&number=${number}&color=${color}`;
async function text(reply: Promise<Response>) {
  const response = await reply;
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  return response.text();
}
const answer = async (reply: Promise<Response>) =>
  JSON.parse(await text(reply)) as FiguresAnswer;
const rowsOf = (got: FiguresAnswer, id: string) =>
  got.figures.filter((f) => f.id === id);
const one = (got: FiguresAnswer, id: string) => rowsOf(got, id)[0];
const withHim = (number: number, mate: string) => ({
  ...{ id: "together", name: "Time together", unit: "seconds" },
  ...{ value: 5, low: null, high: null },
  ...{ with: number, mate },
});
/** Refused a player's numbers: the very bytes of asking for nobody. */
async function teamOnly(get: Get, query: string, app = "player") {
  const nobody = await text(get("", { app }));
  expect(await text(get(query, { app })), query).toBe(nobody);
  const got = JSON.parse(nobody) as FiguresAnswer;
  expect(got.about).toBe("team");
  expect(got.figures.some((f) => f.moments || f.with || f.mate)).toBe(false);
}

describe("The counted numbers of one film", () => {
  it("answers a player's own, with the shifts that make them and no warm-up", async () => {
    const { get } = await setup();
    const got = await answer(get(jersey(22)));
    expect(got.about).toBe("player");
    const order = list.stats.map((s) => s.id);
    const at = got.figures.map((f) => order.indexOf(f.id));
    expect(at).toEqual([...at].sort((a, b) => a - b));
    for (const f of got.figures) {
      expect(Object.keys(f)).not.toContain("chances");
      expect(f.moments?.length ?? 1).toBeGreaterThan(0);
      expect(f.moments?.length ?? 0).toBeLessThanOrEqual(3);
    }
    // The three longest.
    expect(one(got, "shift")?.moments).toEqual([
      [10, 20],
      [30, 45],
      [52, 69],
    ]);
    // Four rests in play; with the warm-up there would be five, and a number.
    expect(one(got, "rest")).toMatchObject({ value: null, why: "few" });
    expect(one(got, "rest")?.moments).toBeUndefined();
    expect(one(got, "double")).toMatchObject({ value: 4 });
    expect(one(got, "double")?.moments).toEqual([
      [26, 45],
      [30, 50],
      [47, 69],
    ]);
    expect(rowsOf(got, "together")).toEqual([withHim(10, "Mate")]);
    // Shift 15 has no `late`, so its early part is not in the ratio: with it, under 0.2.
    expect(one(got, "late")?.value).toBeCloseTo(0.475);
    expect(one(got, "late")?.moments).toEqual([[26, 29]]);
    expect(one(got, "still")?.moments).toContainEqual([26, 29]);
    expect(one(got, "crowd")?.moments).toContainEqual([26, 29]);
    for (const id of ["long", "sprints", "top"])
      expect(one(got, id)?.moments?.length, id).toBeGreaterThan(0);
    expect(one(got, "shifts")?.moments).toBeUndefined();
    expect(one(got, "pace")?.value).toHaveLength(4);
  });

  it("answers the team's with nobody picked, without moments", async () => {
    const { get } = await setup();
    const got = await answer(get(""));
    expect(got.about).toBe("team");
    expect(one(got, "long_wide")?.value).toHaveLength(2);
    expect(rowsOf(got, "faceoffs")).toHaveLength(9);
    expect(got.figures.some((f) => f.moments || f.with)).toBe(false);
    for (const id of ["shift", "together", "goalie"])
      expect(one(got, id)).toBeUndefined();
  });

  it("gives a player only the team's for a teammate, an opponent and a number nobody wears", async () => {
    const { get } = await setup();
    for (const query of [jersey(10), jersey(10, 6), jersey(22, 6), jersey(77)])
      await teamOnly(get, query);
  });

  it.each([
    ["Captain", captain],
    ["Alternate", alternate],
  ])(
    "gives the %s any of ours, and the team's for an opponent",
    async (_, role) => {
      const { get, as } = await setup();
      as(member, role);
      const app = "gameday";
      const mate = await answer(get(jersey(10), { app }));
      expect(mate.about).toBe("player");
      expect(rowsOf(mate, "together")).toEqual([withHim(22, "Skater")]);
      expect((await answer(get(jersey(22), { app }))).about).toBe("player");
      for (const query of [jersey(10, 6), jersey(22, 6), jersey(77)])
        await teamOnly(get, query, app);
      // In Discord's player app a Captain is a player like any other.
      await teamOnly(get, jersey(10));
    },
  );

  it.each([
    [
      "left",
      (sql: SqlStorage) =>
        sql.exec("UPDATE profiles SET roles='[]' WHERE person_id='q'"),
    ],
    ["was forgotten", (sql: SqlStorage) => forgetFilm(sql, "q", 1)],
    [
      "was left out",
      (sql: SqlStorage) =>
        sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES ('q',1)"),
    ],
    [
      "was closed by their number",
      (sql: SqlStorage) =>
        markForgotten(
          sql,
          { team_id: "t", film: full, number: 10, color: 1 },
          0,
        ),
    ],
    [
      "has no number",
      (sql: SqlStorage) =>
        sql.exec("DELETE FROM hone_numbers WHERE person_id='q'"),
    ],
    [
      "left, and whose number is disputed",
      (sql: SqlStorage) => {
        sql.exec("UPDATE profiles SET roles='[]' WHERE person_id='q'");
        sql.exec("UPDATE hone_numbers SET disputed=1 WHERE person_id='q'");
      },
    ],
  ])("tells nobody of a person who %s", async (_, close) => {
    const { get, as } = await setup();
    as(member, captain);
    const app = "gameday";
    await db(close);
    await teamOnly(get, jersey(10), app);
    expect(rowsOf(await answer(get(jersey(22), { app })), "together")).toEqual(
      [],
    );
  });

  it("names nobody beside a number that somebody wore who has left", async () => {
    const { get, as } = await setup();
    as(member, captain);
    const mates = async () =>
      rowsOf(await answer(get(jersey(22), { app: "gameday" })), "together");
    expect(await mates()).toEqual([withHim(10, "Mate")]);
    await db((sql) => {
      sql.exec("INSERT INTO people(id,name) VALUES ('x','Gone')");
      sql.exec(
        "INSERT INTO hone_numbers(job,number,person_id,goalie,color) VALUES (?1,10,'x',0,1)",
        job,
      );
    });
    const [row] = await mates();
    expect(row).toMatchObject({ with: 10 });
    expect(row).not.toHaveProperty("mate");
  });

  it("follows a corrected number and a merged person", async () => {
    const { get } = await setup();
    await db((sql) => {
      sql.exec("UPDATE hone_numbers SET number=30 WHERE person_id='p'");
    });
    await teamOnly(get, jersey(22));
    await db((sql) => {
      sql.exec("UPDATE hone_numbers SET number=22 WHERE person_id='p'");
    });
    expect((await answer(get(jersey(22)))).about).toBe("player");
    await db((sql) => {
      sql.exec("UPDATE people SET merged_into='q' WHERE id='p'");
    });
    await teamOnly(get, jersey(22));
  });

  it("refuses whom the replay refuses, in the same words", async () => {
    const { get, as } = await setup();
    const both = async (options: Parameters<Get>[1], status?: number) => {
      const replay = await get("&record=head", { ...options, path: "replay" });
      const figures = await get(jersey(22), options);
      expect(figures.status).toBe(replay.status);
      const [said, expected] = [await figures.text(), await replay.text()];
      if (figures.status !== 200) expect(said).toBe(expected);
      if (status) expect(figures.status).toBe(status);
    };
    // Another team, a manager's dashboard, a player in Rally, nobody signed in.
    await both({ team: "u" }, 404);
    await both({ app: "team" }, 404);
    await both({ app: "gameday" }, 404);
    await both({ cookie: false }, 401);
    for (const query of ["&number=22", "&color=1", jersey(22, 0), "&id=x"])
      expect((await get(query)).status, query).toBe(404);
    // An administrator who is on no team.
    as(admin);
    await both({ app: "team" }, 404);
    await both({});
    as(member);
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_enabled=0");
    });
    await both({}, 404);
  });

  it("gives nothing of the numbers the list leaves out", async () => {
    const { get } = await setup();
    const first = [
      ..."spread long_wide lines change faceoffs ready".split(" "),
      ..."shift shifts ice rest double together".split(" "),
    ];
    const ids = async (query: string) =>
      new Set((await answer(get(query))).figures.map((f) => f.id));
    expect(list.stats.slice(0, 12).map((s) => s.id)).toEqual(first);
    const rest = list.stats.splice(12);
    try {
      for (const id of [...(await ids("")), ...(await ids(jersey(22)))])
        expect(first).toContain(id);
    } finally {
      list.stats.push(...rest);
    }
    expect((await ids(jersey(22))).has("late")).toBe(true);
  });

  it("sends with each number its name and unit, and the bounds of the speeds in mph", async () => {
    const { get } = await setup();
    for (const query of ["", jersey(22)])
      for (const f of (await answer(get(query))).figures) {
        const stat = list.stats.find((s) => s.id === f.id);
        expect([f.name, f.unit], f.id).toEqual([stat?.name, stat?.unit]);
        expect(f.bounds, f.id).toEqual(
          f.id === "pace" ? [2, 7, 12] : undefined,
        );
      }
  });

  it("gives shares of time at each speed that add up to 100", async () => {
    const { get } = await setup();
    // Eight sweaters, so that there is a usual to pull toward, and 22 far from it.
    const numbers = [22, 10, 31, 32, 33, 34, 35, 36];
    const each = 6;
    const many = numbers.flatMap((_, i) =>
      Array.from({ length: each }, (_, k) => {
        const on = 100 + k * 100;
        return shift(1 + i * each + k, i + 1, on, on + 98);
      }),
    ) as unknown as Shift[];
    const paths = numbers.map((_, i) => [
      ...[i + 1, "skater", 95, "a", 95, 0, 700],
    ]) as unknown as PathRow[];
    const speeds = ["still", "slow", "middle", "fast"];
    const top = (i: number, sum: string) =>
      (i ? [125, 485, 300, 90] : [700, 100, 106, 94])[speeds.indexOf(sum)] ??
      500;
    await put("paths", await pack(paths));
    await put("shifts", await pack(many));
    await put(
      "tally",
      await pack({
        ...tally,
        rows: many.flatMap(({ id }) =>
          list.sums.map(({ key }, at) => [
            ...[id, 1, at, top(Math.floor((id - 1) / each), key), 1000],
          ]),
        ),
        bins: [],
      }),
    );
    await db((sql) =>
      writeNumbers(
        sql,
        "t",
        full,
        numbers.map((number, i) => [
          ...[i + 1, number, 1, 50, 95, 0, 700],
        ]) as unknown as typeof rows,
        { paths, shifts: many },
      ),
    );
    const got = await answer(get(jersey(22)));
    const shares = one(got, "pace")?.value;
    // As seen, not pulled toward the others, in whole percent.
    expect((shares as number[]).map((x) => x * 100)).toEqual([70, 10, 11, 9]);
    expect(one(got, "still")).toMatchObject({ value: 0.7, low: null });
  });

  it("answers no figures for a film with shifts and no counts", async () => {
    const { get } = await setup();
    const { tally: _, ...parts } = head.parts;
    await film().put(headKey(prefix), JSON.stringify({ ...head, parts }));
    for (const query of ["", jersey(22), jersey(10)])
      expect(await answer(get(query)), query).toEqual({
        about: "team",
        figures: [],
      });
  });

  it("answers no figures for a film with nothing counted", async () => {
    const { get } = await setup();
    await film().delete(headKey(prefix));
    expect(await answer(get(""))).toEqual({ about: "team", figures: [] });
    expect(await answer(get(jersey(22)))).toEqual({
      about: "team",
      figures: [],
    });
  });
});

describe("The counted numbers of a season", () => {
  const path = "figures/season";

  it("answers a player's own, the same bytes whoever they ask for", async () => {
    const { get } = await setup();
    await another();
    const own = await text(get("", { path }));
    const got = JSON.parse(own) as SeasonAnswer;
    expect(Object.keys(got).sort()).toEqual(["about", "figures", "games"]);
    expect(got).toMatchObject({ about: "player", games: 2 });
    expect(rowsOf(got, "together")).toMatchObject([{ with: 10, mate: "Mate" }]);
    for (const query of ["&person=q", "&person=nobody", "&person=%00"])
      expect(await text(get(query, { path })), query).toBe(own);
  });

  it("answers a Captain a teammate's, else the very bytes of the team's", async () => {
    const { get, as } = await setup();
    await another();
    as(member, captain);
    const app = "gameday";
    const team = await text(get("", { app, path }));
    expect(JSON.parse(team)).toMatchObject({ about: "team", games: 2 });
    const mate = await answer(get("&person=q", { app, path }));
    expect(mate.about).toBe("player");
    expect(rowsOf(mate, "together")).toMatchObject([{ with: 22 }]);
    for (const query of ["&person=nobody", "&person=%00", "&person="])
      expect(await text(get(query, { app, path })), query).toBe(team);
    await db((sql) =>
      sql.exec("UPDATE profiles SET roles='[]' WHERE person_id='q'"),
    );
    const left = await text(get("&person=q", { app, path }));
    expect(left).toBe(await text(get("", { app, path })));
  });

  it("is refused where the film's figures are", async () => {
    const { get, as } = await setup();
    const status = async (options: Parameters<Get>[1], query = "") =>
      (await get(query, { path, ...options })).status;
    expect(await status({ team: "u" })).toBe(404);
    expect(await status({ app: "gameday" })).toBe(404);
    expect(await status({ app: "team" })).toBe(404);
    expect(await status({ cookie: false })).toBe(401);
    expect(await status({}, "&season=&season=")).toBe(404);
    as(admin);
    expect(await status({ app: "team" })).toBe(404);
  });

  it("answers a film's and a season's with busy when no place is free", async () => {
    const { get } = await setup();
    const full = () => Promise.reject(new Busy());
    vi.spyOn(Places.prototype, "film").mockImplementation(full);
    vi.spyOn(Places.prototype, "season").mockImplementation(full);
    for (const [of, status, wait] of [
      ["figures", 429, "2"],
      [path, 503, "10"],
    ] as const) {
      const answer = await get("", { path: of });
      expect(answer.status, of).toBe(status);
      expect(answer.headers.get("retry-after"), of).toBe(wait);
      expect(answer.headers.get("cache-control"), of).toContain("no-store");
    }
  });
});

describe("The games on film a page holds a place for", () => {
  it("are told with Results and with a player's side in Rally, and to nobody without figures", async () => {
    const { read, as } = await setup();
    await another();
    const results = async (more = "") =>
      (await read<{ onFilm?: number }>(`player/games?segment=results${more}`))
        .onFilm;
    const rally = "&team=t&surface=gameday";
    const side = async (person: string) =>
      (
        await read<{ onFilm?: number }>(
          `gameday/bench/reliability?team=t&person=${person}`,
        )
      ).onFilm;
    expect(await results()).toBe(2);
    // A player reads no figures for the team.
    expect(await results(rally)).toBeUndefined();
    await db((sql) =>
      sql.exec("DELETE FROM hone_numbers WHERE job=? AND person_id='q'", job2),
    );
    as(member, captain);
    expect(await results(rally)).toBe(2);
    expect(await side("q")).toBe(1);
    expect(await side("p")).toBe(2);
    // With seasons to choose from, naming none shows them all.
    await db((sql) => {
      sql.exec(
        "INSERT INTO league_seasons (provider, league_ref, season_ref, discovered_at, started_at) VALUES ('khl','L1','S1',0,1)",
      );
      sql.exec(
        "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES ('t','khl','L1','S1','ours','test',1)",
      );
      sql.exec(
        "UPDATE games SET provider='khl',league_ref='L1',season_ref='S1'",
      );
    });
    expect(await results(rally)).toBeUndefined();
    const season = `${rally}&season=khl:L1:S1`;
    expect(await results(season)).toBe(2);
    await db((sql) => sql.exec("UPDATE team_hone SET plus_enabled=0"));
    expect(await results(season)).toBeUndefined();
    expect(await results()).toBeUndefined();
    expect(await side("p")).toBeUndefined();
  });
});

it("takes a Captain's change of a number on Rally alone, and tells a player nothing", async () => {
  const { get, post, as } = await setup();
  const listed = (app = "gameday") => get("", { app, path: "number" });
  const body = { path: 2, at: 10, was: 10, number: 44 };
  // A player is answered as for a film that is not there, also about his own number.
  for (const reply of [await listed(), await post(body)])
    expect(reply.status).toBe(404);
  as(member, captain);
  expect((await listed("player")).status).toBe(404);
  expect((await post(body, "x".repeat(64))).status).toBe(403);
  const refused = await post({ ...body, number: 100 });
  expect(refused.status).toBe(400);
  expect(await refused.text()).toContain("That number can't be changed here.");
  expect(JSON.parse(await text(post(body)))).toMatchObject({ ok: true });
  expect(JSON.parse(await text(listed()))).toMatchObject([
    { at: 10, path: 2, was: 10, number: 44 },
  ]);
  expect(await text(listed())).not.toContain(userId);
  expect(
    JSON.parse(await text(post({ path: 2, at: 10, undo: true }))),
  ).toMatchObject({ ok: true });
  expect(await text(listed())).not.toContain('"was"');
});

it("moves a season's ice time to the changed number at once, and back", async () => {
  const { get, post, as } = await setup();
  await another();
  as(member, captain);
  await db((sql) => {
    sql.exec("INSERT INTO people(id,name) VALUES ('r','Third')");
    sql.exec(
      "INSERT INTO profiles(discord_id,person_id,roles) VALUES ('200000000000000003','r',?)",
      JSON.stringify([member]),
    );
    sql.exec(
      "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES (?1,33,'r',0),(?2,33,'r',0)",
      job,
      job2,
    );
  });
  const season = (person: string) =>
    text(get(`&person=${person}`, { app: "gameday", path: "figures/season" }));
  const change = async (more: object) => {
    for (const id of [full, `game-${job2}`])
      await text(post({ path: 1, at: 10, ...more }, undefined, id));
  };
  const none = { about: "player", games: 0, figures: [] };
  const before = await season("p");
  const had = JSON.parse(before) as SeasonAnswer;
  expect(had.games).toBe(2);
  expect(one(had, "ice")?.value).toBeGreaterThan(0);
  expect(JSON.parse(await season("r"))).toEqual(none);

  await change({ was: 22, number: 33 });
  expect(JSON.parse(await season("p"))).toEqual(none);
  expect(await season("r")).toBe(before);
  const mate = JSON.parse(await season("q")) as SeasonAnswer;
  expect(rowsOf(mate, "together")).toMatchObject([{ with: 33, mate: "Third" }]);
  expect(
    rowsOf(await answer(get(jersey(10), { app: "gameday" })), "together"),
  ).toEqual([withHim(33, "Third")]);

  await change({ undo: true });
  expect(await season("p")).toBe(before);
  expect(JSON.parse(await season("r"))).toEqual(none);

  // Left out: what was read as theirs is not told under the number it was changed to.
  await change({ was: 22, number: 33 });
  await db((sql) =>
    sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES ('p',1)"),
  );
  for (const person of ["p", "r"])
    expect(JSON.parse(await season(person)), person).toEqual(none);
});

describe("A reader whose rank goes while figures are read", () => {
  type Server = {
    env: Env;
    honeFigures: (...all: unknown[]) => Promise<object>;
    honeSeasonFigures: (...all: unknown[]) => Promise<object>;
  };
  /** The request still holds the rank it was signed in with. */
  const reader = {
    id: userId,
    name: "Skater",
    roles: [member, captain],
    permissions: "0",
  };
  /** As another request would store it. */
  const lose = (sql: SqlStorage) =>
    sql.exec(
      "UPDATE profiles SET roles=? WHERE person_id='p'",
      JSON.stringify([member]),
    );
  const stored = () =>
    db(
      (sql) =>
        sql
          .exec<{ roles: string }>(
            "SELECT roles FROM profiles WHERE person_id='p'",
          )
          .one().roles,
    );

  it("gets no season, and the loss stays stored", async () => {
    await setup();
    await another();
    const got = await runInDurableObject(
      workshop(),
      async (instance, state) => {
        const server = instance as unknown as Server;
        const had = server.env;
        server.env = {
          ...had,
          HONE_FILM: {
            get: (key: string) => {
              lose(state.storage.sql);
              return had.HONE_FILM.get(key);
            },
          } as unknown as R2Bucket,
        };
        try {
          return await server.honeSeasonFigures(reader, "gameday", "t", {
            person: "q",
          });
        } finally {
          server.env = had;
        }
      },
    );
    expect(got).toEqual({ error: expect.any(String), denied: false });
    expect(await stored()).toBe(JSON.stringify([member]));
  });

  it("gets no film's, when it goes while they wait for a place", async () => {
    await setup();
    const got = await runInDurableObject(workshop(), (instance, state) => {
      const real = Places.prototype.film;
      vi.spyOn(Places.prototype, "film").mockImplementation(function (
        this: Places,
        work,
      ) {
        lose(state.storage.sql);
        return real.call(this, work) as ReturnType<typeof work>;
      });
      return (instance as unknown as Server).honeFigures(
        reader,
        "gameday",
        "t",
        full,
      );
    });
    expect(got).toEqual({ error: expect.any(String), denied: false });
    expect(await stored()).toBe(JSON.stringify([member]));
  });
});
