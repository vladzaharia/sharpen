import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Interaction } from "../src/protocol";
import { guildId, interaction, userId, workshop } from "./helpers";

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
        component: /^\d$/.test(value)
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
    expect(JSON.stringify(form)).toContain('"value":"3","default":true');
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
