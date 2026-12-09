import {
  type ChannelOverwrite,
  channelPermissions,
  hasThreadPermissions,
} from "../channel-permissions";
import { CA_ONLY } from "../copy";
import { enqueueNotice } from "../core/delivery";
import { runMutation } from "../core/ledger";
import type { Core, Post, PostKind } from "../core/module";
import { DiscordError, discordRequest } from "../discord";
import { escapeMarkdown, richMessage, webUrl } from "../discord-layout";
import { privateMessage, privateReply } from "../discord-ui";
import { type EmojiName, textEmoji } from "../emojis";
import { InputError } from "../errors";
import type { AllowedMentions, Message, MessageRows } from "../protocol";
import { DEFAULT_TIMEZONE } from "../zones";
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
import type { TeamHandler } from "./discord";
import { refusalRows } from "./dm";
import { standing } from "./game-discord";
import { CALLED_OFF, retryGamePost } from "./games";
import { header, MANAGE_HANDLERS, publishLineup } from "./manage-discord";
import { cardPostId, quietTimes } from "./posts";
import { effectiveRank } from "./ranks";
import {
  applyFill,
  fillFor,
  type LateChange,
  lateChanges,
  moveSlot,
  readRoster,
  SCRATCH,
  SPARE,
  slotKind,
  slotLine,
  slotWords,
} from "./roster";
import { gameSettings } from "./settings";
import { quietAdjust } from "./timing";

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
] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];

const ALERT_POST = "ca-alert";
const STATUS_POST = "ca-status";
const HOUR = 3600;
const DAY = 86400;
const AMBER = 0xdb8e3c;
const GREY = 0x747f8d;
const RETRIES = 3;
/** A missing permission is looked at again after this long, or when a manager asks. */
const RECHECK = HOUR;

/** Alerts that follow a state and clear when it ends. The rest are one event, kept until the game. */
const STATE_KINDS: AlertKind[] = [
  "goalie-out",
  "below-min",
  "cancelled",
  "cant-post",
];
/** Alerts that skip quiet hours when the game is within 12 h (design 8.4). */
const URGENT: AlertKind[] = [
  "goalie-out",
  "below-min",
  "late-out",
  "cancelled",
  "moved",
];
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

type Detail = { title: string; lines: string[]; key?: string };
type AlertRow = {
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
const touch = (core: Core, alertId: string) =>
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
};

/**
 * Raises an alert once per cause (design 8.6). A cause already open changes its text and
 * nothing else; a keyed cause already dealt with is not raised again. Returns the alert id,
 * and whether this call created it. Safe to call on every tick and on a redelivery.
 */
export function raiseAlert(
  core: Core,
  input: RaiseInput,
): { id: string; created: boolean } {
  const sql = core.storage.sql;
  const detail: Detail = {
    title: input.title,
    lines: input.lines,
    ...(input.key === undefined ? {} : { key: input.key }),
  };
  const same = sql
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
        "SELECT COUNT(*) AS n FROM ca_alerts WHERE id LIKE ? ESCAPE '\\'",
        `${prefix.replace(/[\\%_]/g, "\\$&")}%`,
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

export type ClaimResult =
  | { won: true; alert: AlertRow }
  | { won: false; by: string | null; alert: AlertRow };

/** The first claim wins; a later one learns who has it. The write is one conditional update, so concurrent presses cannot both win. */
export function claimAlert(
  core: Core,
  alertId: string,
  personId: string,
  now: number,
): ClaimResult | undefined {
  const alert = findAlert(core, alertId);
  if (!alert) return undefined;
  const written = core.storage.sql.exec(
    "UPDATE ca_alerts SET claimed_by = ?, claimed_at = ? WHERE id = ? AND claimed_by IS NULL AND resolved_at IS NULL",
    personId,
    now,
    alertId,
  ).rowsWritten;
  const current = findAlert(core, alertId) as AlertRow;
  if (written > 0) {
    touch(core, alertId);
    return { won: true, alert: current };
  }
  return { won: false, by: current.claimed_by, alert: current };
}

/** Ends an alert whose cause is gone; the message stays, edited to say so. Resolving twice changes nothing. */
export function resolveAlert(core: Core, alertId: string, now: number) {
  const written = core.storage.sql.exec(
    "UPDATE ca_alerts SET resolved_at = ? WHERE id = ? AND resolved_at IS NULL",
    now,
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
  const result: Ca[] = [];
  for (const personId of teamMemberIds(sql, teamId)) {
    const discordId = accounts.get(personId);
    if (!discordId) continue;
    const rank = effectiveRank(sql, roles, personId, teamId);
    if (rank !== "captain" && rank !== "alternate") continue;
    result.push({
      personId,
      discordId,
      name: names.get(personId)?.name ?? "Captain",
      rank,
    });
  }
  return result.sort((a, b) => a.discordId.localeCompare(b.discordId));
}

const rankEmoji = (rank: Ca["rank"]) =>
  textEmoji(rank === "captain" ? "rank_c" : "rank_a");

// ---- Messages ----

const gameOf = (core: Core, gameId: string | null) =>
  gameId
    ? core.storage.sql
        .exec<CardGame>(`${GAME_SQL} WHERE games.id = ?`, gameId)
        .toArray()[0]
    : undefined;

/** The emoji a kind's title carries (only through `alertTitle`). Moved and Cancelled carry their own status emoji, Postponed and the rest have none. */
const TITLE_EMOJI: Partial<Record<AlertKind, EmojiName>> = {
  "goalie-out": "warning",
  "below-min": "warning",
  "cant-post": "warning",
  "late-out": "warning",
  "late-in": "answer_in",
};

/** The title as shown: a kind with an emoji gets it unless the alert is resolved or the title already carries one. */
export const alertTitle = (
  kind: AlertKind,
  title: string,
  resolved: boolean,
) => {
  const emoji = TITLE_EMOJI[kind];
  return resolved || title.startsWith("<") || !emoji
    ? title
    : `${textEmoji(emoji)} ${title}`;
};

const LATE_KINDS: AlertKind[] = ["late-out", "late-in"];

/** `line-1`, `pair-2` or `g`: the slot as the action map reads it, so the button carries the slot's emoji. */
const slotArg = (slot: string) =>
  ({ line: "line", pair: "pair" })[slotKind(slot) as "line" | "pair"]
    ? `${slotKind(slot)}-${slotLine(slot)}`
    : "g";

/** The late change an alert is about, as the lineup stands now; undefined once it was dealt with. */
function lateOf(core: Core, alert: AlertRow): LateChange | undefined {
  if (!alert.game_id) return undefined;
  const roster = readRoster(core.storage.sql, alert.game_id);
  return roster
    ? lateChanges(roster).find(
        (c) => c.kind === alert.kind && c.personId === detailOf(alert).key,
      )
    : undefined;
}

/** Late out: Move <name> In when someone can fill the place, Manage Game. Late in: Add as Spare, Keep Off. In a direct message only the link works. */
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
        label: "Open Game",
        url: webUrl(`/games/${gameId}`),
      },
    ];
  if (alert.kind === "late-in")
    return [
      button("Add as Spare", "add-spare"),
      button("Keep Off", "keep-off"),
    ];
  const sql = core.storage.sql;
  const late = lateOf(core, alert);
  const roster = readRoster(sql, gameId);
  const fit = late && roster ? fillFor(sql, roster, late.slot) : null;
  const first = fit
    ? (people(sql).get(fit.personId)?.name ?? "Player").split(" ")[0]
    : "";
  return [
    ...(late && fit
      ? [
          {
            ...button(
              `Move ${first} In`.slice(0, 80),
              `apply:${slotArg(late.slot)}`,
            ),
            style: 1 as const,
          },
        ]
      : []),
    button("Manage Game", "manage"),
  ];
}

/** The alert as a message: in the Captains thread (`dm` false), or in a direct message, where only links work. */
function alertMessage(core: Core, alert: AlertRow, dm: boolean): Message {
  const detail = detailOf(alert);
  const game = gameOf(core, alert.game_id);
  const resolved = alert.resolved_at !== null;
  const lines = [...detail.lines];
  const claimant = alert.claimed_by
    ? (people(core.storage.sql).get(alert.claimed_by)?.name ?? "A Captain")
    : null;
  if (alert.claimed_by && !resolved) {
    const ca = currentCa(core, alert.team_id).find(
      (c) => c.personId === alert.claimed_by,
    );
    lines.push(
      `${ca ? `${rankEmoji(ca.rank)} ` : ""}${escapeMarkdown(claimant ?? "A Captain")} is on it · <t:${alert.claimed_at}:t>`,
    );
  }
  if (resolved)
    lines.push(
      `${claimant ? `Resolved by ${escapeMarkdown(claimant)}` : "Resolved"} · <t:${alert.resolved_at}:R>`,
    );
  const title = alertTitle(alert.kind, detail.title, resolved);
  const ref = alertRef(alert.id);
  const buttons: MessageRows[number]["components"] =
    alert.kind === "cant-post" && game && !resolved
      ? [
          {
            type: 2,
            style: 2,
            label: "Retry",
            custom_id: `tm:alert:${ref}:retry`,
          },
          {
            type: 2,
            style: 5,
            label: "Open Sharpen",
            url: webUrl(`/games/${game.id}`),
          },
        ]
      : game && !resolved && LATE_KINDS.includes(alert.kind)
        ? lateButtons(core, alert, game.id, ref, dm)
        : game && GAME_KINDS.includes(alert.kind) && !dm
          ? [
              {
                type: 2,
                style: 2,
                label: "Manage Game",
                custom_id: `tm:alert:${ref}:manage`,
              },
            ]
          : game && GAME_KINDS.includes(alert.kind) && dm
            ? [
                {
                  type: 2,
                  style: 2,
                  label: "I'm On It",
                  custom_id: `tm:alert:${ref}:manage`,
                },
                {
                  type: 2,
                  style: 5,
                  label: "Open Game",
                  url: webUrl(`/games/${game.id}`),
                },
              ]
            : [
                {
                  type: 2,
                  style: 5,
                  label: game && dm ? "Open Game" : "Open Dashboard",
                  url: webUrl(
                    game && dm
                      ? `/games/${game.id}`
                      : `/teams/${alert.team_id}`,
                  ),
                },
              ];
  const message = richMessage(
    title,
    lines,
    [{ type: 1, components: buttons }],
    [],
    resolved ? GREY : AMBER,
  );
  if (!alert.mention || dm || resolved) return message;
  const users = currentCa(core, alert.team_id).map((c) => `<@${c.discordId}>`);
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

const alertPost: PostKind = {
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
      users: currentCa(core, alert.team_id).map((c) => c.discordId),
    };
  },
};

/** The status card of a game: the Manage Game header, edited in place as answers and the lineup change. */
const movedLine = (game: CardGame) => {
  const { previous_starts_at: was, moved_at: at } = game as CardGame & {
    previous_starts_at?: number | null;
    moved_at?: number | null;
  };
  return game.status === "scheduled" && was && at
    ? `${textEmoji("game_moved")} Moved from <t:${was}:f>`
    : "";
};
function statusMessage(core: Core, gameId: string, dm = false): Message | null {
  const game = gameOf(core, gameId);
  if (!game) return null;
  const { title, status } = header(core, game, game.status === "scheduled");
  const lines = [
    game.status !== "scheduled" ? calledOffStatus(game) : status,
    movedLine(game),
  ].filter(Boolean);
  return richMessage(
    title,
    lines,
    [
      {
        type: 1,
        components: [
          dm
            ? {
                type: 2,
                style: 5,
                label: "Open Game",
                url: webUrl(`/games/${game.id}`),
              }
            : {
                type: 2,
                style: 2,
                label: "Manage Game",
                custom_id: `tm:game:${game.id}:manage`,
              },
        ],
      },
    ],
    [],
    game.status !== "scheduled" ? GREY : AMBER,
  );
}

const statusGame = (post: Post) => post.id.split(":")[1] ?? "";
const statusPost: PostKind = {
  render: (core, post) => statusMessage(core, statusGame(post)),
  phase(core, post) {
    const game = gameOf(core, statusGame(post));
    if (!game) return "gone";
    const { title, status } = header(core, game, game.status === "scheduled");
    return fnv(`${title}|${status}|${game.status}|${movedLine(game)}`);
  },
  edges(core, post) {
    const game = gameOf(core, statusGame(post));
    return game && game.starts_at * 1000 > Date.now()
      ? [game.starts_at * 1000]
      : [];
  },
};
export const ALERT_POSTS = {
  [ALERT_POST]: alertPost,
  [STATUS_POST]: statusPost,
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
  const names = people(sql);
  const lateNow = new Set<string>();
  for (const game of upcoming(core, now)) {
    const live = game.status === "scheduled" && game.starts_at > now;
    const published = game.card_message !== null;
    const away = game.starts_at - now;
    const base = { teamId: game.team_id, gameId: game.id, now } as const;
    const vs = versus(game);
    if (live && published && away <= 72 * HOUR) {
      const goalie = goalieOut(core, game, names);
      if (goalie) {
        mark("goalie-out", game);
        raiseAlert(core, {
          ...base,
          kind: "goalie-out",
          mention: true,
          title: `Goalie out · ${vs}`,
          lines: [
            `${textEmoji("goalie_start")} ${goalie.number ? `${goalie.number} ` : ""}${escapeMarkdown(goalie.name)} dropped out · <t:${goalie.at}:t>`,
          ],
        });
      }
    }
    if (live && published && away <= 48 * HOUR) {
      const need = gameSettings(sql, game.team_id).min_dressed;
      const inCount = sql
        .exec<{ n: number }>(
          "SELECT COUNT(*) AS n FROM availability WHERE game_id = ? AND status = 'in'",
          game.id,
        )
        .one().n;
      if (inCount < need) {
        mark("below-min", game);
        raiseAlert(core, {
          ...base,
          kind: "below-min",
          mention: true,
          title: `Below ${need} players · ${vs}`,
          lines: [
            `${textEmoji("answer_in")} In ${inCount} · need ${need} · ${clock(game.starts_at)}`,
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
        title: `${textEmoji("game_moved")} Moved · ${vs}`,
        lines: [
          `Now <t:${game.starts_at}:F>`,
          ...(game.previous_starts_at
            ? [`Was <t:${game.previous_starts_at}:f>`]
            : []),
        ],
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
        title: `${calledOffStatus(game)} · ${vs}`,
        lines: [`Was <t:${game.starts_at}:f>`],
      });
    }
    const roster = live && published ? readRoster(sql, game.id) : null;
    if (roster) {
      const mark = markPerson(core, game.team_id);
      for (const late of lateChanges(roster)) {
        lateNow.add(`${late.kind}|${game.id}|${late.personId}`);
        const answeredAt = sql
          .exec<{ set_at: number }>(
            "SELECT set_at FROM availability WHERE game_id = ? AND person_id = ?",
            game.id,
            late.personId,
          )
          .toArray()[0]?.set_at;
        if (late.kind === "late-out") {
          const fit = fillFor(sql, roster, late.slot);
          raiseAlert(core, {
            ...base,
            kind: "late-out",
            key: late.personId,
            mention: true,
            title: `Late out · ${vs}`,
            lines: [
              `${textEmoji("answer_out")} ${mark(late.personId)} dropped out${answeredAt ? ` · <t:${answeredAt}:t>` : ""}`,
              ...(fit
                ? [
                    `${textEmoji("roster_spare")} ${mark(fit.personId)} → ${slotWords(late.slot)}`,
                  ]
                : []),
            ],
          });
        } else
          raiseAlert(core, {
            ...base,
            kind: "late-in",
            key: late.personId,
            mention: false,
            title: `${mark(late.personId)} is in after the lineup · ${vs}`,
            lines: [
              `${textEmoji("lineup_published")} Lineup out <t:${roster.publishedAt}:t>${answeredAt ? ` · answered <t:${answeredAt}:t>` : ""}`,
            ],
          });
      }
    }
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
        title: `Could not post · ${vs}`,
        lines: [
          `The Who's in card could not be posted in ${channel ? `<#${channel}>` : "the team channel"}`,
        ],
      });
    }
  }
  // A late change nobody has to deal with any more (filled, kept off, answered again) clears.
  for (const alert of sql
    .exec<AlertRow>(
      "SELECT * FROM ca_alerts WHERE resolved_at IS NULL AND kind IN ('late-out', 'late-in')",
    )
    .toArray())
    if (
      detailOf(alert).key &&
      !lateNow.has(`${alert.kind}|${alert.game_id}|${detailOf(alert).key}`)
    )
      resolveAlert(core, alert.id, now);
  for (const alert of sql
    .exec<AlertRow>(
      `SELECT * FROM ca_alerts WHERE resolved_at IS NULL AND kind IN (${STATE_KINDS.map(() => "?").join(",")})`,
      ...STATE_KINDS,
    )
    .toArray())
    if (!present.has(`${alert.kind}|${alert.team_id}|${alert.game_id}`))
      resolveAlert(core, alert.id, now);
}

/** The last In goalie going Out: a goalie (first choice Goalie) who was In, is now Out, with none In. */
function goalieOut(
  core: Core,
  game: CardGame,
  names: Map<string, { name: string; number: string }>,
): { name: string; number: string; at: number } | undefined {
  const sql = core.storage.sql;
  const goalies = new Set(
    sql
      .exec<{ person_id: string }>(
        "SELECT person_id FROM position_ranks WHERE position = 'G' AND rank = 1",
      )
      .toArray()
      .map((row) => row.person_id),
  );
  const answers = sql
    .exec<{ person_id: string; status: string; set_at: number }>(
      "SELECT person_id, status, set_at FROM availability WHERE game_id = ?",
      game.id,
    )
    .toArray()
    .filter((row) => goalies.has(row.person_id));
  if (answers.some((row) => row.status === "in")) return undefined;
  const dropped = answers
    .filter(
      (row) =>
        row.status === "out" &&
        sql
          .exec(
            "SELECT 1 FROM availability_log WHERE game_id = ? AND person_id = ? AND status = 'in' LIMIT 1",
            game.id,
            row.person_id,
          )
          .toArray().length,
    )
    .sort((a, b) => b.set_at - a.set_at)[0];
  if (!dropped) return undefined;
  const person = names.get(dropped.person_id);
  return {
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
type RouteState = { note: "permission" | "channel"; at: number };
const stateKey = (teamId: string) => `ca-thread-state:${teamId}`;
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
const failUntil = (core: Core, teamId: string) => {
  const state = core.storage.kv.get<FailState>(failKey(teamId));
  return state ? state.at + Math.min(HOUR, 60 * 2 ** (state.n - 1)) : 0;
};

/** Why a team has no Captains thread, for the manager; undefined while the thread works or has not been needed. */
export const caThreadNote = (
  core: Core,
  teamId: string,
): RouteState["note"] | undefined =>
  core.storage.kv.get<RouteState>(stateKey(teamId))?.note;

/** Check again: forget a missing permission so the next tick tries the thread. */
export const checkThreadAgain = (core: Core, teamId: string) => {
  core.storage.kv.delete(stateKey(teamId));
};

const threadRow = (core: Core, teamId: string) =>
  core.storage.sql
    .exec<{ thread_id: string }>(
      "SELECT thread_id FROM ca_threads WHERE team_id = ?",
      teamId,
    )
    .toArray()[0]?.thread_id;

const confirmedTeam = (core: Core, teamId: string) =>
  core.storage.sql
    .exec<TeamRoute>(
      `SELECT id, name, CASE WHEN channel_id IS NOT NULL AND channel_confirmed_at IS NOT NULL AND channel_conflict IS NULL THEN channel_id END AS channel_id
       FROM teams WHERE id = ? AND archived_at IS NULL`,
      teamId,
    )
    .toArray()[0];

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
  owner_id?: string;
  thread_metadata?: { archived?: boolean };
};

/**
 * The team's Captains thread, or null when the DM fallback applies. Creation is idempotent: an
 * existing thread is checked (and unarchived), a deleted one is forgotten and made again. Only
 * the stored thread id is ever used, and only while the bot is the thread's owner: a thread that
 * merely has the right name, or that someone else made, is never adopted. A missing permission is
 * remembered, so it is looked at again after an hour or on Check again, never in a loop.
 */
async function ensureThread(
  core: Core,
  team: TeamRoute,
  now: number,
): Promise<string | null> {
  const { env, league } = core;
  if (!env || !league || !team.channel_id) return null;
  const token = env.DISCORD_BOT_TOKEN;
  const sql = core.storage.sql;
  const existing = threadRow(core, team.id);
  if (existing) {
    try {
      const thread = await discordRequest<ThreadInfo>(
        "GET",
        `/channels/${existing}`,
        undefined,
        token,
      );
      if (thread?.owner_id !== env.DISCORD_APPLICATION_ID) {
        sql.exec("DELETE FROM ca_threads WHERE team_id = ?", team.id);
        sql.exec("DELETE FROM ca_thread_members WHERE team_id = ?", team.id);
      } else {
        if (thread.thread_metadata?.archived)
          await discordRequest(
            "PATCH",
            `/channels/${existing}`,
            { archived: false },
            token,
          );
        return existing;
      }
    } catch (error) {
      if (
        !(error instanceof DiscordError) ||
        (error.status !== 404 && error.status !== 403)
      )
        throw error;
      sql.exec("DELETE FROM ca_threads WHERE team_id = ?", team.id);
      sql.exec("DELETE FROM ca_thread_members WHERE team_id = ?", team.id);
    }
  }
  const state = core.storage.kv.get<RouteState>(stateKey(team.id));
  if (state && now - state.at < RECHECK) return null;
  const guildId = league.guildId;
  const botId = env.DISCORD_APPLICATION_ID;
  let granted: bigint;
  try {
    const [member, roles, channel] = await Promise.all([
      discordRequest<{ roles: string[] }>(
        "GET",
        `/guilds/${guildId}/members/${botId}`,
        undefined,
        token,
      ),
      discordRequest<{ id: string; permissions: string }[]>(
        "GET",
        `/guilds/${guildId}/roles`,
        undefined,
        token,
      ),
      discordRequest<{ permission_overwrites?: ChannelOverwrite[] }>(
        "GET",
        `/channels/${team.channel_id}`,
        undefined,
        token,
      ),
    ]);
    granted = channelPermissions(
      guildId,
      botId,
      member?.roles ?? [],
      roles ?? [],
      channel?.permission_overwrites ?? [],
    );
  } catch (error) {
    if (
      error instanceof DiscordError &&
      (error.status === 403 || error.status === 404)
    ) {
      core.storage.kv.put<RouteState>(stateKey(team.id), {
        note: "channel",
        at: now,
      });
      return null;
    }
    throw error;
  }
  if (!hasThreadPermissions(granted)) {
    core.storage.kv.put<RouteState>(stateKey(team.id), {
      note: "permission",
      at: now,
    });
    return null;
  }
  const name = `${team.name} C/A`.slice(0, 100);
  let thread: string | undefined;
  try {
    thread = (
      await discordRequest<{ id: string }>(
        "POST",
        `/channels/${team.channel_id}/threads`,
        {
          name,
          type: 12,
          invitable: false,
          auto_archive_duration: 10080,
        },
        token,
      )
    )?.id;
  } catch (error) {
    if (error instanceof DiscordError && error.status === 403) {
      core.storage.kv.put<RouteState>(stateKey(team.id), {
        note: "permission",
        at: now,
      });
      return null;
    }
    throw error;
  }
  if (!thread) throw new Error("Discord returned no thread");
  sql.exec(
    "INSERT OR REPLACE INTO ca_threads (team_id, thread_id, created_at) VALUES (?, ?, ?)",
    team.id,
    thread,
    now,
  );
  core.storage.kv.delete(stateKey(team.id));
  rehome(core, team.id, thread);
  return thread;
}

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
): Promise<Set<string>> {
  const token = core.env?.DISCORD_BOT_TOKEN;
  const sql = core.storage.sql;
  const want = new Set(currentCa(core, teamId).map((c) => c.discordId));
  const have = new Set(
    sql
      .exec<{ user_id: string }>(
        "SELECT user_id FROM ca_thread_members WHERE team_id = ?",
        teamId,
      )
      .toArray()
      .map((row) => row.user_id),
  );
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
    sql.exec(
      "INSERT OR IGNORE INTO ca_thread_members (team_id, user_id) VALUES (?, ?)",
      teamId,
      user,
    );
    have.add(user);
  }
  for (const user of [...have].filter((id) => !want.has(id)).sort()) {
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
    sql.exec(
      "DELETE FROM ca_thread_members WHERE team_id = ? AND user_id = ?",
      teamId,
      user,
    );
    have.delete(user);
  }
  return have;
}

// ---- Dispatch ----

type Work = {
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
      work = { alerts: [], statuses: [], failed: [], members: false };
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
  for (const game of upcoming(core, now))
    if (
      game.status === "scheduled" &&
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
              post.id.split(":")[1] ?? "",
            )
            .toArray()[0]?.team_id;
    if (teamId) of(teamId).failed.push(post.id);
  }
  for (const row of sql
    .exec<{ team_id: string }>("SELECT team_id FROM ca_threads")
    .toArray()) {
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

/** When a message goes out: at once, or after quiet hours; an urgent alert for a game within 12 h goes at once. */
function dueAt(
  core: Core,
  now: number,
  urgentFor?: { alert: AlertRow; game?: CardGame },
): number {
  const quiet = quietTimes(core);
  if (!quiet) return now;
  if (urgentFor) {
    const { alert, game } = urgentFor;
    if (
      alert.mention &&
      URGENT.includes(alert.kind) &&
      game &&
      game.starts_at - now <= 12 * HOUR
    )
      return now;
  }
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

/** Queues the message to each C/A who is not in the thread; one DM each, once. */
function sendDms(
  core: Core,
  subject: string,
  idPrefix: string,
  message: Message,
  recipients: Ca[],
  at: number,
) {
  const sent = new Set(core.storage.kv.get<string[]>(dmKey(subject)) ?? []);
  for (const ca of recipients) {
    if (sent.has(ca.discordId)) continue;
    enqueueNotice(core.storage, {
      id: `${idPrefix}:${ca.discordId}`,
      userId: ca.discordId,
      message,
      module: "team",
      at: at * 1000,
    });
    sent.add(ca.discordId);
  }
  core.storage.kv.put(dmKey(subject), [...sent].sort());
}

/** An urgent alert held for quiet hours goes out as soon as its game comes within 12 h (design 8.4): the hold is judged again every tick. */
function releaseHeld(core: Core, now: number) {
  const sql = core.storage.sql;
  const held = sql
    .exec<{ id: string }>(
      "SELECT id FROM posts WHERE module = 'team' AND kind = ? AND active = 1 AND message_id IS NULL AND publish_at > ?",
      ALERT_POST,
      now * 1000,
    )
    .toArray();
  for (const post of held) {
    const alertId = post.id.slice("ca:".length);
    const alert = findAlert(core, alertId);
    const game = alert && gameOf(core, alert.game_id);
    if (
      !alert ||
      alert.resolved_at ||
      !alert.mention ||
      !URGENT.includes(alert.kind) ||
      !game ||
      game.starts_at - now > 12 * HOUR
    )
      continue;
    sql.exec(
      "UPDATE posts SET publish_at = ?, next_attempt = 0 WHERE id = ?",
      now * 1000,
      post.id,
    );
    sql.exec(
      "UPDATE notices SET next_attempt = ? WHERE id LIKE ? AND next_attempt > ?",
      now * 1000,
      `ca:${alertId}:%`,
      now * 1000,
    );
  }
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
    const outside = ca.filter((c) => !members.has(c.discordId));
    for (const alert of work.alerts) {
      const game = gameOf(core, alert.game_id);
      const at = dueAt(core, now, { alert, game });
      if (thread) {
        addPost(
          core,
          `ca:${alert.id}`,
          ALERT_POST,
          thread,
          at,
          (game?.starts_at ?? now + 7 * DAY) + DAY,
        );
        if (outside.length)
          sendDms(
            core,
            alert.id,
            `ca:${alert.id}`,
            alertMessage(core, alert, true),
            outside,
            at,
          );
      } else
        sendDms(
          core,
          alert.id,
          `ca:${alert.id}`,
          alertMessage(core, alert, true),
          ca,
          at,
        );
    }
    for (const game of work.statuses) {
      const at = dueAt(core, now);
      const expires = game.starts_at + 7 * DAY;
      if (thread) {
        addPost(core, `ca:${game.id}:status`, STATUS_POST, thread, at, expires);
        if (outside.length) {
          const message = statusMessage(core, game.id, true);
          if (message)
            sendDms(
              core,
              `${game.id}:status`,
              `ca:${game.id}:status`,
              message,
              outside,
              at,
            );
        }
      } else {
        const message = statusMessage(core, game.id, true);
        if (message)
          sendDms(
            core,
            `${game.id}:status`,
            `ca:${game.id}:status`,
            message,
            ca,
            at,
          );
      }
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
        const gameId = postId.split(":")[1] ?? "";
        const message = statusMessage(core, gameId, true);
        if (message)
          sendDms(core, `${gameId}:status`, postId, message, ca, now);
      } else {
        const alert = findAlert(core, postId.slice(3));
        if (alert)
          sendDms(
            core,
            alert.id,
            postId,
            alertMessage(core, alert, true),
            ca,
            now,
          );
      }
    }
  }
}

/** When the alarm must come for C/A work: at once while something is pending, else at the next 72, 48 or 12 h edge of a game with a card. */
export function alertWakes(core: Core, now: number): number[] {
  if (!quietTimes(core)) return [];
  const times: number[] = [];
  if (pending(core, now).size) times.push(now * 1000);
  // A team in backoff and a person waiting to be added again wake the step when the wait ends.
  for (const [key] of core.storage.kv.list({ prefix: "ca-fail:" }))
    times.push(failUntil(core, key.slice("ca-fail:".length)) * 1000);
  for (const [, state] of core.storage.kv.list<AddState>({ prefix: "ca-add:" }))
    if (state.n < ADD_TRIES) times.push((state.at + RECHECK) * 1000);
  for (const game of upcoming(core, now)) {
    if (game.status !== "scheduled" || game.card_message === null) continue;
    for (const edge of [72, 48, 12])
      if (game.starts_at - edge * HOUR > now)
        times.push((game.starts_at - edge * HOUR) * 1000);
  }
  return times;
}

/** A DM about an alert already resolved is not sent; a status snapshot always is. */
export function alertNoticeReady(
  core: Core,
  noticeId: string,
): "send" | "drop" {
  const body = noticeId.slice("ca:".length);
  if (body.includes(":status:")) return "send";
  const alert = findAlert(core, body.slice(0, body.lastIndexOf(":")));
  return alert && alert.resolved_at === null ? "send" : "drop";
}

// ---- The alert's Manage Game button ----

const findByRef = (core: Core, ref: string) =>
  core.storage.sql
    .exec<AlertRow>("SELECT * FROM ca_alerts ORDER BY created_at DESC, id DESC")
    .toArray()
    .find((row) => alertRef(row.id) === ref);

/** Retry on a Could not post alert (`tm:alert:<ref>:retry`): the failed card is queued again; only the team's Captain or Alternate. */
export const alertRetry: TeamHandler = (context) => {
  const { core, i, actor, target } = context;
  const sql = core.storage.sql;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const alert = findByRef(core, target.subject);
    if (!alert?.game_id)
      return privateReply("Alert not found", refusalRows(context.dm));
    const seat = standing(context, actor);
    const rank = seat
      ? effectiveRank(
          sql,
          rankRoles(core),
          seat.personId,
          alert.team_id,
          actor.roles,
        )
      : null;
    if (!seat || (rank !== "captain" && rank !== "alternate"))
      return privateReply(CA_ONLY, refusalRows(context.dm));
    try {
      retryGamePost(
        sql,
        { access: context.access, rank: seat.who.rank, actorId: actor.id },
        Math.floor(Date.now() / 1000),
        alert.game_id,
        "card",
      );
    } catch (error) {
      if (error instanceof InputError)
        return privateReply(error.message, refusalRows(context.dm));
      throw error;
    }
    return privateMessage(
      richMessage(
        `${textEmoji("sync")} Posting the Who's in card again`,
        [],
        [],
        [],
        GREY,
      ),
    );
  });
};

/**
 * Manage Game on an alert (`tm:alert:<ref>:manage`). The first Captain or Alternate to press it
 * claims the alert and gets the game's panel; a later one is told who has it. A redelivered
 * press replays its first reply.
 */
export const alertManage: TeamHandler = (context) => {
  const { core, i, actor, target } = context;
  const sql = core.storage.sql;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const alert = findByRef(core, target.subject);
    if (!alert) return privateReply("Alert not found", refusalRows(context.dm));
    const seat = standing(context, actor);
    const rank = seat
      ? effectiveRank(
          sql,
          rankRoles(core),
          seat.personId,
          alert.team_id,
          actor.roles,
        )
      : null;
    if (!seat || (rank !== "captain" && rank !== "alternate"))
      return privateReply(CA_ONLY, refusalRows(context.dm));
    const now = Math.floor(Date.now() / 1000);
    const claim = claimAlert(core, alert.id, seat.personId, now);
    const gameId = alert.game_id;
    const panel = () => {
      if (!gameId) return privateReply("Game not found", refusalRows(false));
      const opened = MANAGE_HANDLERS.manage?.({
        ...context,
        target: { scope: "game", subject: gameId, action: "manage" },
      }) as { data?: object };
      return { ...opened, type: 4 };
    };
    if (claim && !claim.won && claim.by && claim.by !== seat.personId) {
      const name = people(sql).get(claim.by)?.name ?? "A Captain";
      const holder = currentCa(core, alert.team_id).find(
        (c) => c.personId === claim.by,
      );
      return privateMessage(
        richMessage(
          `${holder ? `${rankEmoji(holder.rank)} ` : ""}${escapeMarkdown(name)} is on it`,
          [`<t:${claim.alert.claimed_at}:t>`],
          gameId
            ? [
                {
                  type: 1,
                  components: [
                    {
                      type: 2,
                      style: 2,
                      label: "Manage Game",
                      custom_id: `tm:game:${gameId}:manage`,
                    },
                  ],
                },
              ]
            : [],
        ),
      );
    }
    return panel();
  });
};

/**
 * The buttons of a late change (`tm:alert:<ref>:apply:<slot>`, `add-spare`, `keep-off`): Move In fills the open
 * place and publishes the update in one tap; Add as Spare and Keep Off stage the late player. Only the team's
 * Captain or Alternate; a redelivered press replays its first reply; the alert clears when the change is dealt with.
 */
export const alertLate: TeamHandler = (context) => {
  const { core, i, actor, target } = context;
  const sql = core.storage.sql;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const alert = findByRef(core, target.subject);
    if (!alert?.game_id)
      return privateReply("Alert not found", refusalRows(context.dm));
    const seat = standing(context, actor);
    const rank = seat
      ? effectiveRank(
          sql,
          rankRoles(core),
          seat.personId,
          alert.team_id,
          actor.roles,
        )
      : null;
    if (!seat || (rank !== "captain" && rank !== "alternate"))
      return privateReply(CA_ONLY, refusalRows(context.dm));
    const now = Math.floor(Date.now() / 1000);
    const game = gameOf(core, alert.game_id);
    const manage = [
      {
        type: 1 as const,
        components: [
          {
            type: 2 as const,
            style: 2 as const,
            label: "Manage Game",
            custom_id: `tm:game:${alert.game_id}:manage`,
          },
        ],
      },
    ];
    const late = lateOf(core, alert);
    if (game?.status !== "scheduled" || game.starts_at <= now)
      return privateReply("The game has started", manage);
    if (!late) {
      resolveAlert(core, alert.id, now);
      return privateReply("Already dealt with", manage);
    }
    const roster = readRoster(sql, alert.game_id);
    if (!roster) return privateReply("Alert not found", refusalRows(false));
    try {
      let notice: string;
      if (target.action === "apply") {
        if (late.kind !== "late-out")
          throw new InputError("Already dealt with");
        applyFill(sql, game.id, seat.personId, roster.revision, late.slot, now);
        const fresh = readRoster(sql, game.id);
        publishLineup(core, game.id, seat.personId, fresh?.revision ?? -1, now);
        notice = `${textEmoji("lineup_published")} Lineup updated`;
      } else {
        if (late.kind !== "late-in") throw new InputError("Already dealt with");
        const keep = target.action === "keep-off";
        moveSlot(
          sql,
          game.id,
          seat.personId,
          late.slot,
          keep ? SCRATCH : SPARE,
          roster.revision,
          now,
        );
        notice = keep
          ? `${textEmoji("roster_scratch")} Kept off`
          : `${textEmoji("roster_spare")} Added as a spare`;
      }
      claimAlert(core, alert.id, seat.personId, now);
      resolveAlert(core, alert.id, now);
      return privateMessage(richMessage(notice, [], manage, [], GREY));
    } catch (error) {
      if (error instanceof InputError)
        return privateReply(error.message, manage);
      throw error;
    }
  });
};
