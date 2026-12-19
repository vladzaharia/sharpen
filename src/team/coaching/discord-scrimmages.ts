import { counted } from "../../copy";
import { clock, dayLabel } from "../../core/game-clock";
import { escapeMarkdown } from "../../discord-layout";
import { textEmoji } from "../../emojis";
import type { MessageRows } from "../../protocol";
import { filmClock } from "../film-facts";
import {
  check,
  keyOf,
  link,
  type Option,
  row,
  type Training,
} from "./discord-controls";
import { discordFilmFacts } from "./discord-review";
import {
  type Scrimmage,
  type ScrimmageSkater,
  scrimmageVideo,
} from "./scrimmage-types";

const SUPPRESS_EMBEDS = 1 << 2;
const unavailable = "Scrimmage unavailable.";
const day = (s: Scrimmage) => `${dayLabel(s.startsAt)}, ${s.date.slice(0, 4)}`;
const menus = {
  date: ["Choose a scrimmage", "Newer dates", "Older dates"],
  compare: ["Compare dates", "Newer dates", "Older dates"],
  jersey: ["Choose a jersey", "Lower numbers", "Higher numbers"],
  goal: ["Choose a goal", "Earlier goals", "Later goals"],
  shift: ["Choose a shift", "Earlier shifts", "Later shifts"],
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
  return menu(
    c,
    "jersey",
    s.date,
    s.skaters
      .toSorted((a, b) => a.number - b.number)
      .map((p) => ({
        label: `Skater #${p.number}${s.myNumber === p.number ? " · you" : ""}`,
        description: ice(p),
        value: String(p.number),
        default: p === selected,
      })),
  );
}

function cameras(s: Scrimmage, at: number) {
  const follow = scrimmageVideo(s.video.follow, at);
  const rink = scrimmageVideo(s.video.rink, at);
  return [
    ...(follow ? [link("Follow camera", follow)] : []),
    ...(rink ? [link("Rink camera", rink)] : []),
  ];
}

function scrimmage(
  c: Training,
  s: Scrimmage,
  sessions: Scrimmage[],
  goal?: string,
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
  const index = goals.findIndex((g) => g.default);
  const selected = goals[index],
    event = events[index];
  check(goal === undefined || (selected && event), unavailable);
  const lines = [
    `${textEmoji("rink")} ${escapeMarkdown(s.rink)} · ${clock(s.startsAt)} to ${clock(s.endsAt)} Pacific`,
    `${textEmoji("pos_s")} ${counted(s.skaters.length, "skater")} · ${filmClock(s.endsAt - s.startsAt)} of play · ${s.offensive}% of skater time in the offensive zone`,
    `${textEmoji("stat_goal")} **Video score** vs ${escapeMarkdown(s.opponent)} · ${scored} for · ${goals.length - scored} against`,
    selected
      ? `**${selected.label}** · ${selected.description}`
      : "Opening faceoff",
  ];
  // Only the report can place a jersey on the ice. Shift boundaries can
  // be estimated, and being present never identifies a scorer.
  const onIce = event?.onIce?.map((n) => `#${n}`) ?? [];
  if (event?.unmatched) onIce.push(`${event.unmatched} unidentified`);
  if (onIce.length) lines.push(`**On ice** · ${onIce.join(" · ")}`);
  const links = cameras(s, event ? (event.watchAt ?? event.at) : 0);
  const rows: MessageRows = [
    ...menu(
      c,
      "date",
      "",
      sessions.map((session) => ({
        label: day(session),
        description: `${counted(session.skaters.length, "skater")} · ${counted(session.goals.length, "goal")}`,
        value: session.date,
        default: session === s,
      })),
    ),
    ...jerseys(c, s),
    ...menu(c, "goal", s.date, goals),
    row(
      ...(selected ? [c.button("scrim-date", "Opening faceoff", s.date)] : []),
      c.home,
    ),
  ];
  if (links.length) rows.push(row(...links));
  const page = c.page(`Scrimmage · ${day(s)}`, lines, rows);
  if (links.length) page.data.flags |= SUPPRESS_EMBEDS;
  return page;
}

function skater(c: Training, s: Scrimmage, number: string, shift?: string) {
  const p = s.skaters.find((skater) => String(skater.number) === number);
  check(p, unavailable);
  const scope = `${s.date}.${number}`;
  const shifts = p.shiftStarts.map((at, i) => {
    const seconds = p.shiftSeconds[i];
    check(seconds !== undefined, unavailable);
    return {
      label: `Shift ${i + 1} · ${filmClock(at)} from faceoff`,
      description: `${filmClock(seconds)} on ice`,
      value: keyOf([scope, i, at, seconds]),
    };
  });
  const index =
    shift === undefined ? 0 : shifts.findIndex((o) => o.value === shift);
  const selected = shifts[index];
  const at = p.shiftStarts[index];
  check(selected && at !== undefined, unavailable);
  // Only a confirmed assignment for this date can name a skater. Never
  // infer one from the roster's current jersey or a different session.
  const person =
    c.staff &&
    s.links?.find((l) => !l.withheld && l.number === p.number)?.personId;
  const name =
    person && c.data.scrimmages?.roster?.find((r) => r.id === person)?.name;
  const facts = discordFilmFacts(p);
  const lines = [
    name
      ? `Confirmed for ${escapeMarkdown(name)}`
      : s.myNumber === p.number
        ? "Your jersey"
        : "",
    `${textEmoji("stat_goal")} **Goals while on ice** · ${p.goalsFor} for · ${p.goalsAgainst} against`,
    ...facts.lines,
    `**${selected.label}** · ${selected.description}`,
  ];
  const links = cameras(s, at);
  if (facts.chart && p.url.endsWith(`/${s.date}/${p.number}/`))
    links.push(facts.chart);
  const byDate =
    c.data.scrimmages?.sessions.flatMap((session) => {
      const sameNumber = session.skaters.find(
        (other) => other.number === p.number,
      );
      return sameNumber
        ? [
            {
              label: day(session),
              description: ice(sameNumber),
              value: session.date,
              default: session === s,
            },
          ]
        : [];
    }) ?? [];
  const rows: MessageRows = [
    ...menu(c, "compare", number, byDate),
    ...jerseys(c, s, p),
    ...menu(
      c,
      "shift",
      scope,
      shifts.map((o, i) => ({ ...o, default: i === index })),
    ),
    row(c.button("scrim-date", "Back to scrimmage", s.date), c.home),
    row(
      ...links,
      c.open(c.staff ? "Review jerseys" : "Full review", {
        scrimmage: s.date,
        number: p.number,
      }),
    ),
  ];
  const page = c.page(`Skater #${number} · ${day(s)}`, lines, rows);
  if (links.length) page.data.flags |= SUPPRESS_EMBEDS;
  return page;
}

export function scrimmageAction(c: Training, action: string) {
  if (action !== "scrimmages" && !action.startsWith("scrim-")) return;
  const sessions = c.data.scrimmages?.sessions;
  check(c.data.plus && sessions?.length, unavailable);
  const path = c.arg ? c.arg.split(".") : [];
  const values = c.context.i.data?.values;
  if (values) {
    check(values.length === 1 && c.value, unavailable);
    path.push(c.value);
  }
  // Compare dates fixes the number and lets the reader pick a date.
  if (action === "scrim-compare") path.reverse();
  const [date, choice, shift] = path;
  const session =
    action === "scrimmages" && !path.length
      ? sessions[0]
      : sessions.find((s) => s.date === date);
  check(session, unavailable);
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
