import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Core } from "../src/core/module";
import type { Message, ModalComponent } from "../src/protocol";
import { stickPuckModule } from "../src/stick-puck/module";
import { SEATTLE } from "../src/stick-puck/packs";
import { saveSpSettings, spSettings } from "../src/stick-puck/settings";
import { stickPuckTick } from "../src/stick-puck/tick";
import { expectRich } from "./discord-expect";
import { admin, interaction, nextId, workshop } from "./helpers";
import { outbound } from "./setup";
import { swapModule } from "./team-stub";

const CHANNEL = "100000000000000777";
const RINKS = SEATTLE.rinks.map((r) => r.id);

/** The RinkFeed port, faked: every week has every rink loaded and no sessions. */
const rinks = {
  feed: () => ({
    week: async (from: string) => ({
      from,
      sessions: [],
      version: "v",
      rinks: RINKS.map((id) => ({
        id,
        fetchedAt: 1_700_000_000_000,
        stale: false,
      })),
    }),
  }),
};

let restore = () => {};
beforeAll(() => {
  restore = swapModule({
    ...stickPuckModule,
    tick: (core: Core) => stickPuckTick({ ...core, rinks }),
  });
});
afterAll(() => restore());
beforeEach(() => {
  vi.setSystemTime(new Date("2026-12-10T20:00:00Z"));
});

const as = (permissions: string, overrides = {}) => {
  const result = interaction(overrides);
  if (result.member) result.member.permissions = permissions;
  return result;
};
const press = (custom_id: string, permissions = "32") =>
  as(permissions, { type: 3, data: { custom_id } });
const field = (custom_id: string, values: string[]): ModalComponent => ({
  type: 18,
  component: { type: 3, custom_id, values },
});
const submit = (
  fields: Partial<Record<"area" | "channel" | "day" | "hour", string>> = {},
  permissions = "32",
  id = nextId(),
) => {
  const all = {
    area: "seattle",
    channel: CHANNEL,
    day: "7",
    hour: "18",
    ...fields,
  };
  return as(permissions, {
    id,
    type: 5,
    data: {
      custom_id: "sharpen:settings-submit:stick-puck",
      components: Object.entries(all).map(([key, value]) =>
        field(key, [value]),
      ),
    },
  });
};
const handled = async (input: ReturnType<typeof interaction>) =>
  (await workshop().handle(input)) as unknown as {
    type: number;
    data: Message & { title?: string; custom_id?: string };
  };
const words = (value: unknown) => JSON.stringify(value).replace(/\\n/g, "\n");
const stored = () =>
  runInDurableObject(workshop(), (_instance, state) =>
    spSettings(state.storage.sql),
  );
const configure = () =>
  runInDurableObject(workshop(), (_instance, state) =>
    saveSpSettings(
      state.storage.sql,
      { area: "seattle", channelId: CHANNEL },
      admin.id,
      Date.now(),
    ),
  );

describe("the Stick and Puck settings section", () => {
  it("is a button on the settings card", async () => {
    const open = await handled(
      as("32", { data: { name: "sharpen-settings" } }),
    );
    expect(words(open)).toContain('"label":"Stick and Puck"');
    expect(words(open)).toContain("sharpen:settings:stick-puck");
    expectRich(open.data);
  });

  it("shows Missing for an area and a channel that are not set", async () => {
    const card = await handled(press("sharpen:settings:stick-puck"));
    expect(card.type).toBe(7);
    expectRich(card.data);
    expect(words(card)).toContain("Area · Missing");
    expect(words(card)).toContain("Channel · Missing");
  });

  it("shows what the server receives once set", async () => {
    await configure();
    const card = await handled(press("sharpen:settings:stick-puck"));
    expectRich(card.data);
    expect(words(card)).toContain("Area · Seattle");
    expect(words(card)).toContain(`Posts Sunday at 6 PM in <#${CHANNEL}>`);
    expect(words(card)).not.toContain("Missing");
  });

  it("opens a four-field form with the current values", async () => {
    await configure();
    const form = await handled(press("sharpen:settings:stick-puck:edit"));
    expect(form.type).toBe(9);
    expect(form.data.custom_id).toBe("sharpen:settings-submit:stick-puck");
    const text = words(form);
    for (const id of ["area", "channel", "day", "hour"])
      expect(text).toContain(`"custom_id":"${id}"`);
    expect(text).toContain(CHANNEL);
    expect(text).toContain('"value":"seattle","default":true');
    expect(text).toContain('"value":"7","default":true');
    expect(text).toContain('"value":"18","default":true');
  });

  it("answers a save in place and keeps the choices", async () => {
    const saved = await handled(submit({ day: "5", hour: "20" }));
    expect(saved.type).toBe(7);
    expect(words(saved)).toContain(`Posts Friday at 8 PM in <#${CHANNEL}>`);
    expect(await stored()).toMatchObject({
      area: "seattle",
      channelId: CHANNEL,
      postDay: 5,
      postHour: 20,
    });
  });

  it("refuses everyone who cannot change the server's settings", async () => {
    const refused = await handled(submit({}, "0"));
    expect(words(refused)).toContain(
      "Only server managers can change settings",
    );
    expect(await stored()).toMatchObject({ area: null, channelId: null });
    const card = await handled(press("sharpen:settings:stick-puck", "0"));
    expect(words(card)).toContain("Only server managers can change settings");
    const form = await handled(press("sharpen:settings:stick-puck:edit", "0"));
    expect(form.type).not.toBe(9);
  });

  it("refuses an hour outside 6 AM to 11 PM and an unknown area", async () => {
    for (const bad of [{ hour: "5" }, { hour: "24" }, { area: "nowhere" }]) {
      const refused = await handled(submit(bad));
      expect(refused.type).not.toBe(7);
      expect(await stored()).toMatchObject({ area: null, channelId: null });
    }
  });

  it("saves once when Discord delivers a submit twice", async () => {
    const id = nextId();
    await handled(submit({ hour: "18" }, "32", id));
    await handled(submit({ hour: "20" }, "32", id));
    expect((await stored()).postHour).toBe(18);
  });

  it("posts the current week at once when saved mid-week", async () => {
    const calls: string[] = [];
    outbound.mockImplementation(async (url, init) => {
      calls.push(`${init?.method} ${url}`);
      return Response.json({ id: nextId() });
    });
    const saved = await handled(submit());
    expect(saved.type).toBe(7);
    for (let i = 0; i < 3; i++) {
      await runInDurableObject(workshop(), (_instance, state) =>
        state.storage.setAlarm(Date.now()),
      );
      await runDurableObjectAlarm(workshop());
    }
    const posts = calls.filter(
      (call) => call.startsWith("POST") && call.includes(CHANNEL),
    );
    expect(posts).toHaveLength(7);
  });
});
