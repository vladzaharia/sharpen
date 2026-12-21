import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import {
  type BudgetConfig,
  BudgetError,
  type BudgetRequest,
  getBudget,
  holdBudget,
  initBudget,
  quoteBudget,
  recordBudgetUsage,
  settleBudget,
} from "../src/team/coaching/budget";
import { emptyUsage } from "../src/team/coaching/budget-pricing";

const workshop = () =>
  (env as { WORKSHOPS: DurableObjectNamespace }).WORKSHOPS.getByName(
    "screening-budget",
  );
const run = <T>(fn: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, { storage }) =>
    storage.transactionSync(() => {
      initBudget(storage.sql);
      return fn(storage.sql);
    }),
  );

const now = Date.parse("2030-07-01T07:00:00Z") / 1000;
const teamId = "team";
const config: BudgetConfig = {
  teamId,
  month: "2030-07",
  verified: true,
  fixedMicros: 0,
  subscriptionMicros: 0,
  perGameMicros: 10_000,
  perDownloadMicros: 2_000,
  perFeedHourMicros: 60_000,
  perIngestMicros: 4_000,
  perAttemptMicros: 2_000,
  openaiMicros: 40_000_000,
  anthropicMicros: 40_000_000,
  footageMinutes: 240,
  downloads: 8,
  downloadMinutes: 240,
};
const job: BudgetRequest = {
  teamId,
  jobId: "job",
  fixtureId: "game",
  level: "medium",
  minutes: 60,
  feeds: 1,
  downloads: 0,
};
const screened = { ...job, screenWindows: 450 };
const other = { ...screened, jobId: "second", fixtureId: "other" };
// 113 screening batches, one detailed pair, processing and one attempt.
const minimum = { openaiMicros: 187_500, anthropicMicros: 171_300 };
const perGame = 451_800;
const deep: BudgetRequest = {
  ...job,
  jobId: "upgrade",
  level: "deep",
  minutes: 0,
  feeds: 0,
};
const refuses = (fn: () => unknown, code: BudgetError["code"]) =>
  expect(fn).toThrowError(
    expect.objectContaining({ name: "BudgetError", code }),
  );

describe("Full timeline reservations", () => {
  it("binds paid checks to the receipt even when the same totals fit several counts", async () => {
    const settle = { ...screened, completed: true, clips: 3, crossChecks: 1 };
    const actual = await run((sql) => {
      const held = holdBudget(sql, screened, now, config);
      const usage = { ...held, openaiMicros: 90_000, anthropicMicros: 95_000 };
      for (const crossChecks of [-1, 1.5, 4])
        refuses(
          () =>
            settleBudget(sql, { ...settle, actual: usage, crossChecks }, now),
          "invalid",
        );
      refuses(() => settleBudget(sql, settle, now), "invalid");
      expect(
        settleBudget(sql, { ...settle, actual: usage }, now),
      ).toMatchObject({
        clips: 3,
        crossChecks: 1,
      });
      return usage;
    });
    await evictDurableObject(workshop());
    await run((sql) => {
      const original = { ...settle, actual };
      expect(settleBudget(sql, original, now)).toMatchObject({
        duplicate: true,
        crossChecks: 1,
      });
      refuses(
        () => settleBudget(sql, { ...original, crossChecks: 2 }, now),
        "conflict",
      );
    });
  });

  it("reserves both providers once per started batch on the game clock", () =>
    run((sql) => {
      for (const [screenWindows, cost] of [
        [1, 1_500],
        [4, 1_500],
        [5, 3_000],
        [450, 169_500],
        [1800, 675_000],
      ] as const) {
        const q = quoteBudget(
          sql,
          { ...job, screenWindows, feeds: 2, downloads: 2, rankedClips: 3 },
          now,
          config,
        );
        expect(q).toMatchObject({
          state: "quoted",
          screenWindows,
          clips: 3,
          summary: false,
          openaiMicros: cost + 54_000,
          anthropicMicros: cost + 5_400,
          processingMicros: 192_000,
          recordingMicros: 14_000,
          attemptMicros: 3_000,
          totalMicros: 268_400 + 2 * cost,
        });
      }
      expect(getBudget(sql, teamId, now).heldMicros).toBe(0);
    }));

  it("keeps the clip ceilings and omits synthesis for every fresh paid level", () =>
    run((sql) => {
      for (const [level, clips] of [
        ["medium", 40],
        ["deep", 60],
        ["own", 192],
      ] as const) {
        const q = quoteBudget(sql, { ...screened, level }, now, config);
        expect(q).toMatchObject({
          clips,
          summary: false,
          openaiMicros: 169_500 + 18_000 * clips,
          anthropicMicros: 169_500 + 1_800 * clips,
          totalMicros: 432_000 + 19_800 * clips,
        });
      }
    }));

  it("prices new unscreened quotes at the current rate and preserves legacy request bytes and synthesis", () =>
    run((sql) => {
      const legacy = holdBudget(sql, job, now, config);
      expect(legacy).not.toHaveProperty("screenWindows");
      expect(legacy).toMatchObject({
        openaiMicros: 785_000,
        anthropicMicros: 72_000,
        totalMicros: 950_000,
        summary: true,
      });
      expect(
        sql.exec("SELECT request FROM hone_budget_jobs").one().request,
      ).toBe(JSON.stringify({ ...job, rankedClips: 40, gamesRemaining: 1 }));
      expect(
        holdBudget(sql, { ...job, screenWindows: undefined }, now),
      ).toEqual({
        ...legacy,
        duplicate: true,
      });
      refuses(() => holdBudget(sql, screened, now, config), "conflict");
      settleBudget(
        sql,
        { ...job, completed: true, clips: 0, actual: emptyUsage() },
        now,
      );
      expect(
        quoteBudget(sql, { ...deep, rankedClips: 1 }, now, config),
      ).toMatchObject({
        summary: true,
        openaiMicros: 83_000,
        anthropicMicros: 1_800,
      });
    }));

  it("fits both provider reserves and a full pair inside each game's share", () =>
    run((sql) => {
      const request = { ...screened, gamesRemaining: 3 };
      const rates = {
        ...config,
        fixedMicros: 80_000_000 - 2 * 3 * perGame,
        openaiMicros: 3 * minimum.openaiMicros,
        anthropicMicros: 3 * minimum.anthropicMicros,
      };
      for (const short of [
        { openaiMicros: rates.openaiMicros - 1 },
        { anthropicMicros: rates.anthropicMicros - 1 },
        { fixedMicros: rates.fixedMicros + 2 },
        { openaiMicros: 3 * 169_500 - 1 },
        { anthropicMicros: 3 * 169_500 - 1 },
      ])
        refuses(
          () => holdBudget(sql, request, now, { ...rates, ...short }),
          "budget",
        );
      refuses(
        () => holdBudget(sql, { ...request, rankedClips: 0 }, now, rates),
        "evidence",
      );
      expect(getBudget(sql, teamId, now).heldMicros).toBe(0);
      for (const bound of [
        { fixedMicros: rates.fixedMicros },
        { openaiMicros: rates.openaiMicros },
        { anthropicMicros: rates.anthropicMicros },
      ])
        expect(
          quoteBudget(sql, request, now, { ...config, ...bound }),
        ).toMatchObject({
          ...minimum,
          clips: 1,
          totalMicros: perGame,
        });
      const held = holdBudget(sql, request, now, rates);
      expect(held).toMatchObject({
        ...minimum,
        clips: 1,
        totalMicros: perGame,
      });
      const budget = getBudget(sql, teamId, now, rates);
      expect(budget.scout.availableMicros).toBe(2 * perGame);
      expect(budget.own.availableMicros).toBe(3 * perGame);
      expect(budget.remaining).toMatchObject({
        openaiMicros: 2 * minimum.openaiMicros,
        anthropicMicros: 2 * minimum.anthropicMicros,
      });
      expect(
        budget.availableMicros +
          budget.spentMicros +
          budget.heldMicros +
          budget.reserveMicros,
      ).toBe(100_000_000);
    }));

  it("validates the full four-hour range and never bills Quick", () =>
    run((sql) => {
      for (const value of [0, -1, 1.5, 1801, NaN, Infinity, null, "4", true])
        refuses(
          () =>
            holdBudget(
              sql,
              { ...job, screenWindows: value as number },
              now,
              config,
            ),
          "invalid",
        );
      const quick = holdBudget(sql, { ...screened, level: "quick" }, now);
      expect(quick).toMatchObject({
        ...emptyUsage(),
        state: "quick",
        totalMicros: 0,
      });
      expect(quick).not.toHaveProperty("screenWindows");
      expect(
        sql.exec("SELECT count(*) AS n FROM hone_budget_months").one().n,
      ).toBe(0);
    }));
});

describe("Screening ledger", () => {
  it("admits only one competing game across pools on the last provider balance", async () => {
    const rates = { ...config, ...minimum };
    const requests = [screened, { ...other, level: "own" as const }];
    await run((sql) => {
      for (const request of requests)
        expect(quoteBudget(sql, request, now, rates).clips).toBe(1);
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
    expect(results.sort()).toEqual(["budget", "held"]);
    await run((sql) => {
      expect(getBudget(sql, teamId, now)).toMatchObject({
        held: minimum,
        heldMicros: perGame,
        remaining: { openaiMicros: 0, anthropicMicros: 0 },
      });
    });
  });

  it("rolls back earlier holds, aliases and frozen rates if a later game cannot fit", () =>
    runInDurableObject(workshop(), (_, { storage }) => {
      const { sql } = storage;
      initBudget(sql);
      const rates = { ...config, ...minimum };
      refuses(
        () =>
          storage.transactionSync(() => {
            holdBudget(sql, screened, now, rates);
            holdBudget(sql, { ...screened, jobId: "reverse" }, now, rates);
            holdBudget(sql, other, now, rates);
          }),
        "budget",
      );
      for (const table of [
        "hone_budget_months",
        "hone_budget_jobs",
        "hone_budget_aliases",
      ])
        expect(sql.exec(`SELECT count(*) AS n FROM ${table}`).one().n).toBe(0);
      expect(getBudget(sql, teamId, now, config).heldMicros).toBe(0);
    }));

  it("binds exact window counts and duplicate attempts through failure and eviction", async () => {
    const reverse = { ...screened, jobId: "reverse" };
    const holds = await Promise.all(
      [screened, reverse, screened].map((request) =>
        run((sql) => holdBudget(sql, request, now, config)),
      ),
    );
    expect(holds.filter((q) => !q.duplicate)).toHaveLength(1);
    const original = holds.find((q) => !q.duplicate);
    if (!original) throw new Error("Missing hold");
    expect(holds.every((q) => q.jobId === original.jobId)).toBe(true);
    await evictDurableObject(workshop());
    await run((sql) => {
      expect(getBudget(sql, teamId, now).heldMicros).toBe(original.totalMicros);
      for (const request of [screened, reverse]) {
        // 449 and 450 cost exactly the same but commit different timelines.
        for (const screenWindows of [449, 453, undefined])
          refuses(
            () => holdBudget(sql, { ...request, screenWindows }, now, config),
            "conflict",
          );
      }
      const partial = { ...emptyUsage(), openaiMicros: 1_431 };
      const receipt = settleBudget(
        sql,
        { teamId, jobId: original.jobId, actual: partial },
        now,
      );
      expect(receipt).toMatchObject({
        totalMicros: 1_431,
        screenWindows: 450,
        clips: 0,
      });
      const replacement = holdBudget(
        sql,
        { ...screened, jobId: "retry" },
        now,
        config,
      );
      expect(replacement.duplicate).toBe(false);
      for (const request of [screened, reverse])
        expect(holdBudget(sql, request, now)).toEqual({
          ...receipt,
          duplicate: true,
        });
      expect(getBudget(sql, teamId, now)).toMatchObject({
        spentMicros: 1_431,
        heldMicros: replacement.totalMicros,
      });
    });
  });

  it("keeps the hold until exact cumulative meters settle in the frozen Pacific month", async () => {
    const june = { ...config, ...minimum, month: "2030-06" };
    const first = {
      ...emptyUsage(),
      openaiMicros: 43_210,
      anthropicMicros: 30_012,
    };
    const held = await run((sql) => {
      const q = holdBudget(sql, screened, now - 1, june);
      recordBudgetUsage(sql, { ...job, actual: first }, now - 1);
      return q;
    });
    await evictDurableObject(workshop());
    await run((sql) => {
      refuses(
        () =>
          getBudget(sql, teamId, now - 1, { ...june, openaiMicros: 999_999 }),
        "configuration",
      );
      expect(holdBudget(sql, screened, now, config)).toEqual({
        ...held,
        duplicate: true,
      });
      const july = holdBudget(sql, other, now, config);
      refuses(() => settleBudget(sql, job, now), "pending");
      for (const key of ["openaiMicros", "anthropicMicros"] as const) {
        refuses(
          () =>
            settleBudget(
              sql,
              { ...job, actual: { ...first, [key]: first[key] - 1 } },
              now,
            ),
          "conflict",
        );
        refuses(
          () =>
            settleBudget(
              sql,
              { ...job, actual: { ...first, [key]: held[key] + 1 } },
              now,
            ),
          "exceeded",
        );
      }
      expect(getBudget(sql, teamId, now - 1)).toMatchObject({
        heldMicros: perGame,
        remaining: { openaiMicros: 0, anthropicMicros: 0 },
      });
      const actual = {
        ...held,
        openaiMicros: 117_321,
        anthropicMicros: 165_800,
      };
      const report = { ...job, completed: true, actual, clips: 1 };
      const receipt = settleBudget(sql, report, now);
      expect(receipt).toMatchObject({
        month: june.month,
        screenWindows: 450,
        summary: false,
        totalMicros: 376_121,
      });
      expect(settleBudget(sql, report, now)).toEqual({
        ...receipt,
        duplicate: true,
      });
      expect(getBudget(sql, teamId, now - 1)).toMatchObject({
        heldMicros: 0,
        spentMicros: 376_121,
        remaining: { openaiMicros: 70_179, anthropicMicros: 5_500 },
      });
      expect(getBudget(sql, teamId, now)).toMatchObject({
        heldMicros: july.totalMicros,
        spentMicros: 0,
      });
    });
  });

  it.each([0, 2])(
    "charges only the new pair and attempt after a screened Medium with %i reviews",
    async (clips) => {
      await run((sql) => {
        const held = holdBudget(sql, screened, now - 1, {
          ...config,
          month: "2030-06",
        });
        refuses(() => holdBudget(sql, deep, now, config), "pending");
        settleBudget(
          sql,
          {
            ...job,
            completed: true,
            clips,
            actual: { ...held, openaiMicros: 90_000, anthropicMicros: 95_000 },
          },
          now - 1,
        );
      });
      await evictDurableObject(workshop());
      await run((sql) => {
        const rates = {
          ...config,
          openaiMicros: 18_000,
          anthropicMicros: 1_800,
          footageMinutes: 0,
        };
        const extra = { ...deep, rankedClips: clips + 1 };
        refuses(
          () => quoteBudget(sql, { ...deep, rankedClips: clips }, now, rates),
          "evidence",
        );
        for (const key of ["openaiMicros", "anthropicMicros"] as const)
          refuses(
            () =>
              quoteBudget(sql, extra, now, { ...rates, [key]: rates[key] - 1 }),
            "budget",
          );
        const q = quoteBudget(sql, extra, now, rates);
        expect(
          quoteBudget(sql, { ...extra, screenWindows: 450 }, now, rates),
        ).toEqual(q);
        const held = holdBudget(sql, extra, now, rates);
        expect(held).not.toHaveProperty("screenWindows");
        expect(held).toMatchObject({
          ...emptyUsage(),
          upgrade: true,
          summary: false,
          clips: 1,
          attemptMicros: 3_000,
          openaiMicros: 18_000,
          anthropicMicros: 1_800,
          totalMicros: 22_800,
        });
        expect(getBudget(sql, teamId, now).heldMicros).toBe(22_800);
      });
    },
  );
});
