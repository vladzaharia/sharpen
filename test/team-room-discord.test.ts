import { evictDurableObject } from "cloudflare:test";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { enqueueNotice } from "../src/core/delivery";
import { gameRinkPath } from "../src/core/rink-guides";
import {
  COMPONENTS_V2,
  linkEmoji,
  messageSize,
  webUrl,
} from "../src/discord-layout";
import type { Interaction, Message } from "../src/protocol";
import type { Actor } from "../src/settings";
import { type CardGame, cardMessage, GAME_SQL } from "../src/team/card";
import { parseTeamId } from "../src/team/discord";
import { teamModule } from "../src/team/module";
import {
  gameDayEditTarget,
  gameDayNoticeId,
  noticeReady,
  queueGameDayEdits,
  recordGameDayDm,
} from "../src/team/nudges";
import { teamRoom } from "../src/team/rink/room";
import { expectRich } from "./discord-expect";
import { inServer, now, people, seedGameExtras } from "./game-extras-fixture";
import { guildId, interaction, turnTeamsOff, workshop } from "./helpers";
import { partsOf } from "./message-aggregate";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
beforeEach(async () => {
  await seedGameExtras(guildId);
  await inServer((sql) => {
    sql.exec(
      "UPDATE games SET rink='Kraken Community Iceplex · Rink 2', home=1, jersey='light'",
    );
  });
});
const { player, both, rival, sub, mgr } = people;
const member = (who: Actor) => ({
  user: { id: who.id, username: who.name },
  roles: who.roles,
  permissions: who.permissions,
});
const press = (who: Actor, custom_id: string, privateSource = true) =>
  interaction({
    type: 3,
    member: member(who),
    message: {
      id: "100000000000000001",
      flags: COMPONENTS_V2 | (privateSource ? 64 : 0),
    },
    data: { custom_id },
  });
const command = (who: Actor) =>
  interaction({ member: member(who), data: { name: "team" } });
const panel = (response: unknown, type = 7) => {
  const result = response as { type: number; data: Message };
  expect(result.type).toBe(type);
  expect(result.data.flags).toBe(COMPONENTS_V2 | 64);
  expectRich(result.data);
  expect(messageSize(result.data).components).toBeLessThanOrEqual(40);
  const { lines, controls } = partsOf(result.data);
  const id = (label: string) => {
    const value = controls.find((c) => c.label === label)?.custom_id;
    expect(value, label).toBeTypeOf("string");
    expect(parseTeamId(String(value))).not.toBeNull();
    return String(value);
  };
  return { text: lines.join("\n"), controls, id };
};
const enter = (who: Actor = player, gameId = "g1") =>
  press(who, `tm:game:${gameId}:rink-room:${guildId}`, false);
const show = async (who: Actor = player, gameId = "g1") =>
  panel(await workshop().handle(enter(who, gameId)), 4);
/** A view with a picture is answered later: the message queued for it. */
const drawn = async (reply: unknown) => {
  const { type } = reply as { type: number };
  if (type !== 5 && type !== 6) return reply;
  const data = await inServer((sql) =>
    JSON.parse(
      sql
        .exec<{ response: string }>(
          "SELECT response FROM replies ORDER BY rowid DESC LIMIT 1",
        )
        .one().response,
    ),
  );
  return { type: 4, data };
};
type Form = {
  custom_id: string;
  components: [
    { content: string },
    { description: string; component: { custom_id: string; value?: string } },
  ];
};
function form(reply: unknown) {
  const { type, data } = reply as { type: number; data: Form };
  expect(type).toBe(9);
  expect(parseTeamId(data.custom_id)).not.toBeNull();
  expect(data.components[1].description).toContain(
    "Everyone who can read the team's channel sees it",
  );
  expect(data.components[1].component.custom_id.length).toBeLessThanOrEqual(
    100,
  );
  return data;
}
async function compose(who: Actor = player, action = "Share room") {
  return form(
    await workshop().handle(press(who, (await show(who)).id(action))),
  );
}
const submit = (who: Actor, modal: Form, value: string): Interaction => ({
  ...press(who, modal.custom_id),
  type: 5,
  data: {
    custom_id: modal.custom_id,
    components: [
      {
        type: 18,
        component: {
          type: 4,
          custom_id: modal.components[1].component.custom_id,
          value,
        },
      },
    ],
  },
});
const current = () => inServer((sql) => teamRoom(sql, "g1", now));
const card = () =>
  inServer((sql, storage) => {
    const game = sql.exec<CardGame>(`${GAME_SQL} WHERE games.id='g1'`).one();
    return cardMessage({ storage }, game, now);
  });
const post = (room: string) =>
  inServer((sql) => {
    sql.exec(
      "UPDATE games SET locker_by='league',locker_room=? WHERE id='g1'",
      room,
    );
    queueGameDayEdits(sql, "g1");
  });

describe("Locker room access in Discord", () => {
  it("opens a private game from the shared card and from /team or My games with DMs blocked", async () => {
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO dm_channels (user_id,channel_id,blocked_at,checked_at) VALUES (?,NULL,1,1)",
        player.id,
      );
    });
    // Two games that night: Next asks which he plays before it shows either.
    await workshop().handle(press(both, "tm:me:g1:one-of"));
    await workshop().handle(press(both, "tm:me:g3:next-out"));
    const before = await card();
    const open = enter().data?.custom_id;
    expect(partsOf(before).controls).toContainEqual(
      expect.objectContaining({ label: "Rink & room", custom_id: open }),
    );
    const view = await show();
    expect(view.text).toContain("Check the screens outside Rinks 2 and 3.");
    expect(view.text).toContain("Light jerseys");
    const url = webUrl(gameRinkPath("g1"), guildId);
    expect(new URL(url).searchParams.get("tab")).toBe("rink");
    expect(new URL(url).searchParams.get("guild")).toBe(guildId);
    expect(view.controls).toContainEqual(
      expect.objectContaining({ label: "Rink guide", url }),
    );
    expect(linkEmoji(url)).toBe("rink");
    const first = await compose();
    expect(first.components[0].content).toContain("Check the screens");
    const request = submit(player, first, " 12 ");
    const [one, two] = await Promise.all([
      workshop().handle(request),
      workshop().handle(request),
    ]);
    expect(panel(one).text).toContain("Locker room 12");
    expect(panel(two).text).toContain("Shared by Bo");
    expect(await card()).toEqual(before);
    expect((await show(both, "g2")).text).not.toMatch(/room 12|Shared by/);
    const team = panel(await drawn(await workshop().handle(command(both))), 4);
    expect(team.text).toContain("Shared by Bo");
    const mine = panel(
      await drawn(await workshop().handle(press(both, "tm:me:-:my-games"))),
      4,
    );
    expect(mine.text).toContain("Shared by Bo");
    const their = await show(both);
    expect(their.text).toContain("Shared by Bo");
    const update = form(
      await workshop().handle(press(both, their.id("Update room"))),
    );
    expect(update.components[1].component.value).toBe("12");
    expect(
      panel(await workshop().handle(submit(both, update, "Visitors A"))).text,
    ).toContain("Shared by Lee");
    await evictDurableObject(workshop());
    const again = panel(await workshop().handle(request));
    expect(again.text).toContain("Visitors A");
    expect(again.text).not.toContain("Shared by Bo");
    expect(await card()).toEqual(before);
    expect(outbound).not.toHaveBeenCalled();
  });

  it("rejects invalid values, an old form and another member's modal, then follows the official room", async () => {
    const one = await compose();
    const two = await compose(both);
    const invalid = panel(
      await workshop().handle(submit(player, one, "<@123456789012345678>")),
    );
    expect(invalid.text).toContain("Enter a room number or name");
    await workshop().handle(submit(both, one, "7"));
    expect((await current())?.label).toBeNull();
    const request = submit(player, one, "5");
    await workshop().handle(request);
    const stale = panel(await workshop().handle(submit(both, two, "8")));
    expect(stale.text).toContain("room changed");
    expect(stale.text).toContain("Locker room 5");
    const edit = await compose(both, "Update room");
    await post("LR18");
    for (const input of [
      request,
      submit(both, edit, "4"),
      press(player, stale.id("Update room")),
    ]) {
      const official = panel(await workshop().handle(input));
      expect(official.text).toContain("Locker room 18");
      expect(official.text).toContain("Official");
      expect(official.text).not.toContain("Shared by");
      expect(official.controls.map((c) => c.label)).toEqual([
        "Refresh",
        "Back to team",
        "Rink guide",
      ]);
    }
  });

  it("rechecks the team, guild, source message, game and module at every press", async () => {
    const modal = await compose();
    const request = submit(player, modal, "6");
    const formerly = { ...player, roles: [] };
    for (const i of [
      enter(mgr),
      enter(rival),
      enter(sub),
      press(player, "tm:game:g1:rink-room:100000000000000014"),
      { ...request, message: enter().message },
      submit(formerly, modal, "6"),
    ]) {
      const result = panel(await workshop().handle(i), 4);
      expect(result.text).toContain("Game unavailable");
      expect(result.text).not.toMatch(/Blue|Wolves|Iceplex|Shared by/);
    }
    expect((await current())?.label).toBeNull();
    await workshop().handle(request);
    expect(
      panel(
        await workshop().handle({ ...request, member: member(formerly) }),
        4,
      ).text,
    ).not.toContain("room 6");
    await inServer((sql) => {
      sql.exec("UPDATE teams SET archived_at=1 WHERE id='t1'");
    });
    expect((await show()).text).toContain("Game unavailable");
    await inServer((_, storage) => turnTeamsOff(storage));
    expect((await show()).text).toContain("Teams are off");
    expect(JSON.stringify(await workshop().handle(request))).not.toContain(
      "Shared by",
    );
  });

  it("allows a correction on an unlisted rink and retires an old form if the venue changes", async () => {
    const old = await compose();
    await inServer((sql) => {
      sql.exec(
        "UPDATE games SET rink='East pad', locker_room='A', locker_by='person' WHERE id='g1'",
      );
    });
    const moved = panel(await workshop().handle(submit(player, old, "2")));
    expect(moved.text).toContain("Team schedule");
    expect(moved.controls.map((c) => c.label)).not.toContain("Rink guide");
    const change = await compose(player, "Update room");
    const fresh = panel(await workshop().handle(submit(player, change, "B")));
    expect(fresh.text).toContain("Shared by Bo");
    expect((await current())?.label).toBe("B");
    await inServer((sql) => {
      sql.exec("UPDATE games SET status='cancelled' WHERE id='g1'");
    });
    expect((await show()).text).toContain("Game unavailable");
  });

  it("resolves concurrent reports from two players only once", async () => {
    const a = await compose();
    const b = await compose(both);
    const results = await Promise.all([
      workshop().handle(submit(player, a, "6")),
      workshop().handle(submit(both, b, "11")),
    ]);
    const labels = results.map((r) => panel(r).text);
    expect(labels.filter((t) => t.includes("room changed"))).toHaveLength(1);
    const actual = await current();
    expect(
      labels.every((t) => t.includes(`Locker room ${actual?.label}`)),
    ).toBe(true);
    expect(
      labels.every((t) => t.includes(`Shared by ${actual?.reportedBy}`)),
    ).toBe(true);
  });

  it("keeps the current game and team room on /team until the end of ice", async () => {
    vi.setSystemTime(new Date((now + 3700) * 1000));
    const live = panel(
      await drawn(await workshop().handle(command(player))),
      4,
    );
    // Under way Next gives the way around the rink, not the room.
    const labels = live.controls.map((c) => c.label);
    expect(labels).toContain("Rink guide");
    expect(labels).not.toContain("Rink & room");
    const how = await workshop().handle(
      press(player, enter().data?.custom_id ?? ""),
    );
    expect(panel(how).text).toContain("Check the screens");
    await workshop().handle(submit(player, await compose(), "9"));
    expect(
      panel(await drawn(await workshop().handle(command(people.cap))), 4).text,
    ).toContain("Shared by Bo");
    vi.setSystemTime(new Date((now + 7200) * 1000));
    // The ice is over: the game is told as played, with no way to a room.
    const after = panel(
      await drawn(await workshop().handle(command(people.cap))),
      4,
    );
    expect(after.text).toContain("### Played");
    expect(after.controls.map((c) => c.label)).not.toContain("Rink & room");
    expect(after.id("In Wed")).toBe("tm:me:g3:next-in");
    expect((await show()).text).toContain("Game unavailable");
  });
});

const dm = (who: Actor, input: Interaction) => {
  outbound.mockImplementation(async (url, init) => {
    expect(String(url)).toContain(`/guilds/${guildId}/members/${who.id}`);
    expect(init?.method).toBe("GET");
    return Response.json(member(who));
  });
  return workshop().handleDm({
    ...input,
    guild_id: undefined,
    member: undefined,
    user: member(who).user,
    message: { id: "100000000000000045", flags: COMPONENTS_V2 },
  });
};
const editId = (who: Actor) => `game:g1:gdedit:${who.id}`;
const sent = {
  channelId: "100000000000000056",
  messageId: "100000000000000045",
};
const ready = (who: Actor, first = false) =>
  inServer((sql, storage) => {
    const id = first ? gameDayNoticeId("g1", now + 3600, who.id) : editId(who);
    if (first) {
      sql.exec(
        "INSERT INTO availability (game_id,person_id,status,source,set_by,set_at,first_set_at) SELECT 'g1',person_id,'in','web','test',0,0 FROM profiles WHERE discord_id=?",
        who.id,
      );
      enqueueNotice(storage, {
        id,
        userId: who.id,
        ring: "dm.linked",
        startsAt: null,
        module: "team",
        message: { allowed_mentions: { parse: [] } },
      });
    }
    if (noticeReady({ storage }, id) === "drop") return;
    const message = JSON.parse(
      sql
        .exec<{ message: string }>("SELECT message FROM notices WHERE id=?", id)
        .one().message,
    ) as Message;
    return { message, id, target: gameDayEditTarget({ storage }, id) };
  });
const ack = (who: Actor, id: string) =>
  inServer((sql, storage) => {
    sql.exec("DELETE FROM notices WHERE id=?", id);
    recordGameDayDm({ storage }, id, who.id, sent);
  });
const pending = () =>
  inServer((sql) =>
    sql
      .exec<{ id: string }>(
        "SELECT id FROM notices WHERE id LIKE '%:gdedit:%' ORDER BY id",
      )
      .toArray()
      .map((row) => row.id),
  );

describe("Game-day messages", () => {
  it("edits the delivered DM in place, including an official confirmation of the same room", async () => {
    const first = await ready(player, true);
    const other = await ready(both, true);
    if (!first || !other) throw new Error("Expected two recipients");
    expectRich(first.message);
    // A DM sent before the ticket still carries this button.
    const original = press(player, `tm:dm:${guildId}:g1:share-room`);
    const modal = form(await dm(player, original));
    await ack(player, first.id);
    const report = submit(player, modal, "9");
    expect(panel(await dm(player, report), 4).text).toContain("Shared by Bo");
    // The first report arrived while Discord was accepting the other DM.
    await ack(both, other.id);
    expect(await pending()).toEqual([editId(player), editId(both)]);
    const changed = await ready(player);
    expect(changed?.target).toEqual(sent);
    expectRich(changed?.message as Message);
    expect(JSON.stringify(changed?.message)).toMatch(
      /room 9.*Room from Bo/,
    );
    expect(JSON.stringify(changed?.message)).toContain(":gd:g1:late");
    const late = press(player, `tm:dm:${guildId}:gd:g1:out`);
    const updated = JSON.stringify(await dm(player, late));
    expect(updated).toContain("you are out");
    await post("LR9");
    await ack(player, editId(player));
    expect(await pending()).toEqual([editId(player), editId(both)]);
    // Who is out is told no room, so the confirmation is read once he is in.
    await dm(player, press(player, `tm:dm:${guildId}:gd:g1:in`));
    const official = await ready(player);
    expect(official?.target).toEqual(sent);
    const posted = JSON.stringify(official?.message);
    expect(posted).toContain("room 9");
    expect(posted).not.toContain("Room from");
    // The same press delivered again shows the game as it stands, and answers nothing.
    const replayed = JSON.stringify(await dm(player, late));
    expect(replayed).toContain("room 9");
    expect(replayed).not.toContain("Room from");
    await ack(player, editId(player));
    await inServer((sql) => {
      sql.exec("UPDATE profiles SET roles='[]' WHERE discord_id=?", both.id);
    });
    expect(await ready(both)).toBeUndefined();
    expect(await pending()).toEqual([editId(both)]);
    const removed = { ...player, roles: [] };
    expect(JSON.stringify(await dm(removed, late))).not.toMatch(
      /room 9|Room from/,
    );
    expect(panel(await dm(removed, report), 4).text).toContain(
      "Game unavailable",
    );
  });
});
