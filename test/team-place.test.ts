import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { lockerRoomName, placeWords } from "../src/copy";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Core } from "../src/core/module";
import { textEmoji } from "../src/emojis";
import { Profiles } from "../src/profiles";
import { GAME_SQL } from "../src/team/card";
import type { DmGame } from "../src/team/dm-messages";
import { addGame, editGame, type Who } from "../src/team/games";
import { nightMessage } from "../src/team/night-dm";
import { placeLine } from "../src/team/place";
import { gameTicket } from "../src/team/posts";
import type { TeamRoom } from "../src/team/rink/room";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { guildId, namespace } from "./helpers";

const text = (value: unknown) => JSON.stringify(value);
const NOW = Date.UTC(2026, 11, 9, 12) / 1000;
const manager: Who = {
  access: { manager: true },
  actorId: "m",
  rank: () => null,
};
let sequence = 0;

/** A server with a Blue Team game (rink "Kraken Iceplex") in the future. */
const inServer = <T>(
  run: (ctx: { sql: SqlStorage; core: Core; game: DmGame }) => T,
) =>
  runInDurableObject(
    namespace().getByName(`team-place-${sequence++}`),
    async (_, state) => {
      runMigrations(state.storage, CORE_MIGRATIONS);
      runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
      const sql = state.storage.sql;
      const blue = new Profiles(sql).saveTeam({ name: "Blue Team" });
      const made = addGame(sql, manager, "America/Los_Angeles", NOW, {
        teamId: blue,
        date: "2027-01-12",
        time: "20:30",
        opponent: "Wolves",
        rink: "Kraken Iceplex",
      });
      const read = () =>
        sql
          .exec(`${GAME_SQL} WHERE games.id = ?`, made.id)
          .one() as unknown as DmGame;
      return run({
        sql,
        core: { storage: state.storage } as Core,
        get game() {
          return read();
        },
      });
    },
  );

describe("locker room names", () => {
  it.each([
    ["LR5", "Locker room 5"],
    ["lr 5", "Locker room 5"],
    ["LR-12", "Locker room 12"],
    ["Locker Room 6", "Locker room 6"],
    ["5", "Locker room 5"],
    ["  7 ", "Locker room 7"],
    ["LR B", "Locker room B"],
    ["Visitors B", "Visitors B"],
    ["Zamboni room", "Zamboni room"],
    ["B", "B"],
  ])("%s reads %s", (typed, shown) =>
    expect(lockerRoomName(typed)).toBe(shown),
  );

  it("joins the rink and the locker room, and leaves out what is empty", () => {
    expect(placeWords("Kraken Iceplex", "LR5")).toBe(
      "Kraken Iceplex · Locker room 5",
    );
    expect(placeWords("Kraken Iceplex", "")).toBe("Kraken Iceplex");
    expect(placeWords("", "")).toBe("");
    expect(placeWords("Kraken Iceplex", null)).toBe("Kraken Iceplex");
    expect(placeWords(undefined, undefined)).toBe("");
  });

  it("puts each emoji beside its words, and nothing when unknown", () => {
    expect(placeLine({ rink: "Kraken Iceplex", locker_room: "LR5" })).toBe(
      `${textEmoji("rink")} Kraken Iceplex · ${textEmoji("locker")} Locker room 5`,
    );
    expect(placeLine({ rink: "Kraken Iceplex", locker_room: "" })).toBe(
      `${textEmoji("rink")} Kraken Iceplex`,
    );
    expect(placeLine({ rink: "", locker_room: "" })).toBe("");
  });
});

describe("rink and locker room on Discord surfaces", () => {
  const both = (game: DmGame) => ({ ...game, locker_room: "LR5" });

  it("shows both on the team card, and no locker room when empty", () =>
    inServer(({ core, sql, game }) => {
      const bare = text(gameTicket(core, game, NOW));
      expect(bare).toContain("Kraken Iceplex");
      expect(bare).not.toContain("Locker room");
      editGame(sql, manager, NOW, game.id, { lockerRoom: "LR5" });
      // The room reaches the ticket's face on the night itself.
      const shown = text(gameTicket(core, game, game.starts_at - 3600));
      expect(shown).toContain("Kraken Iceplex");
      expect(shown).toContain('"room":"LR5"');
    }));

  it("shows both in the player's night, and no room when none is known", () =>
    inServer(({ core, game }) => {
      const room = { label: "5" } as TeamRoom;
      const shown = text(nightMessage(core, game, "cap", { room }));
      expect(shown).toContain("Kraken Iceplex");
      expect(shown).toContain("room 5");
      expect(text(nightMessage(core, game, "cap"))).not.toContain("room");
    }));

  it("opens the player's night with the skates still to come in", () =>
    inServer(({ core, sql, game }) => {
      const at = game.starts_at - 5400;
      const account = "100000000000000042";
      sql.exec(
        "INSERT OR IGNORE INTO people (id, name) VALUES ('cap', 'Player')",
      );
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id) VALUES (?, 'cap')",
        account,
      );
      sql.exec(
        "INSERT INTO sessions (id, config) VALUES ('before', ?)",
        JSON.stringify({
          id: "before",
          startsAt: at,
          capacity: 5,
          slotMinutes: 5,
        }),
      );
      sql.exec(
        "INSERT INTO reservations (session_id, slot, user_id, hollow_id) VALUES ('before', 2, ?, 'radius-1_2')",
        account,
      );
      const room = { label: "5" } as TeamRoom;
      const night = (now: number) =>
        text(nightMessage(core, game, "cap", { room, now }));
      expect(night(at)).toContain("skates in at");
      expect(night(at)).toContain("1/2″, slot 3, back at");
      // The room moves beside the rink, and the line is his again once the slot has passed.
      expect(night(at)).toContain("Kraken Iceplex, room 5");
      expect(night(at + 660)).not.toContain("skates in at");
    }));
});

describe("a locker room set after the card was posted", () => {
  it("marks the card for update, and the stored game reads it", () =>
    inServer(({ sql, game }) => {
      sql.exec(
        "INSERT INTO posts (id, kind, channel_id, message_id, expires_at, publish_at, next_attempt, module, subject, active) VALUES (?, 'game-card', 'c', 'm1', 1, 0, 0, 'team', ?, 1)",
        `game:${game.id}:card`,
        game.id,
      );
      const revision = () =>
        sql
          .exec<{ revision: number }>(
            "SELECT revision FROM posts WHERE id = ?",
            `game:${game.id}:card`,
          )
          .one().revision;
      const before = revision();
      editGame(sql, manager, NOW + 5, game.id, { lockerRoom: "LR5" });
      expect(revision()).toBe(before + 1);
      expect(
        sql
          .exec<{ locker_room: string }>(
            "SELECT locker_room FROM games WHERE id = ?",
            game.id,
          )
          .one().locker_room,
      ).toBe("LR5");
    }));
});
