import { describe, expect, it } from "vitest";
import { filmSides, saveFilmSide } from "../src/team/coaching/film-sides";
import { scrimmageKey } from "../src/team/coaching/scrimmage-types";
import { coachingPanel } from "../src/team/coaching/service";
import { type CoachingActor, honeView } from "../src/team/coaching/view";
import { removeTeamGames } from "../src/team/games";
import { inServer, people, seedGameExtras } from "./game-extras-fixture";
import { guildId } from "./helpers";
import { scrimmageFixture } from "./scrimmage-fixture";

const who = { teamId: "t1", personId: "player" };
const kept = (sql: SqlStorage) =>
  sql.exec("SELECT game FROM hone_film_sides ORDER BY game").toArray();
const answered = (sql: SqlStorage, game: string) =>
  saveFilmSide(sql, who, { game, side: "left" });
const date = "2029-12-13";
const film = scrimmageKey(date);
const viewer: CoachingActor = {
  guildId,
  teamId: "t1",
  staff: false,
  userId: "player",
  personId: "player",
  now: Date.parse("2030-01-01T12:00Z") / 1000,
  review: false,
  admin: false,
};
const insert = (sql: SqlStorage, report = scrimmageFixture(date)) =>
  sql.exec(
    "INSERT OR REPLACE INTO hone_scrimmages(team_id,local_date,report) VALUES ('t1',?,?)",
    report.date,
    JSON.stringify(report),
  );
const replaced = () => {
  const next = scrimmageFixture(date);
  next.video.follow.id = "test-video3";
  return next;
};
async function filmed(plus = 1) {
  await seedGameExtras(guildId);
  await inServer((sql) => {
    sql.exec(
      "INSERT OR REPLACE INTO team_hone(team_id,enabled,plus_enabled,plus_granted) VALUES ('t1',1,?1,?1)",
      plus,
    );
    insert(sql);
  });
}
const press = (game: string) =>
  inServer((_, storage) =>
    coachingPanel(storage, viewer, {
      requestId: crypto.randomUUID(),
      action: "film-side",
      game,
      side: "left",
    }),
  );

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

  it("goes with its deleted team", async () => {
    await seedGameExtras(guildId);
    await inServer((sql) => {
      answered(sql, "g1");
      sql.exec("UPDATE games SET status='cancelled' WHERE team_id='t1'");
      removeTeamGames(sql, "t1");
      expect(kept(sql)).toEqual([]);
    });
  });

  it("reads a kept answer on a team with scrimmages and no game film", async () => {
    await filmed();
    const view = await inServer((sql) => {
      saveFilmSide(
        sql,
        { teamId: "t1", personId: "player" },
        {
          game: film,
          side: "right",
        },
      );
      return honeView(sql, viewer);
    });
    expect(view.replays).toBeUndefined();
    expect(view.filmSides).toEqual({ [film]: "right" });
  });

  it.each([
    [
      "deleted",
      (sql: SqlStorage) =>
        sql.exec("DELETE FROM hone_scrimmages WHERE local_date=?", date),
    ],
    [
      "changed to another recording",
      (sql: SqlStorage) =>
        sql.exec(
          "UPDATE hone_scrimmages SET report=? WHERE local_date=?",
          JSON.stringify(replaced()),
          date,
        ),
    ],
    ["replaced", (sql: SqlStorage) => insert(sql, replaced())],
  ])("goes with its scrimmage when that is %s", async (_, remove) => {
    await filmed();
    await inServer((sql) => {
      answered(sql, film);
      remove(sql);
      expect(kept(sql)).toEqual([]);
    });
  });

  it("stays when the same recording is imported again", async () => {
    await filmed();
    await inServer((sql) => {
      answered(sql, film);
      insert(sql);
      expect(kept(sql)).toEqual([{ game: film }]);
    });
  });

  it("is taken for a film the viewer can open, and no other", async () => {
    await filmed();
    await press(film);
    for (const game of ["scrimmage-2029-01-01", "g1", `game-${"a".repeat(36)}`])
      await expect(press(game)).rejects.toThrow("Choose an end.");
    expect(await inServer(kept)).toEqual([{ game: film }]);
  });

  it("is refused without Hone+", async () => {
    await filmed(0);
    await expect(press(film)).rejects.toThrow("Choose an end.");
    expect(await inServer(kept)).toEqual([]);
  });
});
