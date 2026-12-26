/** Everything: one list of the player's other views, and the two used last. */
import { actionEmoji, chosenEmoji } from "../../discord-layout";
import { componentEmoji } from "../../emojis";
import type { TeamContext, TeamHandler } from "../../team/discord-controls";
import { type Button, pick, press, row, text, view } from "../parts";
import { everythingNotes } from "./everything-notes";
import { answerTo, four, idOf, seat } from "./private";
import { CHANGE_HANDLERS } from "./what-changed";

const VIEWS = [
  { value: "stats", label: "My season", emoji: "stats", team: true },
  { value: "leaders", label: "Leaders", emoji: "league", team: true },
  { value: "changed", label: "What changed", emoji: "history", team: true },
  { value: "profile", label: "My profile", emoji: "label", team: false },
  { value: "ranks", label: "Positions", emoji: "positions", team: true },
  {
    value: "sub-prefs",
    label: "Sub requests",
    emoji: "roster_sub",
    team: false,
  },
  { value: "reminders", label: "Reminders", emoji: "reminder", team: true },
  { value: "duties", label: "Duties", emoji: "duty_beer", team: true },
  { value: "rules", label: "Rulebook", emoji: "rules", team: true },
  // Listed only for a Captain or an Alternate: nobody else is given these actions.
  { value: "players", label: "Players", emoji: "team", team: true },
  {
    value: "own-game",
    label: "Add a game or practice",
    emoji: "game",
    team: true,
  },
  {
    value: "team-words",
    label: "Write to the team",
    emoji: "game",
    team: true,
  },
  { value: "manage", label: "Manage", emoji: "settings", team: true },
  { value: "handover", label: "Hand over", emoji: "rank_a", team: true },
] as const;
const lastKey = (context: TeamContext) => `views:${context.actor.id}`;
const lastUsed = (context: TeamContext) =>
  context.core.storage.kv.get<string[]>(lastKey(context)) ?? [];

type Views = (context: TeamContext) => Partial<Record<string, TeamHandler>>;

export function everythingView(context: TeamContext, views: Views) {
  const mine = seat(context);
  const known: ReturnType<Views> = { ...views(context), ...CHANGE_HANDLERS };
  const notes = mine ? everythingNotes(context, mine) : {};
  const list = VIEWS.filter(
    (one) =>
      (mine || !one.team) && known[one.value] && notes[one.value] !== false,
  ).map((one) => {
    const note = notes[one.value];
    return note ? { ...one, note } : one;
  });
  const two = lastUsed(context)
    .flatMap((used) => list.filter((one) => one.value === used))
    .slice(0, 2)
    .map((one) => {
      // Each wears the sign its button wears wherever else it stands.
      const id = idOf(context, one.value);
      const button = press(one.value === "sub-prefs" ? "subs" : "open", id, {
        label: one.label,
      });
      const sign = actionEmoji(id);
      const emoji = sign && componentEmoji(sign);
      return sign && emoji ? chosenEmoji({ ...button, emoji }, sign) : button;
    });
  return view({
    body: [
      text("### Everything of yours"),
      pick(idOf(context, "open-view"), "Open", list),
      ...(two.length ? [row(two as [Button] | [Button, Button])] : []),
    ],
    ways: four(context, "everything"),
  });
}

/** `views` answers each listed action; the choice is remembered as the latest of two. */
export const everythingHandlers = (
  views: Views,
): Partial<Record<string, TeamHandler>> => ({
  everything: (context) => answerTo(context, everythingView(context, views)),
  // Back from one level down; its own action, so that it carries the arrow.
  back: (context) => {
    // Last but one in a server and in a direct message alike.
    const to = context.i.data?.custom_id?.split(":").at(-2);
    const open = to === "calendar" ? views(context).calendar : undefined;
    return open
      ? open(context)
      : answerTo(context, everythingView(context, views));
  },
  "open-view": (context) => {
    const chosen = context.i.data?.values?.[0] ?? "";
    const listed = VIEWS.some((one) => one.value === chosen);
    const open = listed
      ? { ...views(context), ...CHANGE_HANDLERS }[chosen]
      : undefined;
    if (!open) return answerTo(context, everythingView(context, views));
    context.core.storage.kv.put(
      lastKey(context),
      [chosen, ...lastUsed(context).filter((one) => one !== chosen)].slice(
        0,
        2,
      ),
    );
    // The view reads its own values, not the list it was chosen from.
    return open({
      ...context,
      i: { ...context.i, data: { ...context.i.data, values: undefined } },
      target: { ...context.target, action: chosen },
    });
  },
});
