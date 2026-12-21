import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import {
  type BudgetConfig,
  BudgetError,
  type BudgetQuote,
  type BudgetRequest,
  getBudget,
  holdBudget,
  initBudget,
  quoteBudget,
  recordBudgetUsage,
  settleBudget,
} from "../src/team/coaching/budget";
import {
  checkedConfig,
  emptyUsage,
  openaiPacket,
  screeningBatch,
  verificationPacket,
  wideBatch,
} from "../src/team/coaching/budget-pricing";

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
const batch = screeningBatch + wideBatch;
const pair = openaiPacket + verificationPacket;
// One hour spans 113 batches. Reserve both screeners and one detailed pair.
const screening = 113 * batch;
const minimum = { openaiMicros: screening + pair, anthropicMicros: 0 };
const perGame = 93_000 + minimum.openaiMicros;
// For these low fixture rates the processor floor covers one detailed
// review, delivery, startup and shutdown. Issued attempts keep their rate.
const cachedAttempt = (195 + 150 + 60 + 60) * 93;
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

// Persist the old request and receipt independently of today's defaults and
// prices. Fresh work used one 60-minute upload, upgrades used cached cuts.
function issuedHold(
  sql: SqlStorage,
  level: "medium" | "deep" | "own",
  kind: "summary" | "screening" | "upgrade",
  anthropicRate: 1_800 | 36_000,
) {
  const month = "2030-06";
  const rates = checkedConfig(
    { ...config, month, anthropicMicros: 40_000_000 },
    teamId,
    month,
  );
  const summary = kind === "summary";
  const upgrade = kind === "upgrade";
  const rankedClips = { medium: 40, deep: 60, own: 192 }[level];
  const clips = upgrade ? rankedClips - 40 : rankedClips;
  const pass = kind === "screening" ? 113 * 1_500 : 0;
  const openaiMicros = pass + clips * 18_000 + (summary ? 65_000 : 0);
  const anthropicMicros = pass + clips * anthropicRate;
  const windows = pass ? { screenWindows: 450 } : {};
  const source = { ...(upgrade ? deep : job), level };
  const request = { ...source, rankedClips, gamesRemaining: 1, ...windows };
  const processingMicros = upgrade ? 0 : 90_000;
  const held: BudgetQuote = {
    teamId,
    jobId: source.jobId,
    fixtureId: source.fixtureId,
    level,
    month,
    ...emptyUsage(),
    processingMicros,
    attemptMicros: 3_000,
    footageMinutes: source.minutes,
    openaiMicros,
    anthropicMicros,
    totalMicros: processingMicros + 3_000 + openaiMicros + anthropicMicros,
    clips,
    ...windows,
    summary,
    upgrade,
    duplicate: false,
    state: "held",
  };
  sql.exec(
    "INSERT INTO hone_budget_months VALUES (?,?,?)",
    teamId,
    month,
    JSON.stringify(rates),
  );
  sql.exec(
    "INSERT INTO hone_budget_jobs(team_id,job_id,month,fixture_id,level,request,held,created_at) VALUES(?,?,?,?,?,?,?,?)",
    teamId,
    source.jobId,
    month,
    source.fixtureId,
    level,
    JSON.stringify(request),
    JSON.stringify(held),
    now - 1,
  );
  sql.exec(
    "INSERT INTO hone_budget_aliases(team_id,job_id,request,original_id) VALUES(?,?,?,?)",
    teamId,
    "alias",
    JSON.stringify({ ...request, jobId: "alias" }),
    source.jobId,
  );
  return { held, input: { ...source, ...windows }, rates };
}

describe("Issued two-provider reservations", () => {
  it.each([
    ["medium", "summary", 36_000, 2_318_000],
    ["medium", "summary", 1_800, 950_000],
    ["medium", "screening", 1_800, 1_224_000],
    ["deep", "screening", 1_800, 1_620_000],
    ["own", "screening", 1_800, 4_233_600],
    ["deep", "upgrade", 36_000, 1_083_000],
    ["deep", "upgrade", 1_800, 399_000],
  ] as const)(
    "replays %s %s and the original %i check across a Pacific rollover",
    async (level, kind, rate, totalMicros) => {
      const { held, input } = await run((sql) =>
        issuedHold(sql, level, kind, rate),
      );
      const alias = { ...input, jobId: "alias" };
      const report = { ...input, completed: true, actual: held };
      await evictDurableObject(workshop());
      await run((sql) => {
        expect(held.totalMicros).toBe(totalMicros);
        for (const request of [input, alias]) {
          expect(holdBudget(sql, request, now, config)).toEqual({
            ...held,
            duplicate: true,
          });
          refuses(
            () =>
              holdBudget(sql, { ...request, rankedClips: held.clips * 2 }, now),
            "conflict",
          );
          refuses(
            () => holdBudget(sql, { ...request, minutes: 61 }, now),
            "conflict",
          );
        }
        for (const key of ["openaiMicros", "anthropicMicros"] as const) {
          refuses(
            () =>
              settleBudget(
                sql,
                { ...report, actual: { ...held, [key]: held[key] + 1 } },
                now,
              ),
            "exceeded",
          );
          refuses(
            () =>
              settleBudget(
                sql,
                { ...report, actual: { ...held, [key]: 0 } },
                now,
              ),
            "invalid",
          );
        }
        expect(getBudget(sql, teamId, now - 1).heldMicros).toBe(totalMicros);
        expect(settleBudget(sql, report, now)).toEqual({
          ...held,
          state: "settled",
        });
      });
      await evictDurableObject(workshop());
      await run((sql) => {
        const duplicate = { ...held, state: "settled", duplicate: true };
        expect(settleBudget(sql, report, now)).toEqual(duplicate);
        expect(holdBudget(sql, input, now)).toEqual(duplicate);
        expect(quoteBudget(sql, alias, now)).toEqual(duplicate);
        expect(getBudget(sql, teamId, now - 1)).toMatchObject({
          heldMicros: 0,
          spentMicros: totalMicros,
          spent: {
            openaiMicros: held.openaiMicros,
            anthropicMicros: held.anthropicMicros,
          },
        });
        expect(getBudget(sql, teamId, now)).toMatchObject({
          spentMicros: 0,
          heldMicros: 0,
        });
        if (level === "medium") {
          const upgrade = holdBudget(
            sql,
            { ...deep, rankedClips: 42 },
            now,
            config,
          );
          expect(upgrade).toMatchObject({
            protocol: 3,
            upgrade: true,
            summary: false,
            clips: 2,
            openaiMicros: 2 * pair,
            anthropicMicros: 0,
            totalMicros: cachedAttempt + 2 * pair,
          });
          expect(upgrade).not.toHaveProperty("screenWindows");
        }
      });
    },
  );

  it.each([
    ["omitted", {}],
    ["zero", { anthropicMicros: 0 }],
  ] as const)(
    "allows the legacy allocation to be %s mid-month without resetting the frozen balances",
    (_, change) =>
      run((sql) => {
        const { held, rates } = issuedHold(sql, "medium", "screening", 1_800);
        const current = { ...config, ...change, month: rates.month };
        const before = getBudget(sql, teamId, now - 1, rates);
        const fresh = holdBudget(sql, other, now - 1, current);
        expect(fresh).toMatchObject({
          protocol: 3,
          anthropicMicros: 0,
          summary: false,
        });
        const after = getBudget(sql, teamId, now - 1, current);
        expect(after.heldMicros).toBe(held.totalMicros + fresh.totalMicros);
        expect(after.remaining.openaiMicros).toBe(
          before.remaining.openaiMicros - fresh.openaiMicros,
        );
        expect(after.remaining.anthropicMicros).toBe(
          before.remaining.anthropicMicros,
        );
        settleBudget(sql, { ...job, actual: held, completed: true }, now - 1);
        expect(getBudget(sql, teamId, now - 1, current)).toMatchObject({
          spentMicros: held.totalMicros,
          heldMicros: fresh.totalMicros,
          remaining: after.remaining,
        });
        for (const key of [
          "openaiMicros",
          "downloads",
          "perDownloadMicros",
        ] as const)
          refuses(
            () =>
              getBudget(sql, teamId, now - 1, {
                ...current,
                [key]: current[key] + 1,
              }),
            "configuration",
          );
      }),
  );
});

describe("Full timeline reservations", () => {
  it("binds paid checks to the receipt even when the same totals fit several counts", async () => {
    const settle = { ...screened, completed: true, clips: 3, crossChecks: 1 };
    const actual = await run((sql) => {
      const held = holdBudget(sql, screened, now, config);
      const usage = { ...held, openaiMicros: 185_000 };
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
        protocol: 3,
        clips: 3,
        crossChecks: 1,
        summary: false,
        openaiMicros: usage.openaiMicros,
        anthropicMicros: 0,
        totalMicros: 278_000,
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

  it("reserves both OpenAI passes once per started batch on the game clock", () =>
    run((sql) => {
      for (const [screenWindows, batches] of [
        [1, 1],
        [4, 1],
        [5, 2],
        [450, 113],
        [1800, 450],
      ] as const) {
        const cost = batches * batch + 3 * pair;
        const q = quoteBudget(
          sql,
          { ...job, screenWindows, feeds: 2, downloads: 2, rankedClips: 3 },
          now,
          config,
        );
        expect(q).toMatchObject({
          state: "quoted",
          protocol: 3,
          screenWindows,
          clips: 3,
          summary: false,
          openaiMicros: cost,
          anthropicMicros: 0,
          processingMicros: 192_000,
          recordingMicros: 14_000,
          attemptMicros: 3_000,
          totalMicros: 209_000 + cost,
        });
      }
      expect(getBudget(sql, teamId, now).heldMicros).toBe(0);
    }));

  it("funds the higher ceilings without a summary, lowering only detailed reviews when short", () =>
    run((sql) => {
      for (const [level, clips] of [
        ["medium", 80],
        ["deep", 120],
        ["own", 384],
      ] as const) {
        const request = { ...screened, level, rankedClips: 500 };
        const rates = { ...config, openaiMicros: screening + pair * clips };
        const q = quoteBudget(sql, request, now, rates);
        expect(q).toMatchObject({
          protocol: 3,
          clips,
          summary: false,
          openaiMicros: rates.openaiMicros,
          anthropicMicros: 0,
          totalMicros: 93_000 + rates.openaiMicros,
        });
        const lower = {
          ...q,
          clips: clips - 1,
          openaiMicros: q.openaiMicros - pair,
          totalMicros: q.totalMicros - pair,
        };
        expect(
          quoteBudget(sql, request, now, {
            ...rates,
            openaiMicros: rates.openaiMicros - 1,
            anthropicMicros: 40_000_000,
          }),
        ).toEqual(lower);
        expect(
          quoteBudget(sql, { ...request, rankedClips: clips - 1 }, now, rates),
        ).toEqual(lower);
        const exact = { ...rates, fixedMicros: 80_000_000 - q.totalMicros };
        expect(quoteBudget(sql, request, now, exact)).toEqual(q);
        expect(
          quoteBudget(sql, request, now, {
            ...exact,
            subscriptionMicros: 1,
          }),
        ).toEqual(lower);
      }
    }));

  it("omits synthesis even when a new direct quote has no screening windows", () =>
    run((sql) => {
      const held = holdBudget(sql, job, now, config);
      expect(held).not.toHaveProperty("screenWindows");
      expect(held).toMatchObject({
        protocol: 3,
        clips: 80,
        openaiMicros: 80 * pair,
        anthropicMicros: 0,
        totalMicros: 93_000 + 80 * pair,
        summary: false,
      });
      expect(
        sql.exec("SELECT request FROM hone_budget_jobs").one().request,
      ).toBe(JSON.stringify({ ...job, rankedClips: 80, gamesRemaining: 1 }));
      expect(
        holdBudget(sql, { ...job, screenWindows: undefined }, now),
      ).toEqual({
        ...held,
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
        protocol: 3,
        summary: false,
        openaiMicros: pair,
        anthropicMicros: 0,
        totalMicros: cachedAttempt + pair,
      });
    }));

  it("preserves a legacy forecast for request replay without using it to ration either screening profile", () =>
    run((sql) => {
      for (const profile of ["balanced", "detailed"] as const) {
        const request = {
          ...screened,
          profile,
          jobId: profile,
          fixtureId: profile,
        };
        const quote = quoteBudget(sql, request, now, config);
        expect(quote.clips).toBe(80);
        const old = { ...request, gamesRemaining: 17 };
        const held = holdBudget(sql, old, now, config);
        expect(held).toEqual({ ...quote, state: "held" });
        expect(holdBudget(sql, old, now)).toEqual({ ...held, duplicate: true });
        refuses(
          () => holdBudget(sql, { ...old, gamesRemaining: 16 }, now),
          "conflict",
        );
      }
    }));

  it("requires both screeners and one full pair from available team and OpenAI credit", () =>
    run((sql) => {
      const request = { ...screened, gamesRemaining: 3 };
      const rates = {
        ...config,
        fixedMicros: 80_000_000 - perGame,
        openaiMicros: minimum.openaiMicros,
      };
      for (const short of [
        { openaiMicros: rates.openaiMicros - 1 },
        { fixedMicros: rates.fixedMicros + 1 },
        { openaiMicros: screening - 1 },
        {
          openaiMicros: screening + openaiPacket,
          anthropicMicros: 40_000_000,
        },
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
      expect(budget.availableMicros).toBe(0);
      expect(budget.scout).toStrictEqual({
        spentMicros: 0,
        heldMicros: perGame,
      });
      expect(budget.own).toStrictEqual({ spentMicros: 0, heldMicros: 0 });
      expect(budget.remaining).toMatchObject({
        openaiMicros: 0,
        anthropicMicros: 0,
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
  it.each(["own", "medium"] as const)(
    "makes one microdollar released by %s available to the other kind of film",
    (level) =>
      run((sql) => {
        const first = { ...screened, level, rankedClips: 7 };
        const second: BudgetRequest = {
          ...other,
          level: level === "own" ? "medium" : "own",
        };
        const firstCost = perGame + 6 * pair;
        const rates = {
          ...config,
          fixedMicros: 60_000_000,
          subscriptionMicros: 20_000_000 - firstCost - perGame + 1,
        };
        const held = holdBudget(sql, first, now, rates);
        expect(held).toMatchObject({ clips: 7, totalMicros: firstCost });
        const before = getBudget(sql, teamId, now, rates);
        expect(before.availableMicros).toBe(perGame - 1);
        refuses(() => holdBudget(sql, second, now, rates), "budget");
        expect(getBudget(sql, teamId, now, rates)).toEqual(before);
        const bill = settleBudget(
          sql,
          {
            ...first,
            completed: true,
            actual: { ...held, openaiMicros: held.openaiMicros - 1 },
          },
          now,
        );
        expect(bill.totalMicros).toBe(firstCost - 1);
        expect(getBudget(sql, teamId, now).availableMicros).toBe(perGame);
        expect(holdBudget(sql, second, now, rates)).toMatchObject({
          clips: 1,
          totalMicros: perGame,
        });
        const after = getBudget(sql, teamId, now, rates);
        expect(after).toMatchObject({
          availableMicros: 0,
          spentMicros: 80_000_000 - perGame,
          heldMicros: perGame,
          reserveMicros: 20_000_000,
        });
        const spent = { spentMicros: firstCost - 1, heldMicros: 0 };
        const pending = { spentMicros: 0, heldMicros: perGame };
        expect(after.own).toStrictEqual(level === "own" ? spent : pending);
        expect(after.scout).toStrictEqual(level === "own" ? pending : spent);
      }),
  );

  it("never reserves more than 40 cached extras when Medium returned fewer reviews", () =>
    run((sql) => {
      const held = holdBudget(sql, screened, now, config);
      settleBudget(
        sql,
        {
          ...job,
          completed: true,
          clips: 2,
          actual: { ...held, openaiMicros: screening + 2 * pair },
        },
        now,
      );
      for (const rankedClips of [42, 43, 120, undefined]) {
        const q = quoteBudget(sql, { ...deep, rankedClips }, now, config);
        expect(q).toMatchObject({
          protocol: 3,
          clips: 40,
          upgrade: true,
          summary: false,
          openaiMicros: 40 * pair,
          anthropicMicros: 0,
          totalMicros: cachedAttempt + 40 * pair,
        });
        expect(q).not.toHaveProperty("screenWindows");
      }
    }));

  it("admits only one competing team or scouting game on the last provider balance", async () => {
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
      openaiMicros: 73_222,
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
      refuses(
        () =>
          settleBudget(
            sql,
            {
              ...job,
              actual: { ...first, openaiMicros: first.openaiMicros - 1 },
            },
            now,
          ),
        "conflict",
      );
      for (const key of ["openaiMicros", "anthropicMicros"] as const) {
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
        openaiMicros: 283_121,
      };
      const report = { ...job, completed: true, actual, clips: 1 };
      const receipt = settleBudget(sql, report, now);
      expect(receipt).toMatchObject({
        protocol: 3,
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
        spent: { openaiMicros: 283_121, anthropicMicros: 0 },
        remaining: {
          openaiMicros: minimum.openaiMicros - 283_121,
          anthropicMicros: 0,
        },
      });
      expect(getBudget(sql, teamId, now)).toMatchObject({
        heldMicros: july.totalMicros,
        spentMicros: 0,
        remaining: {
          openaiMicros: config.openaiMicros - july.openaiMicros,
          anthropicMicros: 0,
        },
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
            actual: { ...held, openaiMicros: 185_000 },
          },
          now - 1,
        );
      });
      await evictDurableObject(workshop());
      await run((sql) => {
        const rates = {
          ...config,
          openaiMicros: pair,
          footageMinutes: 0,
        };
        const extra = { ...deep, rankedClips: clips + 1 };
        refuses(
          () => quoteBudget(sql, { ...deep, rankedClips: clips }, now, rates),
          "evidence",
        );
        refuses(
          () =>
            quoteBudget(sql, extra, now, {
              ...rates,
              openaiMicros: pair - 1,
              anthropicMicros: 40_000_000,
            }),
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
          protocol: 3,
          upgrade: true,
          summary: false,
          clips: 1,
          attemptMicros: cachedAttempt,
          openaiMicros: pair,
          anthropicMicros: 0,
          totalMicros: cachedAttempt + pair,
        });
        expect(getBudget(sql, teamId, now).heldMicros).toBe(
          cachedAttempt + pair,
        );
        const actual = { ...held, openaiMicros: openaiPacket };
        const report = { ...deep, completed: true, actual, crossChecks: 0 };
        refuses(
          () =>
            settleBudget(
              sql,
              {
                ...report,
                actual: {
                  ...actual,
                  openaiMicros: openaiPacket + 1,
                },
              },
              now,
            ),
          "invalid",
        );
        expect(settleBudget(sql, report, now)).toMatchObject({
          clips: 1,
          crossChecks: 0,
          totalMicros: cachedAttempt + openaiPacket,
          summary: false,
        });
        expect(getBudget(sql, teamId, now).remaining.openaiMicros).toBe(
          verificationPacket,
        );
      });
    },
  );
});
