import { expect, it } from "vitest";
import { activity, drills } from "../../../../src/training/practice";
import { validSetup } from "../../../../src/training/summary";
import { leadOf } from "./geometry";
import { markerNumber, readerOf, rinkCue, side } from "./jersey";
import { asYou } from "./you";

const setups = drills.flatMap((_, i) =>
  [1, 2, 3].flatMap((people) =>
    [false, true]
      .filter((goalie) => validSetup(i, people, goalie))
      .map((goalie) => activity(i, people, goalie)),
  ),
);

it("speaks to the reader", () => {
  const said = (text: string, id = "A") => asYou(text, id);
  expect(said("B holds. A passes inside, then turns up ice.")).toBe(
    "B holds. You pass inside, then turn up ice.",
  );
  expect(said("B, stay put. A, glance at C.")).toBe(
    "B, stay put. Glance at C.",
  );
  expect(said("B leads A only if A’s lane is clear.")).toBe(
    "B leads you only if your lane is clear.",
  );
  expect(said("A pass too far. A catches it.")).toBe(
    "A pass too far. You catch it.",
  );
  expect(said("Keep G in net. G is set.", "G")).toBe(
    "Stay in net. You are set.",
  );
});

it("puts the reader on the one who learns in every drill", () => {
  for (const x of setups)
    for (const scene of [x.pair.show, x.pair.avoid]) {
      const lead = leadOf(scene);
      const kit = { self: "18", you: true as const };
      expect(lead, x.title).toBeDefined();
      if (!lead) continue;
      expect(readerOf(scene, kit), x.title).toBe(lead);
      expect(markerNumber(scene, lead, kit), x.title).toBe("18");
      expect(side(scene, lead, kit), x.title).toBe("focus");
      // Nobody reads their own number, or "you turns", in a drill's words.
      const words = [...scene.beats, ...x.steps, x.setup, x.fix, x.target]
        .map((text) => rinkCue(text, scene, kit))
        .join(" ");
      expect(words, x.title).not.toContain("#18");
      expect(words, x.title).not.toMatch(
        /\b[Yy]ou (?!(?:as|pass|cross|miss|sideways)\b)\p{Ll}+s\b/u,
      );
    }
});

it("has the goalie learn wherever a goalie is in net", () => {
  for (const x of setups.filter((x) => x.selectedGoalie))
    expect(x.pair.show.focus, x.title).toBe("G");
});
