import { counted } from "../../copy";
import { dayLabel } from "../../core/game-clock";
import { escapeMarkdown } from "../../discord-layout";
import { textEmoji } from "../../emojis";
import type { MessageRows } from "../../protocol";
import { exerciseIds } from "../../training/away/catalog";
import { exercise } from "../../training/away/session";
import { groupLabel, previewDrill } from "../../training/practice";
import { filmClock } from "../film-facts";
import { check, keyOf, row, type Training } from "./discord-controls";
import { drillValue } from "./discord-library";
import { observationButtons } from "./discord-observations";
import {
  canShareFocus,
  currentFocus,
  gameFocus,
  suggestedMoment,
} from "./focus-cues";
import { applyFocus } from "./learning";
import type {
  Focus,
  FocusChange,
  LearningSample,
  Opportunity,
} from "./learning-types";
import { sessionCode } from "./lesson-links";
import { lessonSession, lessonWorkout } from "./lesson-session";
import { count, unitOf } from "./reads";
import { scrimmageResources } from "./scrimmage-resources";
import { scrimmageKey } from "./scrimmage-types";
import { teaching, topics } from "./topics";
import type { HoneGame } from "./view";

const unavailable = "Focus unavailable.";
const changed = "Focus changed. Open it again.";
const name = (c: Training) => (c.staff ? "Game focus" : "My focus");
/** The moment a player is shown first: the focus opens on it. */
export function suggestedFocus(c: Training) {
  const { cards, dates, latest } = focusOptions(c);
  const suggested = !c.actor.review && suggestedMoment(c.data, c.staff);
  return suggested && (dates.has(suggested) || !cards.includes(suggested))
    ? latest
    : suggested;
}
export const focusButton = (c: Training, id = "") =>
  c.button("focus", name(c), id);

const sources = {
  personal: "Reviews",
  report: "My report",
  team: "Team",
  opponent: "Opponent",
  play: "Teaching play",
  highlight: "Video moment",
};

function when(c: Training, game: HoneGame) {
  return `${textEmoji("game")} ${escapeMarkdown(game.title)} · ${c.when(game.startsAt)}`;
}

function context(card: Opportunity) {
  const first = card.samples[0];
  const role = card.role === "goalie" ? "Goalie" : "Skater";
  return [sources[card.source], role, first?.session]
    .filter(Boolean)
    .join(" · ");
}

function times(s: LearningSample) {
  return [s.jump, s.other]
    .flatMap((j) =>
      j && j.kind !== "report"
        ? [
            j.kind === "clip" && j.matched !== undefined
              ? `${teaching(j.key, j.matched)} ${filmClock(j.at)}`
              : filmClock(j.kind === "replay" ? Math.floor(j.at + 1e-7) : j.at),
          ]
        : [],
    )
    .join(" and ");
}

function example(
  c: Training,
  label: string,
  s: LearningSample,
  key: Opportunity["key"],
) {
  return [
    `**${label}** ${escapeMarkdown(s.title)} · ${c.when(s.startsAt)}`,
    times(s),
    s.count && `${count(s.count)}${key ? ` ${unitOf(key, s.count.seen)}` : ""}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

// A select or paging button always names an actual card. A newly processed
// game can move the card in the list, but cannot silently replace it.
function choices(
  c: Training,
  cards: Opportunity[],
  card?: Opportunity,
  selected?: LearningSample,
): MessageRows {
  if (!cards.length || (cards.length === 1 && card)) return [];
  const index = card ? cards.indexOf(card) : 0;
  const start = Math.floor(index / 25) * 25;
  const page = cards.slice(start, start + 25);
  const options = page.map((item) => {
    const sample = item === card && selected ? selected : item.samples[0];
    return {
      label: item.title,
      description: [
        context(item),
        sample && dayLabel(sample.startsAt, Date.now() / 1000),
        sample && times(sample),
      ]
        .filter(Boolean)
        .join(" · "),
      value: item === card && selected ? sampleRef(c, item, selected) : item.id,
      default: item === card,
    };
  });
  const rows = [c.select("focus-pick", "Choose a focus", options)];
  const prior = cards[start - 25],
    next = cards[start + 25];
  if (prior || next)
    rows.push(
      row(
        ...(prior ? [c.button("focus-page", "Previous", prior.id)] : []),
        ...(next ? [c.button("focus-page", "Next", next.id)] : []),
      ),
    );
  return rows;
}

// The first staff press only previews. Only its confirmation carries the
// write key. Both steps bind the exact choice to this actor's current view.
const stamp = (id: string | null, version: string, preview: boolean) =>
  preview ? keyOf(["preview", id, version]) : keyOf([id, version]);

function change(c: Training, preview: boolean): FocusChange {
  const guide = c.data.learning;
  const version = guide?.version;
  check(guide && version, changed);
  const current = c.staff ? guide.team : guide.personal;
  const matches = (id: string | null) => stamp(id, version, preview) === c.arg;
  const clear = current && matches(null);
  const card = guide.cards.find((item) =>
    clear ? item.id === current.id : matches(item.id),
  );
  check(
    card &&
      (clear || card.id !== current?.id) &&
      (!c.staff || canShareFocus(c.data.next, card)),
    changed,
  );
  return { action: "focus", id: clear ? null : card.id, version };
}

function confirm(c: Training) {
  const { next, learning } = c.data;
  check(c.staff && next && learning, changed);
  const { id, version } = change(c, true);
  const card = learning.cards.find((o) => o.id === (id ?? learning.team?.id));
  check(card, changed);
  return c.page(
    id ? "Share game focus?" : "Clear game focus?",
    [
      when(c, next),
      `**${escapeMarkdown(card.title)}** · ${context(card)}`,
      escapeMarkdown(card.lesson.cue),
      id
        ? learning.team
          ? "This replaces the focus your team sees for this game."
          : "Your team will see this focus for this game."
        : "This removes the focus for everyone on the team.",
    ],
    [
      row(
        c.button("focus-cancel", "Cancel", card.id),
        c.button(
          "focus-save",
          id ? "Share with team" : "Clear for team",
          stamp(id, version, false),
          id ? 1 : 4,
        ),
      ),
    ],
  );
}

function lessons(
  c: Training,
  card: Opportunity,
  lines: string[],
  rows: MessageRows,
  targetLink: { focus: string; recording?: string },
) {
  const { ice, start, away, check: target, awayFocus } = card.lesson;
  const drill = previewDrill(ice.i, ice);
  check(drill, unavailable);
  const practice = [c.button("drill", "OnIce", drillValue(ice.i, drill))];
  const links = [
    c.open("All examples", targetLink),
    c.open("Animated lesson", { drill: ice.i, group: ice.detail }),
  ];
  lines.push(
    `**${drill.title}** · ${groupLabel(ice.count, ice.net)}`,
    escapeMarkdown(target),
  );
  if (start) {
    const solo = previewDrill(start.i, start);
    check(solo, unavailable);
    lines.push(`**Solo · ${solo.title}**`, escapeMarkdown(start.cue));
    practice.push(
      c.button("drill", "Practice solo", drillValue(start.i, solo)),
    );
    links.push(c.open("Solo demo", { drill: start.i, group: start.detail }));
  }
  if (!c.staff) {
    const activity = exerciseIds[away];
    const move = activity && exercise(activity);
    check(move, unavailable);
    lines.push(`**${move.title}** · ${awayFocus}`);
    if (!c.otherPosition)
      practice.push(c.button("away-show", "TrainAway", move.id));
    links.push(
      c.open("Movement demo", {
        away: move.id,
        role: c.otherPosition ? card.role : undefined,
      }),
    );
  }
  if (lessonSession(card.lesson))
    practice.push(
      c.button("session", "OnIce session", sessionCode(card.lesson)),
    );
  const workout = !c.staff && !c.otherPosition && lessonWorkout(card.lesson);
  if (workout) practice.push(c.button("away-show", "Workout", workout));
  rows.push(row(...practice), row(...links));
}

function progress(
  c: Training,
  lines: string[],
  card: Opportunity,
  privateView: boolean,
  focus?: Focus,
  sample?: LearningSample,
) {
  const baseline = focus?.baseline ?? sample ?? card.samples[0];
  check(baseline, unavailable);
  const topic = card.key && topics[card.key];
  lines.push(
    `**${escapeMarkdown(card.title)}** · ${context(card)}`,
    escapeMarkdown(card.lesson.cue),
    topic ? `**Counted** ${topic.observed}` : "",
    example(c, focus ? "Starting point" : "Example", baseline, card.key),
    privateView && card.source === "report" && baseline.fact
      ? escapeMarkdown(baseline.fact)
      : "",
    privateView && baseline.shift !== undefined
      ? `During reported shift ${baseline.shift}`
      : "",
    focus?.latest ? example(c, "Latest", focus.latest, card.key) : "",
    focus?.baseline.count && !focus.latest
      ? "No comparable follow-up yet."
      : "",
  );
  if (privateView && focus?.practice) {
    const { ice, away, solo } = focus.practice;
    lines.push(
      `Since ${c.day(focus.since)} · ${counted(ice, "OnIce session")}${solo !== undefined ? ` · ${counted(solo, "solo rehearsal")}` : ""} · ${counted(away, "TrainAway workout")}`,
    );
  }
}

function recapKey(c: Training) {
  const recap = c.data.learning?.recap;
  return keyOf([c.data.last?.id, recap?.card.id, recap?.focus.since]);
}

const recapButton = (c: Training) =>
  c.button("focus-recap", "Game recap", recapKey(c));

// A metric can recur in two games. The control must still refer to the
// same game and choice after a reschedule, a role change or a new selection.
function prepKey(c: Training, focus: Focus) {
  const next = c.data.next;
  return keyOf([
    next?.id,
    next?.kind,
    next?.title,
    next?.startsAt,
    next?.endsAt,
    next?.opponent,
    focus === c.data.learning?.personal && c.actor.personId,
    focus.id,
    focus.since,
  ]);
}
const gameButton = (c: Training, focus: Focus) =>
  c.button("focus-game", "Game focus", prepKey(c, focus));

// A dated review and its selected menu option must reopen the same example.
function sampleRef(c: Training, card: Opportunity, sample: LearningSample) {
  // A shared observation can also be a player's private follow-up. Once
  // cleared, its progress button must not reopen as an ordinary team read.
  const pin = !c.staff && c.data.learning?.personal;
  const progress =
    pin && pin.id === card.id && pin.latest?.game === sample.game
      ? pin.since
      : null;
  return `${card.id}.${keyOf([c.actor.teamId, c.staff, c.actor.userId, c.actor.personId, sample, progress])}`;
}

export function recordingFocus(c: Training, card: Opportunity, game?: string) {
  if (!game && !c.otherPosition) return focusButton(c, card.id);
  const sample = game
    ? card.samples.find((s) => s.game === game)
    : card.samples[0];
  check(sample, unavailable);
  const prefix = c.otherPosition ? (card.role === "goalie" ? "g." : "s.") : "";
  return focusButton(c, prefix + sampleRef(c, card, sample));
}

export function gameCues(c: Training, game: string) {
  const { learning, next, last } = c.data;
  const cues = gameFocus(c.data, c.staff, game);
  const lines: string[] = [];
  const buttons = [];
  const setups = [];
  const shown = new Set<string>();
  let preferred: Opportunity["key"];
  for (const { name, title, cue } of cues) {
    if (shown.has(cue)) continue;
    lines.push(`**${name}** · ${escapeMarkdown(title)}`, escapeMarkdown(cue));
    shown.add(cue);
  }
  if (learning && next?.id === game) {
    const active = currentFocus(c.data, c.staff);
    if (active && (c.staff || !active.shared)) {
      buttons.push(focusButton(c, `next.${prepKey(c, active.focus)}`));
      setups.push(active.card.lesson.ice);
    }
    if (!c.staff && learning.team && cues.some((o) => o.detail === "team")) {
      buttons.push(gameButton(c, learning.team));
      const team = learning.cards.find((card) => card.id === learning.team?.id);
      if (team && active?.card.role === team.role) setups.push(team.lesson.ice);
    }
  } else if (learning && last?.id === game && learning.recap) {
    if (!c.otherPosition) buttons.push(recapButton(c));
    if (c.staff) {
      const { card } = learning.recap;
      setups.push(card.lesson.ice);
      if (card.source === "team") preferred = card.key;
    }
  }
  if (!c.staff && learning?.personal?.latest?.game === game) {
    const card = learning.cards.find((o) => o.id === learning.personal?.id);
    if (card?.source === "personal") preferred = card.key;
  }
  return { lines, buttons, setups, shown, preferred };
}

export function reviewPractice(
  c: Training,
  game: string,
  key?: Opportunity["key"],
) {
  if (c.staff) return;
  const guide = c.data.learning;
  const follow =
    guide?.personal?.latest?.game === game ? guide.personal.id : undefined;
  const card = guide?.cards.find(
    (item) =>
      (key
        ? item.source === "personal" && item.key === key
        : follow
          ? item.id === follow
          : item.source === "report") &&
      item.samples.some((s) => s.game === game),
  );
  if (card)
    return {
      button: recordingFocus(c, card, game),
      setup: card.lesson.ice,
    };
}

// Reports are newest first. Preserve the guide's order within each date and
// apply the archive's clock and setup checks to the picker as well as its lead.
export function focusOptions(c: Training) {
  const { scrimmages, learning } = c.data;
  const cards = learning?.cards ?? [];
  const dates = new Map<Opportunity, string>();
  if (c.staff || !scrimmages || !learning) return { cards, dates };
  const reports = new Set<string>();
  for (const session of scrimmages.sessions) {
    reports.add(scrimmageKey(session.date));
    for (const { card } of scrimmageResources(session, learning))
      dates.set(card, session.date);
  }
  return {
    cards: cards.filter((card) => {
      const jump = card.samples[0]?.jump;
      return (
        jump?.kind !== "replay" || !reports.has(jump.id) || dates.has(card)
      );
    }),
    dates,
    latest: dates.keys().next().value,
  };
}

export function scrimmageCoaching(c: Training) {
  const options = focusOptions(c);
  if (options.latest) return panel(c, options.latest.id, "coaching", options);
}

function panel(
  c: Training,
  id?: string,
  mode?: "game" | "recap" | "coaching" | LearningSample,
  { cards, dates } = focusOptions(c),
) {
  const { next, last, learning: guide } = c.data;
  const recap =
    mode === "recap" || (!id && !cards.length) ? guide?.recap : undefined;
  const current = c.staff ? guide?.team : guide?.personal;
  const selected = id ?? current?.id ?? guide?.team?.id ?? cards[0]?.id;
  const card = recap?.card ?? cards.find((item) => item.id === selected);
  if (!card) {
    check(!id && !mode, unavailable);
    return c.page(
      name(c),
      ["No examples yet"],
      [row(c.button("skills", "OnIce"), c.home)],
    );
  }
  const sample = typeof mode === "object" ? mode : undefined;
  const personal =
    !c.staff && !recap && mode !== "game" && guide?.personal?.id === card.id
      ? guide.personal
      : undefined;
  const team =
    !sample && !personal && guide?.team?.id === card.id
      ? guide.team
      : undefined;
  const applicable = !c.staff || canShareFocus(next, card);
  const game =
    mode === "coaching"
      ? null
      : recap || sample
        ? last
        : applicable || next?.kind === "practice"
          ? next
          : null;
  const title =
    mode === "coaching"
      ? "Coaching"
      : recap
        ? "Game recap"
        : team
          ? "Game focus"
          : name(c);
  const lines: string[] = [];
  const rows = choices(c, cards, recap ? undefined : card, sample);
  if (game && !sample) lines.push(when(c, game));
  progress(
    c,
    lines,
    card,
    !c.staff && !team && !recap,
    sample && (personal?.latest ?? personal?.baseline)?.game !== sample.game
      ? undefined
      : (recap?.focus ?? personal ?? team),
    sample,
  );
  if (recap) {
    lines.push("Your team’s focus for this game.");
  } else if (
    applicable &&
    guide?.version &&
    (!sample || sample === card.samples[0])
  ) {
    if (c.staff)
      lines.push(
        team ? "Shared with your team." : "Your team will see this focus.",
      );
    else
      lines.push(
        team ? "Shared with your team." : "",
        "Only you see your personal focus.",
      );
    if (!team || c.staff || current?.id !== team.id) {
      const clear = current?.id === card.id;
      const label = c.staff ? "game focus" : "my focus";
      rows.push(
        row(
          c.button(
            c.staff ? "focus-review" : "focus-save",
            `${clear ? "Clear" : "Set"} ${label}`,
            stamp(clear ? null : card.id, guide.version, c.staff),
            clear ? 4 : 1,
          ),
        ),
      );
    }
  }
  lessons(c, card, lines, rows, {
    focus: recap ? "recap" : mode === "game" ? "team" : card.id,
    recording: sample?.game,
  });
  const nav = [];
  if (current && (recap || current.id !== card.id || (team && !c.staff)))
    nav.push(focusButton(c, current.id));
  if (!c.staff && guide?.team && (!team || recap))
    nav.push(gameButton(c, guide.team));
  if (!recap && guide?.recap) nav.push(recapButton(c));
  const date = dates.get(card);
  if (date) {
    nav.push(c.button("scrim-date", "Scrimmages", date));
    if (mode === "coaching") {
      const session = c.data.scrimmages?.sessions.find((s) => s.date === date);
      const buttons = observationButtons(c, session);
      if (nav.length < 4) nav.push(...buttons);
      else if (buttons.length) rows.push(row(...buttons));
    }
  } else if (next && !recap)
    nav.push(c.button("prep", c.staff ? "Bench cues" : "Game prep"));
  rows.push(row(...nav, c.home));
  if (game && (!sample || sample.game === game.id))
    rows.push(row(c.game(game.id)));
  return c.page(title, lines, rows);
}

export function focusAction(c: Training, action: string) {
  if (action !== "focus" && !action.startsWith("focus-")) return;
  check(c.data.hone && c.data.plus && !c.actor.review, unavailable);
  const values = c.context.i.data?.values;
  check((values?.length ?? 0) === (action === "focus-pick" ? 1 : 0));
  switch (action) {
    case "focus":
    case "focus-pick": {
      if (action === "focus-pick") check(!c.arg && c.value, unavailable);
      if (c.arg.startsWith("next.")) {
        const active = currentFocus(c.data, c.staff);
        check(
          active &&
            (c.staff || !active.shared) &&
            c.arg === `next.${prepKey(c, active.focus)}`,
          unavailable,
        );
        return panel(c, active.card.id);
      }
      const selected = c.value ?? c.arg;
      if (!selected.includes(".")) return panel(c, selected || undefined);
      // The other position's sample is a lesson, never a change to the
      // current focus. Recheck the original wearer, date and observation.
      if (selected.startsWith("s.") || selected.startsWith("g.")) {
        check(action === "focus" && !c.staff, unavailable);
        const role = selected.startsWith("s.") ? "skater" : "goalie";
        c.reviewAs(role);
        const ref = selected.slice(2);
        const [id] = ref.split(".");
        const card = focusOptions(c).cards.find((item) => item.id === id);
        const sample = card?.samples.find((s) => sampleRef(c, card, s) === ref);
        check(card && sample, unavailable);
        const lines: string[] = [];
        const rows: MessageRows = [];
        progress(c, lines, card, true, undefined, sample);
        lessons(c, card, lines, rows, {
          focus: card.id,
          recording: sample.game,
        });
        const personal = card.source === "personal" || card.source === "report";
        rows.push(
          row(
            c.button(
              "review",
              "Back to review",
              personal ? `${role}.${keyOf(sample.game)}` : role,
            ),
            c.home,
          ),
        );
        return c.page(name(c), lines, rows);
      }
      const [id] = selected.split(".");
      const card = c.data.learning?.cards.find((item) => item.id === id);
      check(card && (!c.staff || card.source === "team"), unavailable);
      const sample = card.samples.find(
        (s) => sampleRef(c, card, s) === selected,
      );
      const personal = c.data.learning?.personal;
      check(
        sample &&
          (card.source === "team" ||
            card.source === "personal" ||
            card.source === "report" ||
            (personal?.id === card.id &&
              personal.latest?.game === sample.game)),
        unavailable,
      );
      return panel(c, card.id, sample);
    }
    case "focus-page":
      check(c.arg, unavailable);
      return panel(c, c.arg);
    case "focus-game":
      check(
        !c.staff &&
          c.data.learning?.team &&
          c.arg === prepKey(c, c.data.learning.team),
        unavailable,
      );
      return panel(c, c.data.learning.team.id, "game");
    case "focus-recap":
      check(c.data.learning?.recap && c.arg === recapKey(c), unavailable);
      return panel(c, undefined, "recap");
    case "focus-cancel":
      check(c.staff && c.arg);
      return panel(c, c.arg);
    case "focus-review":
      return confirm(c);
    case "focus-save":
      c.update(() => applyFocus(c.sql, c.actor, c.data, change(c, false)));
      return panel(c);
    default:
      check(false);
  }
}
