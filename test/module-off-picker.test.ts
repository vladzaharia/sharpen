import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MODULE_OFF } from "../src/copy";
import { teamModule } from "../src/team/module";
import { interaction, teamsOff, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const press = (values: string[] | undefined, flags: number) =>
  workshop().handle(
    interaction({
      type: 3,
      message: { flags } as never,
      data: { custom_id: "tm:me:-:ranks", values },
    }),
  ) as unknown as Promise<{ type: number; data: { flags: number } }>;

describe("a module that is off", () => {
  it("turns a private picker into the refusal when a select is used", async () => {
    await teamsOff();
    const answer = await press(["1"], 64);
    expect(answer.type).toBe(7);
    expect(answer.data.flags & 64).toBe(0);
    expect(JSON.stringify(answer)).toContain(MODULE_OFF.team);
  });
  it("still answers a button, or a select on a public message, with a private message", async () => {
    await teamsOff();
    expect((await press(undefined, 64)).type).toBe(4);
    expect((await press(["1"], 0)).type).toBe(4);
  });
});
