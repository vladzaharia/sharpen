import { ButtonBuilder, StringSelectMenuBuilder } from "@discordjs/builders";
import { HONE_PLUS, TEAMS_OFF, TEAMS_UNAVAILABLE } from "../copy";
import type { Access } from "../core/access";
import { dayAndTime } from "../core/game-clock";
import type { Core } from "../core/module";
import {
  fitted,
  press,
  row,
  rowsOfFour,
  sentence,
  text,
  ticket,
  view,
} from "../discord/parts";
import { refuse } from "../discord/refusals";
import { CALENDAR_HANDLERS, calendarView } from "../discord/views/calendar";
import {
  everythingHandlers,
  everythingView,
} from "../discord/views/everything";
import { NEXT_HANDLERS, nextView } from "../discord/views/next";
import {
  answerTo,
  four,
  guildOf,
  plusTeams,
  under,
} from "../discord/views/private";
import { CHANGE_HANDLERS } from "../discord/views/what-changed";
import { escapeMarkdown, webUrl } from "../discord-layout";
import { privateMessage, privateReply } from "../discord-ui";
import type { Interaction, Message, MessageRows } from "../protocol";
import type { Actor } from "../settings";
import { alertLate, alertManage, alertRetry, alertSheet } from "./alerts";
import { APPEAL_HANDLERS } from "./appeal-discord";
import { takeAnswer } from "./captain/answers";
import { openAdd } from "./captain/games";
import { HANDOVER_HANDLERS } from "./captain/handover";
import { playersOf } from "./captain/players";
import { QUESTION_HANDLERS } from "./captain/question";
import { teamWords, WORD_HANDLERS } from "./captain/words";
import { DM_DAY_HANDLERS } from "./captain-day";
import {
  type CardGame,
  GAME_SQL,
  gameExtrasRows,
  myGamesRow,
  rankRoles,
  versus,
} from "./card";
import { training } from "./coaching/discord";
import { trainingButton } from "./coaching/discord-controls";
import {
  disciplineAlert,
  dmAppealSent,
  dmAppeals,
  dmRules,
} from "./discipline-alerts";
import {
  parseTeamId,
  type TeamContext,
  type TeamHandler,
  type TeamScope,
  teamBroken,
  teamOn,
  unknownControl,
} from "./discord-controls";
import { DM_ID, dmRows, refusalRows } from "./dm";
import {
  addGameButton,
  DM_GAME_HANDLERS,
  GAME_HANDLERS,
  ME_GAME_HANDLERS,
  nextGame,
} from "./game-discord";
import { GAME_EXTRAS_HANDLERS } from "./game-extras-discord";
import { joinPress } from "./join-press";
import { alertSync } from "./league/discord";
import { teamMembership } from "./league/matching";
import { ANSWER_FOR, MANAGE_HANDLERS } from "./manage-discord";
import { noThanks } from "./offer-discord";
import { dmPhoneChange, dmPhoneClear, dmPhoneSubmit } from "./phone-discord";
import {
  dmClaim,
  dmNotMe,
  meAskAccess,
  meClaim,
  meLink,
  meNotMe,
} from "./players-discord";
import { personOf } from "./positions";
import { openRanks, pickRank, ranksGoalie } from "./positions-discord";
import { PREFS_HANDLERS } from "./prefs-discord";
import { effectiveRank } from "./ranks";
import { openReminders, saveReminders, saveReviewChoice } from "./reminders";
import { REVIEW_HANDLERS } from "./review-told";
import { teamRoom } from "./rink/room";
import { privatePlaceLine } from "./rink/room-controls";
import { ROOM_HANDLERS } from "./rink/room-discord";
import {
  rulebooks,
  rulesAutocomplete,
  rulesCommand,
  rulesComponent,
} from "./rules/discord";
import { DM_SCHEDULE_HANDLERS, scheduleAlert } from "./schedule-alerts";
import { lineupSettings } from "./smartmatch/method";
import {
  filmHandler,
  leadersFigure,
  leadersHandler,
  seasonTerm,
  statsHandler,
} from "./stats-discord";
import { DM_CAPTAIN_HANDLERS } from "./sub-captain";
import { DM_SUB_HANDLERS, SUB_HANDLERS } from "./subs-discord";
import { DM_FINAL_HANDLERS } from "./ticket/captain";
import { DM_WANTS_HANDLERS } from "./wants";
import { people } from "./whos-in";

export {
  parseTeamId,
  TEAM_ID,
  TEAM_SCOPES,
  type TeamContext,
  type TeamHandler,
  type TeamScope,
  type TeamTarget,
} from "./discord-controls";

/** Server scope handlers, one per package. */
export const SCOPE_HANDLERS: Partial<Record<TeamScope, TeamHandler>> = {
  game: (context) => {
    const { action = "", arg } = context.target;
    const handler =
      (arg ? ANSWER_FOR[action] : undefined) ??
      GAME_HANDLERS[action] ??
      ROOM_HANDLERS[action] ??
      GAME_EXTRAS_HANDLERS[action] ??
      MANAGE_HANDLERS[action] ??
      SUB_HANDLERS[action] ??
      WORD_HANDLERS[action] ??
      QUESTION_HANDLERS[action];
    if (!handler) throw unknownControl();
    return handler(context);
  },
  alert: (context) => {
    if (
      ["manage", "find-sub", "nudge", "rules"].includes(
        context.target.action ?? "",
      )
    )
      return alertManage(context);
    if (context.target.action === "retry") return alertRetry(context);
    if (
      ["sched-use", "sched-keep", "sched-all"].includes(
        context.target.action ?? "",
      )
    )
      return scheduleAlert(context);
    if (["use-sheet", "keep-mine"].includes(context.target.action ?? ""))
      return alertSheet(context);
    if (
      ["apply", "apply-anyway", "add-spare", "keep-off"].includes(
        context.target.action ?? "",
      )
    )
      return alertLate(context);
    if (
      [
        "add-susp",
        "add-susp-submit",
        "dismiss",
        "dismiss-submit",
        "appeal-sent",
        "pull",
      ].includes(context.target.action ?? "")
    )
      return disciplineAlert(context);
    if (context.target.action !== "sync") throw unknownControl();
    return alertSync(context);
  },
  offer: (context) => {
    if (context.target.action !== "no-thanks") throw unknownControl();
    return noThanks(context);
  },
  rules: rulesComponent,
  join: joinPress,
  me: (context) => {
    const { action = "", subject } = context.target;
    if (/^(train|group)(-|$)/.test(action)) {
      const chosen = context.i.data?.values?.[0];
      // "More from Hone+" lists the presser's other teams.
      if (action === "train-more" && chosen?.startsWith("team:"))
        return openTraining({
          ...context,
          i: { ...context.i, data: { ...context.i.data, values: undefined } },
          target: {
            ...context.target,
            action: "train",
            subject: chosen.slice(5),
            arg: undefined,
          },
        } as TeamContext);
      if (action !== "train") return training(context, subject);
      return openTraining(context);
    }
    const handler = ME_HANDLERS[action];
    if (!handler) throw unknownControl();
    return handler(context);
  },
};
function openTraining(context: TeamContext) {
  const { subject, arg } = context.target;
  const teams = memberTeams(context.core, context.actor);
  const picked = subject === "-" ? context.i.data?.values?.[0] : subject;
  // The tab that reads Hone+ opens a team that has it.
  const plus = plusTeams(context);
  const team = picked
    ? teams.find((t) => t.id === picked)
    : (teams.find((t) => plus.has(t.id)) ?? teams[0]);
  return training(
    context,
    team?.id ?? "-",
    team ? teamPicker(teams, team, arg, "train") : [],
  );
}

/** The teams this member captains or is an alternate of. */
function written(core: Core, actor: Actor) {
  const sql = core.storage.sql;
  const personId = personOf(sql, actor.id);
  if (!personId) return [];
  const roles = rankRoles(core);
  return memberTeams(core, actor).filter((team) => {
    const rank = effectiveRank(sql, roles, personId, team.id, actor.roles);
    return rank === "captain" || rank === "alternate";
  });
}

/** Manage: the Captain's view of a team they write for. */
const manage: TeamHandler = ({ core, i, actor, access }) => {
  const reply = teamCommand(
    core,
    actor,
    access.manager,
    written(core, actor)[0]?.id,
  );
  return (i.message?.flags ?? 0) & 64 ? { type: 7, data: reply.data } : reply;
};

/** Who writes for the member's first team, by first name, for a refusal's line. */
function writers(core: Core, actor: Actor) {
  const sql = core.storage.sql;
  const team = memberTeams(core, actor)[0];
  const roles = rankRoles(core);
  if (!team) return "a Captain or an Alternate";
  // A rank given by hand counts even without a roster entry.
  const candidates = new Set([
    ...teamMembership(sql, team.id).map((member) => member.personId),
    ...sql
      .exec<{ person_id: string }>(
        "SELECT person_id FROM team_rank_overrides WHERE team_id = ?",
        team.id,
      )
      .toArray()
      .map((given) => given.person_id),
  ]);
  const known = people(sql);
  const names = [...candidates].flatMap((personId) => {
    const rank = effectiveRank(sql, roles, personId, team.id);
    const person = known.get(personId);
    return person && (rank === "captain" || rank === "alternate")
      ? [escapeMarkdown(person.name.split(" ")[0] ?? person.name)]
      : [];
  });
  const who = names.join(" and ");
  return names.length && names.length < 3 && who.length <= 25
    ? who
    : "a Captain or an Alternate";
}

/**
 * The long-press entries. Discord lists them for everybody, so each answers a
 * player with what they can do: a season, or who may answer for others.
 */
const HELD_ENTRIES: Partial<Record<string, TeamHandler>> = {
  Stats: (context) => {
    const subject = personOf(
      context.core.storage.sql,
      context.i.data?.target_id ?? "",
    );
    return statsHandler({
      ...context,
      target: { ...context.target, subject: subject ?? "unknown" },
    });
  },
  "Ask to sub": forOthers,
  "Answer for them": forOthers,
  "Take as an answer": (context) => {
    const teams = written(context.core, context.actor).map((team) => team.id);
    return (
      (teams.length ? takeAnswer(context, teams) : undefined) ??
      forOthers(context)
    );
  },
};
function forOthers(context: TeamContext) {
  if (written(context.core, context.actor).length) return manage(context);
  return privateMessage(
    refuse(
      "answer_others",
      { who: writers(context.core, context.actor) },
      { rows: [row([press("next", "tm:me:-:next")])] },
    ),
  );
}

/** Add a game or practice: the form at once for one team, the teams first for more. */
const ownGame: TeamHandler = (context) => {
  const teams = written(context.core, context.actor);
  const [only, ...more] = teams;
  if (only && !more.length)
    return openAdd({
      ...context,
      target: { ...context.target, subject: only.id },
    });
  return answerTo(
    context,
    view({
      body: [
        text("### Add a game or practice"),
        row(
          teams.slice(0, 4).map((team) =>
            press("open", `tm:game:${team.id}:add`, {
              label: team.name,
              look: "plain",
            }),
          ) as unknown as Parameters<typeof row>[0],
        ),
      ],
      ways: under(context, "everything"),
    }),
  );
};

const teamPlayers: TeamHandler = (context) =>
  playersOf(context, written(context.core, context.actor));

const ownViews = (
  context: TeamContext,
): Partial<Record<string, TeamHandler>> => {
  const rules: TeamHandler = (own) =>
    answerTo(own, rulebooks(own.core, own.dm).open());
  if (context.dm) {
    const { handover, ...rest } = DM_HANDLERS;
    return {
      ...rest,
      rules,
      ...(written(context.core, context.actor).length && { handover }),
    };
  }
  return {
    ...ME_HANDLERS,
    rules,
    profile: (own) => {
      if (!own.core.profileCard) throw unknownControl();
      return answerTo(own, own.core.profileCard());
    },
    ...(written(context.core, context.actor).length && {
      manage,
      "own-game": ownGame,
      "team-words": (own: TeamContext) =>
        teamWords(
          own,
          written(own.core, own.actor).map((team) => team.id),
        ),
      players: teamPlayers,
      handover: HANDOVER_HANDLERS.handover,
    }),
  };
};
/** The private place: the same handlers in a server and in a direct message. */
const VIEW_HANDLERS: Partial<Record<string, TeamHandler>> = {
  ...NEXT_HANDLERS,
  "my-games": (context) => answerTo(context, nextView(context)),
  ...CALENDAR_HANDLERS,
  ...everythingHandlers(ownViews),
  ...CHANGE_HANDLERS,
  stats: statsHandler,
  leaders: leadersHandler,
  "leaders-figure": leadersFigure,
  "season-term": seasonTerm,
};
/** The member's own controls, `tm:me:<subject>:<action>`, by action. */
export const ME_HANDLERS: Partial<Record<string, TeamHandler>> = {
  ...ME_GAME_HANDLERS,
  ...PREFS_HANDLERS,
  ...APPEAL_HANDLERS,
  ...VIEW_HANDLERS,
  ranks: openRanks,
  "ranks-pick": pickRank,
  reminders: openReminders,
  "reminders-submit": saveReminders,
  "reminders-reviews": saveReviewChoice,
  "ranks-skater": openRanks,
  "ranks-goalie": ranksGoalie,
  team: pickTeam,
  claim: meClaim,
  "not-me": meNotMe,
  link: meLink,
  "ask-access": meAskAccess,
  film: filmHandler,
};
/** Direct-message handlers, by the action at the end of `tm:dm:<guildId>:<subject>:<action>`. */
export const DM_HANDLERS: Partial<Record<string, TeamHandler>> = {
  ...DM_GAME_HANDLERS,
  ...DM_FINAL_HANDLERS,
  ...ROOM_HANDLERS,
  ...DM_SUB_HANDLERS,
  ...DM_CAPTAIN_HANDLERS,
  ...HANDOVER_HANDLERS,
  ...DM_WANTS_HANDLERS,
  "handover-lines": (context) =>
    (SCOPE_HANDLERS.game as TeamHandler)({
      ...context,
      target: { ...context.target, action: "lineup" },
    }),
  ...DM_DAY_HANDLERS,
  ...DM_SCHEDULE_HANDLERS,
  ...PREFS_HANDLERS,
  ...REVIEW_HANDLERS,
  ...VIEW_HANDLERS,
  "no-thanks": noThanks,
  "phone-clear": dmPhoneClear,
  "phone-change": dmPhoneChange,
  "phone-submit": dmPhoneSubmit,
  ranks: openRanks,
  "ranks-pick": pickRank,
  "ranks-skater": openRanks,
  "ranks-goalie": ranksGoalie,
  claim: dmClaim,
  "not-me": dmNotMe,
  reminders: openReminders,
  "reminders-submit": saveReminders,
  "reminders-reviews": saveReviewChoice,
  rules: dmRules,
  appeals: dmAppeals,
  "appeal-sent": dmAppealSent,
  // Training is built on the server's own controls.
  train: (context) => {
    const plus = plusTeams(context).size > 0;
    return answerTo(
      context,
      view({
        body: [
          text(
            `### ${plus ? HONE_PLUS : "Training"} opens in your team's server`,
          ),
          row([
            press("training", webUrl("/apps/player", guildOf(context)), {
              label: "Open Stride",
            }),
          ]),
        ],
        ways: four(context, "next"),
      }),
    );
  },
};

type MemberTeam = {
  id: string;
  name: string;
  logo_emoji_id: string | null;
  logo_emoji_name: string | null;
};
/** Use live roles and confirmed roster links, just as Stride does. */
function memberTeams(core: Core, actor: Actor): MemberTeam[] {
  const sql = core.storage.sql;
  const person = personOf(sql, actor.id);
  const roles = rankRoles(core);
  return sql
    .exec<MemberTeam>(
      "SELECT id, name, logo_emoji_id, logo_emoji_name FROM teams WHERE archived_at IS NULL ORDER BY name",
    )
    .toArray()
    .filter((team) =>
      person
        ? effectiveRank(sql, roles, person, team.id, actor.roles) !== null
        : sql
            .exec<{ role_id: string }>(
              "SELECT role_id FROM team_roles WHERE team_id=?",
              team.id,
            )
            .toArray()
            .some((row) => actor.roles.includes(row.role_id)),
    );
}
const teamTitle = (team: MemberTeam) => escapeMarkdown(team.name);

/** Only a manager has the Teams page; everyone else is offered their profile. */
const teamsLinkRow = (manager: boolean): MessageRows[number] => ({
  type: 1,
  components: [
    manager
      ? { type: 2, style: 5, label: "Teams", url: webUrl("/teams") }
      : { type: 2, style: 2, label: "My profile", custom_id: "profile:view" },
  ],
});

const TEAM_PAGE = 25;
function teamPicker(
  teams: MemberTeam[],
  shown: MemberTeam,
  requested?: string,
  action: "team" | "train" = "team",
): MessageRows {
  if (teams.length < 2) return [];
  const pages = Math.ceil(teams.length / TEAM_PAGE);
  const page =
    requested && /^\d+$/.test(requested)
      ? Math.min(Number(requested), pages - 1)
      : Math.floor(teams.indexOf(shown) / TEAM_PAGE);
  const offset = page * TEAM_PAGE;
  const select = new StringSelectMenuBuilder()
    .setCustomId(`tm:me:-:${action}`)
    .setPlaceholder("Choose a team")
    .addOptions(
      teams.slice(offset, offset + TEAM_PAGE).map((team) => ({
        label: team.name.slice(0, 100),
        value: team.id,
        default: team === shown,
      })),
    );
  const rows: MessageRows = [{ type: 1, components: [select.toJSON()] }];
  const go = (n: number, label: string) =>
    new ButtonBuilder()
      .setStyle(2)
      .setLabel(label)
      .setCustomId(`tm:me:${shown.id}:${action}:${n}`)
      .toJSON();
  if (pages > 1)
    rows.push({
      type: 1,
      components: [
        ...(page > 0 ? [go(page - 1, "Previous teams")] : []),
        ...(page + 1 < pages ? [go(page + 1, "Next teams")] : []),
      ],
    });
  return rows;
}

/** A team's next game with a Captain's controls (Everything, Manage). */
function teamCommand(
  core: Core,
  actor: Actor,
  manager: boolean,
  picked?: string,
  page?: string,
) {
  const teams = memberTeams(core, actor);
  const shown = picked ? teams.find((team) => team.id === picked) : teams[0];
  if (!shown)
    return privateMessage(
      sentence({
        mark: picked ? "denied" : undefined,
        say: picked ? "Team unavailable" : "No team access yet",
        more: rowsOfFour([teamsLinkRow(manager)]),
      }),
    );
  const sql = core.storage.sql;
  const personId = personOf(sql, actor.id);
  const rank = personId
    ? effectiveRank(sql, rankRoles(core), personId, shown.id, actor.roles)
    : null;
  const writes = rank === "captain" || rank === "alternate";
  const now = Math.floor(Date.now() / 1000);
  // Late arrivals need the current room even if next week's card is already up.
  const current = sql
    .exec<CardGame>(
      `${GAME_SQL} WHERE games.team_id=? AND games.archived_at IS NULL AND games.status='scheduled'
      AND games.starts_at<=? AND games.ends_at>? AND games.rink<>''
      ORDER BY games.starts_at DESC, games.id LIMIT 1`,
      shown.id,
      now,
      now,
    )
    .toArray()[0];
  const next = current ? undefined : nextGame(sql, shown.id, actor, writes);
  // Keep the team’s latest game reachable after puck drop even without a posted card.
  const recent =
    current ??
    (next
      ? undefined
      : sql
          .exec<CardGame>(
            `${GAME_SQL} WHERE games.team_id = ? AND games.archived_at IS NULL ORDER BY games.starts_at DESC, games.id LIMIT 1`,
            shown.id,
          )
          .toArray()[0]);
  const game = next?.game ?? recent;
  const rows = teamPicker(teams, shown, page);
  if (current) rows.push(myGamesRow());
  if (next) rows.push(...next.rows);
  else if (writes)
    rows.push({ type: 1, components: [addGameButton(shown.id)] });
  if (game)
    rows.push(...gameExtrasRows(core, now < game.ends_at ? game : game.id));
  if (rank)
    rows.push({
      type: 1,
      components: [
        trainingButton(shown.id, lineupSettings(sql, shown.id).honePlusEnabled),
      ],
    });
  if (!rows.length) rows.push(teamsLinkRow(manager));
  const lines =
    next?.lines ??
    (recent
      ? [
          `${escapeMarkdown(versus(recent))} · ${dayAndTime(recent.starts_at, now, recent.time_zone, "context")}`,
        ]
      : ["No games yet"]);
  if (
    rank &&
    game?.status === "scheduled" &&
    game.ends_at > now &&
    game.rink.trim()
  ) {
    const room = teamRoom(sql, game.id, now);
    if (room) lines.push(privatePlaceLine(game, room));
  }
  return privateMessage(
    ticket({
      say: teamTitle(shown),
      facts: fitted(lines),
      above: rowsOfFour(rows),
    }),
  );
}

/** The team select of `/team`: the same message for the team picked, in place. */
function pickTeam({ core, i, actor, access, target }: TeamContext) {
  const picked = target.subject === "-" ? i.data?.values?.[0] : target.subject;
  const reply = teamCommand(core, actor, access.manager, picked, target.arg);
  return (i.message?.flags ?? 0) & 64 ? { type: 7, data: reply.data } : reply;
}

const SLASH_VIEWS: Partial<Record<string, (context: TeamContext) => Message>> =
  {
    next: nextView,
    calendar: calendarView,
    everything: (context) => everythingView(context, ownViews),
  };

/** Every `tm:` interaction and `/team`, in a server or (with `dm`) in a direct message. */
export function routeTeam(
  core: Core,
  i: Interaction,
  actor: Actor,
  access: Access,
): object {
  const dm = !i.guild_id;
  const _refuse = (title: string) => privateReply(title, refusalRows(dm));
  const refuseOff = (title: string) => privateReply(title, dmRows());
  const on = teamOn(core);
  // Typing in /rules: no choices rather than an error while Teams is off or unavailable.
  if (i.type === 4) {
    try {
      if (teamBroken(core) || !on) return { type: 8, data: { choices: [] } };
      return rulesAutocomplete(core, i);
    } catch {
      return { type: 8, data: { choices: [] } };
    }
  }
  if (teamBroken(core)) return refuseOff(TEAMS_UNAVAILABLE);
  if (i.type === 2 && i.data?.name === "rules") {
    if (!on) return refuseOff(TEAMS_OFF);
    return rulesCommand(core, i);
  }
  if (!on) return refuseOff(TEAMS_OFF);
  if (i.type === 2) {
    const context = {
      core,
      i,
      actor,
      access,
      dm,
      target: { scope: "me" as const, subject: "-" },
    };
    const entry = HELD_ENTRIES[i.data?.name ?? ""];
    if (entry) return entry(context);
    const shown = SLASH_VIEWS[i.data?.name ?? ""] ?? nextView;
    return answerTo(context, shown(context));
  }
  const target = parseTeamId(i.data?.custom_id ?? "");
  // A DM id clicked in a server, or a server id in a DM, is not a control here.
  // The phone controls also sit on the profile card the member opens in a server,
  // carrying this server's id.
  const phoneControl =
    !dm &&
    target?.scope === "dm" &&
    target.action?.startsWith("phone-") === true &&
    target.subject === "-" &&
    DM_ID.exec(i.data?.custom_id ?? "")?.[1] === i.guild_id;
  if (!target || ((target.scope === "dm") !== dm && !phoneControl))
    throw unknownControl();
  const action = target.action ?? "";
  const handler =
    target.scope === "dm"
      ? action.startsWith("rule-")
        ? rulesComponent
        : DM_HANDLERS[action]
      : SCOPE_HANDLERS[target.scope];
  if (!handler) throw unknownControl();
  return handler({ core, i, actor, access, dm, target });
}
