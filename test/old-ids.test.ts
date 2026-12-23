import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { todaysId } from "../src/discord/old-ids";
import { says } from "../src/discord/refusals";
import { stickPuckModule } from "../src/stick-puck/module";
import { teamModule } from "../src/team/module";
import OLD from "./fixtures/old-custom-ids.json";
import { admin, guildId, interaction, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  const undo = [useTeamModule(teamModule), useTeamModule(stickPuckModule)];
  restore = () => {
    for (const run of undo.reverse()) run();
  };
});
afterAll(() => restore());

const press = (custom_id: string) =>
  interaction({
    type: 3,
    member: {
      user: { id: admin.id, username: "Skater" },
      roles: [],
      permissions: "8",
    },
    message: { id: "100000000000000050", flags: 64 },
    data: { custom_id, values: [] },
  });

describe("old messages", () => {
  it("still answer: every custom id there ever was", async () => {
    const stub = workshop();
    await stub.bootstrap(guildId);
    const silent: string[] = [];
    await runInDurableObject(stub, async (instance) => {
      for (const id of OLD) {
        const answer = await instance
          .handle(press(id))
          .then(JSON.stringify, (error) => `threw ${error}`);
        if (
          !answer ||
          answer.startsWith("threw") ||
          answer.includes(says("broke", {}))
        )
          silent.push(`${id}: ${answer?.slice(0, 200)}`);
      }
    });
    expect(silent).toEqual([]);
  });
  it("lead a retired id to what replaced it, and leave the others alone", () => {
    const table = [[/^tm:me:games:(\d+)$/, "tm:v:-:games:$1"]] as const;
    expect(todaysId("tm:me:games:2", table)).toBe("tm:v:-:games:2");
    expect(todaysId("tm:me:games", table)).toBe("tm:me:games");
  });
});
