import { counted } from "../../copy";
import { clock, dayLabel } from "../../core/game-clock";
import { escapeMarkdown } from "../../discord-layout";
import { textEmoji } from "../../emojis";
import type { MessageRows } from "../../protocol";
import { exerciseIds } from "../../training/away/catalog";
import { exercise } from "../../training/away/session";
import { previewDrill } from "../../training/practice";
import { filmClock, iceTime, shiftFilm } from "../film-facts";
import {
  check,
  keyOf,
  type Option,
  row,
  type Training,
} from "./discord-controls";
import { recordingFocus } from "./discord-focus";
import { lesson } from "./discord-library";
import { observationAction, observationButtons } from "./discord-observations";
import { discordFilmFacts } from "./discord-review";
import { tapsEntry, tapsPage } from "./discord-taps";
import { shirtColors } from "./replay-print";
import { reviewHistory } from "./review-summary";
import { chapterCount, scrimmageResources } from "./scrimmage-resources";
import { teamStory } from "./scrimmage-review";
import type { Scrimmage, ScrimmageSkater } from "./scrimmage-types";
import {
  onIceJerseys,
  scrimmageKey,
  sessionJersey,
  skaterChoices,
} from "./scrimmage-types";

const SUPPRESS_EMBEDS = 1 << 2;
const unavailable = "Scrimmage unavailable.";
const day = (s: Scrimmage) =>
  `${dayLabel(s.startsAt, null)}, ${s.date.slice(0, 4)}`;
/** The player's shifts as the web's "My shifts" plays them. Nothing: the film's record has none, and the report's stand. */
function recordShifts(c: Training, s: Scrimmage) {
  const own = c.context.core.honeTaps?.own;
  if (c.staff || !Array.isArray(own)) return;
  const shifts = shiftFilm(own, s.endsAt - s.startsAt);
  return shifts.length ? shifts : undefined;
}
const ownIce = (shifts: { start: number; end: number }[]) =>
  `${filmClock(iceTime(shifts))} on the ice · ${counted(shifts.length, "shift")}`;
const menus = {
  date: ["Pick a scrimmage", "Newer dates", "Older dates"],
  compare: ["Compare dates", "Newer dates", "Older dates"],
  jersey: ["Pick a jersey", "Lower numbers", "Higher numbers"],
  goal: ["Pick a goal", "Earlier goals", "Later goals"],
  shift: ["Pick a shift", "Earlier shifts", "Later shifts"],
  study: ["Pick a team resource", "Previous examples", "More examples"],
} as const;

// Buttons carry the target choice in the id. A select appends the same
// choice as its single value. Both resolve against this press's team view.
function menu(
  c: Training,
  kind: keyof typeof menus,
  scope: string,
  options: Option[],
): MessageRows {
  if (!options.length || (options.length === 1 && options[0]?.default))
    return [];
  const [label, before, after] = menus[kind];
  const action = `scrim-${kind}`;
  const current = Math.max(
    0,
    options.findIndex((o) => o.default),
  );
  const from = Math.floor(current / 25) * 25;
  const rows = [c.select(action, label, options.slice(from, from + 25), scope)];
  const pages = [];
  for (const [i, name] of [
    [from - 25, before],
    [from + 25, after],
  ] as const) {
    const option = options[i];
    if (option)
      pages.push(
        c.button(
          action,
          name,
          scope ? `${scope}.${option.value}` : option.value,
        ),
      );
  }
  if (pages.length) rows.push(row(...pages));
  return rows;
}

const ice = (p: ScrimmageSkater) =>
  `${filmClock(p.seconds)} on ice · ${counted(p.shifts, "shift")}`;

function jerseys(c: Training, s: Scrimmage, selected?: ScrimmageSkater) {
  const recorded = recordShifts(c, s);
  const read = c.context.core.honeTaps;
  // The report's count of the player's own shifts stands only where the record was read and has none.
  const report = read && read.own !== "failed" ? ice : () => undefined;
  return menu(
    c,
    "jersey",
    s.date,
    skaterChoices(s).map((p) => ({
      label: `Skater #${p.number}${s.myNumber === p.number ? " · you" : ""}`,
      description:
        s.myNumber !== p.number
          ? ice(p)
          : recorded
            ? ownIce(recorded)
            : report(p),
      value: String(p.number),
      default: p === selected,
    })),
  );
}

// These are seconds from faceoff, independent of the recording's original offset.
function watch(c: Training, s: Scrimmage, at: number, number?: number) {
  if (!Number.isFinite(at) || at < 0 || at >= s.endsAt - s.startsAt) return;
  return c.open("Watch replay", { scrimmage: s.date, number, replay: at });
}

type ResourcePick = { index: number; key: string; practice: boolean };

// The index only locates the return point. Bind each choice to the original
// goal or shift, viewer and edition so a correction cannot retarget a press.
function resources(
  c: Training,
  s: Scrimmage,
  index: number,
  event?: string,
  jersey?: string,
  pick?: ResourcePick,
) {
  const scope = `${s.date}.${jersey ?? "t"}.${(index + 1).toString(36)}`;
  const { guildId, teamId, userId, personId } = c.actor;
  const choices = scrimmageResources(s, c.data.learning);
  const options = choices.map(({ card, jump }) => {
    const value = keyOf([
      guildId,
      teamId,
      userId,
      personId,
      c.staff,
      scope,
      event,
      card,
    ]);
    const source = card.source === "play" ? "Teaching play" : "Highlight";
    return {
      label: card.title,
      // Show the visible second, but send the precise clock to the player.
      description: `${source} · ${filmClock(Math.floor(jump.at + 1e-7))} from faceoff`,
      value,
      default: value === pick?.key,
    };
  });
  const rows = menu(c, "study", scope, options);
  if (!pick) {
    const total = chapterCount(s.study);
    return {
      summary: total ? `**Full team replay** · ${total}` : "",
      // Keep the paging button on the report's navigation row. Dates,
      // jerseys and goals or shifts can each already occupy two rows.
      picker: rows.slice(0, 1),
      more: rows[1]?.components ?? [],
    };
  }
  const selected = options.findIndex((o) => o.default);
  const option = options[selected];
  const item = choices[selected];
  check(option && item, unavailable);
  const { card, jump, shift } = item;
  const { ice, cue, check: target, away, awayFocus } = card.lesson;
  const drill = previewDrill(ice.i, ice);
  check(drill && !drill.selectedGoalie, unavailable);
  const arg = `${scope}.${option.value}`;
  if (pick.practice)
    return {
      panel: lesson(c, ice.i, drill, c.id("scrim-study", arg)),
    };
  const replay = watch(c, s, jump.at);
  const id = exerciseIds[away];
  const move = !c.staff && id && exercise(id);
  check(replay, unavailable);
  const back =
    jersey !== undefined
      ? c.button(
          "scrim-shift",
          "Back to skater",
          `${s.date}.${jersey}.${event}`,
        )
      : event
        ? c.button("scrim-goal", "Back to goal", `${s.date}.${event}`)
        : c.button("scrim-date", "Back to scrimmage", s.date);
  // Team examples play on the full recording, never under a jersey filter.
  // A reported shift only places the viewer on the ice at that time.
  const own =
    !c.staff && (jersey === undefined || jersey === String(s.myNumber));
  const recorded = own ? recordShifts(c, s) : undefined;
  const on =
    recorded?.findIndex(
      ({ start, end }) => start <= jump.at && jump.at < end,
    ) ?? -1;
  // Where the record could not be read, no shift is named: the report's may not be the web's.
  const during = recorded
    ? on >= 0 && `During your shift ${on + 1} of ${recorded.length}`
    : own &&
      c.context.core.honeTaps?.own !== "failed" &&
      shift !== undefined &&
      `During your reported shift ${shift}`;
  const panel = c.page(
    `Team resources · ${day(s)}`,
    [
      `**${escapeMarkdown(card.title)}** · ${option.description}`,
      during || "",
      card.scene ? escapeMarkdown(card.scene.read) : "",
      `**Cue** ${escapeMarkdown(cue)}`,
      card.scene ? escapeMarkdown(card.scene.limit) : "",
      `**OnIce** · ${drill.title} · ${drill.minutes} min · ${drill.players}`,
      escapeMarkdown(target),
      move ? `**TrainAway** · ${move.title} · ${awayFocus}` : "",
    ],
    [
      ...rows,
      row(
        c.button("scrim-ice", "Practice drill", arg),
        ...(move ? [c.button("away-show", "TrainAway", move.id)] : []),
        recordingFocus(c, card),
        back,
      ),
      row(replay),
    ],
  );
  panel.data.flags |= SUPPRESS_EMBEDS;
  return { panel };
}

function scrimmage(
  c: Training,
  s: Scrimmage,
  sessions: Scrimmage[],
  goal?: string,
  pick?: ResourcePick,
) {
  let scored = 0;
  const events = s.goals.toSorted((a, b) => a.at - b.at);
  const goals = events.map((g, i) => {
    if (g.forTeam) scored++;
    const value = keyOf([s.date, i, g]);
    return {
      label: `${g.forTeam ? "Goal for" : "Goal against"} · ${scored}–${i + 1 - scored}`,
      description: `${filmClock(g.at)} from faceoff`,
      value,
      default: value === goal,
    };
  });
  const index = pick?.index ?? goals.findIndex((g) => g.default);
  const selected = goals[index],
    event = events[index];
  check(
    (index === -1 && goal === undefined) || (selected && event),
    unavailable,
  );
  const study = resources(c, s, index, selected?.value, undefined, pick);
  if (study.panel) return study.panel;
  const lines = [
    `${textEmoji("rink")} ${escapeMarkdown(s.rink)} · ${clock(s.startsAt)} to ${clock(s.endsAt)} Pacific`,
    `${textEmoji("pos_s")} ${counted(s.skaters.length, "skater")} · ${filmClock(s.endsAt - s.startsAt)} of play · ${s.offensive}% of skater time in the offensive zone`,
    `${textEmoji("stat_goal")} **Video score** vs ${escapeMarkdown(s.opponent)} · ${scored} for · ${goals.length - scored} against`,
    !selected ? escapeMarkdown(teamStory(s).text) : "",
    study.summary,
    selected
      ? `**${selected.label}** · ${selected.description}`
      : "Opening faceoff",
  ];
  // Only the report can place a jersey on the ice. Shift boundaries can
  // be estimated, and being present never identifies a scorer.
  const onIce = onIceJerseys(s, event?.onIce)?.map((n) => `#${n}`) ?? [];
  if (event?.unmatched) onIce.push(`${event.unmatched} unidentified`);
  if (onIce.length) lines.push(`**On ice** · ${onIce.join(" · ")}`);
  const replay = watch(c, s, event ? (event.watchAt ?? event.at) : 0);
  const rows: MessageRows = [
    ...menu(
      c,
      "date",
      c.staff ? "" : "mine",
      sessions.map((session) => ({
        label: day(session),
        description: [
          !c.staff &&
            session.myNumber !== undefined &&
            `Your jersey ${sessionJersey(session, session.myNumber)}`,
          counted(session.skaters.length, "skater"),
          counted(session.goals.length, "goal"),
        ]
          .filter(Boolean)
          .join(" · "),
        value: session.date,
        default: session === s,
      })),
    ),
    ...jerseys(c, s),
    ...menu(c, "goal", s.date, goals),
    ...study.picker,
    row(
      ...study.more,
      ...(selected ? [c.button("scrim-date", "Opening faceoff", s.date)] : []),
      c.home,
    ),
  ];
  if (replay)
    rows.push(
      row(
        replay,
        c.open("Reviews", "team", scrimmageKey(s.date)),
        ...observationButtons(c, s, true),
      ),
    );
  const page = c.page(`Scrimmage · ${day(s)}`, lines, rows);
  if (replay) page.data.flags |= SUPPRESS_EMBEDS;
  return page;
}

function skater(
  c: Training,
  s: Scrimmage,
  number: string,
  shift?: string,
  pick?: ResourcePick,
) {
  const p = s.skaters.find((skater) => String(skater.number) === number);
  check(p, unavailable);
  const scope = `${s.date}.${number}`;
  const mine = !c.staff && s.myNumber === p.number;
  if (mine && c.context.core.honeTaps?.own === "failed")
    return c.page(
      "Couldn’t load shifts",
      [day(s)],
      [row(c.button("scrim-compare", "Try again", `mine.${s.date}`), c.home)],
      true,
    );
  const recorded = mine ? recordShifts(c, s) : undefined;
  const starts =
    recorded?.map(({ start }) => Math.floor(start)) ?? p.shiftStarts;
  const lengths = recorded?.map(({ start, end }) => end - start);
  const shifts = starts.map((at, i) => {
    const seconds = (lengths ?? p.shiftSeconds)[i];
    check(seconds !== undefined, unavailable);
    const word = lengths
      ? `Shift ${i + 1} of ${starts.length}`
      : `Shift ${i + 1}`;
    return {
      label: `${word} · ${filmClock(at)} from faceoff`,
      description: `${filmClock(seconds)} ${lengths ? "on the ice" : "on ice"}`,
      value: keyOf([scope, i, at, seconds]),
    };
  });
  const index =
    pick?.index ??
    (shift === undefined ? 0 : shifts.findIndex((o) => o.value === shift));
  const selected = shifts[index];
  const at = starts[index];
  check(selected && at !== undefined, unavailable);
  const study = resources(c, s, index, selected.value, number, pick);
  if (study.panel) return study.panel;
  // Only a confirmed assignment for this date can name a skater. Never
  // infer one from the roster's current jersey or a different session.
  const person =
    c.staff &&
    s.links?.find((l) => !l.withheld && l.number === p.number)?.personId;
  const name =
    person && c.data.scrimmages?.roster?.find((r) => r.id === person)?.name;
  const review =
    mine &&
    reviewHistory(c.data, false)?.find(
      (r) =>
        r.gameId === scrimmageKey(s.date) && r.personId === c.actor.personId,
    );
  const version = mine && c.data.reviewVersions?.[scrimmageKey(s.date)];
  const color = mine && s.myColor !== undefined && shirtColors[s.myColor];
  const facts = discordFilmFacts(p, undefined, s.myNumber, lengths);
  const lines = [
    name
      ? `Confirmed for ${escapeMarkdown(name)}`
      : s.myNumber === p.number
        ? color
          ? `Your jersey · ${color}`
          : "Your jersey"
        : "",
    `${textEmoji("stat_goal")} **Goals while on ice** · ${p.goalsFor} for · ${p.goalsAgainst} against`,
    ...facts.lines,
    `**${selected.label}** · ${selected.description}`,
    study.summary,
  ];
  const replay = watch(c, s, at, p.number);
  const byDate =
    c.data.scrimmages?.sessions.flatMap((session) => {
      const match = session.skaters.find(
        (other) => other.number === (mine ? session.myNumber : p.number),
      );
      return match
        ? [
            {
              label: mine ? `${day(session)} · #${match.number}` : day(session),
              description:
                recorded && session === s ? ownIce(recorded) : ice(match),
              value: session.date,
              default: session === s,
            },
          ]
        : [];
    }) ?? [];
  const rows: MessageRows = [
    ...menu(c, "compare", mine ? "mine" : number, byDate),
    ...jerseys(c, s, p),
    ...menu(
      c,
      "shift",
      scope,
      shifts.map((o, i) => ({ ...o, default: i === index })),
    ),
    ...(mine ? tapsEntry(c, s.date) : []),
    ...study.picker,
    row(
      ...study.more,
      ...(version
        ? [c.button("mismatch", "Not my number", `${s.date}.${version}`)]
        : []),
      c.button("scrim-date", "Back to scrimmage", s.date),
      c.home,
    ),
    row(
      ...(replay ? [replay] : []),
      c.open(c.staff ? "Review jerseys" : "Full review", {
        scrimmage: s.date,
        number: p.number,
      }),
      ...observationButtons(c, s, !mine),
      ...(review ? [c.button("review", "Reviews", keyOf(review.gameId))] : []),
    ),
  ];
  const page = c.page(`Skater #${number} · ${day(s)}`, lines, rows);
  if (replay) page.data.flags |= SUPPRESS_EMBEDS;
  return page;
}

export function scrimmageAction(c: Training, action: string) {
  if (action !== "scrimmages" && !action.startsWith("scrim-")) return;
  if (!c.staff && c.practice.position === "goalie" && c.hasReview("skater"))
    c.reviewAs("skater");
  const observations = observationAction(c, action);
  if (observations) return observations;
  const sessions = c.data.scrimmages?.sessions;
  check(c.data.plus && sessions?.length, unavailable);
  const path = c.arg ? c.arg.split(".") : [];
  const values = c.context.i.data?.values;
  if (values) {
    check(values.length === 1 && c.value, unavailable);
    path.push(c.value);
  }
  // Keep explicit team/goal navigation separate from a personal date pick.
  const mine =
    path[0] === "mine" &&
    (action === "scrim-date" || action === "scrim-compare");
  if (action === "scrim-compare" || mine) path.reverse();
  const [date, choice, shift] = path;
  const session =
    action === "scrimmages" && !path.length
      ? sessions[0]
      : sessions.find((s) => s.date === date);
  check(session, unavailable);
  if (mine) {
    check(!c.staff && path.length === 2, unavailable);
    if (session.myNumber !== undefined)
      return skater(c, session, String(session.myNumber));
    // A missing match can open the team report, never another wearer's shifts.
    check(action === "scrim-date", unavailable);
    return scrimmage(c, session, sessions);
  }
  if (/^scrim-(you|me|not|untap)$/.test(action)) {
    // Every open shift skipped: back where the question was opened from.
    const asked = tapsPage(c, session, action);
    if (asked) return asked;
    check(session.myNumber !== undefined, unavailable);
    return skater(c, session, String(session.myNumber));
  }
  if (action === "scrim-study" || action === "scrim-ice") {
    const key = path[3];
    const practice = action === "scrim-ice";
    check(
      path.length === 4 && choice && shift && key && (!practice || !values),
      unavailable,
    );
    const ordinal = Number.parseInt(shift, 36);
    check(ordinal.toString(36) === shift, unavailable);
    const pick = { index: ordinal - 1, key, practice };
    return choice === "t"
      ? scrimmage(c, session, sessions, undefined, pick)
      : skater(c, session, choice, undefined, pick);
  }
  if (
    (action === "scrimmages" && !path.length) ||
    (action === "scrim-date" && path.length === 1)
  )
    return scrimmage(c, session, sessions);
  if (action === "scrim-goal" && path.length === 2 && choice)
    return scrimmage(c, session, sessions, choice);
  check(
    choice &&
      (((action === "scrim-jersey" || action === "scrim-compare") &&
        path.length === 2) ||
        (action === "scrim-shift" && path.length === 3)),
    unavailable,
  );
  return skater(c, session, choice, shift);
}
