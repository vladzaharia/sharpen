import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import {
  type BudgetConfig,
  BudgetError,
  type BudgetRequest,
  type BudgetUsage,
  budgetMonth,
  getBudget,
  holdBudget,
  initBudget,
  quoteBudget,
  recordBudgetUsage,
  settleBudget,
} from "../src/team/coaching/budget";
import {
  openaiPacket,
  verificationPacket,
} from "../src/team/coaching/budget-pricing";

const pair = openaiPacket + verificationPacket;
const workshop = (name = "hone-budget") =>
  (env as { WORKSHOPS: DurableObjectNamespace }).WORKSHOPS.getByName(name);
const run = <T>(fn: (sql: SqlStorage) => T, name?: string) =>
  runInDurableObject(workshop(name), (_, state) =>
    state.storage.transactionSync(() => {
      initBudget(state.storage.sql);
      return fn(state.storage.sql);
    }),
  );

const now = Date.parse("2030-01-01T08:00:00Z") / 1000;
const teamId = "team";
const config: BudgetConfig = {
  teamId,
  month: "2030-01",
  verified: true,
  fixedMicros: 0,
  subscriptionMicros: 0,
  perGameMicros: 0,
  perDownloadMicros: 0,
  perFeedHourMicros: 413_390,
  perIngestMicros: 4_901,
  perAttemptMicros: 75_000,
  footageMinutes: 10_000,
  downloads: 200,
  downloadMinutes: 6000,
};

const job: BudgetRequest = {
  teamId,
  jobId: "one",
  fixtureId: "fixture/revision",
  level: "medium",
  minutes: 60,
  feeds: 1,
  downloads: 3,
};
const unused: BudgetUsage = {
  recordingMicros: 0,
  processingMicros: 0,
  attemptMicros: 0,
  openaiMicros: 0,
  anthropicMicros: 0,
  downloads: 0,
  downloadMinutes: 0,
  footageMinutes: 0,
};
const refuses = (fn: () => unknown, code: BudgetError["code"]) =>
  expect(fn).toThrowError(
    expect.objectContaining({ name: "BudgetError", code }),
  );

describe("Hone+ monthly commitments", () => {
  it("leaves Quick read-only and requires server metering for paid jobs", () =>
    run((sql) => {
      const quick = holdBudget(sql, { ...job, level: "quick" }, now);
      expect(quick).toMatchObject({
        ...unused,
        state: "quick",
        clips: 0,
        totalMicros: 0,
        summary: false,
      });
      expect(getBudget(sql, teamId, now)).toMatchObject({
        configured: false,
        remaining: null,
      });
      refuses(() => holdBudget(sql, job, now), "configuration");
      for (const invalid of [
        { ...config, teamId: "other" },
        { ...config, month: "2029-12" },
        { ...config, perFeedHourMicros: 0 },
        { ...config, perAttemptMicros: 0 },
        { ...config, perIngestMicros: -1 },
        { ...config, downloads: NaN },
        { ...config, fixedMicros: Number.MAX_SAFE_INTEGER + 1 },
        { ...config, subscriptionMicros: -1 },
        {
          ...config,
          subscriptionMicros: Number.MAX_SAFE_INTEGER,
          fixedMicros: 1,
        },
        { ...config, verified: false } as unknown as BudgetConfig,
      ])
        refuses(() => holdBudget(sql, job, now, invalid), "configuration");
      expect(
        sql.exec("SELECT count(*) AS n FROM hone_budget_months").one().n,
      ).toBe(0);
      expect(
        sql.exec("SELECT count(*) AS n FROM hone_budget_jobs").one().n,
      ).toBe(0);
    }));

  it("preserves existing rates and recording allowances while ignoring a frozen monetary limit", () =>
    run((sql) => {
      const old = {
        ...config,
        monthlyLimitMicros: 100_000_000,
        fixedMicros: 60_000_000,
        subscriptionMicros: 20_000_000,
        openaiMicros: 0,
        anthropicMicros: 0,
      };
      sql.exec(
        "INSERT INTO hone_budget_months VALUES(?,?,?)",
        teamId,
        old.month,
        JSON.stringify(old),
      );
      const rateChange = { ...config, downloads: 900, perFeedHourMicros: 1 };
      const first = holdBudget(sql, job, now, rateChange);
      expect(first).toMatchObject({
        clips: 80,
        openaiMicros: 80 * pair,
        totalMicros: 754_640 + 80 * pair,
      });
      const snapshot = getBudget(sql, teamId, now, rateChange);
      expect(snapshot).toMatchObject({
        spentMicros: 80_000_000,
        heldMicros: first.totalMicros,
        remaining: {
          downloads: 197,
          downloadMinutes: 5910,
          footageMinutes: 9940,
        },
      });
      expect(snapshot).not.toHaveProperty("availableMicros");
      expect(snapshot).not.toHaveProperty("limitMicros");
      expect(snapshot).not.toHaveProperty("reserveMicros");
      expect(snapshot.remaining).not.toHaveProperty("openaiMicros");
    }));

  it.each([0, 1, 500_000_000])(
    "never copies a legacy provider balance (%i) into a new month",
    (openaiMicros) =>
      run((sql) => {
        const legacy = {
          ...config,
          openaiMicros,
          monthlyLimitMicros: 1,
          anthropicMicros: 5,
        };
        const estimate = quoteBudget(sql, job, now, config);
        expect(quoteBudget(sql, job, now, legacy)).toEqual(estimate);
        const receipt = holdBudget(sql, job, now, legacy);
        expect(receipt).toMatchObject({ ...estimate, state: "held" });
        const row = sql
          .exec<{ config: string }>("SELECT config FROM hone_budget_months")
          .one();
        expect(JSON.parse(row.config)).toEqual(config);
        expect(getBudget(sql, teamId, now, config).scout.heldMicros).toBe(
          receipt.totalMicros,
        );
      }),
  );
  it("reserves every camera, recording block, attempt and both reviews without writing a quote", () =>
    run((sql) => {
      const rates = {
        ...config,
        perGameMicros: 100_000,
        perDownloadMicros: 5_000,
      };
      const estimate = quoteBudget(
        sql,
        { ...job, level: "own", feeds: 2, rankedClips: 7 },
        now,
        rates,
      );
      expect(estimate).toMatchObject({
        state: "quoted",
        protocol: 3,
        footageMinutes: 120,
        downloads: 3,
        downloadMinutes: 90,
        processingMicros: 1_262_225,
        attemptMicros: 112_500,
        recordingMicros: 115_000,
        clips: 7,
        summary: false,
        openaiMicros: 7 * pair,
        anthropicMicros: 0,
        totalMicros: 1_489_725 + 7 * pair,
      });
      expect(getBudget(sql, teamId, now, rates)).toMatchObject({
        heldMicros: 0,
        spentMicros: 0,
      });
      const held = holdBudget(
        sql,
        { ...job, level: "own", feeds: 2, rankedClips: 7 },
        now,
        rates,
      );
      expect(held).toEqual({ ...estimate, state: "held" });
      expect(getBudget(sql, teamId, now, rates)).toMatchObject({
        heldMicros: held.totalMicros,
        spentMicros: 0,
        remaining: {
          footageMinutes: 9880,
          downloads: 197,
          downloadMinutes: 5910,
        },
      });
    }));

  it("caps ranked decisions by requested scope and available evidence", () =>
    run((sql) => {
      const quote = (input: Partial<BudgetRequest>, rates = config) =>
        quoteBudget(sql, { ...job, ...input }, now, rates);
      for (const [level, clips] of [
        ["medium", 80],
        ["deep", 120],
        ["own", 384],
      ] as const) {
        const full = quote({ level });
        expect(full).toMatchObject({
          protocol: 3,
          clips,
          summary: false,
          openaiMicros: clips * pair,
          anthropicMicros: 0,
          totalMicros: 754_640 + clips * pair,
        });
        expect(quote({ level, rankedClips: 900 })).toEqual(full);
        for (const gamesRemaining of [1, 5, 20, 1_000_000])
          expect(quote({ level, gamesRemaining })).toEqual(full);
        expect(quote({ level, rankedClips: clips - 1 }).clips).toBe(clips - 1);
        const previous = {
          ...config,
          openaiMicros: clips * pair - 1,
          anthropicMicros: 100_000_000,
        };
        expect(quote({ level }, previous)).toEqual(full);
      }
      expect(
        quote({ level: "own", gamesRemaining: 10, feeds: 2 }),
      ).toMatchObject({
        clips: 384,
        totalMicros: 1_374_725 + 384 * pair,
      });
      expect(quote({ rankedClips: 4 })).toMatchObject({
        clips: 4,
        openaiMicros: 4 * pair,
        anthropicMicros: 0,
      });
      expect(quote({ rankedClips: 0 })).toMatchObject({
        clips: 0,
        summary: false,
        openaiMicros: 0,
        anthropicMicros: 0,
      });
    }));
});

const other = { ...job, jobId: "two", fixtureId: "second/revision" };
describe("Workshop budget ledger", () => {
  it("accounts for concurrent team and scouting holds above the former ceiling", async () => {
    const team = {
      ...job,
      jobId: "three",
      fixtureId: "third",
      level: "own",
    } as const;
    const rates = {
      ...config,
      fixedMicros: 100_000_000,
      subscriptionMicros: 19_245_360,
    };
    const results = await Promise.all(
      [job, other, team].map((request) =>
        run((sql) => holdBudget(sql, request, now, rates)),
      ),
    );
    expect(results.map((r) => r.clips)).toEqual([80, 80, 384]);
    await run((sql) => {
      const own = 754_640 + 384 * pair;
      const scout = 2 * (754_640 + 80 * pair);
      expect(getBudget(sql, teamId, now, rates)).toMatchObject({
        spentMicros: 119_245_360,
        heldMicros: own + scout,
        own: { heldMicros: own, spentMicros: 0 },
        scout: { heldMicros: scout, spentMicros: 0 },
        remaining: {
          downloads: 191,
          downloadMinutes: 5730,
          footageMinutes: 9820,
        },
      });
      const otherTeam = { ...job, teamId: "second-team" };
      expect(
        holdBudget(sql, otherTeam, now, { ...config, teamId: otherTeam.teamId })
          .clips,
      ).toBe(80);
      refuses(
        () => settleBudget(sql, { ...job, teamId: "missing" }, now),
        "missing",
      );
    });
    await run(
      (sql) => expect(holdBudget(sql, job, now, rates).duplicate).toBe(false),
      "separate-server",
    );
  });

  it("meters both types of film independently and rejects charges for a retired provider", () =>
    run((sql) => {
      const rates = {
        ...config,
        openaiMicros: 3 * pair,
        anthropicMicros: 40_000_000,
      };
      const first = holdBudget(
        sql,
        { ...job, level: "own", rankedClips: 2 },
        now,
        rates,
      );
      expect(first).toMatchObject({
        protocol: 3,
        clips: 2,
        summary: false,
        openaiMicros: 2 * pair,
        anthropicMicros: 0,
      });
      expect(holdBudget(sql, other, now, rates)).toMatchObject({
        clips: 80,
        openaiMicros: 80 * pair,
        anthropicMicros: 0,
      });
      const next = { ...job, jobId: "next", fixtureId: "third" };
      expect(quoteBudget(sql, next, now, rates)).toMatchObject({
        summary: false,
        clips: 80,
      });
      // Moving one micro between providers keeps the total unchanged.
      const shifted = {
        ...job,
        actual: {
          ...first,
          openaiMicros: first.openaiMicros - 1,
          anthropicMicros: 1,
        },
      };
      refuses(() => recordBudgetUsage(sql, shifted, now), "exceeded");
      refuses(() => settleBudget(sql, shifted, now), "exceeded");
      settleBudget(
        sql,
        {
          ...job,
          completed: true,
          clips: 1,
          actual: { ...first, openaiMicros: pair - 1 },
        },
        now,
      );
      expect(getBudget(sql, teamId, now, rates)).toMatchObject({
        spent: { openaiMicros: pair - 1, anthropicMicros: 0 },
        held: { openaiMicros: 80 * pair, anthropicMicros: 0 },
      });
      expect(quoteBudget(sql, next, now, rates)).toMatchObject({
        summary: false,
        clips: 80,
        openaiMicros: 80 * pair,
        anthropicMicros: 0,
      });
    }));

  it("rolls back the money with the enclosing job transaction", async () => {
    await runInDurableObject(workshop(), (_, state) => {
      const { sql } = state.storage;
      initBudget(sql);
      expect(() =>
        state.storage.transactionSync(() => {
          holdBudget(sql, job, now, config);
          throw new Error("job insert failed");
        }),
      ).toThrow("job insert failed");
      expect(getBudget(sql, teamId, now).heldMicros).toBe(0);
      expect(
        sql.exec("SELECT count(*) AS n FROM hone_budget_months").one().n,
      ).toBe(0);
    });
  });

  it("reserves a duplicate fixture once and remembers its outcome across eviction", async () => {
    const requests = [job, job, { ...job, jobId: "reverse" }];
    const results = await Promise.all(
      requests.map((request) =>
        run((sql) => holdBudget(sql, request, now, config)),
      ),
    );
    const fresh = results.filter((r) => !r.duplicate);
    expect(fresh).toHaveLength(1);
    const [held] = fresh;
    if (!held) throw new Error("Expected a reservation");
    await evictDurableObject(workshop());
    await run((sql) => {
      expect(getBudget(sql, teamId, now).heldMicros).toBe(held.totalMicros);
      expect(holdBudget(sql, job, now)).toEqual({ ...held, duplicate: true });
      refuses(
        () =>
          holdBudget(
            sql,
            { ...job, jobId: held.jobId, minutes: 61 },
            now,
            config,
          ),
        "conflict",
      );
      const receipt = settleBudget(sql, { ...held, completed: true }, now);
      expect(receipt).toMatchObject({
        state: "settled",
        totalMicros: held.totalMicros,
      });
      expect(getBudget(sql, teamId, now)).toMatchObject({
        heldMicros: 0,
        spentMicros: held.totalMicros,
      });
    });
    await evictDurableObject(workshop());
    await run((sql) => {
      expect(
        settleBudget(sql, { ...held, completed: true }, now),
      ).toMatchObject({ state: "settled", duplicate: true });
      expect(holdBudget(sql, job, now, config)).toMatchObject({
        state: "settled",
        duplicate: true,
      });
      refuses(
        () =>
          settleBudget(sql, { teamId, jobId: held.jobId, actual: unused }, now),
        "conflict",
      );
      expect(getBudget(sql, teamId, now, config).spentMicros).toBe(
        held.totalMicros,
      );
    });
  });

  it("never turns a duplicate delivery into a new attempt after the original job fails", () =>
    run((sql) => {
      const reverse = { ...job, jobId: "reverse" };
      holdBudget(sql, job, now, config);
      expect(holdBudget(sql, reverse, now, config)).toMatchObject({
        jobId: job.jobId,
        duplicate: true,
      });
      refuses(
        () => settleBudget(sql, { ...reverse, actual: unused }, now),
        "missing",
      );
      settleBudget(sql, { ...job, actual: unused }, now);
      expect(holdBudget(sql, reverse, now, config)).toMatchObject({
        jobId: job.jobId,
        duplicate: true,
        state: "settled",
      });
      refuses(
        () => holdBudget(sql, { ...reverse, fixtureId: "other" }, now, config),
        "conflict",
      );
      expect(getBudget(sql, teamId, now).heldMicros).toBe(0);
    }));

  it("attributes late receipts to the original Pacific month with no rollover", () =>
    run((sql) => {
      const then = now - 1;
      expect(budgetMonth(then)).toBe("2029-12");
      expect(budgetMonth(now)).toBe("2030-01");
      const summer = Date.parse("2030-07-01T07:00Z") / 1000;
      expect(budgetMonth(summer - 1)).toBe("2030-06");
      expect(budgetMonth(summer)).toBe("2030-07");
      const hold = holdBudget(sql, job, then, { ...config, month: "2029-12" });
      expect(holdBudget(sql, job, now, config)).toEqual({
        ...hold,
        duplicate: true,
      });
      const next = holdBudget(sql, other, now, config);
      expect(settleBudget(sql, { ...job, actual: unused }, now).month).toBe(
        "2029-12",
      );
      expect(getBudget(sql, teamId, then)).toMatchObject({
        heldMicros: 0,
        spentMicros: 0,
      });
      expect(getBudget(sql, teamId, now, config)).toMatchObject({
        heldMicros: next.totalMicros,
        spentMicros: 0,
      });
    }));

  it("gates counts, provider minutes and all feed minutes independently, even with zero fees", () =>
    run((sql) => {
      for (const restricted of [
        { downloads: 2 },
        { downloadMinutes: 89 },
        { footageMinutes: 59 },
      ])
        refuses(
          () => holdBudget(sql, job, now, { ...config, ...restricted }),
          "allowance",
        );
      const rates = {
        ...config,
        downloads: 3,
        downloadMinutes: 90,
        footageMinutes: 120,
      };
      holdBudget(sql, job, now, rates);
      refuses(() => holdBudget(sql, other, now, rates), "allowance");
      const upload = holdBudget(
        sql,
        { ...other, downloads: 0, level: "own" },
        now,
        rates,
      );
      expect(upload).toMatchObject({
        downloads: 0,
        downloadMinutes: 0,
        footageMinutes: 60,
      });
      expect(getBudget(sql, teamId, now, rates).remaining).toMatchObject({
        downloads: 0,
        downloadMinutes: 0,
        footageMinutes: 0,
      });
    }));

  it("only upgrades the unreviewed ranked clips without charging for a second pass", () =>
    run((sql) => {
      const rates = {
        ...config,
        downloads: 3,
        downloadMinutes: 90,
        footageMinutes: 60,
      };
      const deep = {
        ...job,
        jobId: "upgrade",
        level: "deep" as const,
        minutes: 0,
        feeds: 0,
        downloads: 0,
      };
      refuses(() => holdBudget(sql, deep, now, rates), "invalid");
      const first = holdBudget(sql, job, now, rates);
      refuses(() => holdBudget(sql, deep, now, rates), "pending");
      settleBudget(sql, { ...job, completed: true }, now);
      refuses(
        () => holdBudget(sql, { ...deep, rankedClips: 80 }, now, rates),
        "evidence",
      );
      const delta = holdBudget(sql, deep, now, rates);
      expect(
        quoteBudget(sql, { ...job, jobId: "cached" }, now, rates),
      ).toMatchObject({
        duplicate: true,
        state: "settled",
        level: "medium",
      });
      expect(delta).toMatchObject({
        protocol: 3,
        upgrade: true,
        clips: 40,
        summary: false,
        downloads: 0,
        footageMinutes: 0,
        recordingMicros: 0,
        processingMicros: 0,
        openaiMicros: 40 * pair,
        anthropicMicros: 0,
        totalMicros: 112_500 + 40 * pair,
      });
      expect(
        holdBudget(sql, { ...deep, jobId: "reverse" }, now, rates),
      ).toEqual({ ...delta, duplicate: true });
      refuses(
        () => settleBudget(sql, { ...deep, completed: true, clips: 0 }, now),
        "evidence",
      );
      settleBudget(sql, { ...deep, completed: true }, now);
      expect(
        holdBudget(sql, { ...job, jobId: "older" }, now, rates),
      ).toMatchObject({ duplicate: true, state: "settled", level: "deep" });
      expect(getBudget(sql, teamId, now, rates)).toMatchObject({
        heldMicros: 0,
        spentMicros: first.totalMicros + delta.totalMicros,
        spent: { downloads: 3, footageMinutes: 60 },
      });
    }));

  it("keeps paid work on failure, returns only unused money and minutes, and charges a fresh attempt", () =>
    run((sql) => {
      const rates = {
        ...config,
        perGameMicros: 100_000,
        perDownloadMicros: 10_000,
        footageMinutes: 90,
        downloads: 3,
        downloadMinutes: 90,
      };
      const hold = holdBudget(sql, job, now, rates);
      const partial = {
        ...unused,
        attemptMicros: 50_000,
        processingMicros: 60_000,
        recordingMicros: 110_000,
        downloads: 1,
        downloadMinutes: 30,
        footageMinutes: 20,
      };
      for (const invalid of [
        { downloadMinutes: 0 },
        { recordingMicros: 100_000 },
        { attemptMicros: -1 },
        { processingMicros: hold.processingMicros + 1 },
        { openaiMicros: 0.1 },
      ]) {
        expect(() =>
          settleBudget(
            sql,
            {
              ...job,
              actual: {
                ...partial,
                ...invalid,
              },
            },
            now,
          ),
        ).toThrow(BudgetError);
      }
      expect(getBudget(sql, teamId, now).heldMicros).toBe(hold.totalMicros);
      const receipt = settleBudget(
        sql,
        { ...job, actual: partial, completed: false },
        now,
      );
      expect(receipt).toMatchObject({
        ...partial,
        clips: 0,
        totalMicros: 220_000,
      });
      expect(getBudget(sql, teamId, now, rates)).toMatchObject({
        spentMicros: 220_000,
        heldMicros: 0,
        remaining: { downloads: 2, downloadMinutes: 60, footageMinutes: 70 },
      });
      expect(holdBudget(sql, job, now, rates).duplicate).toBe(true);
      const retry = { ...job, jobId: "retry" };
      refuses(() => holdBudget(sql, retry, now, rates), "allowance");
      const next = holdBudget(sql, { ...retry, downloads: 2 }, now, rates);
      expect(next).toMatchObject({
        state: "held",
        duplicate: false,
        recordingMicros: 20_000,
        attemptMicros: 112_500,
      });
      expect(getBudget(sql, teamId, now, rates)).toMatchObject({
        spentMicros: 220_000,
        heldMicros: next.totalMicros,
      });
      settleBudget(sql, { ...next, completed: true }, now);
      expect(getBudget(sql, teamId, now, rates).spent).toMatchObject({
        downloads: 3,
        recordingMicros: 130_000,
      });
    }));
});

describe("Hone+ meter reconciliation", () => {
  it("blocks unknown debits and cannot release confirmed costs on cancellation after eviction", async () => {
    const paid = {
      ...unused,
      openaiMicros: 10_000,
      attemptMicros: 1_000,
      downloads: 1,
      downloadMinutes: 30,
    };
    const held = await run((sql) => {
      refuses(
        () => recordBudgetUsage(sql, { ...job, actual: paid }, now),
        "missing",
      );
      const h = holdBudget(sql, job, now, config);
      recordBudgetUsage(sql, { ...job, actual: paid }, now);
      recordBudgetUsage(sql, { ...job, actual: paid }, now);
      refuses(
        () => settleBudget(sql, { ...job, completed: false }, now),
        "pending",
      );
      return h;
    });
    await evictDurableObject(workshop());
    await run((sql) => {
      refuses(
        () => recordBudgetUsage(sql, { ...job, actual: unused }, now),
        "conflict",
      );
      refuses(
        () => settleBudget(sql, { ...job, actual: unused }, now),
        "conflict",
      );
      refuses(
        () =>
          settleBudget(
            sql,
            {
              ...job,
              actual: { ...paid, attemptMicros: 999, openaiMicros: 10_001 },
            },
            now,
          ),
        "conflict",
      );
      expect(holdBudget(sql, { ...job, jobId: "later" }, now, config)).toEqual({
        ...held,
        duplicate: true,
      });
      expect(getBudget(sql, teamId, now).heldMicros).toBe(held.totalMicros);
      const final = { ...paid, processingMicros: 5000 };
      const bill = settleBudget(
        sql,
        { ...job, actual: final, completed: false },
        now,
      );
      expect(bill).toMatchObject({ totalMicros: 16_000, summary: false });
      expect(getBudget(sql, teamId, now)).toMatchObject({
        heldMicros: 0,
        spentMicros: 16_000,
        remaining: { downloads: 199, downloadMinutes: 5970 },
      });
      refuses(
        () => recordBudgetUsage(sql, { ...job, actual: final }, now),
        "conflict",
      );
    });
  });

  it("applies every independent bound before returning money or raising a clip limit", () =>
    run((sql) => {
      const held = holdBudget(sql, job, now, config);
      for (const key of Object.keys(unused) as (keyof BudgetUsage)[]) {
        const actual = { ...held, [key]: held[key] + 1 };
        refuses(() => settleBudget(sql, { ...job, actual }, now), "exceeded");
      }
      refuses(
        () =>
          settleBudget(
            sql,
            { ...job, completed: true, clips: held.clips + 1 },
            now,
          ),
        "invalid",
      );
      refuses(
        () =>
          settleBudget(sql, { ...job, actual: unused, completed: true }, now),
        "invalid",
      );
      const receipt = settleBudget(
        sql,
        {
          ...job,
          actual: { ...held, openaiMicros: 110_000 },
          completed: true,
          clips: 8,
        },
        now,
      );
      expect(receipt).toMatchObject({
        protocol: 3,
        clips: 8,
        summary: false,
        openaiMicros: 110_000,
        anthropicMicros: 0,
        totalMicros: 864_640,
      });
      const deeper = holdBudget(
        sql,
        { ...job, jobId: "deep", level: "deep", rankedClips: 13 },
        now,
        config,
      );
      expect(deeper).toMatchObject({
        clips: 5,
        downloads: 0,
        footageMinutes: 0,
      });
    }));

  it("checks untrusted numeric inputs, times and identifiers before any writes", () =>
    run((sql) => {
      for (const invalid of [
        { minutes: 0 },
        { minutes: Infinity },
        { minutes: 0.5 },
        { feeds: 0 },
        { downloads: -1 },
        { rankedClips: -1 },
        { gamesRemaining: 0 },
        { gamesRemaining: -1 },
        { gamesRemaining: 1.5 },
        { gamesRemaining: 1_000_001 },
        { gamesRemaining: NaN },
        { jobId: "" },
        { fixtureId: " bad" },
        { teamId: "\n" },
        { level: "__proto__" as BudgetRequest["level"] },
      ])
        refuses(
          () => holdBudget(sql, { ...job, ...invalid }, now, config),
          "invalid",
        );
      refuses(() => holdBudget(sql, job, now * 1000, config), "invalid");
      expect(getBudget(sql, teamId, now, config).heldMicros).toBe(0);
    }));
});
