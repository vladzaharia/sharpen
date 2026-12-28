import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import {
  BudgetError,
  type BudgetRequest,
  type BudgetUsage,
  budgetMonth,
  debitStaging,
  getBudget,
  holdBudget,
  initBodyBudget,
  initBudget,
  quoteBudget,
  recordBudgetUsage,
  settleBudget,
} from "../src/team/coaching/budget";
import {
  openaiPacket,
  priceBudget,
  verificationPacket,
} from "../src/team/coaching/budget-pricing";
import { checkedScreening } from "../src/team/coaching/screening";

const pair = openaiPacket + verificationPacket;
const workshop = (name = "hone-budget") =>
  (env as { WORKSHOPS: DurableObjectNamespace }).WORKSHOPS.getByName(name);
const run = <T>(fn: (sql: SqlStorage) => T, name?: string) =>
  runInDurableObject(workshop(name), (_, state) =>
    state.storage.transactionSync(() => {
      initBudget(state.storage.sql);
      initBodyBudget(state.storage.sql);
      return fn(state.storage.sql);
    }),
  );

const now = Date.parse("2030-01-01T08:00:00Z") / 1000;
const teamId = "team";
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
  it("holds an order of advice for its questions, not for clips", () => {
    const order: BudgetRequest = { ...job, level: "own", advice: true };
    expect(priceBudget(order, "2030-01")).toMatchObject({
      advice: true,
      clips: 96,
      openaiMicros: 6_624_000,
    });
    expect(priceBudget({ ...order, rankedClips: 40 }, "2030-01")).toMatchObject(
      { clips: 40, openaiMicros: 40 * pair },
    );
    expect(priceBudget(order, "2030-01")).not.toHaveProperty("screenWindows");
  });

  it("takes what an order of advice paid without an answer", () => {
    const quote = priceBudget(
      { ...job, level: "own", advice: true },
      "2030-01",
    );
    // 96 reads and 96 checks, none of which came back.
    const passedOver = {
      plays: 0,
      action: 0,
      wide: 0,
      lost: { action: 0, wide: 0, read: 192, check: 192 },
      micros: 192 * pair,
      heldMicros: 0,
    };
    const check = (over: object, openaiMicros: number) =>
      checkedScreening(
        { ...quote, state: "held" },
        3600,
        { reviewed: 0, clips: [], passedOver: over } as never,
        { openaiMicros, anthropicMicros: 0 },
        undefined,
      );
    expect(() => check(passedOver, quote.openaiMicros)).toThrow();
    const some = { ...passedOver, micros: 2 * pair, heldMicros: pair };
    expect(() => check(some, 2 * pair)).not.toThrow();
    for (const wrong of [
      { ...some, plays: 1 },
      { ...some, lost: { ...some.lost, read: 193 } },
    ])
      expect(() => check(wrong, 2 * pair)).toThrow();
    // The sum told holds all that was paid.
    expect(() => check(some, 2 * pair - 1)).toThrow();
  });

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
      refuses(() => holdBudget(sql, job, now), "configuration");
      expect(
        sql.exec("SELECT count(*) AS n FROM hone_budget_months").one().n,
      ).toBe(0);
      expect(
        sql.exec("SELECT count(*) AS n FROM hone_budget_jobs").one().n,
      ).toBe(0);
    }));

  it("opens one month for a team and keeps its hold on a retry", () =>
    run((sql) => {
      const receipt = holdBudget(sql, job, now, true);
      expect(receipt).toMatchObject({ state: "held" });
      expect(sql.exec("SELECT * FROM hone_budget_months").toArray()).toEqual([
        { team_id: teamId, month: "2030-01" },
      ]);
      expect(holdBudget(sql, job, now)).toEqual({
        ...receipt,
        duplicate: true,
      });
      expect(getBudget(sql, teamId, now)).toMatchObject({
        spentMicros: 0,
        heldMicros: receipt.totalMicros,
      });
    }));

  // Captured with the standard rates before the recording policy was removed.
  it("holds the same amounts for 25, 45 and 60 minutes of film", () =>
    run((sql) => {
      const held = [25, 45, 60].flatMap((minutes) =>
        (["medium", "deep", "own"] as const).map((level) => {
          const q = holdBudget(
            sql,
            {
              teamId,
              jobId: `${minutes}-${level}`,
              fixtureId: `${minutes}-${level}`,
              level,
              minutes,
              feeds: 1,
              downloads: Math.ceil(minutes / 30) + 1,
              screenWindows: Math.ceil((minutes * 60) / 8),
              profile: level === "medium" ? "balanced" : "detailed",
            },
            now,
            true,
          );
          expect(q).toMatchObject({
            processingMicros: 0,
            recordingMicros: 0,
            attemptMicros: 0,
            openaiMicros: q.totalMicros,
          });
          return [q.jobId, q.totalMicros, q.clips];
        }),
      );
      expect(held).toEqual([
        ["25-medium", 6_295_500, 80],
        ["25-deep", 9_690_000, 120],
        ["25-own", 27_906_000, 384],
        ["45-medium", 6_922_500, 80],
        ["45-deep", 10_830_000, 120],
        ["45-own", 29_046_000, 384],
        ["60-medium", 7_384_500, 80],
        ["60-deep", 11_670_000, 120],
        ["60-own", 29_886_000, 384],
      ]);
      expect(
        [1, 1_000_000_000, 8_589_934_592].map((bytes, i) =>
          debitStaging(
            sql,
            {
              teamId,
              requestId: `${i}`,
              id: `${i}`,
              level: "own",
              bytes,
            },
            now,
            true,
          ),
        ),
      ).toEqual([752, 50_100, 425_294]);
      expect(getBudget(sql, teamId, now).heldMicros).toBe(139_630_500);
    }, "hone-budget-amounts"));

  it("reserves every camera, recording block, attempt and both reviews without writing a quote", () =>
    run((sql) => {
      const estimate = quoteBudget(
        sql,
        { ...job, level: "own", feeds: 2, rankedClips: 7 },
        now,
        true,
      );
      expect(estimate).toMatchObject({
        state: "quoted",
        protocol: 3,
        footageMinutes: 120,
        downloads: 3,
        downloadMinutes: 90,
        processingMicros: 0,
        attemptMicros: 0,
        recordingMicros: 0,
        clips: 7,
        summary: false,
        openaiMicros: 7 * pair,
        anthropicMicros: 0,
        totalMicros: 7 * pair,
      });
      expect(getBudget(sql, teamId, now)).toMatchObject({
        heldMicros: 0,
        spentMicros: 0,
      });
      const held = holdBudget(
        sql,
        { ...job, level: "own", feeds: 2, rankedClips: 7 },
        now,
        true,
      );
      expect(held).toEqual({ ...estimate, state: "held" });
      expect(getBudget(sql, teamId, now)).toMatchObject({
        heldMicros: held.totalMicros,
        spentMicros: 0,
      });
    }));

  it("caps ranked decisions by requested scope and available evidence", () =>
    run((sql) => {
      const quote = (input: Partial<BudgetRequest>) =>
        quoteBudget(sql, { ...job, ...input }, now, true);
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
          totalMicros: clips * pair,
        });
        expect(quote({ level, rankedClips: 900 })).toEqual(full);
        for (const gamesRemaining of [1, 5, 20, 1_000_000])
          expect(quote({ level, gamesRemaining })).toEqual(full);
        expect(quote({ level, rankedClips: clips - 1 }).clips).toBe(clips - 1);
      }
      expect(
        quote({ level: "own", gamesRemaining: 10, feeds: 2 }),
      ).toMatchObject({
        clips: 384,
        totalMicros: 384 * pair,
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
    const results = await Promise.all(
      [job, other, team].map((request) =>
        run((sql) => holdBudget(sql, request, now, true)),
      ),
    );
    expect(results.map((r) => r.clips)).toEqual([80, 80, 384]);
    await run((sql) => {
      const own = 384 * pair;
      const scout = 2 * (80 * pair);
      expect(getBudget(sql, teamId, now)).toMatchObject({
        spentMicros: 0,
        heldMicros: own + scout,
        own: { heldMicros: own, spentMicros: 0 },
        scout: { heldMicros: scout, spentMicros: 0 },
      });
      const otherTeam = { ...job, teamId: "second-team" };
      expect(holdBudget(sql, otherTeam, now, true).clips).toBe(80);
      refuses(
        () => settleBudget(sql, { ...job, teamId: "missing" }, now),
        "missing",
      );
    });
    await run(
      (sql) => expect(holdBudget(sql, job, now, true).duplicate).toBe(false),
      "separate-server",
    );
  });

  it("meters both types of film independently and rejects charges for a retired provider", () =>
    run((sql) => {
      const first = holdBudget(
        sql,
        { ...job, level: "own", rankedClips: 2 },
        now,
        true,
      );
      expect(first).toMatchObject({
        protocol: 3,
        clips: 2,
        summary: false,
        openaiMicros: 2 * pair,
        anthropicMicros: 0,
      });
      expect(holdBudget(sql, other, now, true)).toMatchObject({
        clips: 80,
        openaiMicros: 80 * pair,
        anthropicMicros: 0,
      });
      const next = { ...job, jobId: "next", fixtureId: "third" };
      expect(quoteBudget(sql, next, now, true)).toMatchObject({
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
      expect(getBudget(sql, teamId, now)).toMatchObject({
        spent: { openaiMicros: pair - 1, anthropicMicros: 0 },
        held: { openaiMicros: 80 * pair, anthropicMicros: 0 },
      });
      expect(quoteBudget(sql, next, now, true)).toMatchObject({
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
      initBodyBudget(sql);
      expect(() =>
        state.storage.transactionSync(() => {
          holdBudget(sql, job, now, true);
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
        run((sql) => holdBudget(sql, request, now, true)),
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
            true,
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
      expect(holdBudget(sql, job, now, true)).toMatchObject({
        state: "settled",
        duplicate: true,
      });
      refuses(
        () =>
          settleBudget(sql, { teamId, jobId: held.jobId, actual: unused }, now),
        "conflict",
      );
      expect(getBudget(sql, teamId, now).spentMicros).toBe(held.totalMicros);
    });
  });

  it("never turns a duplicate delivery into a new attempt after the original job fails", () =>
    run((sql) => {
      const reverse = { ...job, jobId: "reverse" };
      holdBudget(sql, job, now, true);
      expect(holdBudget(sql, reverse, now, true)).toMatchObject({
        jobId: job.jobId,
        duplicate: true,
      });
      refuses(
        () => settleBudget(sql, { ...reverse, actual: unused }, now),
        "missing",
      );
      settleBudget(sql, { ...job, actual: unused }, now);
      expect(holdBudget(sql, reverse, now, true)).toMatchObject({
        jobId: job.jobId,
        duplicate: true,
        state: "settled",
      });
      refuses(
        () => holdBudget(sql, { ...reverse, fixtureId: "other" }, now, true),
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
      const hold = holdBudget(sql, job, then, true);
      expect(holdBudget(sql, job, now, true)).toEqual({
        ...hold,
        duplicate: true,
      });
      const next = holdBudget(sql, other, now, true);
      expect(settleBudget(sql, { ...job, actual: unused }, now).month).toBe(
        "2029-12",
      );
      expect(getBudget(sql, teamId, then)).toMatchObject({
        heldMicros: 0,
        spentMicros: 0,
      });
      expect(getBudget(sql, teamId, now)).toMatchObject({
        heldMicros: next.totalMicros,
        spentMicros: 0,
      });
    }));

  it("only upgrades the unreviewed ranked clips without charging for a second pass", () =>
    run((sql) => {
      const deep = {
        ...job,
        jobId: "upgrade",
        level: "deep" as const,
        minutes: 0,
        feeds: 0,
        downloads: 0,
      };
      refuses(() => holdBudget(sql, deep, now, true), "invalid");
      const first = holdBudget(sql, job, now, true);
      refuses(() => holdBudget(sql, deep, now, true), "pending");
      settleBudget(sql, { ...job, completed: true }, now);
      refuses(
        () => holdBudget(sql, { ...deep, rankedClips: 80 }, now, true),
        "evidence",
      );
      const delta = holdBudget(sql, deep, now, true);
      expect(
        quoteBudget(sql, { ...job, jobId: "cached" }, now, true),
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
        totalMicros: 40 * pair,
      });
      expect(holdBudget(sql, { ...deep, jobId: "reverse" }, now, true)).toEqual(
        { ...delta, duplicate: true },
      );
      refuses(
        () => settleBudget(sql, { ...deep, completed: true, clips: 0 }, now),
        "evidence",
      );
      settleBudget(sql, { ...deep, completed: true }, now);
      expect(
        holdBudget(sql, { ...job, jobId: "older" }, now, true),
      ).toMatchObject({ duplicate: true, state: "settled", level: "deep" });
      expect(getBudget(sql, teamId, now)).toMatchObject({
        heldMicros: 0,
        spentMicros: first.totalMicros + delta.totalMicros,
        spent: { downloads: 3, footageMinutes: 60 },
      });
    }));

  it("settles a stored hold that paid for recordings and compute", () =>
    run((sql) => {
      const fresh = holdBudget(sql, job, now, true);
      // A row from before holds covered OpenAI alone.
      const old = {
        processingMicros: 413_390,
        attemptMicros: 112_500,
        recordingMicros: 130_000,
      };
      const hold = {
        ...fresh,
        ...old,
        totalMicros: fresh.totalMicros + 655_890,
      };
      const { state: _state, duplicate: _duplicate, ...stored } = hold;
      sql.exec(
        "UPDATE hone_budget_jobs SET held=? WHERE team_id=? AND job_id=?",
        JSON.stringify(stored),
        teamId,
        job.jobId,
      );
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
      expect(getBudget(sql, teamId, now)).toMatchObject({
        spentMicros: 220_000,
        heldMicros: 0,
        spent: { recordingMicros: 110_000, processingMicros: 60_000 },
      });
      expect(holdBudget(sql, job, now).duplicate).toBe(true);
    }));
});

describe("Hone+ meter reconciliation", () => {
  it("blocks unknown debits and cannot release confirmed costs on cancellation after eviction", async () => {
    const paid = {
      ...unused,
      openaiMicros: 10_000,
      downloads: 1,
      downloadMinutes: 30,
    };
    const held = await run((sql) => {
      refuses(
        () => recordBudgetUsage(sql, { ...job, actual: paid }, now),
        "missing",
      );
      const h = holdBudget(sql, job, now, true);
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
              actual: {
                ...paid,
                openaiMicros: 9_999,
                downloads: 2,
                downloadMinutes: 60,
              },
            },
            now,
          ),
        "conflict",
      );
      expect(holdBudget(sql, { ...job, jobId: "later" }, now, true)).toEqual({
        ...held,
        duplicate: true,
      });
      expect(getBudget(sql, teamId, now).heldMicros).toBe(held.totalMicros);
      const final = { ...paid, openaiMicros: 15_000 };
      const bill = settleBudget(
        sql,
        { ...job, actual: final, completed: false },
        now,
      );
      expect(bill).toMatchObject({ totalMicros: 15_000, summary: false });
      expect(getBudget(sql, teamId, now)).toMatchObject({
        heldMicros: 0,
        spentMicros: 15_000,
      });
      refuses(
        () => recordBudgetUsage(sql, { ...job, actual: final }, now),
        "conflict",
      );
    });
  });

  it("applies every independent bound before returning money or raising a clip limit", () =>
    run((sql) => {
      const held = holdBudget(sql, job, now, true);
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
        totalMicros: 110_000,
      });
      const deeper = holdBudget(
        sql,
        { ...job, jobId: "deep", level: "deep", rankedClips: 13 },
        now,
        true,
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
          () => holdBudget(sql, { ...job, ...invalid }, now, true),
          "invalid",
        );
      refuses(() => holdBudget(sql, job, now * 1000, true), "invalid");
      expect(getBudget(sql, teamId, now).heldMicros).toBe(0);
    }));
});
