import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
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
import { checkFilmCredits } from "../src/credits/film";
import {
  creditBalance,
  reserveCredits,
  settleCredits,
} from "../src/credits/ledger";
import type { Env } from "../src/env";
import { InputError } from "../src/errors";
import { admit, answerGoalie } from "../src/team/coaching/admission";
import {
  type BudgetQuote,
  getBudget,
  holdBudget,
  settleBudget,
} from "../src/team/coaching/budget";
import {
  emptyUsage,
  likelyRinkFilmMinutes,
  openaiPacket,
  verificationPacket,
} from "../src/team/coaching/budget-pricing";
import { evidence } from "../src/team/coaching/evidence";
import { forgetFilm } from "../src/team/coaching/forget";
import {
  cameraDates,
  goalieAsks,
  HELD_FOR,
  playerCameraGame,
} from "../src/team/coaching/goalie-camera";
import { iceCatalog, iceChange } from "../src/team/coaching/ice-service";
import { lifecycle, type Update, videoJobs } from "../src/team/coaching/jobs";
import { drainReplayCleanup } from "../src/team/coaching/replay-cleanup";
import { gameReplays } from "../src/team/coaching/replays";
import { uploadPath } from "../src/team/coaching/resources";
import { envelope } from "../src/team/coaching/runner";
import { challenge } from "../src/team/coaching/service";
import {
  PART_SIZE,
  SOURCE_LIMIT,
  stagingMicros,
} from "../src/team/coaching/staging";
import {
  checkedBytes,
  receivedPart,
  SOURCE_AGE,
  uploadOperation,
} from "../src/team/coaching/uploads";
import type {
  AnalysisResult,
  GoalieInput,
} from "../src/team/coaching/video-api";
import {
  eventAction,
  mediaOperation,
  videoOperation,
} from "../src/team/coaching/video-service";
import { type CoachingActor, honeView } from "../src/team/coaching/view";
import { runGameMerged } from "../src/team/league/game-merged";
import { DEFAULT_CHOICES, linkAccount, unlinkAccount } from "../src/team/merge";
import { teamModule } from "../src/team/module";
import { guildId, userId, workshop } from "./helpers";
import { iceNow, icePolicy, iceSchedule } from "./hone-ice-fixture";
import { outbound } from "./setup";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

const teamId = "t";
const now = Date.UTC(2030, 0, 20, 12) / 1000;
const actor = {
  teamId,
  guildId,
  userId,
  now,
  staff: true,
  admin: false,
  review: false,
};
const bytes = 4096;
const start = (level = "own", size = bytes) => ({
  action: "start",
  id: crypto.randomUUID(),
  level,
  bytes: size,
});
const part = (id: string, size = bytes, part = 1) => ({
  action: "part",
  id,
  part,
  bytes: size,
});
const finish = (id: string) => ({ action: "finish", id });
const abort = (id: string) => ({ action: "abort", id });
const key = (id: string) => uploadPath(guildId, teamId, id);
const local = env.HONE_FILM;

function runtime(bucket = local) {
  return {
    HONE_PROCESSING: "on",
    HONE_OPENAI_API_KEY: "test-only",
    HONE_FILM: bucket,
  } as Env;
}

function mockBucket() {
  const upload = {
    uploadId: "test-only",
    abort: vi.fn(async () => {}),
    complete: vi.fn(async () => ({ size: bytes })),
  };
  const bucket = {
    createMultipartUpload: vi.fn(async () => upload),
    resumeMultipartUpload: vi.fn(() => upload),
    delete: vi.fn(async () => {}),
  };
  return { ...bucket, ...upload, bucket: bucket as unknown as R2Bucket };
}

const run = <T>(fn: (storage: DurableObjectStorage) => Promise<T>) =>
  runInDurableObject(workshop(), (_, state) => fn(state.storage));
const send = (
  storage: DurableObjectStorage,
  body: Record<string, unknown>,
  service = runtime(),
  who = actor,
) => uploadOperation(storage, who, service, body);

async function create(
  storage: DurableObjectStorage,
  body = start(),
  service = runtime(),
  who = actor,
) {
  const result = await send(storage, body, service, who);
  if (!("id" in result)) throw new Error("Expected a multipart upload");
  return result;
}

async function upload(storage: DurableObjectStorage, level = "own") {
  const { id } = await create(storage, start(level));
  const result = await send(storage, part(id));
  if (!("ticket" in result)) throw new Error("Expected a part");
  const { ticket } = result;
  const receipt = await local
    .resumeMultipartUpload(ticket.key, ticket.uploadId)
    .uploadPart(ticket.part, new Uint8Array(bytes));
  receivedPart(storage.sql, actor, id, receipt);
  await send(storage, finish(id));
  return id;
}

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
beforeEach(async () => {
  await run(async ({ sql }) => {
    seedTeam(sql, teamId);
    seedTeam(sql, "u");
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES ('t',1,1),('u',1,1)",
    );
  });
});
afterEach(() => {
  expect(outbound).not.toHaveBeenCalled();
});

describe("Prepaid video staging", () => {
  it("accepts no client price and exposes only the upload ID and part size on start and replay", () =>
    run(async (storage) => {
      const mock = mockBucket();
      const service = runtime(mock.bucket);
      const body = start("medium");
      const submit = (input: Record<string, unknown>) =>
        mediaOperation(storage, service, actor, {
          kind: "upload",
          body: input,
        });
      await expect(submit({ ...body, ceiling: 0 })).rejects.toThrowError(
        "Refresh before uploading.",
      );
      expect(mock.createMultipartUpload).not.toHaveBeenCalled();
      const reply = await submit(body);
      expect(reply).toStrictEqual({ id: expect.any(String), chunk: PART_SIZE });
      await expect(submit(body)).resolves.toStrictEqual(reply);
      expect(mock.createMultipartUpload).toHaveBeenCalledTimes(1);
      expect(getBudget(storage.sql, teamId, now)).toMatchObject({
        spentMicros: 752,
        scout: { spentMicros: 752 },
      });
    }));
  it("covers the verified file rate or a larger storage, transfer and request envelope", () => {
    expect(stagingMicros(bytes)).toBe(752);
    expect(stagingMicros(PART_SIZE)).toBe(1430);
    expect(stagingMicros(PART_SIZE + 1)).toBe(1580);
    expect(SOURCE_LIMIT / PART_SIZE).toBe(512);
    expect(stagingMicros(SOURCE_LIMIT)).toBe(Math.ceil(1.5 * (231929 + 51600)));
  });

  it("rejects invalid uploads, inaccessible teams and exhausted recording time before R2", () =>
    run(async (storage) => {
      const { sql } = storage;
      const mock = mockBucket();
      const service = runtime(mock.bucket);
      for (const patch of [
        { level: "quick" },
        { level: undefined },
        { id: "" },
        { bytes: 1023 },
        { bytes: 1024.5 },
        { bytes: SOURCE_LIMIT + 1 },
      ])
        await expect(
          send(storage, { ...start(), ...patch }, service),
        ).rejects.toThrow(InputError);
      for (const patch of [{ admin: true }, { review: true }, { staff: false }])
        await expect(
          send(storage, start(), service, { ...actor, ...patch }),
        ).rejects.toThrow(InputError);
      expect(mock.createMultipartUpload).not.toHaveBeenCalled();
      expect(mock.delete).not.toHaveBeenCalled();
      expect(sql.exec("SELECT * FROM hone_budget_months").toArray()).toEqual(
        [],
      );
      expect(sql.exec("SELECT * FROM hone_uploads").toArray()).toEqual([]);
    }));

  it.each(["own", "medium"] as const)(
    "meters parallel uploads even with outstanding %s charges",
    (level) =>
      run(async (storage) => {
        const { sql } = storage;
        const mock = mockBucket();
        const service = runtime(mock.bucket);
        const job = {
          teamId,
          jobId: level,
          fixtureId: level,
          minutes: 1,
          feeds: 1,
          level,
          downloads: 0,
          rankedClips: 1,
        };
        const hold = storage.transactionSync(() =>
          holdBudget(sql, job, now, true),
        );
        expect(hold.totalMicros).toBe(openaiPacket + verificationPacket);
        const calls = [start("own"), start("medium")];
        await Promise.all(calls.map((body) => send(storage, body, service)));
        expect(mock.createMultipartUpload).toHaveBeenCalledTimes(2);
        expect(getBudget(sql, teamId, now)).toMatchObject({
          heldMicros: hold.totalMicros,
          spentMicros: 1_504,
        });
        storage.transactionSync(() =>
          settleBudget(
            sql,
            {
              ...job,
              actual: { ...emptyUsage(), openaiMicros: 10_000 },
            },
            now,
          ),
        );
        const ownSpent = (level === "own" ? 10_000 : 0) + 752;
        expect(getBudget(sql, teamId, now)).toMatchObject({
          spentMicros: 11_504,
          heldMicros: 0,
          own: { heldMicros: 0, spentMicros: ownSpent },
          scout: { heldMicros: 0, spentMicros: 11_504 - ownSpent },
          spent: { processingMicros: 1_504, openaiMicros: 10_000 },
        });
        expect(getBudget(sql, "u", now).spentMicros).toBe(0);
      }),
  );

  it("commits once before create, even on duplicate delivery and eviction", async () => {
    const request = start();
    const mock = mockBucket();
    const service = runtime(mock.bucket);
    const original = await run(async (storage) => {
      mock.createMultipartUpload.mockImplementationOnce(async () => {
        expect(getBudget(storage.sql, teamId, now).spentMicros).toBe(752);
        return mock;
      });
      const first = create(storage, request, service);
      await expect(send(storage, request, service)).rejects.toMatchObject({
        code: "pending",
      });
      return first;
    });
    expect(original).toMatchObject({ chunk: PART_SIZE, stagingMicros: 752 });
    await evictDurableObject(workshop());
    await run(async (storage) => {
      expect(await send(storage, request, service)).toEqual(original);
      for (const patch of [{ bytes: 8192 }, { level: "medium" }])
        await expect(
          send(storage, { ...request, ...patch }, service),
        ).rejects.toMatchObject({ code: "conflict" });
      await expect(
        send(storage, request, service, { ...actor, userId: "other" }),
      ).rejects.toThrow(InputError);
      await expect(
        send(storage, start(), runtime(mock.bucket)),
      ).resolves.toMatchObject({ stagingMicros: 752 });
      expect(getBudget(storage.sql, teamId, now)).toMatchObject({
        spentMicros: 1504,
        heldMicros: 0,
      });
      expect(mock.createMultipartUpload).toHaveBeenCalledTimes(2);
    });
  });

  it("issues one ticket per exact part and serializes completion against abort", () =>
    run(async (storage) => {
      const { sql } = storage;
      const mock = mockBucket();
      const service = runtime(mock.bucket);
      const { id } = await create(
        storage,
        start("medium", PART_SIZE + bytes),
        service,
      );
      const operation = (body: Record<string, unknown>) =>
        send(storage, body, service);
      const receipt = { partNumber: 1, etag: "first" };
      expect(() => receivedPart(sql, actor, id, receipt)).toThrow(InputError);
      for (const bad of [part(id), part(id, PART_SIZE, 2), finish(id)])
        await expect(operation(bad)).rejects.toThrow(InputError);
      const tickets = await Promise.allSettled([
        operation(part(id, PART_SIZE)),
        operation(part(id, PART_SIZE)),
      ]);
      expect(tickets.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(tickets.filter((r) => r.status === "rejected")).toHaveLength(1);
      await expect(operation(finish(id))).rejects.toThrow(InputError);
      receivedPart(sql, actor, id, receipt);
      expect(() => receivedPart(sql, actor, id, receipt)).toThrow(InputError);
      await expect(operation(part(id, PART_SIZE))).rejects.toThrow(InputError);
      await expect(operation(part(id, bytes + 1, 2))).rejects.toThrow(
        InputError,
      );
      await operation(part(id, bytes, 2));
      receivedPart(sql, actor, id, { partNumber: 2, etag: "last" });
      await expect(operation(part(id, 1, 3))).rejects.toThrow(InputError);
      mock.complete.mockResolvedValueOnce({ size: PART_SIZE + bytes });
      const completing = operation(finish(id));
      await expect(operation(abort(id))).rejects.toThrow(InputError);
      await completing;
      await operation(finish(id));
      expect(mock.complete).toHaveBeenCalledOnce();
      expect(mock.abort).not.toHaveBeenCalled();
      expect(checkedBytes(sql, actor, id, "deep")).toBe(PART_SIZE + bytes);
      expect(() => checkedBytes(sql, actor, id, "own")).toThrowError(
        expect.objectContaining({ code: "conflict" }),
      );
    }));
});

describe("Upload lifecycle", () => {
  it("enforces an optional integer ceiling before any write and binds retries to team film or scouting", () =>
    run(async (storage) => {
      const { sql } = storage;
      const mock = mockBucket();
      const service = runtime(mock.bucket);
      const body = start("medium");
      for (const ceiling of [
        -1,
        NaN,
        Infinity,
        752.5,
        "752",
        null,
        Number.MAX_SAFE_INTEGER + 1,
      ])
        await expect(
          send(storage, { ...body, ceiling }, service),
        ).rejects.toThrow(InputError);
      for (const ceiling of [0, 751])
        await expect(
          send(storage, { ...body, ceiling }, service),
        ).rejects.toMatchObject({ code: "exceeded" });
      expect(mock.createMultipartUpload).not.toHaveBeenCalled();
      expect(sql.exec("SELECT * FROM hone_budget_months").toArray()).toEqual(
        [],
      );
      expect(sql.exec("SELECT * FROM hone_budget_staging").toArray()).toEqual(
        [],
      );
      const approved = await send(storage, { ...body, ceiling: 752 }, service);
      expect(
        await send(storage, { ...body, level: "deep", ceiling: 752 }, service),
      ).toEqual(approved);
      await expect(
        send(storage, { ...body, ceiling: 0 }, service),
      ).rejects.toMatchObject({ code: "exceeded" });
      await expect(
        send(storage, { ...body, level: "own" }, service),
      ).rejects.toMatchObject({ code: "conflict" });
      expect(mock.createMultipartUpload).toHaveBeenCalledOnce();
      expect(getBudget(sql, teamId, now).scout.spentMicros).toBe(752);
    }));

  it("keeps failed creation and completion debits without repeating either storage operation", () =>
    run(async (storage) => {
      const mock = mockBucket();
      const service = runtime(mock.bucket);
      const operation = (body: Record<string, unknown>) =>
        send(storage, body, service);
      const first = start();
      mock.createMultipartUpload.mockRejectedValueOnce(
        new Error("simulated lost reply"),
      );
      await expect(operation(first)).rejects.toThrow(InputError);
      await expect(operation(first)).rejects.toThrow(InputError);
      const second = start();
      const { id } = await create(storage, second, service);
      await operation(part(id));
      receivedPart(storage.sql, actor, id, { partNumber: 1, etag: "one" });
      mock.complete.mockRejectedValueOnce(new Error("simulated lost reply"));
      await expect(operation(finish(id))).rejects.toThrow(InputError);
      await expect(operation(finish(id))).rejects.toThrow(InputError);
      await expect(operation(second)).rejects.toThrow(InputError);
      await operation(abort(id));
      await operation(abort(id));
      expect(mock.createMultipartUpload).toHaveBeenCalledTimes(2);
      expect(mock.complete).toHaveBeenCalledOnce();
      expect(mock.abort).toHaveBeenCalledOnce();
      expect(getBudget(storage.sql, teamId, now).spentMicros).toBe(1_504);
    }));

  it("cannot reissue an unconfirmed part after eviction, abort or loss of access", async () => {
    const mock = mockBucket();
    const service = runtime(mock.bucket);
    const request = start();
    const id = await run(async (storage) => {
      const reply = await create(storage, request, service);
      await send(storage, part(reply.id), service);
      return reply.id;
    });
    await evictDurableObject(workshop());
    await run(async (storage) => {
      const { sql } = storage;
      await expect(send(storage, part(id), service)).rejects.toMatchObject({
        code: "conflict",
      });
      await expect(
        send(storage, abort(id), service, { ...actor, staff: false }),
      ).rejects.toThrow(InputError);
      await send(storage, abort(id), service);
      await send(storage, abort(id), service);
      expect(() =>
        receivedPart(sql, actor, id, { partNumber: 1, etag: "late" }),
      ).toThrow(InputError);
      for (const body of [request, part(id), finish(id)])
        await expect(send(storage, body, service)).rejects.toThrow(InputError);
      expect(mock.abort).toHaveBeenCalledOnce();
      expect(getBudget(sql, teamId, now)).toMatchObject({
        spentMicros: 752,
        heldMicros: 0,
      });
    });
  });

  it("charges one local R2 file once across quote, admission, replay and settlement", () =>
    run(async (storage) => {
      const { sql } = storage;
      seedGame(sql, teamId, "game", 1, {});
      sql.exec(
        "UPDATE games SET home=1,starts_at=?,ends_at=? WHERE id='game'",
        now - 7200,
        now - 3600,
      );
      const id = await upload(storage);
      expect((await local.head(key(id)))?.size).toBe(bytes);
      const request = {
        id: crypto.randomUUID(),
        gameId: "game",
        level: "own",
        feeds: [{ id, angle: "rink", offset: 0, seconds: 3600 }],
        assignment: {
          expectedSide: "home",
          numbers: [],
          colors: {
            home: { primary: "#112233", secondary: "#ddeeff" },
            away: { primary: "#ccddee", secondary: "#332211" },
          },
        },
      };
      const order = (ceiling?: number) =>
        storage.transactionSync(() =>
          admit(
            sql,
            actor,
            runtime(),
            request,
            [],
            ceiling !== undefined,
            ceiling,
          ),
        );
      const { quote } = order();
      expect(quote).toMatchObject({ downloads: 0, processingMicros: 0 });
      expect(getBudget(sql, teamId, now)).toMatchObject({
        spentMicros: 752,
        heldMicros: 0,
      });
      expect(order(quote.totalMicros).dispatch).toBeDefined();
      expect(order(quote.totalMicros).quote.duplicate).toBe(true);
      expect(getBudget(sql, teamId, now)).toMatchObject({
        spentMicros: 752,
        heldMicros: quote.totalMicros,
      });
      storage.transactionSync(() =>
        settleBudget(sql, { ...quote, completed: true }, now),
      );
      expect(getBudget(sql, teamId, now)).toMatchObject({
        spentMicros: quote.totalMicros + 752,
        heldMicros: 0,
        spent: { processingMicros: 752, footageMinutes: 60, downloads: 0 },
      });
    }));

  it("reclaims unclaimed complete and partial uploads while retaining receipts and leaving runner objects alone", () =>
    run(async (storage) => {
      const { sql } = storage;
      const unused = await upload(storage);
      const claimed = await upload(storage);
      sql.exec("UPDATE hone_uploads SET job='claimed' WHERE id=?", claimed);
      const body = start();
      const { id } = await create(storage, body);
      const { upload: uploadId } = sql
        .exec<{ upload: string }>(
          "SELECT upload FROM hone_uploads WHERE id=?",
          id,
        )
        .one();
      const stale = local.resumeMultipartUpload(key(id), uploadId);
      await stale.uploadPart(1, new Uint8Array(bytes));
      const later = { ...actor, now: now + SOURCE_AGE + 1 };
      await expect(send(storage, part(id), runtime(), later)).rejects.toThrow(
        InputError,
      );
      await create(storage, start(), runtime(), later);
      expect(await local.head(key(unused))).toBeNull();
      expect((await local.head(key(claimed)))?.size).toBe(bytes);
      await expect(
        stale.uploadPart(2, new Uint8Array(bytes)),
      ).rejects.toThrow();
      await expect(send(storage, body, runtime(), later)).rejects.toThrow(
        InputError,
      );
      expect(getBudget(sql, teamId, later.now).spentMicros).toBe(3_008);
      expect(sql.exec("SELECT id FROM hone_uploads").toArray()).toHaveLength(1);
    }));

  it("attributes maximum-size and aborted files to their original Pacific month", () =>
    run(async (storage) => {
      const { sql } = storage;
      const mock = mockBucket();
      const service = runtime(mock.bucket);
      const rollover = Date.UTC(2030, 1, 1, 8) / 1000;
      const old = { ...actor, now: rollover - 1 };
      const next = { ...actor, now: rollover };
      const body = start("deep", SOURCE_LIMIT);
      const result = await create(storage, body, service, old);
      expect(
        await create(storage, { ...body, level: "medium" }, service, next),
      ).toEqual(result);
      await send(storage, abort(result.id), service, next);
      expect(getBudget(sql, teamId, old.now)).toMatchObject({
        spentMicros: stagingMicros(SOURCE_LIMIT),
        scout: { spentMicros: result.stagingMicros },
        own: { spentMicros: 0 },
      });
      expect(getBudget(sql, teamId, next.now).spentMicros).toBe(0);
      expect(mock.createMultipartUpload).toHaveBeenCalledOnce();
    }));
});

describe("Behind-net reviews", () => {
  const colors = {
    home: { primary: "#123456", secondary: "#fefefe" },
    away: { primary: "#654321", secondary: "#fefefe" },
  };
  const camera: GoalieInput = {
    gameId: "game",
    personId: "t-a",
    number: 35,
    expectedSide: "home",
    colors,
    seconds: 20,
    offset: 7,
  };
  function goalieResult(
    q: BudgetQuote,
    sweater?: number,
    shift = 0,
  ): AnalysisResult {
    return {
      usage: {
        ...emptyUsage(),
        processingMicros: q.processingMicros,
        attemptMicros: q.attemptMicros,
        openaiMicros: 14200,
        anthropicMicros: 0,
        footageMinutes: 1,
      },
      reviewed: 1,
      verificationMicros: 1200,
      coverage: {
        mode: "clips",
        complete: false,
        seconds: 20,
        intervals: [{ start: shift + 7, end: shift + 27 }],
        sampledFrames: 100,
      },
      screening: {
        windows: 4,
        frames: 20,
        reviewedFrames: 6,
        reviewedSeconds: 12,
        audited: 0,
        openaiMicros: 1000,
        wideMicros: 600,
      },
      clips: [
        {
          id: "save",
          angle: "goalie",
          start: shift + 10,
          at: shift + 16,
          end: shift + 22,
          score: 90,
          reads: [
            {
              metric: "postSeal",
              side: "home",
              at: shift + 16,
              observed: true,
              confidence: 0.95,
              sideConfidence: 0.95,
              number: 35,
              ...(sweater && { sweater }),
              numberConfidence: 0.99,
            },
            {
              metric: "reset",
              side: "home",
              at: shift + 18,
              observed: false,
              confidence: 0.95,
              sideConfidence: 0.95,
            },
          ],
        },
      ],
    };
  }
  const goalie = { ...actor, staff: false, personId: "t-a" };
  const user = { ...goalie, userId: "other", personId: "t-b" };
  const slot = (sql: SqlStorage, seat: string) =>
    sql.exec(
      "UPDATE rosters SET published_slots=? WHERE game_id='game'",
      JSON.stringify([
        { personId: goalie.personId, slot: seat },
        { personId: "t-b", slot: "L1C" },
      ]),
    );
  function setup(storage: DurableObjectStorage) {
    const { sql } = storage;
    seedGame(sql, "t", "game", 1, {});
    sql.exec(
      "UPDATE games SET starts_at=?,ends_at=?,home=1 WHERE id='game'",
      now - 7200,
      now - 3600,
    );
    slot(sql, "G1");
    const mock = mockBucket();
    const dispatch = vi.fn(async () => {});
    const service = Object.assign(runtime(mock.bucket), {
      HONE_RUNNERS: { getByName: () => ({ start: dispatch }) },
    });
    const schedule = vi.fn(async () => {});
    const ctx = { waitUntil: vi.fn() };
    const submit = (
      who: CoachingActor,
      body?: Record<string, unknown>,
      access = () => who,
    ) =>
      mediaOperation(
        storage,
        service,
        who,
        { kind: "goalie", body },
        { ctx, schedule, access },
      );
    async function staged(who: CoachingActor, input: GoalieInput = camera) {
      const body = { ...start(), camera: input };
      const open = await submit(who, body);
      if (!("chunk" in open) || !open.id)
        throw new Error("Expected a goalie upload");
      const { id } = open;
      expect(open).toStrictEqual({ id, chunk: PART_SIZE });
      expect(await submit(who, body)).toStrictEqual(open);
      await expect(
        submit(who, { ...body, camera: { ...input, seconds: 12 } }),
      ).rejects.toThrow(InputError);
      await expect(
        submit({ ...who, staff: !who.staff }, part(id)),
      ).rejects.toThrow(InputError);
      await expect(send(storage, part(id), service)).rejects.toThrow(
        InputError,
      );
      const reply = await submit(who, part(id));
      expect(reply).toMatchObject({ ticket: { part: 1, id } });
      const receipt = { partNumber: 1, etag: "test" };
      expect(() => receivedPart(sql, who, id, receipt)).toThrow(InputError);
      await mediaOperation(storage, service, who, {
        kind: "goalieReceipt",
        id,
        part: receipt,
      });
      return id;
    }
    return { submit, staged, mock, dispatch, schedule, service };
  }

  function iceSetup(storage: DurableObjectStorage) {
    const fixture = setup(storage);
    const { service } = fixture;
    const { sql } = storage;
    const me = { ...goalie, now: iceNow };
    const staff = { ...actor, now: iceNow, userId: "captain" };
    const other = { ...user, now: iceNow };
    const core = { storage, env: service };
    sql.exec(
      "INSERT INTO profiles(discord_id,person_id) VALUES (?,'t-a')",
      me.userId,
    );
    sql.exec(
      "INSERT INTO player_kinds VALUES ('t-a','t','goalie','ca','me',1)",
    );
    iceSchedule(core);
    const list = (who: CoachingActor) => iceCatalog(core, who).events;
    const open = (who: CoachingActor, sessionId: string) =>
      mediaOperation(storage, service, who, { kind: "goalie", sessionId });
    const input = (sessionId: string): GoalieInput => ({
      sessionId,
      number: 35,
      color: 4,
      personId: me.personId,
      expectedSide: "home",
      offset: 7,
      seconds: 20,
    });
    const begin = (id: string) =>
      storage.transactionSync(() =>
        lifecycle(
          sql,
          { guildId, teamId, id },
          service,
          iceNow,
          true,
          { action: "begin" },
          storage,
        ),
      );
    return { ...fixture, core, me, staff, other, list, open, input, begin };
  }

  it("takes no clip of a goalie who asked to be left out, except their own", () =>
    run(async (storage) => {
      const { submit } = setup(storage);
      const { sql } = storage;
      sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES('t-a',1)");
      const send = (who: CoachingActor) => submit(who, { ...start(), camera });
      await expect(send(actor)).rejects.toThrow(
        /^Choose another player for \d+\.$/,
      );
      expect(sql.exec("SELECT * FROM hone_uploads").toArray()).toEqual([]);
      sql.exec(
        "INSERT OR REPLACE INTO profiles(discord_id,person_id) VALUES(?,'t-a')",
        goalie.userId,
      );
      expect(await send(goalie)).toMatchObject({ chunk: PART_SIZE });
    }));

  it.each(["stick-puck", "drop-in"] as const)(
    "binds a private %s net feed to its real sheet, independently of the rink recording",
    (kind) =>
      run(async (storage) => {
        const { sql } = storage;
        const {
          list,
          me,
          staff,
          other,
          open,
          input,
          staged,
          submit,
          service,
          dispatch,
          begin,
        } = iceSetup(storage);
        const who = kind === "drop-in" ? me : staff;
        const event = list(who).find((e) => e.kind === kind);
        if (!event) throw new Error("Missing session");
        expect(event).toMatchObject({
          going: false,
          requestable: false,
          goalieCamera: "upload",
        });
        const sessionId = event.id;
        const session = {
          id: sessionId,
          kind,
          venue: event.venue,
          surface: event.surface,
          startsAt: event.startsAt,
          endsAt: event.endsAt,
        };
        expect(await open(who, sessionId)).toMatchObject({
          session,
          games: [],
          upload: true,
          clips: [],
        });
        expect(list(other).some((e) => e.goalieCamera)).toBe(false);
        const id = await staged(who, { ...input(sessionId), syncMs: 250 });
        await submit(who, finish(id));
        await submit(who, finish(id));
        expect(dispatch).toHaveBeenCalledTimes(1);
        expect(
          creditBalance(sql, { teamId, userId: null }, iceNow).reserved,
        ).toBe(1);
        expect(
          creditBalance(sql, { teamId, userId: who.userId }, iceNow).reserved,
        ).toBe(0);
        expect(
          list(me).find((s) => s.id === sessionId)?.status,
        ).toBeUndefined();
        expect(videoJobs(sql, teamId)).toMatchObject([
          { id, gameId: null, cameraSessionId: sessionId, goalieCamera: true },
        ]);
        await expect(
          submit(staff, { ...start(), camera: input(sessionId) }),
        ).rejects.toThrow("already covers");
        const job = begin(id).dispatch;
        if (!job) throw new Error("Missing private review");
        expect(job.request).toMatchObject({
          cameraSession: session,
          cameraSyncMs: 250,
          goalieCamera: who.staff ? "gameday" : "player",
        });
        expect(job.request).not.toHaveProperty("sessionId");
        const packet = envelope(job, service);
        expect(packet).toMatchObject({
          kind: "practice",
          numbers: [{ number: 35, color: 4, goalie: true }],
          startsAt: event.startsAt,
          endsAt: event.endsAt,
          downloads: 0,
          feeds: [{ angle: "goalie", seconds: 20, offset: 7 }],
        });
        expect(packet).not.toHaveProperty("openIce");
        expect(packet).not.toHaveProperty("cameraSyncMs");
        expect(JSON.stringify(packet)).not.toContain(sessionId);
        expect(
          storage.transactionSync(() =>
            lifecycle(
              sql,
              { guildId, teamId, id },
              service,
              iceNow,
              true,
              {
                action: "complete",
                result: goalieResult(job.quote, 4),
                cache: false,
              },
              storage,
            ),
          ),
        ).toEqual({ state: "complete" });
        expect(
          creditBalance(sql, { teamId, userId: null }, iceNow),
        ).toMatchObject({ used: 1, reserved: 0 });
        for (const reader of [me, staff])
          expect(await open(reader, sessionId)).toMatchObject({
            clips: [{ id, gameId: `ice-goalie-${sessionId}`, reviewed: true }],
          });
        expect(await open(other, sessionId)).toMatchObject({
          upload: false,
          clips: [],
        });
        expect(await submit(staff)).toMatchObject({ clips: [] });
        expect(gameReplays(sql, me)).toEqual([]);
        const report = () => evidence(sql, teamId, iceNow, me.personId, false);
        expect(report().personal).toMatchObject([
          {
            key: "postSeal",
            games: [
              {
                id: `ice-goalie-${sessionId}`,
                at: event.startsAt,
                clips: [{ at: 16.25, net: { start: 10.25, end: 22.25 } }],
              },
            ],
          },
        ]);
        expect(report().team).toEqual([]);
        expect(
          evidence(sql, teamId, iceNow, other.personId, false).personal,
        ).toEqual([]);
        expect(
          evidence(sql, teamId, iceNow, undefined, true).players,
        ).toMatchObject([{ id: me.personId }]);
        sql.exec("DELETE FROM sp_weeks");
        expect(await open(me, sessionId)).toMatchObject({
          upload: false,
          session,
          clips: [{ id }],
        });
        expect(list(me)).toMatchObject([
          { id: sessionId, goalieCamera: "clips" },
        ]);
        expect(list(other)).toEqual([]);
        challenge(sql, me, `ice-goalie-${sessionId}`);
        expect(report().personal).toEqual([]);
        expect(list(me)).toEqual([]);
      }),
  );

  it("keeps distinct clips for one drop-in together through review and correction", () =>
    run(async (storage) => {
      const { sql } = storage;
      const { list, me, staff, open, input, staged, submit, service, begin } =
        iceSetup(storage);
      const sessionId = list(me).find((s) => s.kind === "drop-in")?.id ?? "";
      const review = `ice-goalie-${sessionId}`;
      let before: string | undefined;
      for (const shift of [0, 80]) {
        const who = shift ? staff : me;
        const id = await staged(who, {
          ...input(sessionId),
          offset: 7 + shift,
        });
        await submit(who, finish(id));
        const job = begin(id).dispatch;
        if (!job) throw new Error("Missing session");
        storage.transactionSync(() =>
          lifecycle(
            sql,
            { guildId, teamId, id },
            service,
            iceNow,
            true,
            {
              action: "complete",
              result: goalieResult(job.quote, 4, shift),
              cache: false,
            },
            storage,
          ),
        );
        const data = honeView(sql, me);
        const version = data.reviewVersions?.[review];
        expect(version).toBeTruthy();
        expect(version).not.toBe(before);
        before = version;
        expect(data.evidence?.personal).toMatchObject([
          { key: "postSeal", games: [{ id: review, seen: shift ? 2 : 1 }] },
        ]);
      }
      expect(await open(staff, sessionId)).toMatchObject({
        clips: [
          { gameId: review, reviewed: true },
          { gameId: review, reviewed: true },
        ],
      });
      challenge(sql, me, review);
      expect(
        evidence(sql, teamId, iceNow, me.personId, false).personal,
      ).toEqual([]);
      expect(sql.exec("SELECT disputed FROM hone_numbers").toArray()).toEqual([
        { disputed: 1 },
        { disputed: 1 },
      ]);
    }));

  it.each([true, false])(
    "keeps the open-ice replay and net feed separate (net first %s)",
    (netFirst) =>
      run(async (storage) => {
        const { sql } = storage;
        const {
          list,
          me,
          staff,
          open,
          input,
          staged,
          submit,
          service,
          begin,
          core,
        } = iceSetup(storage);
        Object.assign(service, icePolicy());
        const sessionId = list(me)[0]?.id ?? "";
        const rink = crypto.randomUUID();
        const reserveRink = () => {
          const request = { sessionId, id: rink };
          const quote = storage.transactionSync(() =>
            iceChange(core, me, { ...request, action: "preview" }),
          );
          if (!("confirmation" in quote)) throw new Error("Missing quote");
          expect(quote).toMatchObject({ duplicate: false, payer: "player" });
          storage.transactionSync(() =>
            iceChange(core, me, {
              ...request,
              action: "run",
              confirmation: quote.confirmation,
            }),
          );
        };
        if (!netFirst) reserveRink();
        const id = await staged(me, input(sessionId));
        await submit(me, finish(id));
        if (netFirst) reserveRink();
        const camera = begin(id).dispatch;
        const shared = begin(rink).dispatch;
        if (!camera || !shared) throw new Error("Missing recording");
        expect(camera.request.recording).toBeUndefined();
        expect(shared.request).toMatchObject({
          sessionId,
          feeds: [],
          assignment: { numbers: [] },
          recording: { view: "pano" },
        });
        const q = shared.quote;
        const seconds = shared.endsAt - shared.startsAt;
        const result: AnalysisResult = {
          coverage: {
            complete: false,
            mode: "full",
            seconds,
            sampledFrames: seconds * 5,
            intervals: [{ start: 0, end: seconds }],
          },
          screening: {
            windows: Math.ceil(seconds / 8),
            frames: seconds,
            reviewedFrames: 0,
            reviewedSeconds: 0,
            audited: 0,
            openaiMicros: 38000,
            wideMicros: 22800,
          },
          clips: [],
          reviewed: 0,
          verificationMicros: 0,
          usage: {
            ...emptyUsage(),
            processingMicros: q.processingMicros,
            recordingMicros: q.recordingMicros,
            attemptMicros: q.attemptMicros,
            downloads: q.downloads,
            downloadMinutes: q.downloadMinutes,
            footageMinutes: q.footageMinutes,
            openaiMicros: 38000,
            anthropicMicros: 0,
          },
        };
        for (const update of [
          {
            id: rink,
            result,
            replay: { parts: 1, mapped: true },
            ice: [[seconds, 9, 4] as [number, number, number]],
          },
          { id, result: goalieResult(camera.quote, 4) },
        ]) {
          expect(
            storage.transactionSync(() =>
              lifecycle(
                sql,
                { guildId, teamId, id: update.id },
                service,
                iceNow,
                true,
                { action: "complete", cache: false, ...update },
                storage,
              ),
            ),
          ).toEqual({ state: "complete" });
        }
        expect(gameReplays(sql, me)).toMatchObject([
          { sessionId, id: `game-${rink}` },
        ]);
        expect(list(me)[0]).toMatchObject({
          id: sessionId,
          goalieCamera: "upload",
          replay: `game-${rink}`,
          prints: [{ number: 9, color: 4 }],
        });
        expect(await open(staff, sessionId)).toMatchObject({
          clips: [{ id, state: "complete", reviewed: true }],
        });
        expect(creditBalance(sql, { teamId, userId: null }, iceNow).used).toBe(
          1,
        );
        expect(
          creditBalance(sql, { teamId, userId: me.userId }, iceNow).used,
        ).toBeGreaterThan(0);
      }),
  );

  it("rejects missing, mixed, changed and unauthorized session references without starting a review", () =>
    run(async (storage) => {
      const { sql } = storage;
      const {
        me,
        staff,
        other,
        open,
        input,
        submit,
        mock,
        core,
        staged,
        dispatch,
        list,
      } = iceSetup(storage);
      const sessionId = list(me)[0]?.id ?? "";
      expect(sessionId).toHaveLength(32);
      const clip = input(sessionId);
      for (const invalid of [
        { ...clip, sessionId: undefined },
        { ...clip, sessionId: "a".repeat(32) },
        { ...clip, gameId: "game" },
        { ...clip, expectedSide: "away" },
        { ...clip, personId: "t-b" },
        { ...clip, color: undefined },
        { ...clip, offset: 3600 },
        { ...clip, syncMs: 501 },
        { ...clip, syncMs: -501 },
        { ...clip, syncMs: 0.1 },
        { ...clip, offset: -1800, seconds: 1802, syncMs: -1 },
      ])
        await expect(
          submit(me, { ...start(), camera: invalid }),
        ).rejects.toThrow(InputError);
      await expect(
        submit(other, {
          ...start(),
          camera: { ...clip, personId: other.personId },
        }),
      ).rejects.toThrow(InputError);
      await expect(
        submit(staff, { ...start(), camera: { ...clip, personId: "u-a" } }),
      ).rejects.toThrow(InputError);
      expect(mock.createMultipartUpload).not.toHaveBeenCalled();
      const id = await staged(me, clip);
      iceSchedule(core, (rows) =>
        rows.map((s) => ({ ...s, surface: "Rink 1" })),
      );
      sql.exec(
        "UPDATE sp_weeks SET version='moved',snapshot=json_set(snapshot,'$.version','moved')",
      );
      expect(
        list(me).some((s) => s.surface === "Rink 1" && s.id !== sessionId),
      ).toBe(true);
      expect(await open(me, sessionId)).toMatchObject({
        games: [],
        upload: false,
        clips: [],
      });
      await expect(submit(me, finish(id))).rejects.toThrow(InputError);
      expect(dispatch).not.toHaveBeenCalled();
      expect(sql.exec("SELECT id FROM hone_jobs").toArray()).toEqual([]);
    }));
  it("cancels a pending goalie clip if the listing disappears before dispatch", () =>
    run(async (storage) => {
      const { sql } = storage;
      const { me, input, submit, staged, begin, list } = iceSetup(storage);
      const id = await staged(me, input(list(me)[0]?.id ?? ""));
      await submit(me, finish(id));
      sql.exec("DELETE FROM sp_weeks");
      expect(begin(id)).toEqual({ state: "cancelled" });
      expect(
        creditBalance(sql, { teamId, userId: null }, iceNow),
      ).toMatchObject({ reserved: 0, used: 0 });
    }));

  it("prices a full 75-minute upload against the team even from Stride", () =>
    run(async (storage) => {
      const { sql } = storage;
      const { staged, submit } = setup(storage);
      sql.exec("UPDATE games SET ends_at=starts_at+4500 WHERE id='game'");
      const id = await staged(goalie, { ...camera, offset: 0, seconds: 4500 });
      expect(creditBalance(sql, { teamId, userId: null }, now).reserved).toBe(
        0,
      );
      await submit(goalie, finish(id));
      expect(creditBalance(sql, { teamId, userId: null }, now)).toMatchObject({
        reserved: 15,
        available: 285,
      });
      expect(
        creditBalance(sql, { teamId, userId: goalie.userId }, now).available,
      ).toBe(30);
    }));

  it.each([
    ["everyone's", "a Captain's", actor],
    ["only players'", "a player's", goalie],
  ] as const)(
    "limits %s goalie film for the month after three of %s searches ran out of time",
    (_, __, who) =>
      run(async (storage) => {
        const { sql } = storage;
        const { staged, submit, service, mock } = setup(storage);
        const long = {
          ...camera,
          offset: 0,
          seconds: (likelyRinkFilmMinutes + 1) * 60,
        };
        const act = (id: string, update: Update) =>
          storage.transactionSync(() =>
            lifecycle(sql, { id, guildId, teamId }, service, now, true, update),
          );
        const order = async (input: GoalieInput) => {
          const id = await staged(who, input);
          await submit(who, finish(id));
          const { dispatch } = act(id, { action: "begin" });
          if (!dispatch) throw new Error("Missing camera job");
          return { id, quote: dispatch.quote };
        };
        const timeout = async () => {
          const { id } = await order(long);
          act(id, {
            action: "failed",
            uncertain: false,
            usage: emptyUsage(),
            error: "search_timeout",
          });
          expect(
            sql.exec("SELECT error FROM hone_jobs WHERE id=?", id).one(),
          ).toEqual({
            error:
              "This film was too long to finish. No credits were used. Upload a shorter part.",
          });
        };
        await timeout();
        await timeout();
        // A review that ends normally counts nothing.
        const { id, quote } = await order({
          ...camera,
          offset: camera.offset + long.seconds,
        });
        expect(
          act(id, {
            action: "complete",
            result: goalieResult(quote, undefined, long.seconds),
            cache: false,
          }),
        ).toEqual({ state: "complete" });
        const captains = await staged(actor, long);
        const players = await staged(goalie, long);
        await timeout();

        const refused = `Film ran out of time 3 times this month. The limit is ${likelyRinkFilmMinutes} minutes until next month. Upload a shorter part.`;
        // Neither a clip already uploaded nor a new one is ordered.
        const uploads = mock.createMultipartUpload.mock.calls.length;
        const again = { ...start(), camera: long };
        await expect(submit(goalie, finish(players))).rejects.toThrow(refused);
        await expect(submit(goalie, again)).rejects.toThrow(refused);
        if (who.staff) {
          await expect(submit(actor, finish(captains))).rejects.toThrow(
            refused,
          );
          await expect(submit(actor, again)).rejects.toThrow(refused);
          expect(mock.createMultipartUpload).toHaveBeenCalledTimes(uploads);
          await order({ ...long, seconds: likelyRinkFilmMinutes * 60 });
        } else {
          expect(await submit(actor, again)).toMatchObject({
            chunk: PART_SIZE,
          });
          expect(mock.createMultipartUpload).toHaveBeenCalledTimes(uploads + 1);
          const short = {
            ...start(),
            camera: { ...long, seconds: likelyRinkFilmMinutes * 60 },
          };
          expect(await submit(goalie, short)).toMatchObject({
            chunk: PART_SIZE,
          });
          await submit(actor, finish(captains));
        }
      }),
  );

  it("declines a team camera with no credits before staging without exposing the balance", () =>
    run(async (storage) => {
      const { submit, mock } = setup(storage);
      const { sql } = storage;
      reserveCredits(
        sql,
        {
          teamId,
          userId: null,
          feature: "game",
          reference: "prior",
          amount: 300,
        },
        now,
      );
      await expect(submit(goalie, { ...start(), camera })).rejects.toThrow(
        /^There aren’t enough team credits for this video\.$/,
      );
      expect(mock.createMultipartUpload).not.toHaveBeenCalled();
      expect(sql.exec("SELECT id FROM hone_uploads").toArray()).toEqual([]);
      expect(sql.exec("SELECT * FROM hone_budget_months").toArray()).toEqual(
        [],
      );
    }));
  it("limits calendar shortcuts to eligible finished games and the viewer’s current access", () =>
    run(async (storage) => {
      const { sql } = storage;
      const { service } = setup(storage);
      const action = (who: CoachingActor) =>
        eventAction(sql, who, service, "game");
      for (const who of [actor, goalie]) {
        expect(action(who)).toEqual({
          game: "game",
          section: who.staff ? "video" : "camera",
        });
        for (const flags of [
          { admin: true },
          { review: true },
          { readOnly: true },
        ])
          expect(action({ ...who, ...flags })).toBeUndefined();
        expect(
          eventAction(sql, who, { ...service, HONE_PROCESSING: "off" }, "game"),
        ).toBeUndefined();
      }
      expect(action(user)).toBeUndefined();
      for (const kind of ["playoff", "practice", "scrimmage"]) {
        sql.exec("UPDATE games SET kind=? WHERE id='game'", kind);
        expect(action(actor)?.section).toBe("video");
        expect(action(goalie)?.section).toBe(
          kind === "scrimmage" ? undefined : "camera",
        );
      }
      sql.exec("UPDATE games SET kind='game' WHERE id='game'");
      for (const change of [
        "opponent='TBD'",
        "ends_at=starts_at+10801",
        "ends_at=starts_at",
        "ends_at=ends_at+3700",
        "starts_at=starts_at-180*86400,ends_at=ends_at-180*86400",
        "archived_at=1",
        "status='cancelled'",
        "status='postponed'",
        "status='forfeit'",
      ]) {
        sql.exec(`UPDATE games SET ${change} WHERE id='game'`);
        expect(action(actor)).toBeUndefined();
        expect(action(goalie)).toBeUndefined();
        sql.exec(
          "UPDATE games SET opponent='Wolves',ends_at=?,starts_at=?,archived_at=NULL,status='final' WHERE id='game'",
          now - 3600,
          now - 7200,
        );
      }
      sql.exec(
        "INSERT INTO attendance(game_id,person_id,status,source,recorded_by,recorded_at) VALUES('game','t-a','no_show','roll-call','test',1)",
      );
      expect(action(goalie)).toBeUndefined();
    }));

  it("only hands off games inside the destination’s most recent 80 rows", () =>
    run(async (storage) => {
      const { sql } = storage;
      const { service } = setup(storage);
      sql.exec(
        `WITH RECURSIVE newer(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM newer WHERE i<80)
        INSERT INTO games (id,team_id,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,status,created_at,updated_at)
        SELECT 'newer-'||i,'t',?1+i,?1+i+1200,'America/Los_Angeles','2030-01-20','02:00','Wolves','manual','final',0,0 FROM newer`,
        now - 3600,
      );
      for (const who of [actor, goalie])
        expect(eventAction(sql, who, service, "game")).toBeUndefined();
      sql.exec("UPDATE games SET status='cancelled' WHERE id='newer-80'");
      for (const who of [actor, goalie])
        expect(eventAction(sql, who, service, "game")).toBeDefined();
    }));

  it.each([false, true])(
    "automatically starts one private review on finish, even on retries (staff %s)",
    (staff) =>
      run(async (storage) => {
        const { sql } = storage;
        const { submit, staged, mock, dispatch, schedule, service } =
          setup(storage);
        const who = staff ? actor : goalie;
        const options = await submit(who);
        expect(options).toMatchObject({
          upload: true,
          games: [{ id: "game", opponent: "Wolves" }],
          clips: [],
        });
        expect(JSON.stringify(options)).not.toMatch(
          /micros|budget|t-b|userId/i,
        );
        const id = await staged(who);
        expect(schedule).not.toHaveBeenCalled();
        expect(await submit(who, finish(id))).toEqual({ ok: true });
        expect(await submit(who, finish(id))).toEqual({ ok: true });
        expect(dispatch).toHaveBeenCalledExactlyOnceWith({
          teamId,
          guildId,
          id,
        });
        expect(schedule).toHaveBeenCalledTimes(1);
        expect(mock.complete).toHaveBeenCalledTimes(1);
        expect(creditBalance(sql, { teamId, userId: null }, now)).toMatchObject(
          { reserved: 1, available: 299 },
        );
        expect(
          creditBalance(sql, { teamId, userId: who.userId }, now),
        ).toMatchObject({ reserved: 0, available: 30 });
        expect(
          sql.exec("SELECT feature,reference FROM credit_entries").toArray(),
        ).toEqual([{ feature: "goalie", reference: `hone:${id}` }]);
        await expect(
          submit(who, { ...start(), camera: { ...camera, offset: 21 } }),
        ).rejects.toThrow("already covers");
        expect(await submit(goalie)).toMatchObject({
          clips: [
            {
              gameId: "game",
              offset: 7,
              seconds: 20,
              reviewed: false,
              state: "reserved",
            },
          ],
        });
        expect(await submit(user)).toMatchObject({ games: [], clips: [] });
        expect(videoJobs(sql, teamId)).toMatchObject([
          { goalieCamera: true, id, level: "own" },
        ]);
        const ticket = { id, guildId, teamId };
        const job = storage.transactionSync(() =>
          lifecycle(sql, ticket, service, now, true, { action: "begin" }),
        ).dispatch;
        if (!job) throw new Error("Missing camera job");
        expect(job.request).toMatchObject({
          goalieCamera: staff ? "gameday" : "player",
          feeds: [{ angle: "goalie", offset: 7, seconds: 20 }],
          assignment: { numbers: [{ number: 35, goalie: true }] },
        });
        expect(JSON.stringify(job)).not.toContain("t-a");
        const q = job.quote;
        expect(q).toMatchObject({
          screenWindows: 4,
          clips: 4,
          profile: "detailed",
          downloads: 0,
          footageMinutes: 1,
        });
        const result = goalieResult(q);
        const done = { action: "complete" as const, result, cache: false };
        expect(() =>
          storage.transactionSync(() =>
            lifecycle(sql, ticket, service, now, true, {
              ...done,
              replay: { parts: 1, mapped: false },
            }),
          ),
        ).toThrow(InputError);
        expect(
          storage.transactionSync(() =>
            lifecycle(sql, ticket, service, now, true, done),
          ),
        ).toEqual({ state: "complete" });
        expect(await submit(goalie)).toMatchObject({
          clips: [{ reviewed: true, state: "complete" }],
        });
        expect(creditBalance(sql, { teamId, userId: null }, now)).toMatchObject(
          { used: 1, reserved: 0, available: 299 },
        );
        expect(
          sql.exec("SELECT metric,jersey FROM hone_reads").toArray(),
        ).toEqual([{ metric: "postSeal", jersey: 35 }]);
        expect(JSON.stringify(evidence(sql, "t", now, "t-a", false))).toContain(
          "postSeal",
        );
        expect(
          JSON.stringify(evidence(sql, "t", now, "t-b", false)),
        ).not.toContain("postSeal");
        // A later primary recording can still be admitted for the same game.
        const rink = await create(storage, start(), service);
        sql.exec(
          "UPDATE hone_uploads SET completed=? WHERE id=?",
          now,
          rink.id,
        );
        const primary = {
          ...start(),
          gameId: "game",
          feeds: [{ id: rink.id, angle: "rink", offset: 0, seconds: 60 }],
          assignment: {
            expectedSide: "home",
            colors,
            numbers: [{ number: 35, goalie: true, personId: "t-a" }],
          },
        };
        expect(
          admit(sql, actor, service, primary, [], false).quote.duplicate,
        ).toBe(false);
        primary.assignment.numbers = [
          { personId: "t-b", number: 35, goalie: true },
        ];
        expect(() => admit(sql, actor, service, primary, [], false)).toThrow(
          "existing review",
        );
      }),
  );
  it("keeps the confirmed team side even when the first review had no assigned sweaters", () =>
    run(async (storage) => {
      const { sql } = storage;
      const { service, submit } = setup(storage);
      sql.exec("UPDATE games SET home=NULL WHERE id='game'");
      const rink = await create(storage, start(), service);
      sql.exec("UPDATE hone_uploads SET completed=? WHERE id=?", now, rink.id);
      const primary = {
        ...start(),
        gameId: "game",
        feeds: [{ id: rink.id, angle: "rink", offset: 0, seconds: 60 }],
        assignment: { expectedSide: "home", colors, numbers: [] },
      };
      const { quote } = admit(sql, actor, service, primary, [], false);
      expect(
        storage.transactionSync(() =>
          admit(sql, actor, service, primary, [], true, quote.totalMicros),
        ).dispatch,
      ).toBeDefined();
      await expect(
        submit(goalie, {
          ...start(),
          camera: { ...camera, expectedSide: "away" },
        }),
      ).rejects.toThrow("existing review");
      expect(await submit(goalie, { ...start(), camera })).toMatchObject({
        chunk: PART_SIZE,
      });
    }));
  it("rejects unauthorized players, position conflicts, wrong targets, and staff payloads before staging", () =>
    run(async (storage) => {
      const { sql } = storage;
      const { submit, mock } = setup(storage);
      const body = { ...start(), camera };
      for (const bad of [
        user,
        { ...goalie, admin: true },
        { ...goalie, review: true },
        { ...goalie, readOnly: true },
        { ...goalie, teamId: "u" },
      ])
        await expect(submit(bad, body)).rejects.toThrow(InputError);
      for (const patch of [
        { personId: "t-b" },
        { gameId: "other" },
        { expectedSide: "away" },
        { offset: -20 },
        { seconds: 40000 },
        { number: 36.1 },
        { color: 4 },
        { colors: null },
      ])
        await expect(
          submit(goalie, { ...body, camera: { ...camera, ...patch } }),
        ).rejects.toThrow(InputError);
      await expect(
        submit(actor, { ...body, camera: { ...camera, personId: "u-a" } }),
      ).rejects.toThrow(InputError);
      await expect(
        submit(goalie, { ...body, level: "medium" }),
      ).rejects.toThrow(InputError);
      await expect(
        submit(actor, { ...body, camera: { ...camera, personId: "t-b" } }),
      ).rejects.toThrow(InputError);
      slot(sql, "L2C");
      sql.exec(
        "INSERT INTO player_kinds VALUES ('t-a','t','goalie','ca','me',1)",
      );
      await expect(submit(goalie, body)).rejects.toThrow(InputError);
      sql.exec("UPDATE games SET kind='scrimmage'");
      expect(await submit(actor)).toMatchObject({ games: [] });
      expect(mock.createMultipartUpload).not.toHaveBeenCalled();
    }));
  it("rechecks team credits after transfer and never spends the goalie’s personal credits", () =>
    run(async (storage) => {
      const { sql } = storage;
      const { submit, staged, mock, dispatch } = setup(storage);
      const id = await staged(goalie);
      reserveCredits(
        sql,
        {
          teamId,
          userId: null,
          feature: "game",
          reference: "other-game",
          amount: 300,
        },
        now,
      );
      await expect(submit(goalie, finish(id))).rejects.toThrow(
        /^There aren’t enough team credits for this video\.$/,
      );
      expect(dispatch).not.toHaveBeenCalled();
      expect(sql.exec("SELECT * FROM hone_budget_jobs").toArray()).toEqual([]);
      expect(
        creditBalance(sql, { teamId, userId: goalie.userId }, now).available,
      ).toBe(30);
      settleCredits(sql, teamId, "other-game", false, now);
      await submit(goalie, finish(id));
      expect(mock.complete).toHaveBeenCalledTimes(1);
      expect(dispatch).toHaveBeenCalledTimes(1);
      expect(creditBalance(sql, { teamId, userId: null }, now).reserved).toBe(
        1,
      );
    }));

  // A goalie by their own answer alone, with nothing else saying so.
  const claimed = (sql: SqlStorage) => {
    sql.exec("UPDATE games SET kind='practice'");
    sql.exec("DELETE FROM rosters");
    sql.exec(
      "INSERT INTO player_kinds VALUES ('t-a','t','goalie','self','me',1)",
    );
  };
  const net = {
    ...camera,
    color: 4,
    colors: undefined,
    expectedSide: "home" as const,
  };
  const column = (sql: SqlStorage) =>
    sql.exec<{ held: string }>("SELECT held FROM hone_uploads").one().held;
  const jobs = (sql: SqlStorage) =>
    sql.exec("SELECT * FROM hone_jobs").toArray().length;

  it("holds a self-said goalie's clip with no job, budget or credits until a yes, and orders it once", () =>
    run(async (storage) => {
      const { sql } = storage;
      const { submit, staged, mock, dispatch, service, schedule } =
        setup(storage);
      claimed(sql);
      expect(await submit(goalie)).toMatchObject({ upload: true });
      // The team has nothing left, which holds nothing up here.
      reserveCredits(
        sql,
        {
          teamId,
          userId: null,
          feature: "game",
          reference: "other-game",
          amount: 300,
        },
        now,
      );
      const id = await staged(goalie, net);
      await submit(goalie, finish(id));
      await submit(goalie, finish(id));
      expect(column(sql)).toBe("waiting");
      expect(jobs(sql)).toBe(0);
      expect(sql.exec("SELECT * FROM hone_budget_jobs").toArray()).toEqual([]);
      expect(dispatch).not.toHaveBeenCalled();
      expect(
        (mock.createMultipartUpload.mock.calls as unknown[][])[0]?.[0],
      ).toMatch(/^held\//);
      expect(await submit(goalie)).toMatchObject({
        held: [{ id, state: "waiting" }],
      });
      expect(await submit(user)).not.toHaveProperty("held");
      const ask = (who: CoachingActor, yes: unknown, team = who.teamId) =>
        videoOperation(
          {
            core: { storage, env: service },
            ctx: { storage, waitUntil: vi.fn() },
            env: service,
            access: () => ({ ...who, teamId: team }),
            schedule,
          } as unknown as Parameters<typeof videoOperation>[0],
          { action: "goalie", id, yes },
        );
      await expect(ask(goalie, true)).rejects.toThrow(InputError);
      await expect(ask(user, false)).rejects.toThrow(InputError);
      await expect(ask(actor, true, "u")).rejects.toThrow(InputError);
      // Short of credits, it stays held.
      await expect(ask(actor, true)).rejects.toThrow(InputError);
      expect(column(sql)).toBe("waiting");
      expect(jobs(sql)).toBe(0);
      settleCredits(sql, teamId, "other-game", false, now);
      const captain = {
        ...actor,
        userId: "captain",
        now: now + SOURCE_AGE * 3,
      };
      await Promise.all([ask(captain, true), ask(captain, true)]);
      await ask({ ...captain, userId: "alternate" }, true);
      await expect(ask(captain, false)).rejects.toThrow(
        /^This clip was already answered\.$/,
      );
      expect(column(sql)).toBe("yes");
      expect(jobs(sql)).toBe(1);
      expect(dispatch).toHaveBeenCalledTimes(1);
      expect(creditBalance(sql, { teamId, userId: null }, now).reserved).toBe(
        1,
      );
      const [job] = sql
        .exec<{ request: string }>("SELECT request FROM hone_jobs")
        .toArray();
      expect(JSON.parse(job?.request ?? "").feeds[0]).toMatchObject({
        held: true,
      });
      expect(sql.exec("SELECT source FROM player_kinds").one()).toStrictEqual({
        source: "self",
      });
    }));

  it("keeps a held clip with a merged player, gives it back on unlink, and takes a yes after it", () =>
    run(async (storage) => {
      const { sql } = storage;
      const { submit, staged, service } = setup(storage);
      claimed(sql);
      const id = await staged(goalie, net);
      await submit(goalie, finish(id));
      sql.exec(
        "INSERT INTO people(id,team_id,name) VALUES ('kept','t','Kept')",
      );
      sql.exec(
        "INSERT INTO profiles(discord_id,person_id) VALUES (?,'t-a')",
        goalie.userId,
      );
      const named = () =>
        sql
          .exec<{ person: string }>(
            "SELECT json_extract(goalie_camera,'$.personId') person FROM hone_uploads WHERE id=?",
            id,
          )
          .one().person;
      const link = () =>
        linkAccount(
          sql,
          goalie.userId,
          "kept",
          DEFAULT_CHOICES,
          "captain",
          now,
        );
      link();
      expect(named()).toBe("kept");
      expect(goalieAsks(sql, actor)).toHaveLength(1);
      unlinkAccount(sql, goalie.userId, "captain", now);
      expect(named()).toBe("t-a");
      link();
      answerGoalie(storage, actor, service, id, true);
      expect(column(sql)).toBe("yes");
      expect(jobs(sql)).toBe(1);
    }));

  it("asks about the game, follows it into a merged one and drops it when it is gone", () =>
    run(async (storage) => {
      const { sql } = storage;
      const { submit, staged } = setup(storage);
      claimed(sql);
      const id = await staged(goalie, net);
      await submit(goalie, finish(id));
      seedGame(sql, "t", "kept-game", 1, {});
      sql.exec(
        "UPDATE games SET starts_at=?,ends_at=?,opponent='Bears' WHERE id='kept-game'",
        now - 7200,
        now - 3600,
      );
      runGameMerged(sql, "game", "kept-game", now);
      sql.exec("DELETE FROM games WHERE id='game'");
      expect(goalieAsks(sql, actor)).toMatchObject([
        { game: "vs Bears", startsAt: now - 7200 },
      ]);
      sql.exec("UPDATE games SET archived_at=? WHERE id='kept-game'", now);
      expect(goalieAsks(sql, actor)).toEqual([]);
    }));

  it("deletes a refused clip and lets an unanswered one run out after 7 days", () =>
    run(async (storage) => {
      const { sql } = storage;
      const { submit, staged, mock, service } = setup(storage);
      claimed(sql);
      const id = await staged(goalie, net);
      await submit(goalie, finish(id));
      const later = { ...goalie, now: now + HELD_FOR + 1 };
      expect(await submit(later)).toMatchObject({
        held: [{ state: "no" }],
      });
      expect(goalieAsks(sql, actor)).toHaveLength(1);
      expect(goalieAsks(sql, { ...actor, now: later.now })).toEqual([]);
      expect(goalieAsks(sql, goalie)).toEqual([]);
      expect(() =>
        answerGoalie(storage, { ...actor, now: later.now }, service, id, true),
      ).toThrow(InputError);
      expect(answerGoalie(storage, actor, service, id, false)).toEqual({
        discard: uploadPath(guildId, teamId, id, true),
      });
      expect(answerGoalie(storage, actor, service, id, false)).toEqual({});
      expect(await submit(goalie)).toMatchObject({ held: [{ state: "no" }] });
      expect(mock.createMultipartUpload).toHaveBeenCalledTimes(1);
      expect(jobs(sql)).toBe(0);
    }));

  it("offers the upload to a goalie by their own word, and to no skater", () =>
    run(async (storage) => {
      const { sql } = storage;
      const { service } = setup(storage);
      claimed(sql);
      expect(playerCameraGame(sql, goalie, "game")?.id).toBe("game");
      expect(cameraDates(sql, goalie, service).map((g) => g.id)).toEqual([
        "game",
      ]);
      expect(playerCameraGame(sql, user, "game")).toBeUndefined();
      expect(cameraDates(sql, user, service)).toEqual([]);
    }));

  it("counts an unfinished held upload against the quota for 12 hours only", () =>
    run(async (storage) => {
      const { sql } = storage;
      const { submit, staged } = setup(storage);
      claimed(sql);
      const id = await staged(goalie, net);
      sql.exec("UPDATE hone_uploads SET bytes=?", SOURCE_LIMIT * 3);
      const after = { ...actor, now: now + SOURCE_AGE + 1 };
      const next = () => submit(after, { ...start(), camera: net });
      sql.exec("UPDATE hone_uploads SET completed=?", now);
      await expect(next()).rejects.toThrow(InputError);
      sql.exec("UPDATE hone_uploads SET completed=NULL WHERE id=?", id);
      expect(await next()).toMatchObject({ chunk: PART_SIZE });
    }));

  it("keeps a held clip at its real time when the game's start is corrected", () =>
    run(async (storage) => {
      const { sql } = storage;
      const { submit, staged, service } = setup(storage);
      claimed(sql);
      const id = await staged(goalie, net);
      await submit(goalie, finish(id));
      sql.exec("UPDATE games SET starts_at=starts_at+100");
      expect(() => answerGoalie(storage, actor, service, id, true)).toThrow(
        /^This session changed/,
      );
      sql.exec("UPDATE games SET starts_at=starts_at-103");
      answerGoalie(storage, actor, service, id, true);
      const { request } = sql
        .exec<{ request: string }>("SELECT request FROM hone_jobs")
        .one();
      expect(JSON.parse(request).feeds[0]).toMatchObject({ offset: 10 });
    }));

  it("removes the file of a held clip when its goalie is forgotten", () =>
    run(async (storage) => {
      const { sql } = storage;
      const { submit, staged } = setup(storage);
      claimed(sql);
      const id = await staged(goalie, net);
      await submit(goalie, finish(id));
      forgetFilm(sql, "t-a", now);
      const gone = vi.fn(async () => {});
      const bucket = {
        list: async () => ({ objects: [], truncated: false }),
        delete: gone,
      } as unknown as R2Bucket;
      await drainReplayCleanup(storage, bucket, guildId);
      expect(gone).toHaveBeenCalledWith([
        uploadPath(guildId, teamId, id, true),
      ]);
      expect(column(sql)).toBe("no");
    }));

  it("never holds a Captain's own upload", () =>
    run(async (storage) => {
      const { sql } = storage;
      const { submit, staged, dispatch } = setup(storage);
      claimed(sql);
      await submit(actor, finish(await staged(actor, net)));
      expect(column(sql)).toBe(null);
      expect(dispatch).toHaveBeenCalledTimes(1);
    }));

  it("keeps one player to a daily share of team credits", () =>
    run(async (storage) => {
      const { sql } = storage;
      const { submit, staged } = setup(storage);
      await submit(goalie, finish(await staged(goalie)));
      sql.exec("UPDATE credit_entries SET amount=30 WHERE account=''");
      const later = { ...camera, offset: 600 };
      await expect(staged(goalie, later)).rejects.toThrow(
        /^You’ve used your share of team credits for today\.$/,
      );
      sql.exec("UPDATE credit_entries SET created_at=created_at-86400");
      await staged(goalie, later);
    }));

  it("lets one long video through on a day with nothing spent", () =>
    run(async (storage) => {
      const { sql } = storage;
      const long = {
        teamId,
        userId: null,
        reference: "hone:long",
        feature: "goalie" as const,
        amount: 36,
      };
      const who = { teamId, staff: false, userId: goalie.userId, now };
      expect(() => checkFilmCredits(sql, who, long, false)).not.toThrow();
    }));

  it("keeps one player to a share of the team’s uploads", () =>
    run(async (storage) => {
      const { sql } = storage;
      const { staged } = setup(storage);
      for (let i = 0; i < 12; i++)
        sql.exec(
          "INSERT INTO hone_uploads(id,team_id,owner,created,bytes,parts) VALUES(?,?,?,?,1024,'[]')",
          crypto.randomUUID(),
          teamId,
          goalie.userId,
          now,
        );
      await expect(staged(goalie)).rejects.toThrow(/^Upload limit reached\.$/);
      await staged(actor);
    }));

  it("rechecks practice eligibility across a delayed write and cancels disputed dispatches", () =>
    run(async (storage) => {
      const { sql } = storage;
      const { submit, staged, mock, dispatch, service } = setup(storage);
      sql.exec("UPDATE games SET kind='practice'");
      sql.exec("DELETE FROM rosters");
      expect(await submit(goalie)).toMatchObject({ games: [] });
      sql.exec(
        "INSERT INTO player_kinds VALUES ('t-a','t','goalie','ca','me',1)",
      );
      expect(await submit(goalie)).toMatchObject({
        games: [{ kind: "practice" }],
      });
      const id = await staged(goalie, {
        ...camera,
        colors: undefined,
        color: 4,
      });
      mock.complete.mockImplementationOnce(async () => {
        sql.exec("DELETE FROM player_kinds");
        return { size: bytes };
      });
      await expect(submit(goalie, finish(id))).rejects.toThrow(InputError);
      expect(dispatch).not.toHaveBeenCalled();
      expect(sql.exec("SELECT * FROM hone_budget_jobs").toArray()).toEqual([]);
      sql.exec(
        "INSERT INTO player_kinds VALUES ('t-a','t','goalie','ca','me',2)",
      );
      await submit(goalie, finish(id));
      expect(dispatch).toHaveBeenCalledTimes(1);
      expect(mock.complete).toHaveBeenCalledTimes(1);
      sql.exec("UPDATE hone_numbers SET disputed=1 WHERE job=?", id);
      expect(
        storage.transactionSync(() =>
          lifecycle(sql, { id, guildId, teamId }, service, now, true, {
            action: "begin",
          }),
        ),
      ).toEqual({ state: "cancelled" });
    }));
});
