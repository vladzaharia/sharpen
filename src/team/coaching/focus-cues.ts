import type { Opportunity } from "./learning-types";
import { trainingPosition } from "./practice-reads";
import type { HoneData, HoneGame } from "./view";

// A lesson from a different game can still be studied privately. Only the
// target fixture determines whether the team can use it as a game cue.
export function canShareFocus(game: HoneGame | null, card: Opportunity) {
  return (
    !!game &&
    game.kind !== "practice" &&
    card.source !== "personal" &&
    card.source !== "report" &&
    (game.kind !== "scrimmage" || card.role === "skater")
  );
}

export function currentFocus(data: HoneData, staff: boolean) {
  if (!data.hone || !data.plus || !data.learning) return;
  const { personal, team, cards } = data.learning;
  const role = trainingPosition(data, staff);
  for (const f of [
    !staff && data.practice.self && personal,
    data.next && team,
  ]) {
    if (!f) continue;
    const card = cards.find((x) => x.id === f.id && (staff || x.role === role));
    if (card && (f !== team || canShareFocus(data.next, card)))
      return { card, focus: f, shared: f === team };
  }
}
// When there is no assigned decision, offer the first relevant recording as
// an example. A recorded shift puts a player on the ice, not on the puck.
export function suggestedMoment(data: HoneData, staff: boolean) {
  if (
    !data.hone ||
    !data.plus ||
    !data.learning ||
    data.practice.plan?.drills.length ||
    currentFocus(data, staff)
  )
    return;
  const role = trainingPosition(data, staff);
  // A shift chart can precede the film. It has no replay of its own.
  const example = data.learning.cards.find(
    (c) => c.role === role && c.source !== "report",
  );
  if (
    example &&
    (example.source === "play" || example.source === "highlight") &&
    example.samples[0]?.jump?.kind === "replay"
  )
    return example;
}

// Match a game card to its actual fixture. A new opponent, another player's
// history, or an earlier game must never inherit the next game's cue.
export function gameFocus(data: HoneData, staff: boolean, game: string) {
  const guide = data.learning;
  if (!guide || !data.plus || !data.hone) return [];
  const next = data.next?.id === game;
  const previous = data.last?.id === game;
  const result: { name: string; title: string; cue: string; detail: string }[] =
    [];
  if (!staff && data.practice.self && guide.personal) {
    const f = guide.personal;
    const row = guide.cards.find((c) => c.id === f.id);
    const follow = f.latest?.game === game;
    if (
      row &&
      (follow || (next && row.role === trainingPosition(data, false)))
    ) {
      result.push({
        name: follow ? "My progress" : "My focus",
        title: row.title,
        cue: follow ? row.lesson.check : row.lesson.cue,
        detail: row.id,
      });
    }
  }
  const team =
    next && guide.team
      ? guide.cards.find((c) => c.id === guide.team?.id)
      : previous
        ? guide.recap?.card
        : undefined;
  if (
    team &&
    canShareFocus(next ? data.next : data.last, team) &&
    !result.some((x) => x.detail === team.id)
  ) {
    result.push({
      name: team.role === "goalie" ? "Goalie focus" : "Game focus",
      title: team.title,
      cue: team.lesson.cue,
      detail: next ? "team" : "recap",
    });
  }
  return result;
}
