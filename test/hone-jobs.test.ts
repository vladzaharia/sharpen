import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { creditBalance, creditStatement } from "../src/credits/ledger";
import { platformCredits } from "../src/credits/report";
import { InputError } from "../src/errors";
import { admit, blocks } from "../src/team/coaching/admission";
import {
  type BudgetConfig,
  type BudgetQuote,
  debitStaging,
  getBudget,
  quoteBudget,
} from "../src/team/coaching/budget";
import {
  emptyUsage,
  likelyRinkFilmMinutes,
  openaiPacket,
  rinkFilmMinutes,
  screenRates,
  totalCost,
  verificationPacket,
} from "../src/team/coaching/budget-pricing";
import { clipLocation, evidence } from "../src/team/coaching/evidence";
import { type FilmProfile, filmLimits } from "../src/team/coaching/film-limits";
import { forgetFilm } from "../src/team/coaching/forget";
import {
  commitReceipt,
  jobs,
  lifecycle,
  reservedWake,
  sources,
  type Update,
  videoJobs,
  videoOptions,
  withdraw,
} from "../src/team/coaching/jobs";
import {
  allowances,
  cachePath,
  clipPath,
  filmRates,
  type Runtime,
  stillsPath,
  uploadPath,
} from "../src/team/coaching/resources";
import { envelope } from "../src/team/coaching/runner";
import { challenge } from "../src/team/coaching/service";
import { acceptPart, receivedPart } from "../src/team/coaching/uploads";
import type {
  AnalysisResult,
  Read,
  RunRequest,
  ScreenReceipt,
  VideoFeed,
} from "../src/team/coaching/video-api";
import type { CoachingActor } from "../src/team/coaching/view";
import {
  cancelGame,
  deleteGame,
  editGame,
  removeTeamGames,
  type Who,
} from "../src/team/games";
import { runGameMerged } from "../src/team/league/game-merged";
import { teamModule } from "../src/team/module";
import { guildId, userId, workshop } from "./helpers";
import { outbound } from "./setup";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

const now = Date.parse("2030-01-20T12:00:00-08:00") / 1000;
const startsAt = Date.parse("2030-01-18T16:20:00-08:00") / 1000;
const endsAt = startsAt + 1200;
const captain: CoachingActor = {
  guildId,
  userId,
  teamId: "t",
  now,
  staff: true,
  admin: false,
  review: false,
};
const rates: BudgetConfig & { guildId: string } = {
  guildId,
  teamId: "t",
  month: "2030-01",
  verified: true,
  fixedMicros: 0,
  subscriptionMicros: 0,
  perGameMicros: 10_000,
  perDownloadMicros: 2_000,
  perFeedHourMicros: 400_000,
  perIngestMicros: 5_000,
  perAttemptMicros: 75_000,
  footageMinutes: 240,
  downloads: 2,
  downloadMinutes: 60,
};
const runtime: Runtime = {
  HONE_VIDEO_POLICY: JSON.stringify([rates, { ...rates, teamId: "u" }]),
  HONE_PROCESSING: "on",
  HONE_LIVEBARN_EMAIL: "test-only@example.invalid",
  HONE_LIVEBARN_PASSWORD: "test-only-password",
  HONE_OPENAI_API_KEY: "test-only",
};
const pair = openaiPacket + verificationPacket;
// Independent expectations for 150 eight-second windows in 38 batches.
const prices = {
  balanced: { action: 15_000, wide: 1_500 },
  detailed: { action: 15_000, wide: 15_000 },
};
const fullScreen = (profile: FilmProfile) =>
  38 * (prices[profile].action + prices[profile].wide);
const clubs = [
  { id: JSON.stringify(["club", "a"]), name: "North" },
  { id: JSON.stringify(["club", "b"]), name: "South" },
];
const fixture = { home: "North", away: "South", startsAt, minutes: 20 };
const colors = {
  home: { primary: "#112233", secondary: "#ddeeff" },
  away: { primary: "#ccddee", secondary: "#332211" },
};
const skater = { personId: "t-a", number: 17, goalie: false };
const recording = { venue: "Arena", surface: "East", view: "auto" } as const;
let serial = 0;
const requestId = () =>
  `10000000-0000-4000-8000-${String(++serial).padStart(12, "0")}`;
function own(): RunRequest {
  return {
    id: requestId(),
    gameId: "game",
    level: "own",
    feeds: [],
    recording,
    assignment: { expectedSide: "home", colors, numbers: [skater] },
  };
}
function scout(level: "medium" | "deep" = "medium"): RunRequest {
  return {
    id: requestId(),
    level,
    fixture,
    feeds: [],
    recording,
    assignment: { expectedSide: "home", colors, numbers: [] },
  };
}

const reviews = [
  ["medium", "balanced", 48],
  ["deep", "detailed", 120],
  ["game", "detailed", 384],
  ["playoff", "detailed", 384],
  ["scrimmage", "detailed", 96],
  ["practice", "balanced", 144],
  ["skills", "detailed", 60],
] as const;
type Review = (typeof reviews)[number][0];
function review(sql: SqlStorage, type: Review) {
  if (type === "medium" || type === "deep") return scout(type);
  const request = own();
  const kind = type === "skills" ? "practice" : type;
  sql.exec("UPDATE games SET kind=? WHERE id='game'", kind);
  if (kind === "practice" || kind === "scrimmage")
    request.assignment = {
      expectedSide: "home",
      numbers: [{ ...skater, color: 9 }],
    };
  if (type === "skills") request.skills = true;
  return request;
}

// Each caller gets a separate transaction. A thrown refusal must roll back even
// when the test goes on to inspect the ledger or submit a corrected request.
function harness(storage: DurableObjectStorage, policy = runtime) {
  const { sql } = storage;
  const tx = <T>(fn: () => T) => storage.transactionSync(fn);
  const estimate = (r: RunRequest, a = captain, env = policy) =>
    tx(() => admit(sql, a, env, r, clubs, false));
  const commit = (r: RunRequest, ceiling: number, a = captain, env = policy) =>
    tx(() => admit(sql, a, env, r, clubs, true, ceiling));
  const reserve = (r: RunRequest, a = captain) =>
    commit(r, estimate(r, a).quote.totalMicros, a);
  const update = (id: string, action: Update, enabled = true, at = now) =>
    tx(() =>
      lifecycle(sql, { id, guildId, teamId: "t" }, policy, at, enabled, action),
    );
  const begin = (id: string) => {
    const { dispatch } = update(id, { action: "begin" });
    if (!dispatch) throw new Error("Expected a running job");
    return dispatch;
  };
  const budget = (team = "t") =>
    getBudget(sql, team, now, filmRates(policy, guildId, team, now));
  const view = (team = "t") => evidence(sql, team, now, "t-a", true);
  return {
    storage,
    sql,
    tx,
    estimate,
    commit,
    reserve,
    update,
    begin,
    budget,
    view,
  };
}
const run = <T>(fn: (h: ReturnType<typeof harness>) => T) =>
  runInDurableObject(workshop(), (_, state) => fn(harness(state.storage)));

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
beforeEach(async () => {
  serial = 0;
  await run(({ sql, tx }) =>
    tx(() => {
      seedTeam(sql, "t");
      seedTeam(sql, "u");
      seedGame(sql, "t", "game", 1, { a: [1, 0] });
      sql.exec(
        "UPDATE games SET home=1,starts_at=?,ends_at=? WHERE id='game'",
        startsAt,
        endsAt,
      );
      sql.exec(
        "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES ('t',1,1),('u',1,1)",
      );
    }),
  );
});
afterEach(() => {
  expect(outbound).not.toHaveBeenCalled();
});

function upload(sql: SqlStorage, completed = true): VideoFeed {
  const id = requestId();
  sql.exec(
    `INSERT INTO hone_uploads(id,team_id,owner,created,bytes,upload,parts,completed)
    VALUES (?,'t',?,?,4096,?,'[]',?)`,
    id,
    userId,
    now,
    completed ? null : "multipart",
    completed ? now : null,
  );
  return { id, angle: "rink", offset: 10, seconds: 61 };
}

function report(
  q: BudgetQuote,
  at = 599.75,
  reviewed = q.level === "medium" ? q.clips : 1,
): AnalysisResult {
  const ownGame = q.level === "own";
  const read: Read = {
    side: "home",
    metric: ownGame ? "touch" : "scout0",
    at,
    observed: true,
    confidence: 0.98,
    sideConfidence: 0.99,
    ...(ownGame && { number: 17, numberConfidence: 0.98 }),
  };
  const reads = ownGame
    ? [read]
    : [read, { ...read, side: "away" as const, metric: "scout2" as const }];
  // One short game on a single clock, 38 batches per pass. Detailed
  // reviews include abstentions, so only one of them needs a retained clip.
  const screening: ScreenReceipt | undefined =
    q.screenWindows === undefined
      ? undefined
      : {
          windows: 150,
          frames: 1200,
          reviewedFrames: reviewed * 5,
          reviewedSeconds: Math.min(reviewed * 11, 1200),
          audited: 0,
          openaiMicros: 38_000,
          wideMicros: 22_800,
        };
  return {
    coverage: {
      complete: false,
      mode: "full",
      seconds: 1200,
      sampledFrames: 6000,
      intervals: [{ start: 0, end: 1200 }],
    },
    reviewed,
    verificationMicros: reviewed * 1_200,
    ...(screening && { screening }),
    usage: {
      processingMicros: q.processingMicros,
      recordingMicros: q.recordingMicros,
      attemptMicros: q.attemptMicros,
      downloads: q.downloads,
      downloadMinutes: q.downloadMinutes,
      footageMinutes: q.footageMinutes,
      openaiMicros: (screening?.openaiMicros ?? 0) + reviewed * 13_200,
      anthropicMicros: 0,
    },
    clips: reviewed
      ? [
          {
            id: q.level,
            angle: "rink",
            start: at - 6,
            end: at + 5,
            at: at + 0.25,
            score: 92,
            reads,
          },
        ]
      : [],
  };
}
function complete(q: BudgetQuote, at?: number, reviewed?: number) {
  return {
    action: "complete" as const,
    result: report(q, at, reviewed),
    cache: q.level === "medium",
  };
}

function screen(result: AnalysisResult) {
  if (!result.screening) throw new Error("Expected a screening receipt");
  return result.screening;
}

// Both detail passes are included in the one OpenAI meter. Keep the
// other pass fixed when testing a boundary, even with spare room in a hold.
function detail(
  result: AnalysisResult,
  primary: number,
  verificationMicros: number,
) {
  return {
    verificationMicros,
    usage: {
      ...result.usage,
      openaiMicros:
        (result.screening?.openaiMicros ?? 0) + primary + verificationMicros,
    },
  };
}

describe("Hone+ video admission", () => {
  it("reports confirmed costs within a running hold once, then replaces them with the final receipt", () =>
    run(({ sql, reserve, begin, update }) => {
      const { teamId } = captain;
      const report = () => platformCredits(sql, now, { teamId }).report;
      const q = reserve(own()).quote;
      begin(q.jobId);
      const held = report()?.costs;
      expect(held).toMatchObject({ total: 0, held: q.totalMicros });
      const usage = { ...emptyUsage(), openaiMicros: 1234 };
      update(q.jobId, { action: "meter", usage });
      const pending = report();
      expect(pending?.costs).toMatchObject({
        total: 1234,
        openai: 1234,
        held: q.totalMicros - 1234,
        priced: true,
      });
      expect(pending?.entries[0]).toMatchObject({
        state: "reserved",
        cost: 1234,
        held: q.totalMicros - 1234,
      });
      const done = complete(q);
      expect(update(q.jobId, done).state).toBe("complete");
      const final = report();
      const cost = totalCost(done.result.usage);
      expect(final?.costs).toMatchObject({ total: cost, held: 0 });
      expect(final?.entries[0]).toMatchObject({
        state: "used",
        cost,
        held: null,
      });
    }));
  it("holds once, charges completed analysis once and does not refund a later withdrawal", async () => {
    const team = { teamId: captain.teamId, userId: null };
    const r = own();
    const q = await run(({ sql, reserve, begin }) => {
      const review = reserve(r);
      expect(review.charge).toMatchObject({
        ...team,
        amount: 15,
        feature: "game",
      });
      expect(reserve(own()).quote.duplicate).toBe(true);
      expect(creditBalance(sql, team, now)).toMatchObject({
        reserved: 15,
        used: 0,
        available: 285,
      });
      expect(creditBalance(sql, captain, now).available).toBe(30);
      begin(r.id);
      return review.quote;
    });
    await evictDurableObject(workshop());
    await run(({ sql, tx, update }) => {
      const done = complete(q);
      expect(update(r.id, done).state).toBe("complete");
      expect(update(r.id, done).state).toBe("complete");
      expect(creditBalance(sql, team, now)).toMatchObject({
        reserved: 0,
        used: 15,
        available: 285,
      });
      tx(() => withdraw(sql, captain, r.id));
      expect(creditStatement(sql, team, now).entries).toMatchObject([
        { state: "used", amount: 15 },
      ]);
    });
  });

  it("charges the reviewed share once when time ended early and says so", () =>
    run(({ sql, reserve, begin, update }) => {
      const team = { teamId: captain.teamId, userId: null };
      const q = reserve(own()).quote;
      begin(q.jobId);
      const part = complete(q, undefined, 100);
      part.result.offered = 384;
      // The second the search's time ran out at, kept for the job's summary.
      Object.assign(part.result.coverage, { cut: 900 });
      for (const offered of [100, 385])
        expect(() =>
          update(q.jobId, { ...part, result: { ...part.result, offered } }),
        ).toThrow();
      expect(creditBalance(sql, team, now).reserved).toBe(15);
      for (let i = 0; i < 2; i++)
        expect(update(q.jobId, part).state).toBe("complete");
      expect(videoJobs(sql, "t")).toMatchObject([
        {
          state: "complete",
          partial: true,
          coverage: { offered: 384, cut: 900 },
        },
      ]);
      // 100 of 384 plays for 15 credits.
      expect(creditBalance(sql, team, now)).toMatchObject({
        reserved: 0,
        used: 3,
        available: 297,
      });
    }));

  it.each([Number.NaN, 1e9, -1801, "900", null, [900], { at: 900 }])(
    "leaves out a crooked end of the film and keeps the review: %j",
    (cut) =>
      run(({ sql, reserve, begin, update }) => {
        const q = reserve(own()).quote;
        begin(q.jobId);
        const done = complete(q);
        Object.assign(done.result.coverage, { cut });
        expect(update(q.jobId, done).state).toBe("complete");
        const [job] = videoJobs(sql, "t");
        expect(job).toMatchObject({ state: "complete" });
        expect(job?.coverage).not.toHaveProperty("cut");
      }),
  );

  it("shows a job as waiting only while it waits", () =>
    run(({ sql, reserve, begin, update }) => {
      const { jobId } = reserve(own()).quote;
      begin(jobId);
      expect(videoJobs(sql, "t")[0]).not.toHaveProperty("waiting");
      update(jobId, { action: "wait", waiting: true });
      expect(videoJobs(sql, "t")[0]).toMatchObject({
        state: "running",
        waiting: true,
      });
      expect(begin(jobId).request).not.toHaveProperty("waiting");
      update(jobId, { action: "wait", waiting: false });
      expect(videoJobs(sql, "t")[0]).not.toHaveProperty("waiting");
    }));

  it("returns the full amount for a failed review while retaining real provider costs", () =>
    run(({ sql, reserve, begin, update, budget }) => {
      const q = reserve(own()).quote;
      begin(q.jobId);
      const usage = { ...emptyUsage(), attemptMicros: q.attemptMicros };
      expect(
        update(q.jobId, { action: "failed", uncertain: false, usage }).state,
      ).toBe("failed");
      const team = { teamId: captain.teamId, userId: null };
      expect(creditBalance(sql, team, now)).toMatchObject({
        available: 300,
        used: 0,
        reserved: 0,
      });
      expect(creditStatement(sql, team, now).entries).toMatchObject([
        { state: "released", amount: 15 },
      ]);
      expect(budget().spentMicros).toBe(q.attemptMicros);
    }));

  it("rolls back invalid analysis once and preserves separately confirmed team playback", () =>
    run(({ storage, sql, reserve, begin, budget }) => {
      const r = own();
      reserve(r);
      const job = begin(r.id);
      const ticket = { id: r.id, guildId, teamId: "t" };
      const report = complete(job.quote);
      const receipt = { ...report, replay: { parts: 4, mapped: true } };
      receipt.result.coverage.seconds = -1;
      for (let i = 0; i < 2; i++) {
        expect(
          commitReceipt(storage, ticket, runtime, now, true, receipt),
        ).toEqual({ state: "failed", archived: true });
        expect(
          sql.exec("SELECT * FROM hone_clips WHERE job=?", job.id).toArray(),
        ).toEqual([]);
        expect(budget().heldMicros).toBe(0);
      }
    }));
  it("delivers previously produced media at rollover without authorizing new provider work", () =>
    run(({ reserve, begin, update }) => {
      const r = own();
      reserve(r);
      const j = begin(r.id);
      const late = Date.parse("2030-02-01T00:00:00-08:00") / 1000;
      expect(update(r.id, { action: "check" }, true, late).allowed).toBe(false);
      expect(
        update(r.id, { action: "check", delivery: true }, true, late).allowed,
      ).toBe(true);
      expect(
        update(r.id, { action: "check", delivery: true }, false, late).allowed,
      ).toBe(false);
      expect(update(r.id, complete(j.quote), true, late).state).toBe(
        "complete",
      );
    }));
  it("repeats cleanup of dropped private sources after a jersey correction during delivery", () =>
    run(({ sql, reserve, begin, update }) => {
      const r = own();
      reserve(r);
      const j = begin(r.id);
      sql.exec("UPDATE hone_numbers SET disputed=1 WHERE job=?", j.id);
      const receipt = complete(j.quote);
      for (let i = 0; i < 2; i++) {
        expect(update(j.id, receipt)).toEqual({
          state: "complete",
          discard: ["own"],
        });
        expect(
          sql.exec("SELECT * FROM hone_clips WHERE job=?", j.id).toArray(),
        ).toEqual([]);
      }
    }));
  it("offers only the active team’s saved kits and the known fixture side before confirmation", () =>
    run(({ sql, estimate }) => {
      const options = () => videoOptions(sql, captain, runtime);
      const jerseys = JSON.stringify({
        jerseyColors: colors,
        loginJersey: "app",
      });
      sql.exec("UPDATE teams SET jerseys=? WHERE id='u'", jerseys);
      expect(options()).not.toHaveProperty("colors");
      sql.exec("UPDATE teams SET jerseys=? WHERE id='t'", jerseys);
      expect(options()).toMatchObject({
        colors,
        games: [{ id: "game", side: "home" }],
      });
      sql.exec("UPDATE games SET home=0 WHERE id='game'");
      expect(options().games[0]?.side).toBe("away");
      expect(() => estimate(own())).toThrow(/home or away/);
      sql.exec("UPDATE games SET home=NULL WHERE id='game'");
      expect(options().games[0]).not.toHaveProperty("side");
      sql.exec("UPDATE games SET kind='scrimmage',home=1 WHERE id='game'");
      expect(options().games[0]).not.toHaveProperty("side");
      expect(() =>
        videoOptions(sql, { ...captain, staff: false }, runtime),
      ).toThrow(InputError);
    }));
  it("checks the server, team, opt-in and caller before promising media", () =>
    run(({ sql, commit, budget }) => {
      const deny = (a = captain) =>
        expect(() => commit(own(), Number.MAX_SAFE_INTEGER, a)).toThrow(
          InputError,
        );
      for (const patch of [{ staff: false }, { admin: true }, { review: true }])
        deny({ ...captain, ...patch });
      sql.exec("UPDATE team_hone SET plus_enabled=0 WHERE team_id='t'");
      deny();
      sql.exec(
        "UPDATE team_hone SET plus_enabled=1,enabled=0 WHERE team_id='t'",
      );
      deny();
      sql.exec("UPDATE team_hone SET enabled=1 WHERE team_id='t'");
      sql.exec("INSERT INTO server_hone(id,enabled) VALUES(1,0)");
      deny();
      expect(allowances(sql, captain, runtime)).toMatchObject({
        enabled: false,
        upload: false,
        livebarn: false,
      });
      expect(budget().heldMicros).toBe(0);
      expect(jobs(sql, "t")).toEqual([]);
    }));

  it("requires the processor and key, with optional rates scoped to the exact server, team and month", () =>
    run(({ sql, estimate, commit }) => {
      const policy = (...rules: unknown[]) => ({
        ...runtime,
        HONE_VIDEO_POLICY: JSON.stringify(rules),
      });
      const invalid: Runtime[] = [
        { ...runtime, HONE_PROCESSING: "off" },
        { ...runtime, HONE_OPENAI_API_KEY: "" },
        { ...runtime, HONE_VIDEO_POLICY: "{" },
        policy(rates, rates),
        policy({ ...rates, verified: false }),
      ];
      for (const env of invalid) {
        expect(filmRates(env, guildId, "t", now)).toBeUndefined();
        expect(allowances(sql, captain, env)).toMatchObject({
          enabled: false,
          upload: false,
          livebarn: false,
        });
        expect(() => estimate(own(), captain, env)).toThrow(InputError);
        expect(() =>
          commit(own(), Number.MAX_SAFE_INTEGER, captain, env),
        ).toThrow(InputError);
      }
      for (const env of [
        { ...runtime, HONE_VIDEO_POLICY: "" },
        policy(),
        policy({ ...rates, guildId: "other" }),
        policy({ ...rates, teamId: "u" }),
        policy({ ...rates, month: "2029-12" }),
      ]) {
        expect(allowances(sql, captain, env)).toMatchObject({
          enabled: true,
          upload: true,
          livebarn: true,
          budget: { remaining: null },
        });
        expect(estimate(own(), captain, env).quote).toMatchObject({
          providerMetered: true,
          clips: 384,
          downloads: 2,
          openaiMicros: fullScreen("detailed") + 384 * pair,
        });
      }
      const noRecording = {
        ...runtime,
        HONE_VIDEO_POLICY: "",
        HONE_LIVEBARN_EMAIL: "",
        HONE_LIVEBARN_PASSWORD: "",
      };
      expect(allowances(sql, captain, noRecording)).toMatchObject({
        enabled: true,
        upload: true,
        livebarn: false,
      });
      expect(() => estimate(own(), captain, noRecording)).toThrow(InputError);
      expect(sql.exec("SELECT * FROM hone_budget_months").toArray()).toEqual(
        [],
      );
    }));

  it.each([
    ["Sno-King Kirkland", "Sno-King Kirkland", "Kirkland Ice", true],
    ["KCI", "Kraken Community Iceplex", "Rink 2", true],
    ["Sno-King Kirkland", "Sno-King Renton", "Large Ice", false],
    ["Sno-King Kirkland", "Arena", "East", false],
    [
      "Everett, Community Rink",
      "Angel Of The Winds Arena",
      "Community Rink",
      true,
    ],
    ["Somewhere Else", "Sno-King Renton", "Large Ice", true],
    ["Everett Main Arena", "Arena", "East", true],
  ])(
    "holds a game at %s to a recording from %s, %s",
    (rink, venue, surface, taken) =>
      run(({ sql, estimate }) => {
        sql.exec("UPDATE games SET rink=? WHERE id='game'", rink);
        const ask = () =>
          estimate({
            ...own(),
            recording: { venue, surface, view: "pano" },
          });
        if (taken) expect(ask().quote.totalMicros).toBeGreaterThan(0);
        else expect(ask).toThrow("Choose the rink on the schedule.");
      }),
  );

  it("takes a scouting recording from any rink", () =>
    run(({ sql, estimate }) => {
      sql.exec("UPDATE games SET rink='Sno-King Kirkland' WHERE id='game'");
      expect(estimate(scout()).quote.totalMicros).toBeGreaterThan(0);
    }));

  it("quotes 4:20–4:40 Pacific as two blocks and rolls back an exceeded ceiling with its hold", () =>
    run(({ sql, estimate, commit, budget }) => {
      const request = own();
      expect(blocks(startsAt, startsAt + 4200)).toBe(3);
      expect(blocks(startsAt, startsAt + 4260)).toBe(4);
      expect(blocks(startsAt + 600, startsAt + 4200)).toBe(2);
      const { quote, dispatch } = estimate(request);
      expect(dispatch).toBeUndefined();
      expect(quote).toMatchObject({
        state: "quoted",
        protocol: 3,
        profile: "detailed",
        clips: 384,
        openaiMicros: fullScreen("detailed") + 384 * pair,
        anthropicMicros: 0,
        summary: false,
        downloads: 2,
        downloadMinutes: 60,
        footageMinutes: 20,
        recordingMicros: 14_000,
      });
      expect(budget().heldMicros).toBe(0);
      expect(() => commit(request, quote.totalMicros - 1)).toThrow(
        /availability changed/i,
      );
      for (const table of [
        "hone_jobs",
        "hone_budget_jobs",
        "hone_budget_months",
        "hone_numbers",
      ])
        expect(sql.exec(`SELECT * FROM ${table}`).toArray()).toEqual([]);
      expect(commit(request, quote.totalMicros).quote).toEqual({
        ...quote,
        state: "held",
      });
      expect(budget()).toMatchObject({
        heldMicros: quote.totalMicros,
        own: { heldMicros: quote.totalMicros },
        scout: { heldMicros: 0 },
      });
      expect(reservedWake(sql)).toEqual([(now + 60) * 1000]);
    }));

  // Room in the month for several films of the whole rink.
  const wide = { footageMinutes: 600, downloads: 10, downloadMinutes: 300 };
  const longFilms = {
    ...runtime,
    HONE_VIDEO_POLICY: JSON.stringify([{ ...rates, ...wide }]),
  };
  it("accepts the whole rink up to its limit and refuses more before anything is held", () =>
    run(({ storage }) => {
      const { sql, estimate, commit, budget } = harness(storage, longFilms);
      const last = (minutes: number) =>
        sql.exec(
          "UPDATE games SET starts_at=ends_at-? WHERE id='game'",
          minutes * 60,
        );
      // A person is told where the film may not finish.
      for (const [minutes, tight] of [
        [likelyRinkFilmMinutes, false],
        [likelyRinkFilmMinutes + 1, true],
        [rinkFilmMinutes, true],
      ] as const) {
        last(minutes);
        expect(estimate(own())).toMatchObject({
          quote: { footageMinutes: minutes },
          tight,
        });
      }
      last(rinkFilmMinutes + 1);
      for (const ask of [
        () => estimate(own()),
        () => commit(own(), 100_000_000),
      ])
        expect(ask).toThrow(
          `This film is too long to review. The limit is ${rinkFilmMinutes} minutes. Upload a shorter part.`,
        );
      const manual = scout();
      expect(() =>
        estimate({
          ...manual,
          fixture: { ...fixture, minutes: rinkFilmMinutes + 1 },
        }),
      ).toThrow(`Choose ${rinkFilmMinutes} minutes or less.`);
      expect(budget().heldMicros).toBe(0);
      for (const table of ["hone_jobs", "hone_budget_jobs", "credit_entries"])
        expect(sql.exec(`SELECT * FROM ${table}`).toArray()).toEqual([]);
    }));

  it("limits a team's film for the month after three searches ran out of time", () =>
    run(({ storage }) => {
      const h = harness(storage, longFilms);
      const { sql, estimate, reserve, begin, update } = h;
      const last = (minutes: number) =>
        sql.exec(
          "UPDATE games SET starts_at=ends_at-? WHERE id='game'",
          minutes * 60,
        );
      last(likelyRinkFilmMinutes + 1);
      const stop = (error: string) => {
        const { jobId } = reserve(own()).quote;
        begin(jobId);
        update(jobId, {
          action: "failed",
          uncertain: false,
          usage: emptyUsage(),
          error,
        });
      };
      for (const error of [
        "search_timeout",
        "time_limit",
        "search_timeout",
        "search_timeout",
      ]) {
        expect(estimate(own()).tight).toBe(true);
        stop(error);
      }
      const refused = `Film ran out of time 3 times this month. The limit is ${likelyRinkFilmMinutes} minutes until next month. Upload a shorter part.`;
      expect(() => estimate(own())).toThrow(refused);
      expect(() => h.commit(own(), 100_000_000)).toThrow(refused);
      // An upload counts even where nobody marked it as the whole rink.
      const feed = {
        ...upload(sql),
        seconds: (likelyRinkFilmMinutes + 1) * 60,
      };
      const uploaded = { ...own(), recording: undefined, feeds: [feed] };
      expect(() => estimate(uploaded)).toThrow(refused);
      expect(() =>
        estimate({ ...uploaded, feeds: [{ ...feed, angle: "goalie" }] }),
      ).toThrow(refused);
      expect(
        estimate({
          ...uploaded,
          feeds: [{ ...feed, seconds: likelyRinkFilmMinutes * 60 }],
        }).tight,
      ).toBe(false);
      last(likelyRinkFilmMinutes);
      expect(estimate(own()).tight).toBe(false);
      last(likelyRinkFilmMinutes + 1);
      // The count outlives the game's jobs, and ends with the month.
      sql.exec("DELETE FROM hone_jobs");
      expect(() => estimate(own())).toThrow(refused);
      const next = Date.parse("2030-02-01T00:00:00-08:00") / 1000;
      const february = {
        ...runtime,
        HONE_VIDEO_POLICY: JSON.stringify([
          { ...rates, ...wide, month: "2030-02" },
        ]),
      };
      expect(estimate(own(), { ...captain, now: next }, february).tight).toBe(
        true,
      );
    }));

  const tooLong =
    "This film was too long to finish. No credits were used. Upload a shorter part.";
  it.each([
    ["the search ran out of time", "search_timeout", "SELECT 1", tooLong],
    [
      "it did after a team change",
      "search_timeout",
      "UPDATE team_hone SET plus_enabled=0 WHERE team_id='t'",
      tooLong,
    ],
    [
      "a video tool stalled",
      "time_limit",
      "SELECT 1",
      "Couldn’t complete the review.",
    ],
    [
      "a reviewer took too long",
      "timeout",
      "SELECT 1",
      "Couldn’t complete the review.",
    ],
  ])(
    "gives the credits back and says what happened when %s",
    (_, error, change, said) =>
      run(({ sql, reserve, begin, update }) => {
        const team = { teamId: captain.teamId, userId: null };
        const { jobId, downloads, recordingMicros } = reserve(own()).quote;
        begin(jobId);
        const usage = {
          ...emptyUsage(),
          recordingMicros,
          downloads,
          downloadMinutes: downloads * 30,
        };
        sql.exec(change);
        for (let i = 0; i < 2; i++)
          expect(
            update(jobId, { action: "failed", uncertain: false, usage, error })
              .state,
          ).toBe("failed");
        expect(videoJobs(sql, "t")).toMatchObject([
          { state: "failed", error: said },
        ]);
        expect(creditBalance(sql, team, now)).toMatchObject({
          reserved: 0,
          used: 0,
        });
      }),
  );

  it("isolates holds and recording allowances for a shared fixture across teams", () =>
    run(({ sql, reserve, tx, budget }) => {
      const first = reserve(scout()).quote;
      expect(budget("u")).toMatchObject({
        heldMicros: 0,
        remaining: { downloads: 2 },
      });
      expect(() =>
        reserve({
          ...scout(),
          fixture: { ...fixture, startsAt: startsAt - 86400 },
        }),
      ).toThrowError(expect.objectContaining({ code: "allowance" }));
      const second = reserve(scout(), { ...captain, teamId: "u" }).quote;
      expect(second.duplicate).toBe(false);
      expect(
        tx(() =>
          lifecycle(
            sql,
            { guildId, teamId: "u", id: first.jobId },
            runtime,
            now,
            true,
            { action: "begin" },
          ),
        ),
      ).toEqual({ state: "missing" });
      for (const q of [first, second]) {
        expect(jobs(sql, q.teamId).map((j) => j.id)).toEqual([q.jobId]);
        expect(budget(q.teamId)).toMatchObject({
          scout: { heldMicros: q.totalMicros },
          own: { heldMicros: 0 },
          remaining: { downloads: 0 },
        });
      }
    }));

  it("rejects a foreign roster, repeated player or number, wrong side, ambiguous colors and scout identities", () =>
    run(({ sql, reserve, budget }) => {
      const r = own();
      const invalid = [
        { ...r.assignment, expectedSide: "away" as const },
        { ...r.assignment, colors: { ...colors, away: colors.home } },
        { ...r.assignment, numbers: [{ ...skater, personId: "u-a" }] },
        { ...r.assignment, numbers: [{ ...skater, color: 1 }] },
        { ...r.assignment, numbers: [skater, { ...skater, number: 18 }] },
        { ...r.assignment, numbers: [skater, { ...skater, personId: "t-b" }] },
      ];
      for (const assignment of invalid)
        expect(() => reserve({ ...r, assignment })).toThrow(InputError);
      expect(() => reserve({ ...scout(), assignment: r.assignment })).toThrow(
        InputError,
      );
      expect(() => reserve(r, { ...captain, teamId: "u" })).toThrow(InputError);
      expect(budget().heldMicros).toBe(0);
      expect(jobs(sql, "t")).toEqual([]);
    }));

  it("lets nobody but the player name one who asked to be left out, also after a review", () =>
    run(({ sql, tx, estimate, reserve, begin, update }) => {
      const first = reserve(own()).quote;
      begin(first.jobId);
      update(first.jobId, complete(first));
      tx(() => {
        sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES('t-a',1)");
        forgetFilm(sql, "t-a", now);
      });
      const named = (number: number) => {
        const request = own();
        request.assignment.numbers = [{ ...skater, number }];
        return request;
      };
      const stored = () =>
        ["hone_jobs", "hone_numbers", "hone_budget_jobs"].map((t) =>
          sql.exec(`SELECT * FROM ${t}`).toArray(),
        );
      const before = stored();
      for (const number of [17, 18])
        expect(() => estimate(named(number))).toThrow(
          `Choose another player for ${number}.`,
        );
      expect(stored()).toEqual(before);
      sql.exec(
        "INSERT INTO profiles(discord_id,person_id) VALUES(?,'t-a')",
        userId,
      );
      expect(estimate(named(18)).quote.totalMicros).toBeGreaterThan(0);
    }));

  it("answers a repeated order with its receipt after its player was forgotten", () =>
    run(({ sql, tx, reserve }) => {
      const order = own();
      const first = reserve(order).quote;
      tx(() => {
        sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES('t-a',1)");
        forgetFilm(sql, "t-a", now);
      });
      expect(reserve(order).quote).toEqual({ ...first, duplicate: true });
      expect(sql.exec("SELECT * FROM hone_numbers").toArray()).toEqual([]);
      expect(() => reserve({ ...order, id: own().id })).toThrow(
        /^Choose another player for \d+\.$/,
      );
    }));

  it("rejects reversed opposing kits before a quote or hold, independent of saved club kits", () =>
    run(({ sql, estimate, commit, budget }) => {
      const { home } = colors;
      const saved = { home, away: home };
      sql.exec(
        "UPDATE teams SET jerseys=? WHERE id='t'",
        JSON.stringify({ jerseyColors: saved, loginJersey: "app" }),
      );
      expect(videoOptions(sql, captain, runtime).colors).toEqual(saved);
      const away = {
        primary: home.secondary.toUpperCase(),
        secondary: home.primary,
      };
      for (const r of [own(), scout(), scout("deep")]) {
        r.assignment.colors = { home, away };
        expect(() => estimate(r)).toThrow(/distinguishing/);
        expect(() => commit(r, Number.MAX_SAFE_INTEGER)).toThrow(
          /distinguishing/,
        );
        r.assignment.colors = { home, away: { ...away, secondary: "#ffffff" } };
        expect(estimate(r).quote.duplicate).toBe(false);
      }
      expect(budget().heldMicros).toBe(0);
      expect(jobs(sql, "t")).toEqual([]);
      sql.exec("UPDATE games SET kind='practice',home=NULL WHERE id='game'");
      const practice = own();
      practice.assignment = {
        expectedSide: "home",
        numbers: [],
        colors: saved,
      };
      expect(estimate(practice).quote.duplicate).toBe(false);
    }));

  it("accepts only completed uploads owned by the staff member, once, and counts every feed", () =>
    run(({ sql, tx, reserve, begin }) => {
      const feed = upload(sql, false);
      const r = { ...own(), feeds: [feed] };
      expect(() => reserve(r)).toThrow(/finish uploading/i);
      expect(() =>
        tx(() => acceptPart(sql, captain, feed.id, 1, 4095)),
      ).toThrow(InputError);
      const part = tx(() => acceptPart(sql, captain, feed.id, 1, 4096));
      expect(part.key).toBe(uploadPath(guildId, "t", feed.id));
      tx(() =>
        receivedPart(sql, captain, feed.id, { partNumber: 1, etag: "part" }),
      );
      expect(() =>
        tx(() =>
          receivedPart(sql, captain, feed.id, { partNumber: 1, etag: "part" }),
        ),
      ).toThrow(InputError);
      sql.exec(
        "UPDATE hone_uploads SET completed=?,upload=NULL WHERE id=?",
        now,
        feed.id,
      );
      expect(() => reserve(r, { ...captain, userId: "other" })).toThrow(
        InputError,
      );
      expect(() => reserve({ ...r, feeds: [feed, feed] })).toThrow(InputError);
      expect(reserve(r).quote).toMatchObject({
        footageMinutes: 22,
        downloads: 2,
      });
      expect(sources(begin(r.id))).toEqual([part.key]);
      expect(() =>
        reserve({ ...scout(), recording: undefined, feeds: [feed] }),
      ).toThrow(/upload unavailable/i);
    }));
});

describe("Length of an upload", () => {
  // Only an upload marked as the whole rink is searched in parts.
  it("holds the whole rink to its limit and leaves every other view as it was", () =>
    run(({ sql, estimate, reserve, budget }) => {
      const long = {
        ...upload(sql),
        offset: 0,
        seconds: (rinkFilmMinutes + 1) * 60,
      };
      const request = { ...own(), recording: undefined };
      sql.exec(
        "UPDATE games SET starts_at=ends_at-? WHERE id='game'",
        (rinkFilmMinutes + 10) * 60,
      );
      expect(() =>
        estimate({ ...request, feeds: [{ ...long, panorama: true }] }),
      ).toThrow(
        `The limit is ${rinkFilmMinutes} minutes. Upload a shorter part.`,
      );
      expect(budget().heldMicros).toBe(0);
      expect(reserve({ ...request, feeds: [long] }).quote.footageMinutes).toBe(
        rinkFilmMinutes + 1,
      );
    }));
});

describe("Workshop timeline screening", () => {
  it("keeps the profile-free rates and hard ceilings separate from admission defaults", () => {
    expect(screenRates()).toEqual({ action: 1_500, wide: 1_500 });
    expect(screenRates("balanced")).toEqual(prices.balanced);
    expect(screenRates("detailed")).toEqual(prices.detailed);
    expect(filmLimits.medium).toBe(80);
    expect(filmLimits.deep - filmLimits.medium).toBe(40);
  });

  it("meters upload staging independently of an obsolete provider balance", () =>
    run(({ sql, tx }) => {
      const start = {
        teamId: "t",
        requestId: "start",
        id: "file",
        level: "own" as const,
        bytes: 4096,
      };
      const { action, wide } = screenRates("balanced");
      const batch = action + wide;
      const previous = { ...rates, openaiMicros: 0, anthropicMicros: 0 };
      expect(tx(() => debitStaging(sql, start, now, previous))).toBe(7500);
      const q = quoteBudget(
        sql,
        {
          teamId: "t",
          jobId: "job",
          fixtureId: "game",
          level: "own",
          minutes: 1,
          feeds: 1,
          downloads: 0,
          screenWindows: 1,
          profile: "balanced",
        },
        now,
        previous,
      );
      expect(q).toMatchObject({
        clips: 384,
        protocol: 3,
        openaiMicros: batch + 384 * pair,
        anthropicMicros: 0,
      });
      expect(getBudget(sql, "t", now).spentMicros).toBe(7500);
    }));

  it.each(reviews)(
    "admits %s with %s screening and settles its full %i clips after eviction",
    async (type, profile, maximum) => {
      const last = now + 11 * 86400;
      const q = await run(({ sql, estimate, reserve }) => {
        const actor = { ...captain, now: last };
        const request = review(sql, type);
        const preview = estimate(request, actor).quote;
        // An untrusted client cannot change either the plan or the ceiling.
        const forged = {
          ...request,
          profile: profile === "balanced" ? "detailed" : "balanced",
          rankedClips: 1,
        };
        const { quote, dispatch } = reserve(forged, actor);
        expect(quote).toEqual({ ...preview, state: "held" });
        expect(dispatch?.request).not.toHaveProperty("profile");
        const stored = sql
          .exec<{ request: string }>(
            "SELECT request FROM hone_budget_jobs WHERE job_id=?",
            quote.jobId,
          )
          .one();
        expect(JSON.parse(stored.request)).toMatchObject({
          screenWindows: 150,
          profile,
          rankedClips: maximum,
          gamesRemaining: 1,
        });
        return quote;
      });
      expect(q).toMatchObject({
        protocol: 3,
        profile,
        screenWindows: 150,
        state: "held",
        clips: maximum,
        summary: false,
        openaiMicros: fullScreen(profile) + maximum * pair,
        anthropicMicros: 0,
      });
      await evictDurableObject(workshop());
      await run(({ sql, update, budget }) => {
        const { dispatch } = update(q.jobId, { action: "begin" }, true, last);
        if (!dispatch) throw new Error("Expected a running review");
        expect(dispatch.quote).toEqual(q);
        if (type === "skills") expect(dispatch.request.skills).toBe(true);
        else expect(dispatch.request).not.toHaveProperty("skills");
        const payload = envelope(dispatch, runtime);
        expect(payload).toMatchObject({
          profile,
          maxClips: maximum,
          screenWindows: 150,
          openaiMicros: q.openaiMicros,
        });
        expect(payload).not.toHaveProperty("anthropicMicros");
        expect(payload).not.toHaveProperty("anthropicKey");
        const submit = (count: number) => {
          const done = complete(q, undefined, count);
          const { result } = done;
          if (dispatch.kind === "practice" || dispatch.kind === "scrimmage")
            for (const read of result.clips[0]?.reads ?? []) read.sweater = 9;
          const s = screen(result);
          s.reviewedSeconds = Math.min(7 * count, 1200);
          s.openaiMicros = fullScreen(profile);
          s.wideMicros = 38 * prices[profile].wide;
          // The extra review fits the money but exceeds the authorized count.
          Object.assign(
            result,
            detail(
              result,
              count * (count === maximum ? openaiPacket : 1),
              count * verificationPacket,
            ),
          );
          expect(result.usage.openaiMicros).toBeLessThanOrEqual(q.openaiMicros);
          return update(q.jobId, done, true, last);
        };
        expect(() => submit(maximum + 1)).toThrow(InputError);
        expect(budget()).toMatchObject({
          heldMicros: q.totalMicros,
          spentMicros: 0,
        });
        expect(submit(maximum)).toEqual({ state: "complete" });
        const history = videoJobs(sql, "t");
        expect(history).toMatchObject([
          {
            clips: 1,
            coverage: { screening: { reviewed: maximum } },
          },
        ]);
        expect(JSON.stringify(history)).not.toMatch(
          /Micros|protocol|profile|skills/,
        );
        expect(budget()).toMatchObject({
          heldMicros: 0,
          spentMicros: q.totalMicros,
          spent: { openaiMicros: q.openaiMicros, anthropicMicros: 0 },
        });
      });
    },
  );

  it.each(["medium", "deep", "game", "playoff", "scrimmage"] as const)(
    "rejects a skills request for %s before quoting or placing a hold",
    (type) =>
      run(({ sql, estimate, commit, budget }) => {
        const request = review(sql, type);
        const { quote } = estimate(request);
        const invalid = { ...request, skills: true as const };
        expect(() => estimate(invalid)).toThrow(InputError);
        expect(() => commit(invalid, quote.totalMicros)).toThrow(InputError);
        expect(budget().heldMicros).toBe(0);
        expect(jobs(sql, "t")).toEqual([]);
      }),
  );

  it("requires a literal true to select skills on a practice", () =>
    run(({ sql, estimate, commit, budget }) => {
      const request = review(sql, "practice");
      for (const skills of [false, null, 0, 1, "true", {}]) {
        const invalid = { ...request, skills: skills as true };
        expect(() => estimate(invalid)).toThrow(InputError);
        expect(() => commit(invalid, Number.MAX_SAFE_INTEGER)).toThrow(
          InputError,
        );
      }
      expect(budget().heldMicros).toBe(0);
      expect(jobs(sql, "t")).toEqual([]);
    }));

  it.each([
    { openaiMicros: 0 },
    { fixedMicros: 100_000_000, monthlyLimitMicros: 1 },
  ])(
    "keeps the full Deep request and reservation under legacy rate rows (%o)",
    (legacy) =>
      run(({ sql, estimate, commit }) => {
        const env = {
          ...runtime,
          HONE_VIDEO_POLICY: JSON.stringify([{ ...rates, ...legacy }]),
        };
        const request = scout("deep");
        const openaiMicros = fullScreen("detailed") + 120 * pair;
        const totalMicros = 341_501 + openaiMicros;
        expect(estimate(request, captain, env).quote).toMatchObject({
          clips: 120,
          profile: "detailed",
          openaiMicros,
          totalMicros,
        });
        expect(jobs(sql, "t")).toEqual([]);
        expect(commit(request, totalMicros, captain, env).quote).toMatchObject({
          state: "held",
          clips: 120,
          openaiMicros,
          totalMicros,
        });
        expect(
          creditBalance(sql, { teamId: "t", userId: null }, now),
        ).toMatchObject({ reserved: 7, available: 293 });
      }),
  );

  it("counts only recorded seconds across gaps and publishes the exact review sample after eviction", async () => {
    const spans = [
      { start: 7, end: 19 },
      { start: 42, end: 48 },
    ];
    const id = await run(({ sql, reserve, begin, update, budget }) => {
      const feeds = spans.map(({ start, end }) => ({
        ...upload(sql),
        offset: start,
        seconds: end - start,
      }));
      // A simultaneous angle adds detector frames but no screen exposures.
      feeds.push({ ...upload(sql), angle: "goalie", offset: 7, seconds: 12 });
      const q = reserve({ ...own(), recording: undefined, feeds }).quote;
      expect(q).toMatchObject({ screenWindows: 150, summary: false });
      expect(begin(q.jobId).quote).toEqual(q);
      const done = complete(q, 13);
      const { result } = done;
      result.coverage = {
        complete: false,
        mode: "clips",
        seconds: 18,
        sampledFrames: 150,
        intervals: spans,
      };
      // Absolute eight-second windows 0, 1, 2 and 5 fit in one batch.
      result.screening = {
        ...screen(result),
        frames: 18,
        windows: 4,
        audited: 1,
        openaiMicros: 1_000,
        wideMicros: 600,
      };
      result.usage.openaiMicros = 14_200;
      const reject = (change: Partial<AnalysisResult>) =>
        expect(
          () => update(q.jobId, { ...done, result: { ...result, ...change } }),
          JSON.stringify(change),
        ).toThrow(InputError);
      reject({ screening: undefined });
      // Move only the second interval into an upload gap. The counts,
      // elapsed time and retained clip still agree with the receipt.
      reject({
        coverage: {
          ...result.coverage,
          intervals: [
            { start: 7, end: 19 },
            { start: 34, end: 40 },
          ],
        },
      });
      for (const change of [
        { frames: 17 },
        { frames: 19 },
        { windows: 3 },
        { windows: 5 },
        { reviewedFrames: 2 },
        { reviewedFrames: 9 },
        { reviewedSeconds: 18.000001 },
        { audited: 2 },
        { wideMicros: 0 },
        { wideMicros: 1_000 },
        { anthropicMicros: 0 },
        { provider: "internal" },
      ])
        reject({ screening: { ...result.screening, ...change } });
      // Only one batch was sampled, even though 38 were authorized.
      // Keep the two detailed charges unchanged across each refusal.
      for (const [action, wide] of [
        [prices.detailed.action + 1, 600],
        [400, prices.detailed.wide + 1],
      ] as const) {
        const screening = {
          ...result.screening,
          openaiMicros: action + wide,
          wideMicros: wide,
        };
        reject({
          screening,
          ...detail({ ...result, screening }, 12_000, 1_200),
        });
      }
      reject({ coverage: { ...result.coverage, seconds: 41 } });
      reject({ coverage: { ...result.coverage, sampledFrames: 17 } });
      expect(budget()).toMatchObject({
        spentMicros: 0,
        heldMicros: q.totalMicros,
      });
      expect(jobs(sql, "t")).toMatchObject([
        { state: "running", coverage: null, clips: 0, seen: 0 },
      ]);
      expect(update(q.jobId, done)).toEqual({ state: "complete" });
      expect(budget().spent).toEqual(result.usage);
      return q.jobId;
    });
    await evictDurableObject(workshop());
    await run(({ sql }) => {
      const expected = [
        {
          id,
          gameId: "game",
          title: "Wolves",
          level: "own",
          startsAt,
          created: now,
          state: "complete",
          clips: 1,
          seen: 1,
          error: null,
          coverage: {
            complete: false,
            mode: "clips",
            seconds: 18,
            sampledFrames: 150,
            intervals: spans,
            screening: {
              frames: 18,
              windows: 4,
              reviewed: 1,
              reviewedFrames: 5,
              reviewedSeconds: 11,
              audited: 1,
            },
          },
        },
      ];
      expect(videoJobs(sql, "t")).toStrictEqual(expected);
      expect(videoOptions(sql, captain, runtime).jobs).toStrictEqual(expected);
      expect(videoJobs(sql, "u")).toEqual([]);
    });
  });

  it("counts split fractional edges once and only in their own eight-second window", () =>
    run(({ reserve, begin, update, budget }) => {
      const q = reserve(own()).quote;
      begin(q.jobId);
      const done = complete(q, undefined, 0);
      const { result } = done;
      // [7, 9) requires windows 0 and 1. Both fragments in second 24
      // together permit just one more exposure, necessarily in window 3.
      result.coverage = {
        complete: false,
        mode: "clips",
        seconds: 2.6,
        sampledFrames: 13,
        intervals: [
          { start: 7, end: 9 },
          { start: 24.1, end: 24.3 },
          { start: 24.5, end: 24.9 },
        ],
      };
      const amounts = { openaiMicros: 1_000, wideMicros: 600 };
      result.usage.openaiMicros = amounts.openaiMicros;
      const submit = (frames: number, windows: number) =>
        update(q.jobId, {
          ...done,
          result: {
            ...result,
            screening: { ...screen(result), ...amounts, frames, windows },
          },
        });
      expect(() => submit(2, 3)).toThrow(InputError);
      expect(() => submit(3, 2)).toThrow(InputError);
      expect(() => submit(4, 3)).toThrow(InputError);
      expect(submit(3, 3)).toEqual({ state: "complete" });
      expect(budget().spent).toEqual(result.usage);
    }));

  it.each([
    "in a recording gap",
    "longer than the reviewed time",
    "shorter than the sole review",
  ])(
    "refuses a retained clip %s even when the screening counts balance",
    (scenario) =>
      run(({ reserve, begin, update, view }) => {
        const q = reserve(own()).quote;
        begin(q.jobId);
        const done = complete(q);
        const { result } = done;
        const s = screen(result);
        if (scenario === "in a recording gap") {
          // Omit exactly two whole windows centered on the published read.
          result.coverage = {
            complete: false,
            mode: "clips",
            seconds: 1184,
            sampledFrames: 5920,
            intervals: [
              { start: 0, end: 592 },
              { start: 608, end: 1200 },
            ],
          };
          s.frames = 1184;
          s.windows = 148;
        } else {
          s.reviewedSeconds =
            scenario === "longer than the reviewed time"
              ? 10.999999
              : 11.000001;
        }
        expect(() => update(q.jobId, done)).toThrow(InputError);
        expect(view().personal).toEqual([]);
      }),
  );

  it("limits one abstaining review to a single continuous recorded interval", () =>
    run(({ reserve, begin, update }) => {
      const q = reserve(own()).quote;
      begin(q.jobId);
      const done = complete(q);
      const { result } = done;
      result.clips = [];
      result.coverage = {
        complete: false,
        mode: "clips",
        seconds: 20,
        sampledFrames: 100,
        intervals: [
          { start: 0, end: 10 },
          { start: 80, end: 90 },
        ],
      };
      const s = screen(result);
      Object.assign(s, {
        frames: 20,
        windows: 4,
        openaiMicros: 200,
        wideMicros: 100,
      });
      result.usage.openaiMicros = 13_400;
      for (const seconds of [20, 10.000001]) {
        s.reviewedSeconds = seconds;
        expect(() => update(q.jobId, done)).toThrow(InputError);
      }
      s.reviewedSeconds = 10;
      expect(update(q.jobId, done)).toEqual({ state: "complete" });
    }));

  it("bounds overlapping retained cuts by their union when another pair abstains", () =>
    run(({ sql, reserve, begin, update }) => {
      const q = reserve(own()).quote;
      begin(q.jobId);
      const done = complete(q, 24, 3);
      const { result } = done;
      const earlier = report(q, 19).clips[0];
      if (!earlier) throw new Error("Expected a retained cut");
      // Deliberately out of order. [18, 29) and [13, 24) cover 16s.
      result.clips.push({ ...earlier, id: "earlier" });
      const s = screen(result);
      s.reviewedSeconds = 15.999999;
      expect(() => update(q.jobId, done)).toThrow(InputError);
      // Only the one omitted cut may add up to 60 seconds.
      s.reviewedSeconds = 76.000001;
      expect(() => update(q.jobId, done)).toThrow(InputError);
      s.reviewedSeconds = 16.5;
      expect(update(q.jobId, done)).toEqual({ state: "complete" });
      expect(videoJobs(sql, "t")).toMatchObject([
        {
          clips: 2,
          seen: 2,
          coverage: { screening: { reviewed: 3, reviewedSeconds: 16.5 } },
        },
      ]);
    }));

  it("refuses a mismatched receipt once, charging confirmed usage without publishing a grade", () =>
    run(({ storage, sql, reserve, begin, budget, view }) => {
      const q = reserve(scout()).quote;
      begin(q.jobId);
      const ticket = { id: q.jobId, guildId, teamId: q.teamId };
      const done = complete(q);
      delete done.result.screening;
      for (const receipt of [done, complete(q)]) {
        expect(
          commitReceipt(storage, ticket, runtime, now, true, receipt),
        ).toEqual({ state: "failed" });
        expect(videoJobs(sql, "t")).toMatchObject([
          {
            state: "failed",
            coverage: null,
            clips: 0,
            seen: 0,
          },
        ]);
        expect(view().scouts).toEqual([]);
        expect(budget()).toMatchObject({
          heldMicros: 0,
          spentMicros: totalCost(done.result.usage),
          spent: done.result.usage,
        });
      }
    }));

  it.each([
    ["own", "detailed", 384],
    ["medium", "balanced", 48],
    ["deep", "detailed", 120],
  ] as const)(
    "settles a fresh %s timeline pass without granting any evidence for routing alone",
    (level, profile, clips) =>
      run(({ sql, reserve, begin, update, budget, view }) => {
        const q = reserve(level === "own" ? own() : scout(level)).quote;
        expect(q).toMatchObject({
          protocol: 3,
          profile,
          clips,
          screenWindows: 150,
          upgrade: false,
          summary: false,
          openaiMicros: fullScreen(profile) + clips * pair,
          anthropicMicros: 0,
        });
        begin(q.jobId);
        const before = view();
        const done = { ...complete(q, undefined, 0), cache: false };
        const { result } = done;
        for (const key of ["openaiMicros", "anthropicMicros"] as const) {
          expect(result.usage[key]).toBe(
            key === "openaiMicros" ? screen(result).openaiMicros : 0,
          );
          const usage = { ...result.usage, [key]: result.usage[key] + 1 };
          expect(() =>
            update(q.jobId, { ...done, result: { ...result, usage } }),
          ).toThrow(InputError);
        }
        expect(result.verificationMicros).toBe(0);
        for (const verificationMicros of [undefined, 1])
          expect(() =>
            update(q.jobId, {
              ...done,
              result: { ...result, verificationMicros },
            }),
          ).toThrow(InputError);
        const fake = { ...result, clips: report(q).clips };
        expect(() => update(q.jobId, { ...done, result: fake })).toThrow(
          InputError,
        );
        expect(update(q.jobId, done)).toEqual({ state: "complete" });
        expect(view()).toEqual(before);
        expect(videoJobs(sql, "t")).toMatchObject([
          {
            clips: 0,
            seen: 0,
            coverage: {
              complete: false,
              screening: {
                reviewed: 0,
                reviewedFrames: 0,
                reviewedSeconds: 0,
                audited: 0,
              },
            },
          },
        ]);
        expect(budget()).toMatchObject({
          heldMicros: 0,
          spentMicros: totalCost(result.usage),
          spent: result.usage,
        });
      }),
  );

  it.each([
    ["medium", "balanced", "minimum"],
    ["medium", "balanced", "maximum"],
    ["deep", "detailed", "minimum"],
    ["deep", "detailed", "maximum"],
  ] as const)(
    "checks %s %s screening and both detail passes at their %s after eviction",
    async (level, profile, edge) => {
      const q = await run(({ reserve }) => reserve(scout(level)).quote);
      expect(q.profile).toBe(profile);
      await evictDurableObject(workshop());
      await run(({ begin, budget, update, sql }) => {
        expect(begin(q.jobId).quote).toEqual(q);
        const before = budget();
        const done = complete(q, undefined, 2);
        const { result } = done;
        const batches = 38;
        const wide = batches * (edge === "maximum" ? prices[profile].wide : 1);
        const main =
          batches * (edge === "maximum" ? prices[profile].action : 1);
        const primary = 2 * (edge === "maximum" ? openaiPacket : 1);
        const blind = 2 * (edge === "maximum" ? verificationPacket : 1);
        const shift = edge === "maximum" ? 1 : -1;
        const send = (a: number, b: number, c: number, d: number) => {
          const screening = {
            ...screen(result),
            openaiMicros: a + b,
            wideMicros: b,
          };
          const receipt = { ...result, screening };
          const split = detail(receipt, c, d);
          expect(split.usage.openaiMicros).toBeLessThan(q.openaiMicros);
          return update(q.jobId, { ...done, result: { ...receipt, ...split } });
        };
        // Recompute the total each time so only one of the four pass
        // allowances is out of bounds, by exactly one microdollar.
        expect(() => send(main + shift, wide, primary, blind)).toThrow(
          InputError,
        );
        expect(() => send(main, wide + shift, primary, blind)).toThrow(
          InputError,
        );
        // The same combined screening meter cannot cover a transfer between passes.
        expect(() => send(main + shift, wide - shift, primary, blind)).toThrow(
          InputError,
        );
        expect(() => send(main - shift, wide + shift, primary, blind)).toThrow(
          InputError,
        );
        expect(() => send(main, wide, primary + shift, blind)).toThrow(
          InputError,
        );
        expect(() => send(main, wide, primary, blind + shift)).toThrow(
          InputError,
        );
        expect(jobs(sql, "t")).toMatchObject([
          { state: "running", clips: 0, seen: 0 },
        ]);
        expect(budget()).toEqual(before);
        expect(send(main, wide, primary, blind)).toEqual({ state: "complete" });
        expect(budget()).toMatchObject({
          heldMicros: 0,
          spent: {
            openaiMicros: main + wide + primary + blind,
            anthropicMicros: 0,
          },
        });
      });
    },
  );

  it("rejects missing, malformed and mixed-provider screening splits before publishing", () =>
    run(({ reserve, begin, budget, update, view }) => {
      const q = reserve(own()).quote;
      begin(q.jobId);
      const before = budget();
      const done = complete(q);
      const { result } = done;
      const receipt = screen(result);
      const reject = (screening: ScreenReceipt) =>
        expect(() =>
          update(q.jobId, { ...done, result: { ...result, screening } }),
        ).toThrow(InputError);
      const { wideMicros, ...missing } = receipt;
      reject(missing);
      reject({ ...missing, anthropicMicros: wideMicros });
      reject({ ...receipt, anthropicMicros: 0 });
      for (const key of ["openaiMicros", "wideMicros"] as const)
        for (const invalid of [
          undefined,
          null,
          false,
          "67800",
          -1,
          0,
          56_400.5,
          Infinity,
          NaN,
        ])
          reject({ ...receipt, [key]: invalid });
      reject({ ...receipt, wideMicros: receipt.openaiMicros + 1 });
      expect(view().personal).toEqual([]);
      expect(budget()).toEqual(before);
      expect(update(q.jobId, done)).toEqual({ state: "complete" });
    }));
});

function finishMedium(h: ReturnType<typeof harness>) {
  const q = h.reserve(scout()).quote;
  h.begin(q.jobId);
  expect(h.update(q.jobId, complete(q))).toEqual({ state: "complete" });
  return q;
}
const reverse = { ...fixture, home: fixture.away, away: fixture.home };

describe("Scouting one fixture", () => {
  it("limits Deep to the saved clips after a partial Medium review and a restart", async () => {
    const medium = await run((h) => {
      const q = h.reserve(scout()).quote;
      h.begin(q.jobId);
      const data = { ...complete(q, undefined, 3), cachedClips: 6 };
      expect(q.clips).toBeGreaterThan(3);
      h.update(q.jobId, data);
      return q;
    });
    await evictDurableObject(workshop());
    await run(({ estimate, reserve, begin, budget, sql }) => {
      const next = scout("deep");
      const q = estimate(next).quote;
      expect(q).toMatchObject({
        upgrade: true,
        clips: 6,
        downloads: 0,
        footageMinutes: 0,
        protocol: 3,
        openaiMicros: 6 * pair,
        anthropicMicros: 0,
      });
      expect(q).not.toHaveProperty("profile");
      const paid = reserve(next).quote;
      expect(
        creditBalance(sql, { teamId: "t", userId: null }, now),
      ).toMatchObject({ used: 3, reserved: 4, available: 293 });
      expect(paid).toEqual({ ...q, state: "held" });
      expect(budget().heldMicros).toBe(q.totalMicros);
      expect(begin(next.id)).toMatchObject({
        previous: medium.jobId,
        quote: paid,
      });
      expect(reserve(next).quote).toEqual({ ...paid, duplicate: true });
      expect(videoJobs(sql, "t").every((job) => !("cachedClips" in job))).toBe(
        true,
      );
    });
  });
  // Already-launched work settles at the issued rates without the old API key.
  const priorPolicy = {
    ...runtime,
    HONE_VIDEO_POLICY: JSON.stringify([
      { ...rates, anthropicMicros: 100_000_000 },
    ]),
  };
  const runIssued = <T>(fn: (h: ReturnType<typeof harness>) => T) =>
    runInDurableObject(workshop(), (_, state) =>
      fn(harness(state.storage, priorPolicy)),
    );

  function issuedHold(
    h: ReturnType<typeof harness>,
    fresh: BudgetQuote,
    perCheck: 1_800 | 36_000,
  ) {
    // Start under the current policy to pin the original cache and fixture.
    // Restore both records to the exact pre-migration, running state. Never
    // request a new launch from the historical authorization.
    h.begin(fresh.jobId);
    const clips = fresh.upgrade ? fresh.clips : 40;
    const summary = !fresh.upgrade && perCheck === 36_000;
    const screening = !fresh.upgrade && !summary ? 38 * 1_500 : 0;
    const legacy = {
      ...fresh,
      clips,
      summary,
      openaiMicros: screening + clips * 18_000 + (summary ? 65_000 : 0),
      anthropicMicros: screening + clips * perCheck,
    };
    delete legacy.protocol;
    delete legacy.profile;
    if (!screening) delete legacy.screenWindows;
    legacy.totalMicros = totalCost(legacy);
    h.tx(() => {
      h.sql.exec(
        `UPDATE hone_budget_jobs SET held=?,request=json_set(
          json_remove(CASE WHEN ? THEN request ELSE json_remove(request,'$.screenWindows') END,
            '$.profile','$.protocol','$.skills'),
          '$.rankedClips',?) WHERE team_id=? AND job_id=?`,
        JSON.stringify(legacy),
        screening,
        fresh.upgrade ? 40 + clips : clips,
        legacy.teamId,
        legacy.jobId,
      );
      h.sql.exec(
        `UPDATE hone_jobs SET quote=?,request=json_remove(request,'$.profile','$.protocol','$.skills')
          WHERE id=? AND state='running'`,
        JSON.stringify(legacy),
        legacy.jobId,
      );
    });
    return legacy;
  }

  function legacyMedium(h: ReturnType<typeof harness>) {
    const fresh = h.reserve(scout()).quote;
    const legacy = issuedHold(h, fresh, 36_000);
    expect(legacy).toMatchObject({
      clips: 40,
      openaiMicros: 785_000,
      anthropicMicros: 1_440_000,
      totalMicros: 2_566_501,
    });
    return { legacy, fresh };
  }

  function legacyComplete(legacy: BudgetQuote, at?: number, reviewed?: number) {
    const done = complete(legacy, at, reviewed);
    const { result } = done;
    delete result.verificationMicros;
    const s = result.screening;
    if (s) {
      delete s.wideMicros;
      s.openaiMicros = 45_200;
      s.anthropicMicros = 56_400;
    }
    result.usage.openaiMicros =
      (s?.openaiMicros ?? 0) + result.reviewed * 12_000;
    result.usage.anthropicMicros =
      (s?.anthropicMicros ?? 0) + result.reviewed * 1_200;
    return done;
  }

  const reviewModes = ["screened", "cached"] as const;
  function startReview(
    h: ReturnType<typeof harness>,
    source: (typeof reviewModes)[number],
  ) {
    const medium = h.reserve(scout()).quote;
    h.begin(medium.jobId);
    if (source === "screened") return medium;
    h.update(medium.jobId, { ...complete(medium), cachedClips: 4 });
    const deep = h.reserve(scout("deep")).quote;
    expect(deep).toMatchObject({
      upgrade: true,
      clips: 4,
      protocol: 3,
      openaiMicros: 4 * pair,
      anthropicMicros: 0,
    });
    expect(deep).not.toHaveProperty("screenWindows");
    expect(deep).not.toHaveProperty("profile");
    expect(h.begin(deep.jobId).previous).toBe(medium.jobId);
    return deep;
  }

  it.each(reviewModes)(
    "bounds %s blind checks independently from primary reviews and retained clips",
    (source) =>
      run((h) => {
        const q = startReview(h, source);
        const before = h.budget();
        const done = complete(q, 912.5, 3);
        const result = {
          ...done.result,
          ...detail(done.result, 36_000, 2_400),
          crossChecks: 2,
        };
        const send = (change: Partial<AnalysisResult>) =>
          h.update(q.jobId, { ...done, result: { ...result, ...change } });
        // These meters also fit three checks. Ignoring a malformed count
        // or falling back to reviewed must not make a bad receipt valid.
        for (const crossChecks of [-1, 1.5, 4, true, null, "2", NaN, Infinity])
          expect(() => send({ crossChecks: crossChecks as number })).toThrow(
            InputError,
          );
        for (const [primary, verification] of [
          [36_000, 1],
          [36_000, 2 * verificationPacket + 1],
          [2, 2_400],
          [3 * openaiPacket + 1, 2_400],
        ] as const) {
          const split = detail(result, primary, verification);
          expect(split.usage.openaiMicros).toBeLessThan(q.openaiMicros);
          expect(() => send(split)).toThrow(InputError);
        }
        const clips = [912.5, 932.5, 952.5].map((at, i) => {
          const clip = report(q, at, 1).clips[0];
          if (!clip) throw new Error("Expected a retained clip");
          return { ...clip, id: `cut-${i}` };
        });
        expect(() => send({ clips })).toThrow(InputError);
        expect(h.budget()).toEqual(before);
        Object.assign(
          result,
          detail(
            result,
            3 * openaiPacket,
            q.upgrade ? 2 : 2 * verificationPacket,
          ),
        );
        expect(send({ clips: clips.slice(0, 2) })).toEqual({
          state: "complete",
        });
        // The ledger tracks all reviewed cuts, including the abstention.
        const receipt = h.estimate(scout(q.upgrade ? "deep" : "medium")).quote;
        expect(receipt).toMatchObject({
          jobId: q.jobId,
          duplicate: true,
          protocol: 3,
          state: "settled",
          clips: 3,
          crossChecks: 2,
          openaiMicros: result.usage.openaiMicros,
          anthropicMicros: 0,
        });
        expect(videoJobs(h.sql, "t").find((j) => j.id === q.jobId)?.clips).toBe(
          2,
        );
        expect(h.budget()).toMatchObject({
          heldMicros: 0,
          spentMicros: before.spentMicros + totalCost(result.usage),
        });
      }),
  );

  it.each(reviewModes)(
    "settles %s abstentions without a blind check or new evidence",
    (source) =>
      run((h) => {
        const q = startReview(h, source);
        const before = h.budget();
        const done = complete(q, 912.5, 2);
        const result = {
          ...done.result,
          ...detail(done.result, 24_000, 0),
          clips: [],
        };
        const { usage } = result;
        const submit = (change: Partial<AnalysisResult> = {}) =>
          h.update(q.jobId, {
            ...done,
            result: { ...result, crossChecks: 0, ...change },
          });
        expect(() => h.update(q.jobId, { ...done, result })).toThrow(
          InputError,
        );
        expect(() => submit({ clips: done.result.clips })).toThrow(InputError);
        expect(() => submit({ verificationMicros: undefined })).toThrow(
          InputError,
        );
        expect(() => submit(detail(result, 24_000, 1))).toThrow(InputError);
        expect(() =>
          submit({ usage: { ...usage, anthropicMicros: 1 } }),
        ).toThrow(InputError);
        expect(h.budget()).toEqual(before);
        expect(submit()).toEqual({ state: "complete" });
        expect(submit()).toEqual({ state: "complete" });
        expect(
          h.estimate(scout(q.upgrade ? "deep" : "medium")).quote,
        ).toMatchObject({
          jobId: q.jobId,
          state: "settled",
          clips: 2,
          crossChecks: 0,
          protocol: 3,
          openaiMicros: usage.openaiMicros,
          anthropicMicros: 0,
        });
        expect(h.budget()).toMatchObject({
          heldMicros: 0,
          spentMicros: before.spentMicros + totalCost(usage),
          spent: {
            openaiMicros: before.spent.openaiMicros + usage.openaiMicros,
            anthropicMicros: 0,
          },
        });
        expect(
          videoJobs(h.sql, "t").find((j) => j.id === q.jobId),
        ).toMatchObject({
          clips: 0,
          seen: 0,
        });
      }),
  );

  it.each([1, 2])(
    "bounds cached Deep debits by the completed review count (%i of 4)",
    (reviewed) =>
      run((h) => {
        const { update, budget } = h;
        const q = startReview(h, "cached");
        const before = budget();
        const done = complete(q, 912.5, reviewed);
        const { result } = done;
        expect(result).not.toHaveProperty("screening");
        // One pair may use both full packets. Two pairs need at least two
        // independently rounded charges in each part of the same meter.
        const primary = reviewed === 1 ? openaiPacket : 2;
        const blind = reviewed === 1 ? verificationPacket : 2;
        const change = reviewed === 1 ? 1 : -1;
        Object.assign(result, detail(result, primary, blind));
        for (const split of [
          detail(result, primary + change, blind),
          detail(result, primary, blind + change),
        ]) {
          expect(split.usage.openaiMicros).toBeLessThan(q.openaiMicros);
          expect(() =>
            update(q.jobId, { ...done, result: { ...result, ...split } }),
          ).toThrow(InputError);
          expect(budget()).toEqual(before);
        }
        expect(update(q.jobId, done)).toEqual({ state: "complete" });
        expect(budget()).toMatchObject({
          heldMicros: 0,
          spentMicros: before.spentMicros + totalCost(result.usage),
        });
      }),
  );

  it.each(reviewModes)(
    "rejects a malformed %s verification share and a second provider after eviction",
    async (source) => {
      const q = await run((h) => startReview(h, source));
      await evictDurableObject(workshop());
      await run(({ update, budget, sql }) => {
        const before = budget();
        const done = complete(q, 912.5, 2);
        const { result } = done;
        const send = (change: Partial<AnalysisResult>) =>
          update(q.jobId, { ...done, result: { ...result, ...change } });
        for (const invalid of [
          undefined,
          null,
          true,
          "900",
          0,
          -1,
          900.5,
          NaN,
          Infinity,
          result.usage.openaiMicros + 1,
        ])
          expect(() => send({ verificationMicros: invalid as number })).toThrow(
            InputError,
          );
        expect(() =>
          send({ usage: { ...result.usage, anthropicMicros: 1 } }),
        ).toThrowError(expect.objectContaining({ code: "exceeded" }));
        expect(jobs(sql, "t").find((j) => j.id === q.jobId)).toMatchObject({
          state: "running",
          clips: 0,
          coverage: null,
        });
        expect(budget()).toEqual(before);
        expect(send({})).toEqual({ state: "complete" });
        expect(send({})).toEqual({ state: "complete" });
        expect(budget()).toMatchObject({
          spentMicros: before.spentMicros + totalCost(result.usage),
          heldMicros: 0,
        });
      });
    },
  );

  it.each(reviewModes)(
    "checks both original meters on a running %s job from before protocol 3",
    async (source) => {
      const legacy = await runIssued((h) => {
        const medium = issuedHold(h, h.reserve(scout()).quote, 1_800);
        if (source === "screened") return medium;
        h.update(medium.jobId, { ...legacyComplete(medium), cachedClips: 4 });
        return issuedHold(h, h.reserve(scout("deep")).quote, 1_800);
      });
      await evictDurableObject(workshop());
      await runIssued((h) => {
        const before = h.budget();
        const done = legacyComplete(legacy, 912.5, 3);
        const { result } = done;
        const send = (change: Partial<AnalysisResult> = {}) =>
          h.update(legacy.jobId, { ...done, result: { ...result, ...change } });
        result.crossChecks = 2;
        const routed = result.screening ?? emptyUsage();
        result.usage.openaiMicros = routed.openaiMicros + 3 * 18_000;
        result.usage.anthropicMicros =
          (routed.anthropicMicros ?? 0) + 2 * 1_800;
        expect(() => send({ verificationMicros: 0 })).toThrow(InputError);
        for (const [key, min] of [
          ["openaiMicros", 3],
          ["anthropicMicros", 2],
        ] as const) {
          for (const amount of [
            (routed[key] ?? 0) + min - 1,
            result.usage[key] + 1,
          ]) {
            expect(amount).toBeLessThan(legacy[key]);
            expect(() =>
              send({ usage: { ...result.usage, [key]: amount } }),
            ).toThrow(InputError);
          }
        }
        if (result.screening) {
          const { anthropicMicros, ...screening } = result.screening;
          expect(() =>
            send({ screening: { ...screening, wideMicros: anthropicMicros } }),
          ).toThrow(InputError);
        }
        expect(h.budget()).toEqual(before);
        expect(send()).toEqual({ state: "complete" });
        expect(send()).toEqual({ state: "complete" });
        expect(h.budget()).toMatchObject({
          heldMicros: 0,
          spentMicros: before.spentMicros + totalCost(result.usage),
          spent: {
            openaiMicros: before.spent.openaiMicros + result.usage.openaiMicros,
            anthropicMicros:
              before.spent.anthropicMicros + result.usage.anthropicMicros,
          },
        });
        const receipt = h.estimate(
          scout(legacy.upgrade ? "deep" : "medium"),
        ).quote;
        expect(receipt).toMatchObject({
          jobId: legacy.jobId,
          state: "settled",
          duplicate: true,
          clips: 3,
          crossChecks: 2,
        });
        expect(receipt).not.toHaveProperty("protocol");
        expect(receipt).not.toHaveProperty("profile");
      });
    },
  );

  function rejectLegacyCrossChecks(
    update: ReturnType<typeof harness>["update"],
    legacy: BudgetQuote,
  ) {
    const done = legacyComplete(legacy, 912.5, 2);
    done.result.usage.anthropicMicros = 1_200;
    const result = { ...done.result, crossChecks: 1 };
    expect(() => update(legacy.jobId, { ...done, result })).toThrow(InputError);
  }

  it("honors the previous per-review limit for an issued cached Deep upgrade", async () => {
    const legacy = await runIssued((h) => {
      const { legacy: medium } = legacyMedium(h);
      h.update(medium.jobId, { ...legacyComplete(medium), cachedClips: 4 });
      const q = h.reserve(scout("deep")).quote;
      expect(q).toMatchObject({
        protocol: 3,
        upgrade: true,
        clips: 4,
        summary: false,
      });
      expect(q).not.toHaveProperty("screenWindows");
      const held = issuedHold(h, q, 36_000);
      expect(held).toMatchObject({
        openaiMicros: 72_000,
        anthropicMicros: 144_000,
        totalMicros: 328_500,
      });
      return held;
    });
    await evictDurableObject(workshop());
    await runIssued(({ update, budget }) => {
      const before = budget();
      expect(before.heldMicros).toBe(legacy.totalMicros);
      rejectLegacyCrossChecks(update, legacy);
      const done = legacyComplete(legacy, 912.5, 1);
      done.result.usage.anthropicMicros = 36_001;
      expect(() => update(legacy.jobId, done)).toThrow(InputError);
      expect(budget()).toEqual(before);
      done.result.usage.anthropicMicros = 36_000;
      expect(update(legacy.jobId, done)).toEqual({ state: "complete" });
      expect(budget()).toMatchObject({
        heldMicros: 0,
        spentMicros: before.spentMicros + totalCost(done.result.usage),
      });
    });
  });

  it.each(["legacy", "cached Deep"])(
    "keeps an overage uncertain despite a stale screening receipt on %s",
    (kind) =>
      runIssued((h) => {
        const { fresh, legacy } =
          kind === "legacy"
            ? legacyMedium(h)
            : { fresh: finishMedium(h), legacy: undefined };
        const q = legacy ?? h.reserve(scout("deep")).quote;
        expect(q.screenWindows).toBeUndefined();
        if (!legacy) h.begin(q.jobId);
        const before = h.budget();
        const done = legacy
          ? legacyComplete(q, undefined, 1)
          : complete(q, undefined, 1);
        done.result.screening = screen(report(fresh, undefined, 1));
        done.result.usage.openaiMicros = q.openaiMicros + 1;
        const ticket = { id: q.jobId, teamId: q.teamId, guildId };
        for (let attempt = 0; attempt < 2; attempt++) {
          expect(
            commitReceipt(h.storage, ticket, runtime, now, true, done),
          ).toEqual({ state: "uncertain" });
          expect(h.budget()).toEqual(before);
        }
        expect(
          videoJobs(h.sql, "t").find((j) => j.id === q.jobId),
        ).toMatchObject({
          state: "uncertain",
          clips: 0,
          coverage: null,
        });
      }),
  );

  it("settles an issued unscreened hold at its old rate after eviction and prices the cached clip at the new rate", async () => {
    const { legacy, fresh } = await runIssued(legacyMedium);
    await evictDurableObject(workshop());
    await runIssued(({ sql, update, budget, estimate }) => {
      expect(legacy).not.toHaveProperty("screenWindows");
      expect(legacy.summary).toBe(true);
      expect(legacy).not.toHaveProperty("protocol");
      expect(legacy).not.toHaveProperty("profile");
      expect(estimate(scout()).quote).toEqual({ ...legacy, duplicate: true });
      rejectLegacyCrossChecks(update, legacy);
      expect(() => update(legacy.jobId, complete(fresh))).toThrow(InputError);
      expect(budget().heldMicros).toBe(legacy.totalMicros);
      const done = legacyComplete(legacy);
      expect(done.result).not.toHaveProperty("screening");
      done.result.usage.anthropicMicros = legacy.clips * 36_000;
      expect(done.result.usage.anthropicMicros).toBe(legacy.anthropicMicros);
      expect(() =>
        update(legacy.jobId, {
          action: "meter",
          usage: {
            ...done.result.usage,
            anthropicMicros: legacy.anthropicMicros + 1,
          },
        }),
      ).toThrowError(expect.objectContaining({ code: "exceeded" }));
      expect(
        update(legacy.jobId, { action: "meter", usage: done.result.usage }),
      ).toMatchObject({ state: "running" });
      expect(budget().heldMicros).toBe(legacy.totalMicros);
      expect(update(legacy.jobId, done)).toEqual({ state: "complete" });
      expect(update(legacy.jobId, done)).toEqual({ state: "complete" });
      expect(budget()).toMatchObject({
        heldMicros: 0,
        spentMicros: 2_261_501,
        spent: done.result.usage,
      });
      expect(videoJobs(sql, "t")[0]?.coverage).toStrictEqual(
        done.result.coverage,
      );
      const deep = estimate(scout("deep")).quote;
      expect(deep).toMatchObject({
        upgrade: true,
        clips: 1,
        summary: false,
        protocol: 3,
        openaiMicros: pair,
        anthropicMicros: 0,
        totalMicros: 112_500 + pair,
      });
      expect(deep).not.toHaveProperty("screenWindows");
      expect(deep).not.toHaveProperty("profile");
    });
  });
  it.each([0, -1, 41, 1.5, null, true, "5"])(
    "does not fund an invalid retained count %j",
    (value) =>
      run((h) => {
        const q = h.reserve(scout()).quote;
        h.begin(q.jobId);
        const result = Object.assign(complete(q), { cachedClips: value });
        expect(h.update(q.jobId, result as Update)).toEqual({
          state: "complete",
        });
        expect(() => h.estimate(scout("deep"))).toThrow(/No additional clips/);
        expect(h.budget().heldMicros).toBe(0);
      }),
  );
  it("admits concurrent lookups from both sides once, publishing both profiles to the paying team", async () => {
    const left = scout(),
      right = { ...scout(), fixture: reverse };
    const ceiling = await run(
      ({ estimate }) => estimate(left).quote.totalMicros,
    );
    const replies = await Promise.all(
      [left, right, left].map((request) =>
        run(({ commit }) => commit(request, ceiling)),
      ),
    );
    expect(replies.filter((r) => r.dispatch)).toHaveLength(1);
    const q = replies.find((r) => r.dispatch)?.quote;
    if (!q) throw new Error("Expected one reservation");
    for (const r of replies)
      expect(r.quote).toEqual({ ...q, duplicate: !r.dispatch });
    await run(({ sql, begin, update, budget, view, reserve, estimate }) => {
      expect(budget().heldMicros).toBe(q.totalMicros);
      expect(begin(q.jobId).request.assignment.numbers).toEqual([]);
      expect(update(q.jobId, complete(q))).toEqual({ state: "complete" });
      expect(
        view()
          .scouts.map((s) => s.name)
          .sort(),
      ).toEqual(["North", "South"]);
      expect(view().players).toEqual([]);
      expect(view("u").scouts).toEqual([]);
      const paid = totalCost(report(q).usage);
      for (const request of [left, right, { ...scout(), fixture: reverse }]) {
        const receipt = {
          jobId: q.jobId,
          duplicate: true,
          state: "settled",
          totalMicros: paid,
        };
        expect(estimate(request).quote).toMatchObject(receipt);
        const replay = reserve(request);
        expect(replay.dispatch).toBeUndefined();
        expect(replay.quote).toMatchObject(receipt);
      }
      expect(jobs(sql, "t")).toHaveLength(1);
      expect(budget()).toMatchObject({
        heldMicros: 0,
        spent: { downloads: 2, footageMinutes: 20 },
      });
    });
  });

  it("refuses to relabel, retime or reuse an expired Medium packet without changing the original", () =>
    run((h) => {
      const first = finishMedium(h);
      const deep = scout("deep");
      const original = h.budget();
      const changed = [
        { ...deep, fixture: reverse },
        { ...deep, fixture: { ...fixture, minutes: 61 } },
        {
          ...deep,
          assignment: { ...deep.assignment, expectedSide: "away" as const },
        },
        {
          ...deep,
          assignment: {
            ...deep.assignment,
            colors: { ...colors, home: { ...colors.home, primary: "#ffffff" } },
          },
        },
      ];
      for (const r of changed)
        expect(() => h.commit(r, Number.MAX_SAFE_INTEGER)).toThrow(InputError);
      expect(() =>
        h.estimate(deep, { ...captain, now: now + 7 * 86400 }),
      ).toThrow(InputError);
      expect(h.budget()).toEqual(original);
      expect(
        h.sql.exec("SELECT id,active,cache FROM hone_jobs").toArray(),
      ).toEqual([{ id: first.jobId, active: 1, cache: 1 }]);
      expect(h.estimate({ ...deep, recording: undefined }).quote.upgrade).toBe(
        true,
      );
    }));

  it("restores the cached timestamps and prices only new Deep clips, even if a client resends sources", async () => {
    const medium = await run((h) => {
      const q = h.reserve(scout()).quote;
      h.begin(q.jobId);
      h.update(q.jobId, { ...complete(q), cachedClips: 40 });
      return q;
    });
    await evictDurableObject(workshop());
    const deep = await run(({ sql, tx, reserve }) => {
      const feed = upload(sql);
      const invalid = { ...scout("deep"), skills: true as const };
      expect(() => reserve(invalid)).toThrow(InputError);
      const { quote, dispatch } = reserve({ ...scout("deep"), feeds: [feed] });
      expect(quote).toMatchObject({
        upgrade: true,
        protocol: 3,
        clips: 40,
        openaiMicros: 40 * pair,
        anthropicMicros: 0,
        summary: false,
        downloads: 0,
        downloadMinutes: 0,
        footageMinutes: 0,
        processingMicros: 0,
        recordingMicros: 0,
      });
      expect(dispatch).toMatchObject({
        previous: medium.jobId,
        startsAt,
        endsAt,
        request: { feeds: [] },
      });
      expect(dispatch?.request.recording).toBeUndefined();
      const stored = sql
        .exec<{ request: string }>(
          "SELECT request FROM hone_budget_jobs WHERE job_id=?",
          quote.jobId,
        )
        .one();
      const billing = JSON.parse(stored.request);
      expect(billing.rankedClips).toBe(medium.clips + 40);
      expect(billing).not.toHaveProperty("profile");
      expect(billing).not.toHaveProperty("screenWindows");
      expect(
        sql.exec("SELECT job FROM hone_uploads WHERE id=?", feed.id).one().job,
      ).toBeNull();
      expect(() => tx(() => withdraw(sql, captain, medium.jobId))).toThrow(
        InputError,
      );
      return quote;
    });
    await evictDurableObject(workshop());
    await run(({ sql, begin, update, budget, view, tx, reserve }) => {
      const restored = begin(deep.jobId);
      expect(restored).toMatchObject({
        previous: medium.jobId,
        startsAt,
        endsAt,
        request: { assignment: { colors, expectedSide: "home" } },
      });
      expect(restored.request.recording).toBeUndefined();
      expect(sources(restored)).toEqual([]);
      expect(restored.quote).not.toHaveProperty("screenWindows");
      expect(restored.quote).not.toHaveProperty("profile");
      const payload = envelope(restored, runtime);
      expect(payload).toMatchObject({
        upgrade: true,
        maxClips: 40,
        openaiMicros: 40 * pair,
      });
      expect(payload).not.toHaveProperty("profile");
      expect(payload).not.toHaveProperty("screenWindows");
      const done = complete(deep, 912.5, 40);
      expect(done.result).not.toHaveProperty("screening");
      expect(() => update(deep.jobId, complete(deep, 912.5, 41))).toThrow(
        InputError,
      );
      const screening = screen(report(medium, 912.5, 1));
      expect(() =>
        update(deep.jobId, { ...done, result: { ...done.result, screening } }),
      ).toThrow(InputError);
      expect(budget().heldMicros).toBe(deep.totalMicros);
      expect(update(deep.jobId, done)).toEqual({
        state: "complete",
      });
      const displayed = videoJobs(sql, "t").find((j) => j.id === deep.jobId);
      expect(displayed?.coverage).toStrictEqual(done.result.coverage);
      expect(displayed?.additionalReviews).toBe(40);
      expect(
        videoJobs(sql, "t").find((j) => j.id === medium.jobId)?.coverage
          ?.screening,
      ).toMatchObject({
        frames: 1200,
        windows: 150,
        reviewed: medium.clips,
      });
      expect(
        sql.exec("SELECT source,at FROM hone_clips ORDER BY at").toArray(),
      ).toEqual([
        { source: "medium", at: 600 },
        { source: "deep", at: 912.75 },
      ]);
      expect(budget()).toMatchObject({
        heldMicros: 0,
        spent: { downloads: 2, downloadMinutes: 60, footageMinutes: 20 },
      });
      expect(reserve(scout())).toMatchObject({
        quote: { jobId: deep.jobId, duplicate: true },
      });
      const profiles = view().scouts;
      expect(profiles).toHaveLength(2);
      for (const s of profiles) {
        expect(s.played).toBe(1);
        expect(s.findings[0]).toMatchObject({ seen: 2, hits: 2 });
        expect(s.findings[0]?.games).toHaveLength(1);
      }
      const paths = tx(() => withdraw(sql, captain, medium.jobId));
      expect(paths.sort()).toEqual(
        [medium, deep]
          .flatMap((q) => [
            cachePath(guildId, "t", q.jobId),
            clipPath(guildId, "t", q.jobId, q.level),
            stillsPath(guildId, "t", q.jobId, q.level),
          ])
          .sort(),
      );
      expect(view().scouts).toEqual([]);
      expect(jobs(sql, "t").map((j) => j.state)).toEqual([
        "withdrawn",
        "withdrawn",
      ]);
    });
  });

  it("retains the Medium result when no additional reviews qualify", () =>
    run((h) => {
      const first = finishMedium(h);
      const deep = h.reserve({ ...scout("deep"), recording: undefined }).quote;
      h.begin(deep.jobId);
      const done = complete(deep);
      done.result = {
        ...done.result,
        clips: [],
        reviewed: 0,
        verificationMicros: 0,
        usage: { ...emptyUsage(), attemptMicros: deep.attemptMicros },
      };
      expect(h.update(deep.jobId, done)).toEqual({ state: "failed" });
      expect(
        h.sql
          .exec("SELECT active,cache FROM hone_jobs WHERE id=?", first.jobId)
          .one(),
      ).toEqual({ active: 1, cache: 1 });
      expect(h.budget()).toMatchObject({
        heldMicros: 0,
        spentMicros: totalCost(report(first).usage) + deep.attemptMicros,
      });
      expect(h.view().scouts).toHaveLength(2);
    }));

  it("never dispatches or reserves a second time for an unconfirmed debit after eviction", async () => {
    const req = scout();
    const q = await run(({ reserve, begin, update }) => {
      const { quote } = reserve(req);
      begin(req.id);
      expect(
        update(req.id, {
          action: "failed",
          uncertain: true,
          usage: emptyUsage(),
        }),
      ).toEqual({ state: "uncertain" });
      return quote;
    });
    await evictDurableObject(workshop());
    await run(({ sql, reserve, update, budget, tx }) => {
      for (const request of [req, { ...scout(), fixture: reverse }]) {
        const result = reserve(request);
        expect(result.dispatch).toBeUndefined();
        expect(result.quote).toMatchObject({ jobId: q.jobId, duplicate: true });
      }
      expect(() => reserve(scout("deep"))).toThrow(InputError);
      expect(() => tx(() => withdraw(sql, captain, req.id))).toThrow(
        InputError,
      );
      expect(update(req.id, { action: "begin" })).toEqual({
        state: "uncertain",
      });
      expect(update(req.id, complete(q))).toEqual({ state: "uncertain" });
      expect(
        creditBalance(sql, { teamId: "t", userId: null }, now),
      ).toMatchObject({ used: 0, reserved: 0, available: 300 });
      expect(jobs(sql, "t")).toMatchObject([
        { state: "uncertain", paidMicros: null, heldMicros: q.totalMicros },
      ]);
      expect(budget()).toMatchObject({
        spentMicros: 0,
        heldMicros: q.totalMicros,
        held: { downloads: 2 },
      });
    });
  });

  it("does not turn a duplicate from the other side into a funded retry after a confirmed failure", () =>
    run(({ reserve, commit, begin, update, budget }) => {
      const q = reserve(scout()).quote;
      const other = { ...scout(), fixture: reverse };
      expect(commit(other, q.totalMicros).quote).toMatchObject({
        duplicate: true,
        jobId: q.jobId,
      });
      begin(q.jobId);
      const usage = { ...emptyUsage(), attemptMicros: q.attemptMicros };
      expect(
        update(q.jobId, { action: "failed", uncertain: false, usage }),
      ).toEqual({ state: "failed" });
      const replay = commit(other, q.totalMicros);
      expect(replay.dispatch).toBeUndefined();
      expect(replay.quote).toMatchObject({ duplicate: true, jobId: q.jobId });
      expect(budget()).toMatchObject({
        heldMicros: 0,
        spentMicros: q.attemptMicros,
      });
      const replacement = reserve(scout()).quote;
      expect(replacement.jobId).not.toBe(q.jobId);
      begin(replacement.jobId);
      expect(commit(other, q.totalMicros)).toEqual(replay);
      expect(replay.quote).toMatchObject({
        state: "settled",
        totalMicros: q.attemptMicros,
      });
      expect(() =>
        commit({ ...other, level: "deep" }, q.totalMicros),
      ).toThrowError(expect.objectContaining({ code: "conflict" }));
      expect(budget()).toMatchObject({
        heldMicros: replacement.totalMicros,
        spentMicros: q.attemptMicros,
      });
    }));
});

describe("Team film lifecycle", () => {
  it.each(["practice", "scrimmage"])(
    "requires an explicit sweater color for each %s link before a hold",
    (kind) =>
      run(({ sql, estimate, commit, budget }) => {
        sql.exec("UPDATE games SET kind=?, home=NULL WHERE id='game'", kind);
        const r = own();
        const player = { ...skater, color: 1 };
        const second = { ...skater, number: 0, personId: "t-b", color: 16 };
        const check = (numbers: RunRequest["assignment"]["numbers"]) => ({
          ...r,
          assignment: { expectedSide: "home" as const, numbers },
        });
        for (const color of [undefined, null, false, "9", 0, -1, 1.5, 17]) {
          const bad = check([player, { ...second, color: color as number }]);
          expect(() => estimate(bad)).toThrow(/color/i);
          expect(() => commit(bad, Number.MAX_SAFE_INTEGER)).toThrow(/color/i);
        }
        expect(() =>
          estimate(
            check([
              player,
              { ...second, number: player.number, color: player.color },
            ]),
          ),
        ).toThrow(InputError);
        expect(
          estimate(check([player, { ...second, number: player.number }])).quote
            .duplicate,
        ).toBe(false);
        expect(budget().heldMicros).toBe(0);
        expect(jobs(sql, "t")).toEqual([]);
        expect(estimate(check([])).quote.duplicate).toBe(false);
        for (let color = 1; color <= 16; color++)
          expect(
            estimate(check([player, { ...second, color }])).quote.duplicate,
          ).toBe(false);
      }),
  );

  it.each(["practice", "scrimmage"])(
    "keeps two #0s separate through %s review, eviction, playback and dispute",
    async (kind) => {
      const r = own();
      const pair = [
        { ...skater, number: 0, color: 14 },
        { ...skater, personId: "t-b", number: 0, color: 11 },
      ];
      r.assignment = { expectedSide: "home", numbers: pair };
      await run(({ sql, reserve }) => {
        sql.exec("UPDATE games SET kind=?,home=NULL WHERE id='game'", kind);
        reserve(r);
      });
      await evictDurableObject(workshop());
      await run(({ sql, begin, update }) => {
        const job = begin(r.id);
        expect(job.request.assignment.numbers).toEqual([
          { number: 0, color: 11, goalie: false },
          { number: 0, color: 14, goalie: false },
        ]);
        const clip = (id: string, at: number, sweater?: number, number = 0) => {
          const c = report(job.quote, at).clips[0];
          if (!c?.reads[0]) throw Error("Missing clip");
          return {
            ...c,
            id,
            start: at - 0.25,
            end: at + 1.25,
            score: sweater === (kind === "practice" ? 14 : 11) ? 94 : 88,
            reads: [
              { ...c.reads[0], sweater, number, observed: sweater === 14 },
            ],
            samples: [
              {
                start: at,
                end: at + (sweater === 14 ? 1 : 0.5),
                control: "home" as const,
                sweater,
                number,
                visible: [number],
              },
            ],
          };
        };
        const unknown = clip("unknown", 120.5);
        const anonymous = {
          ...unknown,
          score: 99,
          reads: unknown.reads.map((r) => ({ ...r, number: null })),
          samples: [],
        };
        const clips = [
          anonymous,
          clip("blue", 120, 14),
          clip("purple", 121.75, 11),
          clip("missing", 160),
          clip("other", 180, 8),
          clip("encoded", 200, 11, 1400),
        ];
        const done = complete(job.quote, 120, clips.length);
        done.result.clips = clips;
        // The first three 1.5s cuts overlap, covering [119.75, 123).
        screen(done.result).reviewedSeconds = 3.25 + 3 * 1.5;
        expect(update(r.id, done)).toMatchObject({ state: "complete" });
        expect(
          sql.exec("SELECT jersey FROM hone_reads ORDER BY at").toArray(),
        ).toEqual([{ jersey: 1400 }, { jersey: 1100 }]);
      });
      await evictDurableObject(workshop());
      await run(({ sql }) => {
        const watch = (person: string) =>
          evidence(sql, "t", now, person, false);
        const blue = watch("t-a"),
          purple = watch("t-b");
        expect(blue.personal).toMatchObject([
          { key: "touch", seen: 1, hits: 1 },
        ]);
        expect(purple.personal).toMatchObject([
          { key: "touch", seen: 1, hits: 0 },
        ]);
        expect(blue.times?.[0]?.players).toMatchObject([
          { id: "t-a", control: 1000 },
        ]);
        expect(purple.times?.[0]?.players).toMatchObject([
          { id: "t-b", control: 500 },
        ]);
        const a = blue.personal[0]?.games[0]?.clips[0]?.id;
        const b = purple.personal[0]?.games[0]?.clips[0]?.id;
        if (!a || !b) throw Error("Missing private clips");
        const location = (person: string, clipId: string) =>
          clipLocation(sql, "t", now, person, false, undefined, clipId);
        expect(location("t-a", a)).not.toBeNull();
        expect(location("t-a", b)).toBeNull();
        expect(location("t-b", a)).toBeNull();
        expect(location("t-b", b)).not.toBeNull();
        sql.exec("UPDATE hone_numbers SET disputed=1 WHERE color=14");
        expect(location("t-a", a)).toBeNull();
        expect(location("t-b", b)).not.toBeNull();
        expect(watch("t-a").personal).toEqual([]);
        expect(watch("t-b").personal).toEqual(purple.personal);
      });
    },
  );

  it("restores only surviving practice links by number and role across eviction", async () => {
    const r = own();
    const skaters = [
      { ...skater, color: 1 },
      { personId: "t-b", number: 0, goalie: true, color: 16 },
    ];
    r.assignment = { expectedSide: "home", numbers: skaters };
    await run(({ sql, reserve }) => {
      sql.exec("UPDATE games SET kind='practice',home=NULL WHERE id='game'");
      const { dispatch } = reserve(r);
      const stored = sql
        .exec<{ request: string }>("SELECT request FROM hone_jobs")
        .one().request;
      expect(JSON.parse(stored).assignment).toStrictEqual({
        expectedSide: "home",
        numbers: [
          { number: 17, goalie: false, color: 1 },
          { number: 0, goalie: true, color: 16 },
        ],
      });
      expect(JSON.stringify(dispatch)).not.toMatch(/personId|t-a|t-b/);
    });
    await evictDurableObject(workshop());
    await run(({ sql, begin }) => {
      const numbers = () => begin(r.id).request.assignment.numbers;
      expect(numbers()).toStrictEqual([
        { number: 0, goalie: true, color: 16 },
        { number: 17, goalie: false, color: 1 },
      ]);
      sql.exec("UPDATE hone_numbers SET disputed=1 WHERE number=17");
      expect(numbers()).toStrictEqual([{ number: 0, goalie: true, color: 16 }]);
      sql.exec("UPDATE hone_numbers SET goalie=0 WHERE number=0");
      expect(numbers()).toStrictEqual([]);
    });
  });

  it("keeps legacy or ambiguous scrimmage assignments anonymous", () =>
    run(({ sql, reserve, begin }) => {
      sql.exec("UPDATE games SET kind='scrimmage',home=NULL WHERE id='game'");
      const r = own();
      r.assignment = {
        expectedSide: "home",
        numbers: [{ ...skater, color: 9 }],
      };
      reserve(r);
      const link = { number: 17, goalie: false };
      for (const stored of [
        [],
        [link],
        [{ ...link, color: 0 }],
        [{ ...link, color: "9" }],
        [
          { ...link, color: 9 },
          { ...link, color: 9 },
        ],
      ]) {
        sql.exec(
          "UPDATE hone_jobs SET request=json_set(request,'$.assignment.numbers',json(?))",
          JSON.stringify(stored),
        );
        expect(begin(r.id).request.assignment.numbers).toStrictEqual([]);
      }
    }));

  it("withholds late number-only reads, units and control on a legacy practice receipt", () =>
    run(({ sql, reserve, begin, update, view }) => {
      sql.exec("UPDATE games SET kind='practice',home=NULL WHERE id='game'");
      const r = own();
      r.assignment = {
        expectedSide: "home",
        numbers: [
          { ...skater, color: 9 },
          { personId: "t-b", number: 0, goalie: false, color: 16 },
        ],
      };
      const { quote } = reserve(r);
      sql.exec(
        "UPDATE hone_jobs SET request=json_set(request,'$.assignment.numbers',json_array())",
      );
      expect(begin(r.id).request.assignment.numbers).toStrictEqual([]);
      const done = complete(quote, 120, 3);
      const clip = done.result.clips[0];
      const read = clip?.reads[0];
      if (!clip || !read) throw new Error("Missing practice read");
      clip.samples = [
        { start: 120, end: 121, control: "home", number: 17, visible: [17] },
      ];
      done.result.clips.push(
        {
          ...clip,
          id: "unit",
          reads: [{ ...read, metric: "support", number: null, unit: [17, 0] }],
        },
        {
          ...clip,
          id: "anonymous",
          reads: [{ ...read, number: null }],
        },
      );
      screen(done.result).reviewedSeconds = 11;
      for (let i = 0; i < 2; i++)
        expect(update(r.id, done)).toEqual({
          state: "complete",
          discard: ["own", "unit"],
        });
      expect(sql.exec("SELECT jersey,unit FROM hone_reads").toArray()).toEqual([
        { jersey: null, unit: null },
      ]);
      expect(
        sql.exec("SELECT source,samples FROM hone_clips").toArray(),
      ).toEqual([{ source: "anonymous", samples: null }]);
      expect(view().personal).toEqual([]);
      expect(view().times).toBeUndefined();
    }));

  it("treats a regular goalie as a skater in a scrimmage and excludes goalie angles and reads", () =>
    run(({ sql, reserve, begin, update, view }) => {
      sql.exec(
        "UPDATE games SET kind='scrimmage',home=NULL,opponent='' WHERE id='game'",
      );
      sql.exec(
        "INSERT INTO player_kinds(person_id,team_id,kind,source,updated_by,updated_at) VALUES('t-a','t','goalie','self',?,?)",
        userId,
        now,
      );
      const r = {
        ...own(),
        assignment: {
          expectedSide: "home" as const,
          numbers: [{ ...skater, color: 14 }],
        },
      };
      expect(() =>
        reserve({
          ...r,
          assignment: {
            ...r.assignment,
            numbers: [{ ...skater, goalie: true, color: 14 }],
          },
        }),
      ).toThrow(InputError);
      const feed = upload(sql);
      expect(() =>
        reserve({ ...r, feeds: [{ ...feed, angle: "goalie" }] }),
      ).toThrow(InputError);
      const { quote } = reserve(r);
      const job = begin(r.id);
      expect(job.kind).toBe("scrimmage");
      expect(job.request.assignment).toEqual({
        expectedSide: "home",
        numbers: [{ number: 17, goalie: false, color: 14 }],
      });
      const done = complete(quote);
      const reads = done.result.clips[0]?.reads;
      if (!reads?.[0]) throw new Error("Missing skater read");
      reads[0].sweater = 14;
      reads.push({ ...reads[0], metric: "goalieSet" });
      expect(update(r.id, done)).toEqual({ state: "complete" });
      expect(view().personal.map((f) => f.key)).toEqual(["touch"]);
      expect(
        sql.exec("SELECT metric,jersey FROM hone_reads").toArray(),
      ).toEqual([{ metric: "touch", jersey: 1417 }]);
    }));

  it("releases unstarted reservations on suspension or expiration", () =>
    run(({ sql, reserve, update, budget }) => {
      const first = reserve(own()).quote;
      expect(update(first.jobId, { action: "begin" }, false)).toEqual({
        state: "cancelled",
      });
      const second = reserve(own()).quote;
      expect(
        update(second.jobId, { action: "begin" }, true, now + 1801),
      ).toEqual({ state: "cancelled" });
      expect(reservedWake(sql)).toEqual([]);
      expect(
        creditBalance(sql, { teamId: "t", userId: null }, now),
      ).toMatchObject({ used: 0, reserved: 0, available: 300 });
      expect(budget()).toMatchObject({
        spentMicros: 0,
        heldMicros: 0,
        remaining: { downloads: 2 },
      });
    }));

  it.each([
    [
      "team access revoked",
      "UPDATE team_hone SET plus_enabled=0 WHERE team_id='t'",
    ],
    ["side corrected", "UPDATE games SET home=0 WHERE id='game'"],
    ["opponent replaced", "UPDATE games SET opponent='East' WHERE id='game'"],
  ])("reconciles paid usage but withholds a late result with %s", (_, change) =>
    run(({ sql, reserve, begin, update, budget }) => {
      const q = reserve(own()).quote;
      begin(q.jobId);
      expect(update(q.jobId, { action: "check" }).allowed).toBe(true);
      sql.exec(change);
      expect(update(q.jobId, { action: "check" }).allowed).toBe(false);
      const done = complete(q);
      expect(update(q.jobId, done)).toEqual({ state: "cancelled" });
      const paidMicros = totalCost(done.result.usage);
      expect(jobs(sql, "t")).toMatchObject([
        { state: "cancelled", clips: 0, seen: 0, coverage: null, paidMicros },
      ]);
      expect(budget()).toMatchObject({
        spentMicros: paidMicros,
        heldMicros: 0,
      });
      expect(sql.exec("SELECT * FROM hone_clips").toArray()).toEqual([]);
      expect(
        creditBalance(sql, { teamId: "t", userId: null }, now),
      ).toMatchObject({ used: 15, reserved: 0 });
    }),
  );

  const off = "UPDATE team_hone SET plus_enabled=0 WHERE team_id='t'";
  it("keeps the credits spent for a withheld paid search with no review in it", () =>
    run(({ sql, reserve, begin, update }) => {
      const q = reserve(own()).quote;
      begin(q.jobId);
      sql.exec(off);
      expect(update(q.jobId, complete(q, undefined, 0))).toEqual({
        state: "cancelled",
      });
      expect(
        creditBalance(sql, { teamId: "t", userId: null }, now),
      ).toMatchObject({ used: 15, reserved: 0 });
    }));

  it.each([
    ["a stopped run after a team change", off, 500, "disabled", "usage", 15],
    [
      "a lost delivery after a team change",
      off,
      500,
      "delivery",
      "metered",
      15,
    ],
    ["a team change before any paid work", off, 0, "disabled", "usage", 0],
    ["a provider failure", "SELECT 1", 500, "delivery", "usage", 0],
    ["an unconfirmed provider failure", "SELECT 1", 500, "", "metered", 0],
    ["a search out of time", off, 500, "search_timeout", "usage", 0],
    [
      "an unconfirmed search out of time",
      off,
      500,
      "search_timeout",
      "metered",
      0,
    ],
    [
      "a withdrawn Hone+ grant",
      "UPDATE team_hone SET plus_granted=0 WHERE team_id='t'",
      500,
      "disabled",
      "usage",
      0,
    ],
  ])(
    "settles credits by cause after %s",
    (_, change, paid, error, seen, used) =>
      run(({ sql, reserve, begin, update }) => {
        const q = reserve(own()).quote;
        begin(q.jobId);
        const usage = { ...emptyUsage(), openaiMicros: paid };
        update(q.jobId, { action: "meter", usage });
        sql.exec(change);
        update(q.jobId, {
          action: "failed",
          uncertain: seen === "metered",
          ...(error && { error }),
          ...(seen === "usage" && { usage }),
        });
        expect(
          creditBalance(sql, { teamId: "t", userId: null }, now),
        ).toMatchObject({ used, reserved: 0 });
      }),
  );

  it.each([
    [
      "Hone+ is switched off and on",
      off,
      "UPDATE team_hone SET plus_enabled=1 WHERE team_id='t'",
      false,
    ],
    [
      "the goalie is blocked and unblocked",
      `INSERT OR IGNORE INTO people(id) VALUES('coach');
       INSERT OR IGNORE INTO profiles(discord_id,person_id) SELECT owner,'coach' FROM hone_jobs;
       INSERT OR IGNORE INTO profiles(discord_id,person_id) VALUES('them','t-a');
       INSERT INTO person_blocks(id,owner,target,source,blocked_at) SELECT 'b',owner,'them','player',1 FROM hone_jobs LIMIT 1`,
      "DELETE FROM person_blocks",
      true,
    ],
  ])(
    "ends repeated orders with the credits when %s",
    (_, change, back, goalie) =>
      run(({ storage }) => {
        const { sql, reserve, begin, update } = harness(storage, {
          ...runtime,
          HONE_VIDEO_POLICY: JSON.stringify([
            {
              ...rates,
              footageMinutes: 9000,
              downloads: 900,
              downloadMinutes: 9000,
            },
          ]),
        });
        const order = () => {
          const q = reserve(own()).quote;
          if (goalie) {
            sql.exec("UPDATE hone_numbers SET goalie=1 WHERE job=?", q.jobId);
            sql.exec(
              "UPDATE hone_jobs SET request=json_set(request,'$.goalieCamera',json('{}')) WHERE id=?",
              q.jobId,
            );
          }
          begin(q.jobId);
          sql.exec(change);
          update(q.jobId, {
            action: "failed",
            uncertain: false,
            usage: complete(q).result.usage,
            error: "disabled",
          });
          sql.exec(back);
        };
        for (let n = 0; n < 20; n++) order();
        expect(
          creditBalance(sql, { teamId: "t", userId: null }, now).used,
        ).toBe(300);
        expect(order).toThrow("credits");
      }),
  );

  it.each([
    ["a delivery refusal that the team then reverted", "disabled"],
    ["a cost nobody confirmed", undefined],
  ])("keeps the credits spent after %s", (_, error) =>
    run(({ sql, reserve, begin, update }) => {
      const q = reserve(own()).quote;
      begin(q.jobId);
      sql.exec(off);
      expect(update(q.jobId, { action: "check", delivery: true }).allowed).toBe(
        false,
      );
      sql.exec("UPDATE team_hone SET plus_enabled=1 WHERE team_id='t'");
      update(q.jobId, {
        action: "failed",
        ...(error
          ? {
              error,
              uncertain: false,
              usage: { ...emptyUsage(), openaiMicros: 500 },
            }
          : { uncertain: true }),
      });
      expect(
        creditBalance(sql, { teamId: "t", userId: null }, now),
      ).toMatchObject({ used: 15, reserved: 0 });
    }),
  );

  it("keeps the credits spent when the Team module is switched off", () =>
    run(({ sql, storage, reserve, begin }) => {
      const q = reserve(own()).quote;
      begin(q.jobId);
      commitReceipt(
        storage,
        { id: q.jobId, guildId, teamId: "t" },
        runtime,
        now,
        false,
        {
          action: "failed",
          uncertain: false,
          usage: { ...emptyUsage(), openaiMicros: 500 },
        },
        true,
      );
      expect(
        creditBalance(sql, { teamId: "t", userId: null }, now),
      ).toMatchObject({ used: 15, reserved: 0 });
    }));

  it.each(
    (
      [
        ["a broken link", "UPDATE games SET opponent='East' WHERE id='game'"],
        ["a lost goalie number", "UPDATE hone_numbers SET goalie=0"],
        ["a dispute", "UPDATE hone_numbers SET disputed=1"],
        [
          "a block",
          "INSERT OR IGNORE INTO people(id) VALUES('coach'); INSERT OR IGNORE INTO profiles(discord_id,person_id) SELECT owner,'coach' FROM hone_jobs; INSERT OR IGNORE INTO profiles(discord_id,person_id) VALUES('them','t-a'); INSERT OR IGNORE INTO person_blocks(id,owner,target,source,blocked_at) SELECT 'b',owner,'them','player',1 FROM hone_jobs",
        ],
      ] as [string, string][]
    ).flatMap(([name, change]) =>
      [false, true].map((uncertain) => ({ name, change, uncertain })),
    ),
  )(
    "keeps a goalie review’s credits spent after $name, uncertain $uncertain",
    ({ change, uncertain }) =>
      run(({ sql, reserve, begin, update }) => {
        const q = reserve(own()).quote;
        sql.exec("UPDATE hone_numbers SET goalie=1 WHERE job=?", q.jobId);
        sql.exec(
          "UPDATE hone_jobs SET request=json_set(request,'$.goalieCamera',json('{}')) WHERE id=?",
          q.jobId,
        );
        begin(q.jobId);
        sql.exec(change);
        update(q.jobId, {
          action: "failed",
          uncertain,
          ...(!uncertain && {
            usage: { ...emptyUsage(), openaiMicros: 500 },
          }),
        });
        expect(
          sql
            .exec(
              "SELECT state FROM credit_entries WHERE reference=?",
              `hone:${q.jobId}`,
            )
            .toArray(),
        ).toEqual([{ state: "used" }]);
      }),
  );

  it("holds a game in place while its review is in progress", () =>
    run(({ sql, tx, reserve, begin, update }) => {
      // Before the game, so only the review stands in the way of a change.
      const early = startsAt - 86400;
      const who: Who = {
        actorId: "me",
        access: { manager: true },
        rank: () => "captain",
      };
      const edit = (change: Parameters<typeof editGame>[4]) =>
        tx(() => editGame(sql, who, early, "game", change));
      const cancel = () => tx(() => cancelGame(sql, who, early, "game"));
      sql.exec(
        "UPDATE games SET local_date='2030-01-18',local_time='16:20',status='scheduled' WHERE id='game'",
      );
      const q = reserve(own()).quote;
      for (const state of ["reserved", "running"]) {
        if (state === "running") begin(q.jobId);
        for (const change of [
          { opponent: "East" },
          { date: "2030-02-01" },
          { minutes: 75 },
        ])
          expect(() => edit(change)).toThrow(
            /^Wait for the film review to finish\.$/,
          );
        expect(cancel).toThrow(/^Wait for the film review to finish\.$/);
        edit({ note: state });
      }
      update(q.jobId, { action: "failed", uncertain: true });
      edit({ opponent: "East" });
      cancel();
    }));

  it("projects a populated job history without amounts or internal failure details", () =>
    run(({ sql, reserve, begin, update }) => {
      const q = reserve(own()).quote;
      const projected = () => {
        const result = videoJobs(sql, "t");
        const fields = [
          "id",
          "gameId",
          "startsAt",
          "created",
          "level",
          "state",
          "title",
          "coverage",
          "error",
          "clips",
          "seen",
        ];
        expect(result).toHaveLength(1);
        expect(Object.keys(result[0] ?? {}).sort()).toEqual(fields.sort());
        return result[0];
      };
      expect(jobs(sql, "t")[0]?.heldMicros).toBeGreaterThan(0);
      expect(projected()?.error).toBeNull();
      begin(q.jobId);
      expect(update(q.jobId, { action: "failed", uncertain: true })).toEqual({
        state: "uncertain",
      });
      expect(projected()?.error).toBe("Analysis needs review.");
      sql.exec(
        "UPDATE hone_jobs SET state='failed',error='Private operator detail' WHERE id=?",
        q.jobId,
      );
      expect(projected()?.error).toBe("Analysis failed.");
      sql.exec(
        "UPDATE hone_jobs SET error='No recording found.' WHERE id=?",
        q.jobId,
      );
      expect(projected()?.error).toBe("No recording found.");
    }));

  it.each([
    [
      "an uploaded film",
      "This film can’t be read. Export it as MP4 and upload it again.",
    ],
    ["a recording", "Check the recording and its duration."],
    [
      "a recording",
      "This rink’s film is too large for a session this long. Choose a shorter session.",
      "too_long",
    ],
  ])("says when %s cannot be read", (film, says, error = "invalid_video") =>
    run(({ sql, reserve, begin, update }) => {
      const q = reserve(
        film === "a recording"
          ? own()
          : { ...own(), recording: undefined, feeds: [upload(sql)] },
      ).quote;
      begin(q.jobId);
      update(q.jobId, {
        action: "failed",
        uncertain: false,
        usage: emptyUsage(),
        error,
      });
      expect(videoJobs(sql, "t")[0]?.error).toBe(says);
    }),
  );

  it("keeps an uncertain debit attached to the surviving game after a schedule merge", () =>
    run(({ sql, tx, reserve, begin, update, budget }) => {
      const q = reserve({
        ...own(),
        recording: undefined,
        feeds: [upload(sql)],
      }).quote;
      begin(q.jobId);
      expect(update(q.jobId, { action: "failed", uncertain: true })).toEqual({
        state: "uncertain",
      });
      tx(() => {
        sql.exec(`INSERT INTO games(id,team_id,starts_at,ends_at,time_zone,local_date,local_time,opponent,home,source,status,created_at,updated_at)
        SELECT 'survivor',team_id,starts_at,ends_at,time_zone,local_date,local_time,opponent,home,source,status,created_at,updated_at FROM games WHERE id='game'`);
        runGameMerged(sql, "game", "survivor", now);
      });
      expect(jobs(sql, "t")).toMatchObject([
        { gameId: "survivor", state: "uncertain" },
      ]);
      const replay = reserve({ ...own(), gameId: "survivor" });
      expect(replay.quote).toMatchObject({ duplicate: true, jobId: q.jobId });
      expect(replay.dispatch).toBeUndefined();
      expect(budget().heldMicros).toBe(q.totalMicros);
    }));

  it.each(["over-budget", "reduced", "stale failed"] as const)(
    "keeps the %s provider receipt uncertain on redelivery",
    (scenario) =>
      run(({ storage, sql, reserve, begin, update, budget }) => {
        const q = reserve(own()).quote;
        begin(q.jobId);
        const ticket = { id: q.jobId, guildId, teamId: q.teamId };
        const done = complete(q);
        if (scenario === "over-budget") {
          done.result.usage.openaiMicros = q.openaiMicros + 1;
        } else {
          const usage = { ...done.result.usage };
          expect(update(q.jobId, { action: "meter", usage }).state).toBe(
            "running",
          );
          done.result.usage.openaiMicros--;
          // A malformed receipt must not mask the lower final meter.
          delete done.result.screening;
          expect(() => update(q.jobId, done)).toThrowError(
            expect.objectContaining({ code: "conflict" }),
          );
        }
        // A pre-upgrade runner may have already saved a failed receipt
        // with the lower total for redelivery after eviction.
        const receipt: Update =
          scenario === "stale failed"
            ? { action: "failed", uncertain: false, usage: done.result.usage }
            : done;
        for (let i = 0; i < 2; i++) {
          expect(
            commitReceipt(storage, ticket, runtime, now, true, receipt),
          ).toEqual({
            state: "uncertain",
          });
          expect(jobs(sql, "t")).toMatchObject([
            { state: "uncertain", clips: 0, seen: 0, coverage: null },
          ]);
          expect(budget()).toMatchObject({
            spentMicros: 0,
            heldMicros: q.totalMicros,
          });
        }
      }),
  );

  it("rolls back evidence if a final meter exceeds the hold", () =>
    run(({ sql, reserve, begin, update, budget }) => {
      const q = reserve(own()).quote;
      begin(q.jobId);
      const done = complete(q);
      done.result.usage.openaiMicros = q.openaiMicros + 1;
      expect(() => update(q.jobId, done)).toThrowError(
        expect.objectContaining({ code: "exceeded" }),
      );
      expect(jobs(sql, "t")).toMatchObject([
        { state: "running", clips: 0, seen: 0, coverage: null },
      ]);
      expect(budget()).toMatchObject({
        spentMicros: 0,
        heldMicros: q.totalMicros,
      });
      expect(update(q.jobId, complete(q))).toEqual({ state: "complete" });
    }));

  it("persists the selected clip and confirmed jersey once across eviction and duplicate completion", async () => {
    const q = await run(({ sql, reserve }) => {
      const { quote } = reserve(own());
      expect(
        sql
          .exec(
            "SELECT person_id,number,goalie FROM hone_numbers WHERE job=?",
            quote.jobId,
          )
          .one(),
      ).toEqual({ person_id: "t-a", number: 17, goalie: 0 });
      expect(
        sql.exec("SELECT request FROM hone_jobs").one().request,
      ).not.toContain("t-a");
      return quote;
    });
    await evictDurableObject(workshop());
    const done = complete(q, 599.75, 2);
    const best = done.result.clips[0];
    if (!best) throw new Error("Missing review");
    done.result.clips.unshift({ ...best, id: "alternate", score: 80 });
    screen(done.result).reviewedSeconds = 11;
    const paidMicros = totalCost(done.result.usage);
    const selected = await run(({ sql, begin, update }) => {
      const dispatch = begin(q.jobId);
      expect(dispatch.request.assignment.numbers).toEqual([
        { number: 17, goalie: false },
      ]);
      expect(JSON.stringify(dispatch)).not.toContain("t-a");
      expect(reservedWake(sql)).toEqual([]);
      expect(update(q.jobId, done)).toEqual({
        state: "complete",
        discard: ["alternate"],
      });
      const clip = sql
        .exec(`SELECT c.id,c.source,c.angle,c.start,c.end,c.at,r.at decision,r.jersey
        FROM hone_clips c JOIN hone_reads r ON c.id=r.clip`)
        .one();
      expect(clip).toMatchObject({
        source: "own",
        angle: "rink",
        start: 593.75,
        end: 604.75,
        at: 600,
        decision: 599.75,
        jersey: 17,
      });
      return clip.id;
    });
    await evictDurableObject(workshop());
    await run(({ sql, update, budget, view }) => {
      const revision = () =>
        sql.exec("SELECT gameday_revision FROM games WHERE id='game'").one()
          .gameday_revision;
      const previous = revision();
      expect(update(q.jobId, done)).toEqual({
        state: "complete",
        discard: ["alternate"],
      });
      expect(revision()).toBe(previous);
      expect(jobs(sql, "t")).toMatchObject([
        {
          state: "complete",
          coverage: done.result.coverage,
          clips: 1,
          seen: 1,
          heldMicros: 0,
          paidMicros,
        },
      ]);
      expect(view().personal[0]?.games[0]?.clips).toMatchObject([
        { id: selected, at: 599.75 },
      ]);
      expect(budget()).toMatchObject({
        heldMicros: 0,
        spentMicros: paidMicros,
      });
    });
  });

  it.each(["reserved", "running"])(
    "retires disputed assignments on a %s job before accepting a late result",
    async (state) => {
      const r = own();
      r.assignment = {
        expectedSide: "home",
        numbers: [{ ...skater, color: 14 }],
      };
      const q = await run(({ sql, tx, reserve, begin }) => {
        sql.exec("UPDATE games SET kind='scrimmage',home=NULL WHERE id='game'");
        sql.exec(
          "INSERT INTO game_film(game_id,person_id,report) VALUES ('game','t-a',?)",
          JSON.stringify({
            role: "skater",
            number: 17,
            url: "",
            seconds: 20,
            shifts: 1,
            longest: 20,
            goalsFor: 0,
            goalsAgainst: 0,
            partners: [],
          }),
        );
        const { quote } = reserve(r);
        if (state === "running") begin(r.id);
        tx(() =>
          challenge(sql, { ...captain, staff: false, personId: "t-a" }, "game"),
        );
        return quote;
      });
      await evictDurableObject(workshop());
      await run(({ sql, begin, update, view }) => {
        expect(
          sql.exec("SELECT disputed FROM hone_numbers WHERE job=?", r.id).one()
            .disputed,
        ).toBe(1);
        if (state === "reserved")
          expect(begin(r.id).request.assignment.numbers).toEqual([]);
        const done = complete(q, 120);
        const clip = done.result.clips[0];
        if (!clip?.reads[0]) throw Error("Missing observation");
        clip.reads[0].sweater = 14;
        clip.samples = [
          {
            start: 120,
            end: 120.8,
            number: 17,
            sweater: 14,
            control: "home",
            visible: [17],
          },
        ];
        expect(update(r.id, done)).toMatchObject({
          state: "complete",
          discard: ["own"],
        });
        expect(view().personal).toEqual([]);
        expect(view().times ?? []).toEqual([]);
        expect(sql.exec("SELECT * FROM hone_clips").toArray()).toEqual([]);
      });
    },
  );
  it("removes a disputed attribution and withdraws its media without losing official results or allowing old receipts to restore it", () =>
    run(({ sql, tx, reserve, begin, update, view, budget }) => {
      const r = own();
      const q = reserve(r).quote;
      begin(r.id);
      const done = complete(q);
      update(r.id, done);
      const id = view().personal[0]?.games[0]?.clips[0]?.id;
      if (!id) throw new Error("Expected a personal clip");
      const playback = () =>
        clipLocation(sql, "t", now, "t-a", false, undefined, id);
      expect(playback()).toEqual({ job: r.id, source: "own" });
      tx(() =>
        challenge(sql, { ...captain, personId: "t-a", staff: false }, "game"),
      );
      expect(playback()).toBeNull();
      expect(view().personal).toEqual([]);
      expect(
        sql.exec("SELECT disputed FROM hone_numbers WHERE job=?", r.id).one()
          .disputed,
      ).toBe(1);
      expect(() =>
        tx(() => withdraw(sql, { ...captain, teamId: "u" }, r.id)),
      ).toThrow(InputError);
      const withdrawOnce = () => tx(() => withdraw(sql, captain, r.id));
      expect(withdrawOnce()).toContain(clipPath(guildId, "t", r.id, "own"));
      expect(withdrawOnce()).toEqual([]);
      expect(update(r.id, done)).toEqual({ state: "withdrawn" });
      expect(() => reserve(r)).toThrow(InputError);
      for (const table of ["hone_clips", "hone_reads", "hone_numbers"])
        expect(sql.exec(`SELECT * FROM ${table}`).toArray()).toEqual([]);
      expect(
        sql
          .exec("SELECT goals FROM game_player_stats WHERE game_ref='game'")
          .one().goals,
      ).toBe(1);
      expect(
        sql.exec("SELECT state FROM rosters WHERE game_id='game'").one().state,
      ).toBe("published");
      expect(
        sql
          .exec(
            "SELECT subject FROM team_audit WHERE team_id='t' AND subject LIKE 'film-%' ORDER BY subject",
          )
          .toArray(),
      ).toEqual([
        { subject: "film-correction" },
        { subject: "film-withdrawal" },
      ]);
      const replacement = reserve({
        ...own(),
        recording: undefined,
        feeds: [upload(sql)],
      }).quote;
      expect(replacement.fixtureId).not.toBe(q.fixtureId);
      expect(replacement.duplicate).toBe(false);
      expect(budget()).toMatchObject({
        spentMicros: totalCost(done.result.usage),
        heldMicros: replacement.totalMicros,
      });
    }));
});

describe("Film authorizations survive schedule changes", () => {
  it("prevents game and club deletion from orphaning an unresolved debit", () =>
    run(({ sql, tx, reserve, update, begin, budget }) => {
      const who: Who = {
        access: { manager: false },
        rank: () => "captain",
        actorId: userId,
      };
      const q = reserve(own()).quote;
      const guard = () => {
        expect(() => tx(() => deleteGame(sql, who, "game"))).toThrow(
          /film review/,
        );
        expect(() => tx(() => removeTeamGames(sql, "t"))).toThrow(
          /film review/,
        );
        expect(budget().heldMicros).toBe(q.totalMicros);
        expect(jobs(sql, "t")).toHaveLength(1);
      };
      guard();
      begin(q.jobId);
      guard();
      update(q.jobId, { action: "failed", uncertain: true });
      guard();
    }));
  it("recognizes the same scheduled scout after a time correction or a manual lookup", () =>
    run(({ reserve, budget, begin, update }) => {
      const key = JSON.stringify(["provider", "league", "season", "game"]);
      const q = reserve({ ...scout(), fixture: { ...fixture, key } }).quote;
      begin(q.jobId);
      update(q.jobId, { action: "failed", uncertain: true });
      for (const match of [
        fixture,
        { ...fixture, key, startsAt: startsAt + 60 },
      ]) {
        const d = reserve({ ...scout(), fixture: match });
        expect(d.dispatch).toBeUndefined();
        expect(d.quote).toMatchObject({ jobId: q.jobId, duplicate: true });
      }
      expect(budget().heldMicros).toBe(q.totalMicros);
    }));
});
