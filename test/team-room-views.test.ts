import { evictDurableObject } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { enqueueNotice } from "../src/core/delivery";
import { gameRinkPath } from "../src/core/rink-guides";
import { webUrl } from "../src/discord-layout";
import { type CardGame, GAME_SQL } from "../src/team/card";
import { type GameRow, onChanged } from "../src/team/games";
import { runGameMerged } from "../src/team/league/game-merged";
import {
  gameDayEditTarget,
  gameDayNoticeId,
  noticeReady,
  nudgeNoticeId,
  queueGameDayEdits,
  recordGameDayDm,
} from "../src/team/nudges";
import { gameTicket } from "../src/team/posts";
import { officialRoomChanged } from "../src/team/rink/apply";
import { reportRoom, teamRoom } from "../src/team/rink/room";
import { ticketFacts } from "../src/team/ticket/state";
import { movedUpNoticeId } from "../src/team/waitlist";
import { inServer, now, people, setupGameExtras } from "./game-extras-fixture";
import { guildId, interaction, workshop } from "./helpers";

setupGameExtras();
const { player, both } = people;
const start = now + 3600;
const member = {
  user: { id: player.id, username: player.name },
  roles: player.roles,
  permissions: "0",
};
const press = (custom_id: string) =>
  interaction({
    type: 3,
    member,
    message: { id: "100000000000000050", flags: 64 },
    data: { custom_id },
  });
/** What the press answers, and what it queued to be drawn afterwards. */
const send = async (i: ReturnType<typeof interaction>) => {
  const last = () =>
    inServer((sql) =>
      sql
        .exec<{ at: number; response: string }>(
          "SELECT rowid AS at, response FROM replies ORDER BY rowid DESC LIMIT 1",
        )
        .toArray(),
    );
  const [before] = await last();
  const reply = await workshop().handle(i);
  const [after] = await last();
  return JSON.stringify([
    reply,
    after && after.at !== before?.at ? after.response : "",
  ]);
};
const list = () => send(press("tm:me:-:my-games"));
const team = () => send(interaction({ member, data: { name: "team" } }));
const card = () =>
  inServer((sql, storage) => {
    const game = sql.exec<CardGame>(`${GAME_SQL} WHERE games.id='g1'`).one();
    return JSON.stringify(gameTicket({ storage }, game, now));
  });

beforeEach(() =>
  inServer((sql) => {
    sql.exec(
      "UPDATE games SET rink='Kraken Community Iceplex' WHERE team_id='t1'",
    );
    sql.exec(`INSERT INTO game_rink_events
    (team_id, company, event_id, game_id, side, starts_at, ends_at, rink, sheet, changed_at, fetched_at)
    SELECT team_id, 'local', 'local:1', id, 'home', starts_at, ends_at, rink, '', 0, 0
    FROM games WHERE id='g1'`);
  }),
);

const post = (room: string | null) =>
  inServer((sql) => {
    sql.exec(
      "UPDATE game_rink_events SET locker_room=? WHERE game_id='g1'",
      room,
    );
    officialRoomChanged(sql, "g1", now);
  });
const share = (label: string) =>
  inServer((sql) => {
    reportRoom(
      sql,
      "g1",
      "both",
      label,
      teamRoom(sql, "g1", now)?.revision ?? "",
      now,
      both.roles,
    );
  });
function queued(storage: DurableObjectStorage, id: string, userId: string) {
  enqueueNotice(storage, {
    id,
    userId,
    ring: "dm.linked",
    startsAt: null,
    module: "team",
    message: { allowed_mentions: { parse: [] } },
  });
}
function ready(storage: DurableObjectStorage, id: string) {
  if (noticeReady({ storage }, id, now * 1000) === "drop") return;
  return storage.sql
    .exec<{ message: string }>("SELECT message FROM notices WHERE id=?", id)
    .one().message;
}

describe("Discord room sources", () => {
  it("keeps a room that was taken back, or of a game that is over, off the ticket", async () => {
    await post(null);
    await share("4");
    const room = (at: number) =>
      inServer(
        (sql) =>
          ticketFacts(
            sql,
            sql.exec<CardGame>(`${GAME_SQL} WHERE games.id='g1'`).one(),
            at,
          ).room,
      );
    expect(await room(now)).toBe("4");
    expect(await room(start + 86_400)).toBe("");
    await inServer((sql) => {
      sql.exec("DELETE FROM game_room_reports WHERE game_id='g1'");
    });
    expect(await room(now)).toBe("");
    await post("7");
    expect(await room(now)).toBe("7");
    expect(await room(start + 86_400)).toBe("");
  });

  it("upgrades a scheduled game in place and keeps its first report across restarts", async () => {
    await inServer((sql) => {
      sql.exec("DROP TRIGGER retire_game_room");
      sql.exec("DROP TABLE game_room_reports");
      sql.exec("DELETE FROM _migrations WHERE name='team-0065-room-reports'");
      sql.exec(
        "UPDATE game_rink_events SET locker_room='5' WHERE game_id='g1'",
      );
    });
    await evictDurableObject(workshop());
    expect(await inServer((sql) => teamRoom(sql, "g1", now))).toMatchObject({
      label: "5",
      source: "official",
      canReport: false,
    });
    await post(null);
    await share("8");
    await evictDurableObject(workshop());
    await inServer((sql) => {
      expect(teamRoom(sql, "g1", now)).toMatchObject({
        source: "team",
        label: "8",
        reportedBy: "Lee",
      });
      sql.exec("UPDATE games SET rink='Kirkland' WHERE id='g1'");
      expect(teamRoom(sql, "g1", now)?.label).toBeNull();
    });
  });

  it("keeps who shared a correction off the card and rechecks room and team on repeated answers", async () => {
    await inServer((sql) => {
      sql.exec(
        "UPDATE games SET locker_room='East', locker_by='person' WHERE id='g1'",
      );
    });
    expect(await card()).toContain("East");
    await share("Visitors B");
    const answer = press("tm:me:g1:maybe");
    for (const view of [await team(), await list(), await send(answer)]) {
      expect(view).toMatch(/Visitors B.*Shared by Lee/);
      expect(view).not.toContain("East");
    }
    expect(await card()).not.toMatch(/Shared by|Lee/);
    await post("LR17");
    await evictDurableObject(workshop());
    // Answered, so Next has moved on to another night.
    const again = () => send(press("tm:me:g1:maybe"));
    // The ticket hands the room to its drawn face.
    expect(await card()).toContain('"room":"LR17"');
    const shown = await again();
    expect(shown).toContain("Locker room 17");
    for (const view of [shown, await card()])
      expect(view).not.toMatch(/East|Visitors B|Shared by Lee/);
    await post(null);
    await share("West");
    expect(await again()).toMatch(/West.*Shared by Lee/);
    await inServer((sql) => {
      const receipt = sql
        .exec<{ result: string }>(
          "SELECT result FROM mutations WHERE id=?",
          `tm-int:${answer.id}`,
        )
        .one();
      expect(receipt.result).not.toMatch(/Visitors B|Lee|West/);
      expect(
        sql
          .exec(
            "SELECT status,version FROM availability WHERE game_id='g1' AND person_id='player'",
          )
          .one(),
      ).toEqual({ status: "maybe", version: 0 });
    });
    expect(
      await send({
        ...press("tm:me:g1:maybe"),
        member: { ...member, roles: [] },
      }),
    ).not.toMatch(/West|Lee/);
  });

  it("updates nudge and promotion DMs at delivery and suppresses a withdrawn copied room everywhere", async () => {
    const nudge = nudgeNoticeId("g1", start, both.id);
    const promoted = movedUpNoticeId("g1", now, player.id);
    await inServer((sql, storage) => {
      sql.exec(
        "UPDATE games SET locker_room='LR12',locker_by='rink' WHERE id='g1'",
      );
      sql.exec(
        `INSERT INTO availability (game_id,person_id,status,source,set_by,set_at,first_set_at,moved_up_at)
        VALUES ('g1','player','in','web','player',0,0,?)`,
        now,
      );
      queued(storage, nudge, both.id);
      queued(storage, promoted, player.id);
    });
    const messages = () =>
      inServer((_, storage) => [
        ready(storage, nudge),
        ready(storage, promoted),
      ]);
    await post("LR17");
    // The ask about games says the rink alone; the DM of a move up leads to the room.
    const [asked, moved] = await messages();
    expect(asked).toContain("Kraken Community Iceplex");
    expect(asked).not.toMatch(/[Rr]oom (12|17)/);
    expect(moved).toContain("Rink guide");
    expect(moved).not.toMatch(/Locker room (12|17)/);
    await post(null);
    for (const view of [
      await card(),
      await team(),
      await list(),
      ...(await messages()),
    ]) {
      expect(view).toContain("Kraken Community Iceplex");
      expect(view).not.toMatch(/Locker room (12|17)/);
    }
    await share("North");
    const [shared, up] = await messages();
    expect(shared).toContain("Kraken Community Iceplex");
    expect(shared).not.toMatch(/North|Lee/);
    expect(up).toContain("Rink guide");
    expect(await card()).not.toMatch(/Shared by|Lee/);
    await inServer((sql) => {
      sql.exec("UPDATE profiles SET roles='[]'");
    });
    expect(await messages()).toEqual([undefined, undefined]);
  });

  it("retargets an inherited game-day DM once when the start and place match", () =>
    inServer((sql, storage) => {
      sql.exec(
        "UPDATE games SET starts_at=?,ends_at=? WHERE id='g3'",
        start,
        start + 3600,
      );
      sql.exec(`INSERT INTO availability (game_id,person_id,status,source,set_by,set_at,first_set_at)
      VALUES ('g1','player','in','web','player',0,0)`);
      const first = gameDayNoticeId("g1", start, player.id);
      const target = {
        channelId: "100000000000000056",
        messageId: "100000000000000045",
      };
      queued(storage, first, player.id);
      expect(ready(storage, first)).toContain(
        webUrl(gameRinkPath("g1"), guildId),
      );
      sql.exec("DELETE FROM notices WHERE id=?", first);
      recordGameDayDm({ storage }, first, player.id, target);
      const before = sql
        .exec<GameRow>("SELECT * FROM games WHERE id='g3'")
        .one();
      runGameMerged(sql, "g1", "g3", now);
      sql.exec("DELETE FROM games WHERE id='g1'");
      onChanged(sql, "g3", before, now);
      const update = `game:g3:gdedit:${player.id}`;
      const message = ready(storage, update);
      expect(gameDayEditTarget({ storage }, update)).toEqual(target);
      expect(message).toContain(webUrl(gameRinkPath("g3"), guildId));
      expect(message).toContain(":gd:g3:late");
      expect(message).not.toMatch(/:g1:|\/games\/g1/);
      sql.exec("DELETE FROM notices WHERE id=?", update);
      recordGameDayDm({ storage }, update, player.id, target);
      queueGameDayEdits(sql, "g3");
      expect(
        sql.exec("SELECT id FROM notices WHERE id=?", update).toArray(),
      ).toEqual([]);
    }));
});
