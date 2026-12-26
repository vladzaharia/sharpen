import { evictDurableObject } from "cloudflare:test";
import { assert, describe, expect, it, vi } from "vitest";
import { TEAMS_OFF } from "../src/copy";
import { publicRinkPath } from "../src/core/rink-guides";
import { COMPONENTS_V2, messageSize, webUrl } from "../src/discord-layout";
import type { Interaction, Message } from "../src/protocol";
import type { Actor } from "../src/settings";
import { type CardGame, GAME_SQL } from "../src/team/card";
import { parseTeamId } from "../src/team/discord";
import { gameTicket } from "../src/team/posts";
import { calledOffTicket } from "../src/team/ticket/changed";
import { finalTicket } from "../src/team/ticket/final";
import { expectRich } from "./discord-expect";
import {
  answer,
  blue,
  gathering,
  inServer,
  now,
  people,
  reply,
  seedGameExtras,
  setupGameExtras,
  write,
} from "./game-extras-fixture";
import { guildId, interaction, namespace, workshop } from "./helpers";
import { partsOf } from "./message-aggregate";
import { messageViolations } from "./message-rules";
import { checkInteraction } from "./setup";

setupGameExtras();

const member = (who: Actor) => ({
  user: { id: who.id, username: who.name },
  roles: who.roles,
  permissions: who.permissions,
});
const team = (who: Actor) =>
  interaction({
    type: 3,
    member: member(who),
    data: { custom_id: "tm:me:-:team" },
  });
const press = (who: Actor, custom_id: string, values?: string[]) =>
  interaction({
    type: 3,
    member: member(who),
    message: { id: "100000000000000055", flags: COMPONENTS_V2 | 64 },
    data: { custom_id, values },
  });
const submit = (who: Actor, customId: string, value: string) => ({
  ...press(who, customId),
  type: 5,
  data: {
    custom_id: customId,
    components: [
      { type: 18, component: { type: 4, custom_id: "text", value } },
    ],
  },
});
async function panel(
  input: Interaction,
  expectedType = (input.message?.flags ?? 0) & 64 ? 7 : 4,
  room = workshop(),
) {
  const result = checkInteraction(await room.handle(input)) as unknown as {
    type: number;
    data: Message;
  };
  expect(result.type).toEqual(expectedType);
  expect(result.data.flags).toBe(COMPONENTS_V2 | 64);
  expectRich(result.data);
  const size = messageSize(result.data);
  expect(size.text).toBeLessThanOrEqual(4000);
  expect(size.components).toBeLessThanOrEqual(40);
  const { controls, lines } = partsOf(result.data);
  for (const item of controls) {
    if (typeof item.custom_id === "string" && item.custom_id.startsWith("tm:"))
      expect(parseTeamId(item.custom_id), item.custom_id).not.toBeNull();
    if (Array.isArray(item.options))
      expect(item.options.length).toBeLessThanOrEqual(25);
  }
  const ids = controls.map(({ custom_id }) => custom_id).filter(Boolean);
  expect(new Set(ids).size).toBe(ids.length);
  return {
    text: lines.join("\n"),
    labels: controls.map(({ label }) => label),
    menu: controls.find(({ type }) => type === 3) as
      | {
          custom_id: string;
          options: { label: string; value: string; description?: string }[];
        }
      | undefined,
    controls,
    id: (label: string) => {
      const button = controls.find((item) => item.label === label);
      expect(button?.custom_id, label).toBeTypeOf("string");
      return String(button?.custom_id);
    },
  };
}
const extrasLabel = "Announcements & events";
async function open(who: Actor) {
  const start = await panel(team(who));
  return panel(press(who, start.id(extrasLabel)));
}
async function modal(who: Actor, customId: string) {
  const result = (await workshop().handle(press(who, customId))) as unknown as {
    type: number;
    data: {
      custom_id: string;
      title: string;
      components: [
        { content: string },
        {
          label: string;
          component: { custom_id: string; value?: string; max_length: number };
        },
      ];
    };
  };
  expect(result.type).toBe(9);
  expect(result.data.custom_id.length).toBeLessThanOrEqual(100);
  expect(result.data.components).toMatchObject([
    { content: expect.stringContaining("Blue vs Wolves") },
    {
      label: "Visible to Blue members",
      component: { custom_id: "text", max_length: 300 },
    },
  ]);
  return result.data;
}

describe("Private game announcements in Discord", () => {
  it.each([people.cap, people.alt])(
    "lets $name post, edit and remove from an empty game",
    async (who) => {
      const empty = await open(who);
      const compose = await modal(who, empty.id("Post announcement"));
      const input = submit(who, compose.custom_id, "  West entrance  ");
      const [first, duplicate] = await Promise.all([
        panel(input),
        panel(input),
      ]);
      expect(first.text).toContain("West entrance");
      expect(first.text).toContain(who.name);
      expect(duplicate.text).toBe(first.text);
      await evictDurableObject(workshop());
      expect((await panel(input)).text).toBe(first.text);
      expect(
        await workshop().gamedayGame(people.cap, "g1", null),
      ).toMatchObject({
        game: {
          announcements: [{ text: "West entrance", by: who.name, version: 1 }],
        },
      });
      const other = who === people.cap ? people.alt : people.cap;
      const view = await open(other);
      const edit = await modal(other, view.id("Edit"));
      expect(edit.components[1].component.value).toBe("West entrance");
      const saved = await panel(
        submit(other, edit.custom_id, "North entrance"),
      );
      expect(saved.text).toContain("North entrance");
      const ask = await panel(press(other, saved.id("Remove")));
      expect(ask.text).toContain("Remove announcement?");
      expect((await open(people.player)).text).toContain("North entrance");
      const removed = await panel(press(other, ask.id("Remove")));
      expect(removed.text).not.toContain("North entrance");
      expect(
        await workshop().player(people.player, "game", { id: "g1" }),
      ).toMatchObject({ hero: { announcements: [] } });
    },
  );
});
const notice = (text: string, patch: object = {}) => ({
  requestId: crypto.randomUUID(),
  team: "t1",
  gameId: "g1",
  action: "announcement-add",
  text,
  ...patch,
});
const eventEdit = (eventId: string, patch: object = {}) => ({
  requestId: crypto.randomUUID(),
  team: "t1",
  eventId,
  action: "event-edit",
  expectedVersion: 1,
  ...patch,
});
const card = () =>
  inServer((sql, storage) => {
    const game = sql.exec<CardGame>(`${GAME_SQL} WHERE games.id='g1'`).one();
    const core = { storage };
    if (game.status === "cancelled" || game.status === "postponed")
      return calledOffTicket(core, game);
    if (game.status === "final") {
      const finished = finalTicket(core, game);
      if (!finished) throw new Error("Expected a finished game card");
      return finished;
    }
    const made = gameTicket(core, game, Math.floor(Date.now() / 1000));
    if (!made) throw new Error("Expected a game ticket");
    return made;
  });
async function entry() {
  const message = await card();
  // A scheduled card can have a separate role mention above the container.
  expect(messageViolations(message)).toEqual([]);
  expectRich({
    ...message,
    // A called-off ticket stands in the message without a box.
    components: message.components?.some((part) => part.type === 17)
      ? message.components.filter((part) => part.type === 17)
      : message.components,
  });
  // The ticket carries no button for them; buttons already standing in a channel still answer.
  return `tm:game:g1:gameday:${guildId}`;
}
const shared = (who: Actor, id: string) => ({
  ...press(who, id),
  message: { id: "100000000000000010", flags: COMPONENTS_V2 },
});
const details = (who = people.player, id = "g1") =>
  workshop().player(who, "game", { id });
const nextGame = (who: Actor, id: string) =>
  panel(press(who, `tm:game:${id}:gameday:${guildId}`));
describe("The private game panel", () => {
  it("links only the selected gathering's public rink and sheet, independently of the game", async () => {
    await inServer((sql) => {
      sql.exec("UPDATE games SET rink='KCI, Rink 1' WHERE id='g1'");
    });
    const before = await card();
    await write(
      people.cap,
      gathering({
        gameId: "g1",
        place: "Sno-King Renton, Small Ice",
        note: "West entrance",
      }),
    );
    await write(
      people.cap,
      gathering({ gameId: "g1", place: "Kirkland Grill", start: "20:00" }),
    );
    expect(await card()).toEqual(before);
    for (const who of [people.player, people.alt]) {
      const viewer = await open(who);
      expect(
        viewer.controls.filter((control) => control.label === "Rink guide"),
      ).toEqual([
        expect.objectContaining({
          style: 5,
          url: webUrl(publicRinkPath("renton", 2), ""),
        }),
      ]);
      const next = await panel(press(who, viewer.id("Next event")));
      expect(next.text).toContain("Kirkland Grill");
      expect(next.labels).not.toContain("Rink guide");
    }
  });
  it("posts no private text, venue, count, author or link on any shared game card", async () => {
    await inServer((sql) => {
      sql.exec("UPDATE people SET number='0' WHERE id='player'");
    });
    const before = await card();
    const openId = await entry();
    const event = gathering({ gameId: "g1" });
    await write(people.cap, event);
    await write(people.alt, notice("North entrance"));
    await answer(people.player, reply(event.requestId, "out"));
    expect(await card()).toEqual(before);
    for (const status of ["scheduled", "postponed", "cancelled", "final"]) {
      await inServer((sql) => {
        sql.exec(
          "UPDATE games SET status=?,goals_for=3,goals_against=1,result='W' WHERE id='g1'",
          status,
        );
      });
      // The final has only its stats buttons; the old button keeps answering.
      if (status !== "final") expect(await entry()).toBe(openId);
      expect(JSON.stringify(await card())).not.toMatch(
        /Private|North entrance|Sam|Drinks|rally\.|Post announcement/,
      );
      const view = await panel(shared(people.player, openId));
      expect(view.text).toContain("North entrance");
      expect(view.text).toContain("Private booth");
      expect(view.text).toContain("Your reply · Out");
      expect(view.text).not.toContain("Private game note");
      expect(view.labels).not.toContain("Post announcement");
      expect(view.labels).not.toContain("Rally events");
      const part = await panel(press(people.alt, "tm:game:g1:game"));
      expect(part.id(extrasLabel)).toBe(openId);
      const manage = await panel(press(people.alt, "tm:game:g1:manage"));
      if (status === "scheduled") {
        expect(manage.text).toContain("Sam");
        expect(manage.text).toContain("Bo");
      }
      const captain = await panel(press(people.alt, openId));
      expect(captain.id("Post announcement")).toBeTruthy();
      const hop = new URL(
        String(captain.controls.find((c) => c.label === "Rally events")?.url),
      );
      expect(hop.searchParams.get("team")).toBe("t1");
      expect(hop.searchParams.get("tab")).toBe("game");
      hop.searchParams.delete("team");
      hop.searchParams.delete("tab");
      expect(hop.href).toBe(webUrl("/apps/gameday/g1", guildId));
    }
    await inServer((sql) => {
      for (const table of ["notices", "posts", "game_changes", "availability"])
        expect(sql.exec(`SELECT 1 FROM ${table}`).toArray()).toEqual([]);
    });
  });
  it("keeps invited and confirmed substitutes, other teams and managers outside the team conversation", async () => {
    const event = gathering({ gameId: "g1", place: "KCI, Rink 1" });
    await write(people.alt, notice("North entrance"));
    await write(people.cap, event);
    const openId = await entry();
    const writer = await open(people.cap);
    const compose = await modal(people.cap, writer.id("Post announcement"));
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO sub_asks (id,game_id,kind,mode,state,started_by,started_at) VALUES ('a1','g1','goalie','all','asking','cap',?)",
        now,
      );
      sql.exec(
        "INSERT INTO sub_ask_people(ask_id,person_id,seq,state,asked_at,until) VALUES ('a1','sub',1,'asked',?,?)",
        now,
        now + 1800,
      );
    });
    expect((await panel(shared(people.sub, openId))).text).toContain(
      "Game unavailable",
    );
    await inServer((sql) => {
      sql.exec("UPDATE sub_asks SET state='filled',ended_at=?", now);
      sql.exec("UPDATE sub_ask_people SET state='accepted',answered_at=?", now);
      sql.exec(
        "INSERT INTO availability (game_id,person_id,status,guest,source,set_by,set_at,first_set_at) VALUES ('g1','sub','in',1,'web','sub',?,?)",
        now,
        now,
      );
    });
    expect(await details(people.sub)).toMatchObject({
      game: { guest: { state: "accepted" } },
    });
    for (const who of [people.sub, people.rival, people.mgr]) {
      for (const i of [
        shared(who, openId),
        press(who, writer.id("Maybe")),
        submit(who, compose.custom_id, "Tried"),
      ]) {
        const refused = await panel(i);
        expect(refused.labels).not.toContain("Rink guide");
        expect(refused.text).toContain("Game unavailable");
        expect(JSON.stringify(refused)).not.toMatch(
          /North entrance|Private|Drinks|Sam|Blue|Rally/,
        );
      }
    }
    expect(
      (await panel(submit(people.player, compose.custom_id, "Tried"))).text,
    ).toContain("Game unavailable");
    expect(
      (await panel(submit(people.alt, compose.custom_id, "Tried"))).text,
    ).not.toContain("Tried");
    expect(await details()).toMatchObject({
      hero: {
        announcements: [{ text: "North entrance" }],
        events: [{ counts: { in: 0, maybe: 0, out: 0 } }],
      },
    });
  });
  it("rechecks roles on the native form, an old button and a replay, even after a restart", async () => {
    const who = people.alt;
    await write(people.cap, gathering({ gameId: "g1" }));
    const start = await open(who);
    const form = await modal(who, start.id("Post announcement"));
    const posted = submit(who, form.custom_id, "West entrance");
    const saved = await panel(posted);
    const edit = await modal(who, saved.id("Edit"));
    const personal = press(who, saved.id("In"));
    await panel(personal);
    await evictDurableObject(workshop());
    const lostSeat = { ...who, roles: [blue] };
    for (const i of [
      submit(lostSeat, edit.custom_id, "Garage"),
      { ...posted, member: member(lostSeat) },
    ]) {
      const view = await panel(i);
      expect(view.text).toContain("Captains and Alternates only");
      expect(view.labels).not.toContain("Post announcement");
      expect(view.labels).not.toContain("Rally events");
    }
    expect(
      (await panel({ ...personal, member: member(lostSeat) })).text,
    ).toContain("Your reply · In");
    const departed = { ...who, roles: [] };
    for (const input of [posted, personal, press(who, saved.id("Remove"))]) {
      const refused = await panel({ ...input, member: member(departed) });
      expect(refused.text).toContain("Game unavailable");
      expect(refused.text).not.toMatch(/West entrance|Private booth/);
    }
    expect(await details()).toMatchObject({
      hero: { announcements: [{ text: "West entrance" }] },
    });
  });
  it("rejects a different server even for matching people, games, teams and event IDs", async () => {
    const id = "100000000000000099";
    await seedGameExtras(id);
    const other = namespace().getByName(id);
    const who = people.cap;
    const event = gathering({ gameId: "g1" });
    await write(who, event);
    await other.gamedayEventAction(who, event);
    await other.gamedayEventAction(who, notice("Other room"));
    const view = await open(who);
    const form = await modal(who, view.id("Post announcement"));
    for (const input of [
      shared(who, await entry()),
      press(who, view.id("In")),
      press(who, view.id("Refresh")),
      submit(who, form.custom_id, "Misdelivered"),
    ]) {
      const refused = await panel({ ...input, guild_id: id }, undefined, other);
      expect(refused.text).toContain("Game unavailable");
      expect(refused.text).not.toMatch(/Drinks|Other room|Misdelivered/);
    }
    expect(await other.player(who, "game", { id: "g1" })).toMatchObject({
      hero: {
        announcements: [{ text: "Other room" }],
        events: [{ myAnswer: null }],
      },
    });
  });
  it("closes old private controls when Teams are off", async () => {
    await write(people.cap, gathering({ gameId: "g1" }));
    const view = await open(people.cap);
    const form = await modal(people.cap, view.id("Post announcement"));
    await inServer((_, storage) =>
      storage.kv.put("modules", { team: { on: false, at: now, by: "test" } }),
    );
    for (const input of [
      press(people.cap, view.id("In")),
      submit(people.cap, form.custom_id, "Late"),
    ]) {
      const refused = await panel(input, 4);
      expect(refused.text).toContain(TEAMS_OFF);
      expect(refused.text).not.toMatch(/Drinks|Private booth|Late/);
    }
  });
  it.each(["game", "team", "role", "deletion", "team deletion"])(
    "refuses old private state after %s access disappears",
    async (reason) => {
      await write(people.cap, gathering({ gameId: "g1" }));
      const opening = await entry();
      const view = await open(people.alt);
      const input = press(people.alt, view.id("In"));
      const form = await modal(people.alt, view.id("Post announcement"));
      const posted = submit(people.alt, form.custom_id, "West entrance");
      await panel(posted);
      await panel(input);
      await inServer((sql) => {
        if (reason === "game")
          sql.exec("UPDATE games SET archived_at=0 WHERE id='g1'");
        if (reason === "team")
          sql.exec("UPDATE teams SET archived_at=0 WHERE id='t1'");
        if (reason === "role")
          sql.exec("DELETE FROM team_roles WHERE team_id='t1'");
        if (reason === "deletion") sql.exec("DELETE FROM games WHERE id='g1'");
        if (reason === "team deletion") {
          sql.exec("DELETE FROM games WHERE team_id='t1'");
          sql.exec("DELETE FROM teams WHERE id='t1'");
        }
      });
      for (const req of [
        shared(people.alt, opening),
        input,
        posted,
        submit(people.alt, form.custom_id, "Garage"),
      ]) {
        const refused = await panel(req);
        expect(refused.text).toContain("Game unavailable");
        expect(refused.text).not.toMatch(
          /West entrance|Private booth|Drinks|Garage/,
        );
      }
    },
  );
});

describe("Private choices", () => {
  it("pages games in sets of 25, checks the team and keeps UUID controls within Discord limits", async () => {
    const id = crypto.randomUUID();
    await inServer((sql) => {
      for (let offset = 1; offset <= 25; offset++)
        sql.exec(
          `INSERT INTO games (id,team_id,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,created_at,updated_at)
         SELECT ?,team_id,starts_at+?,ends_at+?,time_zone,local_date,local_time,opponent,source,created_at,updated_at FROM games WHERE id='g3'`,
          offset === 25 ? id : `extra${offset}`,
          offset * 86400,
          offset * 86400,
        );
    });
    const who = people.cap;
    const view = await open(who);
    const first = await panel(press(who, view.id("Other games")));
    assert.isDefined(first.menu);
    expect(first.menu.options).toHaveLength(25);
    expect(first.menu.options[0]).toMatchObject({
      value: "g3",
      description: "vs Wolves",
    });
    const rejected = await panel(press(who, first.menu.custom_id, [id]));
    expect(rejected.text).toContain("Game unavailable");
    const last = await panel(press(who, first.id("Next")));
    assert.isDefined(last.menu);
    expect(last.menu.options).toMatchObject([{ value: id }]);
    expect((await panel(press(who, last.id("Previous")))).menu).toEqual(
      first.menu,
    );
    const chosen = await panel(press(who, last.menu.custom_id, [id]));
    const form = await modal(who, chosen.id("Post announcement"));
    const saved = await panel(submit(who, form.custom_id, "Last game"));
    expect(
      (await modal(who, saved.id("Edit"))).components[1].component.value,
    ).toBe("Last game");
    expect(await details(people.player, id)).toMatchObject({
      hero: { announcements: [{ text: "Last game" }] },
    });
    expect((await open(who)).text).not.toContain("Last game");
    const member = people.both;
    const picker = await panel(
      press(member, (await open(member)).id("Other games")),
    );
    assert.isDefined(picker.menu);
    expect(
      (await panel(press(member, picker.menu.custom_id, ["g2"]))).text,
    ).toContain("Game unavailable");
  });
  it("paginates team choices and rejects a stale selection without switching teams", async () => {
    const who = people.player;
    await inServer((sql) => {
      for (let index = 1; index <= 25; index++) {
        const id = `team${index}`;
        sql.exec(
          "INSERT INTO teams (id,name) VALUES (?,?)",
          id,
          `Other ${index}`,
        );
        sql.exec(
          "INSERT INTO team_players (team_id,person_id,added_by,added_at) VALUES (?,'player','test',0)",
          id,
        );
      }
    });
    const opened = await open(who);
    const first = await panel(press(who, opened.id("Back to team")));
    assert.isDefined(first.menu);
    expect(first.menu.options).toHaveLength(25);
    const last = await panel(press(who, first.id("Next teams")));
    assert.isDefined(last.menu);
    expect(last.menu.options).toHaveLength(1);
    const option = last.menu.options[0];
    assert.isDefined(option);
    expect((await panel(press(who, last.id("Previous teams")))).menu).toEqual(
      first.menu,
    );
    const picked = press(who, last.menu.custom_id, [option.value]);
    expect((await panel(picked)).text).toContain(option.label);
    await inServer((sql) => {
      sql.exec("UPDATE teams SET archived_at=0 WHERE id=?", option.value);
    });
    expect(
      (await panel(press(who, last.menu.custom_id, [option.value]))).text,
    ).toContain("Team unavailable");
  });
  it("fits maximum-length announcements and events, and replies to the second matching title", async () => {
    const who = people.alt;
    const text = "*".repeat(300);
    const event = gathering({
      gameId: "g1",
      title: "T".repeat(80),
      place: "P".repeat(80),
      note: text,
    });
    await write(who, event);
    const second = { ...event, requestId: crypto.randomUUID(), start: "20:00" };
    await write(who, second);
    await write(who, notice("Old"));
    await write(who, notice(text));
    const first = await open(who);
    expect(first.text).toContain("Team event 1 of 2");
    const next = await panel(press(who, first.id("Next event")));
    expect(next.text).toContain("Team event 2 of 2");
    expect((await panel(press(who, next.id("Previous event")))).text).toBe(
      first.text,
    );
    expect((await panel(press(who, next.id("In")))).text).toContain(
      "Team event 2 of 2",
    );
    expect(await details(who)).toMatchObject({
      hero: {
        events: [
          { id: event.requestId, myAnswer: null },
          { id: second.requestId, myAnswer: "in" },
        ],
      },
    });
  });
});

describe("Linked event answers in Discord", () => {
  it("shows local civil times on both sides of a daylight saving change", async () => {
    await write(
      people.cap,
      gathering({
        gameId: "g1",
        date: "2030-03-10",
        start: "01:30",
        end: "03:15",
      }),
    );
    expect((await open(people.player)).text).toContain(
      "Sun Mar 10 · 1:30 AM PST to 3:15 AM PDT",
    );
  });
  it("answers the linked overnight gathering after puck drop without changing a late game answer", async () => {
    const event = gathering({
      gameId: "g1",
      start: "23:45",
      end: "00:45",
      endDate: "2030-01-02",
    });
    await write(people.cap, event);
    await inServer((sql) => {
      sql.exec("UPDATE games SET archived_at=1 WHERE id='g3'");
      sql.exec(
        `INSERT INTO availability (game_id,person_id,status,timing,note,source,set_by,set_at,first_set_at,running_late_at,running_late_minutes)
       VALUES ('g1','player','in','late','Parking','web','player',?,?,?,15)`,
        now,
        now,
        now,
      );
    });
    const original = () =>
      inServer((sql) =>
        sql
          .exec(
            "SELECT * FROM availability WHERE game_id='g1' AND person_id='player'",
          )
          .one(),
      );
    const before = await original();
    vi.setSystemTime(new Date("2030-01-02T08:05Z"));
    const first = await open(people.player);
    expect(first.text).toContain("Drinks");
    expect(first.text).not.toMatch(/Parking|Private game note/);
    expect(first.text).toMatch(
      /Tue Jan 1.*11:45 PM PST to Wed Jan 2.*12:45 AM PST/,
    );
    const input = press(people.player, first.id("Maybe"));
    const [answered, duplicate] = await Promise.all([
      panel(input),
      panel(input),
    ]);
    expect(answered.text).toContain("Your reply · Maybe");
    expect(duplicate.text).toEqual(answered.text);
    await evictDurableObject(workshop());
    expect((await panel(input)).text).toEqual(answered.text);
    const agreed = await panel(press(people.player, answered.id("In")));
    const declined = await panel(press(people.player, agreed.id("Out")));
    expect(declined.text).toContain("Your reply · Out");
    expect((await panel(input)).text).toContain("Your reply · Out");
    expect(await details()).toMatchObject({
      hero: {
        events: [{ id: event.requestId, myAnswer: "out", myAnswerVersion: 2 }],
      },
    });
    expect(await workshop().gamedayGame(people.alt, "g1", null)).toMatchObject({
      game: {
        events: [{ id: event.requestId, counts: { in: 0, maybe: 0, out: 1 } }],
      },
    });
    expect(await original()).toEqual(before);
    vi.setSystemTime(new Date("2030-01-02T08:45Z"));
    const closed = await panel(press(people.player, declined.id("In")));
    expect(closed.text).toContain("This event has ended");
    expect(closed.labels).not.toContain("In");
    expect(closed.text).toContain("Your reply · Out");
  });
  it("keeps two same-title gatherings independent across teams, game moves and a cancellation", async () => {
    const first = gathering({ gameId: "g1" });
    const second = gathering({ team: "t2", gameId: "g2", place: "Red booth" });
    await write(people.cap, first);
    await write(people.rival, second);
    const member = people.both;
    const blueView = await open(member);
    expect(blueView.text).toContain("Private booth");
    expect(blueView.text).not.toContain("Red booth");
    const redView = await nextGame(member, "g2");
    expect(redView.text).toContain("Red booth");
    expect(redView.text).not.toContain("Private booth");
    const forged = blueView.id("In").replace(":g1:", ":g2:");
    await panel(press(member, forged));
    expect(await details(member, "g2")).toMatchObject({
      hero: { events: [{ myAnswer: null }] },
    });
    await panel(press(member, redView.id("Maybe")));
    await inServer((sql) => {
      sql.exec(
        "UPDATE games SET starts_at=starts_at+86400,ends_at=ends_at+86400,status='postponed' WHERE id='g1'",
      );
    });
    const moved = await panel(press(member, blueView.id("Out")));
    expect(moved.text).toContain("Postponed");
    expect(moved.text).toContain("Game moved from Tue Jan 1");
    expect(moved.text).toContain("Your reply · Out");
    expect(moved.text).toContain("Tue Jan 1 · 7:00 PM PST");
    expect(await details(member, "g2")).toMatchObject({
      hero: { events: [{ myAnswer: "maybe" }] },
    });
    await write(
      people.alt,
      eventEdit(first.requestId, { action: "event-cancel" }),
    );
    const cancelled = await panel(press(member, moved.id("In")));
    expect(cancelled.text).toContain("This event is cancelled");
    expect(cancelled.labels).not.toContain("In");
    expect(await details(member)).toMatchObject({
      hero: { events: [{ cancelled: true, myAnswer: null }] },
    });
  });
  it("rejects a stale answer when the event was edited, detached, moved to another game or relinked", async () => {
    const event = gathering({ gameId: "g1" });
    await write(people.cap, event);
    const view = await open(people.player);
    const old = view.id("In");
    for (const [index, patch] of [
      { place: "Rink café" },
      { gameId: null },
      { gameId: "g3" },
      { gameId: "g1" },
    ].entries()) {
      expect(
        await write(
          people.alt,
          eventEdit(event.requestId, { ...patch, expectedVersion: index + 1 }),
        ),
      ).toHaveProperty("result.saved", true);
      const result = await panel(press(people.player, old));
      if (index === 0) expect(result.text).toContain("Rink café");
      else if (index !== 3) expect(result.text).not.toContain("Drinks");
      expect(
        await inServer((sql) =>
          sql.exec("SELECT 1 FROM event_answers").toArray(),
        ),
      ).toEqual([]);
    }
    const current = await open(people.player);
    expect(
      (await panel(press(people.player, current.id("In")))).text,
    ).toContain("Your reply · In");
  });
  it("resolves simultaneous answers across Discord and Stride with each person's own version", async () => {
    const event = gathering({ gameId: "g1" });
    await write(people.cap, event);
    const view = await open(people.player);
    const [button, web] = await Promise.all([
      panel(press(people.player, view.id("In"))),
      answer(people.player, {
        ...reply(event.requestId, "out"),
        expectedVersion: null,
      }),
    ]);
    const winner = "result" in web ? "Out" : "In";
    expect(button.text).toContain(`Your reply · ${winner}`);
    expect(await details()).toMatchObject({
      hero: {
        events: [{ myAnswer: winner.toLowerCase(), myAnswerVersion: 0 }],
      },
    });
    const stale = await panel(press(people.player, view.id("Maybe")));
    expect(stale.text).toContain("changed");
    expect(stale.text).toContain(`Your reply · ${winner}`);
    const late = await open(people.both);
    await panel(press(people.both, late.id("Maybe")));
    expect(
      (await panel(press(people.player, stale.id("Maybe")))).text,
    ).toContain("Maybe 2");
  });
});

describe("Stale and invalid announcements", () => {
  it("shows the winner of simultaneous same-second edits and refuses a stale removal", async () => {
    const first = notice("Main entrance");
    await write(people.cap, first);
    const [captain, alternate] = await Promise.all([
      open(people.cap),
      open(people.alt),
    ]);
    const [capEdit, altEdit, confirm] = await Promise.all([
      modal(people.cap, captain.id("Edit")),
      modal(people.alt, alternate.id("Edit")),
      panel(press(people.alt, alternate.id("Remove"))),
    ]);
    const requests = [
      submit(people.cap, capEdit.custom_id, "West gate"),
      submit(people.alt, altEdit.custom_id, "East gate"),
    ];
    const results = await Promise.all(requests.map((i) => panel(i)));
    const winner = results.findIndex((view) =>
      view.text.includes("Announcement saved."),
    );
    expect(winner).toBeGreaterThanOrEqual(0);
    const fresh = winner === 0 ? "West gate" : "East gate";
    expect(results[1 - winner]?.text).toContain("This announcement changed.");
    expect(results[1 - winner]?.text).toContain(fresh);
    expect(
      (await panel(press(people.alt, confirm.id("Remove")))).text,
    ).toContain("This announcement changed.");
    expect(await details()).toMatchObject({
      hero: { announcements: [{ text: fresh, version: 2, updatedAt: now }] },
    });
    expect(
      await write(
        people.cap,
        notice("Last change", {
          action: "announcement-edit",
          announcementId: first.requestId,
          expectedVersion: 2,
        }),
      ),
    ).toHaveProperty("result.saved", true);
    const replay = await panel(requests[winner] as Interaction);
    expect(replay.text).toContain("Last change");
    expect(replay.text).not.toContain("Announcement saved.");
  });
  it("preserves newest change first across multiple messages, including an edit from Rally", async () => {
    const first = notice("West gate");
    await write(people.cap, first);
    await write(people.alt, notice("North entrance"));
    const latest = await open(people.player);
    expect(latest.text).toContain("North entrance");
    expect(
      (await panel(press(people.player, latest.id("Older")))).text,
    ).toContain("West gate");
    const older = await open(people.alt);
    const prior = await panel(press(people.alt, older.id("Older")));
    const form = await modal(people.alt, prior.id("Edit"));
    expect(form.components[1].component.value).toBe("West gate");
    await write(
      people.cap,
      notice("East gate", {
        action: "announcement-edit",
        announcementId: first.requestId,
        expectedVersion: 1,
      }),
    );
    const refused = await panel(submit(people.alt, form.custom_id, "Old path"));
    expect(refused.text).toContain("This announcement changed.");
    expect(refused.text).toContain("East gate");
    expect((await open(people.player)).text).toContain("East gate");
    const earlier = await panel(press(people.alt, refused.id("Older")));
    expect(earlier.text).toContain("North entrance");
    expect(
      (await panel(press(people.alt, earlier.id("Newer")))).text,
    ).toContain("East gate");
  });
  it("scopes submitted text to this game, server, actor and audience and refuses stale game times", async () => {
    const view = await open(people.cap);
    const modalId = (await modal(people.cap, view.id("Post announcement")))
      .custom_id;
    for (const invalid of ["   ", "\0", "a".repeat(301)]) {
      const refused = await panel(submit(people.cap, modalId, invalid));
      expect(refused.text).toContain("Use 1 to 300 characters.");
    }
    const altered = submit(people.cap, modalId, "Wrong audience");
    altered.data.components.push({
      type: 18,
      component: { type: 4, custom_id: "audience", value: "everyone" },
    });
    await panel(altered);
    await panel(
      submit(people.cap, modalId.replace(":g1:", ":g3:"), "Wrong game"),
    );
    await panel(submit(people.alt, modalId, "Wrong person"));
    await panel(shared(people.cap, view.id("Post announcement")));
    const crossed = await panel(
      shared(
        people.cap,
        (await entry()).replace(guildId, "100000000000000099"),
      ),
    );
    expect(crossed.text).toContain("Game unavailable");
    const click = press(people.cap, modalId);
    expect((await panel(click)).text).toContain("Game unavailable");
    await inServer((sql) => {
      sql.exec(
        "UPDATE games SET starts_at=starts_at+3600,ends_at=ends_at+3600 WHERE id='g1'",
      );
    });
    const stale = await panel(submit(people.cap, modalId, "Old time"));
    expect(stale.text).toContain("6:00 AM PST");
    expect(stale.text).toContain("changed");
    expect(
      await inServer((sql) =>
        sql.exec("SELECT 1 FROM game_announcements").toArray(),
      ),
    ).toEqual([]);
    const fresh = await modal(people.cap, stale.id("Post announcement"));
    const saved = await panel(
      submit(people.cap, fresh.custom_id, "*Gate* <@123> @everyone"),
    );
    expect(saved.text).toContain("\\*Gate\\* \\<@\u200b123\\>");
    expect(await details()).toMatchObject({
      hero: { announcements: [{ text: "*Gate* <@123> @everyone" }] },
    });
  });
});
