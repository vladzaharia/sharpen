import { describe, expect, it } from "vitest";
import { cancelGame, deleteGame } from "../src/team/games";
import { fogHawks } from "./scenes/03-captain-answers";
import { hand } from "./scenes/03-captain-handover";
import { Bench } from "./scenes/bench";
import { club, PEOPLE, TEAM } from "./scenes/club";

const manager = {
  access: { manager: true },
  actorId: PEOPLE.Hollander.id,
  rank: () => "captain",
} as never;
const seconds = () => Math.floor(Date.now() / 1000);

describe("a Captain's messages about a game that is gone", () => {
  const kept = async (gone: (b: Bench, game: string) => Promise<unknown>) => {
    const b = new Bench();
    await b.hold();
    await club("2026-12-21T18:20", fogHawks)(b);
    await hand(b);
    await b.alarm(4);
    const game = await b.inServer((_, sql) => {
      const id = String(
        sql
          .exec(
            "SELECT id FROM games WHERE team_id = ? AND starts_at > ? AND status = 'scheduled' ORDER BY starts_at DESC LIMIT 1",
            TEAM,
            seconds(),
          )
          .one().id,
      );
      // As a game typed in by hand with nothing posted, so it can be deleted.
      sql.exec("UPDATE games SET source = 'manual' WHERE id = ?", id);
      sql.exec("UPDATE posts SET message_id = NULL WHERE instr(id, ?) > 0", id);
      for (const notice of [
        `ca:${id}:status:1`,
        `ca-kept:${id}:status:1`,
        `ca:check:${id}:1`,
        `ca-kept:check:${id}:1`,
      ])
        sql.exec(
          "INSERT INTO notices (id, user_id, message, next_attempt, module) VALUES (?, '1', '{}', ?, 'team')",
          notice,
          Date.now() + 86_400_000,
        );
      return id;
    });
    await gone(b, game);
    return b.inServer((_, sql) =>
      sql
        .exec<{ id: string }>(
          "SELECT id FROM notices WHERE instr(id, ?) > 0 AND id LIKE 'ca%'",
          game,
        )
        .toArray(),
    );
  };

  it("are not sent once it is called off", async () => {
    const left = await kept((b, game) =>
      b.inServer((_, sql) => cancelGame(sql, manager, seconds(), game)),
    );
    expect(left).toEqual([]);
  });

  it("are not sent once it is deleted", async () => {
    const left = await kept((b, game) =>
      b.inServer((_, sql) => deleteGame(sql, manager, game)),
    );
    expect(left).toEqual([]);
  });
});
