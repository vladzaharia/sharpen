import { afterAll, beforeAll, describe, expect, it } from "vitest";
import preview from "./fixtures/khl/g53470_game_53470_preview.html?raw";
import scoresheet from "./fixtures/khl/g53470_game_53470_scoresheet_complete.html?raw";
import summary from "./fixtures/khl/g53470_game_53470_summary.html?raw";
import teamStats from "./fixtures/khl/g53470_game_53470_team_stats.html?raw";
import roster from "./fixtures/khl/team_roster.sample.html?raw";
import corrected from "./fixtures/league-replay/site/schedule-corrected.csv?raw";
import final from "./fixtures/league-replay/site/schedule-final.csv?raw";
import open from "./fixtures/league-replay/site/schedule-open.csv?raw";
import suspensions1 from "./fixtures/league-replay/site/suspensions-p1.html?raw";
import suspensions2 from "./fixtures/league-replay/site/suspensions-p2.html?raw";
import ticker from "./fixtures/league-replay/site/ticker-final.json?raw";
import tickerOpen from "./fixtures/league-replay/site/ticker-open.json?raw";
import { admin, workshop } from "./helpers";
import {
  type Delivery,
  type Snapshot,
  START,
  Timeline,
  tappedTeamModule,
} from "./helpers/league-timeline";
import { expectLogs } from "./setup";
import { useTeamModule } from "./team-stub";

/**
 * L00: one timeline of today's league sync, pinned step by step. Each step
 * changes the fixture site, then runs both objects' alarms up to its time.
 * Two files pin it in fixtures/league-replay: `NN-<step>.sent.json` right
 * after the step's first Workshop tick, while its requests wait in the feed,
 * and `NN-<step>.json` once everything due has been sent and delivered. Each
 * records the sections changed since the previous checkpoint. The first is
 * complete. Each changed KV entry, domain table or feed section replaces its
 * previous value in full. $removed lists keys that disappeared.
 * The files change only with `vitest run test/league-replay.test.ts -u`;
 * without it a missing file fails the test.
 */
const deliveries: Delivery[] = [];
let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(tappedTeamModule(deliveries));
});
afterAll(() => restore());

const at = (iso: string) => Date.parse(iso);
const SCHEDULE = "/hlm/schedule_export.asp?season=2132&team=9939";
const ORCAS_LOGO = "/hockey/images/teamlogos100/Orcas-Logo.png";
/** A PNG header of the given size: enough for the logo check, which reads only the header. */
const png = (size: number) =>
  Uint8Array.from([
    ...[137, 80, 78, 71, 13, 10, 26, 10],
    ...[0, 0, 0, 13, 73, 72, 68, 82],
    ...[0, 0, 0, size, 0, 0, 0, size],
    ...[8, 6, 0, 0, 0, 0, 0, 0, 0],
  ]);

type Step = {
  name: string;
  until: number;
  officialScore?: [ours: number, theirs: number];
  /** What changes before the step's alarms run: the site, a link, a button. */
  setup?: (t: Timeline) => Promise<void> | void;
};
const steps: Step[] = [
  {
    name: "link-and-import",
    until: START + 30 * 60 * 1000,
    async setup(t) {
      const { site } = t;
      site.serve(SCHEDULE, open);
      // The sample roster is another team's page: it is ours here.
      site.serve(
        "/team/9939/roster/?season=2132",
        roster.replaceAll("20890", "9939"),
      );
      site.serve("/game/53470/preview", preview);
      site.serve("/hockey/images/teamlogos100/McPucks24.png", {
        body: png(100),
        type: "image/png",
      });
      // The opponent's logo fails until the next league day.
      site.serve(ORCAS_LOGO, { status: 500 });
      site.serve("/suspensions/?page=1", suspensions1);
      site.serve("/suspensions/?page=2", suspensions2);
      await t.link({ leagueRef: "9941", seasonRef: "2132", teamRef: "9939" });
    },
  },
  {
    name: "logo-failing",
    until: at("2030-01-02T06:00:00Z"),
    async setup() {
      expect(
        await workshop().submitTeam(admin, {
          action: "season-start",
          season: "2132",
          requestId: "00000000-0000-4000-8000-000000000099",
        }),
      ).toMatchObject({ result: { started: true } });
    },
  },
  {
    name: "morning-check",
    until: at("2030-01-02T14:30:00Z"),
    setup: (t) =>
      t.site.serve(ORCAS_LOGO, { body: png(120), type: "image/png" }),
  },
  { name: "pre-game-check", until: at("2030-01-02T17:30:00Z") },
  {
    name: "ticker-t1",
    until: at("2030-01-03T01:00:00Z"),
    setup: (t) => t.site.serve("/hlm/ticker_api.php", tickerOpen),
  },
  { name: "ticker-t2", until: at("2030-01-03T02:00:00Z") },
  {
    name: "ticker-t3",
    officialScore: [4, 2],
    until: at("2030-01-03T03:30:00Z"),
    setup(t) {
      t.site.serve("/hlm/ticker_api.php", ticker);
      t.site.serve(SCHEDULE, final);
    },
  },
  {
    name: "sheet-r12",
    until: at("2030-01-03T13:00:00Z"),
    setup(t) {
      t.site.serve("/game/53470/summary", summary);
      t.site.serve("/scoresheet-complete/53470", scoresheet);
      t.site.serve("/game/53470/team-stats", teamStats);
    },
  },
  { name: "sheet-r48", until: at("2030-01-05T01:00:00Z") },
  {
    name: "late-csv",
    until: at("2030-01-05T14:30:00Z"),
    setup: (t) => t.site.serve(SCHEDULE, corrected),
  },
  {
    name: "schedule-404-streak",
    until: at("2030-01-06T18:00:00Z"),
    setup: (t) => t.site.remove(SCHEDULE),
  },
  {
    name: "sync-now",
    until: at("2030-01-06T19:00:00Z"),
    async setup(t) {
      t.site.serve(SCHEDULE, corrected);
      const requestId = "00000000-0000-4000-8000-000000000001";
      const first = await t.syncNow(requestId);
      expect(first).toHaveProperty("result");
      expect(await t.syncNow(requestId)).toEqual(first);
    },
  },
  { name: "probe", until: at("2030-01-14T15:00:00Z"), officialScore: [4, 3] },
  {
    name: "check-again",
    until: at("2030-01-15T15:00:00Z"),
    async setup(t) {
      const requestId = "00000000-0000-4000-8000-000000000002";
      const first = await t.checkAgain(requestId, "53470");
      expect(first).toHaveProperty("result");
      expect(await t.checkAgain(requestId, "53470")).toEqual(first);
      // A second press the same day asks for nothing more.
      expect(
        await t.checkAgain("00000000-0000-4000-8000-000000000003", "53470"),
      ).toHaveProperty("error");
    },
  },
  {
    name: "retire-on-deploy",
    until: at("2030-01-15T16:00:00Z"),
    setup: (t) =>
      t.deployWithOldJobs([
        {
          id: "schedule-check:t1:2132:d2030-01-16",
          kind: "schedule-check",
          state: "due",
        },
        {
          id: "results:game-old:1893629700:t1",
          kind: "results",
          state: "waiting",
        },
        {
          id: "game-sheet:game-old:r12:summary",
          kind: "game-sheet",
          state: "due",
        },
      ]),
  },
];

const file = (index: number, step: Step, phase: "sent" | "settled") =>
  `./fixtures/league-replay/${String(index + 1).padStart(2, "0")}-${step.name}${phase === "sent" ? ".sent" : ""}.json`;
const committed = import.meta.glob<string>("./fixtures/league-replay/*.json", {
  eager: true,
  query: "?raw",
  import: "default",
});

function changes(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
) {
  const changed = Object.fromEntries(
    Object.entries(after).filter(
      ([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key]),
    ),
  );
  const removed = Object.keys(before).filter(
    (key) => !Object.hasOwn(after, key),
  );
  if (removed.length) changed.$removed = removed;
  return changed;
}

function checkpoint(snapshot: Snapshot, previous?: Snapshot) {
  if (!previous) return snapshot;
  const changed = changes(previous, snapshot);
  for (const group of ["kv", "domain", "feed"] as const)
    if (Object.hasOwn(changed, group))
      changed[group] = changes(previous[group], snapshot[group]);
  return changed;
}

type Hooks = {
  /** Between the step's first tick and the feed sending its requests. */
  inFlight?: (t: Timeline) => Promise<void>;
  /** After the step's settled snapshot is pinned. */
  settled?: (
    t: Timeline,
    snapshot: Snapshot,
    delivered: Delivery[],
  ) => Promise<void>;
  /** Before a step's setup. */
  before?: (t: Timeline, index: number) => Promise<void>;
};

async function replay(hooks?: Hooks) {
  let previous: Snapshot | undefined;
  const pinned = new Map<string, ReturnType<typeof checkpoint>>();
  function pin(snapshot: Snapshot, path: string) {
    pinned.set(path, checkpoint(snapshot, previous));
    previous = snapshot;
  }

  deliveries.length = 0;
  const t = new Timeline(deliveries);
  for (const [index, step] of steps.entries()) {
    await hooks?.before?.(t, index);
    const from = deliveries.length;
    await step.setup?.(t);
    if (await t.tick(step.until)) {
      pin(await t.snapshot(step.name), file(index, step, "sent"));
      await hooks?.inFlight?.(t);
    }
    await t.settle(step.until);
    const snapshot = await t.snapshot(step.name);
    if (step.officialScore) {
      expect(
        snapshot.domain.games?.find((game) => game.game_ref === "53470"),
      ).toMatchObject({
        status: "final",
        result_source: "league",
        goals_for: step.officialScore[0],
        goals_against: step.officialScore[1],
      });
    }
    pin(snapshot, file(index, step, "settled"));
    await hooks?.settled?.(t, snapshot, deliveries.slice(from));
  }

  expect(
    Object.keys(committed).filter((path) => !pinned.has(path)),
    "stale replay fixtures",
  ).toEqual([]);
  // Only the uninterrupted run authors fixtures, after the timeline succeeds.
  // Restart and redelivery must match it even during an explicit update.
  const update =
    !hooks &&
    (expect.getState().snapshotState as unknown as { _updateSnapshot: string })
      ._updateSnapshot === "all";
  for (const [path, current] of pinned) {
    if (update) {
      const text = `${JSON.stringify(current, null, 2)}\n`;
      await expect(text).toMatchFileSnapshot(path);
      committed[path] = text;
    } else {
      expect(Object.hasOwn(committed, path), `${path} is committed`).toBe(true);
      expect(current, path).toStrictEqual(
        JSON.parse(committed[path] as string),
      );
    }
  }
}

describe("league replay", { timeout: 60_000 }, () => {
  // The past games' sheets are read in the quiet, and each such read is logged.
  it("replays the timeline to the committed snapshots", () => {
    expectLogs("league_background");
    return replay();
  });

  it("reaches the same snapshots when both objects restart before every step and with requests in flight", () => {
    expectLogs("league_background");
    return replay({
      before: async (t, index) => {
        if (index > 0) await t.restart();
      },
      inFlight: (t) => t.restart(),
    });
  });

  it("changes nothing when a step's deliveries and an earlier batch arrive again", () => {
    expectLogs("league_background");
    let stale: Delivery[] = [];
    return replay({
      settled: async (t, once, delivered) => {
        // This step's deliveries again, and the first step's, now stale.
        const repeated = [...delivered, ...stale];
        await t.redeliver(repeated);
        if (!stale.length) stale = delivered;
        const twice = await t.snapshot(once.step);
        // The tapped module sees the inputs again, but they send nothing.
        expect(twice.feed.delivered).toHaveLength(repeated.length);
        expect(twice).toStrictEqual({
          ...once,
          discord: [],
          feed: {
            ...once.feed,
            fetched: [],
            unrouted: [],
            delivered: twice.feed.delivered,
          },
        });
      },
    });
  });
});
