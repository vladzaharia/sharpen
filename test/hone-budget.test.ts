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
  openaiMicros: 100_000_000,
  anthropicMicros: 0,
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
  it("leaves Quick read-only and refuses paid jobs without confirmed monthly allocations", () =>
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
        limitMicros: 100_000_000,
        availableMicros: 0,
      });
      refuses(() => holdBudget(sql, job, now), "configuration");
      for (const invalid of [
        { ...config, teamId: "other" },
        { ...config, month: "2029-12" },
        { ...config, perFeedHourMicros: 0 },
        { ...config, perAttemptMicros: 0 },
        { ...config, perIngestMicros: -1 },
        { ...config, downloads: NaN },
        { ...config, openaiMicros: Number.MAX_SAFE_INTEGER + 1 },
        { ...config, anthropicMicros: -1 },
        { ...config, subscriptionMicros: 80_000_001 },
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

  it("allows a separately funded month, protects its reserve and freezes it at the first debit", () =>
    run((sql) => {
      const funded = {
        ...config,
        monthlyLimitMicros: 450_000_000,
        subscriptionMicros: 25_000_000,
      };
      for (const monthlyLimitMicros of [
        19_999_999,
        44_999_999,
        0,
        -1,
        100.5,
        Infinity,
        Number.MAX_SAFE_INTEGER + 1,
      ])
        refuses(
          () => getBudget(sql, teamId, now, { ...funded, monthlyLimitMicros }),
          "configuration",
        );
      const monthlyFees = {
        ...funded,
        fixedMicros: 210_000_000,
        subscriptionMicros: 220_000_000,
      };
      expect(getBudget(sql, teamId, now, monthlyFees).availableMicros).toBe(0);
      refuses(
        () =>
          getBudget(sql, teamId, now, {
            ...monthlyFees,
            fixedMicros: monthlyFees.fixedMicros + 1,
          }),
        "configuration",
      );
      const snapshot = getBudget(sql, teamId, now, funded);
      expect(snapshot).toMatchObject({
        limitMicros: 450_000_000,
        reserveMicros: 20_000_000,
        availableMicros: 405_000_000,
        remaining: { openaiMicros: config.openaiMicros },
      });
      const first = holdBudget(sql, job, now, funded);
      expect(getBudget(sql, teamId, now).availableMicros).toBe(
        snapshot.availableMicros - first.totalMicros,
      );
      for (const changed of [
        config,
        { ...funded, monthlyLimitMicros: 500_000_000 },
      ])
        refuses(() => getBudget(sql, teamId, now, changed), "configuration");
    }));
  it.each([200_000_000, 300_000_000])(
    "accepts a larger provider balance without raising the team ceiling (%i)",
    (openaiMicros) =>
      run((sql) => {
        const policy = { ...config, openaiMicros };
        const snapshot = getBudget(sql, teamId, now, policy);
        expect(snapshot).toMatchObject({
          limitMicros: 100_000_000,
          reserveMicros: 20_000_000,
          availableMicros: 80_000_000,
          remaining: { openaiMicros },
        });
        const base = quoteBudget(sql, job, now, config);
        expect(quoteBudget(sql, job, now, policy)).toEqual(base);
        const receipt = holdBudget(sql, job, now, policy);
        const after = getBudget(sql, teamId, now, policy);
        expect(after.availableMicros).toBe(
          snapshot.availableMicros - receipt.totalMicros,
        );
        expect(after.remaining.openaiMicros).toBe(
          openaiMicros - receipt.openaiMicros,
        );
        expect(after.own).toEqual(snapshot.own);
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

  it("caps ranked decisions using available credit regardless of a legacy game forecast", () =>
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
        expect(
          quote(
            { level },
            {
              ...config,
              openaiMicros: clips * pair - 1,
              anthropicMicros: 100_000_000,
            },
          ).clips,
        ).toBe(clips - 1);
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
      expect(quote({}, { ...config, openaiMicros: 2 * pair - 1 }).clips).toBe(
        1,
      );
      expect(quote({}, { ...config, openaiMicros: pair - 1 })).toMatchObject({
        clips: 0,
        summary: false,
        openaiMicros: 0,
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
  it("protects the reserve after fixed costs when team and scouting holds race", async () => {
    const team = {
      ...job,
      jobId: "three",
      fixtureId: "third",
      level: "own",
    } as const;
    const requests = [job, other, team];
    const rates = {
      ...config,
      fixedMicros: 60_000_000,
      subscriptionMicros: 19_245_360,
    };
    await run((sql) => {
      const budget = getBudget(sql, teamId, now, rates);
      expect(budget.availableMicros).toBe(754_640);
      expect(budget.own).toStrictEqual({ heldMicros: 0, spentMicros: 0 });
      expect(budget.scout).toStrictEqual(budget.own);
      for (const request of requests)
        expect(quoteBudget(sql, request, now, rates)).toMatchObject({
          totalMicros: 754_640,
          summary: false,
          clips: 0,
        });
    });
    const results = await Promise.all(
      requests.map((request) =>
        run((sql) => {
          try {
            return holdBudget(sql, request, now, rates).state;
          } catch (error) {
            if (error instanceof BudgetError) return error.code;
            throw error;
          }
        }),
      ),
    );
    expect(results.toSorted()).toEqual(["budget", "budget", "held"]);
    await run((sql) => {
      const teamWon = results[2] === "held";
      const ledger = getBudget(sql, teamId, now, rates);
      expect(ledger).toMatchObject({
        spentMicros: 79_245_360,
        heldMicros: 754_640,
        own: { heldMicros: teamWon ? 754_640 : 0, spentMicros: 0 },
        scout: { heldMicros: teamWon ? 0 : 754_640, spentMicros: 0 },
        reserveMicros: 20_000_000,
        availableMicros: 0,
      });
      expect(
        ledger.spentMicros + ledger.heldMicros + ledger.reserveMicros,
      ).toBe(100_000_000);
      refuses(
        () =>
          holdBudget(
            sql,
            { ...other, jobId: "four", fixtureId: "fourth" },
            now,
            rates,
          ),
        "budget",
      );
      refuses(() => getBudget(sql, teamId, now, config), "configuration");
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

  it("shares one OpenAI allocation across team film and scouting and never borrows legacy credit", () =>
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
        clips: 1,
        openaiMicros: pair,
        anthropicMicros: 0,
      });
      const next = { ...job, jobId: "next", fixtureId: "third" };
      expect(quoteBudget(sql, next, now, rates)).toMatchObject({
        summary: false,
        clips: 0,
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
      expect(getBudget(sql, teamId, now, rates).remaining).toMatchObject({
        openaiMicros: pair + 1,
        anthropicMicros: rates.anthropicMicros,
      });
      expect(quoteBudget(sql, next, now, rates)).toMatchObject({
        summary: false,
        clips: 1,
        openaiMicros: pair,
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
        availableMicros: 80_000_000,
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
