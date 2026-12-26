import { runInDurableObject } from "cloudflare:test";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { todaysId } from "../src/discord/old-ids";
import { says } from "../src/discord/refusals";
import type { Actor } from "../src/settings";
import { stickPuckModule } from "../src/stick-puck/module";
import { teamModule } from "../src/team/module";
import OLD from "./fixtures/old-custom-ids.json";
import { now, people, seedGameExtras } from "./game-extras-fixture";
import { interaction, namespace } from "./helpers";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  const undo = [useTeamModule(teamModule), useTeamModule(stickPuckModule)];
  restore = () => {
    for (const run of undo.reverse()) run();
  };
});
afterAll(() => restore());
beforeEach(() => {
  vi.setSystemTime(now * 1000);
});

/** The same button about a game, or in a server, that is there: what is gone is refused before the button is looked at. */
const here = (id: string, server: string) =>
  id
    .replace(/^tm:game:(?!t1:)[^:]+:/, "tm:game:g1:")
    .replace(/^tm:me:[^:]+:(train|group)/, "tm:me:t1:$1")
    .replace(/^tm:dm:\d+:/, `tm:dm:${server}:`);

const press = (who: Actor, custom_id: string, guild_id: string) => {
  const user = { id: who.id, username: who.name };
  const {
    guild_id: _,
    member,
    ...rest
  } = interaction({
    type: 3,
    member: { user, roles: who.roles, permissions: "0" },
    message: { id: "100000000000000050", flags: 64 },
    data: { custom_id, values: [] },
  });
  return custom_id.startsWith("tm:dm:")
    ? { ...rest, user }
    : { ...rest, guild_id, member };
};

/** Presses each id and returns those that broke, and those that were called out of date. */
async function pressed(who: Actor, ids: string[], server: string) {
  await seedGameExtras(server);
  const stub = namespace().getByName(server);
  outbound.mockImplementation(async () =>
    Response.json({
      user: { id: who.id, username: who.name },
      roles: who.roles,
    }),
  );
  const broke: string[] = [];
  const outdated: string[] = [];
  await runInDurableObject(stub, async (instance, { storage }) => {
    // Names that do not read as a heading in title case.
    storage.sql.exec("UPDATE games SET opponent = 'wolves'");
    storage.sql.exec("UPDATE teams SET name = 'blue' WHERE id = 't1'");
    for (const id of ids) {
      const i = press(who, here(id, server), server);
      const answer = await (i.user ? instance.handleDm(i) : instance.handle(i))
        .then(JSON.stringify)
        .catch((error) => `threw ${error}`);
      if (
        !answer ||
        answer.startsWith("threw") ||
        answer.includes(says("broke", {})) ||
        answer.includes(says("broke_after", {}))
      )
        broke.push(`${id}: ${answer?.slice(0, 200)}`);
      if (answer?.includes(says("outdated_button", {}))) outdated.push(id);
    }
  });
  return { broke, outdated };
}

/** Ids whose button is out of date for good. A new name here needs a reason. */
/** The first two lines of ids: steps and forms that only a private reply or an open form ever carried. */
const OUT_OF_DATE: string[] = [
  "tm:game:g24:move-to:1",
  "tm:game:g2:move:14",
  "tm:game:g2:update:14",
  "tm:game:g7:scratch-pick:1",
  "tm:game:g7:scratch:1",
  "tm:game:t1:add-kind",
  "tm:game:t1:add-next",
  "tm:game:t1:add-opponent",
];

/** A hundred presses a test, so that none comes near the time limit on a loaded machine. */
const PARTS = Array.from({ length: Math.ceil(OLD.length / 100) }, (_, at) => ({
  part: at + 1,
  ids: OLD.slice(at * 100, (at + 1) * 100),
}));

describe("old messages", () => {
  describe.each([
    ["a player", people.player, "1000000000000002"],
    // Servers of its own, so that nothing the player did is there.
    ["a Captain", people.cap, "1000000000000003"],
  ])("pressed by %s", (_, who, servers) => {
    it.each(PARTS)(
      "still answer every custom id there ever was, part $part",
      async ({ part, ids }) => {
        const server = `${servers}${String(part).padStart(2, "0")}`;
        const { broke, outdated } = await pressed(who, ids, server);
        expect(broke).toEqual([]);
        expect(outdated).toEqual(ids.filter((id) => OUT_OF_DATE.includes(id)));
      },
    );
  });
  it("are called out of date when nothing answers their button any more", async () => {
    const server = "100000000000000103";
    const dropped = [
      "tm:game:g1:dropped",
      "tm:game:t1:add-next",
      "tm:me:-:dropped",
      `tm:dm:${server}:g1:dropped`,
      "sharpen:dropped",
      "hollows:dropped",
      "profile:dropped",
    ];
    const { outdated } = await pressed(people.player, dropped, server);
    expect(outdated).toEqual(dropped);
  });
  it("lead a retired id to what replaced it, and leave the others alone", () => {
    const table = [[/^tm:me:games:(\d+)$/, "tm:v:-:games:$1"]] as const;
    expect(todaysId("tm:me:games:2", table)).toBe("tm:v:-:games:2");
    expect(todaysId("tm:me:games", table)).toBe("tm:me:games");
  });
});
