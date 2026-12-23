// Training's first screen for a player: one drill to work on, and everything
// else behind "More training".
import { counted } from "../../copy";
import {
  type Button,
  type Buttons,
  pick,
  press,
  row,
  tabs,
  text,
  view,
} from "../../discord/parts";
import { answerTo, idOf, local } from "../../discord/views/private";
import { escapeMarkdown } from "../../discord-layout";
import { textEmoji } from "../../emojis";
import {
  byBasics,
  drills,
  levels,
  previewDrill,
  ratingFor,
} from "../../training/practice";
import { DEFAULT_TIMEZONE } from "../../zones";
import { cameraMenu } from "./discord-camera";
import type { Training } from "./discord-controls";
import { drawn, drillValue } from "./discord-library";
import { reviewButton } from "./discord-review";

/** What "More training" may open, by the action that answers it. */
export const MORE = [
  "players",
  "adjust",
  "finish",
  "build",
  "plan",
  "library",
  "saved",
  "log",
  "shared",
  "skills",
  "goalies",
  "prep",
  "net-games",
  "usage",
  "presets",
  "timer",
];

/** The plan's first drill; without a plan, a new one each day, and each time another is asked for. */
function suggested(c: Training, offset: number) {
  const plan = c.practice.plan;
  const position = c.data.practice.position;
  const planned = plan?.drills[0];
  if (planned !== undefined && !offset && plan) {
    const x = previewDrill(planned, { count: plan.people, net: plan.goalie });
    if (x) return { i: planned, x };
  }
  const all = drills
    .map((_, i) => i)
    .sort(byBasics)
    .flatMap((i) => {
      const x = previewDrill(i, { net: position === "goalie" });
      return x && x.selectedGoalie === (position === "goalie")
        ? [{ i, x }]
        : [];
    });
  // A new drill at the club's midnight, not at UTC's.
  const { year, month, day: date } = local(c.actor.now);
  const day = Date.UTC(year, month - 1, date) / 86_400_000;
  return all[(day + offset) % all.length];
}

/** "Sat 12:30 PM", in the club's time. */
const iceTime = (at: number) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: DEFAULT_TIMEZONE,
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  })
    .format(at * 1000)
    .replace(",", "");

export function home(c: Training, picker: object[]) {
  const offset = /^\d{1,4}$/.test(c.arg) ? Number(c.arg) : 0;
  const one = suggested(c, offset);
  const { next, practice } = c.data;
  const plan = practice.plan;
  const goalie = practice.position === "goalie";
  const more = [
    {
      label: "My plan",
      value: "plan",
      note: plan?.drills.length
        ? `${counted(plan.minutes, "minute")}, ${counted(plan.drills.length, "drill")}`
        : undefined,
    },
    { label: "Drill library", value: "library" },
    {
      label: "Saved drills",
      value: "saved",
      note: c.practice.favorites.length
        ? `${c.practice.favorites.length} kept`
        : undefined,
    },
    { label: "Training log", value: "log" },
    { label: "Shared plans", value: "shared" },
    ...(goalie ? [] : [{ label: "Skills", value: "skills" }]),
    { label: goalie ? "Goalie skills" : "Goalies", value: "goalies" },
    ...(next ? [{ label: "Game prep", value: "prep" }] : []),
    ...(cameraMenu(c).length
      ? [{ label: "Net camera", value: "net-games" }]
      : []),
    // Credits are Hone+'s: nothing to show a team without it.
    ...(c.actor.review || !c.data.plus
      ? []
      : [{ label: "Credits", value: "usage" }]),
  ];
  const extra: Button[] = [
    ...(c.captain
      ? [press("groupplan", c.id("", "", true), { label: "Group ice" })]
      : []),
    ...([reviewButton(c), ...c.switchReviews()].filter(Boolean) as Button[]),
  ];
  const buttons: Button[] = [];
  if (one) {
    const value = drillValue(one.i, one.x);
    // Offered only where the drill goes into the plan as it stands.
    if (!plan?.drills.length)
      buttons.push(
        press("addplan", c.id("add", c.stamp(value)), {
          label: next
            ? `Set for ${local(next.startsAt).toLocaleString("en-US", { weekday: "long" })}`
            : undefined,
          look: "main",
        }),
      );
    const { url } = c.open("Open it", {
      drill: one.i,
      group: value.split(".")[1] ?? "",
    }) as { url: string };
    buttons.push(
      press("howto", url),
      press("anotherdrill", c.id("another", offset + 1)),
    );
  }
  return answerTo(
    c.context,
    view({
      ...(one && { picture: drawn(c, one.x) }),
      body: [
        ...(picker as never[]),
        // With several teams, say whose drill this is.
        ...(picker.length ? [text(`**${escapeMarkdown(c.data.name)}**`)] : []),
        text(
          one
            ? `### ${next ? `${iceTime(next.startsAt)}: ` : ""}${escapeMarkdown(one.x.title)}, ${counted(one.x.minutes, "minute")}\n${[
                one.x.players,
                levels[ratingFor(one.x).difficulty]?.toLowerCase(),
              ].join(", ")}`
            : "### No drill yet",
        ),
        ...(next
          ? [
              text(
                `${textEmoji("game")} ${escapeMarkdown(next.title)}`,
              ),
            ]
          : []),
        ...(buttons.length ? [row(buttons as unknown as Buttons)] : []),
        pick(c.id("more"), "More training", more),
        ...(extra.length ? [row(extra.slice(0, 4) as unknown as Buttons)] : []),
      ],
      ways: tabs("training", (to) =>
        to === "training" ? c.id() : idOf(c.context, to),
      ),
    }),
  );
}
