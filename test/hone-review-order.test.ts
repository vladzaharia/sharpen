import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from "vitest";
import type { Core } from "../src/core/module";
import type { Env } from "../src/env";
import { InputError } from "../src/errors";
import { lifecycle } from "../src/team/coaching/jobs";
import type { Runtime } from "../src/team/coaching/resources";
import { reviewOrder } from "../src/team/coaching/review-order";
import type { RunRequest } from "../src/team/coaching/video-api";
import { videoOperation } from "../src/team/coaching/video-service";
import type { CoachingActor } from "../src/team/coaching/view";
import { teamModule } from "../src/team/module";
import { guildId, nextId, userId, workshop } from "./helpers";
import { outbound } from "./setup";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

const now = Date.parse("2030-01-31T23:59:59-08:00") / 1000;
const captain: CoachingActor = {
  guildId,
  userId,
  teamId: "t",
  now,
  staff: true,
  admin: false,
  review: false,
};
const clubs = [
  { id: '["club","north"]', name: "North" },
  { id: '["club","south"]', name: "South" },
] as const;

function runtime(downloads = 32): Runtime {
  const rules = ["t", "u"].flatMap((teamId) =>
    ["2030-01", "2030-02"].map((month) => ({
      guildId,
      teamId,
      month,
      verified: true,
      fixedMicros: 0,
      subscriptionMicros: 0,
      perGameMicros: 10_000,
      perDownloadMicros: 2_000,
      perFeedHourMicros: 400_000,
      perIngestMicros: 5_000,
      perAttemptMicros: 75_000,
      openaiMicros: 100_000_000,
      anthropicMicros: 100_000_000,
      footageMinutes: 960,
      downloads,
      downloadMinutes: 960,
    })),
  );
  return {
    HONE_VIDEO_POLICY: JSON.stringify(rules),
    HONE_PROCESSING: "on",
    HONE_LIVEBARN_TOKEN: "test-only",
    HONE_LIVEBARN_EMAIL: "",
    HONE_LIVEBARN_PASSWORD: "",
    HONE_OPENAI_API_KEY: "test-only",
    HONE_ANTHROPIC_API_KEY: "test-only",
  };
}

function scout(day: number): RunRequest {
  return {
    id: crypto.randomUUID(),
    level: "medium",
    fixture: {
      key: JSON.stringify(["p", "l", "s", String(day)]),
      home: clubs[0].id,
      away: clubs[1].id,
      startsAt: now + 1 - day * 86400,
      minutes: 60,
    },
    feeds: [],
    recording: { venue: "Arena", surface: "East", view: "auto" },
    assignment: {
      expectedSide: "home",
      numbers: [],
      colors: {
        home: { primary: "#112233", secondary: "#ddeeff" },
        away: { primary: "#ccddee", secondary: "#332211" },
      },
    },
  };
}
function own(): RunRequest {
  return { ...scout(1), level: "own", gameId: "game", fixture: undefined };
}

function harness(storage: DurableObjectStorage) {
  const { sql } = storage;
  function submit(
    requests: RunRequest[],
    confirmation?: unknown,
    who = captain,
    env = runtime(),
  ) {
    const order = storage.transactionSync(() =>
      reviewOrder(storage, who, env, [...clubs], requests, confirmation),
    );
    // A strict allowlist checks both fresh reviews and replayed receipts.
    expect(order.result).toStrictEqual({
      teamId: who.teamId,
      confirmation: expect.stringMatching(
        /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i,
      ),
      games: requests.map(({ id, level }) => ({
        id,
        level,
        duplicate: expect.any(Boolean),
        upgrade: expect.any(Boolean),
        clips: expect.any(Number),
        downloads: expect.any(Number),
        downloadMinutes: expect.any(Number),
        footageMinutes: expect.any(Number),
      })),
    });
    if (confirmation === undefined) expect(order.dispatch).toEqual([]);
    return order;
  }
  function receipts(...ids: string[]) {
    const expected = ids.toSorted().map((id) => ({ id }));
    expect(sql.exec("SELECT id FROM hone_jobs ORDER BY id").toArray()).toEqual(
      expected,
    );
    expect(
      sql
        .exec("SELECT job_id AS id FROM hone_budget_jobs ORDER BY job_id")
        .toArray(),
    ).toEqual(expected);
  }
  return { storage, sql, submit, receipts };
}
const run = <T>(fn: (h: ReturnType<typeof harness>) => T) =>
  runInDurableObject(workshop(), (_, state) => fn(harness(state.storage)));

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
beforeEach(async () => {
  await run(({ sql }) => {
    seedTeam(sql, "t");
    seedTeam(sql, "u");
    seedGame(sql, "t", "game", 1, { a: [1, 0] });
    sql.exec("UPDATE games SET home=1 WHERE id='game'");
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES ('t',1,1),('u',1,1)",
    );
  });
});
afterEach(() => {
  expect(outbound).not.toHaveBeenCalled();
});

it("keeps prices inside the Workshop for the full captain flow with a funded team", async () => {
  await runInDurableObject(workshop(), async (_, ctx) => {
    const start = vi.fn(async () => {});
    const schedule = vi.fn(async () => {});
    const task = {
      ctx,
      core: {} as Core,
      access: () => captain,
      schedule,
      env: {
        ...runtime(),
        HONE_RUNNERS: { getByName: () => ({ start }) },
      } as unknown as Env,
    };
    const request = own();
    const submit = async (body?: Record<string, unknown>) => {
      const result = await videoOperation(task, body);
      expect(JSON.stringify(result)).not.toMatch(
        /"(?:\w*micros|budget|billed|finance|cost|currency|USD|price|ceiling|quote|rates)"\s*:/i,
      );
      return result;
    };
    expect(await submit()).toMatchObject({
      enabled: true,
      livebarn: true,
      jobs: [],
    });
    const action = { action: "preview", requests: [request] };
    await expect(submit({ ...action, ceiling: 1 })).rejects.toBeInstanceOf(
      InputError,
    );
    await expect(submit({ action: "quote", request })).rejects.toBeInstanceOf(
      InputError,
    );
    const preview = await submit(action);
    if (!("confirmation" in preview)) throw new Error("Expected video review");
    const run = {
      ...action,
      action: "run",
      confirmation: preview.confirmation,
    };
    await expect(submit({ ...run, ceiling: 1 })).rejects.toBeInstanceOf(
      InputError,
    );
    expect(start).not.toHaveBeenCalled();
    expect(await submit(run)).toEqual(preview);
    expect(await submit(run)).toMatchObject({ games: [{ duplicate: true }] });
    expect(await submit()).toMatchObject({
      jobs: [{ id: request.id, state: "reserved" }],
      used: { downloads: 2, footageMinutes: 60, downloadMinutes: 60 },
    });
    expect(schedule).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledExactlyOnceWith({
      guildId,
      teamId: captain.teamId,
      id: request.id,
    });
  });
});

it("previews one team game without a hold and dispatches once across Workshop restarts", async () => {
  const request = own();
  const preview = await run(({ submit, receipts }) => {
    const { result } = submit([request]);
    expect(result.games[0]).toMatchObject({
      duplicate: false,
      upgrade: false,
      downloads: 2,
      downloadMinutes: 60,
      footageMinutes: 60,
    });
    receipts();
    return result;
  });
  await evictDurableObject(workshop());
  const confirm = () =>
    run(({ submit }) => submit([request], preview.confirmation));
  const replies = await Promise.all([confirm(), confirm()]);
  expect(replies.flatMap((r) => r.dispatch.map((d) => d.id))).toEqual([
    request.id,
  ]);
  expect(replies.find((r) => r.dispatch.length)?.result.games).toEqual(
    preview.games,
  );
  expect(
    replies.find((r) => !r.dispatch.length)?.result.games[0]?.duplicate,
  ).toBe(true);
  await evictDurableObject(workshop());
  await run(({ submit, receipts }) => {
    const { result, dispatch } = submit([request], preview.confirmation);
    expect(dispatch).toEqual([]);
    expect(result.games[0]?.duplicate).toBe(true);
    receipts(request.id);
  });
});

it("binds a confirmation to the actor, team, Pacific month and exact ordered inputs", () =>
  run(({ submit, receipts }) => {
    const first = scout(1),
      second = scout(2);
    const requests = [first, second];
    const { confirmation } = submit(requests).result;
    for (const invalid of [null, "", crypto.randomUUID(), 0])
      expect(() => submit(requests, invalid)).toThrow(InputError);
    for (const change of [
      { userId: nextId() },
      { teamId: "u" },
      { now: now + 1 },
    ]) {
      expect(() =>
        submit(requests, confirmation, { ...captain, ...change }),
      ).toThrow(InputError);
    }
    const edits: RunRequest[][] = [
      [second, first],
      [first],
      [first, { ...second, id: crypto.randomUUID() }],
      [first, { ...second, level: "deep" }],
      [
        first,
        {
          ...second,
          recording: { venue: "Arena", surface: "West", view: "auto" },
        },
      ],
      [
        first,
        {
          ...second,
          assignment: { ...second.assignment, expectedSide: "away" },
        },
      ],
    ];
    for (const edit of edits)
      expect(() => submit(edit, confirmation)).toThrow(InputError);
    receipts();
    expect(submit(requests, confirmation).dispatch).toHaveLength(2);
  }));

it("rechecks staff access, team opt-in and recording availability at confirmation", () =>
  run(({ sql, submit, receipts }) => {
    const requests = [scout(1)];
    const { confirmation } = submit(requests).result;
    expect(() =>
      submit(requests, confirmation, { ...captain, staff: false }),
    ).toThrow(InputError);
    expect(() =>
      submit(requests, confirmation, captain, {
        ...runtime(),
        HONE_LIVEBARN_TOKEN: "",
      }),
    ).toThrow(InputError);
    sql.exec("UPDATE team_hone SET plus_enabled=0 WHERE team_id='t'");
    expect(() => submit(requests, confirmation)).toThrow(InputError);
    receipts();
  }));

it("accepts up to ten recording scouts and rejects empty, oversized and mixed orders", () =>
  run(({ submit, receipts }) => {
    const requests = Array.from({ length: 10 }, (_, i) => scout(i + 1));
    for (const bad of [
      [],
      [...requests, scout(11)],
      [own(), scout(1)],
      [scout(1), scout(1)],
    ])
      expect(() => submit(bad)).toThrow(InputError);
    const { confirmation } = submit(requests).result;
    receipts();
    const { dispatch } = submit(requests, confirmation);
    expect(dispatch.map((d) => d.id)).toEqual(requests.map((r) => r.id));
    receipts(...requests.map((r) => r.id));
  }));

it("allows one uploaded scout and only claims its source on confirmation", () =>
  run(({ sql, submit, receipts }) => {
    const id = crypto.randomUUID();
    sql.exec(
      "INSERT INTO hone_uploads(id,team_id,owner,created,bytes,parts,completed) VALUES (?,'t',?,?,4096,'[]',?)",
      id,
      userId,
      now,
      now,
    );
    const request: RunRequest = {
      ...scout(1),
      recording: undefined,
      feeds: [{ id, angle: "rink", offset: 0, seconds: 61 }],
    };
    const owner = () =>
      sql.exec("SELECT job FROM hone_uploads WHERE id=?", id).one().job;
    expect(() => submit([scout(2), request])).toThrow(InputError);
    const { result } = submit([request]);
    expect(result.games[0]).toMatchObject({
      downloads: 0,
      downloadMinutes: 0,
      footageMinutes: 2,
    });
    expect(owner()).toBeNull();
    receipts();
    expect(submit([request], result.confirmation).dispatch).toHaveLength(1);
    expect(owner()).toBe(request.id);
  }));

it("checks combined recording use even when each game would fit on its own", () =>
  run(({ submit, receipts }) => {
    const env = runtime(3);
    const first = scout(1),
      second = scout(2);
    for (const request of [first, second])
      expect(
        submit([request], undefined, captain, env).result.games[0]?.downloads,
      ).toBe(2);
    expect(() => submit([first, second], undefined, captain, env)).toThrow(
      InputError,
    );
    receipts();
  }));

it("rolls back the whole batch when another captain takes part of the available capacity", () =>
  run(({ submit, receipts }) => {
    const env = runtime(4);
    const batch = [scout(1), scout(2)];
    const { confirmation } = submit(batch, undefined, captain, env).result;
    const other = { ...captain, userId: nextId() };
    const single = scout(3);
    const review = submit([single], undefined, other, env).result;
    expect(
      submit([single], review.confirmation, other, env).dispatch,
    ).toHaveLength(1);
    expect(() => submit(batch, confirmation, captain, env)).toThrow(InputError);
    receipts(single.id);
  }));

it("keeps the submitted IDs on duplicate fixtures and reserves only new work on replay", () =>
  run(({ submit, receipts }) => {
    const prior = scout(1);
    submit([prior], submit([prior]).result.confirmation);
    const alias = scout(1),
      fresh = scout(2);
    const batch = [alias, fresh];
    const preview = submit(batch).result;
    expect(preview.games.map((g) => g.duplicate)).toEqual([true, false]);
    receipts(prior.id);
    const committed = submit(batch, preview.confirmation);
    expect(committed.dispatch.map((d) => d.id)).toEqual([fresh.id]);
    expect(committed.result.games.map((g) => g.duplicate)).toEqual([
      true,
      false,
    ]);
    const replay = submit(batch, preview.confirmation);
    expect(replay.dispatch).toEqual([]);
    expect(replay.result.games.map((g) => g.duplicate)).toEqual([true, true]);
    receipts(prior.id, fresh.id);
  }));

it("requires the latest preview even when the request did not change", () =>
  run(({ submit, receipts }) => {
    const batch = [scout(1)];
    const first = submit(batch).result;
    const latest = submit(batch).result;
    expect(() => submit(batch, first.confirmation)).toThrow(InputError);
    receipts();
    expect(submit(batch, latest.confirmation).dispatch).toHaveLength(1);
  }));

it("requires a fresh confirmation if an own recording moves to another day with the same duration", () =>
  run(({ sql, submit, receipts }) => {
    const requests = [own()];
    const { confirmation } = submit(requests).result;
    sql.exec(
      "UPDATE games SET starts_at=starts_at+86400,ends_at=ends_at+86400 WHERE id='game'",
    );
    expect(() => submit(requests, confirmation)).toThrow(InputError);
    receipts();
    const moved = submit(requests).result;
    sql.exec("UPDATE games SET rink='West rink' WHERE id='game'");
    expect(() => submit(requests, moved.confirmation)).toThrow(InputError);
    receipts();
    const fresh = submit(requests).result;
    expect(submit(requests, fresh.confirmation).dispatch).toHaveLength(1);
  }));

it("rolls back an earlier hold when the last duplicate becomes new work", () =>
  run(({ storage, sql, submit, receipts }) => {
    const prior = scout(1);
    submit([prior], submit([prior]).result.confirmation);
    const batch = [scout(2), scout(1)];
    const preview = submit(batch).result;
    expect(preview.games.map((g) => g.duplicate)).toEqual([false, true]);
    const ticket = { guildId, teamId: captain.teamId, id: prior.id };
    const cancelled = storage.transactionSync(() =>
      lifecycle(sql, ticket, runtime(), now, false, { action: "begin" }),
    );
    expect(cancelled.state).toBe("cancelled");
    expect(() => submit(batch, preview.confirmation)).toThrow(InputError);
    receipts(prior.id);
    const fresh = submit(batch).result;
    expect(fresh.games.map((g) => g.duplicate)).toEqual([false, false]);
    expect(submit(batch, fresh.confirmation).dispatch).toHaveLength(2);
  }));
