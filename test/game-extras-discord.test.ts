import { evictDurableObject } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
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
const press = (who: Actor, custom_id: string, values?: string[]) =>
  interaction({
    type: 3,
    member: member(who),
    message: { id: "100000000000000055", flags: COMPONENTS_V2 | 64 },
    data: { custom_id, values },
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
    text: lines.join("\n").replaceAll("\u00a0", " "),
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
/** The private page of what the team wrote and planned around a game. */
const open = (who: Actor) => nextGame(who, "g1");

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
      expect(view.text).toContain("Your answer: Out");
      expect(view.text).not.toContain("Private game note");
      expect(view.labels).not.toContain("Write to the team");
      expect(view.labels).not.toContain("Open in Rally");
      const manage = await panel(press(people.alt, "tm:game:g1:manage"));
      if (status === "scheduled") {
        expect(manage.text).toContain("Sam");
        expect(manage.text).toContain("Bo");
      }
      const captain = await panel(press(people.alt, openId));
      expect(captain.id("Write to the team")).toBe("tm:game:g1:words");
      const hop = new URL(
        String(captain.controls.find((c) => c.label === "Open in Rally")?.url),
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
      "This game is gone",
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
      for (const i of [shared(who, openId), press(who, writer.id("Maybe"))]) {
        const refused = await panel(i);
        expect(refused.labels).not.toContain("Rink guide");
        expect(refused.text).toContain("This game is gone");
        expect(JSON.stringify(refused)).not.toMatch(
          /North entrance|Private|Drinks|Sam|Blue|Rally/,
        );
      }
    }
    expect(await details()).toMatchObject({
      hero: {
        announcements: [{ text: "North entrance" }],
        events: [{ counts: { in: 0, maybe: 0, out: 0 } }],
      },
    });
  });
  it("rechecks roles on an old button and a replay, even after a restart", async () => {
    const who = people.alt;
    await write(people.cap, gathering({ gameId: "g1" }));
    const personal = press(who, (await open(who)).id("In"));
    expect((await panel(personal)).labels).toContain("Write to the team");
    await evictDurableObject(workshop());
    const lostSeat = { ...who, roles: [blue] };
    const view = await panel({ ...personal, member: member(lostSeat) });
    expect(view.text).toContain("Your answer: In");
    expect(view.labels).not.toContain("Write to the team");
    expect(view.labels).not.toContain("Open in Rally");
    const departed = { ...who, roles: [] };
    const refused = await panel({ ...personal, member: member(departed) });
    expect(refused.text).toContain("This game is gone");
    expect(refused.text).not.toContain("Private booth");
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
    for (const input of [
      shared(who, await entry()),
      press(who, view.id("In")),
    ]) {
      const refused = await panel({ ...input, guild_id: id }, undefined, other);
      expect(refused.text).toContain("This game is gone");
      expect(refused.text).not.toMatch(/Drinks|Other room/);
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
    await inServer((_, storage) =>
      storage.kv.put("modules", { team: { on: false, at: now, by: "test" } }),
    );
    for (const input of [press(people.cap, view.id("In"))]) {
      const refused = await panel(input, 4);
      expect(refused.text).toContain(TEAMS_OFF);
      expect(refused.text).not.toMatch(/Drinks|Private booth/);
    }
  });
  it.each(["game", "team", "role", "deletion", "team deletion"])(
    "refuses old private state after %s access disappears",
    async (reason) => {
      await write(people.cap, gathering({ gameId: "g1" }));
      const opening = await entry();
      const view = await open(people.alt);
      const input = press(people.alt, view.id("In"));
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
      for (const req of [shared(people.alt, opening), input]) {
        const refused = await panel(req);
        expect(refused.text).toContain("This game is gone");
        expect(refused.text).not.toMatch(/Private booth|Drinks/);
      }
    },
  );
});

describe("Private choices", () => {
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
    expect(first.labels).toContain("Next event");
    const next = await panel(press(who, first.id("Next event")));
    expect(next.labels).not.toContain("Next event");
    expect((await panel(press(who, next.id("Previous event")))).text).toBe(
      first.text,
    );
    expect((await panel(press(who, next.id("In")))).labels).toContain(
      "Previous event",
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
      "Sun Mar 10, 1:30 AM to 3:15 AM",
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
    expect(first.text).toMatch(/Tue Jan 1, 11:45 PM to Wed Jan 2, 12:45 AM/);
    const input = press(people.player, first.id("Maybe"));
    const [answered, duplicate] = await Promise.all([
      panel(input),
      panel(input),
    ]);
    expect(answered.text).toContain("Your answer: Maybe");
    expect(duplicate.text).toEqual(answered.text);
    await evictDurableObject(workshop());
    expect((await panel(input)).text).toEqual(answered.text);
    const agreed = await panel(press(people.player, answered.id("In")));
    const declined = await panel(press(people.player, agreed.id("Out")));
    expect(declined.text).toContain("Your answer: Out");
    expect((await panel(input)).text).toContain("Your answer: Out");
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
    expect(closed.text).toContain("Your answer: Out");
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
    expect(moved.text).toContain("The game moved from Tue Jan 1");
    expect(moved.text).toContain("Your answer: Out");
    expect(moved.text).toContain("Tue Jan 1, 7:00 PM");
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
    ).toContain("Your answer: In");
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
    expect(button.text).toContain(`Your answer: ${winner}`);
    expect(await details()).toMatchObject({
      hero: {
        events: [{ myAnswer: winner.toLowerCase(), myAnswerVersion: 0 }],
      },
    });
    const stale = await panel(press(people.player, view.id("Maybe")));
    expect(stale.text).toContain("changed");
    expect(stale.text).toContain(`Your answer: ${winner}`);
    const late = await open(people.both);
    await panel(press(people.both, late.id("Maybe")));
    expect(
      (await panel(press(people.player, stale.id("Maybe")))).text,
    ).toContain("2 maybe");
  });
});

describe("Stale and invalid announcements", () => {
  it("preserves newest change first across multiple messages, including an edit from Rally", async () => {
    const first = notice("West gate");
    await write(people.cap, first);
    await write(people.alt, notice("North entrance"));
    const latest = await open(people.player);
    expect(latest.text).toContain("North entrance");
    expect(
      (await panel(press(people.player, latest.id("Next page")))).text,
    ).toContain("West gate");
    await write(
      people.cap,
      notice("East gate", {
        action: "announcement-edit",
        announcementId: first.requestId,
        expectedVersion: 1,
      }),
    );
    const edited = await open(people.player);
    expect(edited.text).toContain("East gate");
    const earlier = await panel(press(people.player, edited.id("Next page")));
    expect(earlier.text).toContain("North entrance");
    expect(
      (await panel(press(people.player, earlier.id("Previous page")))).text,
    ).toContain("East gate");
  });
});
