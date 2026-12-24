import { expect, it } from "vitest";
import { emojiChoices } from "./team-draft";

const owls = { id: "100000000000000081", name: "team_owls" };
const hawks = { id: "100000000000000082", name: "team_hawks" };

it("keeps a team's own logo among the choices when Discord lists no emoji", () => {
  // The saved logo, and "None" picked since.
  expect(emojiChoices([], owls, undefined)).toEqual([owls]);
  // The saved logo, and another one uploaded since.
  expect(emojiChoices([], owls, hawks)).toEqual([owls, hawks]);
});

it("offers a listed logo once, and nothing for a team without one", () => {
  expect(emojiChoices([hawks, owls], owls, owls)).toEqual([hawks, owls]);
  expect(emojiChoices([hawks], undefined, undefined)).toEqual([hawks]);
});
