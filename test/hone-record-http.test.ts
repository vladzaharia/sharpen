import { env, runInDurableObject, SELF } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Env } from "../src/env";
import { replayResponse } from "../src/replay-route";
import { REVIEW_USER } from "../src/review/club";
import { forgetFilm } from "../src/team/coaching/forget";
import { markForgotten } from "../src/team/coaching/forgotten";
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
  type RecordGrant,
  recordGrant,
} from "../src/team/coaching/record/grant";
import { openRecord } from "../src/team/coaching/record/judge";
import { writeNumbers } from "../src/team/coaching/record/numbers";
import { recordResponse } from "../src/team/coaching/record/serve";
import type {
  ReplayManifest,
  ReplaySpot,
  ReplayTick,
} from "../src/team/coaching/replay-format";
import type { MotionPage } from "../src/team/coaching/replay-motion";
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
  other = "100000000000000014";
const job = "10000000-0000-4000-8000-000000000001";
const full = `game-${job}`;
const prefix = archivePrefix(guildId, "t", job, true);
const film = () => (env as Env).HONE_FILM;
const db = <T>(fn: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, state) => fn(state.storage.sql));

// The drawn film: path 1 is 9 until 20.0 and 17 from 50.0, 22 is on paths 8 and 9, 10 of the other team on path 11.
const head = madeUp.head as unknown as Head;
const read = madeUp.numbers as unknown as Parameters<typeof writeNumbers>[3];
const raw = (gz: string) =>
  Uint8Array.from(atob(gz), (c) => c.charCodeAt(0)).buffer;
const files = madeUp.files as unknown as Record<
  PartName,
  Record<string, string>
>;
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

async function storeRecord() {
  await film().put(headKey(prefix), JSON.stringify(head));
  for (const [name, some] of Object.entries(files))
    for (const [n, gz] of Object.entries(some)) {
      const { make, files: many } = head.parts[name as PartName] ?? {
        make: "",
        files: 0,
      };
      await film().put(
        recordKey(prefix, name as PartName, make, Number(n), many),
        raw(gz),
      );
    }
}
const putPart = async (name: PartName, value: unknown) =>
  film().put(
    recordKey(prefix, name, head.parts[name]?.make ?? "", 0, 1),
    await pack(value),
  );
const writeRows = async () => {
  const drawn = {
    paths: await part<PathRow[]>("paths"),
    shifts: await part<Shift[]>("shifts"),
  };
  await db((sql) =>
    expect(writeNumbers(sql, "t", full, read, drawn)).toBe(true),
  );
};
/** Every path in every look of 20 seconds, with the map's own digit and feet. */
const map = (
  digits: Record<number, number> = {},
  feet: number | null = null,
): ReplayTick[] =>
  Array.from({ length: 100 }, (_, i): ReplayTick => {
    const spots = [1, 2, 8, 9, 11, 40].map((id): ReplaySpot => {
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
  return {
    ask,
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
type SentHead = Head & { figures: unknown; today: unknown };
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
      const numbers = await json<number[][]>(ask("record=numbers"));
      expect(numbers).toContainEqual([1, 9, 1, 60, 200, 94]);
      expect(numbers).toContainEqual([1, 17, 1, 500, 680, 94]);
      expect(numbers.every((r) => r.length === 6 && r[0])).toBe(true);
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
    expect(figures).toEqual(expect.arrayContaining([2, 5, 8, 9]));
    const all = moving(
      await unpacked<MoveMinute[]>(
        "movement",
        ask("record=movement&minute=0", full, "t", "gameday"),
      ),
    );
    expect(Object.keys(all)).toEqual(expect.arrayContaining(["1", "2"]));
    for (const theirs of [3, 4, 6, 7, 11]) {
      expect(figures).not.toContain(theirs);
      expect(all).not.toHaveProperty(String(theirs));
    }
    // In their own app they are one player among the others.
    expect((await json<SentHead>(ask("record=head"))).figures).toEqual([]);
  });

  it("sends no chance for a shift without a number", async () => {
    const { ask } = await setup();
    const shifts = await unpacked<Shift[]>("shifts", ask("record=shifts"));
    expect(shifts.map((s) => s.id)).toEqual(
      (await part<Shift[]>("shifts")).map((s) => s.id),
    );
    // 9 and 17 share shift 1, and nobody was read on shift 4.
    for (const id of [1, 4])
      expect(shifts.find((s) => s.id === id)?.sure).toEqual([]);
    expect(shifts.find((s) => s.id === 8)?.sure).not.toEqual([]);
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
      recordResponse(film(), strict, new URLSearchParams("record=head")),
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
  it("refuses other teams, clips and unknown films", async () => {
    const { ask, as } = await setup();
    const clip = "20000000-0000-4000-8000-000000000004";
    for (const what of ["head", "numbers", "places&minute=0"]) {
      for (const id of ["", clip, `clip-${clip}`, `game-${clip}`, "game-"])
        await missing(ask(`record=${what}`, id), `${id} ${what}`);
      await missing(ask(`record=${what}`, full, "u"));
    }
    as(other);
    await missing(ask("record=head"));
    as(member);
    await good(ask("record=head"));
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
    for (const what of ["head", "numbers", "movement&minute=0"])
      await missing(ask(`record=${what}`), what);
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
      "record=__proto__",
      "record=../head",
      "record=head&minute=0",
      "record=numbers&minute=0",
      "record=paths&minute=0",
      "record=places",
      "record=places&minute=",
      "record=places&minute=-1",
      "record=places&minute=00",
      "record=places&minute=1.0",
      "record=places&minute=1e1",
      "record=places&minute=1000",
      "record=places&minute=0&minute=1",
      "record=head&record=numbers",
      "record=head&part=0",
      "record=head&motion=1",
      "record=head&sightings=1",
      "record=head&make=b46de0360bf8",
    ])
      await missing(
        recordResponse(bucket, grant, new URLSearchParams(query)),
        query,
      );
    await missing(
      recordResponse(bucket, undefined, new URLSearchParams("record=head")),
    );
    expect(looked).toEqual([]);
    // Past the film's end only the head is read.
    await missing(
      recordResponse(
        bucket,
        grant,
        new URLSearchParams("record=places&minute=2"),
      ),
    );
    expect(looked).toEqual([headKey(prefix)]);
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

  it("has numbers for a film without a record, and survives a broken one", async () => {
    const { ask, as } = await setup({ record: false });
    as(member, alternate);
    await missing(ask("record=head"));
    await missing(ask("record=places&minute=0"));
    expect((await json<unknown[]>(ask("record=numbers"))).length).toBe(9);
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
});

// The conditions security gave for this address.
describe("A record at its public address", () => {
  const parts = [
    "head",
    "numbers",
    "paths",
    "clock",
    "shifts",
    "plays",
    "places&minute=0",
    "places&minute=1",
    "movement&minute=0",
    "movement&minute=1",
  ];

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
    await wear(10);
    const { figures } = await top();
    const mine = await text();
    expect(mine).toContain(2);
    expect(figures).toEqual(expect.arrayContaining(mine));
    for (const id of [8, 9, 11]) expect(figures).not.toContain(id);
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
    "holds no row of somebody %s, and no chance for a shift without a number",
    async (_, close) => {
      const { ask, as, wear } = await setup();
      await wear(22);
      const numbers = () => json<number[][]>(ask("record=numbers"));
      const chances = async () =>
        new Map(
          (await unpacked<Shift[]>("shifts", ask("record=shifts"))).map((s) => [
            s.id,
            s.sure.length,
          ]),
        );
      expect((await numbers()).map((r) => r[0])).toEqual(
        expect.arrayContaining([8, 9]),
      );
      expect((await chances()).get(8)).toBeGreaterThan(0);
      await db((sql) => {
        close(sql);
      });
      for (const roles of [[member], [member, alternate]]) {
        as(...roles);
        const left = await numbers();
        expect(left.length).toBeGreaterThan(0);
        expect(left.some(([id, n]) => n === 22 || id === 8 || id === 9)).toBe(
          false,
        );
        expect((await chances()).get(8)).toBe(0);
      }
      // Nor do they get their own figures of it.
      as(member);
      expect((await json<SentHead>(ask("record=head"))).figures).toEqual([]);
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
    for (const name of ["places", "movement"])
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

describe("Feet and digits of today's replay", () => {
  type Ask = Awaited<ReturnType<typeof setup>>["ask"];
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
