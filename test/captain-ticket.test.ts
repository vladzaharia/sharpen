import { afterEach, describe, expect, it, vi } from "vitest";
import { Bench } from "./scenes/bench";
import { answers, CHANNELS, club, game, positions, TEAM } from "./scenes/club";

let bench: Bench;
afterEach(() => {
  for (const undo of bench.undo) undo();
  vi.useRealTimers();
});

const listed = async (channel?: string) => {
  bench = new Bench();
  await bench.hold();
  await club("2026-12-10T09:00", game(), positions)(bench);
  await bench.inServer(({ storage }) => {
    storage.kv.put("settings", {
      ...storage.kv.get<object>("settings"),
      team: { captainsChannelId: channel ?? "" },
    });
  });
  await bench.alarm();
  return bench;
};
const tickets = () =>
  bench.out
    .filter((out) => JSON.stringify(out.message).includes("vs "))
    .map((out) => JSON.stringify(out.message))
    .filter((text) => /\d things? open|nothing open/.test(text));
const posts = () =>
  bench.inServer((_, sql) =>
    sql
      .exec<{ channel_id: string; active: number }>(
        "SELECT channel_id, active FROM posts WHERE kind = 'ca-bench'",
      )
      .toArray(),
  );

describe("the game's ticket in the Captains channel", () => {
  it("goes up two days before and is edited as answers change", async () => {
    await listed(CHANNELS.captains);
    expect(tickets()).toHaveLength(0);
    bench.at("2026-12-15T09:00");
    await bench.alarm(2);
    expect(await posts()).toEqual([
      { channel_id: CHANNELS.captains, active: 1 },
    ]);
    const first = tickets();
    expect(first).toHaveLength(1);
    await answers({ Moreau: "in" })(bench);
    await bench.alarm(2);
    expect(tickets().length).toBeGreaterThan(1);
    expect(await posts()).toHaveLength(1);
  });

  it("is not made where there is no Captains channel", async () => {
    await listed();
    bench.at("2026-12-15T09:00");
    await bench.alarm(2);
    expect(await posts()).toEqual([]);
  });

  it("is not made where a second team's Captains read the channel", async () => {
    await listed(CHANNELS.captains);
    await bench.inServer((_, sql) => {
      sql.exec(
        "INSERT INTO teams (id, name, label_color, jerseys) SELECT ? || '2', 'Ice Bears', label_color, jerseys FROM teams WHERE id = ?",
        TEAM,
        TEAM,
      );
    });
    bench.at("2026-12-15T09:00");
    await bench.alarm(2);
    expect(await posts()).toEqual([]);
  });

  it("is edited no more once a second team's Captains read the channel", async () => {
    await listed(CHANNELS.captains);
    bench.at("2026-12-15T09:00");
    await bench.alarm(2);
    await bench.inServer((_, sql) => {
      sql.exec(
        "INSERT INTO teams (id, name, label_color, jerseys) SELECT ? || '2', 'Ice Bears', label_color, jerseys FROM teams WHERE id = ?",
        TEAM,
        TEAM,
      );
    });
    const sent = tickets().length;
    await answers({ Moreau: "in" })(bench);
    await bench.alarm(2);
    expect(tickets()).toHaveLength(sent);
  });

  it("calls lines nobody has started on not set, not a draft", async () => {
    await listed(CHANNELS.captains);
    bench.at("2026-12-15T09:00");
    await bench.alarm(2);
    expect(tickets()[0]).toMatch(/Lines\**:? ?\**:?[^"\\]*not set/);
    expect(tickets()[0]).not.toContain("draft, not sent");
  });
});
