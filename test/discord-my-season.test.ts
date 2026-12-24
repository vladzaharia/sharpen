import { StringSelectMenuBuilder } from "@discordjs/builders";
import { describe, expect, it } from "vitest";
import type { TeamContext } from "../src/team/discord";
import { playedGames } from "../src/team/stats";
import { seasonPicture } from "../src/team/stats-discord";
import { type Bench, stored } from "./scenes/bench";
import { barnOwls, club, game, TEAM } from "./scenes/club";

const FRIDAY = "2026-12-18T09:00";

/** A played game with a line of Moreau's: entered by hand, or on a league's sheet. */
const played =
  (id: string, at: string, league = false, team = TEAM) =>
  async (bench: Bench) => {
    await game({ id, at, opponent: "Wolves" })(bench);
    await bench.inServer((_, sql) => {
      sql.exec("UPDATE games SET team_id = ? WHERE id = ?", team, id);
      if (league) {
        sql.exec(
          "INSERT INTO league_seasons (provider, league_ref, season_ref, name, discovered_at, started_at) VALUES ('khl', '990001', '1', 'Fall 2026', 1, 1)",
        );
        sql.exec(
          "INSERT INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', '990001', '1', '920001', 'test', 1)",
          TEAM,
        );
        sql.exec(
          "UPDATE games SET provider = 'khl', league_ref = '990001', season_ref = '1', game_ref = id WHERE id = ?",
          id,
        );
      }
      sql.exec(
        `INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, sheet_name, person_id, goalie, goals, assists, pim, source, sheet_hash, fetched_at)
         VALUES (?, ?, ?, 'Moreau', ?, 'Moreau', 'Moreau', 0, 1, 1, 0, 'upload', 'h', 0)`,
        league ? "khl" : "team",
        league ? "990001" : team,
        id,
        league ? "920001" : team,
      );
    });
  };

type Part = {
  type: number;
  custom_id?: string;
  components?: Part[];
  options?: { label: string; value: string; default?: boolean }[];
};
const parts = (list: unknown): Part[] =>
  ((list ?? []) as Part[]).flatMap((p) => [p, ...parts(p.components)]);
const terms = (bench: Bench) =>
  parts(bench.out.at(-1)?.message?.components).find((p) =>
    p.custom_id?.endsWith(":season-term"),
  );

const open = async (bench: Bench) => {
  await bench.command("everything");
  await bench.press("tm:me:-:open-view", "Moreau", ["stats"]);
};

const run = (seed: ReturnType<typeof club>, act: (b: Bench) => Promise<void>) =>
  stored(seed, act).build();

describe("My season in Discord", () => {
  it("lists games entered by hand beside a league season, in a list Discord takes", async () => {
    await run(
      club(
        FRIDAY,
        played("l1", "2026-10-01T21:00", true),
        played("m1", "2026-11-05T21:00"),
      ),
      async (b) => {
        await open(b);
        const select = terms(b);
        expect(() =>
          new StringSelectMenuBuilder(select as never).toJSON(),
        ).not.toThrow();
        expect(select?.options?.map((o) => o.value)).toEqual([
          "own",
          "khl:990001:1",
          "all",
        ]);
        await b.press("tm:me:-:season-term", "Moreau", ["khl:990001:1"]);
        await b.press("tm:me:-:season-term", "Moreau", ["own"]);
        expect(terms(b)?.options?.find((o) => o.default)?.value).toBe("own");
      },
    );
  });

  it("dates a night in the server's time zone", async () => {
    await run(club(FRIDAY, played("m1", "2026-11-05T21:30")), async (b) => {
      await b.inServer(({ storage }) => {
        storage.kv.put("settings", {
          ...storage.kv.get<object>("settings"),
          timeZone: "America/New_York",
        });
      });
      await open(b);
      expect(JSON.stringify(b.out.at(-1)?.message)).toContain("Nov 6");
    });
  });

  it("wears the club of the last game of the season shown", async () => {
    await run(
      club(
        FRIDAY,
        barnOwls,
        played("m1", "2026-10-01T21:00"),
        played("m2", "2026-11-05T21:00", false, "barn-owls"),
      ),
      async (b) => {
        await open(b);
        const picture = await b.inServer((core, sql) =>
          seasonPicture(
            { core } as TeamContext,
            "Moreau",
            playedGames(sql, "Moreau"),
            { big: "4", word: "points" },
            "This season",
          ),
        );
        expect(picture?.data.us.name).toBe("Barn Owls");
      },
    );
  });

  it("says who the leader is level with", async () => {
    await run(club(FRIDAY, played("m1", "2026-11-05T21:00")), async (b) => {
      await b.inServer((_, sql) => {
        sql.exec(
          `INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, sheet_name, person_id, goalie, goals, assists, pim, source, sheet_hash, fetched_at)
           VALUES ('team', ?, 'm1', 'Reed', ?, 'Reed', 'Reed', 0, 1, 1, 0, 'upload', 'h', 0)`,
          TEAM,
          TEAM,
        );
      });
      await open(b);
      await b.press("tm:me:-:leaders");
      expect(JSON.stringify(b.out.at(-1)?.message)).toContain(
        "You are first in points, tied with ",
      );
    });
  });

  it("names who he scores most with, and dots the games still to come", async () => {
    await run(
      club(
        FRIDAY,
        played("m1", "2026-11-05T21:00"),
        game({ id: "next", at: "2026-12-20T21:00", opponent: "Wolves" }),
      ),
      async (b) => {
        await b.inServer((_, sql) => {
          sql.exec(
            `INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, sheet_name, person_id, goalie, goals, assists, pim, source, sheet_hash, fetched_at)
             VALUES ('team', ?, 'm1', 'Germaine', ?, 'Germaine', 'Germaine', 0, 0, 2, 0, 'upload', 'h', 0)`,
            TEAM,
            TEAM,
          );
          sql.exec(
            "UPDATE game_player_stats SET goals = 2 WHERE person_id = 'Moreau'",
          );
          for (const seq of [1, 2])
            sql.exec(
              `INSERT INTO game_goals (provider, league_ref, game_ref, seq, league_team_ref, scorer_ref, assist1_ref, period, source)
               VALUES ('team', ?, 'm1', ?, ?, 'Moreau', 'Germaine', '1', 'upload')`,
              TEAM,
              seq,
              TEAM,
            );
        });
        await open(b);
        expect(JSON.stringify(b.out)).toContain("Germaine, 2 of 2");
        const picture = await b.inServer((core, sql) =>
          seasonPicture(
            { core } as TeamContext,
            "Moreau",
            playedGames(sql, "Moreau"),
            { big: "2", word: "points" },
            "This season",
          ),
        );
        expect(picture?.data.toCome).toBe(1);
      },
    );
  });
});
