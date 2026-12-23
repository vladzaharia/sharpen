import type { gameStage } from "../../../brand";
import { finalMark, headWords } from "../../player/game/final";

type Result = {
  forfeit?: boolean;
  unofficial?: boolean;
  decidedIn?: string | null;
  goalsFor: number | null;
  goalsAgainst: number | null;
};
/** How the game stands: what is on the seam between the teams, and the words beside it. */
export type Stand =
  | { kind: "ahead" | "on" }
  | { kind: "off"; word: string }
  | { kind: "played"; seam: string; score?: true; word: string; line?: string };

export function standOf(
  {
    stage,
    result,
    practice,
  }: {
    stage: ReturnType<typeof gameStage>;
    result?: Result | null;
    practice?: boolean;
  },
  started: boolean,
): Stand {
  if (stage === "cancelled") return { kind: "off", word: "Cancelled" };
  if (stage === "postponed") return { kind: "off", word: "Postponed" };
  if (stage === "forfeit" || result?.forfeit) {
    const { word, line } = headWords({
      goalsFor: null,
      goalsAgainst: null,
      ...result,
      forfeit: true,
    });
    return {
      kind: "played",
      seam: word,
      word,
      // Who gave it up is only known from the score.
      line: line === "By forfeit" ? undefined : line,
    };
  }
  if (stage !== "final" && stage !== "ended")
    return { kind: started ? "on" : "ahead" };
  if (result?.goalsFor != null && result.goalsAgainst != null)
    return {
      kind: "played",
      seam: `${result.goalsFor}–${result.goalsAgainst}`,
      score: true,
      word: finalMark(result),
    };
  const word = stage === "final" ? "Final" : "Played";
  return {
    kind: "played",
    seam: word,
    word,
    ...(!practice && { line: "No score reported" }),
  };
}

/** What heads the lineup, or nothing when there is none to show. */
export function lineupTitle({
  enabled,
  roster,
  over,
  off,
}: {
  enabled: boolean;
  roster?: { state: string; published?: unknown } | null;
  over: boolean;
  off: boolean;
}) {
  if (!enabled) return over ? undefined : "Who’s in";
  if (!roster) return over || off ? "No lineup" : "No lineup yet";
  if (roster.state === "draft") return "Draft lineup";
  return roster.published ? "Published lineup" : "Lineup";
}
