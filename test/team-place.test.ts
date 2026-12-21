import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { lockerRoomName, placeWords } from "../src/copy";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Core } from "../src/core/module";
import { textEmoji } from "../src/emojis";
import { Profiles } from "../src/profiles";
import { cardMessage, GAME_SQL } from "../src/team/card";
import {
  type DmGame,
  gameDayMessage,
  nudgeMessage,
} from "../src/team/dm-messages";
import { addGame, editGame, type Who } from "../src/team/games";
import { myGamesMessage } from "../src/team/my-games";
import { placeLine } from "../src/team/place";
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
      const bare = text(cardMessage(core, game, NOW));
      expect(bare).toContain("Kraken Iceplex");
      expect(bare).not.toContain("Locker room");
      editGame(sql, manager, NOW, game.id, { lockerRoom: "LR5" });
      const shown = text(cardMessage(core, game, NOW));
      expect(shown).toContain("Kraken Iceplex");
      expect(shown).toContain("Locker room 5");
    }));

  it("shows both in the game-day DM, and no locker room when empty", () =>
    inServer(({ game }) => {
      const shown = text(gameDayMessage(both(game), guildId, undefined));
      expect(shown).toContain("Kraken Iceplex");
      expect(shown).toContain("Locker room 5");
      expect(text(gameDayMessage(game, guildId, undefined))).not.toContain(
        "Locker room",
      );
    }));

  it("shows both in the nudge, and no locker room when empty", () =>
    inServer(({ game }) => {
      expect(text(nudgeMessage(both(game), guildId, null))).toContain(
        "Locker room 5",
      );
      const bare = text(nudgeMessage(game, guildId, null));
      expect(bare).toContain("Kraken Iceplex");
      expect(bare).not.toContain("Locker room");
    }));

  it("shows both in My Games, and no locker room when empty", () =>
    inServer(({ sql, game }) => {
      sql.exec(
        "UPDATE games SET starts_at = ?, ends_at = ? WHERE id = ?",
        NOW + 86400,
        NOW + 90000,
        game.id,
      );
      const list = () =>
        text(
          myGamesMessage(
            sql,
            "p1",
            () => "player",
            { dm: false, guildId },
            NOW,
          ),
        );
      expect(list()).toContain("Kraken Iceplex");
      expect(list()).not.toContain("Locker room");
      sql.exec("UPDATE games SET locker_room = 'LR5' WHERE id = ?", game.id);
      expect(list()).toContain("Locker room 5");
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
