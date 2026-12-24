import type { CrestTeam } from "../../../../packages/ui/src";
import { goalsOf, pointsOf } from "../../../../src/copy";
import type { PlayerGameRow, PlayerProfile } from "../api";
import { plural } from "../shared";
import { sharedWords } from "./final";
import { type GoalStep, periodWords } from "./goals";
import { moodOf } from "./lead";

/** What the pictures of a final are made of. Nothing in them comes from elsewhere. */
export type Facts = {
  us: CrestTeam;
  them: CrestTeam;
  score: { home: number; away: number };
  date: string;
  unofficial?: boolean;
  /** Overtime or a shootout; nothing for regulation. */
  decidedIn?: string;
  /** Every goal of the night, or none when some are missing. */
  steps: GoalStep[];
  /** Our scorers, each once. */
  scorers: string[];
  me: { first?: string; name?: string; numeral?: string | null };
  /** The first goal I scored. */
  goal?: GoalStep;
  night?: {
    mvp: boolean;
    line: NonNullable<PlayerGameRow["myLine"]>;
    savePct?: string | null;
  };
  season?: {
    /** Signs the picture in place of the night's date. */
    name?: string;
    line: PlayerProfile["stats"][number]["line"];
    games: Pick<
      PlayerProfile["lastGames"][number],
      "goals" | "assists" | "saves"
    >[];
    goalie: boolean;
  };
};
export type CardKind = "score" | "steps" | "goal" | "night" | "season";

/** A word and how much of the width it fills, in percent. */
type Loud = { word: string; fit: number };

export const scoreWord = ({ score, them }: Facts): Loud => ({
  word: `${score.home === score.away ? "Tied" : score.home > score.away ? "Beat" : "Lost to"} ${them.name}`,
  fit: 90,
});

export const goalWords = (goal: GoalStep, first = "", names = true) => ({
  word: first ? `${first} scores` : "Goal",
  fit: 86,
  before: [
    goal.score[0] - (goal.ours ? 1 : 0),
    goal.score[1] - (goal.ours ? 0 : 1),
  ].join("–"),
  after: goal.score.join("–"),
  line: [
    names && goal.ours?.assists.length
      ? `From ${goal.ours.assists.join(" and ")}`
      : "",
    [periodWords(goal), goal.time].filter(Boolean).join(" "),
  ]
    .filter(Boolean)
    .join(", "),
});

export function nightWords({
  mvp,
  line,
  savePct,
}: NonNullable<Facts["night"]>): Loud & { line: string } {
  const did = line.goalie
    ? [plural(line.saves, "save")]
    : [
        line.goals > 0 && goalsOf(line.goals),
        line.assists > 0 && plural(line.assists, "assist"),
      ].filter((part) => part !== false);
  const more = line.goalie
    ? [savePct, `${goalsOf(line.goalsAgainst)} against`].filter(Boolean)
    : did;
  if (mvp)
    return {
      word: "MVP",
      fit: 62,
      line: (line.goalie ? [...did, savePct] : did).filter(Boolean).join(", "),
    };
  if (line.goalie) return { word: did.join(), fit: 88, line: more.join(", ") };
  const points = line.goals + line.assists;
  return {
    word: points ? pointsOf(points) : "Full effort",
    fit: 88,
    line: more.join(", "),
  };
}

/** The number of a season, what it counts, and one bar for every game. */
export function seasonWords({
  line,
  games,
  goalie,
}: NonNullable<Facts["season"]>) {
  if (goalie)
    return {
      number: line.savePct ?? String(line.saves),
      fit: line.savePct ? 90 : 52,
      of: line.savePct
        ? "Save percentage"
        : line.saves === 1
          ? "save"
          : "saves",
      line: `${plural(line.goalieGames, "game")}, ${plural(line.saves, "save")}`,
      runs: games.map(({ saves }) => [
        Math.min(2.1, Math.max(0, (saves - 10) / 6)),
        0,
      ]),
    };
  const runs = games.map(({ goals, assists }) => [goals, assists]);
  // A night of more than two points still stands under the slope.
  const most = Math.max(
    2,
    ...runs.map(([goals = 0, assists = 0]) => goals + assists),
  );
  return {
    number: String(line.points),
    fit: 52,
    of: line.points === 1 ? "point" : "points",
    line: `${plural(line.games, "game")}, ${goalsOf(line.goals)}, ${plural(line.assists, "assist")}`,
    runs: runs.map((run) => run.map((points) => (points * 2) / most)),
  };
}

export type StoryPage = { kind: CardKind; ms: number; says: string };

/** The pages of the story. A page nobody has the facts for is left out. */
export function pagesOf(facts: Facts): StoryPage[] {
  const { steps, goal, night, season, score } = facts;
  const pages: StoryPage[] = [
    {
      kind: "score",
      ms: 4200,
      says: sharedWords(
        `${scoreWord(facts).word}, ${score.home}–${score.away}`,
        facts,
      ).replace(". ", ", "),
    },
  ];
  if (steps.length)
    pages.push({ kind: "steps", ms: 4600, says: moodOf(steps) });
  if (goal)
    pages.push({
      kind: "goal",
      ms: 5200,
      says: `Your goal, ${goal.score.join("–")}`,
    });
  if (night) {
    const { word, line } = nightWords(night);
    pages.push({
      kind: "night",
      ms: 4200,
      says: [word, line].filter(Boolean).join(". "),
    });
  }
  if (season) {
    const { number, of } = seasonWords(season);
    pages.push({ kind: "season", ms: 4600, says: `${number} ${of}` });
  }
  return pages;
}

/** The pictures I can share. */
export const sharedOf = ({ goal, night }: Facts) => [
  { kind: "score" as const, name: "Score" },
  ...(goal ? [{ kind: "goal" as const, name: "My goal" }] : []),
  ...(night ? [{ kind: "night" as const, name: "My night" }] : []),
];

/** Names in lines no wider than `most`. A comma ends every line but the last. */
export function inLines(
  parts: string[],
  most: number,
  width: (line: string) => number,
) {
  const lines: string[] = [];
  for (const part of parts) {
    const last = lines.at(-1);
    const longer = last ? `${last}, ${part}` : part;
    if (last !== undefined && width(longer) > most) {
      lines[lines.length - 1] = `${last},`;
      lines.push(part);
    } else lines[Math.max(0, lines.length - 1)] = longer;
  }
  return lines;
}

/** The score after so many goals, in their order where it is known. */
export function countOf(
  { score: { home, away }, steps }: Pick<Facts, "score" | "steps">,
  goals: number,
): Facts["score"] {
  if (goals >= home + away) return { home, away };
  const [us, them] = steps[goals - 1]?.score ?? [];
  if (us !== undefined && them !== undefined) return { home: us, away: them };
  const theirs = Math.round((goals * away) / (home + away));
  return { home: goals - theirs, away: theirs };
}
