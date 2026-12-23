import {
  env,
  evictDurableObject,
  runInDurableObject,
  SELF,
} from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Env } from "../src/env";
import { REVIEW_USER } from "../src/review/club";
import { stillsResponse } from "../src/stills-route";
import { clipStills } from "../src/team/coaching/evidence";
import { withdraw } from "../src/team/coaching/jobs";
import type { ReplayManifest } from "../src/team/coaching/replay-format";
import type { ReplayHighlight } from "../src/team/coaching/replay-highlights";
import { archivePrefix } from "../src/team/coaching/replays";
import { stillsPath } from "../src/team/coaching/resources";
import {
  type Still,
  stillAsks,
  validStills,
} from "../src/team/coaching/stills";
import { teamModule } from "../src/team/module";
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
const origin = "https://sharpen.example";
const player = "/api/player/hone",
  rally = "/api/gameday/hone";
const job = "10000000-0000-4000-8000-000000000001";
const mine = "20000000-0000-4000-8000-000000000001";
const theirs = "20000000-0000-4000-8000-000000000002";
const db = <T>(fn: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, state) => fn(state.storage.sql));
const film = () => (env as Env).HONE_FILM;

// Ten bytes a picture, each marked with its own place.
const jpeg = (place: number, size = 10) => {
  const data = new Uint8Array(size).fill(place);
  data.set([0xff, 0xd8, 0xff]);
  return data;
};
const joined = (...parts: Uint8Array[]) =>
  new Uint8Array(parts.flatMap((p) => [...p]));
const text = (data: Uint8Array) => btoa(String.fromCharCode(...data));
const pack: Still[] = [
  [7, "s", 0, 10],
  [7, "l", 10, 10],
  [5, "l", 20, 10],
  [9, "l", 30, 10],
  [6, "s", 40, 10],
];
const packed = joined(...[0, 1, 2, 3, 4].map((n) => jpeg(n)));

async function setup() {
  await workshop().bootstrap(guildId);
  await runInDurableObject(workshop(), (_, state) => {
    const { kv, sql } = state.storage;
    kv.put("settings", {
      ...kv.get<Record<string, unknown>>("settings"),
      alternateRoleId: alternate,
    });
    sql.exec("INSERT INTO teams(id,name) VALUES ('t','Blue'),('u','White')");
    sql.exec(
      "INSERT INTO team_roles(team_id,role_id,confirmed_by,confirmed_at) VALUES ('t',?,'test',0),('u',?,'test',0)",
      member,
      other,
    );
    sql.exec("INSERT INTO people(id,name) VALUES ('p','Skater')");
    sql.exec(
      "INSERT INTO profiles(discord_id,person_id,roles) VALUES (?,'p',?)",
      userId,
      JSON.stringify([member]),
    );
    sql.exec(
      "INSERT INTO team_hone(team_id,enabled,plus_enabled,plus_granted) VALUES ('t',1,1,1),('u',1,1,0)",
    );
  });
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
  const get = (path: string, init: RequestInit = {}) => {
    const url = new URL(path, origin);
    url.searchParams.set("guild", guildId);
    if (!url.searchParams.has("team")) url.searchParams.set("team", "t");
    return SELF.fetch(url.href, {
      headers: { Cookie: session.cookie },
      ...init,
    });
  };
  const stills = (
    ids: string,
    { surface = player, headers = {}, method = "GET", extra = "" } = {},
  ) => {
    const url = new URL(`${surface}/stills?ids=${ids}${extra}`, origin);
    url.searchParams.set("guild", guildId);
    if (!url.searchParams.has("team")) url.searchParams.set("team", "t");
    return SELF.fetch(url.href, {
      method,
      headers: { Cookie: session.cookie, ...headers },
    });
  };
  const pictures = async (
    ids: string,
    options?: Parameters<typeof stills>[1],
  ) => {
    const reply = await stills(ids, options);
    expect(reply.status).toBe(200);
    expect(reply.headers.get("Cache-Control")).toBe("private, no-store");
    expect(reply.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(reply.headers.get("Cross-Origin-Resource-Policy")).toBe(
      "same-origin",
    );
    const body = await reply.json<{ pictures: Record<string, string> }>();
    expect(Object.keys(body)).toEqual(["pictures"]);
    return body.pictures;
  };
  return {
    get,
    stills,
    pictures,
    shown: async (ids: string, options?: Parameters<typeof stills>[1]) =>
      Object.keys(await pictures(ids, options)).sort(),
    as: (...next: string[]) => {
      roles = next;
    },
  };
}
const now = () => Math.floor(Date.now() / 1000);

// One reviewed game with a clip of the viewer and one of a teammate.
async function reviewed() {
  const start = now() - 7200;
  await db((sql) => {
    sql.exec("INSERT INTO people(id,name) VALUES ('q','Teammate')");
    sql.exec(
      `INSERT INTO games(id,team_id,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,status,created_at,updated_at)
      VALUES ('game','t',?1,?1+3600,'America/Los_Angeles','2030-01-01','02:00','Red','manual','final',?1,?1)`,
      start,
    );
    sql.exec(
      `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,home_ref,away_ref,home_name,away_name,our_side,request,quote,active,coverage)
      VALUES (?1,'t','game','f','own','game','p','complete',?2,?2,?2,?2+3600,'t',json_array('name','red'),'Blue','Red','home','{}','{}',1,'{"complete":false,"replay":{"parts":1,"mapped":false}}')`,
      job,
      start,
    );
    sql.exec(
      "INSERT INTO hone_numbers(job,person_id,number,goalie) VALUES (?1,'p',7,0),(?1,'q',8,0)",
      job,
    );
    for (const [id, source, jersey, first] of [
      [mine, "mine", 7, 0],
      [theirs, "theirs", 8, 100],
    ] as const) {
      sql.exec(
        "INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires,stills) VALUES (?,?,?,'rink',?,?,?,91,?,?)",
        id,
        job,
        source,
        first,
        first + 12,
        first + 7,
        now() + 1800,
        JSON.stringify(pack.map(([at, ...rest]) => [first + at, ...rest])),
      );
      sql.exec(
        "INSERT INTO hone_reads(clip,side,metric,observed,confidence,jersey,at,before_at,after_at) VALUES (?,'home','touch',1,0.98,?,?,?,?)",
        id,
        jersey,
        first + 7,
        first + 5,
        first + 9,
      );
    }
  });
  for (const source of ["mine", "theirs"])
    await film().put(stillsPath(guildId, "t", job, source), packed);
}
const every = (clip: string) =>
  ["0.s", "0.l", "1.l", "2.l", "3.s"].map((p) => `${clip}.${p}`).join(",");

describe("Still pictures of a clip", () => {
  it("answers a mixed list with the viewer's own pictures and leaves the rest out", async () => {
    const { get, pictures, shown } = await setup();
    await reviewed();
    const panel = await (await get(player)).json<{
      evidence: {
        personal: { games: { clips: Record<string, unknown>[] }[] }[];
      };
    }>();
    expect(panel.evidence.personal[0]?.games[0]?.clips[0]).toMatchObject({
      id: mine,
      stills: { at: 0, before: 1, after: 2 },
    });
    expect(JSON.stringify(panel)).not.toContain(".stills");
    // The pack also holds a moment no decision of this viewer names.
    expect(
      await pictures(`${every(mine)},${theirs}.0.s,none.0.s,${mine}.9.s`),
    ).toEqual({
      [`${mine}.0.s`]: text(jpeg(0)),
      [`${mine}.0.l`]: text(jpeg(1)),
      [`${mine}.1.l`]: text(jpeg(2)),
      [`${mine}.2.l`]: text(jpeg(3)),
    });
    expect(await shown(every(theirs))).toEqual([]);
    // A size the moment was not cut in.
    expect(await shown(`${mine}.1.s`)).toEqual([]);
    await evictDurableObject(workshop());
    expect(await shown(`${mine}.0.s`)).toEqual([`${mine}.0.s`]);
  });

  it("follows the seat, the team and the grant on every request", async () => {
    const { stills, shown, as } = await setup();
    await reviewed();
    const ids = `${mine}.0.s,${theirs}.0.s`;
    expect((await stills(ids, { surface: rally })).status).toBe(404);
    as(member, alternate);
    expect(await shown(ids, { surface: rally })).toEqual(ids.split(",").sort());
    as(member);
    expect((await stills(ids, { extra: "&team=u" })).status).toBe(404);
    as(other);
    expect((await stills(ids)).status).toBe(404);
    // The other team's own member finds nothing of this one.
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=1 WHERE team_id='u'");
    });
    expect(await shown(ids, { extra: "&team=u" })).toEqual([]);
    as();
    expect((await stills(ids)).status).toBe(404);
    as(member);
    expect(await shown(ids)).toEqual([`${mine}.0.s`]);
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=0 WHERE team_id='t'");
    });
    expect(await shown(ids)).toEqual([]);
  });

  it("refuses the office, a sample account, a signed-out page, an administrator and a write", async () => {
    const { stills, as } = await setup();
    await reviewed();
    const ids = `${mine}.0.s`;
    const demo = await signedIn({ id: REVIEW_USER }, { audience: "review" });
    expect((await stills(ids, { surface: "/api/team/hone" })).status).toBe(404);
    expect(
      (await stills(ids, { headers: { Cookie: demo.cookie } })).status,
    ).toBe(401);
    expect((await stills(ids, { headers: { Cookie: "" } })).status).toBe(401);
    expect((await stills(ids, { method: "POST" })).status).toBe(405);
    as(admin);
    for (const surface of [player, rally])
      expect((await stills(ids, { surface })).status).toBe(404);
  });

  it("stops with a disputed number, an expired clip and a withdrawn review", async () => {
    const { shown } = await setup();
    await reviewed();
    const ids = every(mine);
    const run = (query: string) => db((sql) => void sql.exec(query));
    expect(await shown(ids)).toHaveLength(4);
    await run("UPDATE hone_numbers SET disputed=1 WHERE person_id='p'");
    expect(await shown(ids)).toEqual([]);
    await run("UPDATE hone_numbers SET disputed=0");
    await run("UPDATE hone_clips SET expires=1");
    expect(await shown(ids)).toEqual([]);
    await run(`UPDATE hone_clips SET expires=${now() + 1800}`);
    expect(await shown(ids)).toHaveLength(4);
    const paths = await db((sql) =>
      withdraw(
        sql,
        {
          guildId,
          teamId: "t",
          userId,
          personId: "p",
          now: now(),
          admin: false,
          review: false,
          staff: true,
        },
        job,
      ),
    );
    expect(paths).toContain(stillsPath(guildId, "t", job, "mine"));
    // The picture is still stored here, but nothing grants it.
    expect(await film().head(stillsPath(guildId, "t", job, "mine"))).not.toBe(
      null,
    );
    expect(await shown(ids)).toEqual([]);
  });

  it("gives a scouting picture only for the topics the viewer is shown", async () => {
    await setup();
    await reviewed();
    const rival = JSON.stringify(["name", "red"]);
    const topics = ["scout0", "scout1", "scout2", "scout3"];
    await db((sql) => {
      for (const [i, metric] of topics.entries()) {
        const id = `scout-clip-${i}`;
        sql.exec(
          "INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires,stills) VALUES (?,?,?,'rink',200,212,207,91,?,?)",
          id,
          job,
          id,
          now() + 1800,
          JSON.stringify([[207, "s", 0, 10]]),
        );
        sql.exec(
          "INSERT INTO hone_reads(clip,side,metric,observed,confidence,at) VALUES (?,'away',?,1,0.98,207)",
          id,
          metric,
        );
      }
      const asks = stillAsks(
        topics.map((_, i) => `scout-clip-${i}.0.s`).join(","),
      );
      if (!asks) throw new Error("expected a valid request");
      const grants = (staff: boolean, opponent?: string) =>
        clipStills(
          sql,
          { guildId, teamId: "t", personId: "p", staff },
          now(),
          opponent,
          asks,
        ).length;
      expect(grants(false, rival)).toBe(3);
      expect(grants(false)).toBe(0);
      expect(grants(true)).toBe(4);
    });
  });
});

describe("What a page may ask for", () => {
  const list = (count: number, name = (i: number) => `c${i}.0.s`) =>
    Array.from({ length: count }, (_, i) => name(i)).join(",");

  it.each([
    ["nothing", ""],
    ["25 pictures", list(25)],
    ["a repeated picture", "c.0.s,c.0.s"],
    ["five large pictures", list(5, (i) => `c${i}.0.l`)],
    ["five games", list(5, (i) => `game-${i}.0.s`)],
    ["a leading zero", "c.01.s"],
    ["a negative place", "c.-1.s"],
    ["another size", "c.0.m"],
    ["a path", "../c.0.s"],
    ["an extra part", "c.0.s.s"],
    ["a trailing comma", "c.0.s,"],
    ["a line break", "c.0.s\n"],
  ])("refuses %s", (_, ids) => {
    expect(stillAsks(ids)).toBeUndefined();
  });

  it("takes 24 pictures, four of them large, from four games", () => {
    expect(
      stillAsks(
        list(24, (i) => `${i < 4 ? "game-" : ""}c${i}.99.${i < 4 ? "l" : "s"}`),
      ),
    ).toHaveLength(24);
  });

  it("takes a place as far as a recording's highlights reach", () => {
    for (const place of [0, 99, 100, 383])
      expect(stillAsks(`game-a.${place}.s`)).toHaveLength(1);
    for (const place of [384, 1000, "007"])
      expect(stillAsks(`game-a.${place}.s`)).toBeUndefined();
  });

  it("answers a list it does not take with an error", async () => {
    const { stills } = await setup();
    for (const ids of [list(25), "c.0.s&ids=d.0.s", "c.0.s,c.0.s"])
      expect((await stills(ids)).status).toBe(400);
  });
});

describe("Still pictures of highlights", () => {
  const manifest: ReplayManifest = {
    version: 1,
    seconds: 3600,
    parts: [{ start: 0, seconds: 20 }],
  };
  const rows: ReplayHighlight[] = [
    { kind: "save", before: 0, at: 1.25, after: 2 },
    { kind: "pass", before: 5, at: 6, after: 7 },
    { kind: "shot", before: 10, at: 11, after: 12 },
  ];
  const prefix = archivePrefix(guildId, "t", job, true);
  // The second moment has no picture, and the third keeps its place.
  const list: Still[] = [
    [1.25, "s", 0, 10],
    [1.25, "l", 10, 10],
    [11, "s", 20, 10],
  ];
  const put = (name: string, value: unknown) =>
    film().put(`${prefix}${name}`, JSON.stringify(value));
  async function archive() {
    await reviewed();
    await put("index.json", manifest);
    await put("highlights.json", rows);
    await put("stills.json", list);
    await film().put(`${prefix}stills.bin`, packed);
  }
  const ids = ["0.s", "0.l", "1.s", "2.s", "3.s"]
    .map((p) => `game-${job}.${p}`)
    .join(",");

  it("names a picture by the highlight's place, to whoever may read the highlights", async () => {
    const { pictures, shown, as } = await setup();
    await archive();
    expect(await pictures(`${ids},${mine}.0.s`)).toEqual({
      [`game-${job}.0.s`]: text(jpeg(0)),
      [`game-${job}.0.l`]: text(jpeg(1)),
      [`game-${job}.2.s`]: text(jpeg(2)),
      [`${mine}.0.s`]: text(jpeg(0)),
    });
    as(member, other);
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=1 WHERE team_id='u'");
    });
    expect(await shown(ids, { extra: "&team=u" })).toEqual([]);
  });

  it("follows the highlights when the recording has none to show", async () => {
    const { get, shown } = await setup();
    await archive();
    const highlights = async () =>
      (await get(`${player}/replay?id=game-${job}&highlights=1`)).status;
    const change = (query: string) => db((sql) => void sql.exec(query));
    for (const [off, on] of [
      [
        "UPDATE hone_jobs SET state='failed',active=0,coverage=json_set(coverage,'$.replayOnly',json('true'))",
        "UPDATE hone_jobs SET state='complete',active=1,coverage=json_remove(coverage,'$.replayOnly')",
      ],
      [
        "UPDATE hone_jobs SET coverage=json_set(coverage,'$.replay.master',json('true'))",
        "UPDATE hone_jobs SET coverage=json_remove(coverage,'$.replay.master')",
      ],
      ["UPDATE hone_jobs SET active=0", "UPDATE hone_jobs SET active=1"],
      [
        "UPDATE team_hone SET plus_enabled=0",
        "UPDATE team_hone SET plus_enabled=1",
      ],
    ] as const) {
      expect(await highlights()).toBe(200);
      expect(await shown(ids)).toHaveLength(3);
      await change(off);
      expect(await highlights()).toBe(404);
      expect(await shown(ids)).toEqual([]);
      await change(on);
    }
  });

  it("leaves everything out when a list does not fit the recording", async () => {
    const { shown } = await setup();
    await archive();
    for (const [name, bad, good] of [
      ["index.json", { ...manifest, seconds: 3599 }, manifest],
      ["highlights.json", [...rows].reverse(), rows],
      ["highlights.json", rows.slice(0, 1), rows],
      ["stills.json", [...list].reverse(), list],
      ["stills.json", [[4000, "s", 0, 10]], list],
      ["stills.json", [[1.25, "s", 0, 64 * 1024 + 1]], list],
      ["stills.json", "x".repeat(64 * 1024), list],
    ] as const) {
      await put(name, bad);
      expect(await shown(ids), name).toEqual([]);
      await put(name, good);
      expect(await shown(ids)).toHaveLength(3);
    }
  });
});

describe("Sizes", () => {
  it("caps each picture and the whole list", () => {
    const valid = (entries: unknown) =>
      validStills(entries, 4 << 20, 0, 12, 24);
    expect(valid([[1, "s", 0, 64 * 1024]])).toBe(true);
    expect(valid([[1, "s", 0, 64 * 1024 + 1]])).toBe(false);
    expect(valid([[1, "l", 0, 512 * 1024]])).toBe(true);
    expect(valid([[1, "l", 0, 512 * 1024 + 1]])).toBe(false);
    expect(valid(Array.from({ length: 25 }, (_, i) => [1, "s", i, 1]))).toBe(
      false,
    );
  });

  it("does not read a pack whose list names a picture that is too large", async () => {
    await setup();
    await reviewed();
    await db((sql) => {
      const asks = stillAsks(`${mine}.0.s`);
      if (!asks) throw new Error("expected a valid request");
      const grants = () =>
        clipStills(
          sql,
          { guildId, teamId: "t", personId: "p", staff: false },
          now(),
          undefined,
          asks,
        );
      expect(grants()).toEqual([
        {
          id: `${mine}.0.s`,
          key: stillsPath(guildId, "t", job, "mine"),
          offset: 0,
          bytes: 10,
        },
      ]);
      for (const bad of [
        [...pack.slice(0, 4), [6, "s", 40, 64 * 1024 + 1]],
        [[7, "s", 4 * 1024 ** 2, 10]],
        "{",
      ]) {
        sql.exec(
          "UPDATE hone_clips SET stills=? WHERE id=?",
          typeof bad === "string" ? bad : JSON.stringify(bad),
          mine,
        );
        expect(grants()).toEqual([]);
      }
    });
  });

  it("sends only a whole JPEG of the length asked for", async () => {
    const read = async (offset: number, bytes: number) => {
      const reply = await stillsResponse(film(), {
        clips: [{ id: "one", key: "pack", offset, bytes }],
        games: [],
      });
      return (await reply.json<{ pictures: Record<string, string> }>())
        .pictures;
    };
    expect(await read(0, 10)).toEqual({});
    await film().put("pack", joined(jpeg(1), new Uint8Array(10), jpeg(2)));
    expect(await read(0, 10)).toEqual({ one: text(jpeg(1)) });
    expect(await read(10, 10)).toEqual({});
    expect(await read(20, 10)).toEqual({ one: text(jpeg(2)) });
    expect(await read(20, 11)).toEqual({});
    expect(await read(40, 10)).toEqual({});
  });
});
