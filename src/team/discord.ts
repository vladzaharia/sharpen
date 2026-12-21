import { ButtonBuilder, StringSelectMenuBuilder } from "@discordjs/builders";
import { TEAMS_OFF, TEAMS_UNAVAILABLE } from "../copy";
import type { Access } from "../core/access";
import type { Core } from "../core/module";
import { moduleOn, modulesOf } from "../core/module-registry";
import { escapeMarkdown, richMessage, webUrl } from "../discord-layout";
import { privateMessage, privateReply } from "../discord-ui";
import { InputError } from "../errors";
import type { Interaction, MessageRows } from "../protocol";
import type { Actor } from "../settings";
import { alertLate, alertManage, alertRetry, alertSheet } from "./alerts";
import { APPEAL_HANDLERS } from "./appeal-discord";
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
import { DM_ID, dmRows, refusalRows } from "./dm";
import {
  addGameButton,
  DM_GAME_HANDLERS,
  GAME_HANDLERS,
  ME_GAME_HANDLERS,
  nextGame,
} from "./game-discord";
import { GAME_EXTRAS_HANDLERS } from "./game-extras-discord";
import { alertSync } from "./league/discord";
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
import {
  dmRanks,
  dmRanksGoalie,
  dmRanksSkater,
  dmRanksSubmit,
  meRanks,
  meRanksGoalie,
  meRanksSkater,
  meRanksSubmit,
} from "./positions-discord";
import { PREFS_HANDLERS } from "./prefs-discord";
import { effectiveRank } from "./ranks";
import { dmReminders, dmRemindersSubmit } from "./reminders";
import { teamRoom } from "./rink/room";
import { privatePlaceLine } from "./rink/room-controls";
import { ROOM_HANDLERS } from "./rink/room-discord";
import {
  rulesAutocomplete,
  rulesCommand,
  rulesComponent,
} from "./rules/discord";
import { scheduleAlert } from "./schedule-alerts";
import { filmHandler, leadersHandler, statsHandler } from "./stats-discord";
import { DM_SUB_HANDLERS, SUB_HANDLERS } from "./subs-discord";

/**
 * Server components: `tm:<scope>:<subject>[:<action>[:<arg>]]` (design 8.9).
 * The grammar is fixed from T06 on; later packages only register handlers.
 */
export const TEAM_SCOPES = ["game", "alert", "rules", "offer", "me"] as const;
export type TeamScope = (typeof TEAM_SCOPES)[number];
export const TEAM_ID =
  /^(?=.{1,100}$)tm:([a-z]{1,20}):([0-9a-z._-]{1,40})(?::([a-z-]{1,20})(?::([0-9a-z._-]{1,40}))?)?$/;

export type TeamTarget = {
  scope: TeamScope | "dm";
  subject: string;
  action?: string;
  arg?: string;
};
export type TeamContext = {
  core: Core;
  i: Interaction;
  actor: Actor;
  access: Access;
  /** In a direct message: no Open Profile row, and the DM updates in place. */
  dm: boolean;
  target: TeamTarget;
};
export type TeamHandler = (context: TeamContext) => object;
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
      SUB_HANDLERS[action];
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
    if (["sched-use", "sched-keep"].includes(context.target.action ?? ""))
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
  me: (context) => {
    const { action = "", subject, arg } = context.target;
    if (/^(train|group)(-|$)/.test(action)) {
      if (action !== "train") return training(context, subject);
      const teams = memberTeams(context.core, context.actor);
      const picked = subject === "-" ? context.i.data?.values?.[0] : subject;
      const team = picked ? teams.find((t) => t.id === picked) : teams[0];
      return training(
        context,
        team?.id ?? "-",
        team ? teamPicker(teams, team, arg, "train") : [],
      );
    }
    // Game actions also import modules that load this router. Resolve them
    // when pressed, like the shared game card, regardless of import order.
    const handler = ME_HANDLERS[action] ?? ME_GAME_HANDLERS[action];
    if (!handler) throw unknownControl();
    return handler(context);
  },
};
/** The member's own controls, `tm:me:<subject>:<action>`, by action. */
export const ME_HANDLERS: Partial<Record<string, TeamHandler>> = {
  ...PREFS_HANDLERS,
  ...APPEAL_HANDLERS,
  ranks: meRanks,
  reminders: dmReminders,
  "reminders-submit": dmRemindersSubmit,
  "ranks-submit": meRanksSubmit,
  "ranks-skater": meRanksSkater,
  "ranks-goalie": meRanksGoalie,
  team: pickTeam,
  claim: meClaim,
  "not-me": meNotMe,
  link: meLink,
  "ask-access": meAskAccess,
  stats: statsHandler,
  film: filmHandler,
  leaders: leadersHandler,
};
/** Direct-message handlers, by the action at the end of `tm:dm:<guildId>:<subject>:<action>`. */
export const DM_HANDLERS: Partial<Record<string, TeamHandler>> = {
  ...ROOM_HANDLERS,
  ...DM_SUB_HANDLERS,
  ...PREFS_HANDLERS,
  "no-thanks": noThanks,
  "phone-clear": dmPhoneClear,
  "phone-change": dmPhoneChange,
  "phone-submit": dmPhoneSubmit,
  ranks: dmRanks,
  "ranks-submit": dmRanksSubmit,
  "ranks-skater": dmRanksSkater,
  "ranks-goalie": dmRanksGoalie,
  claim: dmClaim,
  "not-me": dmNotMe,
  reminders: dmReminders,
  "reminders-submit": dmRemindersSubmit,
  rules: dmRules,
  appeals: dmAppeals,
  "appeal-sent": dmAppealSent,
};

export function parseTeamId(customId: string): TeamTarget | null {
  const dm = DM_ID.exec(customId);
  if (dm) return { scope: "dm", subject: dm[2] ?? "", action: dm[3] };
  const match = TEAM_ID.exec(customId);
  if (!match || !TEAM_SCOPES.includes(match[1] as TeamScope)) return null;
  return {
    scope: match[1] as TeamScope,
    subject: match[2] ?? "",
    action: match[3],
    arg: match[4],
  };
}

/** The Workshop's own reply for a control it does not know. */
export const unknownControl = () =>
  new InputError(
    "This control is no longer available.",
    undefined,
    "This button expired",
  );

export const teamOwns = (i: Interaction) =>
  ((i.type === 2 || i.type === 4) && i.data?.name === "rules") ||
  (i.type === 2 && i.data?.name === "team") ||
  ((i.type === 3 || i.type === 5) &&
    (i.data?.custom_id ?? "").startsWith("tm:"));

/** Whether this server has Teams on (kv `modules`; on unless a manager turned it off). */
export const teamOn = (core: Core) => moduleOn(modulesOf(core.storage), "team");
export const teamBroken = (core: Core) =>
  core.storage.kv.get("module-broken:team") !== undefined;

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

/** `/team`: the next game of the member's team with its answer buttons; with several teams, a select picks which. */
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
      richMessage(
        picked ? "Team unavailable" : "No team access yet",
        [],
        [teamsLinkRow(manager)],
      ),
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
  if (rank) rows.push({ type: 1, components: [trainingButton(shown.id)] });
  if (!rows.length) rows.push(teamsLinkRow(manager));
  const lines =
    next?.lines ??
    (recent
      ? [`${escapeMarkdown(versus(recent))} · <t:${recent.starts_at}:f>`]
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
  return privateMessage(richMessage(teamTitle(shown), lines, rows));
}

/** The team select of `/team`: the same message for the team picked, in place. */
function pickTeam({ core, i, actor, access, target }: TeamContext) {
  const picked = target.subject === "-" ? i.data?.values?.[0] : target.subject;
  const reply = teamCommand(core, actor, access.manager, picked, target.arg);
  return (i.message?.flags ?? 0) & 64 ? { type: 7, data: reply.data } : reply;
}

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
  if (i.type === 2) return teamCommand(core, actor, access.manager);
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
        : (DM_HANDLERS[action] ?? DM_GAME_HANDLERS[action])
      : SCOPE_HANDLERS[target.scope];
  if (!handler) throw unknownControl();
  return handler({ core, i, actor, access, dm, target });
}
