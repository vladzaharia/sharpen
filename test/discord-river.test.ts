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
import { stepList } from "../src/team/coaching/steps";
import { teamModule } from "../src/team/module";
import { interaction, nextId, shown, userId, workshop } from "./helpers";
import { partsOf } from "./message-aggregate";
import { outbound } from "./setup";
import { seedGame, seedTeam } from "./smartmatch-golden";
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
const press = (custom_id: string, value?: string) =>
  interaction({
    type: 3,
    member: {
      user: { id: userId, username: "Skater" },
      roles: [],
      permissions: "0",
    },
    message: { id: nextId(), flags: 64 },
    data: { custom_id, values: value ? [value] : undefined },
  });
async function deliver(sent: ReturnType<typeof press>) {
  const reply = (await shown(await workshop().handle(sent))) as {
    data: Message;
  };
  expect(messageSize(reply.data).components).toBeLessThanOrEqual(40);
  const { lines, controls } = partsOf(reply.data);
  const all = controls as unknown as Control[];
  for (const { options, custom_id: id } of all) {
    expect(options?.length ?? 0).toBeLessThanOrEqual(25);
    expect(id?.length ?? 0).toBeLessThanOrEqual(100);
  }
  return { text: lines.join("\n"), controls: all };
}
const send = (custom_id: string, value?: string) =>
  deliver(press(custom_id, value));
/** What is stored for the player. */
const stored = () =>
  runInDurableObject(workshop(), (_, { storage }) => {
    const [row] = [
      ...storage.sql.exec<{ data: string }>("SELECT data FROM hone_practice"),
    ];
    return JSON.parse(row?.data ?? "{}") as {
      goals?: Record<string, string>;
      steps?: Record<string, number>;
    };
  });
const values = (page: Page, name: string) =>
  control(page, name).options.map((o) => o.value);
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
  const skater = {
    forward: {
      streams: [
        "shifts",
        "stops-starts",
        "getting-open",
        "rush",
        "own-zone",
        "catching",
        "passing",
        "turns",
        "stickhandling",
        "shooting",
        "under-pressure",
        "defending",
        "backward-gaps",
      ],
      first: [
        "suggested",
        "short-shifts",
        "covered-change",
        "call-it-early",
        "back-inside",
        "shoulder-check-back",
      ],
      total: 94,
    },
    defense: {
      streams: [
        "defending",
        "shifts",
        "stops-starts",
        "backward-gaps",
        "own-zone",
        "catching",
        "passing",
        "under-pressure",
        "getting-open",
        "turns",
        "stickhandling",
        "shooting",
        "rush",
      ],
      first: [
        "suggested",
        "inside-lane",
        "blade-in-the-lane",
        "feet-before-stick",
        "close-under-control",
        "go-on-their-pass",
        "two-on-one-take-pass",
        "come-from-the-middle",
      ],
      total: 93,
    },
    goalie: {
      streams: [
        "g-stance-recovery",
        "g-angles",
        "g-movement",
        "g-stick",
        "g-rebounds",
        "g-depth-control",
        "g-posts",
      ],
      first: [
        "suggested",
        "g-stance",
        "g-set-for-shot",
        "g-weight-forward",
        "g-hands-forward",
        "g-up-one-skate",
        "g-recover-both",
      ],
      total: 49,
    },
  };

  it.each(["forward", "defense", "goalie"] as const)(
    "lists every %s step, a stream at a time",
    async (place) => {
      if (place === "defense")
        await runInDurableObject(workshop(), (_, { storage }) => {
          storage.sql.exec(
            "UPDATE profiles SET person_id='t-c' WHERE discord_id=?",
            userId,
          );
          // The test games are dated 2030; this one has been played.
          seedGame(storage.sql, "t", "g", 3000, {});
        });
      const role = place === "goalie" ? "goalie" : "skater";
      const want = skater[place];
      let page = await send(`tm:me:t:train-develop:${role}`);
      expect(values(page, "Stream")).toEqual(want.streams);
      expect(values(page, "Pick a step")).toEqual(want.first);
      const all: string[] = [];
      for (const stream of want.streams) {
        page = await choose(page, "Stream", stream);
        all.push(...values(page, "Pick a step").slice(1));
      }
      expect(all).toHaveLength(want.total);
      expect(new Set(all).size).toBe(want.total);
    },
  );

  it("marks done without asking and gives the focus back", async () => {
    let page = await send("tm:me:t:train-develop:skater");
    page = await choose(page, "Pick a step", "short-shifts");
    const done = await click(page, "Done");
    expect(Object.keys((await stored()).steps ?? {})).toEqual(["short-shifts"]);
    expect(values(done, "Pick a step")[0]).toBe("covered-change");
    const back = await click(done, "Not done");
    expect(has(back, "Done")).toBe(true);
    expect(await stored()).toMatchObject({
      goals: { skater: "short-shifts" },
      steps: {},
    });
  });

  it("clears the focus from the list, as older messages do", async () => {
    let page = await send("tm:me:t:train-develop:skater");
    page = await choose(page, "Pick a step", "short-shifts");
    await choose(page, "Pick a step", "suggested");
    expect((await stored()).goals).toEqual({});
  });

  it("only asks from the card of a saved focus that is ahead", async () => {
    let page = await send("tm:me:t:train-develop:skater");
    await choose(page, "Pick a step", "short-shifts");
    await runInDurableObject(workshop(), (_, { storage }) => {
      storage.sql.exec(
        `UPDATE hone_practice SET data=json_set(data,'$.goals',json('{"skater":"link-your-turns"}'))`,
      );
    });
    page = await send("tm:me:t:train-develop:skater");
    const asked = await click(page, "Start here");
    expect(asked.text).toContain("This marks 2 steps as done");
    expect((await stored()).steps).toEqual({});

    const start = press(control(asked, "Start here").id);
    const started = await deliver(start);
    expect(has(started, "Done")).toBe(true);
    const first = await stored();
    expect(Object.keys(first.steps ?? {}).sort()).toEqual([
      "edges-and-turns",
      "turn-both-ways",
    ]);
    // The same delivery again changes nothing.
    await deliver(start);
    expect(await stored()).toEqual(first);
    // The card from before asks no more.
    expect(has(await click(page, "Start here"), "Done")).toBe(true);
  });

  it("refuses a Start here from a message that is out of date", async () => {
    let page = await send("tm:me:t:train-develop:skater");
    page = await choose(page, "Stream", "turns");
    const asked = await choose(page, "Pick a step", "link-your-turns");
    expect(asked.text).toContain("This marks 2 steps as done");
    page = await send("tm:me:t:train-develop:skater");
    await choose(page, "Pick a step", "short-shifts");
    const stale = await click(asked, "Start here");
    expect(stale.text).toContain("Your plan changed");
    expect((await stored()).steps).toEqual({});
  });

  /** A defense pairing in the lineup of a game already played. */
  const toDefense = () =>
    runInDurableObject(workshop(), (_, { storage }) => {
      storage.sql.exec(
        "UPDATE profiles SET person_id='t-c' WHERE discord_id=?",
        userId,
      );
      seedGame(storage.sql, "t", "g", 3000, {});
    });
  const focusOn = (id: string) =>
    runInDurableObject(workshop(), (_, { storage }) => {
      storage.sql.exec(
        "UPDATE hone_practice SET data=json_set(data,'$.goals',json(?))",
        JSON.stringify({ skater: id }),
      );
    });

  it("writes nothing for a pick from before the lineup changed", async () => {
    let page = await send("tm:me:t:train-develop:skater");
    page = await choose(page, "Stream", "getting-open");
    page = await choose(page, "Pick a step", "short-shifts");
    const old = await choose(page, "Stream", "getting-open");
    const before = await stored();
    await toDefense();
    const now = await choose(old, "Pick a step", "swing-low");
    expect(now.text).toContain("Your position in the lineup changed");
    expect(values(now, "Stream")).toEqual(skater.defense.streams);
    expect(await stored()).toEqual(before);
  });

  it("keeps a focus the lineup place lacks without showing it", async () => {
    await choose(
      await send("tm:me:t:train-develop:skater"),
      "Pick a step",
      "short-shifts",
    );
    await focusOn("swing-low");
    await toDefense();
    const page = await send("tm:me:t:train-develop:skater");
    expect(page.text).not.toContain("Swing low to take the pass");
    expect(values(page, "Pick a step")).toEqual(skater.defense.first);
    expect((await stored()).goals).toEqual({ skater: "swing-low" });
  });

  it("puts a player with no lineup place where their focus is", async () => {
    await choose(
      await send("tm:me:t:train-develop:skater"),
      "Pick a step",
      "short-shifts",
    );
    await focusOn("across-to-partner");
    const page = await send("tm:me:t:train-develop:skater");
    expect(values(page, "Stream")).toEqual(skater.defense.streams);
    expect(has(page, "Start here")).toBe(true);
  });

  it("stays with the defense after Done with no lineup place", async () => {
    await choose(
      await send("tm:me:t:train-develop:skater"),
      "Pick a step",
      "short-shifts",
    );
    await focusOn("across-to-partner");
    const asked = await click(
      await send("tm:me:t:train-develop:skater"),
      "Start here",
    );
    await click(await click(asked, "Start here"), "Done");
    expect((await stored()).goals).toEqual({});
    const page = await send("tm:me:t:train-develop:skater");
    expect(values(page, "Stream")).toEqual(skater.defense.streams);
  });

  it("marks done once, and not from a message out of date", async () => {
    let page = await send("tm:me:t:train-develop:skater");
    page = await choose(page, "Pick a step", "short-shifts");
    const done = press(control(page, "Done").id);
    await deliver(done);
    const first = await stored();
    expect(Object.keys(first.steps ?? {})).toEqual(["short-shifts"]);
    await deliver(done);
    expect(await stored()).toEqual(first);

    const old = await send("tm:me:t:train-develop:skater");
    await choose(old, "Pick a step", "short-shifts");
    const stale = await click(old, "Done");
    expect(stale.text).toContain("Your plan changed");
    expect((await stored()).steps).toEqual(first.steps);
  });

  it("offers the list once every step is done", async () => {
    await choose(
      await send("tm:me:t:train-develop:skater"),
      "Pick a step",
      "short-shifts",
    );
    const steps = Object.fromEntries(stepList.steps.map((s) => [s.id, 1]));
    await runInDurableObject(workshop(), (_, { storage }) => {
      storage.sql.exec(
        "UPDATE hone_practice SET data=json_set(data,'$.goals',json('{}'),'$.steps',json(?))",
        JSON.stringify(steps),
      );
    });
    const page = await send("tm:me:t:train-develop:skater");
    expect(page.text).toContain("Every step is done");
    expect(has(page, "Done")).toBe(false);
    expect(values(page, "Pick a step")[0]).toBe("short-shifts");
    const picked = await choose(page, "Pick a step", "covered-change");
    expect(has(picked, "Not done")).toBe(true);
  });
});
