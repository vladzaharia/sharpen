import { describe, expect, it } from "vitest";
import { guildId } from "./helpers";
import { type Bench, type Out, stored } from "./scenes/bench";
import {
  answers,
  CHANNELS,
  club,
  game,
  PEOPLE,
  type Person,
} from "./scenes/club";
import { brokenMode } from "./team-stub";

describe.skipIf(brokenMode)("Your last game on Next", () => {
  it("is one line with the score and the way to the stats, once there is a score", async () => {
    const seen: string[] = [];
    await stored(
      club(
        "2026-12-10T09:00",
        game({ id: "old", at: "2026-12-03T21:30" }),
        answers({ Moreau: "in" }, "old"),
        game(),
      ),
      async (b) => {
        const next = async () => {
          await b.command("next", [], "Moreau");
          seen.push(JSON.stringify(b.out.at(-1)?.message));
        };
        await next();
        await b.inServer((_, sql) => {
          sql.exec(
            "UPDATE games SET status = 'final', goals_for = 4, goals_against = 2, result = 'W' WHERE id = 'old'",
          );
        });
        await next();
        return b.out.at(-1) as (typeof b.out)[number];
      },
    ).build();
    expect(seen[0]).not.toContain("Your last game");
    expect(seen[1]).toContain("Won 4–2 against Northshore");
    expect(seen[1]).toContain("tm:me:-:stats");
  });

  it("stands in a direct message too, and its My stats button answers there", async () => {
    let shown = "";
    let stats = "";
    await stored(
      club(
        "2026-12-10T09:00",
        game({ id: "old", at: "2026-12-03T21:30" }),
        answers({ Moreau: "in" }, "old"),
        game(),
      ),
      async (b) => {
        await b.inServer((_, sql) => {
          sql.exec(
            "UPDATE games SET status = 'final', goals_for = 4, goals_against = 2, result = 'W' WHERE id = 'old'",
          );
        });
        const press = async (custom_id: string) => {
          await b.pressDirect(custom_id);
          return JSON.stringify(
            b.out.findLast((out) => out.reader === "Moreau")?.message,
          );
        };
        const dm = `tm:dm:${guildId}:-`;
        shown = await press(`${dm}:next`);
        stats = await press(`${dm}:stats`);
        return b.out.at(-1) as (typeof b.out)[number];
      },
    ).build();
    expect(shown).toContain("Your last game");
    expect(shown).toContain(`tm:dm:${guildId}:-:stats`);
    expect(stats).toContain(`tm:dm:${guildId}:`);
    expect(stats).not.toContain("tm:me:");
  });
});

describe.skipIf(brokenMode)("Closed messages on Next", () => {
  it("stand above the game with Try again, until one gets through", async () => {
    const seen: string[] = [];
    await stored(club("2026-12-10T09:00", game()), async (b) => {
      const next = async () => {
        await b.command("next", [], "Moreau");
        seen.push(JSON.stringify(b.out.at(-1)?.message));
      };
      await next();
      await b.inServer((_, sql) => {
        sql.exec(
          "INSERT OR REPLACE INTO dm_channels (user_id, channel_id, blocked_at, checked_at) VALUES (?, NULL, 1, 1)",
          PEOPLE.Moreau.id,
        );
      });
      await next();
      return b.out.at(-1) as (typeof b.out)[number];
    }).build();
    expect(seen[0]).not.toContain("direct messages are closed");
    expect(seen[1]).toContain("direct messages are closed");
    expect(seen[1]).toContain("tm:me:-:testdm");
    expect(seen[1]).toContain("In or out?");
  });
});

/** A press on the final's button in the team's channel, without posting the card first. */
const onCard = (b: Bench, button: string, who: Person) => {
  const custom_id = `tm:game:northshore:${button}`;
  b.out.push({
    channel: CHANNELS["ice-owls"],
    message: { components: [{ type: 2, custom_id }] },
    time: Math.floor(Date.now() / 1000),
  } as unknown as Out);
  return b.press(custom_id, who);
};

/** Twenty-five players with the longest names, each with a penalty, and so many goals with two assists. */
const longNight = async (goals: number) => {
  let message: unknown;
  await stored(club("2026-12-10T09:00", game()), async (b) => {
    await b.inServer((_, sql) => {
      sql.exec(
        "UPDATE games SET status = 'final', goals_for = ?, goals_against = 2, result = 'W' WHERE id = 'northshore'",
        goals,
      );
      for (let n = 0; n < 25; n++) {
        const ref = `p${String(n).padStart(2, "0")}`;
        sql.exec(
          "INSERT INTO people (id, name, number) VALUES (?, ?, ?)",
          ref,
          `${String.fromCharCode(65 + n)} `.padEnd(32, "x"),
          String(n + 40),
        );
        sql.exec(
          `INSERT INTO game_player_stats (provider, league_ref, game_ref, player_ref, league_team_ref, person_id,
             sheet_name, goals, assists, pim, goalie, saves, shots_against, goals_against, source, sheet_hash, fetched_at)
           VALUES ('team', 'ice-owls', 'northshore', ?, 'ice-owls', ?, ?, 1, 2, 12, ?, ?, ?, ?, 'upload', 'h', 0)`,
          ref,
          ref,
          ref,
          n === 24 ? 1 : 0,
          n === 24 ? 30 : null,
          n === 24 ? 32 : null,
          n === 24 ? 2 : null,
        );
      }
      for (let seq = 0; seq < goals; seq++) {
        const ref = (n: number) =>
          `p${String((seq + n) % 25).padStart(2, "0")}`;
        sql.exec(
          `INSERT INTO game_goals (provider, league_ref, game_ref, seq, league_team_ref, period, clock, scorer_ref, assist1_ref, assist2_ref, source)
           VALUES ('team', 'ice-owls', 'northshore', ?, 'ice-owls', '1', '12:34', ?, ?, ?, 'upload')`,
          seq,
          ref(0),
          ref(1),
          ref(2),
        );
      }
    });
    // The Captain reads everyone's penalty minutes, so theirs is the longest.
    await onCard(b, "game-stats", "Hollander");
    message = b.out.at(-1)?.message;
    return b.out.at(-1) as (typeof b.out)[number];
  }).build();
  const texts: string[] = [];
  JSON.stringify(message, (key, value) => {
    if (key === "content" && typeof value === "string") texts.push(value);
    return value;
  });
  return { text: texts.join("\n"), length: texts.join("").length };
};

describe.skipIf(brokenMode)("Game stats", () => {
  it("lists twenty goals one by one", async () => {
    const { text, length } = await longNight(20);
    expect(text.match(/12:34 /g)).toHaveLength(20);
    expect(text).not.toContain("**Assists**");
    expect(length).toBeGreaterThan(1000);
    expect(length).toBeLessThan(4000);
  });

  it("tells a longer night player by player", async () => {
    const { text, length } = await longNight(21);
    expect(text).not.toContain("12:34");
    expect(text).toContain("Goals");
    expect(text).toContain("Assists");
    expect(length).toBeGreaterThan(1000);
    expect(length).toBeLessThan(4000);
  });

  it("refuses another team's player and somebody who left, as My stats does", async () => {
    const theirs = "100000000000000303";
    const held = [PEOPLE.Reed.roles, PEOPLE.Shoresy.roles];
    const said: string[] = [];
    try {
      await stored(club("2026-12-10T09:00", game()), async (b) => {
        PEOPLE.Reed.roles = [theirs];
        PEOPLE.Shoresy.roles = [];
        await b.inServer((_, sql) => {
          sql.exec(
            "UPDATE games SET status = 'final', goals_for = 4, goals_against = 2, result = 'W' WHERE id = 'northshore'",
          );
          sql.exec(
            "INSERT INTO teams (id, name, label_color, channel_id, channel_confirmed_at) VALUES ('mallards', 'Mallards', '#ffffff', '100000000000000509', 1)",
          );
          sql.exec(
            "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('mallards', ?, 'test', 0)",
            theirs,
          );
          for (const who of ["Reed", "Shoresy"] as const)
            sql.exec(
              "UPDATE profiles SET roles = ? WHERE discord_id = ?",
              JSON.stringify(PEOPLE[who].roles),
              PEOPLE[who].id,
            );
        });
        for (const who of ["Reed", "Shoresy"] as const)
          for (const button of ["game-stats", "my-stats"]) {
            await onCard(b, button, who);
            said.push(JSON.stringify(b.out.at(-1)?.message));
          }
        return b.out.at(-1) as (typeof b.out)[number];
      }).build();
    } finally {
      [PEOPLE.Reed.roles, PEOPLE.Shoresy.roles] = held as [string[], string[]];
    }
    expect(said).toHaveLength(4);
    expect(said[0]).toContain("Not on Ice Owls");
    expect(new Set(said).size).toBe(1);
  });
});
