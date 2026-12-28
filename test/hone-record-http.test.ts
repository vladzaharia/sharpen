import { env, runInDurableObject, SELF } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";
import { replayResponse } from "../src/replay-route";
import { REVIEW_USER } from "../src/review/club";
import { forgetFilm } from "../src/team/coaching/forget";
import { markForgotten } from "../src/team/coaching/forgotten";
import type { BodyFile } from "../src/team/coaching/record/body";
import { changeNumber, numberFixes } from "../src/team/coaching/record/fixes";
import {
  type Head,
  headKey,
  type MoveMinute,
  type PartName,
  type PathRow,
  type Play,
  recordKey,
  type Shift,
  unpackPart,
  validSentHead,
} from "../src/team/coaching/record/form";
import {
  ownColor,
  type RecordGrant,
  recordGrant,
} from "../src/team/coaching/record/grant";
import { openRecord } from "../src/team/coaching/record/judge";
import {
  closedIn,
  numbersOf,
  writeNumbers,
} from "../src/team/coaching/record/numbers";
import { recordResponse } from "../src/team/coaching/record/serve";
import type { Taps } from "../src/team/coaching/record/tap-types";
import { filmTaps, pressTap } from "../src/team/coaching/record/taps";
import type {
  ReplayManifest,
  ReplaySpot,
  ReplayTick,
} from "../src/team/coaching/replay-format";
import type { MotionPage } from "../src/team/coaching/replay-motion";
import { archivePrefix } from "../src/team/coaching/replays";
import { scoutTeams } from "../src/team/coaching/scout";
import { teamModule } from "../src/team/module";
import { madeBody, minutes } from "./fixtures/record/bodies";
import madeUp from "./fixtures/record/made-up.json";
import { guildId, userId, workshop } from "./helpers";
import { signedIn } from "./session";
import { expectLogs, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const member = "100000000000000011",
  alternate = "100000000000000012",
  admin = "100000000000000013",
  other = "100000000000000014";
const job = "10000000-0000-4000-8000-000000000001";
const full = `game-${job}`;
const prefix = archivePrefix(guildId, "t", job, true);
const film = () => (env as Env).HONE_FILM;
const db = <T>(fn: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, state) => fn(state.storage.sql));

// The drawn film: path 1 is 9 until 20.0 and 17 from 50.0, 22 is on paths 8 and 9, 10 of the other team on path 11.
const head = {
  ...madeUp.head,
  parts: { ...madeUp.head.parts, tally: madeUp.tally.part },
} as unknown as Head;
const read = madeUp.numbers as unknown as Parameters<typeof writeNumbers>[3];
const raw = (gz: string) =>
  Uint8Array.from(atob(gz), (c) => c.charCodeAt(0)).buffer;
const files = {
  ...madeUp.files,
  tally: { "0": madeUp.tally.file },
} as unknown as Record<PartName, Record<string, string>>;
const part = async <T>(name: PartName, n = 0) =>
  (await unpackPart(name, raw(files[name][n] ?? ""), head)) as T;
const pack = (value: unknown) =>
  new Response(
    new Blob([JSON.stringify(value)])
      .stream()
      .pipeThrough(new CompressionStream("gzip")),
  ).arrayBuffer();
const manifest: ReplayManifest = {
  version: 1,
  seconds: 3600,
  lens: [-1, 20, 0.5],
  parts: [0, 20, 40].map((start) => ({ start, seconds: 20 })),
};

/** A path has a row for each stretch and each sureness: here only whose. */
const once = <T>(rows: T[]) =>
  [...new Set(rows.map((r) => JSON.stringify(r)))].map(
    (r) => JSON.parse(r) as T,
  );

/** Every answer of a record, the head first. */
const parts = [
  "head",
  "numbers&minute=0",
  "numbers&minute=1",
  "paths",
  "clock",
  "shifts",
  "plays",
  "places&minute=0",
  "places&minute=1",
  "movement&minute=0",
  "movement&minute=1",
];

async function storeRecord() {
  await film().put(headKey(prefix), JSON.stringify(head));
  for (const [name, some] of Object.entries(files))
    for (const [n, gz] of Object.entries(some))
      await putFile(name as PartName, raw(gz), Number(n));
}
const putFile = (name: PartName, data: ArrayBuffer | string, n = 0) => {
  const { make, files: many } = head.parts[name] ?? { make: "", files: 0 };
  return film().put(recordKey(prefix, name, make, n, many), data);
};
const putPart = async (name: PartName, value: unknown, n = 0) =>
  putFile(name, await pack(value), n);
const writeRows = async (rows = read) => {
  const drawn = {
    paths: await part<PathRow[]>("paths"),
    shifts: await part<Shift[]>("shifts"),
  };
  await db((sql) =>
    expect(writeNumbers(sql, "t", full, rows, drawn)).toBe(true),
  );
};
/** Every path in every look of 20 seconds, with the map's own digit and feet. */
const map = (
  digits: Record<number, number> = {},
  feet: number | null = null,
): ReplayTick[] =>
  Array.from({ length: 100 }, (_, i): ReplayTick => {
    const spots = [1, 2, 7, 8, 9, 11, 40].map((id): ReplaySpot => {
      const [color, prior, next] = [id === 11 ? 6 : 1, +(i > 0), +(i < 99)];
      const x = 100 * (id % 9);
      return [
        ...([id, x, 700, 40, 60, feet, feet, 2, color, prior, 0, 0] as const),
        ...([prior, next, digits[id] ?? null] as const),
      ];
    });
    return [0, 18, 56, 90, spots];
  });
async function storeMaps(
  digits?: Record<number, number>,
  feet?: number | null,
) {
  for (const n of manifest.parts.keys())
    await film().put(`${prefix}${n}.json`, JSON.stringify(map(digits, feet)));
}

async function setup({ record = true, rows = true } = {}) {
  await workshop().bootstrap(guildId);
  const now = Math.floor(Date.now() / 1000);
  await runInDurableObject(workshop(), (_, state) => {
    const { kv, sql } = state.storage;
    kv.put("settings", {
      ...kv.get<Record<string, unknown>>("settings"),
      alternateRoleId: alternate,
    });
    sql.exec("INSERT INTO teams(id,name) VALUES ('t','Blue'),('u','White')");
    sql.exec(
      "INSERT INTO team_roles(team_id,role_id,confirmed_by,confirmed_at) VALUES ('t',?,'test',0),('u',?,'test',0)",
      ...[member, other],
    );
    sql.exec("INSERT INTO people(id,name) VALUES ('p','Skater')");
    sql.exec(
      "INSERT INTO profiles(discord_id,person_id,roles) VALUES (?,'p',?)",
      ...[userId, JSON.stringify([member])],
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
  });
  await film().put(`${prefix}index.json`, JSON.stringify(manifest));
  await storeMaps();
  if (record) await storeRecord();
  if (rows) await writeRows();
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
  const ask = (query: string, id = full, team = "t", app = "player") =>
    SELF.fetch(
      `https://sharpen.example/api/${app}/hone/replay?guild=${guildId}&team=${team}&id=${encodeURIComponent(id)}&${query}`,
      { headers: { Cookie: session.cookie } },
    );
  const taps = (
    body?: object,
    id = full,
    team = "t",
    of = "player/hone/taps",
  ) =>
    SELF.fetch(
      `https://sharpen.example/api/${of}?guild=${guildId}&team=${team}&id=${id}`,
      {
        method: body ? "POST" : "GET",
        headers: {
          Cookie: session.cookie,
          Origin: "https://sharpen.example",
          "Content-Type": "application/json",
          "X-CSRF-Token": session.csrf,
        },
        body: body && JSON.stringify(body),
      },
    );
  return {
    ask,
    taps,
    as: (...next: string[]) => {
      roles = next;
    },
    wear: (number: number) =>
      db((sql) => {
        sql.exec("DELETE FROM hone_numbers");
        sql.exec(
          "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES (?,?,'p',0)",
          ...[job, number],
        );
      }),
  };
}

async function good(reply: Promise<Response>) {
  const response = await reply;
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  return response;
}
const json = async <T>(reply: Promise<Response>) =>
  (await (await good(reply)).json()) as T;
const unpacked = async <T>(name: PartName, reply: Promise<Response>) =>
  (await unpackPart(name, await (await good(reply)).arrayBuffer(), head)) as T;
async function missing(reply: Promise<Response>, why = "") {
  const response = await reply;
  expect(response.status, why).toBe(404);
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  expect(await response.json()).toEqual({ error: "Replay unavailable." });
}
const noBodies = () => undefined;
type Ask = Awaited<ReturnType<typeof setup>>["ask"];
type SentHead = Head & { figures: unknown; own: unknown; today: unknown };
const moving = (rows: MoveMinute[]) =>
  Object.fromEntries(
    rows.map((r) => {
      const at = r.speed.flatMap((v, i) => (v === null ? [] : [r.from + i]));
      return [r.id, [at[0], at.at(-1)]];
    }),
  );
const grantFor = (staff = false) =>
  db(
    (sql) =>
      recordGrant(
        sql,
        {
          ...{ teamId: "t", guildId, now: Math.floor(Date.now() / 1000) },
          ...{ admin: false, review: false, staff, personId: "p" },
        },
        full,
      ) as RecordGrant,
  );

describe("What each viewer gets of a record", () => {
  it("shows everybody the same places and numbers, and says nothing of how they were made", async () => {
    const { ask, as, wear } = await setup();
    await wear(22);
    const seen = [];
    for (const roles of [[member], [member, alternate]]) {
      as(...roles);
      const top = await json<SentHead>(ask("record=head"));
      const { figures: _, today, ...sent } = top;
      expect(today).toBe("all");
      expect(validSentHead(sent)).toBe(true);
      expect(JSON.stringify(top)).not.toMatch(/"(?:make|of|from|prior)"/);
      const numbers = await json<number[][]>(ask("record=numbers&minute=0"));
      const parts = [];
      for (const query of ["paths", "clock", "places&minute=0"])
        parts.push(
          new Uint8Array(
            await (await good(ask(`record=${query}`))).arrayBuffer(),
          ),
        );
      expect(parts[0]).toEqual(new Uint8Array(raw(files.paths[0] ?? "")));
      expect(parts[2]).toEqual(new Uint8Array(raw(files.places[0] ?? "")));
      seen.push({ sent, numbers, parts });
    }
    expect(seen[1]).toEqual(seen[0]);
  });

  it("lets a side's true color change nothing but itself, though its code says otherwise", async () => {
    const { ask, wear } = await setup();
    await wear(22);
    const answers = async (a: string) => {
      const kits = { a };
      await film().put(headKey(prefix), JSON.stringify({ ...head, kits }));
      const sent = await (await good(ask("record=head"))).text();
      expect(sent).toContain(`"kits":{"a":"${a}"}`);
      const rest = [];
      for (const query of [...parts.slice(1), "map"])
        rest.push(
          new Uint8Array(
            await (
              await good(
                ask(query === "map" ? "part=0&map=1" : `record=${query}`),
              )
            ).arrayBuffer(),
          ),
        );
      return {
        head: sent.replace(`"kits":{"a":"${a}"}`, ""),
        rest,
        ours: await db((sql) => ownColor(sql, job)),
      };
    };
    // Side a's code is 1, white: one record's true color agrees, one is black.
    expect(await answers("#101010")).toEqual(await answers("#f2f2f0"));
  });

  it("gives a player speeds only of the moments that are surely theirs", async () => {
    const { ask, wear } = await setup();
    const movement = (n = 0) =>
      unpacked<MoveMinute[]>("movement", ask(`record=movement&minute=${n}`));
    // Without a number: nobody's.
    expect((await json<SentHead>(ask("record=head"))).figures).toEqual([]);
    expect(await movement()).toEqual([]);
    await wear(22);
    expect((await json<SentHead>(ask("record=head"))).figures).toEqual([8, 9]);
    // Path 8 is below the bar.
    const mine = await movement();
    expect(Object.keys(moving(mine))).toEqual(["9"]);
    expect(moving(mine)[9]?.[0]).toBeGreaterThanOrEqual(270);
    // The page puts it over the places of its minute.
    const places = await part("places");
    openRecord(head, { places: { 0: places }, movement: { 0: mine } });
    // 9 and 17 share path 1: it is nobody's as a whole, and each has only their own moments.
    await wear(9);
    expect((await json<SentHead>(ask("record=head"))).figures).toEqual([]);
    const nine = moving(await movement());
    expect(Object.keys(nine)).toEqual(["1"]);
    expect(nine[1]?.[1]).toBeLessThan(madeUp.change);
    expect(await movement(1)).toEqual([]);
    await wear(17);
    const seventeen = moving(await movement());
    expect(Object.keys(seventeen)).toEqual(["1"]);
    expect(seventeen[1]?.[0]).toBeGreaterThan(madeUp.change);
    expect(Object.keys(moving(await movement(1)))).toEqual(["1"]);
  });

  it("gives the Captain's seats the whole team, never one opponent", async () => {
    const { ask, as } = await setup();
    as(member, alternate);
    const { figures } = await json<SentHead>(
      ask("record=head", full, "t", "gameday"),
    );
    // Not 10 on path 2: somebody else of ours wears it at the same time.
    expect(figures).toEqual([1, 5, 8, 9]);
    const all = moving(
      await unpacked<MoveMinute[]>(
        "movement",
        ask("record=movement&minute=0", full, "t", "gameday"),
      ),
    );
    expect(Object.keys(all)).toEqual(["1", "5", "9"]);
    // In their own app they are one player among the others.
    expect((await json<SentHead>(ask("record=head"))).figures).toEqual([]);
  });

  it("gives everybody their own sweater apart from what they may see", async () => {
    const { ask, as, wear } = await setup();
    const top = async (app = "player") => {
      const { figures, own } = await json<SentHead>(
        ask("record=head&more=1", full, "t", app),
      );
      return { figures, own };
    };
    await wear(22);
    expect(await top()).toEqual({ figures: [8, 9], own: [8, 9] });
    as(member, alternate);
    expect(await top("gameday")).toEqual({
      figures: [1, 5, 8, 9],
      own: [8, 9],
    });
    // Nobody who is left out has a sweater of their own.
    await db((sql) =>
      sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES ('p',1)"),
    );
    expect((await top("gameday")).own).toEqual([]);
    as(member);
    expect((await top()).own).toEqual([]);
    // A coach who did not play.
    await db((sql) => {
      sql.exec("DELETE FROM lineup_excluded");
      sql.exec("DELETE FROM hone_numbers");
    });
    as(member, alternate);
    expect(await top("gameday")).toMatchObject({ own: [] });
  });

  it("says where a path of ours is in other hands, and nothing else of it", async () => {
    const { ask, wear } = await setup();
    const all = await part<Shift[]>("shifts");
    const held = (id: number, parts: Shift["parts"]): Shift => {
      const shift = all.find((s) => s.id === id) as Shift;
      const [on, off] = [parts[0]?.[1] ?? 0, parts.at(-1)?.[2] ?? 0];
      const sure: Shift["sure"] = [[90, off - on + 1]];
      // A shift has a way over every moment between its paths.
      const fill = parts.slice(1).map(([, first], i) => {
        const from = (parts[i]?.[2] ?? 0) + 1;
        const still = Array(first - from - 1).fill(0);
        return { from, x: [500, ...still], y: [300, ...still] };
      });
      return { ...shift, on, off, parts, sure, fill };
    };
    // Path 2 of ours and path 3 of theirs pass to a second shift; the end of
    // path 9 of ours is nobody's before the 300th moment.
    await putPart("shifts", [
      ...all.filter((s) => ![2, 3, 8].includes(s.id)),
      held(2, [[2, 0, 199]]),
      held(3, [[3, 0, 249]]),
      held(8, [
        [8, 0, 250],
        [9, 300, 460],
      ]),
      { ...held(2, [[2, 200, 350]]), id: 10 },
      { ...held(3, [[3, 250, 500]]), id: 11 },
    ]);
    const cuts = async () =>
      (await json<{ cuts: number[][] }>(ask("record=head&more=1"))).cuts;
    const ours = [
      [2, 200],
      [9, 300],
    ];
    await wear(22);
    expect(await cuts()).toEqual(ours);
    expect(await json<object>(ask("record=head"))).not.toHaveProperty("cuts");
    await db((sql) =>
      sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES ('p',1)"),
    );
    expect(await cuts()).toEqual(ours);
  });

  it("sends each reader the shifts of their own people alone, counted anew", async () => {
    const { ask, as, wear } = await setup();
    const all = await part<Shift[]>("shifts");
    const shifts = (app = "player") =>
      unpacked<Shift[]>("shifts", ask("record=shifts", full, "t", app));
    // Nobody, somebody whose number is not on a whole shift, and one that two wear at once.
    expect(await shifts()).toEqual([]);
    for (const number of [9, 10]) {
      await wear(number);
      expect(await shifts()).toEqual([]);
    }
    await wear(22);
    const own = { ...all.find((s) => s.id === 8), id: 1 };
    expect(await shifts()).toEqual([own]);
    // A page that asks is told which are the viewer's own.
    const marked = async (app = "player") =>
      (
        await unpacked<Shift[]>(
          "shifts",
          ask("record=shifts&more=1", full, "t", app),
        )
      ).map((s) => [s.id, s.mine ?? false]);
    // With Hone+ the lines of our whole side come with them.
    expect(await marked()).toEqual([
      [1, false],
      [2, true],
    ]);
    // The Captain: our team's, without the shift of 9 and 17 and without the other side's.
    as(member, alternate);
    const team = await shifts("gameday");
    expect(team).toEqual([
      { ...all.find((s) => s.id === 5), id: 1 },
      { ...own, id: 2 },
    ]);
    expect(await marked("gameday")).toEqual([
      [1, false],
      [2, true],
    ]);
    expect(await shifts()).toEqual([own]);
  });

  it("gives a player on a team with Hone+ the line of a teammate, and nothing counted on them", async () => {
    const { ask, as, wear } = await setup();
    const all = await part<Shift[]>("shifts");
    const sent = (query = "record=shifts&more=1") =>
      unpacked<Shift[]>("shifts", ask(query));
    // A page that does not ask gets what it got, byte for byte.
    await wear(22);
    const old = await good(ask("record=shifts"));
    expect(new Uint8Array(await old.arrayBuffer())).toEqual(
      new Uint8Array(await pack([{ ...all.find((s) => s.id === 8), id: 1 }])),
    );
    // The goalie's and 22's: not the official's and nothing of the other side's.
    const mates = [5, 8].map((id, i) => ({
      ...all.find((s) => s.id === id),
      id: i + 1,
      sure: [],
    }));
    await wear(99);
    expect(await sent()).toEqual(mates);
    expect(await sent("record=shifts")).toEqual([]);

    // Speeds stay their own.
    expect(
      await unpacked<MoveMinute[]>("movement", ask("record=movement&minute=0")),
    ).toEqual([]);

    // Somebody left out is nowhere, also not as a gap in the ids.
    await db((sql) => {
      sql.exec("INSERT INTO people(id,name) VALUES ('q','Other')");
      sql.exec(
        "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES (?,22,'q',0)",
        job,
      );
      sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES ('q',1)");
    });
    expect(await sent()).toEqual(mates.slice(0, 1));
    as(other);
    await missing(ask("record=shifts&more=1"));
    // A team without Hone+ has no record to read at all.
    as(member);
    await db((sql) => sql.exec("UPDATE team_hone SET plus_enabled=0"));
    await missing(ask("record=shifts&more=1"));
  });

  it("gives a player at a scrimmage the lines of the team's own people in both colors, and no guest's", async () => {
    const { ask } = await setup({ rows: false });
    // The goalie of the other side is read as well.
    await writeRows([...read, [6, 31, 6, 20, 94, 0, 698]]);
    const all = await part<Shift[]>("shifts");
    const sent = () => unpacked<Shift[]>("shifts", ask("record=shifts&more=1"));
    const lines = (...ids: number[]) =>
      all
        .filter((s) => ids.includes(s.id))
        .sort((a, b) => a.on - b.on || a.id - b.id)
        .map((s, i) => ({ ...s, id: i + 1, sure: [] }));
    // 22 in color 1 is of the team and 10 in color 6 in both teams. A guest without an account wears 30, and 31 in color 6
    // is of the other team alone.
    await db((sql) => {
      const worn = [
        ["mate", 22, 1],
        ["both", 10, 6],
        ["guest", 30, 1],
        ["them", 31, 6],
      ] as const;
      // A sweater at a scrimmage counts only as the work was asked for it.
      const numbers = worn.map(([, number, color]) => ({
        ...{ number, color, goalie: false },
      }));
      sql.exec(
        "UPDATE hone_jobs SET kind='scrimmage',request=? WHERE id=?",
        ...[JSON.stringify({ assignment: { numbers } }), job],
      );
      sql.exec("UPDATE games SET kind='scrimmage' WHERE id='game'");
      for (const [id, number, color] of worn) {
        sql.exec("INSERT INTO people(id,name) VALUES (?1,?1)", id);
        sql.exec(
          "INSERT INTO hone_numbers(job,number,color,person_id,goalie) VALUES (?,?,?,?,0)",
          ...[job, number, color, id],
        );
      }
      for (const [id, account, roles] of [
        ["mate", "100000000000000021", [member]],
        ["both", "100000000000000022", [member, other]],
        ["them", "100000000000000023", [other]],
      ] as const)
        sql.exec(
          "INSERT INTO profiles(discord_id,person_id,roles) VALUES (?,?,?)",
          ...[account, id, JSON.stringify(roles)],
        );
    });
    // Paths 8 and 9 are 22's, path 11 is of the one in both teams. Nothing of 30's path 5 or of 31's path 6, and no name or
    // number beside a line.
    expect(await sent()).toEqual(lines(8, 9));
    // Names are the team's own in both colors, never the guest's or the other team's.
    const names = () => json<unknown[]>(ask("record=names"));
    expect(await names()).toEqual([
      ["a", 22, "mate"],
      ["b", 10, "both"],
    ]);
    // Somebody left out is nowhere, also not as a gap in the ids.
    await db((sql) =>
      sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES ('both',1)"),
    );
    expect(await sent()).toEqual(lines(8));
    // The guest and the other team's own have lines to give: they come once they are on the team.
    await db((sql) => {
      sql.exec(
        "INSERT INTO team_players(team_id,person_id,added_by,added_at) VALUES ('t','guest','test',0)",
      );
      sql.exec(
        "UPDATE profiles SET roles=? WHERE person_id='them'",
        JSON.stringify([member]),
      );
    });
    expect(await sent()).toEqual(lines(5, 6, 8));
  });

  it("names our numbers that are one person's, and nobody else", async () => {
    const { ask, as, wear } = await setup();
    const names = (app = "player") =>
      json<unknown[]>(ask("record=names", full, "t", app));
    const link = (id: string, number: number, name: string) =>
      db((sql) => {
        sql.exec("INSERT INTO people(id,name) VALUES (?,?)", id, name);
        sql.exec(
          "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES (?,?,?,0)",
          ...[job, number, id],
        );
      });
    await wear(9);
    await link("dolo", 22, "Dolo");
    await link("hitch", 30, "Hitch");
    const all = [
      ["a", 9, "Skater"],
      ["a", 22, "Dolo"],
      ["a", 30, "Hitch"],
    ];
    expect(await names()).toEqual(all);
    as(member, alternate);
    expect(await names("gameday")).toHaveLength(3);
    as(member);
    // Somebody left out has no name, and nothing says why.
    await db((sql) =>
      sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES ('dolo',1)"),
    );
    expect(await names()).toEqual([
      ["a", 9, "Skater"],
      ["a", 30, "Hitch"],
    ]);
    // Two wear 9 at once in the film.
    await writeRows([
      ...read.filter((row) => row[0] !== 2),
      [2, 9, 1, 20, 94, 20, 300],
    ]);
    expect(await names()).toEqual([["a", 30, "Hitch"]]);
    as(other);
    await missing(ask("record=names"));
    as(member);
    await missing(ask("record=names", full, "u"));
    await missing(ask("record=names&minute=0"));
    await db((sql) => sql.exec("UPDATE team_hone SET plus_enabled=0"));
    await missing(ask("record=names"));
  });

  it("lists a teammate's shifts to who may see their line, and to nobody else anything", async () => {
    const { ask, as, wear } = await setup();
    const of = (number: number, side = "a", app = "player") =>
      json<unknown[]>(
        ask(`record=mate&side=${side}&number=${number}`, full, "t", app),
      );
    await wear(99);
    // The goalie's and 22's, by the ids of the shifts that are sent.
    const thirty = [{ shift: 1, from: 0, to: 69.8 }];
    const mate = [{ shift: 2, from: 0, to: 46 }];
    expect(await of(30)).toEqual(thirty);
    expect(await of(22)).toEqual(mate);
    // Nobody wears it, their side, and their number in our color's place.
    for (const [number, side] of [
      [99, "a"],
      [22, "b"],
      [10, "b"],
    ] as const)
      expect(await of(number, side)).toEqual([]);
    as(member, alternate);
    expect(await of(22, "a", "gameday")).toEqual(mate);
    expect(await of(99, "a", "gameday")).toEqual([]);
    as(member);
    // Somebody left out has none.
    await db((sql) => {
      sql.exec("INSERT INTO people(id,name) VALUES ('q','Dolo')");
      sql.exec(
        "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES (?,22,'q',0)",
        job,
      );
      sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES ('q',1)");
    });
    expect(await of(22)).toEqual([]);
    expect(await of(30)).toEqual(thirty);
    // Two in one sweater at once are nobody.
    await writeRows([
      ...read.filter((row) => row[0] !== 2),
      [2, 30, 1, 20, 94, 20, 300],
    ]);
    expect(await of(30)).toEqual([]);
    // A sweater not said as one, another team's film, and another team's member.
    for (const query of ["number=30", "side=c&number=30", "side=a&number=030"])
      await missing(ask(`record=mate&${query}`), query);
    await missing(ask("record=shifts&side=a&number=30"));
    await missing(ask("record=mate&side=a&number=30", full, "u"));
    as(other);
    await missing(ask("record=mate&side=a&number=30"));
    await missing(ask("record=mate&side=a&number=99"));
    as(member);
    // A record without its shifts has none to tell.
    await film().delete(
      recordKey(
        prefix,
        "shifts",
        head.parts.shifts?.make ?? "",
        0,
        head.parts.shifts?.files ?? 0,
      ),
    );
    expect(await of(30)).toEqual([]);
    expect(await json(ask("record=names"))).toEqual([]);
    await db((sql) => sql.exec("UPDATE team_hone SET plus_enabled=0"));
    await missing(ask("record=mate&side=a&number=30"));
  });

  it("gives a play about one player to them and the Captain, and the team's plays without names", async () => {
    const { ask, as, wear } = await setup();
    const [entry, back] = (await part<Play[]>("plays")) as [Play, Play];
    // The drawn one lies between the two numbers of path 1: nobody's.
    const his = { ...back, from: 80, to: 120 };
    const all = [his, entry, back];
    await putPart("plays", all);
    const plays = (app = "player") =>
      unpacked<Play[]>("plays", ask("record=plays", full, "t", app));
    expect(await plays()).toEqual([{ ...entry, who: {} }]);
    await wear(17);
    expect(await plays()).toEqual([{ ...entry, who: {} }]);
    await wear(9);
    expect(await plays()).toEqual([
      { ...his, who: { back: 1 } },
      { ...entry, who: {} },
    ]);
    as(member, alternate);
    const staff = await plays("gameday");
    expect(staff.map((p) => p.about)).toEqual([1, null]);
    // 3 and 4 are of the other team.
    expect(JSON.stringify(staff)).not.toMatch(/"(?:lead|late)"/);
  });

  it("closes today's charts too under the stricter grant", async () => {
    const { wear } = await setup();
    await wear(22);
    const open = await grantFor();
    const strict: RecordGrant = { ...open, today: open.figures };
    const top = await json<SentHead>(
      recordResponse(
        film(),
        strict,
        new URLSearchParams("record=head"),
        noBodies,
      ),
    );
    expect(top.today).toEqual([8, 9]);
    const motion = (grant: RecordGrant, jersey: number) =>
      replayResponse(
        film(),
        {
          ...{ prefix, seconds: 3600, fullGame: true },
          expected: { parts: 3, mapped: true },
        },
        new URLSearchParams(
          `id=${full}&motion=1&part=0&jersey=${jersey}&color=1`,
        ),
        null,
        grant,
      );
    await good(motion(open, 9));
    await good(motion(strict, 22));
    await missing(motion(strict, 9));
  });
});

describe("Who gets nothing of a record", () => {
  it("answers Is this you? only to who has a skater's sweater in the film", async () => {
    const { taps, as, wear } = await setup({ rows: false });
    // Nothing read of 9 or 17, so both shifts may be either's.
    await writeRows(read.filter((r) => r[0] > 2));
    await wear(9);
    const asked = await json<Taps>(taps());
    expect(asked.ask.map((q) => q.shift)).toContain("2.0");
    const said = { shift: "2.0", answer: "me" };
    expect(await json<Taps>(taps(said))).toMatchObject({
      answered: [{ shift: "2.0", answer: "me" }],
    });
    const refused = await taps({ shift: "1.50", answer: "me" });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({
      error: "Overlaps another of your shifts",
    });

    const none = async (why: string, id = full, team = "t") => {
      for (const body of [undefined, said])
        await missing(taps(body, id, team), `${why} ${body ? "POST" : "GET"}`);
    };
    await none("another team", full, "u");
    await none("no film", "game-none");
    const goalie = (is: number) =>
      db((sql) => {
        sql.exec("UPDATE hone_numbers SET goalie=?", is);
      });
    await goalie(1);
    await none("a goalie");
    await goalie(0);
    await db((sql) => {
      sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES ('p',1)");
    });
    await none("left out");
    await db((sql) => {
      sql.exec("DELETE FROM lineup_excluded");
    });
    await db((sql) => {
      sql.exec("DELETE FROM hone_numbers");
    });
    // Also a Captain, who sees the whole film, has nothing to be asked.
    for (const roles of [[member], [member, alternate], [member, admin]]) {
      as(...roles);
      await none(`no sweater ${roles}`);
    }
    as(member);
    await wear(9);
    await db((sql) => forgetFilm(sql, "p", Math.floor(Date.now() / 1000)));
    await none("forgotten");
  });

  it("has no question about a film that was withdrawn", async () => {
    const { taps, wear } = await setup();
    await wear(9);
    expect((await taps()).status).toBe(200);
    await db((sql) => {
      sql.exec("UPDATE hone_jobs SET state='withdrawn'");
    });
    await missing(taps());
    await missing(taps({ shift: "2.0", answer: "me" }));
  });

  it("refuses other teams, clips and unknown films", async () => {
    const { ask, as } = await setup();
    const clip = "20000000-0000-4000-8000-000000000004";
    for (const what of ["head", "numbers&minute=0", "places&minute=0"]) {
      for (const id of ["", clip, `clip-${clip}`, `game-${clip}`, "game-"])
        await missing(ask(`record=${what}`, id), `${id} ${what}`);
      await missing(ask(`record=${what}`, full, "u"));
    }
    as(other);
    await missing(ask("record=head"));
    as(member);
    await good(ask("record=head"));
  });

  it("tells the first answer of a film that there is one, and only who gets it", async () => {
    const { ask, as } = await setup();
    const said = async (id = full, team = "t") => {
      const first = (await ask("", id, team)).headers.get("X-Replay-Record");
      const head = (await ask("record=head", id, team)).status === 200;
      expect(first).toBe(head ? "1" : null);
      return head;
    };
    for (const roles of [[member], [member, alternate]]) {
      as(...roles);
      expect(await said()).toBe(true);
    }
    // Every other question of the same film stays as it was.
    for (const query of ["part=0", "part=0&map=1", "highlights=1"]) {
      const answer = await ask(query);
      expect(answer.headers.has("X-Replay-Record"), query).toBe(false);
      await answer.body?.cancel();
    }
    expect(await said(full, "u")).toBe(false);
    expect(await said("clip-20000000-0000-4000-8000-000000000004")).toBe(false);
    as(other);
    expect(await said()).toBe(false);
    as(member);
    // A replay kept without its review has its record too.
    await db((sql) =>
      sql.exec(
        "UPDATE hone_jobs SET state='failed',active=0,coverage=json_set(coverage,'$.replayOnly',json('true'))",
      ),
    );
    expect(await said()).toBe(true);
    for (const plus of [0, 1]) {
      await db((sql) => sql.exec("UPDATE team_hone SET plus_enabled=?", plus));
      expect(await said()).toBe(!!plus);
    }
    await film().put(`${prefix}record/head.json`, "{}");
    expect(await said()).toBe(false);
    // The film itself is there all the same.
    expect((await ask("")).status).toBe(200);
  });

  it("refuses a film of which only the master is kept", async () => {
    const { ask } = await setup();
    await film().put(`${prefix}master.json`, JSON.stringify(manifest));
    await db((sql) =>
      sql.exec(
        "UPDATE hone_jobs SET state='failed',active=0,coverage=?",
        JSON.stringify({
          ...{ complete: false, replayOnly: true },
          replay: { parts: 3, mapped: true, master: true },
        }),
      ),
    );
    for (const what of ["head", "numbers&minute=0", "movement&minute=0"])
      await missing(ask(`record=${what}`), what);
    const first = await ask("");
    expect(first.status).toBe(200);
    expect(first.headers.has("X-Replay-Record")).toBe(false);
  });

  it("refuses every other question before it looks into the storage", async () => {
    await setup();
    const grant = await grantFor(true);
    const looked: string[] = [];
    const bucket = {
      get: (key: string) => {
        looked.push(key);
        return film().get(key);
      },
    } as unknown as R2Bucket;
    for (const query of [
      "",
      "minute=0",
      "record=",
      "record=toString",
      // Kept for the figures only, for a Captain as well.
      "record=tally",
      "record=tally&minute=0",
      "record=__proto__",
      "record=../head",
      "record=head&minute=0",
      "record=numbers",
      "record=numbers&minute=",
      "record=numbers&minute=-1",
      "record=numbers&minute=00",
      "record=numbers&minute=1000",
      "record=numbers&minute=0&minute=1",
      "record=shifts&minute=0",
      "record=paths&minute=0",
      "record=places",
      "record=places&minute=",
      "record=places&minute=-1",
      "record=places&minute=00",
      "record=places&minute=1.0",
      "record=places&minute=1e1",
      "record=places&minute=1000",
      "record=places&minute=0&minute=1",
      // This film has none yet.
      "record=body&minute=0",
      "record=head&record=numbers",
      "record=head&part=0",
      "record=head&motion=1",
      "record=head&sightings=1",
      "record=head&make=b46de0360bf8&make=b46de0360bf8",
    ])
      await missing(
        recordResponse(bucket, grant, new URLSearchParams(query), noBodies),
        query,
      );
    await missing(
      recordResponse(
        bucket,
        undefined,
        new URLSearchParams("record=head"),
        noBodies,
      ),
    );
    expect(looked).toEqual([]);
    // Past the film's end only the head is read.
    for (const name of ["places", "numbers"])
      await missing(
        recordResponse(
          bucket,
          grant,
          new URLSearchParams(`record=${name}&minute=2`),
          noBodies,
        ),
      );
    expect(looked).toEqual([headKey(prefix), headKey(prefix)]);
  });

  it("has no names for a record the film has moved on from", async () => {
    await setup();
    const grant = await grantFor(true);
    const names = (of: string) =>
      recordResponse(
        film(),
        grant,
        new URLSearchParams("record=names"),
        noBodies,
        () => ({ prefix: of, named: [] }),
      );
    await good(names(prefix));
    // The film is still theirs: the page asks for it anew.
    expect((await names(`${prefix}again/`)).status).toBe(409);
  });

  it("refuses the record's words beside a movie or a map", async () => {
    const { ask } = await setup();
    await good(ask("part=0&map=1"));
    for (const query of [
      "part=0&map=1&minute=0",
      "part=0&map=1&record=head",
      "minute=0",
    ])
      await missing(ask(query), query);
  });

  it("has nothing for a film without a record, and survives a broken one", async () => {
    const { ask, as } = await setup({ record: false });
    as(member, alternate);
    await missing(ask("record=head"));
    await missing(ask("record=places&minute=0"));
    await missing(ask("record=numbers&minute=0"));
    await film().put(headKey(prefix), "{");
    await missing(ask("record=head"));
    await storeRecord();
    await putPart("shifts", [{ id: 1 }]);
    // Without its shifts nobody's figures can be told.
    expect((await json<SentHead>(ask("record=head"))).figures).toEqual([]);
    expect(await unpacked("movement", ask("record=movement&minute=0"))).toEqual(
      [],
    );
    await missing(ask("record=shifts"));
  });

  it("refuses a part that cannot be read", async () => {
    const { ask, wear } = await setup();
    await wear(22);
    // Not packed, cut short, and well packed but not such a part.
    for (const [name, asks] of [
      ["places", ["places&minute=0", "movement&minute=0"]],
      ["movement", ["movement&minute=0"]],
      ["paths", ["paths", "numbers&minute=0", "movement&minute=0"]],
      ["clock", ["clock"]],
      ["plays", ["plays"]],
    ] as const)
      for (const data of [
        "broken, but long enough",
        raw(files[name][0] ?? "").slice(0, -9),
        await pack([{ id: 1 }]),
      ]) {
        for (const what of asks) await good(ask(`record=${what}`));
        await putFile(name, data);
        for (const what of asks) await missing(ask(`record=${what}`), what);
        await storeRecord();
      }
  });
});

// The conditions security gave for this address.
describe("A record at its public address", () => {
  it("tells the numbers of our own people by the minute, cut to it, to everybody the same", async () => {
    const { ask, as } = await setup();
    const minute = (n: number, app = "player") =>
      json<number[][]>(ask(`record=numbers&minute=${n}`, full, "t", app));
    // 3 and 11 are theirs, and which side 10 is on nobody knows.
    // Carried: also before and after where each was read, as sure as it is there.
    const first = [
      [1, 9, 1, 60, 200, 94],
      [1, 17, 1, 500, 599, 94],
      [2, 10, 1, 0, 19, 70],
      [2, 10, 1, 20, 300, 97],
      [2, 10, 1, 301, 330, 89],
      [2, 10, 1, 331, 350, 90],
      [5, 30, 1, 0, 599, 95],
      [8, 22, 1, 0, 250, 88],
      [9, 22, 1, 270, 460, 96],
    ];
    expect(await minute(0)).toEqual(first);
    const thirty = [5, 30, 1, 600, 698, 95];
    expect(await minute(1)).toEqual([[1, 17, 1, 600, 680, 94], thirty]);
    as(member, alternate);
    expect(await minute(0, "gameday")).toEqual(first);
    await writeRows(read.filter((row) => row[1] !== 17));
    // Without the 17, the one number read in the shift is carried to its end.
    expect(await minute(1, "gameday")).toEqual([
      [1, 9, 1, 600, 690, 55],
      thirty,
    ]);
    // While our color is not known, everybody could be one of theirs.
    await db((sql) =>
      sql.exec("UPDATE hone_studies SET home_color=1,away_color=1"),
    );
    expect(await minute(0, "gameday")).toEqual([]);
  });

  // Path 1. Nobody saw who is on it at 101 to 103, 301 to 309 and 401 to 429: these are missing for everybody.
  describe("on a path that several share", () => {
    const mark = async (n: number, value: (m: number) => number) => {
      const rows = await part<MoveMinute[]>("movement", n);
      const each = (row: MoveMinute, more: number) =>
        row.speed.map((v, i) =>
          v === null ? null : value(n * 600 + row.from + i) + more,
        );
      await putPart(
        "movement",
        rows.map((row) =>
          row.id === 1
            ? {
                ...{ id: 1, from: row.from, speed: each(row, 0) },
                ...{ speedOff: each(row, 100), accel: each(row, 200) },
                accelOff: each(row, 300),
              }
            : row,
        ),
        n,
      );
    };
    const share = (
      ...stretches: [number: number, first: number, last: number][]
    ) =>
      writeRows(
        stretches.map(([number, first, last]): (typeof read)[number] => [
          1,
          number,
          1,
          20,
          94,
          first,
          last,
        ]),
      );
    /** The moments with a value, as runs. The answer holds nothing but the values of these. */
    const runs = async (reply: Promise<Response>, n = 0) => {
      const rows = await unpacked<MoveMinute[]>("movement", reply);
      const out: number[][] = [];
      for (const row of rows) {
        const { id, from, ...values } = row;
        expect([id, Object.keys(values)]).toEqual([
          1,
          ["speed", "speedOff", "accel", "accelOff"],
        ]);
        const stored = (await part<MoveMinute[]>("movement", n)).find(
          (r) => r.id === 1,
        );
        expect([from, values.speed.length]).toEqual([
          stored?.from,
          stored?.speed.length,
        ]);
        for (const [i, v] of values.speed.entries()) {
          for (const other of Object.values(values))
            expect(other[i] === null).toBe(v === null);
          if (v === null) continue;
          const m = n * 600 + from + i;
          const run = out.at(-1);
          if (run?.[1] === m - 1) run[1] = m;
          else out.push([m, m]);
        }
      }
      return out;
    };
    const movement = (ask: Ask, n = 0, app = "player") =>
      ask(`record=movement&minute=${n}`, full, "t", app);

    it("gives a player their own moments, away from the other's, and says nothing of the rest", async () => {
      const { ask, wear } = await setup();
      await share([9, 60, 200], [17, 230, 300], [9, 320, 440]);
      await mark(0, (m) => (m > 200 && m < 320 ? 99 : 20));
      await wear(9);
      expect(await runs(movement(ask))).toEqual([
        [67, 100],
        [104, 193],
        [327, 400],
        [430, 433],
      ]);
      const [row] = await unpacked<MoveMinute[]>("movement", movement(ask));
      const { id: _, from: __, ...values } = row as MoveMinute;
      expect(new Set(Object.values(values).flat())).toEqual(
        new Set([null, 20, 120, 220, 320]),
      );
      await wear(17);
      expect(await runs(movement(ask))).toEqual([[237, 293]]);
    });

    it("gives no speed at the edge, where it was smoothed with the other's", async () => {
      const { ask, wear } = await setup();
      // The other stands still from 201 to 219. What is stored near them is a mix of both.
      await share([9, 60, 200], [17, 201, 219], [9, 220, 440]);
      await mark(0, (m) =>
        m < 194 || m > 226 ? 20 : m > 200 && m < 220 ? 0 : 10,
      );
      await wear(9);
      expect(await runs(movement(ask))).toEqual([
        [67, 100],
        [104, 193],
        [227, 300],
        [310, 400],
        [430, 433],
      ]);
      const [row] = await unpacked<MoveMinute[]>("movement", movement(ask));
      expect(new Set(row?.speed)).toEqual(new Set([null, 20]));
      expect(new Set(row?.accel)).toEqual(new Set([null, 220]));
    });

    it("gives nothing of a stretch under a second and a half", async () => {
      const { ask, wear } = await setup();
      await share([9, 60, 200], [17, 210, 223], [9, 230, 440]);
      await wear(17);
      expect(await unpacked("movement", movement(ask))).toEqual([]);
      await share([9, 60, 200], [17, 210, 224], [9, 230, 440]);
      expect(await runs(movement(ask))).toEqual([[217, 217]]);
    });

    it("keeps away from a change just over the minute's border", async () => {
      const { ask, wear } = await setup();
      await share([9, 500, 602], [17, 603, 680]);
      await wear(9);
      expect(await runs(movement(ask))).toEqual([[507, 595]]);
      expect(await runs(movement(ask, 1), 1)).toEqual([]);
      await share([9, 500, 597], [17, 598, 680]);
      await wear(17);
      expect(await runs(movement(ask))).toEqual([]);
      expect(await runs(movement(ask, 1), 1)).toEqual([[605, 673]]);
    });

    it("gives the Captain no speed between two of our own", async () => {
      const { ask, as } = await setup();
      as(member, alternate);
      await share([9, 60, 200], [17, 201, 300]);
      expect(await runs(movement(ask, 0, "gameday"))).toEqual([
        [67, 100],
        [104, 193],
        [208, 293],
      ]);
    });
  });

  it("tells a member from somebody on the other side in the same number by the color alone", async () => {
    const { ask, wear, as } = await setup();
    // Path 2 is on our side, in 7, and path 4 on theirs, in 6.
    const sides = { a: 7, b: 6 };
    await film().put(headKey(prefix), JSON.stringify({ ...head, sides }));
    await wear(9);
    const seen = async (own: 6 | 7, app = "player") => {
      await db((sql) =>
        sql.exec(
          "UPDATE hone_studies SET home_color=?,away_color=?",
          ...[own, own === 7 ? 6 : 7],
        ),
      );
      const get = (name: string) => ask(`record=${name}`, full, "t", app);
      const shifts = await unpacked<Shift[]>("shifts", get("shifts"));
      return {
        figures: (await json<SentHead>(get("head"))).figures,
        own: (await json<SentHead>(get("head&more=1"))).own,
        movement: moving(await unpacked("movement", get("movement&minute=0"))),
        shifts: shifts.map((s) => s.parts.map(([path]) => path)),
        numbers: once(
          (await json<number[][]>(get("numbers&minute=0"))).map((r) =>
            r.slice(0, 3),
          ),
        ),
      };
    };
    const only = (path: number, color: number, at: number[]) => ({
      ...{ figures: [path], own: [path], movement: { [path]: at } },
      ...{ shifts: [[path]], numbers: [[path, 9, color]] },
    });
    await writeRows([
      [2, 9, 7, 20, 94, 20, 300],
      [4, 9, 6, 40, 94, 120, 460],
    ]);
    expect(await seen(7)).toEqual(only(2, 7, [27, 350]));
    // The same film, had we worn the other color.
    expect(await seen(6)).toEqual(only(4, 6, [100, 480]));
    // Both on one path, the other's moments right after the member's.
    await writeRows([
      [1, 9, 7, 20, 94, 60, 200],
      [1, 9, 6, 40, 94, 201, 440],
    ]);
    const start = {
      ...{ figures: [], own: [], movement: { 1: [67, 193] } },
      ...{ shifts: [], numbers: [[1, 9, 7]] },
    };
    expect(await seen(7)).toEqual(start);
    as(member, alternate);
    expect(await seen(7, "gameday")).toEqual(start);
  });

  it("gives nobody an opponent who was read in our sweater, and does not close ours for it", async () => {
    const { ask, wear, as } = await setup();
    await wear(9);
    const seen = async (app: string) => {
      const get = (name: string) => ask(`record=${name}`, full, "t", app);
      const shifts = await unpacked<Shift[]>("shifts", get("shifts"));
      return {
        figures: (await json<SentHead>(get("head"))).figures,
        movement: moving(await unpacked("movement", get("movement&minute=0"))),
        shifts: shifts.map((s) => s.parts.map(([path]) => path)),
        numbers: once(
          (await json<number[][]>(get("numbers&minute=0"))).map((r) => r[0]),
        ),
      };
    };
    // Paths 4 and 11 are on their side.
    const later: (typeof read)[number] = [11, 9, 1, 40, 94, 505, 590];
    for (const [rows, all] of [
      [[later], { figures: [], movement: {}, shifts: [], numbers: [] }],
      [
        [[2, 9, 1, 20, 94, 20, 300], [4, 9, 1, 90, 94, 110, 400], later],
        {
          ...{ figures: [2], movement: { 2: [27, 350] } },
          ...{ shifts: [[2]], numbers: [2] },
        },
      ],
    ] as [typeof read, object][]) {
      await writeRows(rows);
      as(member);
      expect(await seen("player")).toEqual(all);
      as(member, alternate);
      expect(await seen("gameday")).toEqual(all);
    }
  });

  it("cuts movement, figures and today on the server, for this reader and anew at each request", async () => {
    const { ask, wear, as } = await setup();
    const top = async (app?: string) => {
      const { figures, today } = await json<SentHead>(
        ask("record=head", full, "t", app),
      );
      return { figures, today };
    };
    const text = async (app?: string) => {
      const rows = await unpacked<MoveMinute[]>(
        "movement",
        ask("record=movement&minute=0", full, "t", app),
      );
      return Object.keys(moving(rows)).map(Number);
    };
    const all = (await part<MoveMinute[]>("movement")).map((r) => r.id);
    expect(all).toEqual(expect.arrayContaining([1, 2, 3, 4, 9, 11]));
    // One session, one address: only what the sheet says changes.
    await wear(22);
    expect(await top()).toEqual({ figures: [8, 9], today: "all" });
    expect(await text()).toEqual([9]);
    await wear(30);
    expect(await top()).toEqual({ figures: [5], today: "all" });
    expect(await text()).toEqual([5]);
    await db((sql) => sql.exec("DELETE FROM hone_numbers"));
    expect(await top()).toEqual({ figures: [], today: "all" });
    expect(await text()).toEqual([]);
    // The Captain's seat, and the next request after it is taken away.
    as(member, alternate);
    expect((await text("gameday")).length).toBeGreaterThan(1);
    as(member);
    await missing(ask("record=movement&minute=0", full, "t", "gameday"));
    await missing(ask("record=head", full, "t", "gameday"));
  });

  it.each([
    [
      "left out",
      (sql: SqlStorage) =>
        sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES ('p',1)"),
    ],
    ["forgotten", (sql: SqlStorage) => forgetFilm(sql, "p", 1)],
  ])(
    "answers for somebody %s as if their number was never read, whoever asks",
    async (_, close) => {
      const { ask, as, wear } = await setup();
      await wear(22);
      const answers = async () => {
        const said = [];
        for (const roles of [[member], [member, alternate]]) {
          as(...roles);
          for (const app of roles.length > 1
            ? ["gameday", "player"]
            : ["player"])
            for (const what of parts) {
              const response = await good(
                ask(`record=${what}`, full, "t", app),
              );
              const name = what.replace(/&.*/, "") as
                | PartName
                | "head"
                | "numbers";
              said.push([
                `${app} ${what}`,
                name === "head" || name === "numbers"
                  ? await response.json()
                  : await unpackPart(name, await response.arrayBuffer(), head),
              ]);
            }
        }
        return said;
      };
      const before = JSON.stringify(await answers());
      await db((sql) => {
        close(sql);
      });
      const closed = await answers();
      expect(JSON.stringify(closed)).not.toBe(before);
      expect(JSON.stringify(closed)).not.toMatch(/\[[89],22,/);
      // The same film, and nobody ever read 22 in it.
      await db((sql) => {
        sql.exec("DELETE FROM lineup_excluded");
        sql.exec("DELETE FROM hone_forgotten");
        sql.exec("DELETE FROM hone_path_films");
      });
      await writeRows(read.filter((r) => r[1] !== 22));
      expect(closed).toEqual(await answers());
    },
  );

  it("asks for team and film before every part, and for the minute before a place in the storage", async () => {
    const { ask, as } = await setup();
    for (const what of parts) {
      await good(ask(`record=${what}`));
      await missing(ask(`record=${what}`, full, "u"), `other team ${what}`);
      await missing(ask(`record=${what}`, full, ""), `no team ${what}`);
      const unknown = "game-20000000-0000-4000-8000-000000000004";
      await missing(ask(`record=${what}`, unknown), `other film ${what}`);
      await missing(ask(`record=${what}`, "../../t/x"), `no film ${what}`);
    }
    for (const name of ["places", "movement", "numbers"])
      for (const minute of ["", "-1", "1e1", "0/../0", "../head", "2", "999"])
        await missing(
          ask(`record=${name}&minute=${encodeURIComponent(minute)}`),
          `${name} ${minute}`,
        );
    as(other);
    for (const what of parts) await missing(ask(`record=${what}`), what);
  });

  it("says of every answer that it is not to be stored, refusals too", async () => {
    const { ask } = await setup();
    const at = (
      query: string,
      { app = "player", method = "GET", cookie = "" } = {},
    ) =>
      SELF.fetch(
        `https://sharpen.example/api/${app}/hone/replay?guild=${guildId}&team=t&id=${full}&${query}`,
        { method, headers: cookie ? { Cookie: cookie } : {} },
      );
    const { cookie } = await signedIn({ id: userId });
    const review = await signedIn({ id: REVIEW_USER }, { audience: "review" });
    for (const what of parts) {
      const query = `record=${what}`;
      const answers: [number, Response][] = [
        [200, await ask(query)],
        [404, await ask(query, "game-")],
        [404, await ask(`${query}&part=0`)],
        [401, await at(query)],
        [401, await at(query, { cookie: review.cookie })],
        [404, await at(query, { app: "team", cookie })],
        [405, await at(query, { method: "POST", cookie })],
      ];
      for (const [status, response] of answers) {
        expect(response.status, query).toBe(status);
        const kept = response.headers.get("Cache-Control");
        expect(kept, `${status} ${query}`).toContain("no-store");
        for (const name of ["ETag", "Last-Modified", "Expires", "Age"])
          expect(response.headers.has(name), name).toBe(false);
        await response.body?.cancel();
      }
    }
  });

  it("names no place in the storage and nothing of how a part was made", async () => {
    const { ask, as, wear } = await setup();
    await wear(22);
    const secret = [
      ...Object.values(head.parts).map((p) => p.make),
      ...["replays/", "/record/", "head.json", "made-up-1", prefix],
    ];
    const plain = async (response: Response) => {
      const data = await response.arrayBuffer();
      const packed = response.headers
        .get("Content-Type")
        ?.includes("octet-stream");
      return new Response(
        packed
          ? new Blob([data])
              .stream()
              .pipeThrough(new DecompressionStream("gzip"))
          : data,
      ).text();
    };
    for (const [app, roles] of [
      ["player", [member]],
      ["gameday", [member, alternate]],
    ] as const) {
      as(...roles);
      for (const what of [...parts, "places&minute=9", "nothing"]) {
        const response = await ask(`record=${what}`, full, "t", app);
        const said = `${JSON.stringify([...response.headers])}${await plain(response)}`;
        for (const word of secret) expect(said, what).not.toContain(word);
        expect(said, what).not.toMatch(
          /"(?:make|of|from|prior|key|prefix)":\s*["{]/,
        );
      }
    }
  });
});

describe("The puck at its public address", () => {
  type Puck = {
    runs: unknown[];
    who: number[][];
    bends: [number, number, number, string, number | null][];
  };
  const run = {
    from: 0,
    x: [1000, ...Array(599).fill(0)],
    y: [400, ...Array(599).fill(0)],
    how: "s".repeat(600),
    sure: Array(600).fill(90),
    speed: Array(600).fill(10),
    free: Array(600).fill(0),
  };
  const paths = [1, 2, 5, 8, 9, 11, 3];
  const who = paths.map((path) => [310, 320, path, 40]);
  const early = paths.map((path) => [100, 110, path, 40]);
  const bends = paths.map((path, i) => [100 + i, 1000, 400, "touch", path]);

  it("names only paths the reader may see", async () => {
    const { ask, as, wear } = await setup();
    await putPart("puck", { runs: [run], who: [...early, ...who], bends });
    const got = async (app = "player") => {
      const reply = await unpacked<Puck>(
        "puck",
        ask("record=puck&minute=0", full, "t", app),
      );
      return [
        reply.runs.length,
        reply.who.map(([from, , path]) => `${from}:${path}`),
        reply.bends.map((b) => b[4]),
      ];
    };
    const none = [1, [], Array(7).fill(null)];
    // Somebody whose number is not known.
    expect(await got()).toEqual(none);
    await wear(22);
    expect((await got())[1]).toEqual(["310:9"]);
    as(member, alternate);
    const staff = await got("gameday");
    expect(JSON.stringify(staff)).not.toMatch(/:(11|3)"/);
    expect((staff[2] as unknown[]).slice(5)).toEqual([null, null]);
    // The other team, and nobody's role.
    as(other);
    await missing(ask("record=puck&minute=0"));
    await missing(ask("record=puck&minute=0", full, "u"));
    await missing(ask("record=head&more=1", full, "u"));
    as(member);
    for (const query of [
      "record=puck",
      "record=puck&minute=2",
      "record=puck&minute=-1",
      "record=puck&minute=00",
      "record=puck&minute=0&minute=1",
      "record=puck&minute=0&more=1&more=1",
      "record=puck&minute=0&own=1",
      "record=shifts&more=1&minute=0",
      "record=tally&more=1",
      "record=__proto__&minute=0",
      "record=constructor&minute=0",
    ])
      await missing(ask(query), query);
    // Everything new is gone with the person.
    await db((sql) =>
      sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES ('p',1)"),
    );
    expect(await got()).toEqual(none);
    const top = await json<SentHead>(ask("record=head&more=1"));
    expect(top.own).toEqual([]);
    // More stretches than four to a moment are not read.
    const whole = Array.from({ length: 5 }, () => [0, 599, 5, 100]);
    await putPart("puck", { runs: [run], who: whole.slice(1), bends: [] });
    await good(ask("record=puck&minute=0"));
    await putPart("puck", { runs: [run], who: whole, bends: [] });
    await missing(ask("record=puck&minute=0"));
  });

  it("tells a player nothing more of a teammate than the line in the shifts and the head", async () => {
    const { ask, wear } = await setup();
    await wear(22);
    const top = await json<object>(ask("record=head&more=1"));
    const plain = await json<object>(ask("record=head"));
    const added = Object.keys(top).filter((k) => !(k in plain));
    expect(added.sort()).toEqual(["cuts", "own", "twice"]);
    const some = await unpacked<Shift[]>("shifts", ask("record=shifts&more=1"));
    expect(some.flatMap((s) => s.parts.map(([p]) => p)).sort()).toEqual([
      5, 8, 9,
    ]);
    expect(some.filter((s) => !s.mine).map((s) => s.sure)).toEqual([[]]);
  });
});

describe("Feet and digits of today's replay", () => {
  const looks = (ask: Ask, n: number, more = "") =>
    json<ReplayTick[]>(ask(`part=${n}&map=1${more}`));
  /** One path at a second of the film. */
  const spot = async (ask: Ask, second: number, id: number, more = "") =>
    (await looks(ask, Math.floor(second / 20), more))[
      (second % 20) * 5
    ]?.[4]?.find((s) => s[0] === id);
  const digit = async (ask: Ask, second: number, id: number) =>
    (await spot(ask, second, id, "&tracks=1"))?.[14];

  it("takes every place from the record, also over the feet of an old map", async () => {
    const { ask } = await setup();
    const record = openRecord(head, { places: { 0: await part("places") } });
    const filled = await looks(ask, 0);
    const at = record.judge(2, 10, "other");
    expect(at).not.toBeNull();
    expect((await spot(ask, 10, 2))?.slice(5, 7)).toEqual([
      Math.round(((at?.x ?? 0) - 100) * 10) + 0,
      Math.round(((at?.y ?? 0) - 42.5) * 10) + 0,
    ]);
    // Not on the ice yet, and never in the record.
    expect((await spot(ask, 2, 1))?.slice(5, 7)).toEqual([null, null]);
    expect((await spot(ask, 10, 40))?.slice(5, 7)).toEqual([null, null]);
    await storeMaps({}, 85);
    expect(await looks(ask, 0)).toEqual(filled);
  });

  it("shows no place for a film without a record, and keeps an old map's own", async () => {
    const { ask } = await setup({ record: false });
    expect((await spot(ask, 10, 2))?.[5]).toBeNull();
    await storeMaps({}, 85);
    expect((await spot(ask, 10, 2))?.[5]).toBe(85);
    // A broken part is no place either, and no failure.
    await storeRecord();
    await putPart("places", "{");
    await film().put(
      recordKey(prefix, "places", head.parts.places?.make ?? "", 0, 2),
      "broken, but long enough",
    );
    expect((await spot(ask, 10, 2))?.[5]).toBeNull();
  });

  it("puts 9 and 17 on their own stretches and drops digits nobody vouches for", async () => {
    const { ask } = await setup();
    // The old map read 9 on path 1 to the end, and 55 on a path without a row.
    await storeMaps({ 1: 9, 40: 55 });
    expect(await digit(ask, 10, 1)).toBe(9);
    for (const second of [2, 25, 45])
      expect(await digit(ask, second, 1)).toBeNull();
    expect(await digit(ask, 55, 1)).toBe(17);
    expect(await digit(ask, 10, 40)).toBeNull();
    // Without tracks no digit at all.
    expect((await spot(ask, 10, 1))?.length).toBe(12);
  });

  it("tells jumps and one sweater's chart from the same rows", async () => {
    const { ask } = await setup();
    await film().put(`${prefix}sightings.json`, JSON.stringify([[1000, 55]]));
    const jumps = await json<number[][]>(ask("sightings=1"));
    expect(jumps).toContainEqual([6000, 9, 1]);
    expect(jumps).toContainEqual([50_000, 17, 1]);
    expect(jumps.some((s) => s[1] === 55)).toBe(false);
    // 10 of ours is read in two parts; a jump in the second starts with it.
    expect(jumps.filter((s) => s[1] === 10 && s[2] === 1)).toEqual([
      [2000, 10, 1],
      [20_000, 10, 1],
    ]);
    const chart = async (jersey: number) => {
      const { rows } = await json<MotionPage>(
        ask(`motion=1&part=0&jersey=${jersey}&color=1`),
      );
      expect(rows.every((r) => r[1] === 1 && r[2] !== null)).toBe(true);
      return [rows[0]?.[0], rows.at(-1)?.[0]];
    };
    expect(await chart(9)).toEqual([6e6, 20e6]);
    expect(await chart(17)).toEqual([50e6, 59.8e6]);
  });

  // Path 11 is on their side, in 10 and once read as 9 in our color. Whose path 7 is nobody knows.
  describe("with somebody on the other side", () => {
    const theirs: typeof read = [
      [2, 9, 1, 40, 94, 20, 300],
      [11, 10, 6, 9, 92, 505, 530],
      [11, 9, 1, 40, 94, 540, 590],
      [7, 30, 1, 40, 94, 20, 300],
    ];
    /** All three of the older answers: the jumps, the digits on the map and who a sweater's chart follows. */
    const charted = [
      [9, 1],
      [30, 1],
      [10, 6],
    ];
    const answers = async (ask: Ask, app: string, sweaters = charted) => {
      const get = <T>(query: string) => json<T>(ask(query, full, "t", app));
      const digits = [];
      for (const n of [0, 2])
        for (const tick of await get<ReplayTick[]>(`part=${n}&map=1&tracks=1`))
          for (const s of tick[4] ?? []) if (s[14]) digits.push([s[0], s[14]]);
      const charts: Record<string, number[]> = {};
      for (const [jersey, color] of sweaters) {
        const { rows } = await get<MotionPage>(
          `motion=1&part=0&jersey=${jersey}&color=${color}`,
        );
        charts[`${jersey}/${color}`] = [...new Set(rows.map((r) => r[1]))];
      }
      return {
        jumps: (await get<number[][]>("sightings=1")).map((s) => s.slice(1)),
        digits: [...new Set(digits.map(String))].sort(),
        charts,
      };
    };
    const both = async ({ ask, as }: Awaited<ReturnType<typeof setup>>) => {
      const player = await answers(ask, "player");
      as(member, alternate);
      expect(await answers(ask, "gameday")).toEqual(player);
      as(member);
      return player;
    };

    it("tells nobody their number in a film with a record", async () => {
      const made = await setup();
      await writeRows(theirs);
      expect(await both(made)).toEqual({
        // One in each of the two parts they are in.
        jumps: [
          [9, 1],
          [9, 1],
        ],
        digits: ["2,9"],
        charts: { "9/1": [2], "30/1": [], "10/6": [] },
      });
    });

    it("tells no number while the sides or the rows of a record are missing", async () => {
      const made = await setup();
      await storeMaps({ 2: 9, 11: 10 });
      await writeRows(theirs);
      const none = {
        ...{ jumps: [], digits: [] },
        charts: { "9/1": [], "30/1": [], "10/6": [] },
      };
      await putPart("paths", [{ id: 1 }]);
      expect(await both(made)).toEqual(none);
      await storeRecord();
      await db((sql) => sql.exec("DELETE FROM hone_path_films"));
      // Without rows nothing says whose a path is: a player is refused the other color's chart.
      const { ask, as } = made;
      await missing(
        ask("motion=1&part=0&jersey=10&color=6", full, "t", "player"),
      );
      expect(await answers(ask, "player", charted.slice(0, 2))).toEqual({
        ...none,
        charts: { "9/1": [], "30/1": [] },
      });
      as(member, alternate);
      expect(await answers(ask, "gameday")).toEqual(none);
    });

    it("keeps a player to our color's charts in a film without a record", async () => {
      const { ask, as } = await setup({ record: false, rows: false });
      await storeMaps({ 2: 9, 11: 10 });
      const jumps = [
        [1000, 9, 1],
        [1000, 10, 6],
      ];
      await film().put(`${prefix}sightings.json`, JSON.stringify(jumps));
      const chart = (jersey: number, color: number, app = "player") =>
        ask(`motion=1&part=0&jersey=${jersey}&color=${color}`, full, "t", app);
      const follows = async (reply: Promise<Response>) => [
        ...new Set((await json<MotionPage>(reply)).rows.map((r) => r[1])),
      ];
      const told = async (app: string) => {
        const reply = await good(ask("sightings=1", full, "t", app));
        const digits = [];
        for (const tick of await json<ReplayTick[]>(
          ask("part=0&map=1&tracks=1", full, "t", app),
        ))
          for (const s of tick[4] ?? []) if (s[14]) digits.push(s[14]);
        return {
          // The one color a chart is given for. Nothing: every color.
          only: reply.headers.get("X-Replay-Chart-Color"),
          jumps: ((await reply.json()) as number[][]).map((s) => s.slice(1)),
          digits: [...new Set(digits)].sort((a, b) => a - b),
        };
      };
      const seen = {
        jumps: [
          [9, 1],
          [10, 6],
        ],
        digits: [9, 10],
      };

      // A player: our color 1 and no other.
      expect(await told("player")).toEqual({ only: "1", ...seen });
      expect(await follows(chart(9, 1))).toEqual([2]);
      expect(await follows(chart(30, 1))).toEqual([]);
      await missing(chart(10, 6));
      // A Captain or Alternate: every sweater.
      as(member, alternate);
      expect(await told("gameday")).toEqual({ only: null, ...seen });
      expect(await follows(chart(9, 1, "gameday"))).toEqual([2]);
      expect(await follows(chart(10, 6, "gameday"))).toEqual([11]);
      await db((sql) =>
        markForgotten(
          sql,
          { team_id: "t", film: full, number: 10, color: 6 },
          0,
        ),
      );
      expect(await follows(chart(10, 6, "gameday"))).toEqual([]);

      // Nobody knows which color was ours: only they.
      await db((sql) => {
        sql.exec("DELETE FROM hone_forgotten");
        sql.exec("UPDATE hone_studies SET home_color=NULL,away_color=NULL");
      });
      expect(await follows(chart(9, 1, "gameday"))).toEqual([2]);
      expect(await follows(chart(10, 6, "gameday"))).toEqual([11]);
      as(member);
      expect(await told("player")).toEqual({ only: "0", ...seen });
      await missing(chart(9, 1));
      await missing(chart(10, 6));
    });

    it("tells both sides where the team plays itself", async () => {
      const made = await setup();
      await db((sql) => {
        sql.exec("UPDATE hone_jobs SET kind='scrimmage'");
        sql.exec("UPDATE games SET kind='scrimmage'");
      });
      await writeRows(theirs);
      const { jumps, ...told } = await both(made);
      expect(told).toEqual({
        digits: ["11,10", "11,9", "2,9", "7,30"],
        charts: { "9/1": [2, 11], "30/1": [7], "10/6": [11] },
      });
      expect(jumps).toContainEqual([10, 6]);
    });
  });

  it("before its rows shows an old map's digits, without those of somebody forgotten", async () => {
    const { ask } = await setup({ record: false, rows: false });
    await storeMaps({ 1: 9, 2: 10 });
    const rows = [
      [1000, 9, 1],
      [1000, 10, 1],
    ];
    await film().put(
      `${prefix}sightings.json`,
      JSON.stringify([rows[0], rows[1]]),
    );
    const digits = async () => [await digit(ask, 1, 1), await digit(ask, 1, 2)];
    expect(await digits()).toEqual([9, 10]);
    expect(await json(ask("sightings=1"))).toEqual(rows);
    await db((sql) =>
      markForgotten(sql, { team_id: "t", film: full, number: 9, color: 1 }, 0),
    );
    expect(await digits()).toEqual([null, 10]);
    expect(await json(ask("sightings=1"))).toEqual([rows[1]]);
  });
});

// Bodies of paths 1, 2, 5 and 7, and a second minute without anybody.
describe("The bodies of a film, by the minute", () => {
  const bodyKey = (n = 0) =>
    recordKey(prefix, "body", madeBody.make, n, madeBody.files);
  const stand = (set: string) =>
    db((sql) => sql.exec(`UPDATE hone_bodies SET ${set}`));
  /** Made now: whoever is hidden from the film at this moment is not in them. */
  const finish = () =>
    db((sql) =>
      sql.exec(
        "UPDATE hone_bodies SET state='done',stale=0,shut=?",
        JSON.stringify(closedIn(sql, "t", full)),
      ),
    );
  async function drawn() {
    const { ask, ...rest } = await setup();
    const file = await minutes();
    for (const n of [0, 1]) await film().put(bodyKey(n), file[n] as Uint8Array);
    await film().put(
      headKey(prefix),
      JSON.stringify({ ...head, parts: { ...head.parts, body: madeBody } }),
    );
    await finish();
    const body = (n = 0, id = full, team = "t", app = "player") =>
      ask(`record=body&minute=${n}`, id, team, app);
    return { ask, body, stored: file["0"] as Uint8Array, ...rest };
  }
  const opened = async (reply: Promise<Response>) => {
    const data = await (await good(reply)).arrayBuffer();
    const whole = { ...head, parts: { ...head.parts, body: madeBody } };
    return (await unpackPart("body", data, whole)) as BodyFile;
  };
  const ids = async (reply: Promise<Response>) =>
    (await opened(reply)).rows.map((row) => row.id);
  const hide = (film = full, number: number | null = 10, color = -1) =>
    db((sql) =>
      markForgotten(
        sql,
        { team_id: "t", film, number, color } as Parameters<
          typeof markForgotten
        >[1],
        0,
      ),
    );
  const colors = (home: number, away: number) =>
    db((sql) =>
      sql.exec(
        "UPDATE hone_studies SET home_color=?,away_color=? WHERE source=?",
        ...[home, away, full],
      ),
    );

  it("gives everybody who gets the replay the same, and the head says nothing of them", async () => {
    const { ask, as, body } = await drawn();
    expect(await ids(body())).toEqual([1, 2, 5, 7]);
    expect(await ids(body(1))).toEqual([]);
    const {
      figures: _,
      today: __,
      ...told
    } = await json<SentHead>(ask("record=head"));
    expect(told.parts).not.toHaveProperty("body");
    expect(validSentHead(told)).toBe(true);
    const one = await opened(body());
    as(member, alternate);
    expect(await opened(body(0, full, "t", "gameday"))).toEqual(one);
  });

  it("is refused to everybody else, for other films, clips and wrong minutes", async () => {
    const { ask, as, body } = await drawn();
    const clip = "20000000-0000-4000-8000-000000000004";
    for (const id of ["", clip, `clip-${clip}`, `game-${clip}`, "game-"])
      await missing(body(0, id), id);
    await missing(body(0, full, "u"));
    for (const query of [
      "record=body",
      "record=body&minute=",
      "record=body&minute=2",
      "record=body&minute=00",
      "record=body&minute=-1",
      "record=body&minute=0&minute=1",
      "record=body&minute=0&part=0",
      "record=body&minute=0&path=1",
    ])
      await missing(ask(query), query);
    as(other);
    await missing(body());
    as(member);
    await good(body());
  });

  it("has none before they are done, while they are made again and once their record is another", async () => {
    const { body } = await drawn();
    for (const set of [
      "state='waiting'",
      "state='running'",
      "state='without'",
      "state='done',stale=1",
    ]) {
      await stand(set);
      await missing(body(), set);
    }
    await finish();
    await good(body());
    // The numbers of a new record: the bodies are of the old one.
    await writeRows();
    await missing(body());
    await finish();
    await good(body());
    // Its places were found anew, whatever the row still says.
    const places = { ...head.parts.places, make: "0123456789ab" };
    await film().put(
      headKey(prefix),
      JSON.stringify({
        ...head,
        parts: { ...head.parts, places, body: madeBody },
      }),
    );
    await missing(body());
  });

  it("leaves out whoever is hidden from the film, also as one of the other team, and never sends the stored file", async () => {
    const { body, stored } = await drawn();
    // The other team wears what 10 on path 2 wears.
    await colors(6, 1);
    await hide();
    // Hidden since they were made: nobody's, until they are made again.
    await missing(body());
    await finish();
    expect(await ids(body())).toEqual([1, 5, 7]);
    const kept = await film().get(bodyKey());
    expect(new Uint8Array((await kept?.arrayBuffer()) ?? [])).toEqual(stored);
    // The colors were the wrong way round: ours is back, and theirs was in no file.
    await colors(1, 6);
    await missing(body());
    await finish();
    expect(await ids(body())).toEqual([1, 2, 5, 7]);
    await hide(full, 9, 1);
    await missing(body());
  });

  it("asks once more after the last read, inside one of the places for films", async () => {
    await drawn();
    type Server = {
      env: Env;
      figurePlaces: { film<T>(work: () => Promise<T>): Promise<T> };
      honeRecordAnswer(...all: unknown[]): Promise<Response>;
    };
    const player = {
      ...{ id: userId, name: "Skater", roles: [member], permissions: "0" },
    };
    const during = (change: string) =>
      runInDurableObject(workshop(), async (instance, state) => {
        const server = instance as unknown as Server;
        const bucket = server.env.HONE_FILM;
        const real = bucket.get.bind(bucket) as (key: string) => unknown;
        const places = vi.spyOn(server.figurePlaces, "film");
        const get = vi.spyOn(bucket, "get").mockImplementation((async (
          key: string,
        ) => {
          const found = await real(key);
          if (key === bodyKey()) state.storage.sql.exec(change);
          return found;
        }) as typeof bucket.get);
        const answer = await server.honeRecordAnswer(
          player,
          "player",
          "t",
          full,
          "?record=body&minute=0",
        );
        await answer.arrayBuffer();
        const read = get.mock.calls.filter(([key]) => key === bodyKey()).length;
        const took = places.mock.calls.length;
        get.mockRestore();
        places.mockRestore();
        return [answer.status, read, took];
      });
    expect(await during("SELECT 1")).toEqual([200, 1, 1]);
    for (const change of [
      "UPDATE hone_bodies SET state='waiting'",
      "UPDATE profiles SET roles='[]'",
      "UPDATE hone_jobs SET active=0,coverage=NULL,state='withdrawn'",
    ]) {
      await finish();
      expect(await during(change), change).toEqual([404, 1, 1]);
    }
  });
});

// Number 10 is on path 2 in our color 1 and on path 11 in their color 6.
describe("The other team's number, on request", () => {
  const second = "10000000-0000-4000-8000-000000000002";
  const out = (number = 10, team = "t", game = "game") =>
    workshop().platformForgetOther(team, game, number, "100000000000000900");
  const marks = () =>
    db((sql) =>
      sql
        .exec(
          "SELECT team_id,film,number,color FROM hone_forgotten ORDER BY 1,2",
        )
        .toArray(),
    );
  const record = async (film = full) => {
    const rows = (await db((sql) => numbersOf(sql, "t", film))) ?? [];
    return {
      // Which of the two paths a 10 is told on.
      ten: rows
        .filter((r) => r[1] === 10 && (r[0] === 2 || r[0] === 11))
        .map((r) => r[0]),
      rest: rows.filter((r) => r[0] !== 11),
    };
  };
  const studied = () =>
    db((sql) => {
      const { motion, lessons } = sql
        .exec<{ motion: string; lessons: string }>(
          "SELECT motion,lessons FROM hone_studies WHERE source=?",
          full,
        )
        .one();
      return { ...JSON.parse(motion), ...JSON.parse(lessons) };
    });
  const colors = [1, 6];
  const storeStudy = () =>
    db((sql) =>
      sql.exec(
        "UPDATE hone_studies SET motion=?,lessons=? WHERE source=?",
        JSON.stringify({
          jerseys: colors.map((color) => ({ number: 10, color })),
          pairs: colors.map((color) => ({ a: 10, b: 9, color })),
          routes: colors.map((color) => ({ number: 10, color })),
        }),
        JSON.stringify({
          observations: {
            positions: colors.map((color) => ({ number: 10, color })),
          },
        }),
        full,
      ),
    );
  const wore = (home: number | null, away: number | null, source = full) =>
    db((sql) =>
      sql.exec(
        "UPDATE hone_studies SET home_color=?,away_color=? WHERE source=?",
        home,
        away,
        source,
      ),
    );
  it("takes theirs out of the record, leaves ours whole and deletes nothing stored", async () => {
    await setup();
    await storeStudy();
    const before = await record();
    const held = await studied();
    expect(before.ten).toEqual([2, 11]);
    expect(await out()).toEqual({ done: true });
    const after = await record();
    expect(after.ten).toEqual([2]);
    expect(after.rest).toEqual(before.rest);
    expect(await studied()).toEqual(held);
    // Twice changes nothing.
    const stored = await marks();
    expect(stored).toEqual([
      { team_id: "t", film: "game-game", number: 10, color: -1 },
    ]);
    expect(await out()).toEqual({ done: true });
    expect(await marks()).toEqual(stored);
    expect(await record()).toEqual(after);
  });

  it("takes theirs out of the map and the jumps, and leaves ours", async () => {
    // Only a film without a record tells anybody the other side's sweaters.
    const { ask, as } = await setup({ record: false, rows: false });
    await storeMaps({ 2: 10, 11: 10 });
    const jumps = colors.map((color) => [1000, 10, color]);
    await film().put(`${prefix}sightings.json`, JSON.stringify(jumps));
    as(member, alternate);
    const get = <T>(query: string) => json<T>(ask(query, full, "t", "gameday"));
    const told = async () => {
      const digits = new Set<string>();
      for (const n of [0, 2])
        for (const tick of await get<ReplayTick[]>(`part=${n}&map=1&tracks=1`))
          for (const s of tick[4] ?? []) if (s[14]) digits.add(`${s[0]}`);
      return {
        digits: [...digits].sort(),
        jumps: (await get<number[][]>("sightings=1")).map((s) => s[2]),
      };
    };
    expect(await told()).toEqual({ digits: ["11", "2"], jumps: colors });
    expect(await out()).toEqual({ done: true });
    expect(await told()).toEqual({ digits: ["2"], jumps: [1] });
    // The other side is whichever one is not ours when the film is read.
    await wore(6, 1);
    expect(await told()).toEqual({ digits: ["11"], jumps: [6] });
    await wore(null, null);
    expect(await told()).toEqual({ digits: [], jumps: [] });
    await wore(1, 6);
    expect(await told()).toEqual({ digits: ["2"], jumps: [1] });
  });

  it("holds for a later reading that names their color otherwise, and for another camera", async () => {
    await setup();
    const again = read.map((row) =>
      row[0] === 11 ? ([11, 10, 3, ...row.slice(3)] as typeof row) : row,
    );
    await writeRows(again);
    expect((await record()).ten).toEqual([2, 11]);
    await out();
    await writeRows(again);
    expect((await record()).ten).toEqual([2]);
    await db((sql) =>
      sql.exec(
        `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,home_ref,away_ref,home_name,away_name,our_side,request,quote)
          SELECT ?,team_id,game_id,'g',level,kind,owner,state,created,updated,starts_at,ends_at,home_ref,away_ref,home_name,away_name,our_side,request,quote
          FROM hone_jobs WHERE id=?`,
        second,
        job,
      ),
    );
    const drawn = {
      paths: await part<PathRow[]>("paths"),
      shifts: await part<Shift[]>("shifts"),
    };
    // That camera names our color otherwise, and each film decides for itself.
    await db((sql) =>
      sql.exec(
        "INSERT OR IGNORE INTO hone_studies(team_id,source) VALUES ('t',?)",
        `game-${second}`,
      ),
    );
    await wore(2, 6, `game-${second}`);
    const otherwise = again.map((row) =>
      row[0] === 2 ? ([2, 10, 2, ...row.slice(3)] as typeof row) : row,
    );
    await db((sql) =>
      expect(writeNumbers(sql, "t", `game-${second}`, otherwise, drawn)).toBe(
        true,
      ),
    );
    expect((await record(`game-${second}`)).ten).toEqual([2]);
    expect(await out()).toEqual({ done: true });
    expect((await record(`game-${second}`)).ten).toEqual([2]);
    expect((await record()).ten).toEqual([2]);
  });

  it("gives ours back whole when the two colors are corrected afterwards", async () => {
    await setup();
    const before = await record();
    await wore(6, 1);
    expect(await out()).toEqual({ done: true });
    expect((await record()).ten).toEqual([11]);
    await writeRows();
    await wore(1, 6);
    expect((await record()).ten).toEqual([2]);
    expect((await record()).rest).toEqual(before.rest);
    await writeRows();
    expect((await record()).ten).toEqual([2]);
    expect(await out()).toEqual({ done: true });
    expect((await record()).ten).toEqual([2]);
    expect((await marks()).length).toBe(1);
  });

  it("hides both while our color becomes unknown, and only for that long", async () => {
    await setup();
    await out();
    await wore(null, null);
    expect((await record()).ten).toEqual([]);
    await writeRows();
    await wore(1, 6);
    expect((await record()).ten).toEqual([2]);
  });

  it("hides ours too where ours was asked for by itself", async () => {
    await setup();
    await out();
    await db((sql) =>
      markForgotten(sql, { team_id: "t", film: full, number: 10, color: 1 }, 0),
    );
    await writeRows();
    expect((await record()).ten).toEqual([]);
    await wore(6, 1);
    expect((await record()).ten).toEqual([11]);
    await wore(1, 6);
    expect((await record()).ten).toEqual([]);
  });

  it("is taken on while our color is not known, and hides both until it is", async () => {
    await setup();
    await wore(null, null);
    expect(await out()).toEqual({ done: true });
    expect((await record()).ten).toEqual([]);
    await wore(1, 6);
    expect((await record()).ten).toEqual([2]);
  });

  it("hides both while our color was only read, and tells ours once staff set it", async () => {
    await setup();
    await out();
    await wore(null, null);
    await db((sql) => {
      sql.exec(
        `INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires)
          VALUES ('read',?,'cut','rink',1,5,3,95,9999999999)`,
        job,
      );
      for (const [side, color] of [
        ["home", 1],
        ["away", 6],
      ])
        sql.exec(
          `INSERT INTO hone_reads(clip,side,metric,observed,confidence,at,jersey_points)
            VALUES ('read',?,'touch',1,.9,0,json_object('color',?))`,
          side,
          color,
        );
      // Everything else goes by that color.
      expect(ownColor(sql, job)).toBe(1);
    });
    expect((await record()).ten).toEqual([]);
    await wore(1, 6);
    expect((await record()).ten).toEqual([2]);
  });

  it("is noted for a game whose film comes later", async () => {
    await setup();
    await db((sql) =>
      sql.exec(
        `INSERT INTO games(id,team_id,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,status,created_at,updated_at)
          VALUES ('another','t',100,3700,'America/Los_Angeles','2030-01-01','02:00','Red','manual','final',1,1)`,
      ),
    );
    const filmOf = (game: string) =>
      db((sql) =>
        sql.exec("UPDATE hone_jobs SET game_id=? WHERE id=?", game, job),
      );
    await filmOf("another");
    expect(await out()).toEqual({ done: true });
    await filmOf("game");
    await writeRows();
    // The film is new to this game, so its colors are still to be picked.
    await wore(1, 6);
    expect((await record()).ten).toEqual([2]);
  });

  it("knows no other game, team or number", async () => {
    await setup();
    // Asked inside the object, so a refusal is not also an unhandled one.
    for (const [number, team, game] of [
      [10, "u", "game"],
      [10, "t", "nothing"],
      [100, "t", "game"],
      [-1, "t", "game"],
      [1.5, "t", "game"],
    ] as const)
      await runInDurableObject(workshop(), (room) =>
        expect(
          room.platformForgetOther(team, game, number, "100000000000000900"),
        ).rejects.toThrow("Player not found."),
      );
    expect(await marks()).toEqual([]);
  });
});

describe("What one person may read of records in an hour", () => {
  const count = (more = "") =>
    (env as Env).ACCOUNTS.prepare(
      `UPDATE "rateLimit" SET ${more} WHERE "key" = ?`,
    )
      .bind(`record:${userId}`)
      .run();

  it("counts every way of reading together, and nobody else", async () => {
    const { ask, as } = await setup();
    as(member, alternate);
    const session = await signedIn({ id: userId });
    const other = await signedIn({ id: "200000000000000001" });
    const at = (path: string, cookie = session.cookie) =>
      SELF.fetch(
        `https://sharpen.example/api/gameday/hone/${path}?guild=${guildId}&team=t&id=${full}${path === "replay" ? "&record=head" : ""}`,
        { headers: { Cookie: cookie } },
      );
    await good(ask("record=head"));
    await count('"count" = 897');
    expect((await at("figures")).status).toBe(200);
    expect((await at("number")).status).toBe(200);
    // The 900th, then the 901st in every way.
    await good(ask("record=paths"));
    for (const reply of [
      ask("record=head"),
      at("replay"),
      at("figures"),
      at("number"),
      SELF.fetch(
        `https://sharpen.example/api/player/hone/taps?guild=${guildId}&team=t&id=${full}`,
        { headers: { Cookie: session.cookie } },
      ),
    ]) {
      const refused = await reply;
      expect(refused.status).toBe(429);
      const wait = Number(refused.headers.get("Retry-After"));
      expect(await refused.json()).toEqual({
        error: expect.stringMatching(/^Try again in /),
      });
      expect(wait).toBeGreaterThan(0);
      expect(wait).toBeLessThanOrEqual(3600);
    }
    const before = outbound.getMockImplementation() as typeof fetch;
    outbound.mockImplementation(async (input, init) =>
      String(input).endsWith("/members/200000000000000001")
        ? Response.json({ roles: [member], user: { username: "Other" } })
        : before(input, init),
    );
    expect((await at("number", other.cookie)).status).not.toBe(429);
    // The hour is over.
    await count('"lastRequest" = "lastRequest" - 3600000');
    await good(ask("record=head"));
  });

  it("gets every place back after reads that fail and reads that never end", async () => {
    const { ask } = await setup();
    const bucket = await runInDurableObject(
      workshop(),
      (instance) => (instance as unknown as { env: Env }).env.HONE_FILM,
    );
    const get = vi.spyOn(bucket, "get");
    expectLogs("request_failed:internal");
    get.mockRejectedValue(new Error("no storage"));
    for (let i = 0; i < 5; i++)
      expect((await ask("record=head")).status).toBeGreaterThanOrEqual(500);
    get.mockClear();
    get.mockImplementation(() => new Promise<never>(() => {}));
    // The time a read may take is over at once. A timer of no length does not do: in the tests it never fires
    // inside the server's object.
    const later = setTimeout;
    const timers = vi.spyOn(globalThis, "setTimeout").mockImplementation(((
      run: () => void,
      ms?: number,
    ) => {
      if (ms !== 30_000) return later(run, ms);
      queueMicrotask(run);
      return 0;
    }) as typeof setTimeout);
    for (let i = 0; i < 5; i++)
      expect((await ask("record=head")).status).toBe(429);
    expect(get).toHaveBeenCalledTimes(5);
    timers.mockRestore();
    get.mockRestore();
    await good(ask("record=head"));
  });
});

describe("A rank that goes while a request is on its way", () => {
  type Server = {
    env: Env;
    figurePlaces: { film<T>(work: () => Promise<T>): Promise<T> };
    honeRecordAnswer(...all: unknown[]): Promise<Response>;
    honeNumber(...all: unknown[]): Promise<object>;
    honeMedia(...all: unknown[]): Promise<object>;
    honeVideo(...all: unknown[]): Promise<object>;
  };
  const captain = {
    id: userId,
    name: "Skater",
    roles: [member, alternate],
    permissions: "0",
  };
  const lost = JSON.stringify([member]);
  const lose = (sql: SqlStorage) =>
    sql.exec("UPDATE profiles SET roles=? WHERE discord_id=?", lost, userId);
  const roles = () =>
    db(
      (sql) =>
        sql
          .exec<{ roles: string }>(
            "SELECT roles FROM profiles WHERE discord_id=?",
            userId,
          )
          .one().roles,
    );
  const fixes = () =>
    db((sql) => sql.exec("SELECT * FROM hone_number_fixes").toArray().length);
  const change = { path: 1, at: 10, was: 9, number: 44 };
  /** All four places are taken; the request waits; the rank goes; the places come free. */
  const waiting = <T>(ask: (server: Server) => Promise<T>) =>
    runInDurableObject(workshop(), async (instance, state) => {
      const server = instance as unknown as Server;
      let open = () => {};
      const gate = new Promise<void>((done) => {
        open = done;
      });
      const held = [1, 2, 3, 4].map(() => server.figurePlaces.film(() => gate));
      const answer = ask(server);
      await scheduler.wait(20);
      lose(state.storage.sql);
      open();
      await Promise.all(held);
      return answer;
    });
  /** The rank goes right after the request is made: before what it awaits comes back. */
  const meanwhile = (ask: (server: Server) => Promise<object>) =>
    runInDurableObject(workshop(), async (instance, state) => {
      const answer = ask(instance as unknown as Server);
      lose(state.storage.sql);
      return answer;
    });

  it("is not brought back by a record answer that waited for a place", async () => {
    await setup();
    const status = await waiting(async (server) => {
      const answer = await server.honeRecordAnswer(
        captain,
        "gameday",
        "t",
        full,
        "?record=head",
      );
      await answer.arrayBuffer();
      return answer.status;
    });
    expect(status).not.toBe(200);
    expect(await roles()).toBe(lost);
  });

  it("saves no change that waited for a place", async () => {
    await setup();
    await waiting((server) =>
      server.honeNumber(captain, "gameday", "t", full, change),
    );
    expect([await fixes(), await roles()]).toEqual([0, lost]);
  });

  it("saves no change when it goes while the store is read", async () => {
    await setup();
    await runInDurableObject(workshop(), async (instance, state) => {
      const server = instance as unknown as Server;
      const had = server.env;
      const bucket = had.HONE_FILM;
      server.env = {
        ...had,
        HONE_FILM: {
          head: (key: string) => bucket.head(key),
          put: (key: string, value: string) => bucket.put(key, value),
          list: (options: R2ListOptions) => bucket.list(options),
          delete: (key: string) => bucket.delete(key),
          get: (key: string) => {
            lose(state.storage.sql);
            return bucket.get(key);
          },
        } as unknown as R2Bucket,
      };
      try {
        await server.honeNumber(captain, "gameday", "t", full, change);
      } finally {
        server.env = had;
      }
    });
    expect([await fixes(), await roles()]).toEqual([0, lost]);
  });

  it("is not brought back by finishing a goalie film", async () => {
    await setup();
    const upload = "20000000-0000-4000-8000-000000000002";
    await db((sql) => {
      const now = Math.floor(Date.now() / 1000);
      sql.exec(
        `INSERT INTO hone_uploads(id,team_id,owner,bytes,created,completed,goalie_camera)
          VALUES (?1,'t',?2,4096,?3,?3,?4)`,
        upload,
        userId,
        now,
        JSON.stringify({ staff: true }),
      );
    });
    const reply = await meanwhile((server) =>
      server.honeMedia(captain, "gameday", "t", {
        kind: "goalie",
        body: { action: "finish", id: upload },
      }),
    );
    expect(reply).toMatchObject({ error: "Team unavailable." });
    expect(await roles()).toBe(lost);
  });

  it("is not brought back by a look at the other team's schedule", async () => {
    await setup();
    // A club from the team's own games: nothing public is read for it.
    const rival = await db((sql) => scoutTeams(sql, "t")[0]?.id);
    const reply = await meanwhile((server) =>
      server.honeVideo(captain, "t", undefined, rival),
    );
    expect(reply).toMatchObject({ error: "Team unavailable." });
    expect(await roles()).toBe(lost);
  });
});

describe("A film that was read a second time", () => {
  const made = "0a1b2c3d4e5f";
  /** As a day after the switch: nothing of the first reading is left, only the film's own files. */
  async function switched() {
    const { objects } = await film().list({ prefix });
    for (const { key } of objects) {
      const name = key.slice(prefix.length);
      if (!/^(?:record\/.+|\d+\.json|index\.json)$/.test(name)) continue;
      const file = (await film().get(key)) as R2ObjectBody;
      await film().put(`${prefix}${made}/${name}`, await file.arrayBuffer());
      if (name !== "index.json") await film().delete(key);
    }
    await stands(made);
  }
  const stands = (word: string | null) =>
    db((sql) => {
      sql.exec("UPDATE hone_path_films SET made=?", word);
    });
  /** Everything a page asks of the reading of a film. */
  const files = [
    ...parts.map((part) => `record=${part}`),
    "record=names",
    "record=shifts&more=1",
    "record=mate&side=a&number=22",
    "record=body&minute=0",
    "part=0&map=1",
    "part=0&map=1&tracks=1",
    "part=0&motion=1&jersey=22&color=1",
    "sightings=1",
  ];
  async function opened() {
    const page = await setup();
    await page.wear(9);
    const seen = await minutes();
    for (const n of [0, 1])
      await film().put(
        recordKey(prefix, "body", madeBody.make, n, 2),
        seen[n] as Uint8Array,
      );
    const whole = { ...head, parts: { ...head.parts, body: madeBody } };
    await film().put(headKey(prefix), JSON.stringify(whole));
    await db((sql) => {
      sql.exec("UPDATE hone_bodies SET state='done',stale=0,shut='[]'");
      sql.exec("INSERT INTO people(id,name) VALUES ('q','Other')");
      sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES ('q',1)");
    });
    page.as(member, alternate);
    const { ask, taps } = page;
    /** The reading a page has goes behind the film in the address. */
    const of = (word?: string) => (word ? `${full}&make=${word}` : full);
    const all = (word?: string) => [
      ...files.map(
        (file) =>
          [file, () => ask(`${file}${of(word).slice(full.length)}`)] as const,
      ),
      ["taps", () => taps(undefined, of(word))] as const,
      [
        "numbers",
        () => taps(undefined, of(word), "t", "gameday/hone/number"),
      ] as const,
      [
        "figures",
        () => taps(undefined, of(word), "t", "player/hone/figures"),
      ] as const,
      [
        "one's figures",
        () =>
          taps(
            undefined,
            `${of(word)}&number=9&color=1`,
            "t",
            "player/hone/figures",
          ),
      ] as const,
    ];
    return { ...page, of, all };
  }
  const texts = async (
    all: ReturnType<Awaited<ReturnType<typeof opened>>["all"]>,
  ) => {
    const out: Record<string, string> = {};
    for (const [name, asked] of all) {
      const answer = await asked();
      expect(answer.status, name).toBe(200);
      const read = answer.headers.get("Content-Type")?.includes("octet")
        ? new Response(
            answer.body?.pipeThrough(new DecompressionStream("gzip")),
          )
        : answer;
      out[name] = await read.text();
    }
    return out;
  };
  async function refused(answer: Response, why: string) {
    expect(answer.status, why).toBe(409);
    expect(answer.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await answer.json()).toEqual({ error: "Film changed. Try again." });
  }

  it("answers all of it from the reading that stands, and to a page of the other one nothing", async () => {
    const { ask, all } = await opened();
    const before = await texts(all());
    expect((await ask("")).headers.has("X-Replay-Making")).toBe(false);
    for (const [name, asked] of all(made)) await refused(await asked(), name);
    await switched();
    // The page was opened before: it names no reading, which is the first.
    for (const word of [undefined, "ffffffffffff"])
      for (const [name, asked] of all(word))
        await refused(await asked(), `${name} of ${word}`);
    expect(await texts(all(made))).toEqual(before);
  });

  it("says in the film's own answer which reading stands, there with its record", async () => {
    const { ask } = await opened();
    await switched();
    const second = {
      ...manifest,
      parts: manifest.parts.map((part, n) =>
        n === 2 ? { ...part, plain: true } : part,
      ),
    };
    await film().put(`${prefix}${made}/index.json`, JSON.stringify(second));
    const first = await ask("");
    expect(first.headers.get("X-Replay-Making")).toBe(made);
    expect(first.headers.get("X-Replay-Record")).toBe("1");
    expect(await first.json()).toMatchObject({
      parts: [{ index: 0 }, { index: 1 }, { index: 2, plain: true }],
    });
    expect(await (await ask("")).text()).not.toContain(made);
    await missing(ask(`part=2&map=1&make=${made}`));
  });

  it("keeps the movie and what was said of it for every page", async () => {
    const { ask } = await opened();
    await film().put(`${prefix}0.mp4`, "movie");
    await film().put(
      `${prefix}highlights.json`,
      JSON.stringify([{ kind: "goal", before: 1, at: 2, after: 3 }]),
    );
    await switched();
    for (const word of ["", `&make=${made}`]) {
      expect(await (await ask(`part=0${word}`)).text()).toBe("movie");
      expect(await json<unknown[]>(ask(`highlights=1${word}`))).toHaveLength(1);
    }
  });

  it("saves no answer and no number that was given to the other reading", async () => {
    const { taps, of } = await opened();
    await switched();
    const rows = () =>
      db((sql) => [
        sql.exec("SELECT * FROM hone_taps").toArray().length,
        sql.exec("SELECT * FROM hone_number_fixes").toArray().length,
      ]);
    const tap = { shift: "1.50", answer: "not" };
    const fix = { path: 1, at: 10, was: 9, number: 44 };
    const number = "gameday/hone/number";
    for (const word of [undefined, "ffffffffffff"]) {
      await refused(await taps(tap, of(word)), "answer");
      await refused(await taps(fix, of(word), "t", number), "number");
    }
    expect(await rows()).toEqual([0, 0]);
    const saved = await taps(fix, of(made), "t", number);
    expect([saved.status, await saved.text()]).toEqual([
      200,
      expect.stringContaining('"ok":true'),
    ]);
    expect(await rows()).toEqual([0, 1]);
  });

  it("saves nothing when the reading changes while the film is read", async () => {
    await opened();
    const rows = await runInDurableObject(
      workshop(),
      async (_, { storage }) => {
        const { sql } = storage;
        let word: string | null = null;
        // The other reading takes its place after the first file.
        const bucket = {
          get: (key: string) => {
            word ??= made;
            sql.exec("UPDATE hone_path_films SET made=?", word);
            return film().get(key);
          },
        };
        const who = () => ({
          ...{ teamId: "t", guildId, now: Math.floor(Date.now() / 1000) },
          ...{ admin: false, review: false, staff: true, personId: "p" },
          ...{ userId, readOnly: false },
        });
        const back = () => {
          word = null;
          sql.exec("UPDATE hone_path_films SET made=NULL");
        };
        for (const press of [
          () =>
            changeNumber(storage, bucket as never, who, full, {
              ...{ path: 1, at: 10, was: 9, number: 44 },
            }),
          () =>
            pressTap(storage, bucket as never, who, full, {
              ...{ shift: "1.50", answer: "not" },
            }),
          () => filmTaps(sql, bucket as never, who, full),
          () => numberFixes(sql, bucket as never, who, full),
        ]) {
          back();
          await expect(press()).rejects.toThrow("Film changed. Try again.");
        }
        return [
          sql.exec("SELECT * FROM hone_taps").toArray().length,
          sql.exec("SELECT * FROM hone_number_fixes").toArray().length,
        ];
      },
    );
    expect(rows).toEqual([0, 0]);
  });

  it("sends nothing of the bodies and the names when the reading changes under the request", async () => {
    await opened();
    const grant = await grantFor(true);
    for (const what of ["body&minute=0", "names"]) {
      let asked = 0;
      const now = () => ({ prefix: asked++ ? `${prefix}${made}/` : prefix });
      if (what === "names") asked = 1;
      await refused(
        await recordResponse(
          film(),
          grant,
          new URLSearchParams(`record=${what}`),
          () => ({ ...now(), withheld: [] }),
          () => ({ ...now(), named: [] }),
        ),
        what,
      );
    }
  });
});
