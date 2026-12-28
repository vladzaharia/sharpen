import { runInDurableObject } from "cloudflare:test";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { messageSize } from "../src/discord-layout";
import type { Message } from "../src/protocol";
import { rivers } from "../src/team/coaching/rivers";
import { teamModule } from "../src/team/module";
import { interaction, nextId, shown, userId, workshop } from "./helpers";
import { partsOf } from "./message-aggregate";
import { outbound } from "./setup";
import { seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => expect(outbound).not.toHaveBeenCalled());

beforeEach(() =>
  runInDurableObject(workshop(), (_, { storage }) => {
    storage.kv.put("guild-id", "test-guild");
    seedTeam(storage.sql, "t");
    storage.sql.exec(
      "INSERT INTO profiles(discord_id,person_id,roles) VALUES(?,'t-a','[]')",
      userId,
    );
    storage.sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('t',1,1)",
    );
  }),
);

type Control = {
  custom_id?: string;
  label?: string;
  placeholder?: string;
  options?: { label: string; value: string; description?: string }[];
};
async function send(custom_id: string, value?: string) {
  const reply = (await shown(
    await workshop().handle(
      interaction({
        type: 3,
        member: {
          user: { id: userId, username: "Skater" },
          roles: [],
          permissions: "0",
        },
        message: { id: nextId(), flags: 64 },
        data: { custom_id, values: value ? [value] : undefined },
      }),
    ),
  )) as { data: Message };
  expect(messageSize(reply.data).components).toBeLessThanOrEqual(40);
  const { lines, controls } = partsOf(reply.data);
  const all = controls as unknown as Control[];
  for (const { options, custom_id: id } of all) {
    expect(options?.length ?? 0).toBeLessThanOrEqual(25);
    expect(id?.length ?? 0).toBeLessThanOrEqual(100);
  }
  return { text: lines.join("\n"), controls: all };
}
type Page = Awaited<ReturnType<typeof send>>;
function control(page: Page, name: string) {
  const found = page.controls.find(
    (c) => c.label === name || c.placeholder === name,
  );
  expect.assert(found?.custom_id, `Missing ${name}: ${page.text}`);
  return { id: found.custom_id, options: found.options ?? [] };
}
const has = (page: Page, label: string) =>
  page.controls.some((c) => c.label === label);
const click = (page: Page, label: string) => send(control(page, label).id);
const choose = (page: Page, name: string, value: string) =>
  send(control(page, name).id, value);

describe("the streams of steps in Discord", () => {
  it.each(["skater", "goalie"] as const)(
    "lists every %s step, a stream at a time",
    async (role) => {
      const streams = rivers(role === "goalie" ? "goalie" : "forward", {});
      let page = await send(`tm:me:t:train-develop:${role}`);
      expect(control(page, "Stream").options.map((o) => o.value)).toEqual(
        streams.map((s) => s.id),
      );
      for (const stream of streams) {
        page = await choose(page, "Stream", stream.id);
        expect(
          control(page, "Pick a step").options.map((o) => o.value),
        ).toEqual(stream.steps.map((r) => r.step.id));
      }
    },
  );

  it("marks done without asking and offers to take it back", async () => {
    const page = await send("tm:me:t:train-develop:skater");
    const done = await click(page, "Done");
    expect(has(done, "Not done")).toBe(true);
    const next = control(done, "Pick a step").options;
    expect(next.length).toBeGreaterThan(0);
    const back = await click(done, "Not done");
    expect(has(back, "Done")).toBe(true);
  });

  it("says what starting a step ahead marks, before it marks it", async () => {
    const streams = rivers("forward", {});
    const stream = streams.find((s) =>
      s.steps.some((r) => r.state === "ahead"),
    );
    const ahead = stream?.steps.find((r) => r.state === "ahead")?.step;
    expect.assert(stream && ahead);
    let page = await send("tm:me:t:train-develop:skater");
    page = await choose(page, "Stream", stream.id);
    const asked = await choose(page, "Pick a step", ahead.id);
    expect(asked.text).toMatch(/This marks \d+ steps? as done/);
    const started = await click(asked, "Start here");
    expect(started.text).toContain(ahead.cue);
    expect(has(started, "Done")).toBe(true);
    const options = control(started, "Pick a step").options;
    expect(options.filter((o) => o.description === "Done")).not.toHaveLength(0);
  });
});
