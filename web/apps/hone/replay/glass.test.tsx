import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Score } from "./glass";

type Desk = Parameters<typeof Score>[0]["desk"];
const goals = [
  { at: 30, watchAt: 24, forTeam: true },
  { at: 50, forTeam: false },
  { at: 90, forTeam: true },
];
const score = (seconds: number, session: object | undefined) =>
  renderToStaticMarkup(
    <Score desk={{ session, state: { seconds } } as unknown as Desk} />,
  )
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

describe("the score over the film", () => {
  it("counts the goals up to now, never one that is still to come", () => {
    const game = { opponent: "Wolves", goals };
    expect(score(0, game)).toBe("Us 0 Wolves 0");
    expect(score(24, game)).toBe("Us 1 Wolves 0");
    expect(score(60, game)).toBe("Us 1 Wolves 1");
  });

  it("is not there without goals or without a session", () => {
    expect(score(60, { opponent: "Wolves", goals: [] })).toBe("");
    expect(score(60, undefined)).toBe("");
  });
});
