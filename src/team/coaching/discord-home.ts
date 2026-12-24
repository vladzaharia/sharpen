// Training's first screen for a player: one drill to work on, and everything
// else behind "More training".
import { counted, REVIEW_ROSTER_MATCH } from "../../copy";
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
import { playerKind } from "../positions";
import { cameraMenu } from "./discord-camera";
import { button, type Training } from "./discord-controls";
import { focusButton, focusOptions } from "./discord-focus";
import { drawn, drillValue } from "./discord-library";
import { reviewButton } from "./discord-review";
import { clipSources } from "./practice-reads";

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
  "away",
  "away-resume",
  "develop",
  "coaching",
  "scrimmages",
  "ice",
];

/** The plan's first drill; without a plan, a new one each day, and each time another is asked for. */
function suggested(c: Training, offset: number) {
  const plan = c.practice.plan;
  // The Hone+ view, else the roster's; with neither, every drill.
  const position =
    c.data.practice.position ??
    playerKind(c.sql, c.actor.personId ?? "", c.actor.teamId ?? "");
  const net = position ? position === "goalie" : undefined;
  const planned = plan?.drills[0];
  if (planned !== undefined && !offset && plan) {
    const x = previewDrill(planned, { count: plan.people, net: plan.goalie });
    if (x) return { i: planned, x };
  }
  const all = drills
    .map((_, i) => i)
    .sort(byBasics)
    .flatMap((i) => {
      const x = previewDrill(i, { net });
      return x && (net === undefined || x.selectedGoalie === net)
        ? [{ i, x }]
        : [];
    });
  // A new drill at the club's midnight, not at UTC's.
  const { year, month, day: date } = local(c.actor.now);
  const day = Date.UTC(year, month - 1, date) / 86_400_000;
  return all[(day + offset) % all.length];
}

/** "Sat 12:30 PM", in the club's time; "Saturday, 12:30 PM" spelled out. */
const iceTime = (at: number, weekday: "short" | "long" = "short") =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: DEFAULT_TIMEZONE,
    weekday,
    hour: "numeric",
    minute: "2-digit",
  })
    .format(at * 1000)
    .replace(",", weekday === "short" ? "" : ",");

/** What a goalie's Hone+ opens besides what every home lists. */
function goalieMore(c: Training) {
  const { plus, practice, scrimmages } = c.data;
  if (!plus || c.staff) return [];
  return [
    { label: "Off the ice", value: "away" },
    { label: "Skill plan", value: "develop" },
    { label: "Coaching", value: "coaching" },
    ...(practice.strength?.active
      ? [{ label: "Resume workout", value: "away-resume" }]
      : []),
    ...(scrimmages?.sessions.length
      ? [{ label: "Scrimmages", value: "scrimmages" }]
      : []),
    ...(c.actor.review ? [] : [{ label: "Open ice", value: "ice" }]),
  ];
}

/** The same for what only a button can open. */
function goalieLinks(c: Training) {
  const { plus, hone, learning, replays, scrimmages } = c.data;
  if (!plus || c.staff) return [];
  const focus =
    hone &&
    !c.actor.review &&
    (focusOptions(c).cards.length || learning?.recap);
  return [
    ...(focus ? [focusButton(c)] : []),
    ...(clipSources(c.data, c.staff).length
      ? [c.open("Reviewed clips", "watch")]
      : []),
    ...(replays?.length ? [c.open("Game replays", "replays")] : []),
    ...(scrimmages?.reviewRoster
      ? [button("tm:me:-:link", REVIEW_ROSTER_MATCH)]
      : []),
  ] as Button[];
}

export function home(
  c: Training,
  picker: object[],
  done?: string,
  offset = /^\d{1,4}$/.test(c.arg) ? Number(c.arg) : 0,
) {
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
    ...(goalie ? goalieMore(c) : []),
  ];
  const extra: Button[] = [
    ...(c.captain
      ? [press("groupplan", c.id("", "", true), { label: "Group ice" })]
      : []),
    ...([reviewButton(c), ...c.switchReviews()].filter(Boolean) as Button[]),
    ...(goalie ? goalieLinks(c) : []),
  ];
  // With several teams, say whose screen this is.
  const whose = picker.length
    ? [text(`**${escapeMarkdown(c.data.name)}**`)]
    : [];
  const rest = [
    pick(c.id("more"), "More training", more),
    ...[0, 5]
      .filter((at) => at < extra.length)
      .map((at) => row(extra.slice(at, at + 5) as unknown as Buttons)),
    // A Hone+ player who coaches both ways can still change the view.
    ...(goalie && c.data.plus && !c.staff
      ? [
          c.select(
            "position",
            "Coaching view",
            [
              { label: "Skaters", value: "skater" },
              { label: "Goalies", value: "goalie", default: true },
            ],
            c.stamp(),
          ),
        ]
      : []),
  ];
  const ways = tabs("training", (to) =>
    to === "training" ? c.id() : idOf(c.context, to),
  );
  if (!next)
    return answerTo(
      c.context,
      view({
        body: [
          ...(picker as never[]),
          ...whose,
          text("### No ice on your calendar"),
          row([
            // The Calendar tab below has the plain id, and ids are unique.
            press("calendar", `${idOf(c.context, "calendar")}:find`, {
              label: "Find ice",
            }),
          ]),
          ...rest,
        ],
        ways,
        done,
      }),
    );
  const buttons: Button[] = [];
  if (one) {
    const value = drillValue(one.i, one.x);
    // Offered only where the drill goes into the plan as it stands.
    // "_h" brings the answer back to this screen.
    if (!plan?.drills.length)
      buttons.push(
        press("addplan", c.id("add", c.stamp(`${value}_h${offset || ""}`)), {
          label: `Set for ${local(plan?.on || next.startsAt).toLocaleString("en-US", { weekday: "long" })}`,
          look: "main",
        }),
      );
    const { url } = c.open("Open it", {
      drill: one.i,
      group: value.split(".")[1] ?? "",
    }) as { url: string };
    buttons.push(
      press("howto", url),
      done
        ? press("undo", c.id("remove", c.stamp(`${value}_h${offset || ""}`)))
        : press("anotherdrill", c.id("another", offset + 1)),
    );
  }
  const set = done?.startsWith("Set for");
  return answerTo(
    c.context,
    view({
      ...(one && { picture: drawn(c, one.x, one.i) }),
      body: [
        ...(picker as never[]),
        ...whose,
        text(
          !one
            ? "### No drill yet"
            : set
              ? `### ${escapeMarkdown(one.x.title)}. ${iceTime(next.startsAt, "long")}`
              : `### ${iceTime(next.startsAt)}: ${escapeMarkdown(one.x.title)}, ${counted(one.x.minutes, "minute")}\n${[
                  one.x.players,
                  levels[ratingFor(one.x).difficulty]?.toLowerCase(),
                ].join(", ")}`,
        ),
        text(`${textEmoji("game")} ${escapeMarkdown(next.title)}`),
        ...(buttons.length ? [row(buttons as unknown as Buttons)] : []),
        ...rest,
      ],
      ways,
      done,
    }),
  );
}
