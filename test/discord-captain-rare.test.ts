import { describe, expect, it } from "vitest";
import { answersFor } from "../src/team/availability";
import {
  fogHawks,
  id,
  lowerId,
  onTeam,
  WED,
} from "./scenes/03-captain-answers";
import rare from "./scenes/06-16";
import { Bench } from "./scenes/bench";
import { club } from "./scenes/club";

/** Jonesy's team and Wednesday's game. */
async function seeded() {
  const bench = new Bench();
  await bench.hold();
  await club(
    "2026-12-21T12:40",
    onTeam("Jonesy"),
    lowerId("Jonesy"),
    fogHawks,
  )(bench);
  return bench;
}
const done = (bench: Bench) => {
  for (const undo of bench.undo) undo();
};
const hold = (bench: Bench, who: "Hollander" | "Germaine") =>
  bench.held(
    "Take as an answer",
    { author: "Jonesy", content: "can't make it wed, sorry" },
    who,
  );
const said = (bench: Bench) => JSON.stringify(bench.out.at(-1));
const built = async (title: string) => {
  const scene = rare.find((one) => one.title === title);
  return JSON.stringify(await scene?.build());
};

describe("the rare cases of a game's answers", () => {
  it("tells a third goalie who is in net", async () => {
    const shown = await built("A third goalie");
    expect(shown).toContain("Both goalies are set. You are first");
    expect(shown).toContain("Goldberg and Gaffney have the nets");
  });

  it("reaches the names one list cannot take", async () => {
    const shown = await built("More names than Discord takes");
    expect(shown).toContain("25 names fit in one list");
    expect(shown).toContain(`${id("names:25")}`);
  });

  it("saves what a Captain reads from a message, late included", async () => {
    const bench = await seeded();
    try {
      await hold(bench, "Hollander");
      expect(bench.out.at(-1)?.form?.title).toMatch(
        /^Jonesy's answer for Wed 9:00\sPM$/,
      );
      expect(said(bench)).toContain("can't make it wed, sorry");
      await bench.submit({ a: "late" }, "Hollander");
      await bench.inServer((_, sql) => {
        expect(
          answersFor(sql, WED).find((one) => one.person_id === "jonesy"),
        ).toMatchObject({ status: "in", timing: "late" });
      });
    } finally {
      done(bench);
    }
  });

  it("gives a player no form for another player's message", async () => {
    const bench = await seeded();
    try {
      await hold(bench, "Germaine");
      expect(bench.out.at(-1)?.form).toBeUndefined();
      expect(said(bench)).toContain("tm:me:-:next");
    } finally {
      done(bench);
    }
  });
});
