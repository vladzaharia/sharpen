import { beforeEach, describe, expect, it } from "vitest";
import { cancelGame, deleteGame } from "../src/team/games";
import { sweepSeasonNews } from "../src/team/season-news";
import { listed, movedGame } from "./scenes/01-moved";
import { fogHawks } from "./scenes/03-captain-answers";
import { hand } from "./scenes/03-captain-handover";
import { noon, wanting } from "./scenes/03-wants";
import { Bench, stored } from "./scenes/bench";
import { club, PEOPLE, TEAM } from "./scenes/club";

beforeEach(({ task }) => {
  Object.assign(task.meta, { typedNames: true });
});
// Subs from outside the team, also where the server reads their roles again.
for (const who of ["Braden", "Wu", "Reed"] as const) PEOPLE[who].roles = [];

/** The words and labels of a message, one piece each. */
const words = (message: unknown) =>
  [
    ...JSON.stringify(message ?? "").matchAll(
      /"(?:content|label|description)":"((?:[^"\\]|\\.)*)"/g,
    ),
  ]
    .map((found) => found[1])
    .join(" | ");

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

describe("two places and one yes", () => {
  const asked = async () => {
    const b = new Bench();
    await b.hold();
    await listed(b);
    b.at("2026-12-10T18:00");
    await movedGame(b);
    await b.alarm();
    await b.press("Ask all 3", "Dolo");
    await b.alarm(3);
    return b;
  };
  /** The asker's own message of the ask, as it reads now. */
  const captain = (b: Bench) => {
    const own = b.out.find((x) =>
      JSON.stringify(x.message).includes(":cap-stop"),
    )?.id;
    return words(b.out.filter((x) => x.id === own).at(-1)?.message);
  };
  const last = (b: Bench, who: string) =>
    words(b.out.filter((x) => x.reader === who).at(-1)?.message);
  const id = (b: Bench, action: string) =>
    JSON.stringify(b.out).match(
      new RegExp(`tm:dm:\\d+:[^":]+:${action}`),
    )?.[0] as string;

  it("says who is in and what is left, to the Captain and to a sub", async () => {
    const b = await asked();
    const more = id(b, "cap-stop").replace("cap-stop", "cap-more");
    // Reed is free again, so there is somebody to choose.
    await b.inServer((_, sql) =>
      sql.exec("DELETE FROM sub_ask_people WHERE person_id = 'Reed'"),
    );
    await b.press("I'm in", "Braden");
    await b.alarm(3);
    expect(captain(b)).toMatch(/Braden is playing [^|]*\. 1 spot left/);
    expect(captain(b)).not.toContain("first two yeses");
    expect(last(b, "Wu")).toContain("first yes plays");
    expect(last(b, "Wu")).not.toContain("Braden");
    await b.pressDirect(more, "Dolo");
    expect(last(b, "Dolo")).toMatch(/Braden is playing [^|]*\. 1 spot left/);
    expect(last(b, "Dolo")).toContain("Wu is asked. The first yes plays");
  });

  it("never says the one who is in did not answer", async () => {
    const b = await asked();
    await b.press("I'm in", "Braden");
    await b.alarm(3);
    const start = await b.inServer((_, sql) =>
      Number(
        sql
          .exec("SELECT starts_at AS n FROM games WHERE id = 'northshore'")
          .one().n,
      ),
    );
    // Ten minutes before the game, past the ask's stop.
    b.at(
      new Date((start - 600) * 1000)
        .toLocaleString("sv-SE", { timeZone: "America/Los_Angeles" })
        .slice(0, 16)
        .replace(" ", "T"),
    );
    await b.alarm(4);
    const read = captain(b);
    expect(read).toContain("Wu and Reed did not answer");
    expect(read).toMatch(/Braden is playing [^|]*\. 1 spot left/);
    expect(read).not.toMatch(/Braden[^|]*did not answer/);
  });

  it("is not done when everybody has answered and one is missing", async () => {
    const b = await asked();
    await b.press("I'm in", "Braden");
    await b.press("Can't", "Wu");
    await b.press("Can't", "Reed");
    await b.alarm(3);
    const message = captain(b);
    expect(message).toContain("Wu and Reed can't");
    expect(message).toContain("1 spot left");
  });
});

/** Wu says he is the same league player Reed says he is. */
const second = (b: Bench) =>
  b.inServer((_, sql) => {
    sql.exec(
      "INSERT OR IGNORE INTO members (id, name) VALUES (?, 'Wu')",
      PEOPLE.Wu.id,
    );
    sql.exec(
      "INSERT INTO link_suggestions (kind, subject_id, target_ref, confidence, evidence, source, created_at) VALUES ('player-league', 'Wu', 'khl:990001:900001', 1, '[\"name\"]', 'claim', 2)",
    );
  });

const asking = (
  seed: (b: Bench) => Promise<unknown>,
  act: (b: Bench) => Promise<void>,
) =>
  stored(
    club("2026-12-21T11:00", async (b) => {
      await wanting(b);
      await seed(b);
    }),
    async (b) => {
      await noon(b);
      await act(b);
    },
  ).build();

const shown = (b: Bench) => words(b.out.at(-1)?.message);
const linked = (b: Bench) =>
  b.inServer((_, sql) =>
    sql
      .exec("SELECT person_id FROM player_league_links ORDER BY person_id")
      .toArray()
      .map((row) => row.person_id),
  );

describe("two asks for one league player", () => {
  it("have no press that answers both", async () => {
    await asking(second, async (b) => {
      expect(shown(b)).toContain("Say no to one");
      expect(shown(b)).not.toContain("Yes to all");
    });
  });

  it("stay open when an older message is pressed", async () => {
    await asking(
      async () => {},
      async (b) => {
        await second(b);
        await b.press("Yes to all 2", "Hollander");
        expect(await linked(b)).toEqual([]);
        expect(
          await b.inServer(
            (_, sql) => sql.exec("SELECT state FROM join_requests").one().state,
          ),
        ).toBe("accepted");
        expect(shown(b)).toContain("can't both be yes, so they stay open");
      },
    );
  });
});

describe("an ask about a person", () => {
  const long = "Mike O_Real of the Far North Rink";
  const named = (b: Bench) =>
    b.inServer((_, sql) =>
      sql.exec(
        "UPDATE members SET name = ? WHERE id = ?",
        long,
        PEOPLE.Reed.id,
      ),
    );

  it("says the whole name and which account it is, and rings nobody", async () => {
    await asking(named, async (b) => {
      const message = b.out.at(-1)?.message;
      expect(shown(b)).toContain(
        `Does Mike O\\\\_Real of the Far North Rink join?**\\n<@${PEOPLE.Reed.id}>, asked `,
      );
      expect(shown(b)).toMatch(
        new RegExp(
          `Is [^|]* your Gaffney\\?\\*\\*\\\\n<@${PEOPLE.Reed.id}>, number 1 on the league's list`,
        ),
      );
      expect(message?.allowed_mentions).toEqual({ parse: [] });
    });
  });

  it("puts no escape signs on a control", async () => {
    await asking(
      (b) =>
        b.inServer((_, sql) =>
          sql.exec(
            "UPDATE members SET name = 'J_R' WHERE id = ?",
            PEOPLE.Reed.id,
          ),
        ),
      async (b) => {
        expect(shown(b)).toContain("| Let J_R in |");
        await b.press("Say no to one", "Hollander");
        expect(shown(b)).toContain("| J_R |");
      },
    );
  });
});

describe("a new season in two leagues with one number", () => {
  it("is said for each of them", async () => {
    const b = new Bench();
    await b.hold();
    await club("2026-12-21T18:20", async () => {})(b);
    const said = await b.inServer((core, sql) => {
      const game = (league: string, season: string, at: number) =>
        sql.exec(
          "INSERT INTO games (id, team_id, provider, league_ref, season_ref, game_ref, starts_at, ends_at, time_zone, local_date, local_time, source, created_at, updated_at) VALUES (?, ?, 'khl', ?, ?, ?, ?, ?, 'America/Los_Angeles', '2027-01-05', '22:00', 'league', 1, 1)",
          `${league}-${season}`,
          TEAM,
          league,
          season,
          `${league}-${season}`,
          at,
          at + 3600,
        );
      game("990001", "4", seconds() - 86_400);
      for (const league of ["990001", "990002"]) {
        game(league, "5", seconds() + 86_400 * 14);
        sql.exec(
          "INSERT INTO league_seasons (provider, league_ref, season_ref, name, discovered_at) VALUES ('khl', ?, '5', 'Spring', 1)",
          league,
        );
        sql.exec(
          "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', ?, '5', '920001', 'test', 1)",
          TEAM,
          league,
        );
      }
      sweepSeasonNews(core, seconds());
      return sql
        .exec<{ id: string }>(
          "SELECT id FROM notices WHERE id LIKE 'season-news:%'",
        )
        .toArray()
        .map((row) => row.id.split(":")[3])
        .sort();
    });
    expect([...new Set(said)]).toEqual(["990001", "990002"]);
  });
});
