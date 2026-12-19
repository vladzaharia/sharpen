import {
  env,
  evictDurableObject,
  runInDurableObject,
  SELF,
} from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";
import { movieResponse, replayResponse } from "../src/replay-route";
import { movieBytes } from "../src/team/coaching/replay-format";
import { archivePrefix, historyPrefix } from "../src/team/coaching/replays";
import { clipPath } from "../src/team/coaching/resources";
import { teamModule } from "../src/team/module";
import { guildId, userId, workshop } from "./helpers";
import { scrimmageFixture } from "./scrimmage-fixture";
import { signedIn } from "./session";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const member = "100000000000000011";
const alternate = "100000000000000012";
const job = "10000000-0000-4000-8000-000000000001";
const clip = "20000000-0000-4000-8000-000000000001";
const prefix = archivePrefix(guildId, "t", job, false);
const film = () => (env as Env).HONE_FILM;
const data = new Uint8Array([0, 0, 0, 12, 102, 116, 121, 112, 10, 11, 12, 13]);
const manifest = {
  version: 1,
  seconds: 3600,
  lens: [-1, 20, 0.5],
  // Only the middle part is wholly inside the reviewed [100,230) window.
  parts: [
    { start: 99, seconds: 20 },
    { start: 160, seconds: 10 },
    { start: 229, seconds: 20 },
  ],
};
const key = `${prefix}1.mp4`;

async function setup() {
  const now = Math.floor(Date.now() / 1000);
  await workshop().bootstrap(guildId);
  await runInDurableObject(workshop(), (_, state) => {
    const { kv, sql } = state.storage;
    kv.put("settings", {
      ...kv.get<Record<string, unknown>>("settings"),
      alternateRoleId: alternate,
    });
    sql.exec("INSERT INTO teams(id,name) VALUES ('t','Blue')");
    sql.exec(
      "INSERT INTO team_roles(team_id,role_id,confirmed_by,confirmed_at) VALUES ('t',?,'test',0)",
      member,
    );
    sql.exec("INSERT INTO people(id,name) VALUES ('p','Skater')");
    sql.exec(
      "INSERT INTO profiles(discord_id,person_id,roles) VALUES (?,'p',?)",
      userId,
      JSON.stringify([member]),
    );
    sql.exec(
      "INSERT INTO team_hone(team_id,enabled,plus_enabled,plus_granted) VALUES ('t',1,1,1)",
    );
    sql.exec(
      `INSERT INTO games(id,team_id,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,status,created_at,updated_at)
      VALUES ('next','t',?1,?1+3600,'America/Los_Angeles','2030-01-02','04:00','Red','manual','scheduled',?1,?1)`,
      now + 86400,
    );
    sql.exec(
      `INSERT INTO hone_jobs(id,team_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,home_ref,away_ref,home_name,away_name,request,quote,active,coverage)
      VALUES (?1,'t','f','medium','game','p','complete',?2,?2,?2,?2+3600,json_array('name','green'),json_array('name','red'),'Green','Red','{}','{}',1,?3)`,
      job,
      now - 7200,
      JSON.stringify({
        complete: false,
        replay: { parts: manifest.parts.length, mapped: true },
      }),
    );
    sql.exec(
      "INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires) VALUES (?1,?2,?1,'rink',160,170,165,91,?3)",
      clip,
      job,
      now + 1800,
    );
    sql.exec(
      "INSERT INTO hone_reads(clip,side,metric,observed,confidence,at) VALUES (?,'away','scout0',1,0.96,165)",
      clip,
    );
  });
  await film().put(`${prefix}index.json`, JSON.stringify(manifest));
  await film().put(key, data);
  let roles = [member, alternate];
  outbound.mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith(`/guilds/${guildId}/members/${userId}`))
      return Response.json({ roles, user: { username: "Skater" } });
    if (url.endsWith(`/guilds/${guildId}/roles`))
      return Response.json([
        { id: guildId, name: "Everyone", permissions: "0" },
      ]);
    if (url.endsWith(`/guilds/${guildId}`))
      return Response.json({ owner_id: "100000000000000099" });
    throw new Error("Unexpected provider request");
  });
  const session = await signedIn({ id: userId });
  const seek = (
    range?: string,
    path = "replay?part=1",
    surface = "player",
    auth: Record<string, string> = { Cookie: session.cookie },
  ) => {
    const url = new URL(`https://sharpen.example/api/${surface}/hone/${path}`);
    url.searchParams.set("guild", guildId);
    url.searchParams.set("team", "t");
    if (!url.searchParams.has("id")) url.searchParams.set("id", clip);
    return SELF.fetch(url.href, {
      headers: { ...auth, ...(range !== undefined && { Range: range }) },
    });
  };
  return {
    seek,
    session,
    as: (...next: string[]) => {
      roles = next;
    },
  };
}

function privacy(response: Response) {
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(response.headers.get("Cross-Origin-Resource-Policy")).toBe(
    "same-origin",
  );
  expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  for (const name of ["Location", "ETag", "Last-Modified"])
    expect(response.headers.has(name)).toBe(false);
}

async function partial(response: Response, start: number, end: number) {
  expect(response.status).toBe(206);
  privacy(response);
  expect(response.headers.get("Accept-Ranges")).toBe("bytes");
  expect(response.headers.get("Content-Range")).toBe(
    `bytes ${start}-${end}/${data.length}`,
  );
  expect(response.headers.get("Content-Length")).toBe(String(end - start + 1));
  expect(response.headers.get("Content-Type")).toBe("video/mp4");
  expect(await response.bytes()).toEqual(data.slice(start, end + 1));
}

async function missing(response: Response) {
  expect(response.status).toBe(404);
  privacy(response);
  expect(response.headers.has("Content-Range")).toBe(false);
  expect(response.headers.has("Accept-Ranges")).toBe(false);
  expect(await response.json()).toEqual({ error: "Replay unavailable." });
}

describe("Authenticated replay ranges", () => {
  it("keeps full Blob downloads and serves exact browser probes and seeks", async () => {
    const { seek } = await setup();
    const full = await seek();
    expect(full.status).toBe(200);
    privacy(full);
    expect(full.headers.get("Accept-Ranges")).toBe("bytes");
    expect(full.headers.has("Content-Range")).toBe(false);
    expect(full.headers.get("Content-Length")).toBe(String(data.length));
    expect(await full.bytes()).toEqual(data);
    for (const [range, start, end] of [
      ["bytes=0-1", 0, 1],
      ["bytes=1-1", 1, 1],
      ["Bytes=3-8", 3, 8],
      ["bytes=0-", 0, 11],
      ["bytes=9-", 9, 11],
      ["bytes=11-999", 11, 11],
      ["bytes=8-99999999999999999999", 8, 11],
      ["bytes=-5", 7, 11],
      ["bytes=-999", 0, 11],
    ] as const)
      await partial(await seek(range), start, end);
  });
  it("serves independent simultaneous seeks on a historical scrimmage and keeps plays whole", async () => {
    const { seek } = await setup();
    const session = scrimmageFixture("2026-12-13");
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.sql.exec(
        "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES ('t',?,?)",
        session.date,
        JSON.stringify(session),
      );
    });
    const history = historyPrefix(guildId, "t", session);
    await film().put(
      `${history}index.json`,
      JSON.stringify({
        ...manifest,
        seconds: session.endsAt - session.startsAt,
      }),
    );
    await film().put(`${history}0.mp4`, data);
    await film().put(`${history}plays.json`, "[]");
    const replay = `replay?id=scrimmage-${session.date}`;
    const movie = `${replay}&part=0`;
    const [first, second, plays] = await Promise.all([
      seek("bytes=0-7", movie),
      seek("bytes=6-", movie, "gameday"),
      seek("bytes=999-", `${replay}&plays=1`),
    ]);
    await partial(first, 0, 7);
    await partial(second, 6, 11);
    expect(plays.status).toBe(200);
    expect(plays.headers.has("Content-Range")).toBe(false);
    expect(await plays.json()).toEqual([]);
  });
  it("selects a saved own-game master only from the Workshop grant", async () => {
    const { seek } = await setup();
    const own = "10000000-0000-4000-8000-000000000002";
    const path = archivePrefix(guildId, "t", own, true);
    const replay = `replay?id=game-${own}`;
    const start = Math.floor(Date.now() / 1000) - 7200;
    const saved = {
      version: 1,
      seconds: manifest.seconds,
      parts: manifest.parts,
    };
    await runInDurableObject(workshop(), (_, state) => {
      const sql = state.storage.sql;
      sql.exec(
        `INSERT INTO games(id,team_id,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,status,created_at,updated_at)
        VALUES ('past','t',?1,?1+3600,'America/Los_Angeles','2030-01-01','02:00','Red','manual','final',?1,?1)`,
        start,
      );
      sql.exec(
        `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,home_ref,away_ref,home_name,away_name,our_side,request,quote,active,coverage)
        VALUES (?1,'t','past','own','own','game','p','failed',?2,?2,?2,?2+3600,'t',json_array('name','red'),'Blue','Red','home','{}','{}',0,?3)`,
        own,
        start,
        JSON.stringify({
          complete: false,
          replayOnly: true,
          replay: { parts: saved.parts.length, mapped: false, master: true },
        }),
      );
    });
    await film().put(`${path}index.json`, JSON.stringify(saved));
    await film().put(`${path}1.mp4`, data);
    await missing(await seek(undefined, replay));
    await missing(await seek("bytes=999-", `${replay}&part=1`));
    await film().put(`${path}master.json`, JSON.stringify(saved));
    const response = await seek(undefined, replay);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ...saved,
      parts: saved.parts.map((p, index) => ({ ...p, index })),
    });
    await partial(
      await seek("bytes=-2", `${replay}&part=1`, "gameday"),
      10,
      11,
    );
    await missing(await seek("bytes=0-1", `${replay}&part=1&map=1`));
    await film().put(
      `${path}master.json`,
      JSON.stringify({ ...saved, seconds: saved.seconds - 1 }),
    );
    await missing(await seek("bytes=0-1", `${replay}&part=1&master=0`));
    await film().put(`${prefix}master.json`, JSON.stringify(manifest));
    await film().delete(`${prefix}index.json`);
    await missing(await seek("bytes=0-1", "replay?part=1&master=1"));
  });
  it("returns an empty 416 with the authorized size for malformed and unsatisfiable ranges", async () => {
    const { seek } = await setup();
    for (const range of [
      "bytes=-",
      "bytes=-0",
      "bytes=12-",
      "bytes=5-3",
      "bytes=1-3,5-7",
      "bytes=1",
      "seconds=0-1",
      "bytes=+1-2",
      "bytes=1.5-3",
      "bytes=1- 2",
      "bytes=9999999999999999999999-",
    ]) {
      const response = await seek(range);
      expect(response.status, range).toBe(416);
      privacy(response);
      expect(response.headers.get("Accept-Ranges")).toBe("bytes");
      expect(response.headers.get("Content-Range")).toBe("bytes */12");
      expect((await response.bytes()).length).toBe(0);
    }
  });
  it("keeps the index and maps whole and refuses a probe crossing either scouting boundary", async () => {
    const { seek } = await setup();
    for (const part of [0, 2]) await film().put(`${prefix}${part}.mp4`, data);
    const ticks = Array.from({ length: 50 }, () => [0, 18, 56, 0, null]);
    await film().put(`${prefix}1.json`, JSON.stringify(ticks));
    const index = await seek("bytes=0-1", "replay");
    expect(index.status).toBe(200);
    expect(index.headers.has("Content-Range")).toBe(false);
    expect(await index.json()).toEqual({
      ...manifest,
      parts: [{ ...manifest.parts[1], index: 1 }],
    });
    const map = await seek("bytes=50-1", "replay?part=1&map=1");
    expect(map.status).toBe(200);
    expect(map.headers.has("Content-Range")).toBe(false);
    expect(await map.json()).toEqual(ticks);
    for (const range of ["bytes=0-1", "bytes=999-"])
      for (const part of ["0", "2", "01", "1&part=2"])
        await missing(await seek(range, `replay?part=${part}`));
    await film().put(
      `${prefix}index.json`,
      JSON.stringify({ ...manifest, seconds: 3599 }),
    );
    await missing(await seek("bytes=999-"));
  });
  it("requires fresh viewer and team grants on every seek, including after eviction", async () => {
    const { seek, as } = await setup();
    const native = await signedIn({ id: userId }, { audience: "activity" });
    const auth = { Authorization: native.authorization ?? "" };
    const probe = "bytes=0-1";
    const unauthenticated = await seek("bytes=999-", undefined, "player", {});
    expect(unauthenticated.status).toBe(401);
    expect(unauthenticated.headers.has("Content-Range")).toBe(false);
    await partial(await seek(probe, undefined, "gameday"), 0, 1);
    as(member);
    await missing(await seek("bytes=999-", undefined, "gameday"));
    await partial(await seek("bytes=2-", undefined, "player", auth), 2, 11);
    as();
    await missing(await seek(probe, undefined, "player", auth));
    as(member, alternate);
    await partial(await seek("bytes=-2"), 10, 11);
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.sql.exec("UPDATE team_hone SET plus_granted=0");
    });
    await evictDurableObject(workshop());
    await missing(await seek("bytes=999-", undefined, "player", auth));
    await missing(await seek(probe, undefined, "gameday"));
  });
  it("keeps legacy clip access separate, including loss of access during playback", async () => {
    const { seek, session } = await setup();
    await film().put(clipPath(guildId, "t", job, clip), data);
    await partial(await seek("bytes=4-7", "clip"), 4, 7);
    const fresh = await seek("bytes=2-", "clip", "player", {
      Cookie: session.cookie,
      "If-Range": '"old"',
    });
    expect(fresh.status).toBe(200);
    expect(await fresh.bytes()).toEqual(data);
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.sql.exec("UPDATE hone_clips SET expires=0");
    });
    const expired = await seek("bytes=999-", "clip");
    expect(expired.status).toBe(404);
    expect(expired.headers.has("Content-Range")).toBe(false);
    expect(await expired.json()).toEqual({ error: "Clip unavailable." });
    await missing(await seek("bytes=999-"));
  });
});

describe("Private replay reads", () => {
  const location = {
    prefix,
    seconds: manifest.seconds,
    expected: { parts: manifest.parts.length, mapped: true },
    window: { start: 100, end: 230 },
    required: { start: 160, end: 170 },
  };
  const query = new URLSearchParams("part=1");

  it("checks required coverage after filtering and before looking up a size", async () => {
    const bucket = film();
    await bucket.put(key, data);
    const head = vi.spyOn(bucket, "head");
    await bucket.put(
      `${prefix}index.json`,
      JSON.stringify({
        ...manifest,
        parts: [
          { start: 99, seconds: 20 },
          { start: 160, seconds: 4 },
          { start: 165, seconds: 5 },
        ],
      }),
    );
    await missing(await replayResponse(bucket, location, query, "bytes=0-1"));
    await missing(await replayResponse(bucket, location, query, "bytes=99-"));
    expect(head).not.toHaveBeenCalled();
    await bucket.put(`${prefix}index.json`, JSON.stringify(manifest));
    await partial(
      await replayResponse(bucket, location, query, "bytes=0-1"),
      0,
      1,
    );
  });
  it("pins the bounded R2 read to its inspected version even for a same-size replacement", async () => {
    const bucket = film();
    await bucket.put(`${prefix}index.json`, JSON.stringify(manifest));
    const original = await bucket.put(key, data);
    if (!original) throw new Error("Missing original movie");
    await bucket.put(key, data.slice().reverse());
    vi.spyOn(bucket, "head").mockResolvedValueOnce(original);
    const get = vi.spyOn(bucket, "get");
    await missing(await replayResponse(bucket, location, query, "bytes=4-6"));
    expect(get).toHaveBeenCalledWith(key, {
      onlyIf: { etagMatches: original.etag },
      range: { offset: 4, length: 3 },
    });
  });
  it("withholds both bytes and size if a movie shrinks or disappears during a seek", async () => {
    const bucket = film();
    await bucket.put(`${prefix}index.json`, JSON.stringify(manifest));
    const head = vi.spyOn(bucket, "head");
    for (const replacement of [data.slice(0, 1), null]) {
      const original = await bucket.put(key, data);
      if (replacement) await bucket.put(key, replacement);
      else await bucket.delete(key);
      head.mockResolvedValueOnce(original);
      await missing(
        await replayResponse(bucket, location, query, "bytes=9-11"),
      );
    }
  });
  it("does not reveal a size for a missing, empty or oversized movie", async () => {
    const bucket = film();
    await bucket.put(`${prefix}index.json`, JSON.stringify(manifest));
    await missing(await replayResponse(bucket, location, query, "bytes=99-"));
    await bucket.put(key, new Uint8Array());
    await missing(await replayResponse(bucket, location, query, "bytes=0-1"));
    const tooBig = fakeMovie(movieBytes + 1);
    expect(
      await movieResponse(tooBig.bucket, key, "bytes=0-1"),
    ).toBeUndefined();
    expect(tooBig.get).not.toHaveBeenCalled();
    expect(await movieResponse(tooBig.bucket, key, null)).toBeUndefined();
    expect(tooBig.cancel).toHaveBeenCalledOnce();
  });
  it("rejects an empty value without loading bytes when the transport preserves it", async () => {
    // The test service binding drops empty header values.
    const { bucket, get } = fakeMovie();
    const reply = await movieResponse(bucket, key, "");
    expect(reply?.status).toBe(416);
    expect(get).not.toHaveBeenCalled();
  });
  it("cancels unexpected size, ETag or range receipts instead of streaming them", async () => {
    for (const change of [
      { size: data.length - 1 },
      { etag: "changed" },
      { range: undefined },
      { range: { offset: 1, length: 2 } },
      { range: { offset: 0, length: 3 } },
    ]) {
      const { bucket, cancel } = fakeMovie(data.length, change);
      expect(await movieResponse(bucket, key, "bytes=0-1")).toBeUndefined();
      expect(cancel).toHaveBeenCalledOnce();
    }
  });
  it("propagates playback cancellation to the R2 stream without buffering", async () => {
    for (const range of [null, "bytes=0-1"]) {
      const { bucket, cancel } = fakeMovie();
      const response = await movieResponse(bucket, key, range);
      expect(response?.status).toBe(range ? 206 : 200);
      expect(cancel).not.toHaveBeenCalled();
      await response?.body?.cancel();
      expect(cancel).toHaveBeenCalledOnce();
    }
  });
});

function fakeMovie(size = data.length, change: Partial<R2Object> = {}) {
  const cancel = vi.fn();
  const head = { size, etag: "initial" };
  const get = vi.fn(async () => ({
    ...head,
    range: { offset: 0, length: 2 },
    ...change,
    body: new ReadableStream({ cancel }),
  }));
  return {
    bucket: { head: async () => head, get } as unknown as R2Bucket,
    get,
    cancel,
  };
}
