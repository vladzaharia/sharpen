import { afterAll, beforeAll, describe, expect, it } from "vitest";
import preview from "./fixtures/khl/g53470_game_53470_preview.html?raw";
import scoresheet from "./fixtures/khl/g53470_game_53470_scoresheet_complete.html?raw";
import summary from "./fixtures/khl/g53470_game_53470_summary.html?raw";
import teamStats from "./fixtures/khl/g53470_game_53470_team_stats.synth.html?raw";
import roster from "./fixtures/khl/team_roster.sample.html?raw";
import corrected from "./fixtures/league-replay/site/schedule-corrected.csv?raw";
import final from "./fixtures/league-replay/site/schedule-final.csv?raw";
import open from "./fixtures/league-replay/site/schedule-open.csv?raw";
import suspensions1 from "./fixtures/league-replay/site/suspensions-p1.html?raw";
import suspensions2 from "./fixtures/league-replay/site/suspensions-p2.html?raw";
import ticker from "./fixtures/league-replay/site/ticker-final.json?raw";
import tickerOpen from "./fixtures/league-replay/site/ticker-open.json?raw";
import {
  type Delivery,
  type Snapshot,
  START,
  Timeline,
  tappedTeamModule,
} from "./helpers/league-timeline";
import { useTeamModule } from "./team-stub";

/**
 * L00: one timeline of today's league sync, pinned step by step. After each
 * step the Workshop's jobs and league keys and the feed's queue, responses and
 * sends are compared with the committed file in fixtures/league-replay, so a
 * change of a job id, a due time or a request shows as a diff of that file.
 * Regenerate the files with `vitest run test/league-replay.test.ts -u`.
 */
const deliveries: Delivery[] = [];
let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(tappedTeamModule(deliveries));
});
afterAll(() => restore());

const at = (iso: string) => Date.parse(iso);
const SCHEDULE = "/hlm/schedule_export.asp?season=2132&team=9939";
const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

type Step = { name: string; run: (t: Timeline) => Promise<void> };
const steps: Step[] = [
  {
    name: "link-and-import",
    async run(t) {
      const { site } = t;
      site.serve(SCHEDULE, open);
      // The sample roster is another team's page: it is ours here.
      site.serve(
        "/team/9939/roster/?season=2132",
        roster.replaceAll("20890", "9939"),
      );
      site.serve("/game/53470/preview", preview);
      site.serve("/hockey/images/teamlogos100/McPucks24.png", {
        body: png,
        type: "image/png",
      });
      site.serve("/hockey/images/teamlogos100/Orcas-Logo.png", {
        body: png,
        type: "image/png",
      });
      site.serve("/suspensions/?page=1", suspensions1);
      site.serve("/suspensions/?page=2", suspensions2);
      await t.link({ leagueRef: "9941", seasonRef: "2132", teamRef: "9939" });
      await t.settle(START + 30 * 60 * 1000);
    },
  },
  { name: "morning-check", run: (t) => t.settle(at("2030-01-02T14:30:00Z")) },
  { name: "pre-game-check", run: (t) => t.settle(at("2030-01-02T17:30:00Z")) },
  {
    name: "ticker-t1",
    async run(t) {
      t.site.serve("/hlm/ticker_api.php", tickerOpen);
      await t.settle(at("2030-01-03T01:00:00Z"));
    },
  },
  { name: "ticker-t2", run: (t) => t.settle(at("2030-01-03T02:00:00Z")) },
  {
    name: "ticker-t3",
    async run(t) {
      t.site.serve("/hlm/ticker_api.php", ticker);
      t.site.serve(SCHEDULE, final);
      await t.settle(at("2030-01-03T03:30:00Z"));
    },
  },
  {
    name: "sheet-r12",
    async run(t) {
      t.site.serve("/game/53470/summary", summary);
      t.site.serve("/scoresheet-complete/53470", scoresheet);
      t.site.serve("/game/53470/team-stats", teamStats);
      await t.settle(at("2030-01-03T13:00:00Z"));
    },
  },
  { name: "sheet-r48", run: (t) => t.settle(at("2030-01-05T01:00:00Z")) },
  {
    name: "late-csv",
    async run(t) {
      t.site.serve(SCHEDULE, corrected);
      await t.settle(at("2030-01-05T14:30:00Z"));
    },
  },
  {
    name: "schedule-404-streak",
    async run(t) {
      t.site.remove(SCHEDULE);
      await t.settle(at("2030-01-06T18:00:00Z"));
    },
  },
  {
    name: "sync-now",
    async run(t) {
      t.site.serve(SCHEDULE, corrected);
      const requestId = "00000000-0000-4000-8000-000000000001";
      const first = await t.syncNow(requestId);
      expect(first).toHaveProperty("result");
      expect(await t.syncNow(requestId)).toEqual(first);
      await t.settle(at("2030-01-06T19:00:00Z"));
    },
  },
  { name: "probe", run: (t) => t.settle(at("2030-01-14T15:00:00Z")) },
];

const file = (index: number, step: Step) =>
  `./fixtures/league-replay/${String(index + 1).padStart(2, "0")}-${step.name}.json`;
const printed = (snapshot: Snapshot) =>
  `${JSON.stringify(snapshot, null, 2)}\n`;

describe("league replay", { timeout: 60_000 }, () => {
  it("replays the timeline to the committed snapshots", async () => {
    deliveries.length = 0;
    const t = new Timeline(deliveries);
    for (const [index, step] of steps.entries()) {
      await step.run(t);
      await expect(printed(await t.snapshot(step.name))).toMatchFileSnapshot(
        file(index, step),
      );
    }
  });

  it("reaches the same snapshots when both objects restart before every step", async () => {
    deliveries.length = 0;
    const t = new Timeline(deliveries);
    for (const [index, step] of steps.entries()) {
      if (index > 0) await t.restart();
      await step.run(t);
      await expect(printed(await t.snapshot(step.name))).toMatchFileSnapshot(
        file(index, step),
      );
    }
  });

  it("changes nothing when every delivery of a step arrives again", async () => {
    deliveries.length = 0;
    const t = new Timeline(deliveries);
    for (const [index, step] of steps.entries()) {
      await step.run(t);
      const once = await t.snapshot(step.name);
      await expect(printed(once)).toMatchFileSnapshot(file(index, step));
      await t.redeliver();
      const twice = await t.snapshot(step.name);
      expect({ ...twice, feed: { ...twice.feed, fetched: [] } }).toEqual({
        ...once,
        feed: { ...once.feed, fetched: [] },
      });
    }
  });
});
