import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MODULES } from "../src/core/module";
import { type OLD_IDS, todaysInteraction } from "../src/discord/old-ids";
import { InputError } from "../src/errors";
import type { Interaction } from "../src/protocol";
import { dmGuild } from "../src/team/dm";
import { guildId, interaction, userId, workshop } from "./helpers";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

const NOW = Date.parse("2030-01-01T20:00:00Z");
const other = "100000000000000077";
const FORM = {
  date: "2030-01-08",
  time: "half nine",
  description: "Friday game",
  slots: "3",
  post_days_before: "0",
};
const member = (id: string) => ({
  user: { id, username: "Skater" },
  roles: [],
  permissions: "32",
});
const press = (custom_id: string, id = userId) =>
  interaction({ type: 3, member: member(id), data: { custom_id } });
const send = (fields: Record<string, string>) =>
  interaction({
    type: 5,
    member: member(userId),
    data: {
      custom_id: "sharpen:create",
      components: Object.entries(fields).map(([custom_id, value]) => ({
        type: 18,
        component:
          custom_id === "post_days_before"
            ? { type: 3, custom_id, values: [value] }
            : { type: 4, custom_id, value },
      })),
    },
  });
const handle = async (request: Interaction) =>
  JSON.parse(JSON.stringify(await workshop().handle(request))) as {
    type: number;
    data: object;
  };
const held = () =>
  runInDurableObject(
    workshop(),
    (_, state) =>
      state.storage.sql
        .exec<{ n: number }>("SELECT COUNT(*) n FROM held_forms")
        .one().n,
  );
const again = (answer: object) =>
  /tm:v:-:form:[0-9a-f-]{36}/.exec(JSON.stringify(answer))?.[0] ?? "";

describe("a form that was refused", () => {
  beforeEach(async () => {
    vi.setSystemTime(NOW);
    await workshop().bootstrap(guildId);
    expect((await handle(press("sharpen:new"))).type).toBe(9);
  });

  it("says what was typed and opens again with everything in it", async () => {
    const refused = await handle(send(FORM));
    expect(JSON.stringify(refused)).toContain(
      '\\"half nine\\" is not a time. Nothing was saved',
    );
    const form = await handle(press(again(refused)));
    expect(form.type).toBe(9);
    for (const typed of [FORM.date, FORM.time, FORM.description])
      expect(JSON.stringify(form)).toContain(`"value":"${typed}"`);
    expect(JSON.stringify(form)).toContain('"value":"3"');
  });

  it("says that the clocks jump over the time that was typed", async () => {
    const refused = await handle(
      send({ ...FORM, date: "2030-03-10", time: "02:30" }),
    );
    expect(JSON.stringify(refused)).toContain(
      "2:30 AM does not exist on Mar 10. Nothing was saved",
    );
    const form = await handle(press(again(refused)));
    expect(JSON.stringify(form)).toContain('"value":"02:30"');
  });

  it("belongs to its writer alone", async () => {
    const id = again(await handle(send(FORM)));
    const answer = await handle(press(id, other));
    expect(answer.type).toBe(4);
    expect(JSON.stringify(answer)).toContain("That form is no longer kept");
    expect(JSON.stringify(answer)).not.toContain("half nine");
    expect((await handle(press(id))).type).toBe(9);
  });

  it("is kept for one day", async () => {
    const id = again(await handle(send(FORM)));
    vi.setSystemTime(NOW + 24 * 3_600_000 - 1);
    expect((await handle(press(id))).type).toBe(9);
    vi.setSystemTime(NOW + 24 * 3_600_000);
    expect((await handle(press(id))).type).toBe(4);
  });

  it("answers a second delivery the same, and is kept once", async () => {
    const request = send(FORM);
    const [first, second] = await Promise.all([
      handle(structuredClone(request)),
      handle(structuredClone(request)),
    ]);
    expect(again(first)).not.toBe("");
    expect(second.data).toEqual(first.data);
    expect((await handle(structuredClone(request))).data).toEqual(first.data);
    expect(await held()).toBe(1);
  });

  it("is gone once it was accepted", async () => {
    const id = again(await handle(send(FORM)));
    await handle(press(id));
    await handle(send({ ...FORM, time: "21:30" }));
    expect(await held()).toBe(0);
    expect((await handle(press(id))).type).toBe(4);
  });

  it("goes in the alarm once its day is over", async () => {
    await handle(send(FORM));
    vi.setSystemTime(NOW + 24 * 3_600_000);
    await runDurableObjectAlarm(workshop());
    expect(await held()).toBe(0);
  });
});

describe("a form that was refused in a direct message", () => {
  const ask = `tm:dm:${guildId}:-:ask-day`;
  const inDm = (type: 3 | 5, custom_id: string, day?: string): Interaction => {
    const { guild_id: _g, member: _m, ...rest } = interaction({ type });
    return {
      ...rest,
      user: { id: userId, username: "Skater" },
      data: {
        custom_id,
        ...(day && {
          components: [
            { type: 18, component: { type: 4, custom_id: "date", value: day } },
          ],
        }),
      },
    } as Interaction;
  };
  const handleDm = async (request: Interaction) =>
    JSON.parse(JSON.stringify(await workshop().handleDm(request))) as {
      type: number;
      data: object;
    };
  let undo = () => {};
  beforeEach(async () => {
    const team = MODULES.find((module) => module.id === "team");
    if (!team) throw new Error("No team module");
    undo = useTeamModule({
      ...team,
      route: (_core, i) => {
        if (i.type === 5) {
          if (i.data?.components?.[0]?.component?.value === "2030-01-08")
            return { type: 7, data: { content: "Saved" } };
          throw new InputError("Pick another day", "date");
        }
        return {
          type: 9,
          data: {
            custom_id: ask,
            title: "Which day",
            components: [
              {
                type: 18,
                label: "Day",
                component: { type: 4, custom_id: "date" },
              },
            ],
          },
        };
      },
    });
    await workshop().bootstrap(guildId);
    outbound.mockImplementation(async () =>
      Response.json({ user: { id: userId }, roles: [] }),
    );
  });
  afterEach(() => undo());

  it("opens again there with everything in it, and is gone once accepted", async () => {
    expect((await handleDm(inDm(3, ask))).type).toBe(9);
    const refused = JSON.stringify(await handleDm(inDm(5, ask, "someday")));
    expect(refused).toContain("Pick another day");
    const id =
      /tm:dm:\d+:[0-9a-f-]{36}:open-form/.exec(refused)?.[0] ?? "no way back";
    // The way back names its server, so the press reaches it.
    expect(dmGuild(inDm(3, id))).toBe(guildId);
    const form = await handleDm(inDm(3, id));
    expect(form.type).toBe(9);
    expect(JSON.stringify(form)).toContain('"value":"someday"');
    await handleDm(inDm(5, ask, "2030-01-08"));
    const gone = JSON.stringify(await handleDm(inDm(3, id)));
    expect(gone).toContain("That form is no longer kept");
  });

  it("goes to whichever module owns the control", async () => {
    const id = `sp:dm:${guildId}:-:keep`;
    const stick = MODULES.find((module) => module.id === "stick-puck");
    if (!stick) throw new Error("No Stick & Puck module");
    const back = useTeamModule({
      ...stick,
      owns: (i) => i.data?.custom_id === id,
      route: () => ({ type: 7, data: { content: "Kept" } }),
    });
    await evictDurableObject(workshop());
    try {
      expect(JSON.stringify(await handleDm(inDm(3, id)))).toContain("Kept");
    } finally {
      back();
    }
  });

  it("is reached by an old id too, pressed or submitted", () => {
    const table: typeof OLD_IDS = [[/^old:(\d+)$/, "tm:dm:$1:-:ask-day"]];
    for (const type of [3, 5] as const) {
      const i = todaysInteraction(inDm(type, `old:${guildId}`), table);
      expect(dmGuild(i)).toBe(guildId);
    }
    expect(todaysInteraction(inDm(3, ask), table).data?.custom_id).toBe(ask);
  });
});
