import { dayLabel } from "../../core/game-clock";
import { escapeMarkdown, escapeText } from "../../discord-layout";
import { exerciseIds } from "../../training/away/catalog";
import { exercise } from "../../training/away/session";
import { previewDrill } from "../../training/practice";
import { filmClock } from "../film-facts";
import { check, keyOf, row, type Training } from "./discord-controls";
import { lesson } from "./discord-library";
import type { Scene } from "./observations";
import {
  spacingCues,
  spacingLesson,
  spacingReview,
  teamObservations,
} from "./position-review";
import { reviewHistory } from "./review-summary";
import { type Scrimmage, scrimmageKey } from "./scrimmage-types";

type Note = {
  kind: Scene;
  at: number;
  number?: number;
  shift?: number;
  text: string;
  key: string;
};
const unavailable = "Play unavailable.";
const clock = (at: number) => filmClock(Math.floor(at + 1e-7));

// In their private training menu a player can review their own spacing.
// The captain/alternate group menu only ever includes team film.
function choices(c: Training, s: Scrimmage) {
  const { guildId, teamId, userId, personId } = c.actor;
  const token = (value: unknown) =>
    keyOf([
      guildId,
      teamId,
      userId,
      personId,
      c.staff,
      s.date,
      s.startsAt,
      value,
    ]);
  const recaps =
    !c.staff &&
    personId &&
    reviewHistory(c.data, false)?.filter(
      (r) => r.personId === personId && r.gameId === scrimmageKey(s.date),
    );
  const report = recaps ? spacingReview(c, recaps) : undefined;
  const notes: Note[] =
    report?.patterns.flatMap(({ matches, summary }) =>
      matches.map(({ route }) => ({
        kind: route.kind,
        at: route.at,
        number: route.number,
        shift: route.shift,
        text: summary,
        key: token(route),
      })),
    ) ?? [];
  for (const { note } of teamObservations(s))
    notes.push({ ...note, text: note.read, key: token(note) });
  return notes;
}

export function observationButtons(
  c: Training,
  session?: Scrimmage,
  team = false,
) {
  if (!session || !c.data.hone || !c.data.plus || c.actor.review) return [];
  const choice = choices(c, session).find(
    (n) => !team || n.number === undefined,
  );
  return choice
    ? [
        c.button(
          "scrim-note",
          choice.number === undefined ? "Team positioning" : "Your positioning",
          `${session.date}.${choice.key}`,
        ),
      ]
    : [];
}

export function observationAction(c: Training, action: string) {
  if (action !== "scrim-note" && action !== "scrim-rep") return;
  const values = c.context.i.data?.values;
  const [date, key, ...rest] = c.arg.split(".");
  const session = c.data.scrimmages?.sessions.find((s) => s.date === date);
  check(
    session && c.data.hone && c.data.plus && !c.actor.review && !rest.length,
    unavailable,
  );
  check(
    values
      ? values.length === 1 &&
          c.value &&
          key === undefined &&
          action === "scrim-note"
      : !!key,
    unavailable,
  );
  const notes = choices(c, session);
  const index = notes.findIndex((n) => n.key === (c.value ?? key));
  const item = notes[index];
  check(item, unavailable);
  const cue = spacingCues[item.kind];
  const plan = spacingLesson(item.kind);
  const drill = plan && previewDrill(plan.ice.i, plan.ice);
  check(plan && drill && !drill.selectedGoalie, unavailable);
  const arg = `${session.date}.${item.key}`;
  if (action === "scrim-rep")
    return lesson(c, plan.ice.i, drill, c.id("scrim-note", arg));

  const from = Math.floor(index / 25) * 25;
  const rows = [];
  if (notes.length > 1)
    rows.push(
      c.select(
        "scrim-note",
        "Pick a play",
        notes.slice(from, from + 25).map((n) => ({
          label: `${spacingCues[n.kind].title}, ${clock(n.at)}`,
          description:
            n.number === undefined
              ? "Team"
              : `Your positioning, shift ${n.shift}`,
          value: n.key,
          default: n === item,
        })),
        session.date,
      ),
    );
  const before = notes[from - 25],
    after = notes[from + 25];
  if (before || after)
    rows.push(
      row(
        ...(before
          ? [
              c.button(
                "scrim-note",
                "Previous plays",
                `${session.date}.${before.key}`,
              ),
            ]
          : []),
        ...(after
          ? [
              c.button(
                "scrim-note",
                "More plays",
                `${session.date}.${after.key}`,
              ),
            ]
          : []),
      ),
    );
  const id = exerciseIds[plan.away];
  const away = !c.staff && id && exercise(id);
  rows.push(
    row(
      c.button("scrim-rep", "Practice drill", arg),
      ...(away ? [c.button("away-show", "TrainAway", away.id)] : []),
      c.button("scrim-date", "Back to scrimmage", session.date),
    ),
    row(
      c.open("Watch replay", {
        scrimmage: session.date,
        replay: item.at,
        number: item.number,
      }),
    ),
  );
  const label =
    item.number === undefined ? "Team positioning" : "Your positioning";
  const response = c.page(
    `${label}, ${dayLabel(session.startsAt, Date.now() / 1000)}`,
    [
      `**${cue.title}**, ${clock(item.at)}`,
      escapeText(item.text),
      `**Next shift**: ${escapeMarkdown(cue.cue)}`,
      `**OnIce**: ${drill.title}, ${drill.minutes} min, ${drill.players}`,
      escapeMarkdown(plan.check),
      away ? `**TrainAway**: ${away.title}. ${plan.awayFocus}` : "",
    ],
    rows,
  );
  response.data.flags |= 1 << 2;
  return response;
}
