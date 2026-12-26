/** A word to the team: who may say it, and what happens to its post. */

import { describe, expect, it } from "vitest";
import { fogHawks, id, WED } from "./scenes/03-captain-answers";
import { Bench } from "./scenes/bench";
import { answers, club } from "./scenes/club";

const seeded = async () => {
  const bench = new Bench();
  await bench.hold();
  await club(
    "2026-12-21T18:20",
    fogHawks,
    answers({ Shoresy: "in" }, WED),
  )(bench);
  return bench;
};

const tell = async (bench: Bench, text: string) => {
  await bench.pressDirect(id("word"), "Hollander");
  await bench.submit({ text, about: WED, ring: "in" }, "Hollander");
};

const posts = (bench: Bench) =>
  bench.inServer((_, sql) =>
    sql
      .exec<{ active: number; message_id: string | null }>(
        "SELECT active, message_id FROM posts WHERE kind = 'word'",
      )
      .toArray(),
  );

const inChannel = (bench: Bench, words: string) =>
  bench.out.filter((x) => JSON.stringify(x.message ?? "").includes(words));

describe("a word to the team", () => {
  it("is posted once, edited in place and deleted when taken down", async () => {
    const bench = await seeded();
    try {
      await tell(bench, "North lot is closed");
      await bench.alarm();
      expect(await posts(bench)).toMatchObject([{ active: 1 }]);
      await bench.pressDirect(id("words"), "Hollander");
      await bench.press(id("word-mend"), "Hollander");
      await bench.submit({ text: "Lot is open", keep: "up" }, "Hollander");
      await bench.alarm();
      expect(inChannel(bench, "**Lot is open**").length).toBeGreaterThan(0);
      await bench.pressDirect(id("words"), "Hollander");
      await bench.press(id("word-mend"), "Hollander");
      await bench.submit({ text: "Lot is open", keep: "down" }, "Hollander");
      await bench.press(id("word-drop"), "Hollander");
      await bench.alarm();
      expect(await posts(bench)).toMatchObject([{ active: 0 }]);
    } finally {
      for (const undo of bench.undo) undo();
    }
  });

  it("is refused to a player, and nothing is written", async () => {
    const bench = await seeded();
    try {
      await bench.pressDirect(id("word"), "Shoresy");
      expect(JSON.stringify(bench.out.at(-1)?.message)).not.toContain(
        "word-send",
      );
      expect(bench.out.at(-1)?.form).toBeUndefined();
      expect(await posts(bench)).toEqual([]);
    } finally {
      for (const undo of bench.undo) undo();
    }
  });

  it("rings only whom the Captain chose, whatever is typed", async () => {
    const bench = await seeded();
    try {
      await tell(bench, "@everyone [free](https://example.com)");
      await bench.alarm();
      const sent = inChannel(bench, "example.com").at(-1)?.message as {
        allowed_mentions: { parse: string[] };
      };
      expect(sent.allowed_mentions.parse).toEqual([]);
      expect(JSON.stringify(sent)).not.toContain("[free](");
    } finally {
      for (const undo of bench.undo) undo();
    }
  });

  it("takes ten a team in a day", async () => {
    const bench = await seeded();
    try {
      for (let n = 1; n <= 11; n++) await tell(bench, `Word ${n}`);
      expect(await posts(bench)).toHaveLength(10);
    } finally {
      for (const undo of bench.undo) undo();
    }
  });

  it.each(["an archived team", "a role taken away", "a paused server"])(
    "sends nothing from a form left open over %s",
    async (over) => {
      const bench = await seeded();
      try {
        await bench.pressDirect(id("word"), "Hollander");
        await bench.inServer(({ storage }, sql) => {
          if (over === "a paused server")
            storage.kv.put("suspended", { at: 0 });
          else if (over === "an archived team")
            sql.exec("UPDATE teams SET archived_at = 1");
          else
            storage.kv.put("settings", {
              ...storage.kv.get<object>("settings"),
              captainRoleId: "",
            });
        });
        await bench.submit(
          { text: "Too late", about: WED, ring: "in" },
          "Hollander",
        );
        await bench.alarm();
        expect(await posts(bench)).toEqual([]);
        expect(inChannel(bench, "**Too late**")).toEqual([]);
      } finally {
        for (const undo of bench.undo) undo();
      }
    },
  );
});
