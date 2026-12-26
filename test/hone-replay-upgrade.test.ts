import { env, evictDurableObject, runInDurableObject } from "cloudflare:test";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import type { Env } from "../src/env";
import { replayResponse } from "../src/replay-route";
import { admit } from "../src/team/coaching/admission";
import { type BudgetQuote, getBudget } from "../src/team/coaching/budget";
import { totalCost } from "../src/team/coaching/budget-pricing";
import { clipLocation, evidence } from "../src/team/coaching/evidence";
import {
  commitReceipt,
  lifecycle,
  type Update,
  videoJobs,
  withdraw,
} from "../src/team/coaching/jobs";
import type {
  ReplayIndex,
  ReplayManifest,
} from "../src/team/coaching/replay-format";
import { coversRequired } from "../src/team/coaching/replay-parent";
import {
  archivePrefix,
  gameReplays,
  replayLocation,
} from "../src/team/coaching/replays";
import { clipPath, type Runtime } from "../src/team/coaching/resources";
import type { ReviewedClip, RunRequest } from "../src/team/coaching/video-api";
import type { CoachingActor } from "../src/team/coaching/view";
import { teamModule } from "../src/team/module";
import { guildId, userId, workshop } from "./helpers";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

const now = Date.UTC(2030, 0, 20, 20) / 1000;
const day = 86400;
const teamId = "blue";
const actor: CoachingActor = {
  guildId,
  teamId,
  userId,
  now,
  staff: true,
  admin: false,
  review: false,
};
const away = JSON.stringify(["name", "red"]);
const runtime: Runtime = {
  HONE_VIDEO_POLICY: JSON.stringify([
    {
      teamId,
      guildId,
      month: "2030-01",
      verified: true,
      fixedMicros: 0,
      subscriptionMicros: 0,
      perGameMicros: 10000,
      perDownloadMicros: 2000,
      perFeedHourMicros: 400000,
      perIngestMicros: 5000,
      perAttemptMicros: 75000,
      openaiMicros: 100000000,
      footageMinutes: 240,
      downloads: 4,
      downloadMinutes: 120,
    },
  ]),
  HONE_PROCESSING: "on",
  HONE_OPENAI_API_KEY: "test-only",
  HONE_LIVEBARN_EMAIL: "test-only@example.invalid",
  HONE_LIVEBARN_PASSWORD: "test-only-password",
};
const db = <T>(fn: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.transactionSync(() => fn(state.storage.sql)),
  );
const film = () => (env as Env).HONE_FILM;

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
beforeEach(() =>
  db((sql) => {
    sql.exec(
      "INSERT INTO teams(id,name) VALUES ('blue','Blue'),('other','Other')",
    );
    sql.exec(
      "INSERT INTO team_hone(team_id,enabled,plus_enabled,plus_granted) VALUES ('blue',1,1,1),('other',1,1,1)",
    );
  }),
);
afterEach(() => expect(outbound).not.toHaveBeenCalled());

const manifest: ReplayManifest = {
  version: 1,
  seconds: 1200,
  lens: [-1, 20, 0.5],
  // Medium has two adjacent retained windows [100,230) and [230,360).
  parts: [
    { start: 100, seconds: 15 },
    { start: 115, seconds: 15 },
    { start: 130, seconds: 20 },
    { start: 150, seconds: 20 },
    { start: 170, seconds: 20 },
    { start: 190, seconds: 5.25 },
    { start: 195.25, seconds: 14.75 },
    { start: 210, seconds: 20 },
    { start: 230, seconds: 20 },
  ],
};
const mapped = { parts: manifest.parts.length, mapped: true };
const cut = (
  start: number,
  end: number,
  side: "home" | "away" = "away",
): ReviewedClip => {
  const at = (start + end) / 2;
  return {
    id: `source-${start}`,
    start,
    end,
    at,
    angle: "rink",
    score: 95,
    reads: [
      {
        metric: "scout0",
        at,
        side,
        confidence: 0.92,
        sideConfidence: 0.99,
        observed: true,
      },
    ],
  };
};
function update(sql: SqlStorage, id: string, action: Update, time: number) {
  return lifecycle(sql, { guildId, teamId, id }, runtime, time, true, action);
}
function start(sql: SqlStorage, level: "medium" | "deep", time: number) {
  const request: RunRequest = {
    id:
      level === "medium"
        ? "10000000-0000-4000-8000-000000000001"
        : "10000000-0000-4000-8000-000000000002",
    level,
    feeds: [],
    recording: { venue: "Rink", surface: "East", view: "pano" },
    fixture: {
      home: "Green",
      away: "Red",
      startsAt: now - 2 * day + 1200,
      minutes: 20,
      key: "fixture",
    },
    assignment: {
      numbers: [],
      expectedSide: "home",
      colors: {
        home: { primary: "#123456", secondary: "#234567" },
        away: { primary: "#abcdef", secondary: "#123abc" },
      },
    },
  };
  const { quote, dispatch } = admit(
    sql,
    { ...actor, now: time },
    runtime,
    request,
    [],
    true,
    100000000,
  );
  expect(quote).toMatchObject({
    protocol: 3,
    state: "held",
    summary: false,
    anthropicMicros: 0,
  });
  if (quote.upgrade) {
    expect(quote).not.toHaveProperty("profile");
    expect(quote).not.toHaveProperty("screenWindows");
    expect(quote.openaiMicros).toBe(quote.clips * 69_000);
  } else {
    const medium = level === "medium";
    expect(quote).toMatchObject({
      profile: medium ? "balanced" : "detailed",
      screenWindows: 150,
      openaiMicros: 38 * (medium ? 16_500 : 30_000) + quote.clips * 69_000,
    });
  }
  const first = update(sql, quote.jobId, { action: "begin" }, time).dispatch;
  expect(first?.quote).toEqual(quote);
  expect(first?.previous).toEqual(dispatch?.previous);
  return quote;
}
function receipt(
  q: BudgetQuote,
  clips: ReviewedClip[],
  replay?: typeof mapped,
) {
  const reviewed = q.level === "medium" ? q.clips : clips.length;
  const verificationMicros = 1_000 * reviewed;
  const done: Update = {
    action: "complete",
    cache: q.level === "medium",
    ...(q.level === "medium" && { cachedClips: 40 }),
    replay,
    result: {
      coverage: {
        complete: false,
        mode: "clips",
        seconds: 1200,
        sampledFrames: 6000,
        intervals: [{ start: 0, end: 1200 }],
      },
      reviewed,
      verificationMicros,
      ...(!q.upgrade && {
        screening: {
          windows: 150,
          frames: 1200,
          audited: 0,
          reviewedFrames: 5 * reviewed,
          reviewedSeconds: 10 * reviewed,
          openaiMicros: 20_000,
          wideMicros: 10_000,
        },
      }),
      clips,
      usage: {
        downloads: q.downloads,
        downloadMinutes: q.downloadMinutes,
        footageMinutes: q.footageMinutes,
        processingMicros: q.processingMicros,
        attemptMicros: q.attemptMicros,
        recordingMicros: q.recordingMicros,
        openaiMicros:
          (q.upgrade ? 0 : 20_000) + 8_000 * reviewed + verificationMicros,
        anthropicMicros: 0,
      },
    },
  };
  // Untrusted processor extras cannot name a parent or claim publication.
  Object.assign(done.result.coverage, {
    replayParent: "forged",
    previous: "forged",
    replay: mapped,
  });
  return done;
}
function settle(
  sql: SqlStorage,
  q: BudgetQuote,
  time: number,
  clips: ReviewedClip[],
  replay?: typeof mapped,
) {
  const done = receipt(q, clips, replay);
  expect(update(sql, q.jobId, done, time).state).toBe("complete");
  return sql
    .exec<{ id: string }>(
      "SELECT id FROM hone_clips WHERE job=? ORDER BY start",
      q.jobId,
    )
    .toArray()
    .map((c) => c.id);
}
function reserve(sql: SqlStorage, archive = mapped, parent = cut(160, 170)) {
  const medium = start(sql, "medium", now - day);
  expect(medium.clips).toBe(48);
  const [original] = settle(
    sql,
    medium,
    now - day,
    [parent, cut(290, 300)],
    archive,
  );
  const deep = start(sql, "deep", now);
  expect(deep).toMatchObject({
    upgrade: true,
    clips: 40,
    downloads: 0,
    footageMinutes: 0,
  });
  return { medium: medium.jobId, original, deep };
}
function upgrade(
  sql: SqlStorage,
  options: {
    archive?: typeof mapped;
    parent?: ReviewedClip;
    child?: ReviewedClip;
  } = {},
) {
  const { medium, original, deep } = reserve(
    sql,
    options.archive,
    options.parent,
  );
  const [id] = settle(sql, deep, now, [options.child ?? cut(190, 200)]);
  if (!id || !original) throw Error("Missing retained clips");
  return { medium, deep: deep.jobId, original, id };
}
const locate = (sql: SqlStorage, id: string, who = actor, opponent = away) =>
  replayLocation(sql, who, id, () => opponent);
const visible = (sql: SqlStorage, id: string, who = actor, opponent = away) =>
  evidence(sql, who.teamId, who.now, who.personId, who.staff, opponent)
    .scouts.flatMap((s) =>
      s.findings.flatMap((f) => f.games.flatMap((g) => g.clips)),
    )
    .find((c) => c.id === id);
async function read(id: string, query = "") {
  const loc = await db((sql) => locate(sql, id));
  return replayResponse(film(), loc, new URLSearchParams(query));
}

describe("Mapped scouting upgrades", () => {
  it("restores the original dispatch after eviction, shares its map and movie, and publishes no new replay", async () => {
    const { medium, deep } = await db((sql) => reserve(sql));
    await evictDurableObject(workshop());
    const id = await db((sql) => {
      const resumed = update(sql, deep.jobId, { action: "begin" }, now);
      expect(resumed.dispatch?.previous).toBe(medium);
      expect(resumed.dispatch?.quote).toEqual(deep);
      expect(resumed.dispatch?.request).not.toHaveProperty("previous");
      expect(resumed.dispatch?.request).not.toHaveProperty("profile");
      const [clip] = settle(sql, deep, now, [cut(190, 200)], mapped);
      if (!clip) throw Error("Missing reviewed clip");
      const history = videoJobs(sql, teamId);
      expect(JSON.stringify(history)).not.toMatch(
        /Micros|protocol|profile|skills|crossChecks/,
      );
      expect(history.find((j) => j.id === deep.jobId)?.additionalReviews).toBe(
        1,
      );
      expect(history.find((j) => j.id === medium)).not.toHaveProperty(
        "additionalReviews",
      );
      expect(history.find((j) => j.id === deep.jobId)?.coverage).toEqual({
        complete: false,
        mode: "clips",
        sampledFrames: 6000,
        seconds: 1200,
        intervals: [{ start: 0, end: 1200 }],
      });
      expect(gameReplays(sql, actor)).toEqual([]);
      for (const job of [medium, deep.jobId]) {
        expect(locate(sql, job)).toBeUndefined();
        expect(locate(sql, `game-${job}`)).toBeUndefined();
      }
      return clip;
    });
    await evictDurableObject(workshop());
    const prefix = archivePrefix(guildId, teamId, medium, false);
    const required = { start: 190, end: 200 };
    await db((sql) => {
      expect(locate(sql, id)).toEqual({
        prefix,
        seconds: 1200,
        window: { start: 130, end: 230 },
        expected: mapped,
        required,
      });
      expect(visible(sql, id)?.replay).toEqual(required);
      expect(
        JSON.stringify(evidence(sql, teamId, now, undefined, true)),
      ).not.toContain(medium);
    });
    const bucket = film();
    await bucket.put(`${prefix}index.json`, JSON.stringify(manifest));
    await bucket.put(`${prefix}5.mp4`, new Uint8Array([0, 1, 2, 3]));
    const ticks = Array.from({ length: 27 }, () => [0, 10, 45, 65, null]);
    await bucket.put(`${prefix}5.json`, JSON.stringify(ticks));
    const before = (await bucket.list()).objects.map((o) => o.key);
    const index = await (await read(id)).json<ReplayIndex>();
    expect(index.lens).toEqual(manifest.lens);
    expect(index.parts.map((p) => p.index)).toEqual([2, 3, 4, 5, 6, 7]);
    expect(await (await read(id, "part=5&map=1")).json()).toEqual(ticks);
    expect(
      new Uint8Array(await (await read(id, "part=5")).arrayBuffer()),
    ).toEqual(new Uint8Array([0, 1, 2, 3]));
    for (const part of [1, 8]) {
      await bucket.put(`${prefix}${part}.mp4`, "unavailable");
      expect((await read(id, `part=${part}`)).status).toBe(404);
      await bucket.delete(`${prefix}${part}.mp4`);
    }
    expect((await bucket.list()).objects.map((o) => o.key)).toEqual(before);
    const keys = await db((sql) => withdraw(sql, actor, deep.jobId));
    expect(keys.filter((k) => k.includes("/replay/"))).toHaveLength(
      1 + 2 * mapped.parts,
    );
    expect(keys).toContain(`${prefix}index.json`);
    expect(keys).toContain(clipPath(guildId, teamId, deep.jobId, "source-190"));
    expect(
      keys.some((k) =>
        k.startsWith(archivePrefix(guildId, teamId, deep.jobId, false)),
      ),
    ).toBe(false);
    expect((await read(id, "part=5")).status).toBe(404);
  });
  it("keeps the original grant and settles only the known charge on an unverified cached receipt", async () => {
    const { deep, medium, original, spent } = await db((sql) => ({
      ...reserve(sql),
      spent: getBudget(sql, teamId, now).spentMicros,
    }));
    if (!original) throw Error("Missing original clip");
    const accepted = receipt(deep, [cut(190, 200)], mapped);
    const incomplete = structuredClone(accepted);
    delete incomplete.result.verificationMicros;
    // Even after a restart, resending the corrected receipt cannot turn
    // the failed delivery into a second charge or a new clip grant.
    for (const done of [incomplete, accepted]) {
      await evictDurableObject(workshop());
      await runInDurableObject(workshop(), (_, state) => {
        const { storage } = state;
        const ticket = { guildId, teamId, id: deep.jobId };
        expect(
          commitReceipt(storage, ticket, runtime, now, true, done),
        ).toEqual({ state: "failed" });
        const { sql } = storage;
        expect(getBudget(sql, teamId, now)).toMatchObject({
          heldMicros: 0,
          spentMicros: spent + totalCost(done.result.usage),
          spent: { anthropicMicros: 0 },
        });
        expect(
          videoJobs(sql, teamId).find((j) => j.id === deep.jobId),
        ).toMatchObject({
          state: "failed",
          coverage: null,
          clips: 0,
          seen: 0,
        });
        expect(locate(sql, original)?.prefix).toBe(
          archivePrefix(guildId, teamId, medium, false),
        );
        expect(locate(sql, deep.jobId)).toBeUndefined();
        expect(
          sql
            .exec("SELECT active,cache FROM hone_jobs WHERE id=?", medium)
            .one(),
        ).toEqual({
          active: 1,
          cache: 40,
        });
      });
    }
  });

  it("denies a gap inside the required cut even on a direct map or movie request", async () => {
    const { medium, id } = await db((sql) => upgrade(sql));
    const prefix = archivePrefix(guildId, teamId, medium, false);
    const parts = manifest.parts.slice();
    parts[6] = { start: 195.251, seconds: 14.749 };
    await film().put(
      `${prefix}index.json`,
      JSON.stringify({ ...manifest, parts }),
    );
    await film().put(`${prefix}5.mp4`, "valid");
    await film().put(
      `${prefix}5.json`,
      JSON.stringify(Array.from({ length: 27 }, () => [0, 10, 45, 50, null])),
    );
    for (const query of ["", "part=5", "part=5&map=1"])
      expect((await read(id, query)).status).toBe(404);
    await db((sql) =>
      expect(
        clipLocation(sql, teamId, now, undefined, true, undefined, id)?.source,
      ).toBe("source-190"),
    );
  });
  it("keeps gaps outside the clip and refuses missing first, last and interior exposures", () => {
    const clip = { start: 10, end: 15 };
    const a = { start: 9, seconds: 3.3 },
      b = { start: 12.3, seconds: 2.7 };
    expect(
      coversRequired(
        [{ start: 0, seconds: 1 }, a, b, { start: 30, seconds: 1 }],
        clip,
      ),
    ).toBe(true);
    expect(coversRequired([a], clip)).toBe(false);
    expect(coversRequired([b], clip)).toBe(false);
    expect(coversRequired([a, { start: 12.31, seconds: 3 }], clip)).toBe(false);
    expect(coversRequired([], clip)).toBe(false);
  });
});

describe("Original context authorization", () => {
  it("does not expand or splice adjacent contexts and permits exact half-open bounds", () =>
    db((sql) => {
      const { deep } = reserve(sql);
      const child = [
        cut(99, 110),
        cut(120, 130),
        cut(220, 230),
        cut(229, 240),
        cut(350, 360),
        cut(355, 361),
      ];
      const ids = settle(sql, deep, now, child);
      expect(ids).toHaveLength(child.length);
      expect(ids.map((id) => locate(sql, id)?.window)).toEqual([
        undefined,
        { start: 100, end: 190 },
        { start: 160, end: 230 },
        undefined,
        { start: 290, end: 360 },
        undefined,
      ]);
      expect(ids.map((id) => visible(sql, id)?.replay !== undefined)).toEqual([
        false,
        true,
        true,
        false,
        true,
        false,
      ]);
      expect(
        ids.every((id) =>
          clipLocation(sql, teamId, now, undefined, true, undefined, id),
        ),
      ).toBe(true);
    }));
  it("preserves direct Deep archives and refuses producer claims without a Workshop receipt", () =>
    db((sql) => {
      const q = start(sql, "deep", now);
      expect(q.upgrade).toBe(false);
      const [clip] = settle(sql, q, now, [cut(190, 200)], mapped);
      if (!clip) throw Error("Missing Deep clip");
      const loc = locate(sql, clip);
      expect(loc).toEqual({
        prefix: archivePrefix(guildId, teamId, q.jobId, false),
        seconds: 1200,
        window: { start: 130, end: 260 },
        required: { start: 190, end: 200 },
        expected: mapped,
      });
      expect(visible(sql, clip)?.replay).toEqual({ start: 190, end: 200 });
      sql.exec(
        "UPDATE hone_jobs SET coverage=json_remove(coverage,'$.replay')",
      );
      expect(locate(sql, clip)).toBeUndefined();
      expect(visible(sql, clip)?.replay).toBeUndefined();
    }));
  it("withholds an uncalibrated Medium archive and keeps both legacy clips available", () =>
    db((sql) => {
      const { original, id } = upgrade(sql, {
        archive: { ...mapped, mapped: false },
      });
      expect(locate(sql, original)?.expected?.mapped).toBe(false);
      expect(locate(sql, id)).toBeUndefined();
      expect(visible(sql, id)).toMatchObject({ id });
      expect(visible(sql, id)?.replay).toBeUndefined();
      expect(
        clipLocation(sql, teamId, now, undefined, true, undefined, id)?.source,
      ).toBe("source-190");
    }));
  it("stops at the original expiry while the newer clip remains authorized", () =>
    db((sql) => {
      const { id, original } = upgrade(sql);
      const expires = now + 29 * day;
      expect(locate(sql, id, { ...actor, now: expires - 1 })).toBeDefined();
      for (const clip of [original, id]) {
        expect(locate(sql, clip, { ...actor, now: expires })).toBeUndefined();
        expect(
          visible(sql, clip, { ...actor, now: expires })?.replay,
        ).toBeUndefined();
      }
      expect(
        clipLocation(sql, teamId, expires, undefined, true, undefined, id)
          ?.source,
      ).toBe("source-190");
      expect(
        clipLocation(
          sql,
          teamId,
          expires + day,
          undefined,
          true,
          undefined,
          id,
        ),
      ).toBeNull();
    }));
  it("requires both sides of the permission check in Stride even when Rally can open either side", () =>
    db((sql) => {
      const { id, original } = upgrade(sql, { parent: cut(160, 170, "home") });
      const member = { ...actor, staff: false };
      expect(locate(sql, original, member)).toBeUndefined();
      expect(visible(sql, id, member)).toMatchObject({ id });
      expect(visible(sql, id, member)?.replay).toBeUndefined();
      expect(locate(sql, id, member)).toBeUndefined();
      expect(locate(sql, original)).toBeDefined();
      expect(locate(sql, id)).toBeDefined();
      sql.exec("UPDATE hone_reads SET side='away' WHERE clip=?", original);
      expect(locate(sql, id, member)).toBeDefined();
      expect(locate(sql, id, member, "other")).toBeUndefined();
      sql.exec("UPDATE hone_reads SET observed=NULL WHERE clip=?", original);
      expect(locate(sql, id)).toBeUndefined();
      expect(visible(sql, id)?.replay).toBeUndefined();
    }));
  it("rechecks team grants, the current viewer and both live reads", () =>
    db((sql) => {
      const { id } = upgrade(sql);
      expect(locate(sql, id, { ...actor, staff: false })).toBeDefined();
      for (const patch of [
        { teamId: "other" },
        { admin: true },
        { review: true },
      ])
        expect(locate(sql, id, { ...actor, ...patch })).toBeUndefined();
      sql.exec("UPDATE team_hone SET plus_granted=0 WHERE team_id=?", teamId);
      expect(locate(sql, id)).toBeUndefined();
      sql.exec("UPDATE team_hone SET plus_granted=1 WHERE team_id=?", teamId);
      expect(locate(sql, id)).toBeDefined();
      sql.exec("DELETE FROM hone_reads WHERE clip=?", id);
      expect(locate(sql, id)).toBeUndefined();
      expect(
        clipLocation(sql, teamId, now, undefined, true, undefined, id),
      ).toBeNull();
    }));
});

describe("Stale upgrade receipts", () => {
  it("refuses a changed or missing original at settlement and cannot be reactivated by restoring it later", () =>
    db((sql) => {
      const { medium, deep } = reserve(sql);
      sql.exec("UPDATE hone_jobs SET active=0 WHERE id=?", medium);
      const [id] = settle(sql, deep, now, [cut(190, 200)], mapped);
      if (!id) throw Error("Expected retained clip");
      sql.exec("UPDATE hone_jobs SET active=1 WHERE id=?", medium);
      expect(locate(sql, id)).toBeUndefined();
      expect(visible(sql, id)?.replay).toBeUndefined();
      expect(
        clipLocation(sql, teamId, now, undefined, true, undefined, id)?.job,
      ).toBe(deep.jobId);
    }));
  it("never falls back to a fixture lookup if the original dispatch reference is lost", () =>
    db((sql) => {
      const { deep } = reserve(sql);
      sql.exec(
        "UPDATE hone_jobs SET request=json_remove(request,'$.previous') WHERE id=?",
        deep.jobId,
      );
      const [id] = settle(sql, deep, now, [cut(190, 200)]);
      if (!id) throw Error("Expected retained clip");
      expect(locate(sql, id)).toBeUndefined();
      expect(visible(sql, id)?.replay).toBeUndefined();
    }));
  it.each([
    ["clock", "ends_at=ends_at+1"],
    ["fixture", "fixture='different'"],
    ["clubs", "home_ref=away_ref,away_ref=home_ref"],
    ["name", "home_name='New'"],
    [
      "colors",
      "request=json_set(request,'$.assignment.colors.home.primary','#aaaaaa')",
    ],
    ["side", "request=json_set(request,'$.assignment.expectedSide','away')"],
    ["schedule", "request=json_set(request,'$.fixture.key','wrong')"],
    ["invalid source", "coverage=json_set(coverage,'$.replay.mapped',1)"],
  ])(
    "withholds an inconsistent %s already present at settlement",
    (_, change) =>
      db((sql) => {
        const { medium, deep } = reserve(sql);
        sql.exec(`UPDATE hone_jobs SET ${change} WHERE id=?`, medium);
        const [id] = settle(sql, deep, now, [cut(190, 200)]);
        if (!id) throw Error("Expected retained clip");
        expect(locate(sql, id)).toBeUndefined();
        expect(visible(sql, id)?.replay).toBeUndefined();
      }),
  );
  it.each(["medium", "deep"] as const)(
    "rechecks %s scope, clock, level, receipt and expiry before each seek",
    async (level) => {
      const fixture = await db((sql) => upgrade(sql));
      const { id } = fixture;
      const job = fixture[level];
      const changes = [
        "active=0",
        "level='own'",
        "team_id='other'",
        "starts_at=starts_at-1",
        "ends_at=ends_at+1",
        "ends_at=NULL",
        "home_ref='changed'",
        "fixture='wrong'",
        "kind='playoff'",
        "request='{}'",
        "request='{'",
        "quote='{}'",
        "coverage='{'",
        "coverage=NULL",
        "request=json_set(request,'$.fixture.minutes',61)",
        "request=json_set(request,'$.assignment.expectedSide','away')",
      ];
      for (const change of changes) {
        await db((sql) => {
          expect(locate(sql, id), change).toBeDefined();
          const row = sql.exec("SELECT * FROM hone_jobs WHERE id=?", job).one();
          sql.exec(`UPDATE hone_jobs SET ${change} WHERE id=?`, job);
          expect(locate(sql, id), change).toBeUndefined();
          expect(visible(sql, id)?.replay, change).toBeUndefined();
          const column = change.split("=")[0];
          if (!column) throw Error("Missing column");
          sql.exec(
            `UPDATE hone_jobs SET ${column}=? WHERE id=?`,
            row[column] ?? null,
            job,
          );
        });
      }
      await db((sql) => {
        expect(locate(sql, id)).toBeDefined();
        sql.exec("UPDATE hone_clips SET expires=expires+1 WHERE job=?", job);
        expect(locate(sql, id)).toBeUndefined();
      });
    },
  );
  // Withdrawal removes the evidence itself. It cannot be undone by
  // restoring one column, so exercise it on an independent fixture.
  it.each(["medium", "deep"] as const)(
    "permanently withdraws the %s grant",
    (level) =>
      db((sql) => {
        const fixture = upgrade(sql);
        expect(locate(sql, fixture.id)).toBeDefined();
        sql.exec(
          "UPDATE hone_jobs SET state='withdrawn' WHERE id=?",
          fixture[level],
        );
        expect(locate(sql, fixture.id)).toBeUndefined();
        expect(visible(sql, fixture.id)?.replay).toBeUndefined();
        sql.exec(
          "UPDATE hone_jobs SET state='complete' WHERE id=?",
          fixture[level],
        );
        expect(locate(sql, fixture.id)).toBeUndefined();
      }),
  );
  it("doesn't slide a grant when an original clip is retimed", () =>
    db((sql) => {
      const { id, original } = upgrade(sql);
      sql.exec(
        "UPDATE hone_clips SET start=start+2,end=end+2 WHERE id=?",
        original,
      );
      expect(locate(sql, id)).toBeUndefined();
      expect(visible(sql, id)?.replay).toBeUndefined();
    }));
});

describe("Change during processing", () => {
  it("will not extend the original Medium cutoff after dispatch", () =>
    db((sql) => {
      const { deep, original } = reserve(sql);
      if (!original) throw Error("Expected original clip");
      // The originally approved context ends at 230. A later edit to its
      // bounds cannot allow a Deep clip across the boundary at 230.
      sql.exec("UPDATE hone_clips SET end=end+10 WHERE id=?", original);
      const [id] = settle(sql, deep, now, [cut(229, 235)]);
      if (!id) throw Error("Expected retained clip");
      expect(locate(sql, id)).toBeUndefined();
      expect(visible(sql, id)?.replay).toBeUndefined();
    }));
  it("does not use a stale direct receipt under an upgrade's own prefix", () =>
    db((sql) => {
      const { id, deep, medium } = upgrade(sql);
      sql.exec(
        "UPDATE hone_jobs SET coverage=json_set(coverage,'$.replay',json(?)) WHERE id=?",
        JSON.stringify(mapped),
        deep,
      );
      sql.exec("UPDATE hone_jobs SET active=0 WHERE id=?", medium);
      expect(locate(sql, id)).toBeUndefined();
      expect(visible(sql, id)?.replay).toBeUndefined();
    }));
});
