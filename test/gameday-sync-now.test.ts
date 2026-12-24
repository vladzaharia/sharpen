import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { teamModule } from "../src/team/module";
import { admin, workshop } from "./helpers";
import {
  type Delivery,
  HOUR,
  START,
  TEAM,
  Timeline,
  tappedTeamModule,
} from "./helpers/league-timeline";
import { useTeamModule } from "./team-stub";

// Sync now through the Game Day route: a manager acting for a linked team, the cooldown and the daily count.
const deliveries: Delivery[] = [];
let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(tappedTeamModule(deliveries));
});
afterAll(() => restore());
void teamModule;

const MINUTE = 60 * 1000;
let sequence = 0;
const requestId = () =>
  `00000000-0000-4000-8000-${String(++sequence).padStart(12, "0")}`;
const sync = () =>
  workshop().gamedayLeagueAction(admin, {
    requestId: requestId(),
    team: TEAM,
    action: "sync-now",
  }) as Promise<{ result?: { saved?: boolean }; error?: string }>;

async function linked() {
  deliveries.length = 0;
  await new Timeline(deliveries).link({
    leagueRef: "9941",
    seasonRef: "2132",
    teamRef: "9939",
  });
}

describe("Sync now from Game Day", () => {
  it("lets a manager press it, then holds the 15 minute cooldown and the 6 a day count", async () => {
    await linked();
    expect(await sync()).toHaveProperty("result.saved", true);
    const soon = await sync();
    expect(soon.error).toMatch(/^Synced at \d+:\d\d [AP]M\. Try again after /);
    for (const minutes of [14, 16]) {
      vi.setSystemTime(START + minutes * MINUTE);
      const again = await sync();
      if (minutes === 14) expect(again.error).toBeDefined();
      else expect(again).toHaveProperty("result.saved", true);
    }
    let at = START + 16 * MINUTE;
    for (let n = 3; n <= 6; n++) {
      at += 16 * MINUTE;
      vi.setSystemTime(at);
      expect(await sync()).toHaveProperty("result.saved", true);
    }
    vi.setSystemTime(at + 16 * MINUTE);
    expect((await sync()).error).toBe(
      "Synced 6 times today. Try again tomorrow.",
    );
    vi.setSystemTime(START + 20 * HOUR);
    expect((await sync()).error).toBeUndefined();
  });
});
