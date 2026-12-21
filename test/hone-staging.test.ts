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
import {
  creditBalance,
  reserveCredits,
  settleCredits,
} from "../src/credits/ledger";
import type { Env } from "../src/env";
import { InputError } from "../src/errors";
import { admit } from "../src/team/coaching/admission";
import {
  type BudgetConfig,
  getBudget,
  holdBudget,
  monthConfig,
  settleBudget,
} from "../src/team/coaching/budget";
import { emptyUsage } from "../src/team/coaching/budget-pricing";
import { evidence } from "../src/team/coaching/evidence";
import { lifecycle, videoJobs } from "../src/team/coaching/jobs";
import { uploadPath } from "../src/team/coaching/resources";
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
} from "../src/team/coaching/video-service";
import type { CoachingActor } from "../src/team/coaching/view";
import { teamModule } from "../src/team/module";
import { guildId, userId, workshop } from "./helpers";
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
const rates: BudgetConfig = {
  teamId,
  month: "2030-01",
  verified: true,
  fixedMicros: 0,
  subscriptionMicros: 0,
  perGameMicros: 0,
  perDownloadMicros: 0,
  perFeedHourMicros: 400000,
  perIngestMicros: 5000,
  perAttemptMicros: 75000,
  openaiMicros: 50000000,
  anthropicMicros: 50000000,
  footageMinutes: 240,
  downloads: 3,
  downloadMinutes: 90,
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

function runtime(bucket = local, policy = rates) {
  return {
    HONE_PROCESSING: "on",
    HONE_OPENAI_API_KEY: "test-only",
    HONE_VIDEO_POLICY: JSON.stringify([{ ...policy, guildId }]),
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
      const service = runtime(mock.bucket, {
        ...rates,
        openaiMicros: 300_000_000,
      });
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
        spentMicros: 7500,
        scout: { spentMicros: 7500 },
        limitMicros: 100_000_000,
      });
    }));
  it("covers the verified file rate or a larger storage, transfer and request envelope", () => {
    expect(stagingMicros(bytes, 4901)).toBe(7352);
    expect(stagingMicros(PART_SIZE, 1)).toBe(1430);
    expect(stagingMicros(PART_SIZE + 1, 1)).toBe(1580);
    expect(SOURCE_LIMIT / PART_SIZE).toBe(512);
    expect(stagingMicros(SOURCE_LIMIT, 5000)).toBe(
      Math.ceil(1.5 * (231929 + 51600)),
    );
  });

  it("refuses invalid starts, inaccessible teams and missing or insufficient allocations before R2", () =>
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
      for (const patch of [
        { month: "2030-02" },
        { perIngestMicros: 0 },
        { footageMinutes: 0 },
        { openaiMicros: 85_499 },
        { fixedMicros: 80_000_000 - 7_500 + 1 },
      ])
        await expect(
          send(storage, start(), runtime(mock.bucket, { ...rates, ...patch })),
        ).rejects.toThrow(InputError);
      expect(mock.createMultipartUpload).not.toHaveBeenCalled();
      expect(mock.delete).not.toHaveBeenCalled();
      expect(monthConfig(sql, teamId, rates.month)).toBeUndefined();
      expect(sql.exec("SELECT * FROM hone_uploads").toArray()).toEqual([]);
    }));

  it.each(["own", "medium"] as const)(
    "shares the last upload debit after settling held %s costs",
    (level) =>
      run(async (storage) => {
        const { sql } = storage;
        const mock = mockBucket();
        const config = {
          ...rates,
          fixedMicros: 80_000_000 - (112_500 + 10_000 + 7_500),
          openaiMicros: 85_500,
        };
        const service = runtime(mock.bucket, config);
        const job = {
          teamId,
          jobId: level,
          fixtureId: level,
          minutes: 1,
          feeds: 1,
          level,
          downloads: 0,
          rankedClips: 0,
        };
        const hold = storage.transactionSync(() =>
          holdBudget(sql, job, now, config),
        );
        expect(hold.totalMicros).toBe(122_501);
        expect(getBudget(sql, teamId, now).availableMicros).toBe(7_499);
        const calls = [start("own"), start("medium")];
        await Promise.all(
          calls.map((body) =>
            expect(send(storage, body, service)).rejects.toMatchObject({
              code: "budget",
            }),
          ),
        );
        expect(mock.createMultipartUpload).not.toHaveBeenCalled();
        storage.transactionSync(() =>
          settleBudget(
            sql,
            {
              ...job,
              actual: {
                ...emptyUsage(),
                attemptMicros: 112500,
                processingMicros: 10000,
              },
            },
            now,
          ),
        );
        expect(getBudget(sql, teamId, now).availableMicros).toBe(7_500);
        const attempts = await Promise.allSettled(
          calls.map((body) => send(storage, body, service)),
        );
        expect(attempts.filter((r) => r.status === "fulfilled")).toHaveLength(
          1,
        );
        expect(attempts.find((r) => r.status === "rejected")).toMatchObject({
          reason: { code: "budget" },
        });
        expect(mock.createMultipartUpload).toHaveBeenCalledOnce();
        const ownWon = attempts[0]?.status === "fulfilled";
        const ownSpent = (level === "own" ? 122_500 : 0) + (ownWon ? 7_500 : 0);
        expect(getBudget(sql, teamId, now, config)).toMatchObject({
          availableMicros: 0,
          spentMicros: 80_000_000,
          heldMicros: 0,
          reserveMicros: 20_000_000,
          own: { heldMicros: 0, spentMicros: ownSpent },
          scout: { heldMicros: 0, spentMicros: 130_000 - ownSpent },
          spent: { processingMicros: 17_500 },
          remaining: { openaiMicros: 85_500 },
        });
        expect(
          getBudget(sql, "u", now, { ...rates, teamId: "u" }).spentMicros,
        ).toBe(0);
      }),
  );

  it("freezes the rates and commits once before create, even on duplicate delivery and eviction", async () => {
    const request = start();
    const mock = mockBucket();
    const service = runtime(mock.bucket);
    const original = await run(async (storage) => {
      mock.createMultipartUpload.mockImplementationOnce(async () => {
        expect(getBudget(storage.sql, teamId, now, rates).spentMicros).toBe(
          7500,
        );
        return mock;
      });
      const first = create(storage, request, service);
      await expect(send(storage, request, service)).rejects.toMatchObject({
        code: "pending",
      });
      return first;
    });
    expect(original).toMatchObject({ chunk: PART_SIZE, stagingMicros: 7500 });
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
        send(
          storage,
          start(),
          runtime(mock.bucket, { ...rates, perIngestMicros: 4901 }),
        ),
      ).rejects.toMatchObject({ code: "configuration" });
      expect(getBudget(storage.sql, teamId, now, rates)).toMatchObject({
        spentMicros: 7500,
        perIngestMicros: 5000,
        heldMicros: 0,
        remaining: {
          downloads: 3,
          downloadMinutes: 90,
          footageMinutes: 240,
          openaiMicros: 50000000,
          anthropicMicros: 50000000,
        },
      });
      expect(mock.createMultipartUpload).toHaveBeenCalledOnce();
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
        7500.5,
        "7500",
        null,
        Number.MAX_SAFE_INTEGER + 1,
      ])
        await expect(
          send(storage, { ...body, ceiling }, service),
        ).rejects.toThrow(InputError);
      for (const ceiling of [0, 7499])
        await expect(
          send(storage, { ...body, ceiling }, service),
        ).rejects.toMatchObject({ code: "exceeded" });
      expect(mock.createMultipartUpload).not.toHaveBeenCalled();
      expect(monthConfig(sql, teamId, rates.month)).toBeUndefined();
      expect(sql.exec("SELECT * FROM hone_budget_staging").toArray()).toEqual(
        [],
      );
      const approved = await send(storage, { ...body, ceiling: 7500 }, service);
      expect(
        await send(storage, { ...body, level: "deep", ceiling: 7500 }, service),
      ).toEqual(approved);
      await expect(
        send(storage, { ...body, ceiling: 0 }, service),
      ).rejects.toMatchObject({ code: "exceeded" });
      await expect(
        send(storage, { ...body, level: "own" }, service),
      ).rejects.toMatchObject({ code: "conflict" });
      expect(mock.createMultipartUpload).toHaveBeenCalledOnce();
      expect(getBudget(sql, teamId, now, rates).scout.spentMicros).toBe(7500);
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
      expect(getBudget(storage.sql, teamId, now, rates).spentMicros).toBe(
        15_000,
      );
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
      expect(getBudget(sql, teamId, now, rates)).toMatchObject({
        spentMicros: 7500,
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
      expect(quote).toMatchObject({ downloads: 0, processingMicros: 600_000 });
      expect(getBudget(sql, teamId, now, rates)).toMatchObject({
        spentMicros: 7500,
        heldMicros: 0,
      });
      expect(order(quote.totalMicros).dispatch).toBeDefined();
      expect(order(quote.totalMicros).quote.duplicate).toBe(true);
      expect(getBudget(sql, teamId, now, rates)).toMatchObject({
        spentMicros: 7500,
        heldMicros: quote.totalMicros,
      });
      storage.transactionSync(() =>
        settleBudget(sql, { ...quote, completed: true }, now),
      );
      expect(getBudget(sql, teamId, now, rates)).toMatchObject({
        spentMicros: quote.totalMicros + 7500,
        heldMicros: 0,
        spent: { processingMicros: 607500, footageMinutes: 60, downloads: 0 },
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
      expect(getBudget(sql, teamId, later.now, rates).spentMicros).toBe(30_000);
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
      const fresh = { ...rates, month: "2030-02", perIngestMicros: 9000 };
      expect(
        await create(
          storage,
          { ...body, level: "medium" },
          runtime(mock.bucket, fresh),
          next,
        ),
      ).toEqual(result);
      await send(storage, abort(result.id), runtime(mock.bucket, fresh), next);
      expect(getBudget(sql, teamId, old.now, rates)).toMatchObject({
        spentMicros: stagingMicros(SOURCE_LIMIT, 5000),
        scout: { spentMicros: result.stagingMicros },
        own: { spentMicros: 0 },
      });
      expect(getBudget(sql, teamId, next.now, fresh).spentMicros).toBe(0);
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
    async function staged(who: CoachingActor, input = camera) {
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

  it("declines an unfunded team camera before staging without exposing the balance", () =>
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
      expect(monthConfig(sql, teamId, rates.month)).toBeUndefined();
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
        const result: AnalysisResult = {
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
            intervals: [{ start: 7, end: 27 }],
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
              start: 10,
              at: 16,
              end: 22,
              score: 90,
              reads: [
                {
                  metric: "postSeal",
                  side: "home",
                  at: 16,
                  observed: true,
                  confidence: 0.95,
                  sideConfidence: 0.95,
                  number: 35,
                  numberConfidence: 0.99,
                },
                {
                  metric: "reset",
                  side: "home",
                  at: 18,
                  observed: false,
                  confidence: 0.95,
                  sideConfidence: 0.95,
                },
              ],
            },
          ],
        };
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
        "INSERT INTO player_kinds VALUES ('t-a','t','goalie','self','me',1)",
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

  it("rechecks practice eligibility across a delayed write and cancels disputed dispatches", () =>
    run(async (storage) => {
      const { sql } = storage;
      const { submit, staged, mock, dispatch, service } = setup(storage);
      sql.exec("UPDATE games SET kind='practice'");
      sql.exec("DELETE FROM rosters");
      expect(await submit(goalie)).toMatchObject({ games: [] });
      sql.exec(
        "INSERT INTO player_kinds VALUES ('t-a','t','goalie','self','me',1)",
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
        "INSERT INTO player_kinds VALUES ('t-a','t','goalie','self','me',2)",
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
