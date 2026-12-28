import {
  botChannelPermissions,
  hasThreadPermissions,
} from "../channel-permissions";
import {
  APPLY_ANYWAY,
  BELOW_MINIMUM,
  CA_MOVED,
  CA_ONLY,
  counted,
  DISC_RULE,
  INELIGIBLE_IN_LINEUP,
  isOnIt,
  issueWords,
  KEEP_OURS,
  OPEN_THREAD,
  PUBLISH_ANYWAY_ASK,
  SUSP_LEFT,
  SUSP_MAY_LOSE,
  SUSPENDED_IN_LINEUP,
  suspPlayed,
  suspTeamLead,
} from "../copy";
import { enqueueNotice } from "../core/delivery";
import {
  clock as clockWords,
  dayAndTime,
  daysAway,
  gameDateTime,
  clock as timeOfDay,
  weekdayOf,
} from "../core/game-clock";
import { runMutation } from "../core/ledger";
import type { Core, Post, PostKind } from "../core/module";
import { candidates, teamChannel } from "../core/slots";
import { DiscordError, discordRequest } from "../discord";
import {
  ACTIONS,
  fact,
  press,
  row,
  rowsOfFour,
  sentence,
  sheet,
} from "../discord/parts";
import { refuse, says } from "../discord/refusals";
import type { NoticeRing, PostRing } from "../discord/rings";
import {
  escapeMarkdown,
  forServer,
  webUrl,
  withoutEmoji,
} from "../discord-layout";
import { privateMessage, privateReply } from "../discord-ui";
import {
  type EmojiName,
  jerseyEmoji,
  lineEmoji,
  pairEmoji,
  textEmoji,
} from "../emojis";
import { InputError } from "../errors";
import { spellingsOf } from "../people/facts";
import type {
  AllowedMentions,
  Interaction,
  Message,
  MessageRows,
} from "../protocol";
import { DEFAULT_TIMEZONE } from "../zones";
import { answerCounts, lastGoalieOut, noReply } from "./availability";
import {
  forgetTeamSeats,
  seatCaptains,
  welcomeCaptain,
} from "./captain/first-evening";
import { standIn, told } from "./captain/handover-store";
import { publishFillLineup } from "./captain/lineup";
import { benchChannel, benchMessage } from "./captain-ticket";
import {
  type CardGame,
  calledOffStatus,
  GAME_SQL,
  markPerson,
  people,
  rankRoles,
  teamMemberIds,
  versus,
} from "./card";
import type { SuspensionChange } from "./discipline";
import { DISCIPLINE_KINDS, disciplineRows } from "./discipline-rows";
import {
  parseTeamId,
  type TeamContext,
  type TeamHandler,
} from "./discord-controls";
import { refusalRows } from "./dm";
import {
  type IssueKind,
  type PublishGate,
  PublishIssuesError,
} from "./eligibility";
import {
  LINEUP_KEY,
  lineupAlertKey,
  openEligibility,
} from "./eligibility-open";
import { captainSeat, type Standing } from "./game-discord";
import { CALLED_OFF, retryGamePost } from "./games";
import { ISSUE_EMOJI } from "./issues-view";
import { JOIN_POST } from "./join-post";
import { JOIN_DAYS, joinHeld, joinPostId, joinsToPost } from "./join-requests";
import { onGameMerged } from "./league/game-merged";
import { chooseSheet } from "./league/sheet";
import { onIce } from "./lineup-slots";
import { issuesPanel, MANAGE_HANDLERS } from "./manage-discord";
import { noAccessTeams } from "./players-card";
import { cardPostId, gameSeasonStarted, quietTimes } from "./posts";
import { effectiveRank } from "./ranks";
import { sharedPlaceLine } from "./rink/room-controls";
import {
  changedBy,
  fillCandidates,
  fillFor,
  lateOccurrences,
  moveSlot,
  type Roster,
  readRoster,
  SCRATCH,
  SPARE,
  slotKind,
  slotLine,
  slotPosition,
  slotWords,
} from "./roster";
import { rulesCommand } from "./rules/discord";
import {
  SCHEDULE_KIND,
  scheduleMessage,
  scheduleRows,
} from "./schedule-question";
import { gameSettings } from "./settings";
import { servedCount } from "./standing";
import { SUB_HANDLERS } from "./subs-discord";
import { dateClock, dayClock } from "./ticket/times";
import { quietAdjust } from "./timing";
import { playerName } from "./whos-in";

/** Every alert kind the schema accepts (design 8.6). The kinds of later packages are raised by their own code through `raiseAlert`. */
export const ALERT_KINDS = [
  "goalie-out",
  "below-min",
  "late-out",
  "late-in",
  "moved",
  "cancelled",
  "cant-post",
  "sheet-differs",
  "access-request",
  "suspension",
  "eligibility",
  "below-start",
  "roster-size",
  "forfeits",
  "appeal-due",
  "penalty-check",
  "schedule-change",
] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];

const ALERT_POST = "ca-alert";
const STATUS_POST = "ca-status";
const MOVED_POST = "ca-moved";
const HOUR = 3600;
const DAY = 86400;
const RETRIES = 3;
/** A missing permission is looked at again after this long, or when a manager asks. */
const RECHECK = HOUR;

/** Alerts that follow a state and clear when it ends. The rest are one event, kept until the game. */
const STATE_KINDS: AlertKind[] = [
  "goalie-out",
  "below-min",
  "cancelled",
  "cant-post",
  "below-start",
];
/** Alerts that skip quiet hours when the game is within 12 h (design 8.4). */
const URGENT: AlertKind[] = [
  "goalie-out",
  "below-min",
  "late-out",
  "cancelled",
  "moved",
];
/** Alerts about too few In: Find sub and Nudge come before Who's in. */
const SHORT_KINDS: AlertKind[] = ["below-min", "below-start"];
const plain = (label: string, custom_id: string) =>
  ({ type: 2, style: 2, label, custom_id }) as const;
/** Alerts whose control is the game's Manage Game; the others open the team page. */
const GAME_KINDS: AlertKind[] = [
  "goalie-out",
  "below-min",
  "late-out",
  "late-in",
  "moved",
  "cancelled",
  "sheet-differs",
  "eligibility",
  "below-start",
];

/** The player a late alert's Move In names, for the place and the lineup revision it was rendered for. */
type Suggest = { slot: string; personId: string; revision: number };
type Detail = {
  title: string;
  lines: string[];
  key?: string;
  /** A late alert's place: the slot left open, or the not-placed slot a late player waits in. */
  slot?: string;
  suggest?: Suggest;
  /** The people an alert names, by id. Never shown: it decides who is told. */
  about?: string[];
  /** A schedule question's seen marker and the source value the message shows. */
  seen?: number;
  value?: string;
  /** How a filled late out reads once done. */
  done?: { title: string; lines: string[] };
  /** Set when a person's decision ended the alert: the same cause is then not raised again. A cause that went away leaves it unset. */
  ended?: "person";
};
export type AlertRow = {
  id: string;
  team_id: string;
  game_id: string | null;
  kind: AlertKind;
  detail: string;
  mention: number;
  claimed_by: string | null;
  claimed_at: number | null;
  resolved_at: number | null;
  created_at: number;
};

const detailOf = (row: AlertRow) => JSON.parse(row.detail) as Detail;
/** Whether a person other than this one ended the alert; a claim alone, or a cause that went away, is nobody. */
export const endedByAnother = (alert: AlertRow, personId: string) =>
  detailOf(alert).ended === "person" &&
  !!alert.claimed_by &&
  alert.claimed_by !== personId;
const findAlert = (core: Core, id: string) =>
  core.storage.sql
    .exec<AlertRow>("SELECT * FROM ca_alerts WHERE id = ?", id)
    .toArray()[0];

/** A stable 64-bit FNV-1a of text in 16 hex digits: a custom id cannot hold an alert id with a game id in it. */
function fnv(text: string): string {
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(text)) {
    hash ^= BigInt(byte);
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return hash.toString(16).padStart(16, "0");
}
export const alertRef = fnv;

/** The post that shows an alert changed: its message is rendered again. */
/** What planning an alert needs: the team's database, so a listener inside a write can plan one with the write. */
type Planner = {
  storage: {
    sql: Pick<SqlStorage, "exec">;
    kv?: { delete(key: string): unknown };
  };
};
const touch = (core: Planner, alertId: string) =>
  core.storage.sql.exec(
    "UPDATE posts SET revision = revision + 1 WHERE id = ?",
    `ca:${alertId}`,
  );

export type RaiseInput = {
  kind: AlertKind;
  teamId: string;
  gameId?: string;
  /** What the alert is about, when a game can have several of a kind (a player, a moved time). The same key is the same cause. */
  key?: string;
  title: string;
  lines: string[];
  mention: boolean;
  now: number;
  slot?: string;
  suggest?: Suggest;
  about?: string[];
  seen?: number;
  value?: string;
};

/**
 * Raises an alert once per cause (design 8.6). A cause already open changes its text and
 * nothing else; a keyed cause already dealt with is not raised again. Returns the alert id,
 * and whether this call created it. Safe to call on every tick and on a redelivery.
 */
export function raiseAlert(
  core: Planner,
  input: RaiseInput,
): { id: string; created: boolean } {
  const sql = core.storage.sql;
  const detail: Detail = {
    title: input.title,
    lines: input.lines,
    ...(input.key === undefined ? {} : { key: input.key }),
    ...(input.slot === undefined ? {} : { slot: input.slot }),
    ...(input.suggest === undefined ? {} : { suggest: input.suggest }),
    ...(input.about === undefined ? {} : { about: input.about }),
    ...(input.seen === undefined ? {} : { seen: input.seen }),
    ...(input.value === undefined ? {} : { value: input.value }),
  };
  let same = sql
    .exec<AlertRow>(
      "SELECT * FROM ca_alerts WHERE kind = ? AND team_id = ? AND COALESCE(game_id, '') = ? ORDER BY created_at DESC, id DESC",
      input.kind,
      input.teamId,
      input.gameId ?? "",
    )
    .toArray()
    .filter((row) =>
      input.key === undefined
        ? row.resolved_at === null
        : detailOf(row).key === input.key,
    )
    .filter((row) => row.resolved_at === null || input.key !== undefined)[0];
  // An open alert raised before it carried a game id is adopted, not raised twice.
  if (!same && input.gameId && input.key !== undefined) {
    same = sql
      .exec<AlertRow>(
        "SELECT * FROM ca_alerts WHERE kind = ? AND team_id = ? AND game_id IS NULL AND resolved_at IS NULL ORDER BY created_at DESC, id DESC",
        input.kind,
        input.teamId,
      )
      .toArray()
      .find((row) => detailOf(row).key === input.key);
    if (same) {
      sql.exec(
        "UPDATE ca_alerts SET game_id = ? WHERE id = ?",
        input.gameId,
        same.id,
      );
      same = { ...same, game_id: input.gameId };
    }
  }
  // A cause that came back, after the state ended it (not a person's decision), reopens its one row. The old post stays as it was
  // and the row gets a fresh one at the bottom of the thread.
  if (
    same?.resolved_at &&
    input.key !== undefined &&
    !detailOf(same).done &&
    detailOf(same).ended !== "person"
  ) {
    // A player who toggles must not flood the thread: a late alert posted in the last 15 minutes is edited in place.
    const recent =
      LATE_KINDS.includes(input.kind) &&
      sql
        .exec(
          "SELECT 1 FROM posts WHERE id = ? AND message_id IS NOT NULL AND publish_at > ?",
          `ca:${same.id}`,
          input.now - 15 * 60,
        )
        .toArray().length > 0;
    if (!recent) {
      sql.exec(
        "UPDATE posts SET id = ?, active = 0 WHERE id = ? AND message_id IS NOT NULL",
        `caold:${same.id}:${same.resolved_at}`,
        `ca:${same.id}`,
      );
      sql.exec("DELETE FROM posts WHERE id = ?", `ca:${same.id}`);
    }
    // The people told the first time are told again: the reopened alert has a fresh post and a fresh direct message each.
    core.storage.kv?.delete(dmKey(same.id));
    sql.exec(
      "UPDATE ca_alerts SET resolved_at = NULL, claimed_by = NULL, claimed_at = NULL, detail = ? WHERE id = ?",
      JSON.stringify(detail),
      same.id,
    );
    touch(core, same.id);
    return { id: same.id, created: false };
  }
  if (same) {
    if (same.resolved_at === null && same.detail !== JSON.stringify(detail)) {
      sql.exec(
        "UPDATE ca_alerts SET detail = ? WHERE id = ?",
        JSON.stringify(detail),
        same.id,
      );
      touch(core, same.id);
    }
    return { id: same.id, created: false };
  }
  const prefix = `${input.kind}:${input.gameId ?? "-"}:`;
  const n =
    sql
      .exec<{ n: number }>(
        // Not LIKE: the pattern limit is 50 bytes and a league game id is longer.
        "SELECT COUNT(*) AS n FROM ca_alerts WHERE substr(id, 1, length(?1)) = ?1",
        prefix,
      )
      .one().n + 1;
  const id = `${prefix}${n}`;
  sql.exec(
    "INSERT INTO ca_alerts (id, team_id, game_id, kind, detail, mention, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    id,
    input.teamId,
    input.gameId ?? null,
    input.kind,
    JSON.stringify(detail),
    input.mention ? 1 : 0,
    input.now,
  );
  return { id, created: true };
}

export type ClaimResult = { alert: AlertRow; previous: string | null };

/**
 * Says who is on an alert, and nothing more: any Captain or Alternate may claim
 * it, taking it over from whoever had it, and anyone allowed may still act on
 * it. A resolved alert keeps the claim it ended with.
 */
export function claimAlert(
  core: Core,
  alertId: string,
  personId: string,
  now: number,
): ClaimResult | undefined {
  const alert = findAlert(core, alertId);
  if (!alert) return undefined;
  const written = core.storage.sql.exec(
    "UPDATE ca_alerts SET claimed_by = ?, claimed_at = ? WHERE id = ? AND resolved_at IS NULL AND (claimed_by IS NULL OR claimed_by <> ?)",
    personId,
    now,
    alertId,
    personId,
  ).rowsWritten;
  if (written > 0) touch(core, alertId);
  return {
    alert: findAlert(core, alertId) as AlertRow,
    previous: alert.claimed_by,
  };
}

/** Ends an alert whose cause is gone; the message stays, edited to say so. Resolving twice changes nothing. */
export function resolveAlert(
  core: Core,
  alertId: string,
  now: number,
  done?: Detail["done"],
  by?: "person",
) {
  const alert = done || by ? findAlert(core, alertId) : undefined;
  const written = core.storage.sql.exec(
    "UPDATE ca_alerts SET resolved_at = ?, detail = COALESCE(?, detail) WHERE id = ? AND resolved_at IS NULL",
    now,
    alert
      ? JSON.stringify({
          ...detailOf(alert),
          ...(done ? { done } : {}),
          ...(by ? { ended: by } : {}),
        })
      : null,
    alertId,
  ).rowsWritten;
  if (written > 0) {
    // A post still waiting to go out (deferred to quiet hours' end) stops: its cause is gone.
    core.storage.sql.exec(
      "UPDATE posts SET active = 0 WHERE id = ? AND message_id IS NULL",
      `ca:${alertId}`,
    );
    touch(core, alertId);
  }
}

/** The people who hold Captain or Alternate on a team and have an account, in a fixed order. */
export type Ca = {
  personId: string;
  discordId: string;
  name: string;
  rank: "captain" | "alternate";
};
export function currentCa(core: Core, teamId: string): Ca[] {
  const sql = core.storage.sql;
  const roles = rankRoles(core);
  const names = people(sql);
  const accounts = new Map(
    sql
      .exec<{
        person_id: string;
        discord_id: string;
      }>("SELECT person_id, discord_id FROM profiles")
      .toArray()
      .map((row) => [row.person_id, row.discord_id]),
  );
  // A person merged away is not in `people`: their server name stands in, else they stay unnamed.
  const serverName = (discordId: string) =>
    sql
      .exec<{ name: string }>(
        "SELECT name FROM members WHERE id = ?",
        discordId,
      )
      .toArray()[0]?.name ?? "";
  const result: Ca[] = [];
  for (const personId of teamMemberIds(sql, teamId)) {
    const discordId = accounts.get(personId);
    if (!discordId) continue;
    const rank = effectiveRank(sql, roles, personId, teamId);
    if (rank !== "captain" && rank !== "alternate") continue;
    result.push({
      personId,
      discordId,
      name: names.get(personId)?.name ?? serverName(discordId),
      rank,
    });
  }
  return result.sort((a, b) => a.discordId.localeCompare(b.discordId));
}

/** "(rank emoji Captain)": the rank in words with its emoji beside it. */
const rankTag = (rank: Ca["rank"]) =>
  `(${textEmoji(rank === "captain" ? "rank_c" : "rank_a")} ${rank === "captain" ? "Captain" : "Alternate"})`;

// ---- Messages ----

const gameOf = (core: Core, gameId: string | null) =>
  gameId
    ? core.storage.sql
        .exec<CardGame>(`${GAME_SQL} WHERE games.id = ?`, gameId)
        .toArray()[0]
    : undefined;

/** The emoji a kind's title carries (only through `alertTitle`). Moved and Cancelled carry their own status emoji, Postponed and the rest have none. */
/** What the Rule button on an alert looks up. */
const RULE_SEARCH: Partial<Record<AlertKind, string>> = {
  eligibility: "suspension",
  suspension: "suspension",
  "penalty-check": "suspension",
  "appeal-due": "appeal",
  "below-start": "minimum",
  "roster-size": "roster",
  forfeits: "forfeit",
};
const TITLE_EMOJI: Partial<Record<AlertKind, EmojiName>> = {
  "goalie-out": "warning",
  "below-min": "warning",
  "cant-post": "warning",
  "late-out": "warning",
  "late-in": "answer_in",
  "sheet-differs": "warning",
  "roster-size": "warning",
  forfeits: "warning",
  eligibility: "warning",
  "below-start": "warning",
};

/** The title as shown: a kind with an emoji gets it unless the alert is resolved or the title already carries one; a filled late out shows the published lineup. */
export const alertTitle = (
  kind: AlertKind,
  title: string,
  resolved: boolean,
  filled = false,
) => {
  if (filled) return `${textEmoji("roster_full")} ${title}`;
  const emoji = TITLE_EMOJI[kind];
  return resolved || title.startsWith("<") || !emoji
    ? title
    : `${textEmoji(emoji)} ${title}`;
};

/** A title longer than a phone's first line keeps the news there and puts the team's name below. */
function headline(title: string) {
  const seen = [...title.replace(/<a?:\w+:\d+>\s*/g, "")].length;
  const cut = seen > 60 ? title.indexOf(": ") : -1;
  if (cut <= 0) return { say: title, under: [] };
  const [, mark = "", name = ""] =
    /^((?:<a?:\w+:\d+>\s*)*)(.*)$/.exec(title.slice(0, cut)) ?? [];
  return { say: `${mark}${title.slice(cut + 2)}`, under: [name] };
}

/** The opponent as the late alerts' titles show it, cut so the longest title ("Late out filled") fits a phone row. */
const vsShort = (game: CardGame) =>
  game.opponent
    ? `vs ${escapeMarkdown(game.opponent.length > 17 ? `${game.opponent.slice(0, 16)}…` : game.opponent)}`
    : versus(game);

/** The rink and locker room as a line of its own, for the alerts that describe the game. */
const placeLines = (sql: Pick<SqlStorage, "exec">, game: CardGame) => {
  const line = sharedPlaceLine(sql, game);
  return line ? [line] : [];
};

const LATE_KINDS: AlertKind[] = ["late-out", "late-in"];

/** `line-1`, `pair-2`, `goalie` or `g`: the slot as the action map reads it, so the button carries the slot's emoji. */
const slotArg = (slot: string) =>
  slotKind(slot) === "line" || slotKind(slot) === "pair"
    ? `${slotKind(slot)}-${slotLine(slot)}`
    : slotLine(slot) === 1
      ? "goalie"
      : "g";

/** The emoji of a place, as the lineup's headings show it. */
const slotEmoji = (slot: string): EmojiName =>
  slotKind(slot) === "line"
    ? lineEmoji(slotLine(slot))
    : slotKind(slot) === "pair"
      ? pairEmoji(slotLine(slot))
      : slotLine(slot) === 1
        ? "goalie_start"
        : "pos_g";
const place = (slot: string) =>
  `${textEmoji(slotEmoji(slot))} ${slotWords(slot)}`;

/** The check a Move In button carries: the player, the place and the revision it was offered at. */
const suggestToken = (s: Suggest) =>
  fnv(`${s.slot}:${s.personId}:${s.revision}`);

/** A row as Discord shows it: an emoji one wide, a time eight. */
const visible = (row: string) =>
  row
    .replace(/<a?:\w+:\d+>/g, "E")
    .replace(/<t:\d+:\w>/g, "00:00 PM")
    .replace(/\\(.)/g, "$1").length;
const ROW = 40;

/** A row with the place's partners after it, or on rows of their own when it would run long. */
function withPartners(head: string, partners: string[], join: string) {
  if (!partners.length) return [head];
  const one = `${head}${join}${partners.join(", ")}`;
  if (visible(one) < ROW) return [one];
  return [head, ...partners.map((p, n) => `${n ? "and" : "with"} ${p}`)];
}

/** The others on the same line or pair as a place. */
const partnersOf = (roster: Roster, slot: string) =>
  slotKind(slot) === "goal"
    ? []
    : roster.slots.flatMap((s) =>
        s.personId &&
        s.slot !== slot &&
        slotKind(s.slot) === slotKind(slot) &&
        slotLine(s.slot) === slotLine(slot)
          ? [s.personId]
          : [],
      );

/** What Move In would do, in words: "Spare 9 Player 9", "Moves to Line 1 Wing with …", or "Not placed …". */
function fillRows(
  roster: Roster,
  mark: (personId: string) => string,
  s: Suggest,
) {
  const from = roster.slots.find((x) => x.personId === s.personId);
  const state =
    from && slotKind(from.slot) === "spare"
      ? `${textEmoji("roster_spare")} Spare`
      : "Not placed";
  const partners = partnersOf(roster, s.slot).map(mark);
  return [
    `${state} ${mark(s.personId)}`,
    ...withPartners(`Moves to ${place(s.slot)}`, partners, " with "),
  ];
}

/** A late out once its place holds a player: the place with who is there now, and who moved them in. */
function filledDone(
  core: Core,
  alert: AlertRow,
  roster: Roster,
  slot: string,
  by: string | null,
  now: number,
): Detail["done"] | undefined {
  const game = gameOf(core, alert.game_id);
  const filler = roster.slots.find((s) => s.slot === slot)?.personId;
  if (!game || !filler) return undefined;
  const mark = markPerson(core, alert.team_id);
  const names = people(core.storage.sql);
  const first = (id: string) =>
    escapeMarkdown((names.get(id)?.name ?? "Player").split(" ")[0] ?? "");
  const mover = by ? names.get(by) : undefined;
  const ca = by
    ? currentCa(core, alert.team_id).find((c) => c.personId === by)
    : undefined;
  return {
    title: `Late out filled, ${vsShort(game)}`,
    lines: [
      ...withPartners(
        `${place(slot)}, ${mark(filler)}`,
        partnersOf(roster, slot).map(mark),
        ", ",
      ),
      ...(mover
        ? ca
          ? [
              `${escapeMarkdown(mover.name)} ${rankTag(ca.rank)}`,
              `Moved ${first(filler)} in, ${timeOf(core, now)}`,
            ]
          : [
              `${escapeMarkdown(mover.name)} moved ${first(filler)} in, ${timeOf(core, now)}`,
            ]
        : []),
    ],
  };
}

/** The same outstanding change that Rally shows, even before the next detection pass. */
export function lateOf(core: Core, alert: AlertRow) {
  if (!alert.game_id) return undefined;
  const sql = core.storage.sql;
  const roster = readRoster(sql, alert.game_id);
  return roster
    ? lateOccurrences(sql, roster).find(alert.kind, detailOf(alert).key)
    : undefined;
}

/** Late out: Move <name> in for the player it names, Who's in. Late in: Move <name> in back to the place they left, Add as spare, Keep off. In a direct message only the link works. */
function lateButtons(
  core: Core,
  alert: AlertRow,
  gameId: string,
  ref: string,
  dm: boolean,
): MessageRows[number]["components"] {
  const button = (label: string, action: string) =>
    ({
      type: 2,
      style: 2,
      label,
      custom_id: `tm:alert:${ref}:${action}`,
    }) as const;
  if (dm)
    return [
      {
        type: 2,
        style: 5,
        label: ACTIONS.rally[0],
        url: webUrl(`/apps/gameday/${gameId}`),
      },
    ];
  const s = detailOf(alert).suggest;
  const first = s
    ? (people(core.storage.sql).get(s.personId)?.name ?? "Player").split(" ")[0]
    : "";
  const move = s
    ? [
        {
          ...button(
            `Move ${first} in`.slice(0, 80),
            `apply:${slotArg(s.slot)}.${suggestToken(s)}`,
          ),
          style: 1 as const,
        },
      ]
    : [];
  if (alert.kind === "late-in")
    return [
      ...move,
      button("Add as spare", "add-spare"),
      button("Keep off", "keep-off"),
    ];
  return [...move, button(ACTIONS.manage[0], "manage")];
}

/**
 * Who the thread names. A goalie dropping out is asked about in a direct message,
 * so only a Captain whose direct messages are closed is named for it.
 */
const mentionedCa = (core: Core, alert: AlertRow) =>
  heard(
    core,
    alert.team_id,
    currentCa(core, alert.team_id),
    aboutOf(alert),
  ).filter(
    (ca) =>
      alert.kind !== "goalie-out" ||
      core.storage.sql
        .exec(
          "SELECT 1 FROM dm_channels WHERE user_id = ? AND blocked_at IS NOT NULL",
          ca.discordId,
        )
        .toArray().length > 0,
  );

/**
 * A game that is short, as it stands now: the team, the day and what is wrong,
 * and in place of the counts that made the title, who is still to answer.
 */
function shortGame(core: Core, kind: AlertKind, game: CardGame, now: number) {
  const { sql } = core.storage;
  const short = kind === "below-start" ? belowStart(core, game, now) : null;
  const counts = short
    ? { n: short.count, need: short.minimum }
    : kind === "below-min"
      ? {
          n: answerCounts(sql, game.id).in,
          need: gameSettings(sql, game.team_id).min_dressed,
        }
      : null;
  if (!counts && kind !== "goalie-out") return null;
  const when = (game.starts_at - now < 6 * DAY ? dayClock : dateClock)(
    game.starts_at,
    game.time_zone,
  );
  const what = counts
    ? `${counted(counts.n, "player")} for ${when}, ${counts.need} are needed`
    : `no goalie for ${when}`;
  const waiting = counts
    ? noReply(sql, game.id, teamMemberIds(sql, game.team_id)).length
    : 0;
  return {
    title: `${escapeMarkdown(game.team_name)}: ${what}`,
    lines: (stored: readonly string[]) =>
      counts
        ? [
            ...(waiting
              ? [
                  `${textEmoji("answer_none")} ${waiting} ${waiting === 1 ? "hasn’t" : "haven’t"} answered`,
                ]
              : []),
            ...stored.filter(
              (line) => !line.startsWith(textEmoji("answer_in")),
            ),
          ]
        : [...stored],
  };
}

/** The alert as a message: in the Captains thread (`dm` false), or in a direct message, where only links work. */
export function alertMessage(
  core: Core,
  alert: AlertRow,
  dm: boolean,
  now = Math.floor(Date.now() / 1000),
): Message {
  const detail = detailOf(alert);
  const game = gameOf(core, alert.game_id);
  const resolved = alert.resolved_at !== null;
  if (alert.kind === SCHEDULE_KIND && !resolved) {
    const open = scheduleMessage(
      core,
      {
        teamId: alert.team_id,
        key: detail.key ?? "",
        ref: alertRef(alert.id),
      },
      dm,
      now,
    );
    if (open) return open;
  }
  const done = resolved ? detail.done : undefined;
  const short =
    game && !resolved ? shortGame(core, alert.kind, game, now) : null;
  const lines = [
    ...(done?.lines ?? short?.lines(detail.lines) ?? detail.lines),
  ];
  const claimant = alert.claimed_by
    ? (people(core.storage.sql).get(alert.claimed_by)?.name ?? "A Captain")
    : null;
  if (alert.claimed_by && !resolved) {
    const ca = currentCa(core, alert.team_id).find(
      (c) => c.personId === alert.claimed_by,
    );
    lines.push(
      `${isOnIt(`${escapeMarkdown(claimant ?? "A Captain")}${ca ? ` ${rankTag(ca.rank)}` : ""}`)}, ${timeOf(core, alert.claimed_at as number)}`,
    );
  }
  if (resolved && !done)
    lines.push(
      `${claimant ? `${escapeMarkdown(claimant)} took care of it` : "Settled"} ${timeOf(core, alert.resolved_at as number)}`,
    );
  const plainly = (title: string) =>
    /(?: ·|,) vs /.test(title)
      ? title.replace(/(?: ·|,) vs /, " vs ")
      : title.replace(/(?: ·|,) /, ": ");
  const title = done
    ? alertTitle(
        alert.kind,
        plainly(done.title),
        true,
        alert.kind !== SCHEDULE_KIND,
      )
    : alertTitle(alert.kind, short?.title ?? plainly(detail.title), resolved);
  const ref = alertRef(alert.id);
  const asker =
    alert.kind === "access-request" ? askerDiscordId(core, detail) : null;
  const buttons: MessageRows[number]["components"] =
    asker && !resolved
      ? [
          {
            type: 2,
            style: 5,
            label: "Open in Discord",
            url: `https://discord.com/users/${asker}`,
          },
        ]
      : alert.kind === SCHEDULE_KIND
        ? scheduleRows(
            core.storage.sql,
            detail.key ?? "",
            ref,
            dm,
            game?.id,
            now,
          )
        : DISCIPLINE_KINDS.includes(alert.kind)
          ? disciplineRows(
              resolved ? "" : (detail.key ?? ""),
              ref,
              dm,
              detail.seen,
            )
          : alert.kind === "cant-post" && game && !resolved
            ? [
                {
                  type: 2,
                  style: 2,
                  label: "Try again",
                  custom_id: `tm:alert:${ref}:retry`,
                },
                {
                  type: 2,
                  style: 5,
                  label: ACTIONS.rally[0],
                  url: webUrl(`/apps/gameday/${game.id}`),
                },
              ]
            : alert.kind === "sheet-differs" && game && !resolved
              ? [
                  ...(dm
                    ? []
                    : [
                        {
                          type: 2 as const,
                          style: 1 as const,
                          label: "Use sheet",
                          custom_id: `tm:alert:${ref}:use-sheet`,
                        },
                        {
                          type: 2 as const,
                          style: 2 as const,
                          label: KEEP_OURS,
                          custom_id: `tm:alert:${ref}:keep-mine`,
                        },
                      ]),
                  {
                    type: 2,
                    style: 5,
                    label: ACTIONS.rally[0],
                    url: webUrl(`/apps/gameday/${game.id}`),
                  },
                ]
              : game && !resolved && LATE_KINDS.includes(alert.kind)
                ? lateButtons(core, alert, game.id, ref, dm)
                : game && GAME_KINDS.includes(alert.kind) && !dm
                  ? [
                      ...(SHORT_KINDS.includes(alert.kind) && !resolved
                        ? [
                            plain("Find sub", `tm:alert:${ref}:find-sub`),
                            plain("Remind them", `tm:alert:${ref}:nudge`),
                          ]
                        : []),
                      plain(ACTIONS.manage[0], `tm:alert:${ref}:manage`),
                      ...(alert.kind === "eligibility" && !resolved
                        ? [
                            {
                              type: 2 as const,
                              style: 5 as const,
                              label: ACTIONS.rally[0],
                              url: webUrl(`/apps/gameday/${game.id}`),
                            },
                            plain(DISC_RULE, `tm:alert:${ref}:rules`),
                          ]
                        : []),
                    ]
                  : game && GAME_KINDS.includes(alert.kind) && dm
                    ? [
                        withoutEmoji({
                          type: 2,
                          style: 2,
                          label: "I’m on it",
                          custom_id: `tm:alert:${ref}:manage`,
                        }),
                        {
                          type: 2,
                          style: 5,
                          label: ACTIONS.rally[0],
                          url: webUrl(`/apps/gameday/${game.id}`),
                        },
                      ]
                    : [
                        {
                          type: 2,
                          style: 5,
                          label: ACTIONS.rally[0],
                          url: webUrl(
                            game ? `/apps/gameday/${game.id}` : "/apps/gameday",
                          ),
                        },
                      ];
  // The roster and forfeit alerts carry Game Day and the rule they cite; no dashboard link.
  const head = headline(title);
  const message = sheet({
    say: head.say,
    groups: [{ facts: [...head.under, ...lines] }],
    picks: rowsOfFour([
      {
        type: 1,
        components:
          alert.kind === "roster-size" || alert.kind === "forfeits"
            ? [
                {
                  type: 2,
                  style: 5,
                  label: ACTIONS.rally[0],
                  url: webUrl("/apps/gameday"),
                },
                ...(dm || resolved
                  ? []
                  : [
                      {
                        type: 2 as const,
                        style: 2 as const,
                        label: DISC_RULE,
                        custom_id: `tm:alert:${ref}:rules`,
                      },
                    ]),
              ]
            : buttons,
      },
    ]),
  });
  if (!alert.mention || dm || resolved) return message;
  const users = mentionedCa(core, alert).map((c) => `<@${c.discordId}>`);
  if (!users.length) return message;
  return {
    ...message,
    components: [
      { type: 10, content: users.join(" ") },
      ...(message.components ?? []),
    ] as Message["components"],
  };
}

const alertIdOf = (post: Post) => post.id.slice("ca:".length);

/** How an alert arrives. */
const alertRing = (kind: AlertKind): NoticeRing & PostRing =>
  kind === "late-out"
    ? "captain.dropout"
    : kind === "late-in"
      ? "captain.solved"
      : "captain.trouble";

const alertPost: PostKind = {
  ring(core, post) {
    const kind = findAlert(core, alertIdOf(post))?.kind;
    return kind ? alertRing(kind) : "captain.trouble";
  },
  startsAt(core, post) {
    const id = findAlert(core, alertIdOf(post))?.game_id;
    return id ? gameOf(core, id)?.starts_at : undefined;
  },
  render(core, post) {
    const alert = findAlert(core, alertIdOf(post));
    return alert ? alertMessage(core, alert, false) : null;
  },
  phase(core, post) {
    const alert = findAlert(core, alertIdOf(post));
    return alert
      ? fnv(
          `${alert.detail}|${alert.claimed_by ?? ""}|${alert.resolved_at ?? ""}`,
        )
      : "gone";
  },
  edges: () => [],
  mentions(core, post): AllowedMentions {
    const alert = findAlert(core, alertIdOf(post));
    if (!alert?.mention) return { parse: [] };
    return {
      parse: [],
      users: mentionedCa(core, alert).map((c) => c.discordId),
    };
  },
};

/** The game's ticket for the thread; as a direct message it names the club and leads to Rally. */
function statusMessage(core: Core, gameId: string, dm = false): Message | null {
  const game = gameOf(core, gameId);
  if (!game) return null;
  const rally = press(
    "rally",
    webUrl(`/apps/gameday/${encodeURIComponent(game.id)}`),
  );
  const cancelled = game.status === "cancelled";
  if (cancelled || game.status === "postponed")
    return sentence({
      ...(cancelled && { mark: "game_cancelled" as const }),
      say: `${escapeMarkdown(game.team_name)}: ${dayClock(game.starts_at, game.time_zone)} ${escapeMarkdown(versus(game))} is ${cancelled ? "cancelled" : "postponed"}`,
      buttons: [rally],
    });
  return benchMessage(core, game, {
    club: dm ? game.team_name : undefined,
    rally:
      dm || parseTeamId(`tm:game:${game.id}:manage`)?.subject !== game.id
        ? rally
        : undefined,
  });
}

const statusGame = (postId: string) =>
  postId.slice("ca:".length, -":status".length);
const playedOut = (game?: CardGame) =>
  game?.status === "final" || game?.status === "forfeit";
const statusPost: PostKind = {
  ring: "captain.today",
  startsAt: (core, post) => gameOf(core, statusGame(post.id))?.starts_at,
  // A game that was played keeps the words it had at puck drop.
  render(core, post) {
    const id = statusGame(post.id);
    return playedOut(gameOf(core, id)) ? null : statusMessage(core, id);
  },
  phase(core, post) {
    const game = gameOf(core, statusGame(post.id));
    if (!game) return "gone";
    return playedOut(game)
      ? "kept"
      : fnv(JSON.stringify(statusMessage(core, game.id)));
  },
  edges(core, post) {
    const game = gameOf(core, statusGame(post.id));
    return game && game.starts_at * 1000 > Date.now()
      ? [game.starts_at * 1000]
      : [];
  },
};

/** The last post in a Captains thread that moved: a link to the new one. The id is `camoved:<team>:<new thread>`. */
const movedPost: PostKind = {
  ring: "captain.jobs",
  render(core, post) {
    const guild = core.storage.kv.get<string>("guild-id");
    if (!guild) return null;
    const thread = post.id.slice(post.id.lastIndexOf(":") + 1);
    const team = core.storage.sql
      .exec<{ name: string }>(
        "SELECT name FROM teams WHERE id = ?",
        post.id.split(":")[1] ?? "",
      )
      .toArray()[0]?.name;
    return sentence({
      say: `${team ? `${escapeMarkdown(team)}: ` : ""}${CA_MOVED} <#${thread}> now`,
      more: rowsOfFour([
        {
          type: 1,
          components: [
            {
              type: 2,
              style: 5,
              label: OPEN_THREAD,
              url: `https://discord.com/channels/${guild}/${thread}`,
            },
          ],
        },
      ]),
    });
  },
  phase: () => "moved",
  edges: () => [],
  mentions: (): AllowedMentions => ({ parse: [] }),
};

export const ALERT_POSTS = {
  [ALERT_POST]: alertPost,
  [STATUS_POST]: statusPost,
  [MOVED_POST]: movedPost,
};

// ---- Detection of the alerts whose triggers exist today ----

type Upcoming = CardGame & {
  card_message: string | null;
  moved_at: number | null;
  previous_starts_at: number | null;
};
const upcoming = (core: Core, now: number) =>
  core.storage.sql
    .exec<Upcoming>(
      `SELECT games.*, teams.name AS team_name, teams.logo_emoji_id, teams.logo_emoji_name,
         (SELECT message_id FROM posts WHERE posts.id = 'game:' || games.id || ':card') AS card_message
       FROM games JOIN teams ON teams.id = games.team_id
       WHERE teams.archived_at IS NULL AND games.archived_at IS NULL
         AND (games.starts_at > ? OR games.status IN ('cancelled', 'postponed') AND games.ends_at > ?)`,
      now,
      now,
    )
    .toArray();

const clock = (seconds: number) => `<t:${seconds}:R>`;
/** When something was done, in the server's own zone. */
const timeOf = (core: Core, seconds: number) =>
  clockWords(seconds, quietTimes(core)?.timeZone);

/** The new time and the old one, the old day only when it was another. */
function movedLines(game: CardGame, now: number) {
  const { starts_at, previous_starts_at: was, time_zone: zone } = game;
  const full = (at: number) => dayAndTime(at, now, zone, "context");
  if (!was) return [`Now ${full(starts_at)}`];
  const sameDay = daysAway(was, starts_at, zone) === 0;
  return [
    `Now ${full(starts_at)}`,
    `Was ${sameDay ? timeOfDay(was, zone, "context") : full(was)}`,
  ];
}

/**
 * Raises and clears the alerts whose triggers exist: a goalie out, too few In, a moved or
 * cancelled game, a card that cannot post. Each is judged from the stored state, so a repeat
 * run raises nothing new and a cause that is gone is cleared.
 */
export function detectAlerts(core: Core, now: number) {
  if (!quietTimes(core)) return;
  const sql = core.storage.sql;
  const present = new Set<string>();
  const mark = (kind: AlertKind, game: CardGame) =>
    present.add(`${kind}|${game.team_id}|${game.id}`);
  const lateNow = new Set<string>();
  for (const game of upcoming(core, now)) {
    const live = game.status === "scheduled" && game.starts_at > now;
    const published = game.card_message !== null;
    const away = game.starts_at - now;
    const base = { teamId: game.team_id, gameId: game.id, now } as const;
    const vs = escapeMarkdown(versus(game));
    if (live && published && away <= 72 * HOUR) {
      const goalie = goalieOut(core, game);
      if (goalie) {
        mark("goalie-out", game);
        raiseAlert(core, {
          ...base,
          kind: "goalie-out",
          about: [goalie.personId],
          mention: true,
          title: `Goalie out, ${vs}`,
          lines: [
            `${textEmoji("goalie_start")} ${goalie.number ? `${jerseyEmoji(goalie.number)} ` : ""}${escapeMarkdown(goalie.name)} dropped out, ${timeOf(core, goalie.at)}`,
          ],
        });
      }
    }
    const short = live && published ? belowStart(core, game, now) : null;
    if (short) {
      mark("below-start", game);
      raiseAlert(core, {
        ...base,
        kind: "below-start",
        mention: true,
        title: `${BELOW_MINIMUM}, ${vs}`,
        lines: [
          `${textEmoji("answer_in")} In ${short.count}, need ${short.minimum}, ${clock(game.starts_at)}`,
          ...(short.source ? [`${textEmoji("rules")} ${short.source}`] : []),
        ],
      });
    }
    if (live && published && away <= 48 * HOUR && !short) {
      const need = gameSettings(sql, game.team_id).min_dressed;
      const inCount = answerCounts(sql, game.id).in;
      if (inCount < need) {
        mark("below-min", game);
        raiseAlert(core, {
          ...base,
          kind: "below-min",
          mention: true,
          title: `Below ${need} players, ${vs}`,
          lines: [
            `${textEmoji("answer_in")} In ${inCount}, need ${need}, ${clock(game.starts_at)}`,
            ...placeLines(sql, game),
          ],
        });
      }
    }
    let movedId: string | undefined;
    if (live && published && game.moved_at && now - game.moved_at < DAY) {
      movedId = raiseAlert(core, {
        ...base,
        kind: "moved",
        key: String(game.moved_at),
        mention: true,
        title: `${textEmoji("game_moved")} Moved, ${vs}`,
        lines: [...movedLines(game, now), ...placeLines(sql, game)],
      }).id;
    }
    // A move that was superseded, or a game called off, leaves no open Moved alert with a stale time.
    for (const old of sql
      .exec<{ id: string }>(
        "SELECT id FROM ca_alerts WHERE kind = 'moved' AND game_id = ? AND resolved_at IS NULL",
        game.id,
      )
      .toArray())
      if (old.id !== movedId && (!live || movedId))
        resolveAlert(core, old.id, now);

    if (CALLED_OFF.includes(game.status) && published) {
      mark("cancelled", game);
      raiseAlert(core, {
        ...base,
        kind: "cancelled",
        mention: true,
        title: `${calledOffStatus(game)}, ${vs}`,
        lines: [
          `Was ${dayAndTime(game.starts_at, now, game.time_zone, "context")}`,
        ],
      });
    }
    if (live) lineupEligibilityAlerts(core, game, base, now);
    const roster =
      live && published && gameSeasonStarted(sql, game.id)
        ? readRoster(sql, game.id)
        : null;
    if (roster) lateAlerts(core, game, roster, base, lateNow, present);
    const failed = sql
      .exec<{ n: number }>(
        "SELECT COUNT(*) AS n FROM posts WHERE id = ? AND active = 0 AND (last_error LIKE 'Discord denied%' OR last_error LIKE 'Discord channel not found%')",
        cardPostId(game.id),
      )
      .one().n;
    if (failed && live) {
      mark("cant-post", game);
      const channel = sql
        .exec<{ channel_id: string | null }>(
          "SELECT channel_id FROM teams WHERE id = ?",
          game.team_id,
        )
        .toArray()[0]?.channel_id;
      raiseAlert(core, {
        ...base,
        kind: "cant-post",
        mention: true,
        title: `Could not post, ${vs}`,
        lines: [
          `The Who’s in card could not be posted in ${channel ? `<#${channel}>` : "the team channel"}`,
        ],
      });
    }
  }
  // A late change nobody has to deal with any more clears from the state of its own place: a late out
  // whose place now holds a player reads as filled; kept off, answered again or a game called off just clears.
  for (const alert of sql
    .exec<AlertRow>(
      "SELECT * FROM ca_alerts WHERE resolved_at IS NULL AND kind IN ('late-out', 'late-in')",
    )
    .toArray()) {
    const detail = detailOf(alert);
    if (
      !detail.key ||
      lateNow.has(`${alert.kind}|${alert.game_id}|${detail.key}`)
    )
      continue;
    const roster =
      alert.kind === "late-out" && detail.slot && alert.game_id
        ? readRoster(sql, alert.game_id)
        : null;
    resolveAlert(
      core,
      alert.id,
      now,
      roster && detail.slot
        ? filledDone(core, alert, roster, detail.slot, roster.updatedBy, now)
        : undefined,
    );
  }
  for (const alert of sql
    .exec<AlertRow>(
      `SELECT * FROM ca_alerts WHERE resolved_at IS NULL AND kind IN (${STATE_KINDS.map(() => "?").join(",")})`,
      ...STATE_KINDS,
    )
    .toArray())
    if (!present.has(`${alert.kind}|${alert.team_id}|${alert.game_id}`))
      resolveAlert(core, alert.id, now);
  // An access request ends when its cause does: the member holds a role of the team.
  for (const alert of sql
    .exec<AlertRow>(
      "SELECT * FROM ca_alerts WHERE resolved_at IS NULL AND kind = 'access-request'",
    )
    .toArray()) {
    const personId = detailOf(alert).key ?? "";
    if (!noAccessTeams(sql, personId).some((t) => t.team.id === alert.team_id))
      resolveAlert(core, alert.id, now);
  }
}

// ---- Eligibility alerts (T46c) ----

const ELIGIBILITY_TITLE: Partial<Record<IssueKind, string>> = {
  suspended: SUSPENDED_IN_LINEUP,
};

/** The game's `below-start` state, when eligible players who are In are fewer than the league's minimum (the Game Day banner reads the same function). */
const belowStart = (core: Core, game: CardGame, now: number) =>
  openEligibility(core.storage.sql, game, now).belowStart;

/**
 * One alert per hard issue of a published lineup within 72 h (design 18.7, rule 7), keyed by the issue and the player,
 * cleared when the issue goes. Judged from stored state, so a repeat run and a restart raise nothing twice.
 */
function lineupEligibilityAlerts(
  core: Core,
  game: CardGame,
  base: { teamId: string; gameId: string; now: number },
  now: number,
) {
  const sql = core.storage.sql;
  const current = new Set<string>();
  {
    const named = people(sql);
    for (const issue of openEligibility(sql, game, now).lineup) {
      if (!issue.personId) continue;
      const key = lineupAlertKey(issue.kind, issue.personId);
      current.add(key);
      const name = escapeMarkdown(named.get(issue.personId)?.name ?? "Player");
      raiseAlert(core, {
        ...base,
        kind: "eligibility",
        key,
        about: [issue.personId],
        mention: true,
        title: `${ELIGIBILITY_TITLE[issue.kind] ?? INELIGIBLE_IN_LINEUP}, ${name}`,
        lines: [
          `${textEmoji(ISSUE_EMOJI[issue.kind] ?? "warning")} ${issueWords(issue, name) ?? name}`,
          `${escapeMarkdown(versus(game))}, <t:${game.starts_at}:R>`,
        ],
      });
    }
  }
  for (const alert of sql
    .exec<AlertRow>(
      "SELECT * FROM ca_alerts WHERE kind = 'eligibility' AND game_id = ? AND resolved_at IS NULL",
      game.id,
    )
    .toArray()) {
    const key = detailOf(alert).key ?? "";
    if (key.startsWith(LINEUP_KEY) && !current.has(key))
      resolveAlert(core, alert.id, now);
  }
}

/** A suspended player now counted as having played: the Captains hear of it once, with the recount that found it. `suspension-refresh.ts` registers it. */
export function playedWhileSuspended(
  sql: Pick<SqlStorage, "exec">,
  change: SuspensionChange,
) {
  const { served, gameId } = change;
  if (
    change.kind !== "served" ||
    !gameId ||
    served?.after !== "not-served" ||
    served.before === "not-served"
  )
    return;
  const game = sql
    .exec<CardGame>(`${GAME_SQL} WHERE games.id = ?`, gameId)
    .toArray()[0];
  if (!game || game.status === "forfeit") return;
  const personId = change.suspension.person_id;
  const name = escapeMarkdown(playerName(sql, personId));
  const teamName = sql
    .exec<{ name: string }>("SELECT name FROM teams WHERE id = ?", game.team_id)
    .toArray()[0]?.name;
  const { id, games, open_ended } = change.suspension;
  const left =
    games === null || open_ended === 1 ? 0 : games - servedCount(sql, id);
  raiseAlert(
    { storage: { sql } },
    {
      kind: "eligibility",
      teamId: game.team_id,
      gameId: game.id,
      key: `played:${personId}`,
      about: [personId],
      mention: true,
      title: suspTeamLead(
        teamName && escapeMarkdown(teamName),
        suspPlayed(
          name,
          weekdayOf(gameDateTime(game.starts_at, game.time_zone)),
        ),
      ),
      lines: [
        fact("game_forfeit", "", SUSP_MAY_LOSE),
        ...(left > 0
          ? [
              fact(
                "susp_active",
                SUSP_LEFT,
                `${left} ${left === 1 ? "game" : "games"}`,
              ),
            ]
          : []),
      ],
      now: Math.floor(Date.now() / 1000),
    },
  );
}

/** The Discord id of the member an access-request alert is about (its key is their person id). */
function askerDiscordId(core: Core, detail: Detail): string | null {
  const row = core.storage.sql
    .exec<{ discord_id: string }>(
      "SELECT discord_id FROM profiles WHERE person_id = ? LIMIT 1",
      detail.key ?? "",
    )
    .toArray()[0];
  return row?.discord_id ?? null;
}

/**
 * The late alerts of one published game (design 8.6). Each Move In names one player, and no player is
 * offered on two alerts at once; an offer still good stays, so the message does not change under a Captain.
 * A goal left open raises Goalie out instead, never both.
 */
function lateAlerts(
  core: Core,
  game: CardGame,
  roster: Roster,
  base: { teamId: string; gameId: string; now: number },
  lateNow: Set<string>,
  present: Set<string>,
) {
  const sql = core.storage.sql;
  const mark = markPerson(core, game.team_id);
  const vs = vsShort(game);
  const goalieRaised = present.has(`goalie-out|${game.team_id}|${game.id}`);
  const open = new Map(
    sql
      .exec<AlertRow>(
        "SELECT * FROM ca_alerts WHERE game_id = ? AND resolved_at IS NULL AND kind IN ('late-out', 'late-in')",
        game.id,
      )
      .toArray()
      .map((row) => [`${row.kind}|${detailOf(row).key}`, detailOf(row)]),
  );
  const changes = lateOccurrences(sql, roster).occurrences.filter(
    ({ late }) =>
      !(
        late.kind === "late-out" &&
        goalieRaised &&
        slotPosition(late.slot) === "G"
      ),
  );
  const taken = new Set<string>();
  const offers = new Map<string, Suggest>();
  const offer = (key: string, slot: string, personId: string) => {
    taken.add(personId);
    offers.set(key, { slot, personId, revision: roster.revision });
  };
  for (const { late, key } of changes) {
    const kept = open.get(`${late.kind}|${key}`)?.suggest;
    if (
      late.kind === "late-out" &&
      kept?.slot === late.slot &&
      !taken.has(kept.personId) &&
      fillCandidates(sql, roster, late.slot).some(
        (c) => c.personId === kept.personId,
      )
    )
      offer(key, late.slot, kept.personId);
  }
  // A player who left and answered In again is offered the place they left, if it is still open.
  for (const { late, key } of changes) {
    const left = roster.slots.find(
      (s) => !s.personId && onIce(s.slot) && s.vacatedBy === late.personId,
    );
    if (late.kind === "late-in" && left && !taken.has(late.personId))
      offer(key, left.slot, late.personId);
  }
  for (const { late, key } of changes) {
    if (late.kind !== "late-out" || offers.has(key)) continue;
    const fit = fillFor(sql, roster, late.slot, taken);
    if (fit) offer(key, late.slot, fit.personId);
  }
  for (const { late, key, at } of changes) {
    lateNow.add(`${late.kind}|${game.id}|${key}`);
    const suggest = offers.get(key);
    const fill = suggest ? fillRows(roster, mark, suggest) : [];
    if (late.kind === "late-out")
      raiseAlert(core, {
        ...base,
        kind: "late-out",
        key,
        about: [late.personId],
        slot: late.slot,
        ...(suggest ? { suggest } : {}),
        mention: true,
        title: `Late out, ${vs}`,
        lines: [
          `${textEmoji("answer_out")} ${mark(late.personId)}`,
          `Dropped out${at ? `, ${timeOf(core, at)}` : ""}`,
          ...fill,
        ],
      });
    else
      raiseAlert(core, {
        ...base,
        kind: "late-in",
        key,
        about: [late.personId],
        slot: late.slot,
        ...(suggest ? { suggest } : {}),
        mention: false,
        title: `Late in, ${vs}`,
        lines: [
          mark(late.personId),
          `${textEmoji("lineup_published")} Lineup out ${timeOf(core, roster.publishedAt as number)}`,
          ...(at
            ? [`${textEmoji("answer_in")} Answered ${timeOf(core, at)}`]
            : []),
          ...fill,
        ],
      });
  }
}

/** The last In goalie going Out: a Goalie on this team who was In, is now Out, with none In. */
function goalieOut(
  core: Core,
  game: CardGame,
): { personId: string; name: string; number: string; at: number } | undefined {
  const dropped = lastGoalieOut(core.storage.sql, game);
  if (!dropped) return undefined;
  const person = people(core.storage.sql, game.team_id).get(dropped.person_id);
  return {
    personId: dropped.person_id,
    name: person?.name ?? "Goalie",
    number: person?.number ?? "",
    at: dropped.set_at,
  };
}

// ---- The Captains thread and the direct-message fallback ----

type TeamRoute = {
  id: string;
  name: string;
  channel_id: string | null;
};
type RouteState = {
  note: "permission" | "channel";
  at: number;
  /** The places tried, so a changed Captains channel is tried at once. */
  for?: string;
};
const stateKey = (teamId: string) => `ca-thread-state:${teamId}`;
/** A thread move, kept until it is done so a restart carries on from `step`; `asked` is when the new thread was last requested, by the attempt holding `token`. */
type Move = {
  from: string | null;
  to: string;
  old: string | null;
  thread?: string;
  step: "create" | "members" | "switch" | "notice";
  asked?: number;
  token?: string;
  /** Who has been added to the new thread so far. */
  members?: string[];
  /** Who was in the old thread when the team switched. */
  oldMembers?: string[];
  /** A Discord failure while moving: the old thread is used until the wait ends. */
  retry?: FailState;
};
const moveKey = (teamId: string) => `ca-move:${teamId}`;
/** A thread the team left: for a week, anyone who loses Captain or Alternate is removed from it too. */
type OldThread = {
  thread: string;
  members: string[];
  until: number;
  /** A Discord failure: tried again when the wait ends. */
  retry?: FailState;
};
const oldKey = (teamId: string, thread: string) => `ca-old:${teamId}:${thread}`;
/** A thread no team uses any more (its place went, or its team was deleted): everyone in it is removed, whatever team it was, for up to a week. */
type GoneThread = OldThread;
const goneKey = (thread: string) => `ca-gone:${thread}`;
const markGone = (
  storage: Pick<DurableObjectStorage, "kv">,
  thread: string,
  members: string[],
  now: number,
) => {
  if (members.length)
    storage.kv.put<GoneThread>(goneKey(thread), {
      thread,
      members,
      until: now + 7 * DAY,
    });
};
/** A thread made by an attempt that lost the race: used by the next move to the same place, else left empty to archive. */
type Spare = { thread: string; parent: string; at: number };
const spareKey = (teamId: string) => `ca-spare:${teamId}`;
/** The parent channel of the team's thread as last seen. */
const parentKey = (teamId: string) => `ca-parent:${teamId}`;
/** A parent that failed its check or refused a thread: left alone for an hour. */
const skipKey = (teamId: string, parent: string) =>
  `ca-skip:${teamId}:${parent}`;
/** A thread request still in flight this long is not asked for again. */
const ASK_WINDOW = 120;
const dmKey = (subject: string) => `ca-dm:${subject}`;
const retryKey = (postId: string) => `ca-retry:${postId}`;
/** A person who could not be added to a team's thread: tried this many times, an hour apart, then left to DMs until their role changes. */
const ADD_TRIES = 3;
type AddState = { n: number; at: number };
const addKey = (teamId: string, user: string) => `ca-add:${teamId}:${user}`;
const addWaiting = (core: Core, teamId: string, user: string, now: number) => {
  const state = core.storage.kv.get<AddState>(addKey(teamId, user));
  return !!state && (state.n >= ADD_TRIES || now - state.at < RECHECK);
};
/** A team whose Discord calls failed is left alone for 1, 2, 4 ... minutes, at most an hour. */
type FailState = { n: number; at: number };
const failKey = (teamId: string) => `ca-fail:${teamId}`;
const backoffEnd = (state: FailState | undefined) =>
  state ? state.at + Math.min(HOUR, 60 * 2 ** (state.n - 1)) : 0;
const failUntil = (core: Core, teamId: string) =>
  backoffEnd(core.storage.kv.get<FailState>(failKey(teamId)));

/** A team that is gone keeps no thread, no move and no retry state, so nothing wakes for it again; everyone is taken out of its threads. */
export function forgetTeamThreads(
  storage: Pick<DurableObjectStorage, "kv" | "sql">,
  teamId: string,
) {
  const now = Math.floor(Date.now() / 1000);
  const thread = storage.sql
    .exec<{ thread_id: string }>(
      "SELECT thread_id FROM ca_threads WHERE team_id = ?",
      teamId,
    )
    .toArray()[0]?.thread_id;
  if (thread)
    markGone(
      storage,
      thread,
      storage.sql
        .exec<{ user_id: string }>(
          "SELECT user_id FROM ca_thread_members WHERE team_id = ? ORDER BY user_id",
          teamId,
        )
        .toArray()
        .map((row) => row.user_id),
      now,
    );
  const move = storage.kv.get<Move>(moveKey(teamId));
  if (move?.thread && move.thread !== thread)
    markGone(storage, move.thread, move.members ?? [], now);
  for (const [, old] of [
    ...storage.kv.list<OldThread>({ prefix: `ca-old:${teamId}:` }),
  ])
    markGone(storage, old.thread, old.members, now);
  storage.sql.exec("DELETE FROM ca_threads WHERE team_id = ?", teamId);
  forgetTeamSeats(storage.sql, teamId);
  storage.sql.exec("DELETE FROM ca_thread_members WHERE team_id = ?", teamId);
  for (const key of [
    moveKey(teamId),
    spareKey(teamId),
    parentKey(teamId),
    stateKey(teamId),
    failKey(teamId),
    `ca-check:${teamId}`,
  ])
    storage.kv.delete(key);
  for (const prefix of [
    `ca-skip:${teamId}:`,
    `ca-add:${teamId}:`,
    `ca-old:${teamId}:`,
  ])
    for (const [key] of storage.kv.list({ prefix })) storage.kv.delete(key);
}

const threadRow = (core: Core, teamId: string) =>
  core.storage.sql
    .exec<{ thread_id: string }>(
      "SELECT thread_id FROM ca_threads WHERE team_id = ?",
      teamId,
    )
    .toArray()[0]?.thread_id;

/** Why a team has no Captains thread, for the manager; undefined while a thread works or has not been needed. */
export const caThreadNote = (
  core: Core,
  teamId: string,
): RouteState["note"] | undefined =>
  threadRow(core, teamId)
    ? undefined
    : core.storage.kv.get<RouteState>(stateKey(teamId))?.note;

const confirmedTeam = (core: Core, teamId: string): TeamRoute | undefined => {
  const team = core.storage.sql
    .exec<{ id: string; name: string }>(
      "SELECT id, name FROM teams WHERE id = ? AND archived_at IS NULL",
      teamId,
    )
    .toArray()[0];
  return team && { ...team, channel_id: teamChannel(core, team.id) || null };
};

/** The open alerts and the status cards of a team go to a new thread: the old one is gone. Pending ones are posted again; sent ones are posted new; resolved alerts stay behind. */
function rehome(core: Core, teamId: string, thread: string) {
  core.storage.sql.exec(
    `UPDATE posts SET channel_id = ?, message_id = NULL, generation = generation + 1, revision = revision + 1,
       attempts = 0, next_attempt = 0, active = 1, last_error = NULL
     WHERE module = 'team' AND kind IN ('ca-alert', 'ca-status') AND (active = 1 OR last_error IS NOT NULL) AND (
       (kind = 'ca-alert' AND substr(id, 4) IN (SELECT id FROM ca_alerts WHERE team_id = ? AND resolved_at IS NULL))
       OR (kind = 'ca-status' AND substr(id, 4, length(id) - 10) IN (SELECT id FROM games WHERE team_id = ?)))`,
    thread,
    teamId,
    teamId,
  );
}

type ThreadInfo = {
  id: string;
  guild_id?: string;
  owner_id?: string;
  parent_id?: string;
  thread_metadata?: { archived?: boolean };
};

/** Where the team's thread may live, best first: the Captains channel, then the team's own channel. Channels of other servers and unchecked ones are never listed. */
const parentChoices = (core: Core, teamId: string) =>
  candidates(core, "team.captains", teamId).flatMap((place) =>
    "channelId" in place ? [place.channelId] : [],
  );

const freshSkip = (core: Core, teamId: string, parent: string, now: number) => {
  const skip = core.storage.kv.get<RouteState>(skipKey(teamId, parent));
  if (skip && now - skip.at >= RECHECK)
    core.storage.kv.delete(skipKey(teamId, parent));
  return skip && now - skip.at < RECHECK ? skip : undefined;
};

/** The places ahead of where the thread is now (all of them when it is somewhere else), less those that failed a check within the hour. */
const betterParents = (
  core: Core,
  teamId: string,
  now: number,
  current: string | undefined,
) => {
  const choices = parentChoices(core, teamId);
  const at = current ? choices.indexOf(current) : -1;
  return (at < 0 ? choices : choices.slice(0, at)).filter(
    (parent) => !freshSkip(core, teamId, parent, now),
  );
};

/** What stops the bot making private threads in a channel, or null when it can; a failure is remembered for an hour. */
async function checkParent(
  core: Core,
  teamId: string,
  parent: string,
  now: number,
): Promise<RouteState["note"] | null> {
  const { env, league } = core;
  if (!env || !league) return "channel";
  const guildId = league.guildId;
  let note: RouteState["note"] | null = null;
  try {
    const { channel, granted } = await botChannelPermissions(
      env,
      guildId,
      parent,
    );
    // A channel of another server gets no thread and no member, whatever is stored; only a text channel holds private threads.
    if (channel?.guild_id !== guildId || channel.type !== 0) note = "channel";
    else if (!hasThreadPermissions(granted)) note = "permission";
  } catch (error) {
    if (
      !(
        error instanceof DiscordError &&
        (error.status === 403 || error.status === 404)
      )
    )
      throw error;
    note = "channel";
  }
  if (note)
    core.storage.kv.put<RouteState>(skipKey(teamId, parent), { note, at: now });
  return note;
}

/** The thread is gone or is not the bot's: its rows go, and a move in progress has nothing to leave a note in. */
function forgetThread(core: Core, teamId: string) {
  const sql = core.storage.sql;
  sql.exec("DELETE FROM ca_threads WHERE team_id = ?", teamId);
  sql.exec("DELETE FROM ca_thread_members WHERE team_id = ?", teamId);
  const move = core.storage.kv.get<Move>(moveKey(teamId));
  if (move?.old)
    core.storage.kv.put<Move>(moveKey(teamId), { ...move, old: null });
}

/**
 * The team's Captains thread, or null when the DM fallback applies. It lives in the first place
 * that works: the server's Captains channel, else the team's own channel, else there is none and
 * DMs carry the work. A thread elsewhere than the best place is moved (see `resumeMove`). Only the
 * stored thread id is ever used, and only while the bot is the thread's owner: a thread that
 * merely has the right name, or that someone else made, is never adopted. A missing permission is
 * remembered, so it is looked at again after an hour or on Check again, never in a loop.
 */
async function ensureThread(
  core: Core,
  team: TeamRoute,
  now: number,
): Promise<string | null> {
  const { env, league } = core;
  if (!env || !league) return null;
  const token = env.DISCORD_BOT_TOKEN;
  const choices = parentChoices(core, team.id);
  const stored = core.storage.kv.get<Move>(moveKey(team.id));
  // A thread not yet made for a place that is no longer usable is not made.
  if (stored?.step === "create" && !choices.includes(stored.to))
    core.storage.kv.delete(moveKey(team.id));
  if (!core.storage.kv.get(moveKey(team.id)) && !choices.length) {
    const left = threadRow(core, team.id);
    if (left) retireThread(core, team.id, left, now);
    return null;
  }
  const existing = threadRow(core, team.id);
  let info: ThreadInfo | null | undefined;
  if (existing) {
    try {
      info = await discordRequest<ThreadInfo>(
        "GET",
        `/channels/${existing}`,
        undefined,
        token,
      );
      if (
        info?.owner_id !== env.DISCORD_APPLICATION_ID ||
        info.guild_id !== league.guildId
      ) {
        forgetThread(core, team.id);
        info = null;
      }
    } catch (error) {
      if (
        !(error instanceof DiscordError) ||
        (error.status !== 404 && error.status !== 403)
      )
        throw error;
      forgetThread(core, team.id);
    }
  }
  const move = core.storage.kv.get<Move>(moveKey(team.id));
  if (move) return resumeMove(core, team, move, now);
  if (existing && info) {
    // A thread on Discord always has a parent; one reported without is left where it is.
    const parent = info.parent_id ?? choices[0] ?? "";
    core.storage.kv.put(parentKey(team.id), parent);
    for (const to of betterParents(core, team.id, now, parent))
      if (!(await checkParent(core, team.id, to, now)))
        return startMove(
          core,
          team,
          { from: parent, to, old: existing, step: "create" },
          now,
        );
    if (info.thread_metadata?.archived)
      await discordRequest(
        "PATCH",
        `/channels/${existing}`,
        { archived: false },
        token,
      );
    return existing;
  }
  const signature = choices.join();
  const state = core.storage.kv.get<RouteState>(stateKey(team.id));
  if (
    state &&
    now - state.at < RECHECK &&
    (state.for === undefined || state.for === signature)
  )
    return null;
  let first: RouteState["note"] | undefined;
  for (const to of choices) {
    const skipped = freshSkip(core, team.id, to, now);
    const note = skipped?.note ?? (await checkParent(core, team.id, to, now));
    if (!note)
      return startMove(
        core,
        team,
        { from: null, to, old: null, step: "create" },
        now,
      );
    first ??= note;
  }
  if (first)
    core.storage.kv.put<RouteState>(stateKey(team.id), {
      note: first,
      at: now,
      for: signature,
    });
  return null;
}

/** Begins a move unless another tick got there first: the thread row and the record are read again after the checks' waits. */
function startMove(core: Core, team: TeamRoute, move: Move, now: number) {
  const current = core.storage.kv.get<Move>(moveKey(team.id));
  if (current) return resumeMove(core, team, current, now);
  const placed = threadRow(core, team.id) ?? null;
  if (placed !== move.old) return Promise.resolve(placed);
  core.storage.kv.put(moveKey(team.id), move);
  return resumeMove(core, team, move, now);
}

/** Thrown while another attempt is still asking Discord for the new thread. */
const BEING_MADE = "The Captains thread is being made";

/**
 * Carries a move through its steps, each saved in `ca-move:<team>` when it is done:
 * create the new thread; add the Captains and Alternates to it; switch the team to it (the open
 * alerts and the status cards are posted again there, once); leave a "Moved" post in the old one,
 * whose members are then kept to the team's Captains and Alternates for a week.
 * A crash continues from the saved step. The new thread's request is stamped with the time and a
 * token, so a second tick waits instead of making another, and a thread made by an attempt that
 * lost the race is set aside, never used. A place that refuses the thread is skipped and the next
 * one tried at once; any other failure keeps the team on its old thread until a growing wait ends.
 */
async function resumeMove(
  core: Core,
  team: TeamRoute,
  start: Move,
  now: number,
): Promise<string | null> {
  const token = core.env?.DISCORD_BOT_TOKEN;
  const kv = core.storage.kv;
  const sql = core.storage.sql;
  const key = moveKey(team.id);
  let move = start;
  const save = (next: Move) => {
    move = next;
    kv.put(key, next);
  };
  // Another attempt may have taken the move over while this one waited on Discord.
  const ours = () => {
    const stored = kv.get<Move>(key);
    return (
      !!stored && stored.token === move.token && stored.thread === move.thread
    );
  };
  const current = () => threadRow(core, team.id) ?? null;
  if (move.retry && backoffEnd(move.retry) > now) return current();
  try {
    if (move.step === "create") {
      const asked = Date.now() / 1000;
      if (move.asked !== undefined && asked - move.asked < ASK_WINDOW)
        throw new Error(BEING_MADE);
      save({ ...move, asked, token: crypto.randomUUID() });
      const spare = kv.get<Spare>(spareKey(team.id));
      let id: string | undefined;
      if (spare?.parent === move.to && now - spare.at < DAY) {
        kv.delete(spareKey(team.id));
        id = spare.thread;
      } else
        try {
          id = (
            await discordRequest<{ id: string }>(
              "POST",
              `/channels/${move.to}/threads`,
              {
                name: `${team.name} C/A`.slice(0, 100),
                type: 12,
                invitable: false,
                auto_archive_duration: 10080,
              },
              token,
            )
          )?.id;
        } catch (error) {
          if (
            !(
              error instanceof DiscordError &&
              [400, 403, 404].includes(error.status)
            )
          )
            throw error;
          if (!ours()) return current();
          // This place cannot hold the thread: it is skipped for the hour and the next one is tried now.
          kv.delete(key);
          kv.put<RouteState>(skipKey(team.id, move.to), {
            note: error.status === 403 ? "permission" : "channel",
            at: now,
          });
          return ensureThread(core, team, now);
        }
      if (!id) throw new Error("Discord returned no thread");
      if (!ours()) {
        // A team deleted meanwhile keeps nothing.
        if (!confirmedTeam(core, team.id)) return null;
        kv.put<Spare>(spareKey(team.id), {
          thread: id,
          parent: move.to,
          at: now,
        });
        return current();
      }
      const thread = id;
      core.storage.transactionSync(() => {
        // Each person is asked again in the new place.
        for (const [k] of kv.list({ prefix: `ca-add:${team.id}:` }))
          kv.delete(k);
        save({
          ...move,
          thread,
          step: "members",
          members: [],
          asked: undefined,
          token: undefined,
          retry: undefined,
        });
      });
    }
    if (move.step === "members") {
      // A place that went before the switch gets no thread: whoever was added is taken out again.
      if (!parentChoices(core, team.id).includes(move.to)) {
        core.storage.transactionSync(() => {
          markGone(
            core.storage,
            move.thread as string,
            move.members ?? [],
            now,
          );
          kv.delete(key);
        });
        return current();
      }
      const keep = (next: Move) => {
        if (ours()) save(next);
        else move = next;
      };
      await syncMembers(core, team.id, move.thread as string, now, {
        have: () => move.members ?? [],
        add: (user) =>
          keep({ ...move, members: [...(move.members ?? []), user] }),
        remove: (user) =>
          keep({
            ...move,
            members: (move.members ?? []).filter((id) => id !== user),
          }),
      });
      if (!ours()) return current();
      save({ ...move, step: "switch", retry: undefined });
    }
  } catch (error) {
    if (error instanceof Error && error.message === BEING_MADE) throw error;
    if (ours())
      save({
        ...move,
        asked: undefined,
        token: undefined,
        retry: { n: (move.retry?.n ?? 0) + 1, at: now },
      });
    return current();
  }
  const thread = move.thread as string;
  if (move.step === "switch") {
    core.storage.transactionSync(() => {
      const oldMembers = tableRoster(core, team.id).have();
      sql.exec("DELETE FROM ca_thread_members WHERE team_id = ?", team.id);
      for (const user of move.members ?? [])
        sql.exec(
          "INSERT OR IGNORE INTO ca_thread_members (team_id, user_id) VALUES (?, ?)",
          team.id,
          user,
        );
      sql.exec(
        "INSERT OR REPLACE INTO ca_threads (team_id, thread_id, created_at) VALUES (?, ?, ?)",
        team.id,
        thread,
        now,
      );
      rehome(core, team.id, thread);
      seatCaptains(core, team.id, thread, now);
      kv.put(parentKey(team.id), move.to);
      kv.delete(stateKey(team.id));
      save({ ...move, step: "notice", oldMembers });
    });
  }
  core.storage.transactionSync(() => {
    if (move.old && move.old !== thread) {
      addPost(
        core,
        `camoved:${team.id}:${thread}`,
        MOVED_POST,
        move.old,
        now,
        now + DAY,
      );
      kv.put<OldThread>(oldKey(team.id, move.old), {
        thread: move.old,
        members: move.oldMembers ?? [],
        until: now + 7 * DAY,
      });
    }
    // Only a place ahead of the new one is still worth a skip.
    const choices = parentChoices(core, team.id);
    const ahead = choices.slice(0, Math.max(0, choices.indexOf(move.to)));
    for (const [k] of kv.list({ prefix: `ca-skip:${team.id}:` }))
      if (!ahead.includes(k.slice(`ca-skip:${team.id}:`.length))) kv.delete(k);
    kv.delete(key);
  });
  return threadRow(core, team.id) ?? null;
}

/** Who is in a thread as the bot knows it, and how a change is recorded. */
type MemberList = {
  have: () => string[];
  add: (user: string) => void;
  remove: (user: string) => void;
};

/** The team's current thread: its members are the `ca_thread_members` rows. */
const tableRoster = (core: Core, teamId: string): MemberList => ({
  have: () =>
    core.storage.sql
      .exec<{ user_id: string }>(
        "SELECT user_id FROM ca_thread_members WHERE team_id = ? ORDER BY user_id",
        teamId,
      )
      .toArray()
      .map((row) => row.user_id),
  add: (user) =>
    core.storage.sql.exec(
      "INSERT OR IGNORE INTO ca_thread_members (team_id, user_id) VALUES (?, ?)",
      teamId,
      user,
    ),
  remove: (user) =>
    core.storage.sql.exec(
      "DELETE FROM ca_thread_members WHERE team_id = ? AND user_id = ?",
      teamId,
      user,
    ),
});

/** Takes someone out of a thread the bot made; one who already left is fine. */
const removeMember = async (thread: string, user: string, token?: string) => {
  try {
    await discordRequest(
      "DELETE",
      `/channels/${thread}/thread-members/${user}`,
      undefined,
      token,
    );
  } catch (error) {
    if (!(error instanceof DiscordError) || error.status !== 404) throw error;
  }
};

/**
 * Brings the thread's members in step with who holds Captain or Alternate now: only the
 * difference is sent, and each change is recorded as it succeeds so a restart repeats nothing.
 * Returns who is in the thread; someone who cannot be added is tried again an hour later, up to
 * three times, and is left out meanwhile: they get DMs. A 403 on removing someone is thrown.
 */
async function syncMembers(
  core: Core,
  teamId: string,
  thread: string,
  now: number,
  roster: MemberList = tableRoster(core, teamId),
): Promise<Set<string>> {
  const token = core.env?.DISCORD_BOT_TOKEN;
  const want = new Set(currentCa(core, teamId).map((c) => c.discordId));
  const have = new Set(roster.have());
  // Someone no longer wanted needs no retry state.
  for (const [key] of core.storage.kv.list({ prefix: `ca-add:${teamId}:` }))
    if (!want.has(key.slice(`ca-add:${teamId}:`.length)))
      core.storage.kv.delete(key);
  for (const user of [...want].filter((id) => !have.has(id)).sort()) {
    if (addWaiting(core, teamId, user, now)) continue;
    try {
      await discordRequest(
        "PUT",
        `/channels/${thread}/thread-members/${user}`,
        undefined,
        token,
      );
    } catch (error) {
      if (
        error instanceof DiscordError &&
        (error.status === 403 || error.status === 404)
      ) {
        const tries =
          core.storage.kv.get<AddState>(addKey(teamId, user))?.n ?? 0;
        core.storage.kv.put<AddState>(addKey(teamId, user), {
          n: tries + 1,
          at: now,
        });
        continue;
      }
      throw error;
    }
    core.storage.kv.delete(addKey(teamId, user));
    roster.add(user);
    have.add(user);
    welcomeCaptain(core, teamId, user, thread, now);
  }
  for (const user of [...have].filter((id) => !want.has(id)).sort()) {
    await removeMember(thread, user, token);
    roster.remove(user);
    have.delete(user);
  }
  return have;
}

/**
 * Takes `leave` out of a thread the bot made, recording each removal in `key`. A thread Discord
 * refuses (archived, gone, or no longer the bot's: 400, 403, 404) is let go; any other failure
 * is tried again after a growing wait. Never throws, so it holds no alert back.
 */
async function removeFrom(
  core: Core,
  key: string,
  record: OldThread,
  leave: string[],
  now: number,
) {
  const kv = core.storage.kv;
  let members = record.members;
  try {
    for (const user of leave) {
      await removeMember(record.thread, user, core.env?.DISCORD_BOT_TOKEN);
      // A team deleted meanwhile keeps nothing.
      if (!kv.get(key)) return;
      members = members.filter((id) => id !== user);
      kv.put<OldThread>(key, { ...record, members });
    }
    if (!members.length) kv.delete(key);
  } catch (error) {
    if (!kv.get(key)) return;
    if (error instanceof DiscordError && [400, 403, 404].includes(error.status))
      kv.delete(key);
    else
      kv.put<OldThread>(key, {
        ...record,
        members,
        retry: { n: (record.retry?.n ?? 0) + 1, at: now },
      });
  }
}

/** The threads a team left: anyone there who no longer holds Captain or Alternate is removed, for a week after the move. */
async function syncOld(core: Core, teamId: string, now: number) {
  const kv = core.storage.kv;
  const want = new Set(currentCa(core, teamId).map((c) => c.discordId));
  for (const [key, old] of [
    ...kv.list<OldThread>({ prefix: `ca-old:${teamId}:` }),
  ]) {
    if (old.until <= now) kv.delete(key);
    else if (backoffEnd(old.retry) <= now)
      await removeFrom(
        core,
        key,
        old,
        old.members.filter((id) => !want.has(id)),
        now,
      );
  }
}

/** Whether a left thread still holds someone who lost their rank, or its week is over. */
const oldNeedsWork = (core: Core, teamId: string, now: number) => {
  const want = new Set(currentCa(core, teamId).map((c) => c.discordId));
  return [
    ...core.storage.kv.list<OldThread>({ prefix: `ca-old:${teamId}:` }),
  ].some(
    ([, old]) =>
      old.until <= now ||
      (backoffEnd(old.retry) <= now && old.members.some((id) => !want.has(id))),
  );
};

/** Empties the threads no team uses any more. */
async function clearGone(core: Core, now: number) {
  const kv = core.storage.kv;
  for (const [key, gone] of [...kv.list<GoneThread>({ prefix: "ca-gone:" })]) {
    if (gone.until <= now) kv.delete(key);
    else if (backoffEnd(gone.retry) <= now)
      await removeFrom(core, key, gone, gone.members, now);
  }
}

/**
 * The team's thread has no place left: its open alerts and status cards go by DM instead, the
 * thread is forgotten, and its members are removed afterwards (see `clearGone`), so a thread
 * Discord will not let go of holds nothing back.
 */
function retireThread(core: Core, teamId: string, thread: string, now: number) {
  const sql = core.storage.sql;
  core.storage.transactionSync(() => {
    markGone(core.storage, thread, tableRoster(core, teamId).have(), now);
    const ca = currentCa(core, teamId);
    for (const post of sql
      .exec<{ id: string; kind: string; message_id: string | null }>(
        "SELECT id, kind, message_id FROM posts WHERE module = 'team' AND kind IN (?, ?) AND channel_id = ?",
        ALERT_POST,
        STATUS_POST,
        thread,
      )
      .toArray()) {
      if (post.kind === ALERT_POST) {
        const alert = findAlert(core, post.id.slice(3));
        if (alert && !alert.resolved_at)
          sendAlertDms(
            core,
            alert,
            ca,
            dueAt(core, now, { alert, game: gameOf(core, alert.game_id) }),
          );
      } else {
        const gameId = statusGame(post.id);
        const game = gameOf(core, gameId);
        if (game?.status === "scheduled" && game.starts_at > now)
          sendStatusDms(core, gameId, ca, dueAt(core, now));
      }
      sql.exec(
        post.message_id === null
          ? "DELETE FROM posts WHERE id = ?"
          : "UPDATE posts SET active = 0, last_error = NULL WHERE id = ?",
        post.id,
      );
    }
    forgetThread(core, teamId);
  });
}

// ---- Dispatch ----

type Work = {
  joins: string[];
  alerts: AlertRow[];
  statuses: CardGame[];
  failed: string[];
  members: boolean;
};

/** The teams with something still to send, and what it is. A team whose thread cannot be used and whose DMs are queued has nothing pending. */
function pending(core: Core, now: number): Map<string, Work> {
  const sql = core.storage.sql;
  const teams = new Map<string, Work>();
  const of = (teamId: string) => {
    let work = teams.get(teamId);
    if (!work) {
      work = {
        joins: [],
        alerts: [],
        statuses: [],
        failed: [],
        members: false,
      };
      teams.set(teamId, work);
    }
    return work;
  };
  for (const alert of sql
    .exec<AlertRow>(
      "SELECT * FROM ca_alerts WHERE resolved_at IS NULL AND NOT EXISTS (SELECT 1 FROM posts WHERE posts.id = 'ca:' || ca_alerts.id)",
    )
    .toArray())
    if (core.storage.kv.get(dmKey(alert.id)) === undefined)
      of(alert.team_id).alerts.push(alert);
  for (const row of joinsToPost(sql))
    if (
      core.storage.kv.get(dmKey(joinPostId(row.id))) === undefined &&
      !joinHeld(core, row)
    )
      of(row.team_id).joins.push(row.id);
  for (const game of upcoming(core, now))
    if (
      game.status === "scheduled" &&
      // The Captains channel has the game's ticket instead.
      !benchChannel(core) &&
      game.starts_at > now &&
      sql
        .exec("SELECT 1 FROM posts WHERE id = ?", cardPostId(game.id))
        .toArray().length === 1 &&
      sql
        .exec("SELECT 1 FROM posts WHERE id = ?", `ca:${game.id}:status`)
        .toArray().length === 0 &&
      core.storage.kv.get(dmKey(`${game.id}:status`)) === undefined
    )
      of(game.team_id).statuses.push(game);
  for (const post of sql
    .exec<{ id: string; kind: string }>(
      "SELECT id, kind FROM posts WHERE module = 'team' AND kind IN ('ca-alert','ca-status') AND active = 0 AND last_error IS NOT NULL AND (expires_at > ?)",
      now * 1000,
    )
    .toArray()) {
    if ((core.storage.kv.get<number>(retryKey(post.id)) ?? 0) >= RETRIES)
      continue;
    const teamId =
      post.kind === "ca-alert"
        ? findAlert(core, post.id.slice(3))?.team_id
        : sql
            .exec<{ team_id: string }>(
              "SELECT team_id FROM games WHERE id = ?",
              statusGame(post.id),
            )
            .toArray()[0]?.team_id;
    if (teamId) of(teamId).failed.push(post.id);
  }
  // A team that is gone has no thread work: its state is dropped with the team.
  const known = (teamId: string) => confirmedTeam(core, teamId) !== undefined;
  for (const [key, move] of [
    ...core.storage.kv.list<Move>({ prefix: "ca-move:" }),
  ]) {
    const teamId = key.slice("ca-move:".length);
    if (known(teamId) && backoffEnd(move.retry) <= now)
      of(teamId).members = true;
  }
  for (const [key] of [...core.storage.kv.list({ prefix: "ca-old:" })]) {
    const teamId = key.slice("ca-old:".length, key.lastIndexOf(":"));
    if (known(teamId) && oldNeedsWork(core, teamId, now))
      of(teamId).members = true;
  }
  for (const row of sql
    .exec<{ team_id: string }>("SELECT team_id FROM ca_threads")
    .toArray()) {
    if (!known(row.team_id)) continue;
    // A thread with no place left is retired: its members removed, its work sent by DM.
    if (!parentChoices(core, row.team_id).length) {
      of(row.team_id).members = true;
      continue;
    }
    if (
      !core.storage.kv.get(moveKey(row.team_id)) &&
      betterParents(
        core,
        row.team_id,
        now,
        core.storage.kv.get<string>(parentKey(row.team_id)),
      ).length
    )
      of(row.team_id).members = true;
    const want = currentCa(core, row.team_id)
      .map((c) => c.discordId)
      .filter(
        (id) =>
          !addWaiting(core, row.team_id, id, now) ||
          sql
            .exec(
              "SELECT 1 FROM ca_thread_members WHERE team_id = ? AND user_id = ?",
              row.team_id,
              id,
            )
            .toArray().length > 0,
      )
      .sort()
      .join();
    const have = sql
      .exec<{ user_id: string }>(
        "SELECT user_id FROM ca_thread_members WHERE team_id = ? ORDER BY user_id",
        row.team_id,
      )
      .toArray()
      .map((r) => r.user_id)
      .join();
    if (want !== have) of(row.team_id).members = true;
  }
  // A team that failed recently waits for its backoff, so one failing team never makes the step spin.
  for (const teamId of [...teams.keys()])
    if (failUntil(core, teamId) > now) teams.delete(teamId);
  return teams;
}

function urgentAt(
  alert: Pick<AlertRow, "kind" | "mention">,
  startsAt?: number,
) {
  return alert.mention && URGENT.includes(alert.kind) && startsAt !== undefined
    ? startsAt - 12 * HOUR
    : undefined;
}

/** When a message goes out: at once, or after quiet hours; an urgent alert for a game within 12 h goes at once. */
function dueAt(
  core: Core,
  now: number,
  urgentFor?: { alert: AlertRow; game?: CardGame },
): number {
  const quiet = quietTimes(core);
  if (!quiet) return now;
  const urgent =
    urgentFor && urgentAt(urgentFor.alert, urgentFor.game?.starts_at);
  if (urgent !== undefined && urgent <= now) return now;
  return quietAdjust(
    now,
    undefined,
    quiet.timeZone ?? DEFAULT_TIMEZONE,
    quiet.team.quietStart,
    quiet.team.quietEnd,
  );
}

const addPost = (
  core: Core,
  id: string,
  kind: string,
  channel: string,
  at: number,
  expires: number,
) =>
  core.storage.sql.exec(
    `INSERT OR IGNORE INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, module, subject)
     VALUES (?, ?, ?, ?, ?, 0, 'team', ?)`,
    id,
    kind,
    channel,
    expires * 1000,
    at * 1000,
    id,
  );

/** A copy for somebody who has handed over: it waits for the one who has the team. */
const KEPT = "ca-kept:";

/** Queues the message to each C/A who is not in the thread; one DM each, once. Who reads it is settled as it goes out. */
function sendDms(
  core: Core,
  subject: string,
  message: Message,
  recipients: Ca[],
  first: Ca[],
  at: number,
  arrival: { ring: NoticeRing; startsAt: number | null },
) {
  const now = new Set(first.map((ca) => ca.discordId));
  const sent = new Set(core.storage.kv.get<string[]>(dmKey(subject)) ?? []);
  for (const ca of recipients) {
    if (sent.has(ca.discordId)) continue;
    enqueueNotice(core.storage, {
      id: `${now.has(ca.discordId) ? "ca:" : KEPT}${subject}:${ca.discordId}`,
      userId: ca.discordId,
      message,
      ...arrival,
      module: "team",
      at: at * 1000,
    });
    sent.add(ca.discordId);
  }
  core.storage.kv.put(dmKey(subject), [...sent].sort());
}

/** Alerts that name a person. */
const OF_PEOPLE: AlertKind[] = [
  "access-request",
  "appeal-due",
  "eligibility",
  "goalie-out",
  "late-in",
  "late-out",
  "penalty-check",
  "sheet-differs",
  "suspension",
];

/** Whom an alert is about; unknown when it names a person and does not say which, and then everyone hears. */
const aboutOf = (alert: AlertRow) =>
  detailOf(alert).about ?? (OF_PEOPLE.includes(alert.kind) ? undefined : []);

/**
 * Of these, those a message goes to: not one who has handed over, unless it is about the one who has the
 * team, or somebody they blocked.
 */
function heard(core: Core, teamId: string, cas: Ca[], about?: string[]) {
  if (!about) return cas;
  const now = new Set(
    told(
      core.storage.sql,
      teamId,
      currentCa(core, teamId),
      Math.floor(Date.now() / 1000),
      about,
    ).map((one) => one.personId),
  );
  return cas.filter((one) => now.has(one.personId));
}

function sendAlertDms(
  core: Core,
  alert: AlertRow,
  recipients: Ca[],
  at: number,
) {
  // Asked as a question by `captain-day.ts`; one cause rings a Captain once.
  // These reach the Captain as a question with its buttons (captain-day.ts).
  if (alert.kind === "goalie-out" || alert.kind === "below-start") return;
  sendDms(
    core,
    alert.id,
    forServer(core.storage, () => alertMessage(core, alert, true)),
    recipients,
    heard(core, alert.team_id, recipients, aboutOf(alert)),
    at,
    {
      ring: alertRing(alert.kind),
      startsAt: gameOf(core, alert.game_id)?.starts_at ?? null,
    },
  );
}

function sendStatusDms(
  core: Core,
  gameId: string,
  recipients: Ca[],
  at: number,
) {
  const message = forServer(core.storage, () =>
    statusMessage(core, gameId, true),
  );
  const teamId = gameOf(core, gameId)?.team_id;
  if (message && teamId) {
    const first = heard(core, teamId, recipients, []);
    sendDms(core, `${gameId}:status`, message, recipients, first, at, {
      ring: "captain.today",
      startsAt: gameOf(core, gameId)?.starts_at ?? null,
    });
  }
}

/** A quiet-hours hold can exist on the thread, on DMs, or both. A failed delivery keeps its retry deadline. */
function heldUrgentAlerts(core: Core, now: number) {
  const held = core.storage.sql.exec<
    Pick<AlertRow, "id" | "kind" | "mention"> & { starts_at: number }
  >(
    `SELECT a.id, a.kind, a.mention, g.starts_at FROM ca_alerts a JOIN games g ON g.id = a.game_id
     WHERE a.resolved_at IS NULL AND a.mention = 1 AND a.id IN (
       SELECT substr(id, 4) FROM posts WHERE module = 'team' AND kind = ?1
         AND active = 1 AND message_id IS NULL AND attempts = 0 AND publish_at > ?2
       UNION
       SELECT substr(id, 4, length(id) - length(user_id) - 4) FROM notices
         WHERE module = 'team' AND id GLOB 'ca:*' AND attempts = 0 AND next_attempt > ?2
       UNION
       SELECT substr(id, 9, length(id) - length(user_id) - 9) FROM notices
         WHERE module = 'team' AND id GLOB 'ca-kept:*' AND attempts = 0 AND next_attempt > ?2
     )`,
    ALERT_POST,
    now * 1000,
  );
  return held.toArray().flatMap((row) => {
    const at = urgentAt(row, row.starts_at);
    return at === undefined ? [] : [{ id: row.id, at }];
  });
}

function releaseHeld(core: Core, now: number) {
  const sql = core.storage.sql;
  for (const alert of heldUrgentAlerts(core, now)) {
    if (alert.at > now) continue;
    sql.exec(
      "UPDATE posts SET publish_at = ?, next_attempt = 0 WHERE id = ? AND active = 1 AND message_id IS NULL AND attempts = 0 AND publish_at > ?",
      now * 1000,
      `ca:${alert.id}`,
      now * 1000,
    );
    sql.exec(
      "UPDATE notices SET next_attempt = ?1 WHERE id IN (?2 || user_id, ?3 || user_id) AND attempts = 0 AND next_attempt > ?1",
      now * 1000,
      `ca:${alert.id}:`,
      `${KEPT}${alert.id}:`,
    );
  }
}

/** Check again presses closer together than this are refused quietly, per team. */
const CHECK_EVERY = 60;

/**
 * Check again: the same look at the channel and the bot's permissions that the
 * dispatcher takes, for one team, now. It records why the thread cannot be made,
 * or makes it, so the badge shows the fresh result. One press is one Discord
 * round, and a team is looked at once a minute at most; a press inside that
 * window changes nothing.
 */
export async function checkThreadAgain(
  core: Core,
  teamId: string,
  now: number,
): Promise<void> {
  const team = confirmedTeam(core, teamId);
  const last = core.storage.kv.get<number>(`ca-check:${teamId}`);
  if (!team || (last !== undefined && now - last < CHECK_EVERY)) return;
  core.storage.kv.put(`ca-check:${teamId}`, now);
  const before = core.storage.kv.get<RouteState>(stateKey(teamId));
  core.storage.kv.delete(stateKey(teamId));
  // Look at every place and every person again, not only the thread.
  for (const prefix of [`ca-skip:${teamId}:`, `ca-add:${teamId}:`])
    for (const [key] of core.storage.kv.list({ prefix }))
      core.storage.kv.delete(key);
  try {
    const thread = await ensureThread(core, team, now);
    // The people asked about are asked now, so the badge shows the answer.
    if (thread) await syncMembers(core, teamId, thread, now);
  } catch {
    // Discord could not answer: the earlier note stands.
  }
  if (
    before &&
    !core.storage.kv.get(stateKey(teamId)) &&
    !threadRow(core, teamId)
  )
    core.storage.kv.put(stateKey(teamId), before);
}

/** Who among the team's Captains and Alternates the thread could not add, by name (empty for someone whose name is not known): they get their alerts by DM, and the team page says so. */
export function caUnadded(core: Core, teamId: string): string[] {
  if (!threadRow(core, teamId)) return [];
  return currentCa(core, teamId)
    .filter((ca) => core.storage.kv.get(addKey(teamId, ca.discordId)))
    .map((ca) => ca.name)
    .sort();
}

/** Sends what is pending: posts in the Captains thread, DMs where the thread cannot be used. */
export async function dispatchAlerts(core: Core, now: number) {
  detectAlerts(core, now);
  releaseHeld(core, now);
  for (const [teamId, work] of pending(core, now)) {
    const team = confirmedTeam(core, teamId);
    if (!team) {
      // A team that is gone has nobody to tell; stop looking at its work.
      for (const alert of work.alerts) core.storage.kv.put(dmKey(alert.id), []);
      for (const game of work.statuses)
        core.storage.kv.put(dmKey(`${game.id}:status`), []);
      forgetTeamThreads(core.storage, teamId);
      continue;
    }
    let thread: string | null = null;
    let members = new Set<string>();
    try {
      thread = await ensureThread(core, team, now);
      if (thread) members = await syncMembers(core, teamId, thread, now);
      core.storage.kv.delete(failKey(teamId));
    } catch (error) {
      if (thread && error instanceof DiscordError && error.status === 403) {
        // Removing someone was refused: the permission is gone. The thread is given up, and DMs carry the work.
        core.storage.sql.exec(
          "DELETE FROM ca_threads WHERE team_id = ?",
          teamId,
        );
        core.storage.sql.exec(
          "DELETE FROM ca_thread_members WHERE team_id = ?",
          teamId,
        );
        core.storage.kv.put<RouteState>(stateKey(teamId), {
          note: "permission",
          at: now,
        });
        thread = null;
        members = new Set<string>();
      } else {
        // One team's failure never stalls the others; it is looked at again after a growing wait.
        const n = (core.storage.kv.get<FailState>(failKey(teamId))?.n ?? 0) + 1;
        core.storage.kv.put<FailState>(failKey(teamId), { n, at: now });
        continue;
      }
    }
    const ca = currentCa(core, teamId);
    const recipients = thread
      ? ca.filter((c) => !members.has(c.discordId))
      : ca;
    // A DM-only delivery also records an empty recipient set so the next tick can finish.
    const needsDms = !thread || recipients.length > 0;
    for (const alert of work.alerts) {
      const game = gameOf(core, alert.game_id);
      const at = dueAt(core, now, { alert, game });
      if (thread)
        addPost(
          core,
          `ca:${alert.id}`,
          ALERT_POST,
          thread,
          at,
          (game?.starts_at ?? now + 7 * DAY) + DAY,
        );
      if (needsDms) sendAlertDms(core, alert, recipients, at);
    }
    for (const id of work.joins) {
      // One message in the thread; a team without one reads the request in Rally.
      if (thread)
        addPost(
          core,
          joinPostId(id),
          JOIN_POST,
          thread,
          dueAt(core, now),
          now + JOIN_DAYS + DAY,
        );
      else core.storage.kv.put(dmKey(joinPostId(id)), []);
    }
    for (const game of work.statuses) {
      const at = dueAt(core, now);
      if (thread)
        addPost(
          core,
          `ca:${game.id}:status`,
          STATUS_POST,
          thread,
          at,
          game.starts_at + 7 * DAY,
        );
      if (needsDms) sendStatusDms(core, game.id, recipients, at);
    }
    for (const postId of work.failed) {
      const tries = core.storage.kv.get<number>(retryKey(postId)) ?? 0;
      core.storage.kv.put(retryKey(postId), tries + 1);
      if (thread && tries + 1 < RETRIES) {
        core.storage.sql.exec(
          "UPDATE posts SET active = 1, attempts = 0, next_attempt = 0, last_error = NULL, revision = revision + 1 WHERE id = ?",
          postId,
        );
      } else if (postId.endsWith(":status")) {
        const gameId = statusGame(postId);
        sendStatusDms(core, gameId, ca, now);
      } else {
        const alert = findAlert(core, postId.slice(3));
        if (alert) sendAlertDms(core, alert, ca, now);
      }
    }
    // The threads the team left are tidied last: a failure there never holds an alert back.
    await syncOld(core, teamId, now);
  }
  await clearGone(core, now);
}

/** When the alarm must come for C/A work: at once while something is pending, else at the next 72, 48 or 12 h edge of a game with a card. */
export function alertWakes(core: Core, now: number): number[] {
  if (!quietTimes(core)) return [];
  const times: number[] = [];
  if (pending(core, now).size) times.push(now * 1000);
  for (const alert of heldUrgentAlerts(core, now))
    times.push(Math.max(now, alert.at) * 1000);
  // A team in backoff and a person waiting to be added again wake the step when the wait ends.
  // A wait already over adds nothing: work it holds back is pending, and anything else is left alone.
  const ahead = (at: number) => {
    if (at > now) times.push(at * 1000);
  };
  for (const [key] of core.storage.kv.list({ prefix: "ca-fail:" }))
    ahead(failUntil(core, key.slice("ca-fail:".length)));
  for (const [, state] of core.storage.kv.list<AddState>({ prefix: "ca-add:" }))
    if (state.n < ADD_TRIES) ahead(state.at + RECHECK);
  // A move held back by a failure resumes when its wait ends; a left thread is let go after its week.
  for (const [, move] of core.storage.kv.list<Move>({ prefix: "ca-move:" }))
    ahead(backoffEnd(move.retry));
  for (const [, old] of core.storage.kv.list<OldThread>({
    prefix: "ca-old:",
  })) {
    ahead(old.until);
    ahead(backoffEnd(old.retry));
  }
  // A thread no team uses is emptied at once, or when its wait ends.
  for (const [, gone] of core.storage.kv.list<GoneThread>({
    prefix: "ca-gone:",
  })) {
    const at = Math.max(backoffEnd(gone.retry), now);
    times.push(Math.min(at, gone.until) * 1000);
  }
  // A place that failed its check is looked at again when the hour ends, for a thread that could move there.
  for (const [key, skip] of core.storage.kv.list<RouteState>({
    prefix: "ca-skip:",
  })) {
    const teamId = key.slice("ca-skip:".length, key.lastIndexOf(":"));
    if (threadRow(core, teamId) && skip.at + RECHECK > now)
      times.push((skip.at + RECHECK) * 1000);
  }
  for (const game of upcoming(core, now)) {
    if (game.status !== "scheduled" || game.card_message === null) continue;
    for (const edge of [72, 48, 12])
      if (game.starts_at - edge * HOUR > now)
        times.push((game.starts_at - edge * HOUR) * 1000);
  }
  return times;
}

/** A DM about an alert already resolved is not sent; a status snapshot always is. */
/** A queued copy: `ca:<subject>:<reader>`, or the same kept back. */
function copyOf(core: Core, noticeId: string) {
  const split = noticeId.lastIndexOf(":");
  const subject = noticeId.slice(noticeId.indexOf(":") + 1, split);
  const status = subject.endsWith(":status");
  const alert = status ? undefined : findAlert(core, subject);
  const game = status
    ? gameOf(core, subject.slice(0, -":status".length))
    : undefined;
  return {
    subject,
    userId: noticeId.slice(split + 1),
    over: status
      ? !game || CALLED_OFF.includes(game.status)
      : !alert || alert.resolved_at !== null,
    teamId: game?.team_id ?? alert?.team_id,
    about: alert ? aboutOf(alert) : [],
  };
}

export function alertNoticeReady(
  core: Core,
  noticeId: string,
): "send" | "drop" | "wait" {
  const sql = core.storage.sql;
  const { subject, userId, over, teamId, about } = copyOf(core, noticeId);
  if (over || !teamId) return "drop";
  const seats = currentCa(core, teamId);
  const ca = seats.find((one) => one.discordId === userId);
  // The message is for Captains and Alternates: whoever no longer is one gets nothing.
  if (!ca) return "drop";
  if (!about) return "send";
  const now = Date.now();
  const to = standIn(sql, teamId, ca, seats, Math.floor(now / 1000), about);
  if (to === ca) return "send";
  // The stand-in's copy going out has already taken this one with it.
  if (!sql.exec("SELECT 1 FROM notices WHERE id = ?", noticeId).toArray()[0])
    return "drop";
  // Whoever has the team hears it instead, once it has reached them: in the thread, or by their own message.
  const inThread = sql
    .exec(
      "SELECT 1 FROM ca_thread_members WHERE team_id = ? AND user_id = ?",
      teamId,
      to.discordId,
    )
    .toArray()[0];
  const theirs = (
    inThread
      ? sql.exec<{ at: number }>(
          "SELECT publish_at AS at FROM posts WHERE id = ? AND active = 1 AND message_id IS NULL",
          `ca:${subject}`,
        )
      : sql.exec<{ at: number }>(
          "SELECT next_attempt AS at FROM notices WHERE id IN (?, ?)",
          `ca:${subject}:${to.discordId}`,
          `${KEPT}${subject}:${to.discordId}`,
        )
  ).toArray()[0];
  if (!theirs) return inThread ? "drop" : "send";
  sql.exec(
    "UPDATE notices SET next_attempt = ? WHERE id = ?",
    Math.max(theirs.at, now) + 60_000,
    noticeId,
  );
  return "wait";
}

/** The stand-in has it: the copies of those they stand in for go. */
export function alertNoticeSent(core: Core, noticeId: string) {
  const sql = core.storage.sql;
  const { subject, userId, teamId, about } = copyOf(core, noticeId);
  if (!teamId || !about) return;
  const seats = currentCa(core, teamId);
  const now = Math.floor(Date.now() / 1000);
  for (const ca of seats)
    if (
      ca.discordId !== userId &&
      standIn(sql, teamId, ca, seats, now, about).discordId === userId
    )
      sql.exec(
        "DELETE FROM notices WHERE id IN (?, ?)",
        `ca:${subject}:${ca.discordId}`,
        `${KEPT}${subject}:${ca.discordId}`,
      );
}

// ---- The alert's Manage Game button ----

const findByRef = (core: Core, ref: string) =>
  core.storage.sql
    .exec<AlertRow>("SELECT * FROM ca_alerts ORDER BY created_at DESC, id DESC")
    .toArray()
    .find((row) => alertRef(row.id) === ref);

/** Each control first selects the alert it can act on, then checks the team's current Captain or Alternate inside the replay transaction. */
function captainAlert<T>(
  context: TeamContext,
  select: (alert: AlertRow) => T | null,
  handle: (selected: T, seat: Standing) => object,
) {
  const { core, i, target } = context;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const alert = findByRef(core, target.subject);
    const selected = alert && select(alert);
    if (!alert || selected == null)
      return privateReply("Alert not found", refusalRows(context.dm));
    const seat = captainSeat(context, alert.team_id);
    if (!seat) return privateReply(CA_ONLY, refusalRows(context.dm));
    return handle(selected, seat);
  });
}

/** The way on from an answered alert: the game's panel, which checks the seat again. */
const manageRows = (gameId: string): MessageRows => [
  row([press("manage", `tm:game:${gameId}:manage`)]),
];

/**
 * Use sheet or Keep ours on a Game sheet differs alert (`tm:alert:<ref>:use-sheet|keep-mine`): the mark follows the
 * sheet, or stays and is recorded as checked; either resolves the alert. Only the team's Captain or Alternate.
 */
export const alertSheet: TeamHandler = (context) => {
  const { core, target } = context;
  const sql = core.storage.sql;
  return captainAlert(
    context,
    (alert) =>
      alert.kind === "sheet-differs" && alert.game_id
        ? { alert, gameId: alert.game_id }
        : null,
    ({ alert, gameId }, seat) => {
      const now = Math.floor(Date.now() / 1000);
      const choice = target.action === "use-sheet" ? "use-sheet" : "keep-mine";
      const done = chooseSheet(
        sql,
        gameId,
        detailOf(alert).key ?? "",
        choice,
        seat.personId,
        now,
      );
      if (alert.resolved_at === null) {
        if (done) claimAlert(core, alert.id, seat.personId, now);
        resolveAlert(
          core,
          alert.id,
          now,
          undefined,
          done ? "person" : undefined,
        );
      }
      if (!done)
        return privateReply(
          says(endedByAnother(alert, seat.personId) ? "beaten" : "settled", {}),
          refusalRows(context.dm),
        );
      return privateMessage(
        sentence({
          mark:
            done === "kept"
              ? "complete"
              : done === "here"
                ? "roll_here"
                : "roll_noshow",
          say:
            done === "kept"
              ? "Mark kept"
              : `Marked ${done === "here" ? "here" : "no-show"}`,
          more: rowsOfFour(manageRows(gameId)),
        }),
      );
    },
  );
};

/** Try again on a Could not post alert (`tm:alert:<ref>:retry`): the failed card is queued again; only the team's Captain or Alternate. */
export const alertRetry: TeamHandler = (context) => {
  const { core, actor } = context;
  const sql = core.storage.sql;
  return captainAlert(
    context,
    (alert) => alert.game_id,
    (gameId, seat) => {
      try {
        retryGamePost(
          sql,
          { access: context.access, rank: seat.who.rank, actorId: actor.id },
          Math.floor(Date.now() / 1000),
          gameId,
          "card",
        );
      } catch (error) {
        if (error instanceof InputError)
          return privateReply(error.message, refusalRows(context.dm));
        throw error;
      }
      // A sentence, not a heading: the words name a card and carry an emoji.
      return privateMessage(
        sentence({
          mark: "sync",
          say: "Posting the Who’s in card again",
          buttons: [press("manage", `tm:game:${gameId}:manage`)],
        }),
      );
    },
  );
};

/**
 * Manage Game on an alert (`tm:alert:<ref>:manage`). The first Captain or Alternate to press it
 * claims the alert and gets the game's panel; a later one is told who has it. A redelivered
 * press replays its first reply.
 */
export const alertManage: TeamHandler = (context) => {
  const { core, target } = context;
  return captainAlert(
    context,
    (alert) => alert,
    (alert, seat) => {
      if (target.action === "rules")
        return rulesCommand(core, {
          data: {
            options: [
              { name: "search", value: RULE_SEARCH[alert.kind] ?? "minimum" },
            ],
          },
        } as Interaction);
      const now = Math.floor(Date.now() / 1000);
      claimAlert(core, alert.id, seat.personId, now);
      const gameId = alert.game_id;
      if (!gameId)
        return privateReply(says("game_gone", {}), refusalRows(false));
      const open = target.action === "find-sub" ? "find-sub" : "manage";
      const opened = (
        open === "find-sub" ? SUB_HANDLERS["find-sub"] : MANAGE_HANDLERS.manage
      )?.({
        ...context,
        target: { scope: "game", subject: gameId, action: open },
      }) as { data?: object };
      return { ...opened, type: 4 };
    },
  );
};

export type LateOutcome =
  | { kind: "started" }
  | { kind: "dealt" }
  | { kind: "missing" }
  | { kind: "stale"; message: string }
  | { kind: "done"; notice: string; told: number };

/**
 * One late-change action (Move In, Add as Spare, Keep Off), shared by Discord's buttons and Game Day:
 * only the offer the caller saw (`token`) applies; a lineup that moved on redraws the alert instead.
 * Throws InputError for a refusal the roster gives. Claims and resolves the alert when it is done.
 */
export function lateAction(
  core: Core,
  alert: AlertRow,
  personId: string,
  now: number,
  action: string,
  token: string | undefined,
  gate: PublishGate = {},
): LateOutcome {
  const sql = core.storage.sql;
  const game = gameOf(core, alert.game_id as string);
  if (game?.status !== "scheduled" || game.starts_at <= now)
    return { kind: "started" };
  const late = lateOf(core, alert);
  if (!late) {
    detectAlerts(core, now);
    resolveAlert(core, alert.id, now);
    return { kind: "dealt" };
  }
  const roster = readRoster(sql, game.id);
  if (!roster) return { kind: "missing" };
  let notice: string;
  let done: Detail["done"];
  let told = 0;
  if (action === "apply") {
    const offer = detailOf(alert).suggest;
    if (
      !offer ||
      token !== suggestToken(offer) ||
      offer.revision !== roster.revision
    ) {
      // The lineup moved on since this button was drawn: the alert is drawn again with a fresh offer.
      detectAlerts(core, now);
      return { kind: "stale", message: changedBy(sql, roster) };
    }
    told = publishFillLineup(
      core,
      game.id,
      personId,
      roster.revision,
      offer.slot,
      offer.personId,
      now,
      gate,
    );
    const after = readRoster(sql, game.id);
    done =
      late.kind === "late-out" && after
        ? filledDone(core, alert, after, offer.slot, personId, now)
        : undefined;
    notice = `${textEmoji("lineup_published")} Lineup updated${told ? `, ${told} ${told === 1 ? "player" : "players"} told` : ""}`;
  } else {
    if (late.kind !== "late-in")
      throw new InputError(
        says(endedByAnother(alert, personId) ? "beaten" : "settled", {}),
      );
    const keep = action === "keep-off";
    moveSlot(
      sql,
      game.id,
      personId,
      late.slot,
      keep ? SCRATCH : SPARE,
      roster.revision,
      now,
    );
    // Keep Off has no emoji: none depicts it.
    notice = keep
      ? "Kept off"
      : `${textEmoji("roster_spare")} Added as a spare`;
  }
  claimAlert(core, alert.id, personId, now);
  resolveAlert(core, alert.id, now, done, "person");
  // The other late alerts follow the lineup as it is now.
  detectAlerts(core, now);
  return { kind: "done", notice, told };
}

/** A game's start, in words. */
const startOf = (core: Core, gameId: string | null) => {
  const game = core.storage.sql
    .exec<{ starts_at: number; time_zone: string }>(
      "SELECT starts_at, time_zone FROM games WHERE id = ?",
      gameId,
    )
    .one();
  return clockWords(game.starts_at, game.time_zone);
};

/** A late change that is over: who put it away and when, where the alert says. */
const dealtReply = (
  core: Core,
  alert: AlertRow,
  personId: string,
  rows: MessageRows,
) => {
  const by = endedByAnother(alert, personId)
    ? spellingsOf(core.storage.sql, [alert.claimed_by ?? ""]).get(
        alert.claimed_by ?? "",
      )?.[0]
    : undefined;
  const custom = rows[0]?.components[0];
  return by && alert.resolved_at !== null && custom && "custom_id" in custom
    ? refuse(
        "put_away",
        { by, time: timeOf(core, alert.resolved_at) },
        { open: custom.custom_id as string },
      )
    : privateReply(says("settled", {}), rows);
};

/** The open alert a Game Day banner names, with the seat it is for. */
export const alertById = (core: Core, id: string) => findAlert(core, id);
export const offerToken = suggestToken;

/**
 * The buttons of a late change (`tm:alert:<ref>:apply:<slot>.<check>`, `add-spare`, `keep-off`): Move In moves the
 * one player the button names into the one place it names and publishes only that; a press whose lineup moved on
 * is refused and the alert shows a fresh offer. Add as Spare and Keep Off stage the late player. Only the team's
 * Captain or Alternate; a redelivered press replays its first reply; the alert clears when the change is dealt with.
 */
export const alertLate: TeamHandler = (context) => {
  const { core, target } = context;
  return captainAlert(
    context,
    (alert) => (alert.game_id ? alert : null),
    (alert, seat) => {
      const now = Math.floor(Date.now() / 1000);
      const manage = [
        {
          type: 1 as const,
          components: [
            {
              type: 2 as const,
              style: 2 as const,
              label: ACTIONS.manage[0],
              custom_id: `tm:game:${alert.game_id}:manage`,
            },
          ],
        },
      ];
      // `apply-anyway:<place>.<check>.<hash>` moves the player in over the hard issues the refusal listed.
      const [place, check, shown] = (target.arg ?? "").split(".");
      const anyway = target.action === "apply-anyway";
      try {
        const outcome = lateAction(
          core,
          alert,
          seat.personId,
          now,
          anyway ? "apply" : (target.action ?? ""),
          check,
          anyway ? { acknowledged: shown ?? null } : undefined,
        );
        if (outcome.kind === "started")
          return privateReply(
            says("underway", { time: startOf(core, alert.game_id) }),
            manage,
          );
        if (outcome.kind === "dealt")
          return dealtReply(
            core,
            findAlert(core, alert.id) ?? alert,
            seat.personId,
            manage,
          );
        if (outcome.kind === "missing")
          return privateReply("Alert not found", refusalRows(context.dm));
        if (outcome.kind === "stale")
          return privateReply(outcome.message, manage);
        return privateMessage(
          sentence({ say: outcome.notice, more: rowsOfFour(manage) }),
        );
      } catch (error) {
        if (error instanceof PublishIssuesError)
          return privateMessage(
            issuesPanel(core, error, PUBLISH_ANYWAY_ASK, [
              {
                type: 1,
                components: [
                  {
                    type: 2,
                    style: 1,
                    label: APPLY_ANYWAY,
                    custom_id: `tm:alert:${target.subject}:apply-anyway:${place}.${check}.${error.hash}`,
                  },
                  ...(manage[0]?.components ?? []),
                ],
              },
            ]),
          );
        if (error instanceof InputError)
          return privateReply(error.message, manage);
        throw error;
      }
    },
  );
};

onGameMerged(
  "ca_alerts",
  (sql, from, to) =>
    sql.exec("UPDATE ca_alerts SET game_id = ? WHERE game_id = ?", to, from),
  { tables: ["ca_alerts"] },
);
