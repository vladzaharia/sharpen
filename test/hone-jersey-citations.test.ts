import { env, evictDurableObject, runInDurableObject } from "cloudflare:test";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Env } from "../src/env";
import { movieResponse } from "../src/replay-route";
import { emptyUsage } from "../src/team/coaching/budget-pricing";
import { evidence, saveEvidence } from "../src/team/coaching/evidence";
import { clipPath } from "../src/team/coaching/resources";
import type { JerseyPoints } from "../src/team/coaching/topics";
import type {
  NumberLink,
  Read,
  ReviewedClip,
} from "../src/team/coaching/video-api";
import { teamModule } from "../src/team/module";
import { guildId, nextId, userId, workshop } from "./helpers";
import { outbound } from "./setup";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

const now = Date.UTC(2030, 0, 15, 20) / 1000;
const rival = JSON.stringify(["name", "wolves"]);
const skater = { personId: "t-a", number: 0, goalie: false };
const second = { personId: "t-b", number: 27, goalie: false };
const points: JerseyPoints = [
  [0, 0],
  [3839, 1919],
];
const reverse: JerseyPoints = [points[1], points[0]];
const db = <T>(fn: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.transactionSync(() => fn(state.storage.sql)),
  );

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => expect(outbound).not.toHaveBeenCalled());
beforeEach(async () => {
  vi.setSystemTime(now * 1000);
  await workshop().bootstrap(guildId);
  await db((sql) => {
    seedTeam(sql, "t");
    seedTeam(sql, "u");
    sql.exec(
      "INSERT INTO team_hone(team_id,enabled,plus_enabled,plus_granted) VALUES ('t',1,1,1),('u',1,1,1)",
    );
    sql.exec(
      "INSERT INTO profiles(discord_id,person_id,roles) VALUES(?,'t-a','[]')",
      userId,
    );
  });
});

function clip(start: number, ...reads: Partial<Read>[]): ReviewedClip {
  return {
    id: `cut-${start}`,
    angle: "rink",
    start,
    end: start + 8,
    at: start + 3.5,
    score: 91,
    reads: reads.map(
      (read): Read => ({
        side: "home",
        metric: "touch",
        at: start + 4,
        observed: true,
        confidence: 0.95,
        sideConfidence: 0.97,
        number: 0,
        numberConfidence: 0.92,
        ...read,
      }),
    ),
  };
}

function record(
  sql: SqlStorage,
  id: string,
  clips: ReviewedClip[],
  {
    kind = "game",
    daysAgo = 1,
    links = [skater, second],
    level = "own",
  }: {
    kind?: "game" | "scrimmage" | "practice";
    daysAgo?: number;
    links?: NumberLink[];
    level?: "own" | "medium" | "deep";
  } = {},
) {
  const own = level === "own";
  const start = now - daysAgo * 86400;
  if (own) {
    seedGame(sql, "t", id, daysAgo, {});
    sql.exec(
      "UPDATE games SET kind=?,local_date=date(starts_at,'unixepoch') WHERE id=?",
      kind,
      id,
    );
  }
  const numbers = own
    ? links.map(({ number, goalie, color }) => ({ number, goalie, color }))
    : [];
  sql.exec(
    `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,
      home_ref,away_ref,home_name,away_name,our_side,request,quote,active)
     VALUES(?1,'t',?2,?1,?3,?4,'owner','complete',?5,?5,?6,?6+3600,?7,?8,'Blue','Wolves',?9,?10,'{}',1)`,
    id,
    own ? id : null,
    level,
    kind,
    now,
    start,
    own ? "t" : "bears",
    rival,
    own ? "home" : null,
    JSON.stringify({ assignment: { expectedSide: "home", numbers } }),
  );
  if (own)
    for (const link of links)
      sql.exec(
        "INSERT INTO hone_numbers(job,person_id,number,goalie,color) VALUES(?,?,?,?,?)",
        id,
        link.personId,
        link.number,
        Number(link.goalie),
        link.color ?? 0,
      );
  saveEvidence(
    sql,
    {
      job: id,
      seconds: 3600,
      maxClips: 20,
      side: own ? "home" : null,
      skatersOnly: kind === "scrimmage",
      practice: kind === "practice",
    },
    {
      coverage: {
        complete: false,
        mode: "full",
        seconds: 3600,
        sampledFrames: 18000,
        intervals: [{ start: 0, end: 3600 }],
      },
      reviewed: clips.length,
      clips,
      usage: emptyUsage(),
    },
    now,
  );
}

const report = (sql: SqlStorage, person = "t-a") =>
  evidence(sql, "t", now, person, false, rival);

function publish(sql: SqlStorage, job: string) {
  sql.exec(
    `UPDATE hone_jobs SET coverage='{"replay":{"parts":1,"mapped":true}}' WHERE id=?`,
    job,
  );
}

function expectAnonymous(data: unknown) {
  expect(JSON.stringify(data)).not.toMatch(
    /"(print|seenAt|points|jerseyPoints|sourceStart|jersey_points|jersey_first|jersey_last)":/,
  );
}

describe("Private jersey citations", () => {
  it("keeps the exact two sightings per decision, including zero, a 400 ms gap and the last exposure before the end", () =>
    db((sql) => {
      const early: [number, number] = [0, 0.4];
      const late: [number, number] = [17.599999, 17.999999];
      record(sql, "final", [
        clip(0, {
          seenAt: early,
          jerseyPoints: points,
          observed: false,
          sequence: { before: 3, after: 5 },
        }),
        clip(10, { seenAt: late, jerseyPoints: reverse }),
      ]);
      const game = report(sql).personal[0]?.games[0];
      expect(game?.print).toStrictEqual({ number: 0 });
      expect(game).toMatchObject({
        hits: 1,
        seen: 2,
        clips: [
          {
            at: 4,
            sourceStart: 0,
            matched: false,
            sequence: { before: 3, after: 5 },
          },
          { at: 14, sourceStart: 10, matched: true },
        ],
      });
      expect(game?.clips.map((c) => c.print)).toStrictEqual([
        { number: 0, seenAt: early },
        { number: 0, seenAt: late },
      ]);
    }));

  it("colors only the matched game moment without changing the player control key", () =>
    db((sql) => {
      const seenAt: [number, number] = [3.2, 4.2];
      const id = "e119c8fe-3c35-4539-a432-22ac84985581";
      const cut = clip(0, { seenAt, jerseyPoints: points, mapColor: 9 });
      cut.samples = [
        { start: 3.2, end: 4.2, control: "home", number: 0, visible: [0] },
      ];
      record(sql, id, [
        cut,
        clip(10, { seenAt: [13, 14], jerseyPoints: reverse, mapColor: 17 }),
      ]);
      const read = () => report(sql).personal[0]?.games[0];
      expect(read()?.clips[0]?.print).toStrictEqual({ number: 0, seenAt });
      publish(sql, id);
      const game = read();
      expect(game?.print).toStrictEqual({ number: 0 });
      expect(game?.clips[0]?.print).toStrictEqual({
        number: 0,
        seenAt,
        color: 9,
        points,
      });
      expect(game?.clips[0]?.control).toEqual([
        { start: 3.2, end: 4.2, control: "player" },
      ]);
      expect(game?.clips[1]?.print).toStrictEqual({
        number: 0,
        seenAt: [13, 14],
        points: reverse,
      });
      expectAnonymous(report(sql, "t-b"));
      for (const damaged of [
        { points, color: 0 },
        { points, color: "9" },
        { points, color: 9, number: 1 },
        { points: [points[0]], color: 9 },
      ]) {
        sql.exec(
          "UPDATE hone_reads SET jersey_points=?",
          JSON.stringify(damaged),
        );
        expect(read()?.clips[0]?.print).toStrictEqual({ number: 0, seenAt });
      }
    }));

  it("omits a pair even one microsecond short of 400 ms without suppressing the finding", () =>
    db((sql) => {
      record(sql, "short", [
        clip(10, { seenAt: [10, 10.399999], jerseyPoints: points }),
      ]);
      publish(sql, "short");
      const marker = report(sql).personal[0]?.games[0]?.clips[0];
      expect({
        stored: sql
          .exec("SELECT jersey_first,jersey_last,jersey_points FROM hone_reads")
          .one(),
        print: marker?.print,
      }).toStrictEqual({
        stored: { jersey_first: null, jersey_last: null, jersey_points: null },
        print: { number: 0 },
      });
      expect(marker).not.toHaveProperty("sourceStart");
    }));

  it("keeps citations on the winning read when two decisions share a clip and another angle repeats one", () =>
    db((sql) => {
      const wearer = { number: 27, sweater: 14 };
      const best = clip(
        40,
        { ...wearer, seenAt: [40.123456, 40.523456] },
        { ...wearer, metric: "finish", at: 46, seenAt: [45, 47] },
      );
      const other = clip(41, { ...wearer, at: 44, seenAt: [42, 43] });
      record(sql, "pair", [{ ...other, score: 80 }, best], {
        kind: "practice",
        links: [skater, second].map((link) => ({ ...link, color: 14 })),
      });
      const findings = report(sql, "t-b").personal;
      const game = (key: Read["metric"]) =>
        findings.find((f) => f.key === key)?.games[0];
      const a = game("touch"),
        b = game("finish");
      const print = { number: 27, color: 14 };
      expect(a?.print).toStrictEqual(print);
      expect(b?.print).toStrictEqual(print);
      expect(a?.clips.map((c) => c.print)).toStrictEqual([
        { ...print, seenAt: [40.123456, 40.523456] },
      ]);
      expect(b?.clips.map((c) => c.print)).toStrictEqual([
        { ...print, seenAt: [45, 47] },
      ]);
      expect(a?.clips[0]?.id).toBe(b?.clips[0]?.id);
      expect(report(sql).personal).toEqual([]);
    }));

  it("drops malformed or out-of-clip pairs as a unit and retains the reviewed decisions", () =>
    db((sql) => {
      const invalid: ((s: number) => unknown)[] = [
        () => undefined,
        () => null,
        (s) => ({ first: s, last: s + 1 }),
        (s) => [s],
        (s) => [s, s + 1, s + 2],
        (s) => [String(s), s + 1],
        (s) => [s, String(s + 1)],
        (s) => [false, s + 1],
        (s) => [NaN, s + 1],
        (s) => [s, Infinity],
        (s) => [s - 0.000001, s + 1],
        (s) => [s, s + 8],
        (s) => [s, s + 8.000001],
        (s) => [s + 2, s],
        (s) => [s, s],
        (s) => [s, s + 0.399],
      ];
      record(
        sql,
        "bad",
        invalid.map((pair, i) =>
          clip(i * 10, {
            seenAt: pair(i * 10) as Read["seenAt"],
            jerseyPoints: points,
          }),
        ),
      );
      expect(
        sql
          .exec(
            "SELECT 1 FROM hone_reads WHERE jersey_first IS NOT NULL OR jersey_last IS NOT NULL OR jersey_points IS NOT NULL",
          )
          .toArray(),
      ).toEqual([]);
      const game = report(sql).personal[0]?.games[0];
      expect(game?.seen).toBe(invalid.length);
      expect(game?.clips.map((c) => c.print)).toStrictEqual(
        invalid.map(() => ({ number: 0 })),
      );
      for (const marker of game?.clips ?? [])
        expect(marker).not.toHaveProperty("sourceStart");
    }));

  it("revalidates both stored timestamps after eviction against the original half-open clip", async () => {
    await db((sql) => record(sql, "stored", [clip(30, { seenAt: [30, 36] })]));
    await evictDurableObject(workshop());
    await db((sql) => {
      const marker = () => report(sql).personal[0]?.games[0]?.clips[0]?.print;
      expect(marker()).toStrictEqual({ number: 0, seenAt: [30, 36] });
      for (const [first, last] of [
        [null, 36],
        [30, null],
        [29.99, 36],
        [31, 38],
        [34, 34.399],
        [33, "bad"],
      ] as const) {
        sql.exec(
          "UPDATE hone_reads SET jersey_first=?,jersey_last=?",
          first,
          last,
        );
        expect(marker()).toStrictEqual({ number: 0 });
      }
    });
  });

  it("cannot use sightings to turn an anonymous, unconfirmed or unclear read into a personal clip", () =>
    db((sql) => {
      const patches: Partial<Read>[] = [
        { number: null },
        { numberConfidence: 0.919 },
        { observed: null },
        { confidence: 0.799 },
        { sideConfidence: 0.899 },
        { number: 55 },
      ];
      record(
        sql,
        "uncertain",
        patches.map((patch, i) =>
          clip(i * 10, {
            ...patch,
            seenAt: [i * 10, i * 10 + 1],
            jerseyPoints: points,
          }),
        ),
      );
      expect(
        sql
          .exec(
            "SELECT jersey,observed,jersey_first,jersey_last,jersey_points FROM hone_reads ORDER BY at",
          )
          .toArray(),
      ).toEqual(
        [null, null, 0, 0].map((jersey) => ({
          jersey,
          observed: jersey === null ? 1 : null,
          jersey_first: null,
          jersey_last: null,
          jersey_points: null,
        })),
      );
      const result = report(sql);
      expect(result.personal).toEqual([]);
      expect(result.team[0]).toMatchObject({ seen: 2, unclear: 2 });
      expectAnonymous(result);
    }));
});

const blue = { number: 0, color: 14 };
const purple = { number: 0, color: 11 };
const links = [
  { ...skater, ...blue },
  { ...second, ...purple },
];
const player = { id: userId, name: "Skater", roles: [], permissions: "0" };
const media = (id: string, actor = player, team = "t") =>
  workshop().honeMedia(actor, "player", team, { kind: "clip", id });
const replay = (id: string) =>
  workshop().honeMedia(player, "player", "t", { kind: "replay", id });

async function panel(actor = player) {
  const { result } = await workshop().honePanel(actor, "player", "t");
  if (!result || !("evidence" in result) || !result.evidence)
    throw new Error("Missing evidence");
  return result;
}

describe("Dated sweater assignments", () => {
  it.each(["scrimmage", "practice"] as const)(
    "separates both #0s in adjacent %s clips through eviction, R2 playback and a dispute",
    async (kind) => {
      const teammate = { ...player, id: nextId() };
      const first: [number, number] = [17, 17.8];
      const next: [number, number] = [18, 18.4];
      // Less than two seconds between decisions, but distinct confirmed prints.
      await db((sql) => {
        sql.exec(
          "INSERT INTO profiles(discord_id,person_id,roles) VALUES(?,'t-b','[]')",
          teammate.id,
        );
        sql.exec(
          "INSERT INTO team_players(team_id,person_id,added_by,added_at) VALUES('u','t-a','fixture',0)",
        );
        record(
          sql,
          "session",
          [
            clip(10, {
              at: 17.8,
              sweater: blue.color,
              seenAt: first,
              jerseyPoints: points,
            }),
            clip(18, {
              at: 18.4,
              sweater: purple.color,
              seenAt: next,
              jerseyPoints: reverse,
              observed: false,
            }),
          ],
          { kind, links },
        );
        publish(sql, "session");
        if (kind === "practice")
          expect(
            sql
              .exec("SELECT 1 FROM hone_reads WHERE jersey_points IS NOT NULL")
              .toArray(),
          ).toEqual([]);
      });
      const bucket = (env as Env).HONE_FILM;
      const key = clipPath(guildId, "t", "session", "cut-10");
      const otherKey = clipPath(guildId, "t", "session", "cut-18");
      await bucket.put(key, new Uint8Array([14, 0]));
      await bucket.put(otherKey, new Uint8Array([11, 0]));
      await evictDurableObject(workshop());

      const current = await panel();
      const mine = current.evidence?.personal[0]?.games[0];
      const other = (await panel(teammate)).evidence?.personal[0]?.games[0];
      const positions = (p: JerseyPoints) =>
        kind === "scrimmage" ? { points: p } : {};
      expect(mine?.clips[0]?.sourceStart).toBe(10);
      expect(other?.clips[0]?.sourceStart).toBe(18);
      expect(mine?.print).toStrictEqual(blue);
      expect(mine?.clips.map((c) => c.print)).toStrictEqual([
        { ...blue, seenAt: first, ...positions(points) },
      ]);
      expect(other?.print).toStrictEqual(purple);
      expect(other?.clips.map((c) => c.print)).toStrictEqual([
        { ...purple, seenAt: next, ...positions(reverse) },
      ]);
      expect(current.evidence?.team).toEqual([]);
      expect(current.evidence?.players).toEqual([]);
      const a = mine?.clips[0]?.id;
      const b = other?.clips[0]?.id;
      if (!a || !b) throw new Error("Missing numbered clips");
      expect(a).not.toBe(b);
      for (const [actor, allowed, denied, color] of [
        [player, a, b, blue.color],
        [teammate, b, a, purple.color],
      ] as const) {
        const { result } = await media(allowed, actor);
        if (!result || !("key" in result) || !result.key)
          throw new Error("Missing media key");
        const movie = await movieResponse(bucket, result.key, null);
        expect(movie?.headers.get("Cache-Control")).toContain("no-store");
        expect(await movie?.bytes()).toEqual(new Uint8Array([color, 0]));
        expect((await media(denied, actor)).result).toBeUndefined();
      }
      expect(
        (await workshop().honePanel(player, "player", "u")).result,
      ).toMatchObject({ plus: true, evidence: { personal: [] } });
      expect((await media(a, player, "u")).result).toBeUndefined();

      const correction = await workshop().honePanel(player, "player", "t", {
        action: "dispute",
        game: "session",
        version: current.reviewVersions?.session,
        requestId: crypto.randomUUID(),
      });
      expect(correction.result).toMatchObject({ evidence: { personal: [] } });
      await evictDurableObject(workshop());
      expect((await media(a)).result).toBeUndefined();
      expect((await media(b, teammate)).result).toEqual({ key: otherKey });
      expect(await bucket.head(key)).not.toBeNull();
      await db((sql) => {
        expect(report(sql).personal).toEqual([]);
        expect(report(sql, "t-b").personal[0]?.games[0]).toEqual(other);
        const staff = evidence(sql, "t", now, undefined, true);
        expect(staff.players.map((p) => p.id)).toEqual(["t-b"]);
        expect(staff.players[0]?.findings[0]?.games[0]).toEqual(other);
        expect(staff.team[0]?.seen).toBe(1);
        expectAnonymous(staff.team);
      });
    },
  );

  it("cannot create an assignment or resolve a duplicate same-color #0 with sightings", () =>
    db((sql) => {
      const kind = "scrimmage";
      const reads = [
        clip(0, { sweater: blue.color, seenAt: [1, 2] }),
        clip(10, { sweater: purple.color, seenAt: [11, 12] }),
        clip(20, { seenAt: [21, 22] }),
        clip(30, { sweater: 8, seenAt: [31, 32] }),
      ];
      record(sql, "unlinked", reads, { kind, links: [], daysAgo: 8 });
      expect(sql.exec("SELECT 1 FROM hone_numbers").toArray()).toEqual([]);
      expect(report(sql).personal).toEqual([]);
      record(sql, "linked", reads, { kind, links });
      expect(report(sql).personal[0]?.games[0]?.clips).toHaveLength(1);
      expect(
        sql.exec("SELECT source FROM hone_clips ORDER BY start").toArray(),
      ).toEqual([{ source: "cut-0" }, { source: "cut-10" }]);
      const original = { ...blue, goalie: false };
      sql.exec(
        "UPDATE hone_jobs SET request=? WHERE id='linked'",
        JSON.stringify({
          assignment: {
            numbers: [original, original, { ...purple, goalie: false }],
          },
        }),
      );
      expect(report(sql).personal).toEqual([]);
      const remaining = report(sql, "t-b").personal[0]?.games[0];
      expect(remaining?.print).toStrictEqual(purple);
      expect(remaining?.clips.map((c) => c.print)).toStrictEqual([
        { ...purple, seenAt: [11, 12] },
      ]);
    }));

  it("keeps a skater's print on each date when the two #0s swap sweaters, then rejects a moved window", () =>
    db((sql) => {
      const roster = () =>
        sql.exec("SELECT id,number FROM people ORDER BY id").toArray();
      const before = roster();
      const kind = "scrimmage";
      const older = [
        clip(0, { sweater: blue.color, seenAt: [1, 2] }),
        clip(10, { sweater: purple.color, seenAt: [11, 12] }),
      ];
      record(sql, "earlier", older, { kind, links, daysAgo: 8 });
      record(
        sql,
        "latest",
        [
          clip(0, { sweater: blue.color, seenAt: [3, 4] }),
          clip(10, { sweater: purple.color, seenAt: [13, 14] }),
        ],
        {
          kind,
          links: [
            { ...skater, ...purple },
            { ...second, ...blue },
          ],
        },
      );
      const dated = (person: string) =>
        report(sql, person).personal[0]?.games.map((g) => ({
          id: g.id,
          print: g.print,
          clips: g.clips.map((c) => c.print),
        }));
      const first = {
        id: "earlier",
        print: blue,
        clips: [{ ...blue, seenAt: [1, 2] }],
      };
      const last = {
        id: "latest",
        print: purple,
        clips: [{ ...purple, seenAt: [13, 14] }],
      };
      expect(dated("t-a")).toStrictEqual([last, first]);
      expect(dated("t-b")).toStrictEqual([
        { id: "latest", print: blue, clips: [{ ...blue, seenAt: [3, 4] }] },
        {
          id: "earlier",
          print: purple,
          clips: [{ ...purple, seenAt: [11, 12] }],
        },
      ]);
      sql.exec(
        "UPDATE games SET starts_at=starts_at+86400,ends_at=ends_at+86400,local_date=date(local_date,'+1 day') WHERE id='latest'",
      );
      expect(dated("t-a")).toStrictEqual([first]);
      expect(dated("t-b")).toHaveLength(1);
      expect(roster()).toEqual(before);
    }));

  it("retains the dated print and counts when the 30-day clip and its sightings expire", async () => {
    await db((sql) => {
      record(
        sql,
        "stored",
        [
          clip(0, {
            sweater: blue.color,
            seenAt: [0, 0.4],
            jerseyPoints: points,
          }),
        ],
        { kind: "scrimmage", links },
      );
      publish(sql, "stored");
    });
    const expires = now + 30 * 86400;
    vi.setSystemTime((expires - 1) * 1000);
    const game = (await panel()).evidence?.personal[0]?.games[0];
    const marker = game?.clips[0];
    if (!marker) throw new Error("Missing clip before expiry");
    expect(marker.print).toStrictEqual({ ...blue, seenAt: [0, 0.4], points });
    expect((await media(marker.id)).result).toMatchObject({
      key: clipPath(guildId, "t", "stored", "cut-0"),
    });
    vi.setSystemTime(expires * 1000);
    const after = (await panel()).evidence;
    expect(after?.personal[0]?.games).toStrictEqual([
      { ...game, print: blue, clips: [] },
    ]);
    expect(JSON.stringify(after)).not.toMatch(/"(seenAt|points|sourceStart)":/);
    expect((await media(marker.id)).result).toBeUndefined();
    expect((await replay(marker.id)).result).toBeUndefined();
    expect((await replay("game-stored")).result).toHaveProperty("replay");
  });
});

describe("Shared findings", () => {
  it("omits prints from team, opponent, matchup and unit views even when they show the same clips", () =>
    db((sql) => {
      const shared = (start: number) =>
        clip(
          start,
          {
            seenAt: [start, start + 1],
            unit: [0, 27],
            jerseyPoints: points,
          },
          {
            side: "away",
            metric: "scout0",
            seenAt: [start + 2, start + 3],
            jerseyPoints: reverse,
          },
        );
      record(sql, "mixed", [shared(0), shared(10)]);
      publish(sql, "mixed");
      const viewer = report(sql);
      const coach = evidence(sql, "t", now, undefined, true);
      const personal = viewer.personal[0]?.games[0];
      expect(personal?.clips.map((c) => c.print)).toStrictEqual([
        { number: 0, seenAt: [0, 1], points },
        { number: 0, seenAt: [10, 11], points },
      ]);
      expect(coach.players).toEqual([{ id: "t-a", findings: viewer.personal }]);
      const ids = personal?.clips.map((c) => c.id);
      for (const group of [
        viewer.team,
        viewer.scouts[0]?.findings,
        coach.team,
        coach.scouts[0]?.findings,
        coach.matchups[0]?.findings,
        coach.matchups[0]?.units[0]?.findings,
      ]) {
        expect(group?.[0]?.games[0]?.clips.map((c) => c.id)).toEqual(ids);
        expectAnonymous(group);
      }
      const other = report(sql, "t-b");
      expect(other.personal).toEqual([]);
      expect(other.team[0]?.games[0]?.clips).toEqual([]);
      expect(other.scouts[0]?.findings[0]?.games[0]?.clips).toEqual([]);
      expectAnonymous(other);
    }));

  it.each(["medium", "deep"] as const)(
    "keeps both %s scouting sides anonymous even when sent a numbered read",
    (level) =>
      db((sql) => {
        record(
          sql,
          "opponents",
          [
            clip(0, {
              metric: "scout0",
              sweater: blue.color,
              seenAt: [0, 1],
              jerseyPoints: points,
            }),
            clip(10, {
              metric: "scout2",
              side: "away",
              sweater: purple.color,
              seenAt: [10, 11],
              jerseyPoints: reverse,
            }),
          ],
          { level },
        );
        publish(sql, "opponents");
        expect(
          sql
            .exec(
              "SELECT jersey,jersey_first,jersey_last,jersey_points FROM hone_reads",
            )
            .toArray(),
        ).toEqual(
          Array(2).fill({
            jersey: null,
            jersey_first: null,
            jersey_last: null,
            jersey_points: null,
          }),
        );
        const staff = evidence(sql, "t", now, undefined, true);
        expect(staff.scouts.map((s) => s.id).sort()).toEqual(
          [rival, "bears"].sort(),
        );
        const viewer = report(sql);
        expect(viewer.scouts.map((s) => s.id)).toEqual([rival]);
        for (const scope of [staff, viewer]) {
          expect(scope.personal).toEqual([]);
          expect(scope.team).toEqual([]);
          expect(scope.players).toEqual([]);
          for (const side of scope.scouts)
            expect(side.findings[0]?.games[0]?.clips).toHaveLength(1);
          expectAnonymous(scope);
        }
      }),
  );
});

describe("Jersey locations on private rink replays", () => {
  it("rechecks attendance and the team's film grant on a retained marker", async () => {
    await db((sql) => {
      record(sql, "match", [clip(0, { seenAt: [1, 2], jerseyPoints: points })]);
      publish(sql, "match");
    });
    const original = (await panel()).evidence?.personal[0]?.games[0]?.clips[0];
    if (!original) throw Error("Missing private marker");
    expect(original.print?.points).toStrictEqual(points);
    await db((sql) => {
      sql.exec(`INSERT INTO attendance(game_id,person_id,status,source,recorded_by,recorded_at)
        VALUES ('match','t-a','no_show','confirm','fixture',0)`);
    });
    expect((await panel()).evidence?.personal).toEqual([]);
    expect((await media(original.id)).result).toBeUndefined();
    await db((sql) => {
      sql.exec("UPDATE attendance SET status='here' WHERE game_id='match'");
    });
    expect((await panel()).evidence?.personal[0]?.games[0]?.clips[0]).toEqual(
      original,
    );
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=0 WHERE team_id='t'");
    });
    const off = (await workshop().honePanel(player, "player", "t")).result;
    expect(off).toMatchObject({ plus: false });
    expect(off).not.toHaveProperty("evidence");
    expect((await media(original.id)).result).toBeUndefined();
  });

  it("keeps the original cut and both jersey stops if a different camera won the replay", async () => {
    const seenAt: [number, number] = [120.875, 122.125];
    await db((sql) => {
      record(sql, "game", [
        {
          ...clip(120.25, { seenAt, jerseyPoints: points }),
          id: "second-camera",
          sourceOnly: true,
        },
      ]);
      publish(sql, "game");
    });
    const marker = (await panel()).evidence?.personal[0]?.games[0]?.clips[0];
    if (!marker) throw Error("Missing original cut");
    expect(marker.sourceStart).toBe(120.25);
    expect(marker.print).toStrictEqual({ number: 0, seenAt });
    expect(marker).not.toHaveProperty("replay");
    expect((await replay(marker.id)).result).toBeUndefined();
    expect((await media(marker.id)).result).toHaveProperty("key");
    await db((sql) => {
      expect(
        sql.exec("SELECT jersey_points FROM hone_reads").one().jersey_points,
      ).toBeNull();
    });
  });

  it.each(["missing", "future"] as const)(
    "keeps the clip offset but hides both points when the replay end is %s",
    async (end) => {
      const seenAt: [number, number] = [120.875, 122.125];
      await db((sql) => {
        record(sql, "game", [
          { ...clip(120.25, { seenAt, jerseyPoints: points }), id: "offset" },
        ]);
        publish(sql, "game");
      });
      const marker = async () =>
        (await panel()).evidence?.personal[0]?.games[0]?.clips[0];
      const before = await marker();
      if (!before) throw Error("Missing replay marker");
      expect((await replay(before.id)).result).toMatchObject({
        replay: { seconds: 3600 },
      });
      expect(before.sourceStart).toBe(120.25);
      expect(before.print).toStrictEqual({ number: 0, seenAt, points });
      // A legacy clip or an unfinished window cannot grant panorama access.
      await db((sql) => {
        if (end === "missing") {
          sql.exec("UPDATE hone_jobs SET ends_at=NULL WHERE id='game'");
        } else {
          sql.exec(
            "UPDATE games SET starts_at=?1-3599, ends_at=?1+1, status='scheduled' WHERE id='game'",
            now,
          );
          sql.exec(
            "UPDATE hone_jobs SET starts_at=?1-3599, ends_at=?1+1 WHERE id='game'",
            now,
          );
        }
      });
      expect((await replay(before.id)).result).toBeUndefined();
      expect((await media(before.id)).result).toHaveProperty("key");
      const after = await marker();
      expect(after?.sourceStart).toBe(120.25);
      if (end === "future") {
        vi.setSystemTime((now + 1) * 1000);
        expect((await replay(before.id)).result).toHaveProperty("replay");
        expect((await marker())?.print).toStrictEqual(before.print);
      }
      expect(after?.print).toStrictEqual({ number: 0, seenAt });
    },
  );

  it("drops malformed or out-of-frame coordinates without losing timestamps", () =>
    db((sql) => {
      const edge = points[1];
      const invalid: unknown[] = [
        null,
        [],
        [edge],
        [edge, edge, edge],
        { first: edge, last: edge },
        [[0], edge],
        [edge, [1, 2, 3]],
        [edge, null],
        [[true, 0], edge],
        [edge, ["1", 1]],
        [[-1, 0], edge],
        [edge, [0, -1]],
        [[3840, 0], edge],
        [edge, [0, 1920]],
        [[0.25, 0], edge],
        [edge, [0, 0.5]],
        [[NaN, 0], edge],
        [edge, [0, Infinity]],
      ];
      record(
        sql,
        "bounds",
        invalid.map((p, i) =>
          clip(i * 10, {
            seenAt: [i * 10 + 1, i * 10 + 2],
            jerseyPoints: p as JerseyPoints,
          }),
        ),
      );
      publish(sql, "bounds");
      expect(
        sql
          .exec("SELECT 1 FROM hone_reads WHERE jersey_points IS NOT NULL")
          .toArray(),
      ).toEqual([]);
      const markers = report(sql).personal[0]?.games[0]?.clips;
      expect(markers).toHaveLength(invalid.length);
      for (const [i, marker] of (markers ?? []).entries()) {
        expect(marker.replay).toBeDefined();
        expect(marker.sourceStart).toBe(i * 10);
        expect(marker.print).toStrictEqual({
          number: 0,
          seenAt: [i * 10 + 1, i * 10 + 2],
        });
      }
    }));

  it("rechecks saved coordinates, both times and replay publication before showing a pin", () =>
    db((sql) => {
      const seenAt: [number, number] = [0, 1];
      record(sql, "saved", [clip(0, { seenAt, jerseyPoints: points })]);
      publish(sql, "saved");
      const marker = () => report(sql).personal[0]?.games[0]?.clips[0];
      expect(marker()?.print).toStrictEqual({ number: 0, seenAt, points });
      for (const bad of ["{", "null", "[[7,8]]", "[[0,0],[3840,0]]"]) {
        sql.exec("UPDATE hone_reads SET jersey_points=?", bad);
        expect(marker()?.print).toStrictEqual({ number: 0, seenAt });
      }
      sql.exec(
        "UPDATE hone_reads SET jersey_points=?, jersey_last=8",
        JSON.stringify(points),
      );
      expect(marker()?.print).toStrictEqual({ number: 0 });
      expect(marker()).not.toHaveProperty("sourceStart");
      sql.exec("UPDATE hone_reads SET jersey_last=1");
      sql.exec(
        `UPDATE hone_jobs SET coverage='{"replay":{"parts":1,"mapped":false}}'`,
      );
      expect(marker()?.print).toStrictEqual({ number: 0, seenAt });
      expect(marker()).toHaveProperty("replay");
      sql.exec("UPDATE hone_jobs SET coverage='{'");
      expect(marker()?.print).toStrictEqual({ number: 0, seenAt });
      expect(marker()).not.toHaveProperty("replay");
      sql.exec(
        `UPDATE hone_jobs SET coverage='{"replay":{"parts":"1","mapped":true}}'`,
      );
      expect(marker()?.print).toStrictEqual({ number: 0, seenAt });
      expect(marker()?.sourceStart).toBe(0);
    }));

  it("does not put a goalie angle on the rink panorama", () =>
    db((sql) => {
      const seenAt: [number, number] = [12, 13];
      const shot = clip(10, {
        metric: "goalieSet",
        seenAt,
        jerseyPoints: points,
      });
      record(sql, "goalie", [{ ...shot, angle: "goalie" }], {
        links: [{ ...skater, goalie: true }],
      });
      publish(sql, "goalie");
      const marker = report(sql).personal[0]?.games[0]?.clips[0];
      expect(marker?.sourceStart).toBe(10);
      expect(marker?.print).toStrictEqual({ number: 0, seenAt });
      expect(marker).not.toHaveProperty("replay");
      expect(
        sql.exec("SELECT jersey_points FROM hone_reads").one().jersey_points,
      ).toBeNull();
    }));
});
