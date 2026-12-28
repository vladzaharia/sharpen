import { REVIEWS } from "../../../../src/copy";
import { canShareFocus } from "../../../../src/team/coaching/focus-cues";
import type {
  Focus,
  FocusChange,
  LearningSample,
  Opportunity,
} from "../../../../src/team/coaching/learning-types";
import { highlightNames } from "../../../../src/team/coaching/replay-highlights";
import type { HoneData } from "../../../../src/team/coaching/view";
import { matchesWords, positionName } from "../../../../src/training/platform";
import { stamp } from "../../../team/format";
import { replayClock } from "../replay/clock";

export const sources = {
  personal: "My findings",
  team: REVIEWS,
  opponent: "Opponent",
  report: "My report",
  play: "Teaching play",
  highlight: "Highlight",
} satisfies Record<Opportunity["source"], string>;

/** Whose play it is and where it is played, where that says something. */
export const about = (card: Opportunity) =>
  [
    card.source === "personal" && sources.personal,
    card.source === "team" && "Team",
    card.source === "opponent" && "Opponent",
    card.role === "goalie" && "In net",
  ].filter(Boolean);

export type Selection = {
  card: Opportunity;
  scope: "personal" | "team" | "recap" | "example";
  focus?: Focus;
};

function shared(card: Opportunity) {
  return card.source !== "personal" && card.source !== "report";
}

// Re-resolve every link on the current response. The same exercise can be
// both a private choice and a game cue with a different starting sample.
export function focusView(
  data: HoneData,
  staff: boolean,
  detail?: string,
  recording?: string,
) {
  const guide = data.hone && data.plus ? data.learning : undefined;
  const self = data.practice.self?.id;
  const cards = (guide?.cards ?? []).filter(
    (c) => c.samples.length && (shared(c) || (!staff && self)),
  );
  const personal =
    !staff && self && guide?.personal
      ? cards.find((c) => c.id === guide.personal?.id)
      : undefined;
  const team =
    data.next && guide?.team
      ? cards.find(
          (c) => c.id === guide.team?.id && canShareFocus(data.next, c),
        )
      : undefined;
  const recap =
    data.last &&
    guide?.recap &&
    canShareFocus(data.last, guide.recap.card) &&
    guide.recap.card.id === guide.recap.focus.id &&
    guide.recap.card.samples.length
      ? guide.recap
      : undefined;
  function select(): Selection | undefined {
    if (detail === "recap") return recap && { ...recap, scope: "recap" };
    if (detail === "team")
      return team && { card: team, focus: guide?.team, scope: "team" };
    const card = detail
      ? cards.find((c) => c.id === detail)
      : (personal ?? team ?? cards[0]);
    if (!card)
      return recap && (!detail || detail === recap.card.id)
        ? { ...recap, scope: "recap" }
        : undefined;
    if (card === personal)
      return { card, focus: guide?.personal, scope: "personal" };
    if (card === team) return { card, focus: guide?.team, scope: "team" };
    return { card, scope: "example" };
  }
  // A dated link must resolve on that card. A newer sample on the same
  // topic cannot silently take the place of a withdrawn recording.
  const candidate = select();
  const selected =
    recording && !candidate?.card.samples.some((s) => s.game === recording)
      ? undefined
      : candidate;
  const current = staff ? team : personal;
  let change: FocusChange | undefined;
  if (
    guide?.version &&
    self &&
    selected &&
    selected.scope !== "recap" &&
    (staff
      ? canShareFocus(data.next, selected.card)
      : selected.scope !== "team" || current !== selected.card)
  ) {
    change = {
      action: "focus",
      id: current === selected.card ? null : selected.card.id,
      version: guide.version,
    };
  }
  return { cards, personal, team, recap, selected, change };
}

export function confirmed(pending: FocusChange, current?: FocusChange) {
  return pending.version === current?.version && pending.id === current.id
    ? pending
    : undefined;
}

export type Filters = {
  query?: string;
  recording?: string;
  source?: string;
  role?: string;
  kind?: string;
};
export function kind(card: Opportunity) {
  if (card.kind) return highlightNames[card.kind];
  return card.key ? card.title : sources[card.source];
}

export function examples(cards: Opportunity[], filters: Filters) {
  const { query, recording, source, role, kind: name } = filters;
  return cards.filter((c) => {
    if (
      (source && c.source !== source) ||
      (role && role !== c.role) ||
      (name && kind(c) !== name)
    )
      return false;
    const samples = recording
      ? c.samples.filter((s) => s.game === recording)
      : c.samples;
    return (
      samples.length &&
      (!query ||
        matchesWords(query, [
          c.title,
          sources[c.source],
          positionName(c.role),
          c.lesson.cue,
          c.lesson.check,
          ...samples.flatMap((s) => [
            s.title,
            stamp(s.startsAt, Date.now() / 1000),
            s.session,
            s.jump && s.jump.kind !== "report"
              ? replayClock(s.jump.at)
              : undefined,
          ]),
        ]))
    );
  });
}

// Browsing a particular recording never moves the anchor used by a save.
export function rows({ card, focus }: Selection, recording?: string) {
  const main: { sample: LearningSample; label?: string }[] = [];
  const remaining = new Map(card.samples.map((s) => [s.game, s]));
  function show(sample?: LearningSample, label?: string) {
    if (sample && remaining.delete(sample.game)) main.push({ sample, label });
  }
  const newest = card.samples[0];
  if (focus) {
    show(focus.baseline, focus.baseline.count ? "Baseline" : undefined);
    show(focus.latest, "Follow-up");
  }
  // A zero-hit session may have a count but no example. Keep the count
  // on its date and show the newest playable example on its own date.
  if (!focus || !newest?.jump)
    show(newest, card.samples.length > 1 ? "Latest" : undefined);
  if (!newest?.jump) {
    const playable = card.samples.find(
      (s) => s.jump && s.jump.kind !== "report",
    );
    show(
      playable,
      playable?.jump?.kind === "replay" ? "Latest replay" : "Latest clip",
    );
  }
  if (recording) show(remaining.get(recording), "Selected recording");
  return { main, history: [...remaining.values()] };
}
