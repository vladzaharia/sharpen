import { describe, expect, it } from "vitest";
import { filmSides, saveFilmSide } from "../src/team/coaching/film-sides";
import { deleteGame, removeTeamGames } from "../src/team/games";
import { inServer, people, seedGameExtras } from "./game-extras-fixture";
import { guildId } from "./helpers";

const who = { teamId: "t1", personId: "player" };
const kept = (sql: SqlStorage) =>
  sql.exec("SELECT game FROM hone_film_sides ORDER BY game").toArray();
const answered = (sql: SqlStorage, game: string) =>
  saveFilmSide(sql, who, { game, side: "left" });
const captain = {
  actorId: "cap",
  access: { manager: false },
  rank: () => "captain" as const,
};

describe("the kept end of a film", () => {
  it("takes a new answer over the old one", async () => {
    await seedGameExtras(guildId);
    await inServer((sql) => {
      answered(sql, "g1");
      saveFilmSide(sql, who, { game: "g1", side: "right" });
      expect(filmSides(sql, who)).toEqual({ g1: "right" });
    });
  });

  it("goes with its deleted person", async () => {
    await seedGameExtras(guildId);
    await inServer((sql) => {
      answered(sql, "g1");
      sql.exec("DELETE FROM profiles WHERE person_id=?", who.personId);
      sql.exec("DELETE FROM people WHERE id=?", who.personId);
      expect(kept(sql)).toEqual([]);
    });
  });

  it("goes with its deleted game", async () => {
    await seedGameExtras(guildId);
    await inServer((sql) => {
      answered(sql, "g1");
      answered(sql, "g3");
      deleteGame(sql, captain, "g3");
      expect(kept(sql)).toEqual([{ game: "g1" }]);
    });
  });

  it("goes with its deleted team", async () => {
    await seedGameExtras(guildId);
    await inServer((sql) => {
      answered(sql, "g1");
      sql.exec("UPDATE games SET status='cancelled' WHERE team_id='t1'");
      removeTeamGames(sql, "t1");
      expect(kept(sql)).toEqual([]);
    });
  });
});
