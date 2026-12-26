import { runInDurableObject } from "cloudflare:test";
import { afterEach, expect, it, vi } from "vitest";
import type { Core } from "../src/core/module";
import type { Env } from "../src/env";
import { InputError } from "../src/errors";
import {
  minimumRunSeconds,
  processingWindow,
  rinkFilmMinutes,
} from "../src/team/coaching/budget-pricing";
import type { Runtime } from "../src/team/coaching/resources";
import { reviewOrder } from "../src/team/coaching/review-order";
import {
  type ScoutGame,
  scoutResponse,
  scoutSchedule,
} from "../src/team/coaching/scout";
import type { RunRequest } from "../src/team/coaching/video-api";
import { videoOperation } from "../src/team/coaching/video-service";
import { leagueSources } from "../src/team/league/source";
import { guildId, userId, workshop } from "./helpers";
import { outbound } from "./setup";

const teamId = "t";
const now = Date.parse("2030-01-29T12:00:00-08:00") / 1000;
const captain = {
  guildId,
  teamId,
  userId,
  now,
  staff: true,
  admin: false,
  review: false,
};
const sevenPM = Date.parse("2030-01-20T19:00:00-08:00") / 1000;
const normal = {
  perFeedHourMicros: 400_000,
  perIngestMicros: 5_000,
  perAttemptMicros: 75_000,
};
const low = {
  perFeedHourMicros: 60_000,
  perIngestMicros: 4_000,
  perAttemptMicros: 2_000,
};

function runtime(rates = normal): Runtime {
  return {
    HONE_PROCESSING: "on",
    HONE_OPENAI_API_KEY: "test-only",
    HONE_LIVEBARN_EMAIL: "test-only@example.invalid",
    HONE_LIVEBARN_PASSWORD: "test-only-password",
    HONE_VIDEO_POLICY: JSON.stringify([
      {
        guildId,
        teamId,
        month: "2030-01",
        verified: true,
        fixedMicros: 0,
        subscriptionMicros: 0,
        perGameMicros: 10_000,
        perDownloadMicros: 2_000,
        ...rates,
        openaiMicros: 100_000_000,
        footageMinutes: 960,
        downloads: 32,
        downloadMinutes: 960,
      },
    ]),
  };
}

function game(startsAt: number, surface = "East", minutes = 20): RunRequest {
  return {
    id: crypto.randomUUID(),
    level: "medium",
    fixture: { home: "North", away: "South", startsAt, minutes },
    recording: { venue: "Arena", surface, view: "pano" },
    feeds: [],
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

function run(test: (ctx: DurableObjectState) => void | Promise<void>) {
  return runInDurableObject(workshop(), (_, ctx) => {
    const { sql } = ctx.storage;
    sql.exec("INSERT INTO teams(id,name) VALUES (?, 'Local')", teamId);
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES (?,1,1)",
      teamId,
    );
    return test(ctx);
  });
}

function noHolds(sql: SqlStorage) {
  expect(sql.exec("SELECT id FROM hone_jobs").toArray()).toEqual([]);
  expect(sql.exec("SELECT job_id FROM hone_budget_jobs").toArray()).toEqual([]);
}

function order(
  storage: DurableObjectStorage,
  requests: RunRequest[],
  rates = normal,
) {
  return (confirmation?: string) =>
    storage.transactionSync(() =>
      reviewOrder(storage, captain, runtime(rates), [], requests, confirmation),
    );
}

afterEach(() => {
  expect(outbound).not.toHaveBeenCalled();
});

// Each recording needs whole half-hours. Both games need the 8:00 block.
it.each(["earlier", "later"])(
  "refuses a shared recording block at preview with the %s game first",
  (first) =>
    run(({ storage }) => {
      const games = [game(sevenPM + 3000), game(sevenPM + 4500)];
      if (first === "later") games.reverse();
      const submit = order(storage, games);
      expect(submit).toThrow(InputError);
      noHolds(storage.sql);
    }),
);

it.each([
  {
    label: "games meeting at a block boundary",
    offset: 1200,
    gap: 3600,
    surface: "East",
    blocks: 2,
  },
  {
    label: "adjacent games on different sheets",
    offset: 3000,
    gap: 1500,
    surface: "West",
    blocks: 2,
  },
])("reserves both $label once", ({ offset, gap, surface, blocks }) =>
  run(({ storage }) => {
    const start = sevenPM + offset;
    const games = [game(start), game(start + gap, surface)];
    const submit = order(storage, games);
    const { result } = submit();
    noHolds(storage.sql);
    expect(result.games.map((g) => g.downloads)).toEqual([blocks, blocks]);
    const { dispatch } = submit(result.confirmation);
    expect(dispatch.map((d) => d.id)).toEqual(games.map((g) => g.id));
    expect(submit(result.confirmation).dispatch).toEqual([]);
  }),
);

it.each([
  { label: "normal", rates: normal },
  { label: "low", rates: low },
])(
  "funds the longest scout through startup and the first review at $label rates",
  ({ rates }) =>
    run(({ storage }) => {
      const submit = order(
        storage,
        [game(sevenPM, "East", rinkFilmMinutes)],
        rates,
      );
      const { result: preview } = submit();
      expect(preview.games).toMatchObject([
        { clips: 48, downloads: 1, footageMinutes: rinkFilmMinutes },
      ]);
      noHolds(storage.sql);
      const { dispatch } = submit(preview.confirmation);
      expect(dispatch).toHaveLength(1);
      const job = dispatch[0];
      if (!job) throw new Error("Missing dispatch");
      expect(job.quote).toMatchObject({
        profile: "balanced",
        downloads: 1,
        clips: 48,
      });
      // The team's own film has the time of its record instead of context.
      expect(minimumRunSeconds({ ...job.quote, level: "own" })).toBe(
        135 + 195 + 150 + 120,
      );
      // Match processor/job.py, then allow a minute for startup and staging.
      const required = 135 + 195 + 150 + 2 * 180;
      expect(minimumRunSeconds(job.quote)).toBe(required);
      expect(processingWindow(job.quote) - 60_000).toBeGreaterThanOrEqual(
        required * 1000,
      );
    }),
);

// Use the registered schedule parser and an offline feed. The first page has
// one minute of cache life left when the captain reviews the two games.
function schedule(storage: DurableObjectStorage) {
  const source = leagueSources().find((s) =>
    s.scopes.schedule?.includes("results"),
  );
  const league = source?.league?.refs[0];
  if (!source || !league) throw new Error("Missing schedule source");
  const season = "81",
    { sql } = storage;
  const refs = [source.id, league, season];
  sql.exec(
    "INSERT INTO team_game_settings(team_id,game_minutes) VALUES(?,20)",
    teamId,
  );
  sql.exec(
    "INSERT INTO team_league_links(team_id,provider,league_ref,season_ref,league_team_ref,confirmed_by,confirmed_at) VALUES (?,?,?,?,'1','admin',1)",
    teamId,
    ...refs,
  );
  sql.exec(
    "INSERT INTO league_seasons(provider,league_ref,season_ref,discovered_at,state) VALUES (?,?,?,0,'imported')",
    ...refs,
  );
  for (const [n, name] of ["Local", "North", "South"].entries())
    sql.exec(
      "INSERT INTO league_teams(provider,league_ref,season_ref,league_team_ref,name,seen_at) VALUES(?,?,?,?,?,1)",
      ...refs,
      String(n + 1),
      name,
    );
  const unused = async () => {
    throw new Error("Unexpected league operation");
  };
  let request: { id: string; key: string; ttlMs: number } | undefined;
  const core: Core = {
    storage,
    league: {
      guildId,
      fetch: "full",
      feed: () => ({
        async request(_, id, { key, ttlMs }) {
          request = { id, key, ttlMs };
        },
        image: unused,
        scope: unused,
        status: unused,
        reserve: unused,
        forget: unused,
      }),
    },
  };
  async function refresh(at: number, surface: string, time: string, ref = "2") {
    const opponent = JSON.stringify([...refs, ref]);
    const poll = () => scoutSchedule(core, teamId, opponent, 2, at);
    expect((await poll()).pending).toBe(true);
    if (!request) throw new Error("Missing schedule request");
    const { id, key, ttlMs } = request;
    request = undefined;
    const body = [
      "Date,Time,Arena,Home Team,Away Team,Scoresheet",
      "2030-01-21,7:00 PM,East,North,South,/scoresheet-complete/21",
      `2030-01-20,${time},${surface},North,South,/scoresheet-complete/20`,
    ].join("\n");
    storage.transactionSync(() =>
      scoutResponse(
        core,
        id,
        {
          key,
          body,
          status: 200,
          fromCache: true,
          fetchedAt: at * 1000 - ttlMs + 60_000,
        },
        at,
      ),
    );
    const { games } = await poll();
    expect(games.map((g) => g.rink)).toEqual(["East", surface]);
    return games;
  }
  return { core, refresh };
}

function recorded({
  key,
  home,
  away,
  startsAt,
  minutes,
  rink,
}: ScoutGame): RunRequest {
  return {
    ...game(startsAt, rink),
    fixture: { key, home, away, startsAt, minutes },
  };
}

it.each([
  { change: "rink", surface: "West", time: "7:00 PM" },
  { change: "other club’s rink", surface: "West", time: "7:00 PM" },
  { change: "time", surface: "East", time: "7:30 PM" },
  { change: "nothing", surface: "East", time: "7:00 PM" },
])(
  "rechecks both recordings after a schedule refresh changes $change",
  ({ change, surface, time }) =>
    run(async (ctx) => {
      const { core, refresh } = schedule(ctx.storage);
      const who = { ...captain };
      const start = vi.fn(async () => {});
      const task = {
        ctx,
        core,
        access: () => who,
        schedule: vi.fn(async () => {}),
        env: {
          ...runtime(),
          HONE_RUNNERS: { getByName: () => ({ start }) },
        } as unknown as Env,
      };
      const initial = await refresh(who.now, "East", "7:00 PM");
      const requests = initial.map(recorded);
      const preview = await videoOperation(task, {
        action: "preview",
        requests,
      });
      if (!("confirmation" in preview)) throw new Error("Missing preview");
      noHolds(ctx.storage.sql);
      // Two clubs can have separately cached copies of the same schedule.
      const other = change === "other club’s rink";
      who.now += other ? 1 : 61;
      const current = await refresh(who.now, surface, time, other ? "3" : "2");
      expect(current.map((g) => g.key)).toEqual(initial.map((g) => g.key));
      const confirm = videoOperation(task, {
        action: "run",
        requests,
        confirmation: preview.confirmation,
      });
      if (change === "nothing") {
        await expect(confirm).resolves.toEqual(preview);
        expect(start).toHaveBeenCalledTimes(2);
      } else {
        await expect(confirm).rejects.toBeInstanceOf(InputError);
        noHolds(ctx.storage.sql);
        expect(task.schedule).not.toHaveBeenCalled();
        expect(start).not.toHaveBeenCalled();
        if (change === "rink") {
          const revised = current.map(recorded);
          const checked = await videoOperation(task, {
            action: "preview",
            requests: revised,
          });
          if (!("confirmation" in checked))
            throw new Error("Missing fresh preview");
          await expect(
            videoOperation(task, {
              action: "run",
              requests: revised,
              confirmation: checked.confirmation,
            }),
          ).resolves.toEqual(checked);
          expect(start).toHaveBeenCalledTimes(2);
        }
      }
    }),
);
