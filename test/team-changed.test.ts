import { describe, expect, it } from "vitest";
import { onChanged } from "../src/team/games";
import { movedManyKey } from "../src/team/nudges";
import { type Bench, clock, stored } from "./scenes/bench";
import { answers, club, crests, game, PEOPLE } from "./scenes/club";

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

/** Changes a game as an edit does, without sending anything yet. */
const change = (
  bench: Bench,
  id: string,
  { at, status = "scheduled" }: { at?: string; status?: string },
) =>
  bench.inServer((_, sql) => {
    const before = sql.exec("SELECT * FROM games WHERE id = ?", id).one();
    const starts = at ? clock(at) : Number(before.starts_at);
    const [date, time] = at?.split("T") ?? [
      before.local_date,
      before.local_time,
    ];
    sql.exec(
      "UPDATE games SET starts_at = ?, ends_at = ?, local_date = ?, local_time = ?, status = ? WHERE id = ?",
      starts,
      starts + 75 * 60,
      date,
      time,
      status,
      id,
    );
    onChanged(sql, id, before as never, Math.floor(Date.now() / 1000));
  });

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
      await change(bench, "northshore", { at: "2026-12-17T22:15" });
      await Promise.all([bench.alarm(), bench.alarm()]);
      expect(told(bench, false)).toHaveLength(three.length);
      bench.at("2026-12-16T12:20");
      await change(bench, "northshore", { at: "2026-12-17T22:45" });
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
      await change(bench, "northshore", { at: "2026-12-17T22:15" });
      await change(bench, "hawks", { at: "2026-12-18T22:15" });
      await change(bench, "kings", { at: "2026-12-19T22:15" });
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
      await change(bench, "northshore", { at: "2026-12-17T22:15" });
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
      await change(bench, "northshore", { at: "2026-12-22T21:30" });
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
});
