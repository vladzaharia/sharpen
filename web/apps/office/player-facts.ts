export const REPLIES = { in: "In", maybe: "Maybe", out: "Out" };

/** A player's next game and this season's lines, from their row. A row read
 * without them says nothing. */
export function playerFacts(
  row: {
    next?: {
      startsAt: number;
      opponent: string;
      answer: keyof typeof REPLIES | null;
      asked: boolean;
    } | null;
    stats?: { games: number; goals: number; assists: number } | null;
  },
  timeZone: string,
): [string, string][] {
  const { next, stats } = row;
  const facts: [string, string][] = [];
  if (next) {
    const day = new Intl.DateTimeFormat("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
      timeZone,
    }).format(next.startsAt * 1000);
    const reply = !next.asked
      ? "Not asked"
      : next.answer
        ? REPLIES[next.answer]
        : "No reply";
    facts.push(["Next game", `${next.opponent}, ${day} · ${reply}`]);
  }
  if (stats)
    facts.push(
      ["Games this season", String(stats.games)],
      ["Goals", String(stats.goals)],
      ["Assists", String(stats.assists)],
    );
  return facts;
}
