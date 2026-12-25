import { evictDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { uploadForTeam } from "../src/team/league/upload-team";
import { movedManyKey } from "../src/team/nudges";
import { workshop } from "./helpers";
import { type Bench, stored } from "./scenes/bench";
import {
  answers,
  changeGame,
  closed,
  club,
  crests,
  game,
  PEOPLE,
} from "./scenes/club";

const three = ["Hollander", "Germaine", "Jonesy"] as const;
const set = club(
  "2026-12-16T12:00",
  game(),
  game({ id: "hawks", at: "2026-12-18T21:00", opponent: "Fog Hawks" }),
  game({ id: "kings", at: "2026-12-19T21:00", opponent: "Kings" }),
  answers({ Hollander: "in", Germaine: "in", Jonesy: "in" }),
  answers({ Hollander: "in" }, "hawks"),
  answers({ Hollander: "in" }, "kings"),
  crests,
);

/** The direct messages about a change: what rang, and what was edited. */
const told = (bench: Bench, edited: boolean) =>
  bench.out.filter(
    (out) =>
      Boolean(out.edited) === edited &&
      /moved|cancelled/i.test(JSON.stringify(out.message)) &&
      JSON.stringify(out.message).includes(":dm:"),
  );
const line = (bench: Bench) =>
  bench.out.filter((out) =>
    JSON.stringify(out.message?.allowed_mentions ?? {}).includes(
      PEOPLE.Jonesy.id,
    ),
  );

const run = async (steps: (bench: Bench) => Promise<void>) => {
  await stored(set, async (bench) => {
    await bench.alarm();
    await steps(bench);
    const last = bench.out.at(-1);
    if (!last) throw new Error("Nothing went out");
    return last;
  }).build();
};

describe("moved and cancelled games", () => {
  it("rings once for a game moved twice within 30 minutes, and leaves no line when all are reached", async () => {
    await run(async (bench) => {
      await changeGame("northshore", { at: "2026-12-17T22:15" })(bench);
      await Promise.all([bench.alarm(), bench.alarm()]);
      expect(told(bench, false)).toHaveLength(three.length);
      bench.at("2026-12-16T12:20");
      await changeGame("northshore", { at: "2026-12-17T22:45" })(bench);
      await bench.alarm();
      await bench.alarm();
      expect(told(bench, false)).toHaveLength(three.length);
      expect(told(bench, true)).toHaveLength(three.length);
      bench.at("2026-12-16T12:45");
      await bench.alarm();
      expect(line(bench)).toHaveLength(0);
    });
  });

  it("says three games changed at once in one message", async () => {
    await run(async (bench) => {
      await changeGame("northshore", { at: "2026-12-17T22:15" })(bench);
      await changeGame("hawks", { at: "2026-12-18T22:15" })(bench);
      await changeGame("kings", { at: "2026-12-19T22:15" })(bench);
      // What a schedule upload leaves: one notice for each person, with the list of games beside it.
      await bench.inServer((core, sql) => {
        const games = sql
          .exec<{ id: string; starts_at: number }>(
            "SELECT id, starts_at FROM games ORDER BY starts_at",
          )
          .toArray();
        const [carrier, ...rest] = sql
          .exec<{ id: string }>(
            "SELECT id FROM notices WHERE user_id = ? AND id LIKE '%:moved:%' ORDER BY starts_at",
            PEOPLE.Hollander.id,
          )
          .toArray();
        for (const { id } of rest)
          sql.exec("DELETE FROM notices WHERE id = ?", id);
        core.storage.kv.put(
          movedManyKey(carrier?.id ?? ""),
          games.map((g) => ({
            gameId: g.id,
            startsAt: g.starts_at,
            was: g.starts_at - 45 * 60,
            dated: false,
          })),
        );
      });
      await bench.alarm();
      const hollander = told(bench, false).filter(
        (out) => out.reader === "Hollander",
      );
      expect(hollander).toHaveLength(1);
    });
  });

  it("names those not reached in one line and takes it away after the evening", async () => {
    await run(async (bench) => {
      await bench.inServer((_, sql) => {
        sql.exec(
          "INSERT OR REPLACE INTO dm_channels (user_id, channel_id, blocked_at, checked_at) VALUES (?, NULL, 1, 1)",
          PEOPLE.Jonesy.id,
        );
      });
      await changeGame("northshore", { at: "2026-12-17T22:15" })(bench);
      await bench.alarm();
      bench.at("2026-12-16T12:10");
      await bench.alarm();
      await bench.alarm();
      expect(line(bench)).toHaveLength(1);
      bench.at("2026-12-18T04:05");
      await bench.alarm();
      const left = await bench.inServer((_, sql) =>
        sql.exec("SELECT 1 FROM person_messages WHERE kind = 'line'").toArray(),
      );
      expect(left).toHaveLength(0);
    });
  });

  it("asks again for a new date and counts no press from before it", async () => {
    await run(async (bench) => {
      await changeGame("northshore", { at: "2026-12-22T21:30" })(bench);
      await bench.alarm();
      const answered = await bench.inServer((_, sql) =>
        sql
          .exec<{ reconfirm: number }>(
            "SELECT reconfirm FROM availability WHERE game_id = 'northshore'",
          )
          .toArray(),
      );
      expect(answered.map((row) => row.reconfirm)).toEqual([1, 1, 1]);
    });
  });

  const stored_ = (bench: Bench) =>
    bench.inServer((_, sql) =>
      sql
        .exec<{ status: string; reconfirm: number }>(
          "SELECT status, reconfirm FROM availability WHERE game_id = 'northshore' AND person_id = 'Hollander'",
        )
        .one(),
    );
  const card = (bench: Bench) =>
    bench.out.find((out) =>
      JSON.stringify(out.message).includes('"tm:game:northshore:in'),
    );

  it("counts no press on the ticket from before a new date, and asks for the new one", async () => {
    await run(async (bench) => {
      const old = card(bench);
      bench.at("2026-12-16T12:09");
      await changeGame("northshore", { at: "2026-12-22T21:30" })(bench);
      await bench.alarm();
      bench.at("2026-12-16T12:10");
      await bench.pressOn(old, "tm:game:northshore:in", "Hollander");
      const answer = bench.out.at(-1);
      expect(answer?.reader).toBe("Hollander");
      expect(JSON.stringify(answer?.message)).toContain(
        "Thu vs Northshore moved to Tue 9:30 PM",
      );
      expect(JSON.stringify(answer?.message)).toContain("In or out?");
      expect(await stored_(bench)).toEqual({ status: "in", reconfirm: 1 });
    });
  });

  it("answers an old press on the same date with what it counted", async () => {
    await run(async (bench) => {
      const old = card(bench);
      bench.at("2026-12-16T12:09");
      await changeGame("northshore", { at: "2026-12-17T22:15" })(bench);
      await bench.alarm();
      bench.at("2026-12-16T12:10");
      await bench.pressOn(old, "tm:game:northshore:in", "Hollander");
      expect(JSON.stringify(bench.out.at(-1)?.message)).toMatch(
        /You are in for 10:15\sPM\. Thu was 9:30\sPM until now/,
      );
    });
  });

  it("sends once when the server restarts between the change and the sending", async () => {
    await run(async (bench) => {
      await changeGame("northshore", { at: "2026-12-17T22:15" })(bench);
      await evictDurableObject(workshop());
      await bench.alarm();
      await evictDurableObject(workshop());
      await bench.alarm();
      expect(told(bench, false)).toHaveLength(three.length);
    });
  });

  it("posts the channel's line once under two alarms at once", async () => {
    await run(async (bench) => {
      await closed("Jonesy")(bench);
      await changeGame("northshore", { at: "2026-12-17T22:15" })(bench);
      await bench.alarm();
      bench.at("2026-12-16T12:10");
      await Promise.all([bench.alarm(), bench.alarm()]);
      await bench.alarm();
      expect(line(bench)).toHaveLength(1);
    });
  });

  it("treats a move past midnight as another date everywhere", async () => {
    await run(async (bench) => {
      await changeGame("northshore", { at: "2026-12-17T23:30" })(bench);
      await bench.alarm();
      bench.at("2026-12-16T13:00");
      const before = bench.out.length;
      await changeGame("northshore", { at: "2026-12-18T00:15" })(bench);
      await bench.alarm();
      const said = JSON.stringify(
        bench.out.slice(before).map((out) => out.message),
      );
      expect(said).toMatch(/It was Thu\s11:30\sPM\. In or out\?/);
      expect(said).not.toContain("Who was in is still in");
      expect((await stored_(bench)).reconfirm).toBe(1);
    });
  });

  it("says two games one league file moved in one message", async () => {
    await run(async (bench) => {
      const file = (opponent: string, localDate: string) => ({
        gameRef: opponent,
        seasonRef: "winter",
        localDate,
        localTime: "22:15",
        rink: "Rink 2",
        home: { name: "Ice Owls" },
        away: { name: opponent },
        status: "scheduled" as const,
      });
      await bench.inServer((core, sql) => {
        // Both as an upload made them, so a new file moves them.
        sql.exec(
          "UPDATE games SET game_ref = 'upload:' || id WHERE id IN ('northshore', 'hawks')",
        );
        const upload = (
          confirm?: Parameters<typeof uploadForTeam>[6],
        ): ReturnType<typeof uploadForTeam> =>
          uploadForTeam(
            core,
            "ice-owls",
            "Ice Owls",
            "schedule",
            {
              games: [
                file("Northshore", "2026-12-17"),
                file("Fog Hawks", "2026-12-18"),
              ],
              warnings: [],
              coverage: { complete: false },
            } as unknown as Parameters<typeof uploadForTeam>[4],
            Math.floor(Date.now() / 1000),
            confirm,
          );
        upload(upload().pending);
      });
      await bench.alarm();
      const hollander = told(bench, false).filter(
        (out) => out.reader === "Hollander",
      );
      expect(hollander).toHaveLength(1);
      expect(JSON.stringify(hollander[0]?.message)).toContain("2 games moved");
    });
  });
});
