import { ALL_DRILLS, counted, TRAINING_TITLES } from "../../copy";
import { isReviewGuild } from "../../core/review-scope";
import { refused } from "../../discord/refusals";
import { escapeMarkdown } from "../../discord-layout";
import { privateMessage, privateReply } from "../../discord-ui";
import { textEmoji } from "../../emojis";
import { InputError } from "../../errors";
import { isSnowflake, type MessageRows } from "../../protocol";
import { myGamesRow, rankRoles } from "../card";
import type { TeamContext } from "../discord";
import { gameWho } from "../games";
import { personOf } from "../positions";
import { draftSummary } from "../smartmatch/reasons";
import { awayAction } from "./discord-away";
import { cameraMenu, cameraPage } from "./discord-camera";
import {
  button,
  check,
  row,
  Training,
  trainingButton,
} from "./discord-controls";
import { usagePage } from "./discord-credits";
import {
  focusAction,
  focusButton,
  focusOptions,
  suggestedFocus,
} from "./discord-focus";
import { film, home, MORE } from "./discord-home";
import { iceAction } from "./discord-ice";
import { learnAction } from "./discord-learn";
import { libraryAction } from "./discord-library";
import { planAction, sessionMenu } from "./discord-plan";
import { rateAction } from "./discord-rate";
import { reviewAction, reviewButton } from "./discord-review";
import { scrimmageAction } from "./discord-scrimmages";
import { clipSources, trainingPosition } from "./practice-reads";
import type { Kept } from "./ratings";
import { coachingAccess } from "./service";

function hub(c: Training, picker: MessageRows) {
  const { next, plus, practice, draft } = c.data;
  const lines: string[] = [];
  const position = practice.position;
  const goalie = position === "goalie";
  const group = position ? (goalie ? "g" : "s") : "";
  if (next)
    lines.push(
      `${textEmoji("game")} ${escapeMarkdown(next.title)} · ${c.when(next.startsAt)}`,
    );
  if (draft) lines.push(draftSummary(draft));
  const plan = practice.plan;
  const { cards } = focusOptions(c);
  const showFocus =
    c.data.hone &&
    !c.actor.review &&
    (cards.length || c.data.learning?.recap || c.staff);
  const example = suggestedFocus(c);
  if (example) {
    const sample = example.samples[0];
    const when = sample ? c.day(sample.startsAt) : "";
    lines.push(
      [
        example.source === "play" ? "Teaching play" : "Video moment",
        escapeMarkdown(example.title),
        when,
        !c.staff && sample?.shift && `During shift ${sample.shift}`,
      ]
        .filter(Boolean)
        .join(" · "),
    );
  }
  lines.push(
    plan
      ? `${plan.minutes} min · ${counted(plan.drills.length, "drill")} · ${counted(plan.people, "player")}`
      : "No session planned",
  );
  const rows: MessageRows = [
    ...picker,
    ...sessionMenu(c, undefined, position ? goalie : undefined),
    row(
      ...(!goalie ? [c.button("skills", "OnIce")] : []),
      ...(!position || goalie
        ? [c.button("goalies", goalie ? "Goalie skills" : "Goalies")]
        : []),
    ),
    ...(plus
      ? [
          row(
            ...(showFocus
              ? [focusButton(c, example ? example.id : undefined)]
              : []),
            c.button("coaching", "Coaching", goalie ? "g" : ""),
            ...(clipSources(c.data, c.staff).length
              ? [c.open("Reviewed clips", "watch")]
              : []),
          ),
        ]
      : []),
    row(
      c.button("library", ALL_DRILLS, group),
      c.button("saved", "Saved drills", group),
      ...cameraMenu(c),
      c.plan,
      ...(!c.actor.review ? [c.button("usage", "Credits")] : []),
    ),
    row(
      c.button("shared", "Shared plans"),
      ...(plus && c.data.scrimmages?.sessions.length
        ? [c.button("scrimmages", "Scrimmages")]
        : []),
      ...(plus && !c.actor.review ? [c.button("ice", "Open ice")] : []),
    ),
  ];
  const game = [];
  if (next) game.push(c.button("prep", plus ? "Bench cues" : "Game prep"));
  const review = reviewButton(c);
  if (review) game.push(review);
  game.push(...c.switchReviews());
  if (plus) game.push(c.button("scout", "Scouting"));
  if (plus && c.data.replays?.length)
    game.push(c.open("Game replays", "replays"));
  if (next) game.push(button(`tm:game:${next.id}:manage`, "Who's in"));
  if (game.length) rows.push(row(...game));
  if (c.captain)
    rows.push(
      row(
        trainingButton(c.actor.teamId, c.data.plus),
        ...(draft && next ? [c.button("why-lines", "Why these lines")] : []),
      ),
    );
  return c.page("Group ice", lines, rows);
}

/** The first screen: the group's card for staff, one drill for a player. */
const first = (c: Training, picker: MessageRows) =>
  c.staff ? hub(c, picker) : home(c, picker);

// Discord staff means the current Captain or Alternate, irrespective of
// dashboard privileges. Check both that seat and the shared app guard anew.
export function training(
  context: TeamContext,
  teamId: string,
  picker: MessageRows = [],
  /** A page drawn again after a press is saved: what it would refuse is thrown. */
  redraw?: { kept?: Kept },
): object {
  const { i, core, actor, target } = context;
  const guildId = i.guild_id;
  const sql = core.storage.sql;
  const personId = personOf(sql, actor.id);
  const ranks = rankRoles(core);
  const who = gameWho(sql, ranks, context.access, actor);
  const rank = who.rank(teamId);
  const captain = rank === "captain" || rank === "alternate";
  const staff = target.action?.startsWith("group") === true;
  const action = target.action?.slice(6) ?? "";
  const ice = action === "ice" || action.startsWith("ice-");
  function refuse(title: string, rows: MessageRows) {
    // Retire an expired confirmation or recording link in its private panel.
    return privateMessage(refused(title, rows), ice ? i : undefined);
  }
  if (
    !isSnowflake(guildId) ||
    guildId !== core.storage.kv.get("guild-id") ||
    !personId ||
    !rank ||
    (staff && !captain)
  )
    return refuse("Training unavailable", [myGamesRow()]);
  let c: Training | undefined;
  try {
    coachingAccess(sql, who, staff ? "gameday" : "player", teamId, false);
    c = new Training(
      context,
      {
        teamId,
        personId,
        guildId,
        userId: actor.id,
        rankRoles: ranks,
        roles: actor.roles,
        admin: false,
        staff,
        review: isReviewGuild(guildId),
        now: Math.floor(Date.now() / 1000),
      },
      captain,
      redraw?.kept,
    );
    if (!c.practice.self) return refuse("Training unavailable", [myGamesRow()]);
    // Older private group messages can still have personal workout buttons.
    // Never replay the action against the player's separate plan.
    if (
      staff &&
      (action === "away" ||
        action.startsWith("away-") ||
        [
          "log",
          "entry",
          "forget",
          "forgot",
          "single",
          "finish",
          "complete",
          "logged",
        ].includes(action))
    )
      return privateReply("Personal training", [
        row(trainingButton(teamId, c.data.plus), c.home),
      ]);
    check(
      (i.type === 5) ===
        [
          "find",
          "rated",
          "built",
          "edited",
          "sharing",
          "logged",
          "away-find",
          "away-settings",
          "away-store",
          "away-generate",
          "away-record",
          "away-rename",
        ].includes(action),
    );
    if (action === "position") {
      check(
        !staff && c.data.plus && (c.value === "skater" || c.value === "goalie"),
      );
      c.change({ op: "position", position: c.value }, c.stamp());
      return first(c, picker);
    }
    // A choice in a list answers as the button it names would.
    if (action === "away-also") {
      const [chosen, ...rest] = (c.value ?? "").split(":");
      check(chosen?.startsWith("away-"));
      return training(
        {
          ...context,
          i: { ...i, data: { ...i.data, values: undefined } },
          target: {
            ...target,
            action: `${staff ? "group" : "train"}-${chosen}`,
            arg: rest.join(":") || undefined,
          },
        } as TeamContext,
        teamId,
        picker,
      );
    }
    if (action === "more") {
      // The plan's own list also names its drills, "drill:4.2s".
      const [chosen = "", one] = (c.value ?? "").split(":");
      check(chosen === "drill" ? one : MORE.includes(chosen));
      const to =
        chosen === "reviews"
          ? "review"
          : chosen === "practice"
            ? "drill"
            : chosen;
      // These carry the argument the button of the same name would.
      const whole = ["reviews", "report", "focus", "practice"].includes(chosen);
      return training(
        {
          ...context,
          i: { ...i, data: { ...i.data, values: undefined } },
          target: {
            ...target,
            action: `${staff ? "group" : "train"}-${to}`,
            // These open a list: the plan's stamp is not a page number. Only
            // the plan's list carries one, so Back leads there again.
            ...(["log", "shared", "library"].includes(chosen) && {
              arg: chosen !== "library" && c.arg ? "0_p" : undefined,
            }),
            ...(one && { arg: whole ? one : `${one}_p` }),
            ...(chosen === "focus" &&
              !one && {
                arg: (suggestedFocus(c) || undefined)?.id,
              }),
            // These open on the side the player is on.
            ...((chosen === "away" || chosen === "develop") && {
              arg: trainingPosition(c.data, c.staff),
            }),
            ...(chosen === "coaching" &&
              c.practice.position === "goalie" && { arg: "g" }),
          },
        } as TeamContext,
        teamId,
        picker,
      );
    }
    if (!action || action === "another") return first(c, picker);
    if (action === "drills" || action === "film") {
      check(!staff && c.data.plus);
      return action === "film"
        ? film(c)
        : home(c, picker, undefined, undefined, true);
    }
    if (ice) return iceAction(c, action);
    if (action === "net-games" || action === "net-game")
      return cameraPage(c, action);
    if (action === "usage" || action === "usage-month")
      return usagePage(c, action === "usage-month");
    const response =
      rateAction(c, action, (next, kept) =>
        training(next, teamId, picker, { kept }),
      ) ??
      focusAction(c, action) ??
      awayAction(c, action) ??
      learnAction(c, action) ??
      libraryAction(c, action, picker) ??
      planAction(c, action) ??
      reviewAction(c, action) ??
      scrimmageAction(c, action);
    check(response);
    return response;
  } catch (error) {
    if (redraw || !(error instanceof InputError)) throw error;
    if (ice && c)
      return refuse(error.discord ?? error.message, [
        row(
          ...(c.data.plus && !c.actor.review
            ? [c.button("ice", "Open ice")]
            : []),
          c.home,
        ),
      ]);
    // A second press in a workout leads back into it, not to the ice.
    const action = (context.target.action ?? "").replace(
      /^(train|group)-?/,
      "",
    );
    const running = c?.practice.strength?.active;
    if (
      c &&
      action.startsWith("away-") &&
      /^(Your (plan|workout) changed|Open your current workout)/.test(
        error.message,
      ) &&
      (running || /^away-(set|undo|stop|go|pause|skip|extend)$/.test(action))
    )
      return refuse("Your workout changed.", [
        row(
          running
            ? c.button("away-resume", "Go on")
            : c.button(
                "away",
                TRAINING_TITLES.away,
                c.practice.position ?? "skater",
              ),
        ),
      ]);
    return refuse(
      error.discord ?? error.message,
      c ? [row(c.home, c.plan)] : [myGamesRow()],
    );
  }
}
