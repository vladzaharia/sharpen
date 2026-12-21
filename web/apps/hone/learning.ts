import type { LearningJump } from "../../../src/team/coaching/learning-types";
import {
  comparisonGames,
  groupFindings,
  sharedCounters,
} from "../../../src/team/coaching/reads";
import { highlightId } from "../../../src/team/coaching/replay-highlights";

export { currentFocus, gameFocus } from "../../../src/team/coaching/focus-cues";

import type { Metric } from "../../../src/team/coaching/topics";
import type { HoneData } from "../../../src/team/coaching/view";
import type { Visit } from "./data";
import { directGames, type FilmExample, type Subject } from "./review/model";

export function learningVisit(source: LearningJump, study?: string): Visit {
  if (source.kind === "replay") {
    const { id, at, play: playIndex, start, step } = source;
    const archive = id.startsWith("scrimmage-");
    const game = archive ? id.slice("scrimmage-".length) : id;
    return {
      page: archive ? "scrimmages" : "replays",
      game,
      at,
      ...(start !== undefined && playIndex !== undefined
        ? {
            bookmark: {
              game,
              at,
              start,
              playIndex,
              step,
              ...(study && { study }),
            },
          }
        : source.highlight
          ? {
              bookmark: {
                game,
                at,
                ...(study && { study }),
                read: highlightId({ kind: source.highlight, at }),
              },
            }
          : {}),
    };
  }
  if (source.kind === "report") return { page: "review", game: source.game };
  const { game, key, watch } = source;
  const subject: Subject =
    source.subject === "scout"
      ? {
          kind: "scout",
          group: true,
          id: source.opponent ?? "",
          ...(source.goalie && { goalie: true }),
        }
      : source.subject === "personal"
        ? { kind: "personal" }
        : { kind: "team", group: true };
  return {
    page: "review",
    example: { name: "film", subject, key, game, watch },
  };
}

// A lineup link points to a single clip. Never substitute the latest game,
// a teammate’s private review, or another opponent when a link expires.
export function draftExample(
  data: HoneData,
  staff: boolean,
  watch?: string,
  key?: string,
): FilmExample | undefined {
  if (!staff || !data.plus || !data.hone || !data.evidence || !watch || !key)
    return;
  const groups = [
    {
      subject: { kind: "team" as const, group: true as const },
      findings: groupFindings(data.evidence),
    },
    ...data.evidence.scouts.map((s) => ({
      subject: { kind: "scout" as const, id: s.id, group: true as const },
      findings: sharedCounters(s),
    })),
  ];
  for (const { subject, findings } of groups) {
    const row = findings.find((f) => f.key === key);
    const game = row?.games.find(
      (g) => !g.session && g.clips.some((c) => c.id === watch),
    );
    if (row && game)
      return { name: "film", subject, key: row.key, game: game.id, watch };
  }
}

/** A link can open only the decision and recording being discussed. */
export function opportunityFor(
  data: HoneData,
  subject: Subject,
  key: Metric | undefined,
  game?: string,
) {
  if (
    !data.plus ||
    !data.hone ||
    !key ||
    subject.kind === "player" ||
    subject.kind === "matchup"
  )
    return;
  const finding =
    !game &&
    subject.kind === "personal" &&
    data.evidence?.personal.find((f) => f.key === key);
  const reference = finding
    ? comparisonGames(finding).find((g) => g.seen)?.id
    : undefined;
  const date = game ?? reference;
  // A staff report may include plays that cannot be turned into a shared
  // lesson. Require a positive example in the eligible games for this club.
  const shared =
    subject.kind === "scout"
      ? sharedCounters(
          data.evidence?.scouts.find((s) => s.id === subject.id),
        ).find((f) => f.key === key)
      : undefined;
  const direct =
    subject.kind === "scout" && subject.direct
      ? data.evidence?.matchups.find((m) => m.id === subject.id)
      : undefined;
  const meetings = direct && directGames(direct);
  return data.learning?.cards.find(
    (c) =>
      c.key === key &&
      c.source === (subject.kind === "scout" ? "opponent" : subject.kind) &&
      c.samples.some(
        (s) =>
          (!date || s.game === date) &&
          (subject.kind !== "scout" ||
            ((c.role === "goalie") === !!subject.goalie &&
              data.next?.opponent === subject.id &&
              s.count?.hits &&
              (!subject.direct || meetings?.some((g) => g.id === s.game)) &&
              shared?.games.some((g) => g.id === s.game && g.hits > 0) &&
              (!s.jump ||
                (s.jump.kind === "clip" &&
                  s.jump.subject === "scout" &&
                  s.jump.opponent === subject.id &&
                  s.jump.key === key &&
                  s.jump.game === s.game)))),
      ),
  );
}
