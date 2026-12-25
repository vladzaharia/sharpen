import {
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
} from "@discordjs/builders";
import {
  ADD_ANYWAY,
  ANSWER_IN_ANYWAY,
  ANSWER_IN_ANYWAY_ASK,
  ANSWER_WORDS,
  ANSWERS_CLOSED,
  CA_ONLY,
  counted,
  DUTY_NAMES,
  DUTY_SKIPPED,
  GAME_ADDED,
  GAME_CANCEL_TELLS,
  GAME_DAY,
  GAME_SAVED,
  ISSUES_CHANGED,
  NO_REPLY,
  OPEN_TEAMS,
  ordinal,
  PLAYER_ADD,
  PLAYER_ADDED,
  PLAYER_JERSEY_LABEL,
  PLAYER_KIND_LABEL,
  PLAYER_KIND_NAMES,
  PLAYER_NAME_LABEL,
  PLAYER_NAME_MAX,
  PLAYER_REMOVE,
  PLAYER_REMOVED,
  PUBLISH_ANYWAY,
  PUBLISH_ANYWAY_ASK,
  removePlayerTitle,
  resultAction,
  SYNC_NOW,
  TEAM_SETTINGS_ON_DASHBOARD,
  WRITE_REFUSAL,
} from "../copy";
import { answerWord } from "../core/answers";
import { runMutation } from "../core/ledger";
import type { Core } from "../core/module";
import { forget, heldAs, hold } from "../discord/held";
import { refused, says } from "../discord/refusals";
import {
  escapeMarkdown,
  keepOrder,
  richMessage,
  webUrl,
  withoutEmoji,
} from "../discord-layout";
import { modalValue, privateMessage, privateReply } from "../discord-ui";
import { componentEmoji, jerseyEmoji, textEmoji } from "../emojis";
import { InputError } from "../errors";
import type { Message, MessageRows } from "../protocol";
import { DEFAULT_TIMEZONE, zoneName } from "../zones";
import { answerForPlayer } from "./answer-for";
import {
  ANSWERS,
  type Answer,
  answerCounts,
  answersFor,
  noReply,
  shownAnswers,
} from "./availability";
import {
  type CardGame,
  calledOffStatus,
  GAME_SQL,
  gameExtrasRows,
  gameName,
  lineupLines,
  lineupState,
  people,
  rankRoles,
  rowName,
  teamMemberIds,
} from "./card";
import { contactLimits } from "./contact";
import type { TeamContext, TeamHandler } from "./discord";
import { refusalRows } from "./dm";
import {
  DUTIES,
  type Duty,
  dutiesOn,
  gameDuties,
  skippedDuties,
} from "./duties";
import { applyDutyPick, dutyVersion, dutyWord } from "./duties-discord";
import {
  AnswerAnywayError,
  applyApprovalAction,
  type IssuesError,
  type PublishGate,
  PublishIssuesError,
  publishIssues,
} from "./eligibility";
import { captainSeat, standing } from "./game-discord";
import {
  applyGamedayOp,
  GamedayRefusal,
  mvpCandidates,
  unmarkedLineup,
} from "./gameday";
import {
  addGame,
  cancelGame,
  editGame,
  type GameEdit,
  type GameRow,
  gameWho,
  mayWrite,
  type NewGame,
  restoreGame,
  type Who,
} from "./games";
import { ISSUE_EMOJI, issueLines, issuesLine } from "./issues-view";
import { effectiveScope } from "./league/jobs";
import { leagueFeatures } from "./league/offer";
import { LOCKER_ROOM_MAX, OPPONENT_MAX, RINK_MAX } from "./limits";
import { onIce, sameSpot } from "./lineup-slots";
import {
  addManualPlayer,
  removable,
  removeManualPlayer,
} from "./manual-player";
import {
  lastNudges,
  nudgeable,
  queueLineupChanged,
  queueNudge,
} from "./nudges";
import { cardPostId, gameSeasonStarted, quietTimes, settingsOf } from "./posts";
import { enterResult, mayEnterResult, resultLineOf } from "./result";
import {
  ensureRoster,
  isPositionsNote,
  moveSlot,
  overMaximum,
  publishFill,
  publishRoster,
  type Roster,
  readRoster,
  rebuildRoster,
  SCRATCH,
  SPARE,
  scratchSlots,
  slotKind,
  slotWords,
  stagedChanges,
} from "./roster";
import { seasonPath } from "./season-label";
import { gameSettings } from "./settings";
import { lineupOptions } from "./smartmatch/method";
import { subsRow } from "./subs-discord";
import { quietAdjust } from "./timing";
import {
  benchCount,
  moveIn,
  moveWaiter,
  seated,
  seatFull,
  seatOf,
  toWaitlist,
  waitingFor,
} from "./waitlist";
import { whoIsIn } from "./whos-in";

type Sql = SqlStorage;
const MAX_OPTIONS = 25;
const GREY = 0x747f8d;
const STATUS_WORD = { none: NO_REPLY, ...ANSWER_WORDS };

const find = (sql: Sql, gameId: string) =>
  sql.exec<CardGame>(`${GAME_SQL} WHERE games.id = ?`, gameId).toArray()[0];
const button = (gameId: string, action: string, label: string, style = 2) =>
  ({
    type: 2,
    style,
    label,
    custom_id: customId(`tm:game:${gameId}:${action}`),
  }) as const;
const SEASON_NOT_STARTED = "Season not started";
const refuse = (title: string) => privateReply(title, refusalRows(false));
/** A refusal from inside a game's panel: the way back is the panel. */
const refuseGame = (title: string, gameId: string) =>
  privateReply(title, [
    { type: 1, components: [button(gameId, "manage", "Manage game")] },
  ]);
const update = (message: Message) => ({
  type: 7,
  data: { ...message, flags: (message.flags ?? 0) | 64 },
});

/** A press on a shared post opens a private reply. Only a private message is edited. */
const show = ({ i }: TeamContext, message: Message) =>
  privateMessage(message, i);

/** A refused gate in words: each hard issue, and the rows with the button that passes it. */
export function issuesPanel(
  core: Core,
  error: IssuesError,
  ask: string,
  rows: MessageRows,
): Message {
  const lines = issueLines(core.storage.sql, error.issues).map(
    ({ kind, text }) => {
      const emoji = ISSUE_EMOJI[kind];
      return emoji ? `${textEmoji(emoji)} ${text}` : text;
    },
  );
  return richMessage(
    error.stale ? ISSUES_CHANGED : ask,
    lines,
    keepOrder(rows),
    [],
    GREY,
  );
}

type Tab = "answers" | "lineup" | "game" | "after";
/** `label` is the plain name, for buttons and options; `text` and `mark` are for message lines. */
type Name = { label: string; text: string; mark: string; account: boolean };

type Allowed =
  | { game: CardGame; seat: NonNullable<ReturnType<typeof standing>> }
  | { error: object };
/** The game and the caller when they are a Captain or Alternate of its team; otherwise the card that says why not. */
function allowed(context: TeamContext, gameId: string): Allowed {
  const checked = allowedWriter(context, gameId);
  if ("error" in checked) return checked;
  const { game } = checked;
  const seat = captainSeat(context, game.team_id);
  if (!seat) return { error: refuse(CA_ONLY) };
  return { game, seat };
}

/** The game and the caller when they may write it (a Captain, an Alternate or a manager), the same rule as the web. */
function allowedWriter(
  context: TeamContext,
  gameId: string,
): { game: CardGame; who: Who } | { error: object } {
  const game = find(context.core.storage.sql, gameId);
  if (!game) return { error: refuse(says("game_gone", {})) };
  const who = whoOf(context);
  if (!mayWrite(who, game.team_id)) return { error: refuse(WRITE_REFUSAL) };
  return { game, who };
}

/** The caller as the game writes read them. */
const whoOf = (context: TeamContext): Who =>
  gameWho(
    context.core.storage.sql,
    rankRoles(context.core),
    context.access,
    context.actor,
  );

/** A team's own screen says that team's numbers. */
function names(sql: Sql, ids: string[], teamId?: string) {
  const named = people(sql, teamId);
  const accounts = new Map(
    sql
      .exec<{ person_id: string; blocked_at: number | null }>(
        "SELECT profiles.person_id, dm_channels.blocked_at FROM profiles LEFT JOIN dm_channels ON dm_channels.user_id = profiles.discord_id",
      )
      .toArray()
      .map((row) => [row.person_id, row.blocked_at]),
  );
  const result = new Map<string, Name>();
  for (const id of ids) {
    const person = named.get(id);
    const account = accounts.has(id);
    result.set(id, {
      account,
      label: person?.name ?? "Player",
      text: escapeMarkdown(person?.name ?? "Player"),
      mark: [
        jerseyEmoji(person?.number ?? ""),
        rowName(person?.name ?? "Player"),
        !account ? "(no Discord)" : "",
        account && accounts.get(id) ? `${textEmoji("dm_blocked")} no DMs` : "",
      ]
        .filter(Boolean)
        .join(" "),
    });
  }
  return result;
}

const ago = (seconds: number) =>
  seconds < 3600
    ? counted(Math.max(1, Math.floor(seconds / 60)), "minute")
    : counted(Math.floor(seconds / 3600), "hour");

/** `lineup` false on the Lineup tab, whose own status line says it. */
export const header = (
  core: TeamContext["core"],
  game: CardGame,
  open = true,
  lineup = true,
) => {
  const sql = core.storage.sql;
  const rows = shownAnswers(sql, game.id);
  const counts = answerCounts(sql, game.id);
  const silent = noReply(sql, game.id, teamMemberIds(sql, game.team_id)).length;
  const state = lineupState(
    core,
    game,
    rows.filter((row) => row.status === "in" && row.wait_seq === null),
  );
  const roster = lineup ? readRoster(sql, game.id) : null;
  return {
    title: `${gameName(game)} · <t:${game.starts_at}:f>`,
    status: [
      [
        counts.in ? `${textEmoji("answer_in")} In ${counts.in}` : "",
        state.text,
        silent ? `${textEmoji("answer_none")} ${NO_REPLY} ${silent}` : "",
        open ? "" : `${textEmoji("denied")} ${ANSWERS_CLOSED}`,
        roster?.state === "published"
          ? `${textEmoji("lineup_published")} Lineup out`
          : roster
            ? `${textEmoji("lineup_draft")} Lineup draft`
            : "",
      ]
        .filter(Boolean)
        .join(" · "),
      lineup ? issuesLine(sql, game.id) : "",
    ]
      .filter(Boolean)
      .join("\n"),
  };
};

/** The tabs in a fixed order; the open one is primary. */
const tabs = (
  core: TeamContext["core"],
  { id: gameId, lineup_enabled }: CardGame,
  active: Tab,
): MessageRows[number] => ({
  type: 1,
  components: [
    button(gameId, "answers", "Answers", active === "answers" ? 1 : 2),
    ...(lineup_enabled === 0
      ? []
      : [
          button(
            gameId,
            readRoster(core.storage.sql, gameId)?.state === "published"
              ? "lineup:out"
              : "lineup",
            "Lineup",
            active === "lineup" ? 1 : 2,
          ),
        ]),
    button(gameId, "game", "Game", active === "game" ? 1 : 2),
    button(gameId, "after", "After", active === "after" ? 1 : 2),
  ],
});

const nowSeconds = () => Math.floor(Date.now() / 1000);

type Panel = { notice?: string };

const isOpen = (game: CardGame, now: number) =>
  game.status === "scheduled" && now < game.starts_at;

/** The players a nudge can reach: not the Captain or Alternate who is sending it. */
const reachableFor = (context: TeamContext, game: CardGame) => {
  const self = standing(context, context.actor)?.personId;
  const limited = contactLimits(
    context.core.storage.sql,
    context.actor.id,
  ).people;
  return nudgeable(context.core.storage.sql, game.id, game.team_id)
    .filter((id) => id !== self && !limited.has(id))
    .slice(0, MAX_OPTIONS);
};

/** The Answers tab: who has answered what, the nudge, and Answer for. */
function answersTab(
  context: TeamContext,
  game: CardGame,
  now: number,
  panel: Panel = {},
) {
  const { core, actor } = context;
  const sql = core.storage.sql;
  const open = isOpen(game, now);
  const { title, status } = header(core, game, open);
  const rows = answersFor(sql, game.id);
  const members = teamMemberIds(sql, game.team_id);
  const everyone = [...new Set([...members, ...rows.map((r) => r.person_id)])];
  const label = names(sql, everyone, game.team_id);
  const list = (ids: string[]) =>
    ids.map((id) => label.get(id)?.mark ?? "Player").join(" · ");
  const withStatus = (s: Answer) =>
    rows.filter((row) => row.status === s).map((row) => row.person_id);
  const silent = noReply(sql, game.id, members);
  const lines = [status];
  if (panel.notice) lines.push(panel.notice);
  const group = (emoji: string, word: string, ids: string[]) => {
    if (ids.length)
      lines.push(`**${emoji} ${word} ${ids.length}** · ${list(ids)}`);
  };
  group(textEmoji("answer_none"), NO_REPLY, silent);
  group(textEmoji("answer_maybe"), "Maybe", withStatus("maybe"));
  group(textEmoji("answer_out"), "Out", withStatus("out"));
  group(textEmoji("answer_in"), "In", withStatus("in"));
  if (!rows.length && !silent.length) lines.push("No answers yet");

  const started = gameSeasonStarted(sql, game.id);
  if (open && !started) lines.push(SEASON_NOT_STARTED);
  const out: MessageRows = [
    tabs(core, game, "answers"),
    ...gameExtrasRows(core, game.id),
  ];
  const reachable = reachableFor(context, game);
  const last = lastNudges(sql, game.id);
  const ready = (id: string) => !last.has(id);
  const waiting = [...silent, ...withStatus("maybe")];
  if (open && reachable.length) {
    const stored = core.storage.kv.get<string[]>(
      `tm-pick:${game.id}:${actor.id}`,
    );
    const chosen = reachable.filter((id) =>
      stored ? stored.includes(id) && ready(id) : ready(id),
    );
    if (!reachable.some(ready)) lines.push("Already nudged");
    out.push({
      type: 1,
      components: [
        {
          type: 3,
          custom_id: `tm:game:${game.id}:nudge`,
          placeholder: "Nudge",
          min_values: 0,
          max_values: reachable.length,
          options: reachable.map((id) => {
            const at = last.get(id);
            const answered = rows.find((r) => r.person_id === id);
            return {
              label: (label.get(id)?.label ?? "Player").slice(0, 100),
              value: id,
              description:
                at !== undefined && !ready(id)
                  ? `Nudged ${ago(now - at)} ago`
                  : answered
                    ? "Maybe"
                    : NO_REPLY,
              default: chosen.includes(id),
            };
          }),
        },
      ],
    });
    out.push({
      type: 1,
      components: [
        {
          ...button(game.id, "nudge-send", "Send nudge"),
          disabled: chosen.length === 0 || !started,
        },
      ],
    });
  } else if (open && !waiting.length) lines.push("Everyone answered");
  else if (open) {
    const none = waiting.filter((id) => label.get(id)?.account === false);
    if (none.length)
      lines.push(
        `${counted(none.length, "player")} ${none.length === 1 ? "has" : "have"} no Discord`,
      );
  }
  if (open) {
    const pickable = members
      .filter((id) => standingOnTeam(context, game, id))
      .sort(
        (a, b) =>
          rank(rows, a) - rank(rows, b) ||
          (label.get(a)?.label ?? "").localeCompare(label.get(b)?.label ?? ""),
      )
      .slice(0, MAX_OPTIONS);
    if (pickable.length)
      out.push({
        type: 1,
        components: [
          {
            type: 3,
            custom_id: `tm:game:${game.id}:for`,
            placeholder: "Answer for",
            options: pickable.map((id) => ({
              label: (label.get(id)?.label ?? "Player").slice(0, 100),
              value: id,
              description:
                STATUS_WORD[
                  rows.find((r) => r.person_id === id)?.status ?? "none"
                ],
            })),
          },
        ],
      });
  }
  if (captainSeat(context, game.team_id))
    out.push({
      type: 1,
      components: [button(game.team_id, `player-add:${game.id}`, PLAYER_ADD)],
    });
  const seats = open ? seatSelect(context, game) : undefined;
  if (seats) out.push(seats);
  return richMessage(title, lines, keepOrder(out), [], GREY);
}

const standingOnTeam = (context: TeamContext, game: CardGame, id: string) =>
  standing(context, context.actor)?.who.onTeam(game.team_id, id) ?? false;
const rank = (rows: { person_id: string; status: Answer }[], id: string) =>
  ({ none: 0, maybe: 1, out: 2, in: 3 })[
    rows.find((r) => r.person_id === id)?.status ?? "none"
  ] ?? 0;

/** A custom id is never cut: a cut one would route to the wrong place. */
export function customId(id: string) {
  if (id.length > 100) throw new Error(`custom id too long: ${id.length}`);
  return id;
}

/** One player's answer, with the buttons that answer for them. */
function answerForPanel(
  context: TeamContext,
  game: CardGame,
  personId: string,
) {
  const sql = context.core.storage.sql;
  const { title } = header(context.core, game, isOpen(game, nowSeconds()));
  const who = names(sql, [personId], game.team_id).get(personId);
  const current = answersFor(sql, game.id).find(
    (r) => r.person_id === personId,
  );
  const lines = [`${who?.mark ?? "Player"} · ${answerWord(current?.status)}`];
  const choose = (action: Answer, text: string) => ({
    type: 2 as const,
    style: current?.status === action ? (1 as const) : (2 as const),
    label: text,
    custom_id: customId(`tm:game:${game.id}:${action}:${personId}`),
  });
  return richMessage(
    title,
    lines,
    keepOrder([
      {
        type: 1,
        components: [
          choose("in", "In"),
          choose("maybe", "Maybe"),
          choose("out", "Out"),
          button(game.id, "back", "Back"),
        ],
      },
      ...(removable(sql, game.team_id, personId) &&
      captainSeat(context, game.team_id)
        ? [
            {
              type: 1 as const,
              components: [
                button(game.id, `player-remove:${personId}`, PLAYER_REMOVE),
              ],
            },
          ]
        : []),
    ]),
    [],
    GREY,
  );
}

const SETTING_WORD = {
  gameday: {
    noon: "90 minutes before",
    "3h": "90 minutes before",
    off: "off",
  },
} as const;

/** Sync Now is offered for a team with an active league link while fetching is on. */
const syncable = (core: TeamContext["core"], teamId: string) =>
  effectiveScope(core, core.league?.fetch ?? "full") !== "off" &&
  leagueFeatures(core, teamId).sync;

/** The Game tab: the team's game settings in words, and the way to change them. */
function gameTab(context: TeamContext, game: CardGame, panel: Panel = {}) {
  const sql = context.core.storage.sql;
  const { title, status } = header(
    context.core,
    game,
    isOpen(game, nowSeconds()),
  );
  const settings = gameSettings(sql, game.team_id);
  const lines = [status];
  if (panel.notice) lines.push(panel.notice);
  if (game.dress_minutes != null)
    lines.push(`Dressed by <t:${game.starts_at - 60 * game.dress_minutes}:t>`);
  lines.push(
    `Who's in opens ${settings.open_days} days before`,
    `Nudge ${settings.nudge ? "on" : "off"} · Game day ${SETTING_WORD.gameday[settings.gameday]}`,
  );
  const options = lineupOptions(sql, game.team_id);
  if (options.lineupEnabled)
    lines.push(
      options.matchPositions
        ? `${counted(settings.max_lines, "forward line")} · ${counted(settings.max_pairs, "D pair")}`
        : counted(settings.max_lines, "line"),
    );
  const syncRow = [
    ...(syncable(context.core, game.team_id)
      ? [button(game.id, "sync", SYNC_NOW)]
      : []),
    ...(captainSeat(context, game.team_id)
      ? []
      : [
          {
            type: 2 as const,
            style: 5 as const,
            label: "Open game",
            url: webUrl(`/games/${game.id}`),
          },
        ]),
  ];
  return richMessage(
    title,
    lines,
    keepOrder([
      ...(captainSeat(context, game.team_id)
        ? [
            tabs(context.core, game, "game"),
            ...gameExtrasRows(context.core, game.id),
          ]
        : []),
      ...(captainSeat(context, game.team_id) && game.status === "scheduled"
        ? [
            {
              type: 1 as const,
              components: [
                button(game.id, "edit", "Edit game"),
                button(game.id, "dress", "Dressed by"),
                button(game.id, "cancel", "Cancel game"),
                button(game.team_id, "add", "Add game"),
              ],
            },
          ]
        : []),
      ...(captainSeat(context, game.team_id) && game.status === "scheduled"
        ? [subsRow(game.id)]
        : []),
      ...(syncRow.length ? [{ type: 1 as const, components: syncRow }] : []),
    ]),
    [],
    GREY,
  );
}

const moveKey = (gameId: string, actorId: string) =>
  `tm-move:${gameId}:${actorId}`;
type Pick = { slot: string; revision: number };

/** The Lineup tab (8.6): the draft or the published lineup with what is staged, Move… then Move to…, Publish or Update, Rebuild. */
function lineupTab(
  context: TeamContext,
  game: CardGame,
  roster: Roster,
  now: number,
  panel: Panel = {},
) {
  const { core, actor } = context;
  const sql = core.storage.sql;
  const open = isOpen(game, now);
  const { title, status } = header(core, game, open, false);
  const placed = roster.slots.filter((s) => s.personId);
  const label = names(
    sql,
    placed.map((s) => s.personId as string),
    game.team_id,
  );
  const staged = stagedChanges(roster);
  const lines = [status];
  if (panel.notice) lines.push(panel.notice);
  lines.push(
    roster.state === "draft"
      ? `**${textEmoji("lineup_draft")} Draft** · built <t:${roster.updatedAt}:R>`
      : `**${textEmoji("lineup_published")} Lineup out** <t:${roster.publishedAt}:t>${
          staged ? ` · ${counted(staged, "change")} not published` : ""
        }`,
  );
  for (const note of roster.needsReview)
    lines.push(`${textEmoji("warning")} ${escapeMarkdown(note)}`);
  const over = overMaximum(sql, roster);
  if (over)
    lines.push(
      `${textEmoji("warning")} ${over.over} more than the ${over.limit} allowed`,
      ...over.suggested.map(
        (slot) =>
          `${textEmoji("roster_scratch")} Suggested scratch · ${label.get(roster.slots.find((s) => s.slot === slot)?.personId as string)?.mark ?? "Player"}`,
      ),
    );
  if (!placed.length) lines.push("Nobody is In yet");
  else
    lines.push(
      ...lineupLines(
        roster.slots,
        (id) => label.get(id)?.mark ?? "Player",
        true,
      ),
    );
  const out: MessageRows = [tabs(core, game, "lineup")];
  if (open && placed.length) {
    const stored = core.storage.kv.get<Pick>(moveKey(game.id, actor.id));
    const picked =
      stored?.revision === roster.revision
        ? placed.find((s) => s.slot === stored.slot)
        : undefined;
    out.push({
      type: 1,
      components: [
        {
          type: 3,
          custom_id: customId(`tm:game:${game.id}:move:${roster.revision}`),
          placeholder: "Move…",
          options: placed.slice(0, MAX_OPTIONS).map((s) => ({
            label: (label.get(s.personId as string)?.label ?? "Player").slice(
              0,
              100,
            ),
            value: s.slot.toLowerCase(),
            description: slotWords(s.slot),
            default: s === picked,
          })),
        },
      ],
    });
    if (picked) {
      const kind = slotKind(picked.slot);
      const places = roster.slots
        .filter((s) => onIce(s.slot) && !sameSpot(picked.slot, s.slot))
        .map((s) => ({
          label: slotWords(s.slot),
          value: s.slot.toLowerCase(),
          description: s.personId
            ? `Swap with ${label.get(s.personId)?.label ?? "Player"}`.slice(
                0,
                100,
              )
            : "Open slot",
        }));
      out.push({
        type: 1,
        components: [
          {
            type: 3,
            custom_id: customId(
              `tm:game:${game.id}:move-to:${roster.revision}`,
            ),
            placeholder: "Move to…",
            options: [
              ...places.slice(0, MAX_OPTIONS - 2),
              ...(kind === "spare" ? [] : [{ label: "Spare", value: SPARE }]),
              ...(kind === "scratch"
                ? []
                : [
                    {
                      label: "Scratch",
                      value: SCRATCH,
                      description: "Not playing",
                    },
                  ]),
            ],
          },
        ],
      });
    }
  }
  if (open && over)
    out.push(
      {
        type: 1,
        components: [
          {
            type: 3,
            custom_id: customId(
              `tm:game:${game.id}:scratch-pick:${roster.revision}`,
            ),
            placeholder: "Choose…",
            min_values: 1,
            max_values: Math.min(over.over, MAX_OPTIONS),
            options: placed
              .filter((s) => slotKind(s.slot) !== "scratch")
              .slice(0, MAX_OPTIONS)
              .map((s) => ({
                label: (
                  label.get(s.personId as string)?.label ?? "Player"
                ).slice(0, 100),
                value: s.slot.toLowerCase(),
                description: slotWords(s.slot),
              })),
          },
        ],
      },
      {
        type: 1,
        components: [button(game.id, `scratch:${roster.revision}`, "Apply", 1)],
      },
    );
  if (open)
    out.push({
      type: 1,
      components: [
        roster.state === "draft"
          ? {
              ...button(
                game.id,
                `publish:${roster.revision}`,
                "Publish lineup",
                1,
              ),
              disabled: !placed.length,
            }
          : {
              ...button(
                game.id,
                `update:${roster.revision}`,
                "Update lineup",
                1,
              ),
              disabled: !staged && !roster.needsReview.some(isPositionsNote),
            },
        {
          ...button(game.id, `rebuild:${roster.revision}`, "Rebuild"),
          disabled: !placed.length,
        },
      ],
    });
  return richMessage(title, lines, keepOrder(out), [], GREY);
}

/** Rebuild asks first; the moves a Captain or Alternate made stay. */
function rebuildConfirm(context: TeamContext, game: CardGame, roster: Roster) {
  const { title, status } = header(context.core, game, true, false);
  return richMessage(
    title,
    [status, `${textEmoji("lineup_rebuild")} Rebuild lineup?`],
    keepOrder([
      {
        type: 1,
        components: [
          button(
            game.id,
            `rebuild-confirm:${roster.revision}`,
            "Rebuild lineup",
            1,
          ),
          button(game.id, "lineup", "Keep lineup"),
        ],
      },
    ]),
    [],
    GREY,
  );
}

const revisionOf = (context: TeamContext) => Number(context.target.arg ?? -1);
const picked = (context: TeamContext) =>
  (context.i.data as { values?: string[] } | undefined)?.values?.[0] ?? "";

/** Runs a lineup write for the game's Captain or Alternate: once per interaction, refused once the game starts; a refusal re-renders the tab and says why. */
const lineupWrite =
  (
    write: (
      context: TeamContext,
      game: CardGame,
      seat: NonNullable<ReturnType<typeof standing>>,
      now: number,
    ) => { notice?: string; message?: object } | undefined,
  ): TeamHandler =>
  (context) => {
    const { core, i, target } = context;
    const sql = core.storage.sql;
    return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
      const checked = allowed(context, target.subject);
      if ("error" in checked) return checked.error;
      const { game, seat } = checked;
      const now = nowSeconds();
      if (game.lineup_enabled === 0)
        return update(answersTab(context, game, now));
      let notice: string | undefined;
      try {
        if (!isOpen(game, now))
          throw new InputError(
            says("underway", { time: `<t:${game.starts_at}:t>` }),
          );
        const result = write(context, game, seat, now);
        if (result?.message) return result.message;
        notice = result?.notice;
      } catch (error) {
        if (!(error instanceof InputError)) throw error;
        notice = `${textEmoji("denied")} ${escapeMarkdown(error.message)}`;
      }
      const roster =
        readRoster(sql, game.id) ??
        ensureRoster(sql, game.id, seat.personId, now);
      return update(lineupTab(context, game, roster, now, { notice }));
    });
  };

/** The Lineup tab: the draft is created or brought up to date on the way in. */
const openLineup: TeamHandler = (context) => {
  const { core, i, target } = context;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const checked = allowed(context, target.subject);
    if ("error" in checked) return checked.error;
    const now = nowSeconds();
    if (checked.game.lineup_enabled === 0)
      return update(answersTab(context, checked.game, now));
    const roster = ensureRoster(
      core.storage.sql,
      checked.game.id,
      checked.seat.personId,
      now,
    );
    return update(lineupTab(context, checked.game, roster, now));
  });
};

const currentRoster = (context: TeamContext, game: CardGame) => {
  const roster = readRoster(context.core.storage.sql, game.id);
  if (!roster) throw new InputError("Lineup changed");
  return roster;
};
const stale = (context: TeamContext, roster: Roster) => {
  if (roster.revision === revisionOf(context)) return;
  const by = roster.updatedBy
    ? names(context.core.storage.sql, [roster.updatedBy]).get(roster.updatedBy)
        ?.label
    : undefined;
  throw new InputError(by ? `Lineup changed by ${by}` : "Lineup changed");
};

/** Move…: keeps the player picked for Move to…, at the revision it was picked from. */
const pickMove = lineupWrite((context, game) => {
  const roster = currentRoster(context, game);
  stale(context, roster);
  context.core.storage.kv.put(moveKey(game.id, context.actor.id), {
    slot: picked(context).toUpperCase(),
    revision: roster.revision,
  } satisfies Pick);
  return undefined;
});

/** Move to…: the move, checked against the revision the panel showed. */
const moveTo = lineupWrite((context, game, seat, now) => {
  const { core, actor } = context;
  const sql = core.storage.sql;
  const key = moveKey(game.id, actor.id);
  const pick = core.storage.kv.get<Pick>(key);
  core.storage.kv.delete(key);
  const value = picked(context);
  const to = value === SPARE || value === SCRATCH ? value : value.toUpperCase();
  const roster = currentRoster(context, game);
  stale(context, roster);
  const who = roster.slots.find((s) => s.slot === pick?.slot)?.personId;
  if (!pick || !who) throw new InputError("Choose a player to move");
  try {
    moveSlot(sql, game.id, seat.personId, pick.slot, to, roster.revision, now);
  } catch (error) {
    if (error instanceof InputError)
      stale(context, currentRoster(context, game));
    throw error;
  }
  const name = names(sql, [who]).get(who)?.label ?? "Player";
  const where =
    to === SPARE ? "Spare" : to === SCRATCH ? "Not playing" : slotWords(to);
  return { notice: `${escapeMarkdown(name)} moved to ${where}` };
});

/** Over the maximum: Apply scratches the suggested players, Choose… the ones picked. */
const scratch = (chosen: boolean) =>
  lineupWrite((context, game, seat, now) => {
    const sql = context.core.storage.sql;
    const roster = currentRoster(context, game);
    stale(context, roster);
    const over = overMaximum(sql, roster);
    if (!over) throw new InputError("Nobody is over the maximum");
    const slots = chosen
      ? ((context.i.data as { values?: string[] } | undefined)?.values ?? [])
          .map((v) => v.toUpperCase())
          .slice(0, over.over)
      : over.suggested;
    scratchSlots(sql, game.id, seat.personId, roster.revision, slots, now);
    return {
      notice: `${textEmoji("roster_scratch")} ${counted(slots.length, "player")} scratched`,
    };
  });

/** Rebuild: the confirmation, before anything is written. */
const askRebuild = lineupWrite((context, game) => {
  const roster = currentRoster(context, game);
  stale(context, roster);
  return { message: update(rebuildConfirm(context, game, roster)) };
});

const confirmRebuild = lineupWrite((context, game, seat, now) => {
  const roster = currentRoster(context, game);
  stale(context, roster);
  rebuildRoster(
    context.core.storage.sql,
    game.id,
    seat.personId,
    roster.revision,
    now,
  );
  return { notice: `${textEmoji("lineup_rebuild")} Lineup rebuilt` };
});

/** In quiet hours the card is edited in place instead of reposted (8.5). */
const quiet = (core: Core, now: number) => {
  const time = quietTimes(core);
  return (
    !!time &&
    quietAdjust(
      now,
      undefined,
      time.timeZone,
      time.team.quietStart,
      time.team.quietEnd,
    ) !== now
  );
};

/**
 * Publish Lineup and Update Lineup: the lineup, the card's revision (and its repost on the first publish)
 * and the Lineup changed DMs are one transaction, so a restart before the card is edited finishes the edit,
 * and a redelivered or repeated press changes nothing. Automatic publish and Apply on a late alert use it too.
 */
export function publishLineup(
  core: Core,
  gameId: string,
  by: string,
  revision: number,
  now: number,
  gate?: PublishGate,
): { changed: boolean; first: boolean; told: number } {
  const sql = core.storage.sql;
  const result = publishRoster(sql, gameId, by, revision, now, gate);
  if (!result.changed) return { changed: false, first: false, told: 0 };
  sql.exec(
    "UPDATE posts SET revision = revision + 1, repost = CASE WHEN ? THEN 1 ELSE repost END WHERE id = ?",
    result.first && !quiet(core, now) ? 1 : 0,
    cardPostId(gameId),
  );
  return {
    changed: true,
    first: result.first,
    told: result.first
      ? 0
      : queueLineupChanged(core, gameId, result.moved, now),
  };
}

/** Move In on a late alert: one fill published, the card edited and the players it moved told, in the caller's transaction. */
export function publishFillLineup(
  core: Core,
  gameId: string,
  by: string,
  revision: number,
  slot: string,
  personId: string,
  now: number,
  gate?: PublishGate,
): number {
  const sql = core.storage.sql;
  const result = publishFill(
    sql,
    gameId,
    by,
    revision,
    slot,
    personId,
    now,
    gate,
  );
  sql.exec(
    "UPDATE posts SET revision = revision + 1 WHERE id = ?",
    cardPostId(gameId),
  );
  return queueLineupChanged(core, gameId, result.moved, now);
}

/**
 * `publish` and `update` carry the lineup revision; `publish-anyway` carries `<revision>.<hash>` of the issues the
 * refusal listed. A refusal lists the issues now standing, with the button that publishes over exactly those; a
 * hash that no longer matches asks again with the new list.
 */
const publishWith = (anyway: boolean) =>
  lineupWrite((context, game, seat, now) => {
    currentRoster(context, game);
    const [revision, hash] = (context.target.arg ?? "").split(".");
    let result: ReturnType<typeof publishLineup>;
    try {
      result = publishLineup(
        context.core,
        game.id,
        seat.personId,
        Number(revision ?? -1),
        now,
        anyway ? { acknowledged: hash ?? null } : undefined,
      );
    } catch (error) {
      if (!(error instanceof PublishIssuesError)) throw error;
      return {
        message: update(
          issuesPanel(context.core, error, PUBLISH_ANYWAY_ASK, [
            {
              type: 1,
              components: [
                button(
                  game.id,
                  `publish-anyway:${Number(revision ?? -1)}.${error.hash}`,
                  PUBLISH_ANYWAY,
                  1,
                ),
                ...approveButton(context.core.storage.sql, game.id),
                button(game.id, "lineup", "Back"),
              ],
            },
          ]),
        ),
      };
    }
    return publishedNotice(result);
  });

/** The lineup's players the league roster does not list: the ones an approval can cover. */
const unlisted = (sql: Sql, gameId: string) => [
  ...new Set(
    publishIssues(sql, gameId)
      .filter((issue) => issue.kind === "not-on-roster" && issue.personId)
      .map((issue) => issue.personId as string),
  ),
];

/** Opens Approve player: one name on the button, or Approve Players for several. */
const approveButton = (sql: Sql, gameId: string) => {
  const ids = unlisted(sql, gameId);
  const first = ids[0];
  if (!first) return [];
  const label =
    ids.length > 1
      ? "Approve players"
      : `${(names(sql, ids).get(first)?.label ?? "Player").split(" ")[0]} is approved`.slice(
          0,
          80,
        );
  return [button(gameId, "approve", label)];
};

/** Approve player: who, for this game or the rest of the season, and a note others see. */
const openApprove: TeamHandler = (context) => {
  const checked = allowed(context, context.target.subject);
  if ("error" in checked) return checked.error;
  const sql = context.core.storage.sql;
  const ids = unlisted(sql, checked.game.id).slice(0, MAX_OPTIONS);
  if (!ids.length)
    return update(answersTab(context, checked.game, nowSeconds()));
  const named = names(sql, ids);
  return {
    type: 9,
    data: new ModalBuilder()
      .setCustomId(customId(`tm:game:${checked.game.id}:approve-submit`))
      .setTitle("Approve player")
      .addLabelComponents(
        select(
          "player",
          "Player",
          ids.map((id) => [id, named.get(id)?.label ?? "Player"]),
          ids[0] ?? "",
        ),
        select(
          "scope",
          "For",
          [
            ["game", "This game"],
            ...(sql
              .exec<{ season_ref: string | null }>(
                "SELECT season_ref FROM games WHERE id = ?",
                checked.game.id,
              )
              .toArray()[0]?.season_ref
              ? ([["season", "Rest of season"]] as [string, string][])
              : []),
          ],
          "game",
        ),
        textField("note", "Note, shown to Captains and Alternates"),
      )
      .toJSON(),
  };
};

const submitApprove = lineupWrite((context, game) => {
  const { i, core } = context;
  const value = (id: string) => modalValue(i, id)?.values?.[0] ?? "";
  const personId = value("player");
  const who = whoOf(context);
  applyApprovalAction(
    { sql: core.storage.sql, who, now: nowSeconds() },
    "approval-set",
    {
      gameId: game.id,
      personId,
      scope: value("scope"),
      note: textOf(context, "note"),
    },
  );
  const name = names(core.storage.sql, [personId]).get(personId)?.text;
  return {
    notice: `${textEmoji("elig_approved")} ${name ?? "Player"} approved`,
  };
});

const publishedNotice = (result: ReturnType<typeof publishLineup>) => {
  // The same lineup is already out: nothing to say beyond the status line.
  if (!result.changed) return { notice: "No changes since publish" };
  if (result.first)
    return { notice: `${textEmoji("lineup_published")} Lineup published` };
  return {
    notice: `${textEmoji("lineup_published")} Lineup updated${
      result.told ? ` · ${counted(result.told, "player")} told` : ""
    }`,
  };
};
const publish = publishWith(false);
const publishAnyway = publishWith(true);

const isFinished = (game: { status: string }) =>
  game.status === "final" || game.status === "forfeit";

/** The reader as a gameday caller: the rank is read now, never a tier. */
const callerOfContext = (context: TeamContext) => {
  const seat = standing(context, context.actor);
  return {
    discordId: context.actor.id,
    rank: seat ? seat.who.rank : () => null,
  };
};

/** The After tab: the result, the attendance roll call and the MVP, the state the app's Game day shows. */
function afterTab(context: TeamContext, game: CardGame, panel: Panel = {}) {
  const sql = context.core.storage.sql;
  const { title, status } = header(
    context.core,
    game,
    isOpen(game, nowSeconds()),
    false,
  );
  const result = resultLineOf(sql, game.id);
  const marks = sql
    .exec<{ status: string; n: number }>(
      "SELECT status, COUNT(*) AS n FROM attendance WHERE game_id = ? AND status IS NOT NULL GROUP BY status",
      game.id,
    )
    .toArray();
  const count = (word: string) => marks.find((m) => m.status === word)?.n ?? 0;
  const confirmed = sql
    .exec<{ roll_call_confirmed_at: number | null }>(
      "SELECT roll_call_confirmed_at FROM games WHERE id = ?",
      game.id,
    )
    .one().roll_call_confirmed_at;
  const award = sql
    .exec<{ person_id: string | null; version: number }>(
      "SELECT person_id, version FROM game_awards WHERE game_id = ? AND award = 'mvp'",
      game.id,
    )
    .toArray()[0];
  // Room for the current MVP and No MVP: never more than Discord's 25 options.
  const choices = mvpCandidates(sql, game.id).slice(
    0,
    award?.person_id ? MAX_OPTIONS - 2 : MAX_OPTIONS,
  );
  if (award?.person_id && !choices.includes(award.person_id))
    choices.push(award.person_id);
  const label = names(sql, choices, game.team_id);
  const now = nowSeconds();
  const started = game.starts_at <= now;
  const unmarked = unmarkedLineup(sql, game.id).length;
  const lines = [
    result ?? status,
    ...(panel.notice ? [panel.notice] : []),
    count("here") + count("late") + count("no_show")
      ? `${textEmoji("roll_here")} ${count("here") + count("late")} here · ${textEmoji("roll_noshow")} ${count("no_show")} no-show${confirmed ? " · attendance confirmed" : ""}`
      : `${textEmoji("roll_unmarked")} No attendance marked`,
    award?.person_id
      ? `${textEmoji("mvp")} MVP ${label.get(award.person_id)?.text ?? "Player"}`
      : `${textEmoji("mvp")} No MVP yet`,
  ];
  const actions = [
    ...(mayEnterResult(sql, callerOfContext(context), now, game.id)
      ? [
          button(
            game.id,
            "result",
            resultAction(result !== null),
            result ? 2 : 1,
          ),
        ]
      : []),
    // Attendance is confirmed with everyone marked; All Showed marks the rest here first, as in the app.
    ...(confirmed || !started
      ? []
      : [
          unmarked
            ? button(game.id, "all-showed", "All showed")
            : button(game.id, "confirm-roll", "Confirm attendance"),
        ]),
  ];
  const out: MessageRows = [
    tabs(context.core, game, "after"),
    ...gameExtrasRows(context.core, game.id),
    ...(actions.length ? [{ type: 1 as const, components: actions }] : []),
  ];
  if (choices.length)
    out.push({
      type: 1,
      components: [
        {
          type: 3,
          custom_id: customId(
            `tm:game:${game.id}:mvp:${award ? award.version : "-"}`,
          ),
          placeholder: "MVP",
          min_values: 1,
          max_values: 1,
          options: [
            ...choices.map((id) => ({
              label: (label.get(id)?.label ?? "Player").slice(0, 100),
              value: id,
              default: id === award?.person_id,
            })),
            ...(award?.person_id ? [{ label: "No MVP", value: "none" }] : []),
          ],
        },
      ],
    });
  return richMessage(title, lines, keepOrder(out), [], GREY);
}

const DECIDED = [
  ["REG", "Regulation"],
  ["OT", "Overtime"],
  ["SO", "Shootout"],
] as const;

const scoreField = (id: string, label: string) =>
  new LabelBuilder()
    .setLabel(label)
    .setTextInputComponent(
      new TextInputBuilder()
        .setCustomId(id)
        .setStyle(1)
        .setRequired(true)
        .setMinLength(1)
        .setMaxLength(2),
    );

/** The score form; `id` is where it is sent. */
export const scoreModal = (id: string, game: CardGame) => ({
  type: 9,
  data: new ModalBuilder()
    .setCustomId(id)
    .setTitle("Enter result")
    .addLabelComponents(
      scoreField("goalsFor", game.team_name.slice(0, 45)),
      scoreField("goalsAgainst", (game.opponent || "Opponent").slice(0, 45)),
      select(
        "decidedIn",
        "Ended in",
        DECIDED.map(([value, text]) => [value, text]),
        "REG",
      ),
    )
    .toJSON(),
});

/** Enter Result: our score, theirs, and how it ended. */
const openResult: TeamHandler = (context) => {
  const checked = allowed(context, context.target.subject);
  if ("error" in checked) return checked.error;
  const { game } = checked;
  return scoreModal(customId(`tm:game:${game.id}:result-submit`), game);
};

/** The gameday caller of this seat: the rank is read when applied, never a tier. */
const callerOf = (
  context: TeamContext,
  seat: NonNullable<ReturnType<typeof standing>>,
) => ({ discordId: context.actor.id, rank: seat.who.rank });

/** Runs one After tab write once per interaction and shows the tab again, with what happened. */
const afterWrite =
  (
    write: (
      context: TeamContext,
      game: CardGame,
      caller: ReturnType<typeof callerOf>,
      now: number,
    ) => string | undefined,
  ): TeamHandler =>
  (context) =>
    runMutation(
      context.core.storage,
      "mutations",
      `tm-int:${context.i.id}`,
      () => {
        const checked = allowed(context, context.target.subject);
        if ("error" in checked) return checked.error;
        const { game, seat } = checked;
        let notice: string | undefined;
        try {
          notice = write(context, game, callerOf(context, seat), nowSeconds());
        } catch (error) {
          if (!(error instanceof InputError || error instanceof GamedayRefusal))
            throw error;
          return refuseGame(escapeMarkdown(error.message), game.id);
        }
        const fresh = find(context.core.storage.sql, game.id) ?? game;
        return update(afterTab(context, fresh, { notice }));
      },
    );

const submitResult = afterWrite((context, game, caller, now) => {
  const { i } = context;
  const value = (id: string) => modalValue(i, id)?.values?.[0] ?? "";
  const field = (id: string) => modalValue(i, id)?.value ?? "";
  enterResult(context.core.storage.sql, caller, now, {
    gameId: game.id,
    goalsFor: field("goalsFor"),
    goalsAgainst: field("goalsAgainst"),
    decidedIn: value("decidedIn") || "REG",
  });
  return undefined;
});

const allShowedNow = afterWrite((context, game, caller, now) => {
  applyGamedayOp(context.core.storage.sql, caller, now, {
    action: "attendance-all-showed",
    gameId: game.id,
    noShow: [],
  });
  return undefined;
});

const confirmAttendance = afterWrite((context, game, caller, now) => {
  applyGamedayOp(context.core.storage.sql, caller, now, {
    action: "attendance-confirm",
    gameId: game.id,
  });
  return undefined;
});

/** The MVP select: the version the tab showed rides in the id, so a change made meanwhile is told, never overwritten. */
const chooseMvp = afterWrite((context, game, caller, now) => {
  const sql = context.core.storage.sql;
  const picked = (context.i.data as { values?: string[] } | undefined)
    ?.values?.[0];
  const result = applyGamedayOp(sql, caller, now, {
    action: "mvp-set",
    gameId: game.id,
    personId: !picked || picked === "none" ? null : picked,
    expectedVersion:
      context.target.arg && context.target.arg !== "-"
        ? Number(context.target.arg)
        : null,
  });
  if ("conflict" in result) {
    const current = result.conflict.current as { personId?: string | null };
    const by = escapeMarkdown(result.conflict.by ?? "Someone");
    if (!current.personId)
      return `${textEmoji("mvp")} ${by} just cleared the MVP`;
    const who =
      names(sql, [current.personId]).get(current.personId)?.text ?? "a player";
    return `${textEmoji("mvp")} ${by} just made ${who} MVP`;
  }
  return undefined;
});

// Waitlist and duties (P12). Move in, To waitlist, Move up, Move down and Set duty serve Captains and Alternates only.
/** The answer's version rides in each button, so a tap on a panel shown before the answer changed is told. */
const seatId = (
  gameId: string,
  action: string,
  personId: string,
  version: number,
) => customId(`tm:game:${gameId}:${action}:${personId}.${version}`);
const SEAT_CHANGED = "Answers changed";
const SEAT_NOUN = { skater: "Skaters", goalie: "Goalies" } as const;
const OPEN_DUTY = "open";

type SeatRow = {
  status: string;
  wait_seq: number | null;
  guest: number;
  version: number;
};
const seatRow = (sql: Sql, gameId: string, personId: string) =>
  sql
    .exec<SeatRow>(
      "SELECT status, wait_seq, guest, version FROM availability WHERE game_id = ? AND person_id = ?",
      gameId,
      personId,
    )
    .toArray()[0];

/** The pick of the Answers tab for the waitlist and duties: a waiting player, a player over the maximum, or a duty. */
function seatSelect(context: TeamContext, game: CardGame) {
  if (!captainSeat(context, game.team_id)) return undefined;
  const sql = context.core.storage.sql;
  const who = whoIsIn(sql, game.id, "");
  const skipped = skippedDuties(sql, game.id);
  const duties = dutiesOn(sql, game.team_id).map((duty) => ({
    label: `${DUTY_NAMES[duty]} duty`,
    value: `d:${duty}`,
    emoji: componentEmoji(`duty_${duty}`),
    description: skipped.includes(duty)
      ? DUTY_SKIPPED
      : (who.duties.find((d) => d.duty === duty)?.name ?? "Open"),
  }));
  const players = who.groups
    .filter((group) => !["maybe", "none", "out"].includes(group.key))
    .flatMap(({ key, rows }) =>
      key === "waitlist" || key === "goalieWaitlist"
        ? rows.map((row) => ({
            label: row.name.slice(0, 100),
            value: `p:${row.personId}`,
            description: `${ordinal(row.place ?? 0)} on the waitlist`,
          }))
        : overSeat(sql, game, rows[0]?.personId)
          ? rows.map((row) => ({
              label: row.name.slice(0, 100),
              value: `p:${row.personId}`,
              description: "In",
            }))
          : [],
    );
  const options = [...players.slice(0, MAX_OPTIONS - duties.length), ...duties];
  if (!options.length) return undefined;
  return {
    type: 1 as const,
    components: [
      {
        type: 3 as const,
        custom_id: `tm:game:${game.id}:seat`,
        placeholder: "Waitlist and duties",
        options,
      },
    ],
  };
}

/** Whether the seat of this player is over its maximum. */
function overSeat(sql: Sql, game: CardGame, personId: string | undefined) {
  if (!personId) return false;
  const count = benchCount(sql, game.id)[
    seatOf(sql, personId, game.team_id) === "goalie" ? "goalies" : "skaters"
  ];
  return count.max !== null && count.in > count.max;
}

/** One player's seat: Move in, Move up and Move down while they wait; To waitlist only over the maximum. `ask` is a Move in that needs a second tap. */
function seatPanel(
  context: TeamContext,
  game: CardGame,
  personId: string,
  panel: Panel & { ask?: string } = {},
) {
  const { core } = context;
  const sql = core.storage.sql;
  const row = seatRow(sql, game.id, personId);
  const label =
    names(sql, [personId], game.team_id).get(personId)?.text ?? "Player";
  const { title, status } = header(core, game, true);
  const lines = [status];
  if (panel.notice) lines.push(panel.notice);
  const back = button(game.id, "back", "Back");
  if (row?.status !== "in") {
    lines.push(SEAT_CHANGED);
    return richMessage(
      title,
      lines,
      keepOrder([{ type: 1, components: [back] }]),
      [],
      GREY,
    );
  }
  const out: MessageRows = [];
  const id = (action: string) => seatId(game.id, action, personId, row.version);
  const press = (action: string, text: string, disabled = false) => ({
    type: 2 as const,
    style: 2 as const,
    label: text,
    custom_id: id(action),
    disabled,
  });
  if (panel.ask) {
    lines.push(panel.ask);
    out.push({
      type: 1,
      components: [
        { ...press("move-in-yes", "Move in anyway"), style: 1 as const },
        back,
      ],
    });
  } else if (row.wait_seq !== null) {
    const waiting = waitingFor(sql, game.id, {
      kind: seatOf(sql, personId, game.team_id),
    });
    const place = waiting.find((w) => w.personId === personId)?.place ?? 0;
    lines.push(`${label} · ${ordinal(place)} on the waitlist`);
    out.push({
      type: 1,
      components: [
        press("move-in", "Move in"),
        press("move-up", "Move up", place <= 1),
        press("move-down", "Move down", place >= waiting.length),
        back,
      ],
    });
  } else {
    lines.push(`${label} · In`);
    out.push({
      type: 1,
      components: [
        ...(!row.guest && overSeat(sql, game, personId)
          ? [press("to-waitlist", "To waitlist")]
          : []),
        back,
      ],
    });
  }
  return richMessage(title, lines, keepOrder(out), [], GREY);
}

/** One duty: who holds it, with a pick of the players who hold a seat, or Open. The version it was shown at rides in each value. */
function dutyPanel(
  context: TeamContext,
  game: CardGame,
  duty: Duty,
  panel: Panel = {},
) {
  const sql = context.core.storage.sql;
  const { title, status } = header(context.core, game, true);
  const lines = [status];
  if (panel.notice) lines.push(panel.notice);
  const holder = gameDuties(sql, game.id).find(
    (row) => row.duty === duty,
  )?.personId;
  const version = dutyVersion(sql, game.id, duty);
  const skipped = skippedDuties(sql, game.id).includes(duty);
  const label = names(sql, [...seated(sql, game.id)], game.team_id);
  const players = [...label]
    .sort((a, b) => a[1].label.localeCompare(b[1].label))
    .slice(0, MAX_OPTIONS - 1);
  lines.push(
    `${dutyWord(duty)} duty · ${holder ? (names(sql, [holder], game.team_id).get(holder)?.text ?? "Player") : skipped ? DUTY_SKIPPED : "Open"}`,
  );
  return richMessage(
    title,
    lines,
    keepOrder([
      {
        type: 1,
        components: [
          {
            type: 3,
            custom_id: customId(`tm:game:${game.id}:set-duty:${duty}`),
            placeholder: "Set duty",
            options: [
              {
                label: "Open",
                value: `${OPEN_DUTY}.${version}`,
                default: !holder && !skipped,
              },
              ...players.map(([id, name]) => ({
                label: name.label.slice(0, 100),
                value: `${id}.${version}`,
                default: id === holder,
              })),
            ],
          },
        ],
      },
      { type: 1, components: [button(game.id, "back", "Back")] },
    ]),
    [],
    GREY,
  );
}

const pickSeat: TeamHandler = (context) => {
  const checked = allowed(context, context.target.subject);
  if ("error" in checked) return checked.error;
  const [value = ""] =
    (context.i.data as { values?: string[] } | undefined)?.values ?? [];
  if (
    value.startsWith("d:") &&
    (DUTIES as readonly string[]).includes(value.slice(2))
  )
    return update(dutyPanel(context, checked.game, value.slice(2) as Duty));
  if (value.startsWith("p:"))
    return update(seatPanel(context, checked.game, value.slice(2)));
  return update(answersTab(context, checked.game, nowSeconds()));
};

/** One write on a player's seat, once per interaction; a tap on a panel shown before the answer changed is told, never applied. `ask` gives the words of a confirmation the first tap needs. */
const seatWrite =
  (
    write: (
      context: TeamContext,
      game: CardGame,
      who: NonNullable<ReturnType<typeof standing>>["who"],
      personId: string,
      now: number,
    ) => string,
    ask?: (sql: Sql, game: CardGame, personId: string) => string | undefined,
  ): TeamHandler =>
  (context) =>
    runMutation(
      context.core.storage,
      "mutations",
      `tm-int:${context.i.id}`,
      () => {
        const checked = allowed(context, context.target.subject);
        if ("error" in checked) return checked.error;
        const { game, seat } = checked;
        const sql = context.core.storage.sql;
        const arg = context.target.arg ?? "";
        const at = arg.lastIndexOf(".");
        const personId = at < 0 ? arg : arg.slice(0, at);
        const row = seatRow(sql, game.id, personId);
        if (at < 0 || row?.version !== Number(arg.slice(at + 1)))
          return update(
            seatPanel(context, game, personId, { notice: SEAT_CHANGED }),
          );
        const warning = ask?.(sql, game, personId);
        if (warning)
          return update(seatPanel(context, game, personId, { ask: warning }));
        let notice: string;
        try {
          notice = write(context, game, seat.who, personId, nowSeconds());
        } catch (error) {
          if (!(error instanceof InputError)) throw error;
          return update(
            seatPanel(context, game, personId, {
              notice: escapeMarkdown(error.message),
            }),
          );
        }
        return update(seatPanel(context, game, personId, { notice }));
      },
    );

const moveInNow = (
  context: TeamContext,
  game: CardGame,
  who: NonNullable<ReturnType<typeof standing>>["who"],
  personId: string,
  now: number,
) => {
  moveIn(context.core.storage.sql, who, game.id, personId, now);
  return "Moved in";
};
/** Move in past the maximum asks first, naming the count it would make. */
const moveInHandler = seatWrite(moveInNow, (sql, game, personId) => {
  const full = seatFull(sql, game, personId);
  return full
    ? `${SEAT_NOUN[full.seat]} ${full.in + 1} of ${full.max}`
    : undefined;
});
const moveInYesHandler = seatWrite(moveInNow);
const toWaitlistHandler = seatWrite((context, game, who, personId, now) => {
  toWaitlist(context.core.storage.sql, who, game.id, personId, now);
  return "Moved to the waitlist";
});
const moveWaiterHandler = (by: -1 | 1) =>
  seatWrite((context, game, who, personId, now) => {
    moveWaiter(context.core.storage.sql, who, game.id, personId, by, now);
    return by === -1 ? "Moved up" : "Moved down";
  });
/** Set duty: `tm:game:<gameId>:set-duty:<duty>` with the picked player, or Open, and the version shown; a duty that changed since is told, never applied. */
const setDutyHandler: TeamHandler = (context) =>
  runMutation(
    context.core.storage,
    "mutations",
    `tm-int:${context.i.id}`,
    () => {
      const checked = allowed(context, context.target.subject);
      if ("error" in checked) return checked.error;
      const { game, seat } = checked;
      const duty = context.target.arg ?? "";
      if (!(DUTIES as readonly string[]).includes(duty))
        return update(answersTab(context, game, nowSeconds()));
      const picked =
        (context.i.data as { values?: string[] } | undefined)?.values?.[0] ??
        "";
      try {
        applyDutyPick(
          context.core.storage.sql,
          seat.who,
          game.id,
          duty as Duty,
          picked,
          nowSeconds(),
        );
      } catch (error) {
        if (!(error instanceof InputError)) throw error;
        return update(
          dutyPanel(context, game, duty as Duty, {
            notice: escapeMarkdown(error.message),
          }),
        );
      }
      return update(
        dutyPanel(context, game, duty as Duty, {
          notice: picked.startsWith(`${OPEN_DUTY}.`)
            ? `${DUTY_NAMES[duty as Duty]} left open`
            : `${DUTY_NAMES[duty as Duty]} set`,
        }),
      );
    },
  );

const tabHandler =
  (tab: Tab): TeamHandler =>
  (context) => {
    const checked = allowedWriter(context, context.target.subject);
    if ("error" in checked) return checked.error;
    const { game } = checked;
    // The After tab is a Captain's or Alternate's; a manager without a seat keeps the Game tab.
    const seat = captainSeat(context, game.team_id);
    if (
      seat &&
      (isFinished(game) || (tab === "after" && game.status === "scheduled"))
    )
      return show(context, afterTab(context, game));
    if (game.status !== "scheduled" && !isFinished(game))
      return show(context, calledOffPanel(context, game));
    return show(
      context,
      tab === "answers" && seat
        ? answersTab(context, game, nowSeconds())
        : gameTab(context, game),
    );
  };

/** Manage Game on a game that was called off: what happened, and the way back. */
function calledOffPanel(context: TeamContext, game: CardGame, confirm = false) {
  const { title } = header(context.core, game, false, false);
  const status = `${calledOffStatus(game)} · <t:${game.starts_at}:F>`;
  return richMessage(
    title,
    [status],
    keepOrder([
      ...(!confirm && captainSeat(context, game.team_id)
        ? gameExtrasRows(context.core, game.id)
        : []),
      {
        type: 1,
        components: confirm
          ? [
              button(game.id, "restore-confirm", "Restore game", 1),
              withoutEmoji(button(game.id, "manage", "Keep cancelled")),
            ]
          : [
              button(game.id, "restore", "Restore game", 1),
              {
                type: 2,
                style: 5,
                label: GAME_DAY,
                url: webUrl(`/apps/gameday/${game.id}`),
              },
            ],
      },
    ]),
    [],
    GREY,
  );
}

const askRestore: TeamHandler = (context) => {
  const checked = allowedWriter(context, context.target.subject);
  if ("error" in checked) return checked.error;
  if (checked.game.status === "scheduled")
    return update(tabHandlerMessage(context, checked.game));
  return update(calledOffPanel(context, checked.game, true));
};

const confirmRestore: TeamHandler = (context) => {
  const { core, i, target } = context;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const checked = allowedWriter(context, target.subject);
    if ("error" in checked) return checked.error;
    const { game, who } = checked;
    if (game.status === "scheduled")
      return update(tabHandlerMessage(context, game));
    try {
      restoreGame(core.storage.sql, who, nowSeconds(), game.id);
    } catch (error) {
      if (error instanceof InputError)
        return privateReply(error.message, [
          { type: 1, components: [button(game.id, "manage", "Manage game")] },
        ]);
      throw error;
    }
    const restored = find(core.storage.sql, game.id);
    return restored
      ? update(tabHandlerMessage(context, restored))
      : refuse(says("game_gone", {}));
  });
};
/** The first panel of Manage game: Answers for a Captain or Alternate, the Game tab for a manager without a seat. */
const tabHandlerMessage = (context: TeamContext, game: CardGame) =>
  captainSeat(context, game.team_id)
    ? answersTab(context, game, nowSeconds())
    : gameTab(context, game);

/** The player picked under Answer for: the panel with the answer buttons. */
const pickPlayer: TeamHandler = (context) => {
  const checked = allowed(context, context.target.subject);
  if ("error" in checked) return checked.error;
  const [personId] =
    (context.i.data as { values?: string[] } | undefined)?.values ?? [];
  if (!personId || !standingOnTeam(context, checked.game, personId))
    return update(answersTab(context, checked.game, nowSeconds()));
  return update(answerForPanel(context, checked.game, personId));
};

/** The hash of the issue an answer-for refusal showed: the button's id has no room for it after the player. */
const anywayKey = (gameId: string, actorId: string, personId: string) =>
  `tm-anyway:${gameId}:${actorId}:${personId}`;

/**
 * In, Maybe or Out for a player, from the panel `pickPlayer` opened: `tm:game:<id>:<answer>:<personId>`. An In for a
 * suspended player is asked first; `in-anyway` (`anyway`) answers over the issue the refusal showed, and asks again
 * if it is no longer the same.
 */
export const answerForHandler =
  (status: Answer, anyway = false): TeamHandler =>
  (context) => {
    const { core, i, target } = context;
    const sql = core.storage.sql;
    // A redelivered interaction replays its first reply and writes nothing more.
    return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
      const checked = allowed(context, target.subject);
      if ("error" in checked) return checked.error;
      const { game, seat } = checked;
      const now = nowSeconds();
      let notice = "";
      try {
        const key = anywayKey(game.id, context.actor.id, target.arg ?? "");
        const shown = anyway ? core.storage.kv.get<string>(key) : undefined;
        const result = answerForPlayer(core, seat.who, game, now, {
          personId: target.arg,
          status,
          ...(typeof shown === "string" ? { anyway: true, hash: shown } : {}),
        });
        core.storage.kv.delete(key);
        const who = target.arg
          ? (names(sql, [target.arg], checked.game.team_id).get(target.arg)
              ?.mark ?? "Player")
          : "Player";
        const word = { in: "In", maybe: "Maybe", out: "Out" }[status];
        notice = `${who} ${result.changed ? "marked" : "is already"} ${word}`;
      } catch (error) {
        if (error instanceof AnswerAnywayError) {
          core.storage.kv.put(
            anywayKey(game.id, context.actor.id, target.arg ?? ""),
            error.hash,
          );
          return update(
            issuesPanel(core, error, ANSWER_IN_ANYWAY_ASK, [
              {
                type: 1,
                components: [
                  button(
                    game.id,
                    `in-anyway:${target.arg}`,
                    ANSWER_IN_ANYWAY,
                    1,
                  ),
                  button(game.id, "back", "Back"),
                ],
              },
            ]),
          );
        }
        if (!(error instanceof InputError)) throw error;
        return refuseGame(error.message, game.id);
      }
      return update(answersTab(context, game, now, { notice }));
    });
  };

/** The multi-select of Nudge: keeps the pick and shows the tab again. */
const pickNudges: TeamHandler = (context) => {
  const { core, i, actor, target } = context;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const checked = allowed(context, target.subject);
    if ("error" in checked) return checked.error;
    const values = (i.data as { values?: string[] } | undefined)?.values ?? [];
    const reachable = new Set(reachableFor(context, checked.game));
    core.storage.kv.put(
      `tm-pick:${checked.game.id}:${actor.id}`,
      values.filter((id) => reachable.has(id)),
    );
    return update(answersTab(context, checked.game, nowSeconds()));
  });
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Send Nudge: records it, enforces the cooldown per player, and queues the DMs through `queueNudge`. */
const sendNudge: TeamHandler = (context) => {
  const { core, i, actor, target } = context;
  const sql = core.storage.sql;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const checked = allowed(context, target.subject);
    if ("error" in checked) return checked.error;
    const { game, seat } = checked;
    const now = nowSeconds();
    if (!isOpen(game, now)) return refuseGame(ANSWERS_CLOSED, game.id);
    const key = `tm-pick:${game.id}:${actor.id}`;
    const stored = core.storage.kv.get<string[]>(key);
    const last = lastNudges(sql, game.id);
    const picked = reachableFor(context, game).filter(
      (id) => !last.has(id) && (!stored || stored.includes(id)),
    );
    const result = queueNudge(core, game.id, seat.personId, picked, now);
    if (result.season) {
      const season =
        game.provider && game.league_ref && game.season_ref
          ? seasonPath({
              provider: game.provider,
              league_ref: game.league_ref,
              season_ref: game.season_ref,
            })
          : `/league/seasons/${encodeURIComponent(game.season_ref ?? "")}`;
      return privateReply(SEASON_NOT_STARTED, [
        {
          type: 1,
          components: [
            button(game.id, "manage", "Manage game"),
            ...(context.access.manager && game.season_ref
              ? [
                  {
                    type: 2 as const,
                    style: 5 as const,
                    label: "Open season",
                    url: webUrl(season),
                  },
                ]
              : []),
          ],
        },
      ]);
    }
    core.storage.kv.delete(key);
    const held = result.at > now;
    return update(
      answersTab(context, game, now, {
        notice: `${result.quiet ? `${textEmoji("quiet")} ` : ""}${
          result.quiet
            ? "Not sent. Quiet hours, and the game is too close to wait"
            : !result.queued
              ? last.size &&
                !reachableFor(context, game).some((id) => !last.has(id))
                ? "Already nudged"
                : "Nobody to nudge"
              : held
                ? `${plural(result.queued, "nudge")} held until <t:${result.at}:t>`
                : `Nudged ${plural(result.queued, "player")}`
        }`,
      }),
    );
  });
};

const select = (
  id: string,
  label: string,
  options: [string, string, string?][],
  chosen: string,
) =>
  new LabelBuilder().setLabel(label).setStringSelectMenuComponent(
    new StringSelectMenuBuilder()
      .setCustomId(id)
      .setRequired(true)
      .addOptions(
        options.map(([value, text, description]) => ({
          label: text,
          value,
          ...(description ? { description } : {}),
          default: value === chosen,
        })),
      ),
  );

/** An old Team settings button or form on a posted card: the settings are on the dashboard. */
const settingsMoved: TeamHandler = (context) =>
  privateMessage(
    richMessage(
      TEAM_SETTINGS_ON_DASHBOARD,
      [],
      [
        {
          type: 1,
          components: context.access.manager
            ? [
                {
                  type: 2,
                  style: 5,
                  label: OPEN_TEAMS,
                  url: webUrl("/teams"),
                },
              ]
            : "error" in allowedWriter(context, context.target.subject)
              ? [
                  {
                    type: 2,
                    style: 2,
                    label: "My profile",
                    custom_id: "profile:view",
                  },
                ]
              : [button(context.target.subject, "manage", "Manage game")],
        },
      ],
    ),
  );

/** The domain keeps rink, opponent and locker room under 120 characters (games.ts), so a stored value always opens. */
const TEXT_MAX = Math.max(RINK_MAX, OPPONENT_MAX, LOCKER_ROOM_MAX);
const textField = (
  id: string,
  label: string,
  { value = "", required = false, hint = "" } = {},
) => {
  const input = new TextInputBuilder()
    .setCustomId(id)
    .setStyle(1)
    .setRequired(required)
    .setMaxLength(TEXT_MAX);
  if (value) input.setValue(value);
  if (hint) input.setPlaceholder(hint);
  return new LabelBuilder().setLabel(label).setTextInputComponent(input);
};
const timeLabel = (zone: string, at: number) =>
  `Time, ${zoneName(zone, at * 1000)}`.slice(0, 45);
const TIME_HINT = "HH:mm, 24-hour";
const DATE_HINT = "YYYY-MM-DD";
const KINDS = [
  ["scrimmage", "Scrimmage"],
  ["practice", "Practice"],
  ["game", "Game"],
] as [string, string][];
const zoneOf = (core: Core) => settingsOf(core)?.timeZone ?? DEFAULT_TIMEZONE;
const textOf = (context: TeamContext, id: string) =>
  (modalValue(context.i, id)?.value ?? "").trim();
/** The time field: `19:00`, or `01:30 PST` to choose the one of a time that happens twice. */
const clockOf = (typed: string) => {
  const [time = "", pick] = typed.split(/\s+/);
  return { time, ...(pick ? { pick } : {}) };
};

/** What the private step chose: the type, and the other team when the opponent is a server team. */
type Step = { kind: string; opponentTeamId?: string };
type Draft = Step & {
  date: string;
  time: string;
  pick?: string;
  opponent: string;
  rink: string;
  minutes: string;
};
const OTHER_TEAM = "other";
const MAX_OPPONENTS = 24;
/** The Add game form, held with what was typed once it is refused. */
const addForm = (teamId: string) => `tm:game:${teamId}:add-submit`;
const stepKey = (teamId: string, actorId: string) =>
  `tm-add-step:${teamId}:${actorId}`;
const FIRST_STEP: Step = { kind: "scrimmage" };
/** The step and the player draft are forgotten after this many seconds. */
const ADD_KEPT = 15 * 60;
const remember = (core: Core, key: string, value: Step | NewPlayer) =>
  core.storage.kv.put(key, { at: nowSeconds(), value });
/** What was remembered, unless it is older than ADD_KEPT; an expired entry is deleted. */
function recall<T>(core: Core, key: string): T | undefined {
  const kept = core.storage.kv.get<{ at?: number; value: T }>(key);
  if (!kept) return undefined;
  if (typeof kept.at === "number" && nowSeconds() - kept.at <= ADD_KEPT)
    return kept.value;
  core.storage.kv.delete(key);
  return undefined;
}
const stepOf = (context: TeamContext, teamId: string) =>
  recall<Step>(context.core, stepKey(teamId, context.actor.id));

/** The team and the caller when they are its Captain or Alternate; otherwise the card that says why not. */
function allowedTeam(
  context: TeamContext,
  teamId: string,
): { who: Who } | { error: object } {
  const team = context.core.storage.sql
    .exec("SELECT 1 FROM teams WHERE id = ? AND archived_at IS NULL", teamId)
    .toArray();
  if (!team.length) return { error: refuse("Team not found") };
  const who = whoOf(context);
  if (!mayWrite(who, teamId)) return { error: refuse(WRITE_REFUSAL) };
  const rank = who.rank(teamId);
  if (rank !== "captain" && rank !== "alternate")
    return { error: refuse(CA_ONLY) };
  return { who };
}

/** Add game, first step: the type and the opponent, as the web form's selects. */
function addStep(context: TeamContext, teamId: string, step: Step) {
  const who = whoOf(context);
  // Only a team the person may write to can be paired; any other is typed as Another team.
  const teams = context.core.storage.sql
    .exec<{
      id: string;
      name: string;
      logo_emoji_id: string | null;
      logo_emoji_name: string | null;
    }>(
      "SELECT id, name, logo_emoji_id, logo_emoji_name FROM teams WHERE archived_at IS NULL AND id != ? ORDER BY name",
      teamId,
    )
    .toArray()
    .filter((team) => mayWrite(who, team.id))
    .slice(0, MAX_OPPONENTS);
  const rows: MessageRows = [
    {
      type: 1,
      components: [
        {
          type: 3,
          custom_id: customId(`tm:game:${teamId}:add-kind`),
          placeholder: "Type",
          options: KINDS.map(([value, label]) => ({
            label,
            value,
            default: value === step.kind,
          })),
        },
      ],
    },
  ];
  if (step.kind !== "practice")
    rows.push({
      type: 1,
      components: [
        {
          type: 3,
          custom_id: customId(`tm:game:${teamId}:add-opponent`),
          placeholder: "Opponent",
          options: [
            ...teams.map((team) => ({
              label: team.name.slice(0, 100),
              value: team.id,
              default: team.id === step.opponentTeamId,
              emoji: team.logo_emoji_id
                ? {
                    id: team.logo_emoji_id,
                    name: team.logo_emoji_name ?? "team",
                  }
                : componentEmoji("team"),
            })),
            {
              label: "Another team",
              value: OTHER_TEAM,
              default: !step.opponentTeamId,
            },
          ],
        },
      ],
    });
  rows.push({
    type: 1,
    components: [button(teamId, "add-next", "Next")],
  });
  return update(richMessage("Add game", [], keepOrder(rows), [], GREY));
}

/** Add game, second step: the web form's text fields. The opponent is typed only for Another team. */
function addModal(context: TeamContext, teamId: string, step: Step) {
  const zone = zoneOf(context.core);
  return {
    type: 9,
    data: new ModalBuilder()
      .setCustomId(customId(addForm(teamId)))
      .setTitle("Add game")
      .addLabelComponents(
        textField("date", "Date", {
          required: true,
          hint: DATE_HINT,
        }),
        textField("time", timeLabel(zone, nowSeconds()), {
          required: true,
          hint: TIME_HINT,
        }),
        ...(step.kind !== "practice" && !step.opponentTeamId
          ? [textField("opponent", "Opponent")]
          : []),
        textField("rink", "Rink"),
        textField("minutes", "Length, minutes", {
          hint: "Minutes",
        }),
      )
      .toJSON(),
  };
}

/** Add game: a fresh start with the private step. */
const openAdd: TeamHandler = (context) => {
  const { core, actor, target } = context;
  const checked = allowedTeam(context, target.subject);
  if ("error" in checked) return checked.error;
  core.storage.kv.delete(stepKey(target.subject, actor.id));
  remember(core, stepKey(target.subject, actor.id), FIRST_STEP);
  return addStep(context, target.subject, FIRST_STEP);
};

/** Whether the value is the id of a team of this server, not archived and not the game's own. */
const otherTeam = (context: TeamContext, teamId: string, id: string) =>
  id !== teamId &&
  mayWrite(whoOf(context), id) &&
  context.core.storage.sql
    .exec("SELECT 1 FROM teams WHERE id = ? AND archived_at IS NULL", id)
    .toArray().length > 0;

/** The type or the opponent chosen in the step. */
const chooseStep =
  (field: "kind" | "opponent"): TeamHandler =>
  (context) => {
    const { core, actor, target, i } = context;
    const checked = allowedTeam(context, target.subject);
    if ("error" in checked) return checked.error;
    const value =
      (i.data as { values?: string[] } | undefined)?.values?.[0] ?? "";
    const step = stepOf(context, target.subject) ?? FIRST_STEP;
    const next: Step =
      field === "kind"
        ? KINDS.some(([kind]) => kind === value)
          ? {
              kind: value,
              ...(value !== "practice" && step.opponentTeamId
                ? { opponentTeamId: step.opponentTeamId }
                : {}),
            }
          : step
        : value === OTHER_TEAM || otherTeam(context, target.subject, value)
          ? {
              kind: step.kind,
              ...(value === OTHER_TEAM ? {} : { opponentTeamId: value }),
            }
          : step;
    remember(core, stepKey(target.subject, actor.id), next);
    return addStep(context, target.subject, next);
  };

/** Next: the modal. */
const openAddForm: TeamHandler = (context) => {
  const checked = allowedTeam(context, context.target.subject);
  if ("error" in checked) return checked.error;
  const step = stepOf(context, context.target.subject);
  if (!step) return addStep(context, context.target.subject, FIRST_STEP);
  return addModal(context, context.target.subject, step);
};

/** What a new game shows the person who added it, and the way into its controls. */
function addedPanel(context: TeamContext, gameId: string) {
  const game = find(context.core.storage.sql, gameId);
  if (!game) return refuse(says("game_gone", {}));
  const kind = KINDS.find(([value]) => value === game.kind)?.[1] ?? "Game";
  return update(
    richMessage(
      GAME_ADDED,
      [
        gameName(game),
        `${textEmoji("game")} ${kind} <t:${game.starts_at}:f>`,
        ...(game.rink
          ? [`${textEmoji("rink")} ${escapeMarkdown(game.rink)}`]
          : []),
      ],
      keepOrder([
        {
          type: 1,
          components: [button(game.id, "manage", "Manage game")],
        },
      ]),
      [],
      GREY,
    ),
  );
}

/** What the chosen step and the form's fields add up to. */
const draftFrom = (step: Step, field: (id: string) => string): Draft => ({
  ...step,
  date: field("date"),
  ...clockOf(field("time")),
  opponent: field("opponent"),
  rink: field("rink"),
  minutes: field("minutes"),
});

/** Adds the game for the draft once per interaction; a refusal holds the form so it opens with the draft again. */
const addFromDraft = (
  context: TeamContext,
  read: () => Draft | undefined,
  force: boolean,
) => {
  const { core, i, actor, target } = context;
  const sql = core.storage.sql;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const teamId = target.subject;
    const checked = allowedTeam(context, teamId);
    if ("error" in checked) return checked.error;
    const draft = read();
    if (!draft) return addStep(context, teamId, FIRST_STEP);
    const minutes = draft.minutes.trim();
    try {
      const added = addGame(sql, checked.who, zoneOf(core), nowSeconds(), {
        teamId,
        kind: draft.kind,
        date: draft.date,
        time: draft.time,
        ...(draft.pick ? { pick: draft.pick } : {}),
        ...(minutes ? { minutes: Number(minutes) } : {}),
        ...(draft.kind === "practice"
          ? {}
          : draft.opponentTeamId
            ? { opponentTeamId: draft.opponentTeamId }
            : { opponent: draft.opponent }),
        rink: draft.rink,
        ...(force ? { force: true } : {}),
      } satisfies NewGame);
      forget(sql, actor.id, addForm(teamId));
      core.storage.kv.delete(stepKey(teamId, actor.id));
      return addedPanel(context, added.id);
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      // A wrong field is answered as every form's is, with the form filled in.
      if (i.type === 5 && modalValue(i, error.field ?? "")) throw error;
      const now = Date.now();
      const form =
        i.type === 5
          ? hold(sql, actor.id, i, now)
          : heldAs(sql, actor.id, addForm(teamId), now)?.reopen;
      const again = button(teamId, "add-next", "Add game");
      return update(
        refused(
          error.message,

          keepOrder([
            {
              type: 1,
              components: [
                form ? { ...withoutEmoji(again), custom_id: form } : again,
                ...(error.field === "force"
                  ? [button(teamId, "add-anyway", "Add anyway")]
                  : []),
              ],
            },
          ]),
        ),
      );
    }
  });
};

const submitAdd: TeamHandler = (context) =>
  addFromDraft(
    context,
    () => {
      const step = stepOf(context, context.target.subject);
      return step && draftFrom(step, (id) => textOf(context, id));
    },
    false,
  );

/** Add anyway, after the refusal that a league game is near: the same draft with the warning accepted. */
const addAnyway: TeamHandler = (context) =>
  addFromDraft(
    context,
    () => {
      const { core, actor, target } = context;
      const step = stepOf(context, target.subject);
      const typed = heldAs(
        core.storage.sql,
        actor.id,
        addForm(target.subject),
        Date.now(),
      )?.values;
      return step && typed?.date !== undefined
        ? draftFrom(step, (id) => String(typed[id] ?? "").trim())
        : undefined;
    },
    true,
  );

/** Add player: what the modal held, kept for Add anyway and for the way back after a refusal. */
type NewPlayer = { name: string; jersey: string; kind: string };
const playerKey = (teamId: string, actorId: string) =>
  `tm-player:${teamId}:${actorId}`;
const KIND_WORDS = Object.entries(PLAYER_KIND_NAMES) as [string, string][];

const playerField = (
  id: string,
  label: string,
  max: number,
  { value = "", required = false } = {},
) => {
  const input = new TextInputBuilder()
    .setCustomId(id)
    .setStyle(1)
    .setRequired(required)
    .setMaxLength(max);
  if (value) input.setValue(value);
  return new LabelBuilder().setLabel(label).setTextInputComponent(input);
};

/** The game whose Answers tab the person came from; the way back after adding. */
const fromGame = (context: TeamContext) => context.target.arg ?? "";

const playerModal = (context: TeamContext, draft?: NewPlayer) => ({
  type: 9,
  data: new ModalBuilder()
    .setCustomId(
      customId(
        `tm:game:${context.target.subject}:player-add-submit:${fromGame(context)}`,
      ),
    )
    .setTitle(PLAYER_ADD)
    .addLabelComponents(
      playerField("name", PLAYER_NAME_LABEL, PLAYER_NAME_MAX, {
        required: true,
        ...(draft ? { value: draft.name } : {}),
      }),
      playerField("jersey", PLAYER_JERSEY_LABEL, 2, {
        ...(draft ? { value: draft.jersey } : {}),
      }),
      select("kind", PLAYER_KIND_LABEL, KIND_WORDS, draft?.kind ?? "skater"),
    )
    .toJSON(),
});

const openAddPlayer: TeamHandler = (context) => {
  const checked = allowedTeam(context, context.target.subject);
  if ("error" in checked) return checked.error;
  return playerModal(
    context,
    recall<NewPlayer>(
      context.core,
      playerKey(context.target.subject, context.actor.id),
    ),
  );
};

/** Adds the player once per interaction; a refusal keeps what was typed so the modal and Add anyway reuse it. */
const addPlayerFrom = (
  context: TeamContext,
  read: () => NewPlayer | undefined,
  confirm: boolean,
) => {
  const { core, i, actor, target } = context;
  const sql = core.storage.sql;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const teamId = target.subject;
    const checked = allowedTeam(context, teamId);
    if ("error" in checked) return checked.error;
    const key = playerKey(teamId, actor.id);
    const draft = read();
    if (!draft) return openAddPlayer(context);
    const back = fromGame(context);
    const toAnswers = back ? [button(back, "answers", "Answers")] : [];
    try {
      const added = addManualPlayer(sql, checked.who, nowSeconds(), {
        teamId,
        ...draft,
        confirm,
      });
      core.storage.kv.delete(key);
      return update(
        richMessage(
          PLAYER_ADDED,
          [
            [
              added.jersey,
              escapeMarkdown(added.name),
              PLAYER_KIND_NAMES[added.kind],
            ]
              .filter(Boolean)
              .join(" · "),
          ],
          keepOrder([
            {
              type: 1,
              components: [
                button(teamId, `player-add:${back}`, PLAYER_ADD),
                ...toAnswers,
              ],
            },
          ]),
          [],
          GREY,
        ),
      );
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      remember(core, key, draft);
      return update(
        refused(
          escapeMarkdown(error.message),

          keepOrder([
            {
              type: 1,
              components: [
                button(teamId, `player-add-next:${back}`, PLAYER_ADD),
                ...(error.field === "force"
                  ? [button(teamId, `player-add-anyway:${back}`, ADD_ANYWAY)]
                  : []),
              ],
            },
          ]),
        ),
      );
    }
  });
};

const submitAddPlayer: TeamHandler = (context) =>
  addPlayerFrom(
    context,
    () => ({
      name: textOf(context, "name"),
      jersey: textOf(context, "jersey"),
      kind: modalValue(context.i, "kind")?.values?.[0] ?? "",
    }),
    false,
  );

const addPlayerAnyway: TeamHandler = (context) =>
  addPlayerFrom(
    context,
    () =>
      recall<NewPlayer>(
        context.core,
        playerKey(context.target.subject, context.actor.id),
      ),
    true,
  );

/** Remove from team, step one: who goes, and the way to keep them. */
const askRemovePlayer: TeamHandler = (context) => {
  const checked = allowed(context, context.target.subject);
  if ("error" in checked) return checked.error;
  const { game } = checked;
  const personId = context.target.arg ?? "";
  const sql = context.core.storage.sql;
  if (!removable(sql, game.team_id, personId))
    return update(answersTab(context, game, nowSeconds()));
  const name = names(sql, [personId]).get(personId)?.label ?? "Player";
  return update(
    richMessage(
      removePlayerTitle(escapeMarkdown(name)),
      [],
      keepOrder([
        {
          type: 1,
          components: [
            button(game.id, `player-remove-yes:${personId}`, PLAYER_REMOVE, 4),
            withoutEmoji(button(game.id, "answers", "Keep player")),
          ],
        },
      ]),
      [],
      GREY,
    ),
  );
};

/** Remove from team, step two: once per interaction; a refusal says why and leads back to the Answers tab. */
const confirmRemovePlayer: TeamHandler = (context) => {
  const { core, i, target } = context;
  const sql = core.storage.sql;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const checked = allowed(context, target.subject);
    if ("error" in checked) return checked.error;
    const { game } = checked;
    const back = keepOrder([
      { type: 1, components: [button(game.id, "answers", "Answers")] },
    ]);
    try {
      const removed = removeManualPlayer(sql, whoOf(context), nowSeconds(), {
        teamId: game.team_id,
        personId: target.arg ?? "",
      });
      return update(
        richMessage(
          PLAYER_REMOVED,
          [escapeMarkdown(removed.name)],
          back,
          [],
          GREY,
        ),
      );
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      return update(refused(error.message, back));
    }
  });
};

const rowOf = (context: TeamContext, id: string) =>
  context.core.storage.sql
    .exec<GameRow>("SELECT * FROM games WHERE id = ?", id)
    .one();

/** Captains and Alternates set a team deadline relative to the scheduled start. */
const openDress: TeamHandler = (context) => {
  const checked = allowed(context, context.target.subject);
  if ("error" in checked) return checked.error;
  const { game } = checked;
  if (game.status !== "scheduled") return tabHandler("game")(context);
  return {
    type: 9,
    data: new ModalBuilder()
      .setCustomId(customId(`tm:game:${game.id}:dress-submit`))
      .setTitle("Dressed by")
      .addLabelComponents(
        textField("minutes", "Minutes before start, shown to the team", {
          value: String(game.dress_minutes ?? ""),
          hint: "Leave blank to clear",
        }),
      )
      .toJSON(),
  };
};

const submitDress: TeamHandler = (context) => {
  const { core, i, target } = context;
  const sql = core.storage.sql;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const checked = allowed(context, target.subject);
    if ("error" in checked) return checked.error;
    const { game } = checked;
    if (game.status !== "scheduled") return update(gameTab(context, game));
    const value = textOf(context, "minutes");
    try {
      if (!modalValue(i, "minutes") || !/^\d{0,3}$/.test(value))
        throw new InputError("Enter 0 to 180 whole minutes.");
      editGame(sql, whoOf(context), nowSeconds(), game.id, {
        dressMinutes: value ? Number(value) : null,
      });
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      return privateReply(error.message, [
        {
          type: 1,
          components: [
            button(game.id, "dress", "Dressed by"),
            button(game.id, "game", "Game"),
          ],
        },
      ]);
    }
    return update(
      gameTab(context, find(sql, game.id) ?? game, { notice: GAME_SAVED }),
    );
  });
};

/** Edit game: today's values; the opponent only for a game whose opponent is a name. */
const openEdit: TeamHandler = (context) => {
  const checked = allowed(context, context.target.subject);
  if ("error" in checked) return checked.error;
  const game = rowOf(context, checked.game.id);
  return {
    type: 9,
    data: new ModalBuilder()
      .setCustomId(customId(`tm:game:${game.id}:edit-submit`))
      .setTitle("Edit game")
      .addLabelComponents(
        textField("date", "Date", {
          required: true,
          value: game.local_date,
          hint: DATE_HINT,
        }),
        textField("time", timeLabel(game.time_zone, game.starts_at), {
          required: true,
          value: game.local_time,
          hint: TIME_HINT,
        }),
        textField("rink", "Rink", { value: game.rink }),
        ...(!game.opponent_team_id && game.kind !== "practice"
          ? [textField("opponent", "Opponent", { value: game.opponent })]
          : []),
        textField("lockerRoom", "Locker room", { value: game.locker_room }),
      )
      .toJSON(),
  };
};

/** Saves only what changed, as the web form does. */
const submitEdit: TeamHandler = (context) => {
  const { core, i, target } = context;
  const sql = core.storage.sql;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const checked = allowed(context, target.subject);
    if ("error" in checked) return checked.error;
    const game = rowOf(context, checked.game.id);
    const clock = clockOf(textOf(context, "time"));
    const patch: GameEdit = {};
    const date = textOf(context, "date");
    if (date !== game.local_date) patch.date = date;
    if (clock.time !== game.local_time) patch.time = clock.time;
    if (clock.pick && (patch.date || patch.time)) patch.pick = clock.pick;
    const rink = textOf(context, "rink");
    if (rink !== game.rink) patch.rink = rink;
    if (
      modalValue(i, "opponent") &&
      textOf(context, "opponent") !== game.opponent
    )
      patch.opponent = textOf(context, "opponent");
    const locker = textOf(context, "lockerRoom");
    if (locker !== game.locker_room) patch.lockerRoom = locker;
    try {
      if (Object.keys(patch).length)
        editGame(sql, whoOf(context), nowSeconds(), game.id, patch);
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      // A wrong field offers the form again with what was typed.
      if (modalValue(i, error.field ?? "")) throw error;
      return privateReply(error.message, [
        {
          type: 1,
          components: [
            button(game.id, "edit", "Edit game"),
            button(game.id, "manage", "Manage game"),
          ],
        },
      ]);
    }
    const fresh = find(sql, game.id) ?? checked.game;
    return update(
      gameTab(context, fresh, {
        notice: Object.keys(patch).length ? GAME_SAVED : undefined,
      }),
    );
  });
};

/** Cancel game asks first and says what the players will see. */
const askCancel: TeamHandler = (context) => {
  const checked = allowed(context, context.target.subject);
  if ("error" in checked) return checked.error;
  const { game } = checked;
  if (game.status !== "scheduled") return tabHandler("game")(context);
  return update(
    richMessage(
      `Cancel ${gameName(game)}?`,
      [GAME_CANCEL_TELLS],
      keepOrder([
        {
          type: 1,
          components: [
            button(game.id, "cancel-confirm", "Cancel game", 4),
            withoutEmoji(button(game.id, "game", "Keep game")),
          ],
        },
      ]),
      [],
      GREY,
    ),
  );
};

const confirmCancel: TeamHandler = (context) => {
  const { core, i, target } = context;
  const sql = core.storage.sql;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const checked = allowed(context, target.subject);
    if ("error" in checked) return checked.error;
    const { game } = checked;
    try {
      cancelGame(sql, whoOf(context), nowSeconds(), game.id);
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      return refuseGame(error.message, game.id);
    }
    return update(calledOffPanel(context, find(sql, game.id) ?? game));
  });
};

/** `tm:game:<gameId>:<action>` of Manage Game, by action. */
export const MANAGE_HANDLERS: Partial<Record<string, TeamHandler>> = {
  manage: tabHandler("answers"),
  restore: askRestore,
  "restore-confirm": confirmRestore,
  answers: tabHandler("answers"),
  back: tabHandler("answers"),
  game: tabHandler("game"),
  add: openAdd,
  "add-kind": chooseStep("kind"),
  "add-opponent": chooseStep("opponent"),
  "add-next": openAddForm,
  "add-submit": submitAdd,
  "add-anyway": addAnyway,
  "player-add": openAddPlayer,
  "player-add-next": openAddPlayer,
  "player-add-submit": submitAddPlayer,
  "player-add-anyway": addPlayerAnyway,
  "player-remove": askRemovePlayer,
  "player-remove-yes": confirmRemovePlayer,
  edit: openEdit,
  dress: openDress,
  "dress-submit": submitDress,
  "edit-submit": submitEdit,
  cancel: askCancel,
  "cancel-confirm": confirmCancel,
  after: tabHandler("after"),
  result: openResult,
  "result-submit": submitResult,
  "confirm-roll": confirmAttendance,
  "all-showed": allShowedNow,
  mvp: chooseMvp,
  lineup: openLineup,
  move: pickMove,
  "move-to": moveTo,
  publish,
  update: publish,
  "publish-anyway": publishAnyway,
  approve: openApprove,
  "approve-submit": submitApprove,
  rebuild: askRebuild,
  "rebuild-confirm": confirmRebuild,
  scratch: scratch(false),
  "scratch-pick": scratch(true),
  for: pickPlayer,
  nudge: pickNudges,
  "nudge-send": sendNudge,
  seat: pickSeat,
  "move-in": moveInHandler,
  "move-in-yes": moveInYesHandler,
  "to-waitlist": toWaitlistHandler,
  "move-up": moveWaiterHandler(-1),
  "move-down": moveWaiterHandler(1),
  "set-duty": setDutyHandler,
  settings: settingsMoved,
  "settings-submit": settingsMoved,
};
/** The answer buttons of the Answer for panel carry the player after the action. */
export const ANSWER_FOR: Partial<Record<string, TeamHandler>> =
  Object.fromEntries([
    ...ANSWERS.map((status) => [status, answerForHandler(status)]),
    ["in-anyway", answerForHandler("in", true)],
  ]);
