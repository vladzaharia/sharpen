// Training's first screen for a player: one drill to work on, and everything
// else behind "More training", or "More from Hone+".
import {
  ALL_DRILLS,
  counted,
  PRIVACY,
  REVIEW_ROSTER_MATCH,
  REVIEWS,
} from "../../copy";
import {
  type Button,
  type Buttons,
  fact,
  pick,
  press,
  row,
  tabs,
  text,
  view,
} from "../../discord/parts";
import { answerTo, idOf, local } from "../../discord/views/private";
import { escapeMarkdown, linkEmoji } from "../../discord-layout";
import { componentEmoji, textEmoji } from "../../emojis";
import { InputError } from "../../errors";
import { rankRoles } from "../../team/card";
import { gameWho } from "../../team/games";
import {
  byBasics,
  drills,
  levels,
  previewDrill,
  ratingFor,
} from "../../training/practice";
import { playerKind } from "../positions";
import { cameraMenu } from "./discord-camera";
import { button, check, type Training } from "./discord-controls";
import { focusOptions } from "./discord-focus";
import { drawn, drillValue } from "./discord-library";
import { sessionMenu } from "./discord-plan";
import { latestClips, reviewButton } from "./discord-review";
import { currentFocus } from "./focus-cues";
import { clipSources } from "./practice-reads";
import { privacyReader } from "./privacy";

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
  "focus",
  "review",
  "reviews",
  "report",
  "practice",
  "film",
  "drills",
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
  const { year, month, day: date } = local(c.actor.now, c.zone());
  const day = Date.UTC(year, month - 1, date) / 86_400_000;
  return all[(day + offset) % all.length];
}

/** "Sat 12:30 PM", in the game's time; "Saturday, 12:30 PM" spelled out. */
const iceTime = (
  c: Training,
  at: number,
  weekday: "short" | "long" = "short",
) =>
  weekday === "short"
    ? `${c.weekday(at, false)} ${c.time(at)}`
    : `${c.weekday(at)}, ${c.time(at)}`;

const pickedMore = (
  c: Training,
  placeholder: string,
  options: Parameters<typeof pick>[2],
) => pick(c.id("more"), placeholder, options);

/** The film of a player's own skates, and the lists of it. */
function filmLinks(c: Training) {
  const { replays, scrimmages } = c.data;
  const links = [
    ...(c.actor.review ? [] : [c.button("ice", "Open ice")]),
    ...(scrimmages?.sessions.length
      ? [c.button("scrimmages", "Scrimmages")]
      : []),
    ...(clipSources(c.data, c.staff).length
      ? [c.open("Reviewed clips", "watch")]
      : []),
    ...(replays?.length ? [c.open("Game replays", "replays")] : []),
    ...(scrimmages?.reviewRoster
      ? [button("tm:me:-:link", REVIEW_ROSTER_MATCH)]
      : []),
  ] as Button[];
  // A link wears the emoji of where it leads.
  return links.map((b) =>
    "url" in b ? { ...b, emoji: componentEmoji(linkEmoji(b.url)) } : b,
  );
}

/** "Open ice and scrimmages", one level under the Hone+ home. */
export function film(c: Training) {
  const links = filmLinks(c);
  check(links.length, "No film yet.");
  return answerTo(
    c.context,
    view({
      body: [
        text("### Open ice and scrimmages"),
        ...[0, 3]
          .filter((at) => at < links.length)
          .map((at) => row(links.slice(at, at + 3) as unknown as Buttons)),
      ],
      ways: [press("back", c.id()), press("next", idOf(c.context, "next"))],
    }),
  );
}

/** The other teams of the presser, from the list that changes team. */
function otherTeams(picker: object[]) {
  if (picker.length !== 1) return [];
  const [menu] = (
    picker[0] as {
      components: {
        options?: { label: string; value: string; default?: boolean }[];
      }[];
    }
  ).components;
  return (menu?.options ?? [])
    .filter((o) => !o.default)
    .map((o) => ({
      label: o.label,
      value: `team:${o.value}`,
      note: "Your other team",
    }));
}

/** "More from Hone+": what the home does not show itself. */
function plusMore(c: Training) {
  const { hone, learning, practice } = c.data;
  const focus =
    hone &&
    !c.actor.review &&
    (focusOptions(c).cards.length || learning?.recap);
  const current = currentFocus(c.data, false);
  const film = latestClips(c);
  const plan = practice.plan;
  const on = plan?.on || c.data.next?.startsAt;
  return [
    ...(reviewButton(c)
      ? [
          {
            label: REVIEWS,
            value: "review",
            ...(film && {
              note: `${counted(film.count, "clip")} from ${film.day}`,
            }),
          },
        ]
      : []),
    ...(focus
      ? [{ label: "My focus", value: "focus", note: current?.card.title }]
      : []),
    ...(filmLinks(c).length
      ? [
          {
            label: "Open ice and scrimmages",
            value: "film",
            note: "Your own skates on film",
          },
        ]
      : []),
    { label: "Team review", value: "coaching" },
    {
      label: "Drills and my plan",
      value: "drills",
      note: plan?.drills.length
        ? [on && c.weekday(on), counted(plan.minutes, "minute")]
            .filter(Boolean)
            .join(", ")
        : "Nothing planned",
    },
    { label: "Off the ice", value: "away", note: "Workouts at home" },
    ...(practice.strength?.active
      ? [{ label: "Resume workout", value: "away-resume" }]
      : []),
    ...c.switchReviews().map((b) => {
      const { label, custom_id } = b as { label: string; custom_id: string };
      return { label, value: `reviews:${custom_id.split(":").at(-1)}` };
    }),
  ];
}

/** The way to the Hone+ privacy text, for those the page's own address answers. */
function privacyWay(c: Training) {
  const { core, access, actor } = c.context;
  const { sql } = core.storage;
  try {
    privacyReader(sql, gameWho(sql, rankRoles(core), access, actor), "player");
  } catch (error) {
    if (error instanceof InputError) return [];
    throw error;
  }
  const way = c.open(PRIVACY, "privacy") as { url: string };
  const emoji = componentEmoji(linkEmoji(way.url));
  return [row([{ ...way, emoji }] as unknown as Buttons)];
}

/**
 * One drill and what opens around it. With Hone+ the home shows the review
 * first, and "drills" is the view below it with everything about drills.
 */
export function home(
  c: Training,
  picker: object[],
  done?: string,
  offset = /^\d{1,4}$/.test(c.arg) ? Number(c.arg) : 0,
  drillsView = false,
) {
  const { next, practice } = c.data;
  const plan = practice.plan;
  const goalie = practice.position === "goalie";
  const hasPlus = !!c.data.plus && !c.staff;
  // The first screen of a player with Hone+.
  const plusHome = hasPlus && !drillsView;
  // The focus is the first line until another drill is asked for, and the picture is its own play.
  const focused = plusHome && !offset && currentFocus(c.data, false)?.card;
  const setup = focused ? focused.lesson.ice : undefined;
  const x = setup && previewDrill(setup.i, setup);
  const taught = setup && x ? { i: setup.i, x } : undefined;
  // A drill that is planned stays the one beside its day.
  const one = (!plan?.drills.length && taught) || suggested(c, offset);
  // The newest game; the games taken together are under its "More".
  const review =
    plusHome && reviewButton(c)
      ? press("myreview", c.id("review"), { look: "main" })
      : undefined;
  const film = plusHome ? latestClips(c) : undefined;
  const fromFilm = film
    ? `\n${fact("hone_plus", `From ${film.day}`, counted(film.count, "clip"))}`
    : "";
  const drillList = [
    {
      label: "My plan",
      value: "plan",
      note: plan?.drills.length
        ? `${counted(plan.minutes, "minute")}, ${counted(plan.drills.length, "drill")}`
        : undefined,
    },
    { label: ALL_DRILLS, value: "library" },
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
    ...(hasPlus ? [{ label: "Skill plan", value: "develop" }] : []),
    ...(next ? [{ label: "Game prep", value: "prep" }] : []),
    ...(cameraMenu(c).length
      ? [{ label: "Net camera", value: "net-games" }]
      : []),
    // Credits are Hone+'s: nothing to show a team without it.
    ...(c.actor.review || !c.data.plus
      ? []
      : [{ label: "Credits", value: "usage" }]),
  ];
  // The other teams join the list of Hone+ where they all fit.
  const listed = plusHome ? plusMore(c) : [];
  const teams = plusHome ? otherTeams(picker) : [];
  const fits = !!teams.length && listed.length + teams.length <= 25;
  const choose = fits ? [] : (picker as never[]);
  // With several teams, say whose screen this is.
  const whose = picker.length
    ? [text(`**${escapeMarkdown(c.data.name)}**`)]
    : [];
  const extra: Button[] =
    c.captain && !drillsView
      ? [press("groupplan", c.id("", "", true), { label: "Group ice" })]
      : [];
  const rest = [
    plusHome
      ? pickedMore(c, "More from Hone+", [...listed, ...(fits ? teams : [])])
      : pickedMore(
          c,
          hasPlus ? "Drills and my plan" : "More training",
          drillList,
        ),
    ...(drillsView
      ? sessionMenu(c, undefined, practice.position ? goalie : undefined)
      : []),
    ...(drillsView
      ? [
          c.select(
            "position",
            "Coaching view",
            [
              {
                label: "Skaters",
                value: "skater",
                default: practice.position === "skater",
              },
              { label: "Goalies", value: "goalie", default: goalie },
            ],
            c.stamp(),
          ),
        ]
      : []),
    ...(extra.length ? [row(extra as unknown as Buttons)] : []),
    ...(plusHome ? privacyWay(c) : []),
  ];
  const tab = hasPlus ? "hone" : "training";
  const ways: Buttons = drillsView
    ? [press("back", c.id()), press("next", idOf(c.context, "next"))]
    : tabs(tab, (to) => (to === tab ? c.id() : idOf(c.context, to)), hasPlus);
  const focus = focused ? focused.title : undefined;
  const link =
    one &&
    (c.open("Open it", {
      drill: one.i,
      group: drillValue(one.i, one.x).split(".")[1] ?? "",
    }) as { url: string });
  if (!next) {
    const buttons: Button[] = [
      ...(review ? [review] : []),
      ...(plusHome ? [press("library", c.id("library"))] : []),
      // The Calendar tab below has the plain id, and ids are unique.
      press("calendar", `${idOf(c.context, "calendar")}:find`, {
        label: "Find ice",
      }),
    ];
    return answerTo(
      c.context,
      view({
        ...(taught
          ? { picture: drawn(c, taught.x, taught.i) }
          : film?.picture && { picture: film.picture }),
        body: [
          ...choose,
          ...whose,
          text(`### ${focus ?? "No ice on your calendar"}${fromFilm}`),
          row(buttons as unknown as Buttons),
          ...(rest as never[]),
        ],
        ways,
        done,
      }),
    );
  }
  const buttons: Button[] = review ? [review] : [];
  if (one && link) {
    const value = drillValue(one.i, one.x);
    // Offered only where the drill goes into the plan as it stands.
    // "_h" brings the answer back to this screen.
    if (!review && !plan?.drills.length)
      buttons.push(
        press("addplan", c.id("add", c.stamp(`${value}_h${offset || ""}`)), {
          label: `Set for ${c.weekday(plan?.on || next.startsAt)}`,
          look: "main",
        }),
      );
    buttons.push(press("howto", link.url));
    if (done)
      buttons.push(
        press("undo", c.id("remove", c.stamp(`${value}_h${offset || ""}`))),
      );
    // Beside the review there is the drill alone.
    else if (!review)
      buttons.push(
        press(
          "anotherdrill",
          c.id(drillsView ? "drills" : "another", offset + 1),
        ),
      );
  }
  const set = done?.startsWith("Set for");
  const shown = (!set && taught) || one;
  const words = !one
    ? "### No drill yet"
    : set
      ? `### ${escapeMarkdown(one.x.title)}. ${iceTime(c, next.startsAt, "long")}`
      : focus
        ? `### ${escapeMarkdown(focus)}\n${fact("calendar", iceTime(c, next.startsAt), `${escapeMarkdown(one.x.title)}, ${counted(one.x.minutes, "minute")}`)}`
        : `### ${iceTime(c, next.startsAt)}: ${escapeMarkdown(one.x.title)}, ${counted(one.x.minutes, "minute")}\n${[
            one.x.players,
            levels[ratingFor(one.x).difficulty]?.toLowerCase(),
          ].join(", ")}`;
  return answerTo(
    c.context,
    view({
      ...(shown && { picture: drawn(c, shown.x, shown.i) }),
      body: [
        ...choose,
        ...whose,
        text(`${words}${fromFilm}`),
        ...(focus
          ? []
          : [text(`${textEmoji("game")} ${escapeMarkdown(next.title)}`)]),
        ...(buttons.length ? [row(buttons as unknown as Buttons)] : []),
        ...(rest as never[]),
      ],
      ways,
      done,
    }),
  );
}
