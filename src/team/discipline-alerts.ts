import {
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
} from "@discordjs/builders";
import { Temporal } from "@js-temporal/polyfill";
import {
  CA_ONLY,
  CHOOSE_REASON,
  DISC_ADD,
  DISC_ADDED,
  DISC_ADDED_BY,
  DISC_ADDED_ON,
  DISC_ALERT_GONE,
  DISC_APPEAL_DONE,
  DISC_APPEAL_LATE,
  DISC_APPEAL_RECORDED,
  DISC_APPEAL_SENT,
  DISC_CHECK,
  DISC_DATE,
  DISC_DISMISS,
  DISC_DISMISSED,
  DISC_EXPIRED,
  DISC_GAME,
  DISC_GAMES,
  DISC_LEAGUE_DECIDES,
  DISC_LEAGUE_POSTED,
  DISC_LENGTH,
  DISC_LIFTED,
  DISC_LIFTED_LINE,
  DISC_LIKELY,
  DISC_MY_GAMES,
  DISC_OVERTIME,
  DISC_PENALTY,
  DISC_PLAYER,
  DISC_REASON,
  DISC_REASONS,
  DISC_RULE,
  DISC_SERVED,
  DISC_SITS_OUT,
  DISC_SUSP_GONE,
  DISC_TODAY,
  DISC_UNLINKED,
  DISC_UNTIL_LEAGUE,
  DISC_UNTIL_LEAGUE_UP,
  DISC_WARNING_CHANGED_HERE,
  DISC_YESTERDAY,
  discAppealBy,
  discAppealDue,
  discBackFor,
  discLikelyGames,
  discSuspended,
  discSuspendedShort,
} from "../copy";
import { enqueueNotice } from "../core/delivery";
import { dateLabel } from "../core/game-clock";
import { runMutation } from "../core/ledger";
import type { Core } from "../core/module";
import { says } from "../discord/refusals";
import { escapeMarkdown, richMessage } from "../discord-layout";
import { modalValue, privateMessage, privateReply } from "../discord-ui";
import { textEmoji } from "../emojis";
import { InputError } from "../errors";
import type { Message } from "../protocol";
import { DEFAULT_TIMEZONE } from "../zones";
import { alertRef, claimAlert, raiseAlert, resolveAlert } from "./alerts";
import {
  appealOf,
  applyDisciplineAction,
  type SuspensionRow,
  todayIn,
} from "./discipline";
import { penaltiesOf } from "./discipline-record";
import { disciplineRows } from "./discipline-rows";
import { decideWarning, type Warning, warningById } from "./discipline-warning";
import type { TeamContext, TeamHandler } from "./discord";
import { refusalRows } from "./dm";
import { captainSeat, type Standing, standing as seatOf } from "./game-discord";
import { myGamesId } from "./my-games";
import { quietTimes } from "./posts";
import { dmBlocked } from "./profile";
import { ruleReply } from "./rules/discord";
import { seedRules } from "./rules/store";
import { servedCount, standing } from "./standing";
import { quietAdjust } from "./timing";

type Sql = SqlStorage;

const HOUR = 3600;
const DAY = 86400;
/** The appeal reminder goes at noon, two days before the deadline. */
const APPEAL_LEAD_DAYS = 2;
const RECENT = 7 * DAY;
const GREY = 0x747f8d;
const AMBER = 0xdb8e3c;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const lengthWords = (row: Pick<SuspensionRow, "games" | "open_ended">) =>
  row.open_ended === 1 || row.games === null
    ? DISC_UNTIL_LEAGUE
    : plural(row.games, "game");

/** A calendar date as one instant, at noon in the server's zone, so every reader sees the same day. */
const noon = (date: string, zone: string) =>
  Temporal.PlainDate.from(date).toZonedDateTime({
    timeZone: zone,
    plainTime: "12:00",
  }).epochMilliseconds / 1000;

const nameOf = (sql: Sql, personId: string) =>
  escapeMarkdown(
    sql
      .exec<{ name: string }>("SELECT name FROM people WHERE id = ?", personId)
      .toArray()[0]?.name ?? DISC_PLAYER,
  );

const versus = (sql: Sql, gameId: string) => {
  const game = sql
    .exec<{ opponent: string | null; starts_at: number }>(
      "SELECT opponent, starts_at FROM games WHERE id = ?",
      gameId,
    )
    .toArray()[0];
  return game
    ? {
        at: game.starts_at,
        name: game.opponent ? `vs ${escapeMarkdown(game.opponent)}` : DISC_GAME,
      }
    : undefined;
};

/** `vs Pucks <t:D> · vs Owls <t:D>` for the games a suspension covers. */
const sitsOut = (sql: Sql, covered: string[]) =>
  covered
    .slice(0, 3)
    .flatMap((id) => versus(sql, id) ?? [])
    .map((g) => `${g.name} <t:${g.at}:D>`)
    .join(" · ");

const noticeOnce = (
  core: Core,
  notice: { id: string; userId: string; message: Message; at: number },
) => {
  const key = `disc-dm:${notice.id}`;
  if (core.storage.kv.get(key) !== undefined) return;
  enqueueNotice(core.storage, {
    ...notice,
    ring: "dm.suspension",
    startsAt: null,
    module: "team",
    at: notice.at * 1000,
  });
  core.storage.kv.put(key, 1);
};

const discordIdOf = (sql: Sql, personId: string) =>
  sql
    .exec<{ discord_id: string }>(
      "SELECT discord_id FROM profiles WHERE person_id = ? LIMIT 1",
      personId,
    )
    .toArray()[0]?.discord_id;

const dmId = (guildId: string, subject: string, action: string) =>
  `tm:dm:${guildId}:${subject}:${action}`;

// ---- The player's messages ----

function suspensionDm(
  sql: Sql,
  guildId: string,
  row: SuspensionRow,
  zone: string,
  covered: string[],
): Message {
  const lines = [
    row.source === "league"
      ? `${textEmoji("league")} ${DISC_LEAGUE_POSTED} <t:${noon(row.on_date, zone)}:D>`
      : `${textEmoji("rank_c")} ${DISC_ADDED_BY} · <t:${noon(row.on_date, zone)}:D>`,
  ];
  const out = sitsOut(sql, covered);
  if (out) lines.push(`${textEmoji("calendar")} ${DISC_SITS_OUT} ${out}`);
  const deadline = appealOf(sql, row).deadline;
  if (deadline)
    lines.push(
      `${textEmoji("appeal")} ${discAppealBy(`<t:${noon(deadline, zone)}:D>`)}`,
    );
  return richMessage(
    `${textEmoji("susp_active")} ${discSuspended(lengthWords(row))}`,
    lines,
    [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 2,
            label: DISC_RULE,
            custom_id: dmId(guildId, row.id, "rules"),
          },
          {
            type: 2,
            style: 2,
            label: DISC_MY_GAMES,
            custom_id: myGamesId({ dm: true, guildId }),
          },
        ],
      },
    ],
    [],
    AMBER,
  );
}

function liftedDm(sql: Sql, guildId: string, row: SuspensionRow): Message {
  const next = sql
    .exec<{ id: string }>(
      "SELECT id FROM games WHERE team_id = ? AND kind IN ('game','playoff') AND status = 'scheduled' AND archived_at IS NULL AND starts_at > ? ORDER BY starts_at, id LIMIT 1",
      row.team_id,
      row.lifted_at ?? 0,
    )
    .toArray()[0];
  const game = next && versus(sql, next.id);
  return richMessage(
    DISC_LIFTED,
    [
      ...(game ? [`${textEmoji("game")} ${game.name} · <t:${game.at}:D>`] : []),
      DISC_LIFTED_LINE,
    ],
    [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 2,
            label: DISC_MY_GAMES,
            custom_id: myGamesId({ dm: true, guildId }),
          },
        ],
      },
    ],
    [],
    GREY,
  );
}

function servedDm(sql: Sql, guildId: string, row: SuspensionRow): Message {
  const next = sql
    .exec<{ id: string }>(
      "SELECT id FROM games WHERE team_id = ? AND kind IN ('game','playoff') AND status = 'scheduled' AND archived_at IS NULL AND starts_at > ? ORDER BY starts_at, id LIMIT 1",
      row.team_id,
      Math.floor(Date.now() / 1000),
    )
    .toArray()[0];
  const game = next && versus(sql, next.id);
  return richMessage(
    `${textEmoji("susp_served")} ${DISC_SERVED}`,
    game
      ? [`${textEmoji("game")} ${discBackFor(game.name)} · <t:${game.at}:f>`]
      : [],
    [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 2,
            label: DISC_MY_GAMES,
            custom_id: myGamesId({ dm: true, guildId }),
          },
        ],
      },
    ],
    [],
    GREY,
  );
}

function appealDm(
  sql: Sql,
  guildId: string,
  row: SuspensionRow,
  deadline: string,
  zone: string,
  covered: string[],
): Message {
  const game = covered[0] ? versus(sql, covered[0]) : undefined;
  return richMessage(
    `${textEmoji("appeal")} ${discAppealBy(`<t:${noon(deadline, zone)}:D>`)}`,
    [
      `${textEmoji("susp_active")} ${discSuspended(lengthWords(row))}${game ? ` · ${textEmoji("game")} ${game.name}` : ""}`,
    ],
    [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 2,
            label: DISC_APPEAL_SENT,
            custom_id: dmId(guildId, row.id, "appeal-sent"),
          },
          {
            type: 2,
            style: 2,
            label: DISC_RULE,
            custom_id: dmId(guildId, row.id, "appeals"),
          },
        ],
      },
    ],
    [],
    AMBER,
  );
}

// ---- Detection ----

const rowsOf = (sql: Sql, where: string, ...args: (string | number)[]) =>
  sql
    .exec<SuspensionRow>(`SELECT * FROM suspensions WHERE ${where}`, ...args)
    .toArray();

/**
 * Forgets the "sent" flags of a suspension that has ended, so they do not pile up: the flags of one no longer in force
 * go at once, and a lifted one's own flag when its three days are over. A restored suspension is then told again.
 */
function forgetEnded(core: Core, now: number) {
  const sql = core.storage.sql;
  for (const [key] of core.storage.kv.list({ prefix: "disc-dm:" })) {
    const [, kind, id] = key.split(":");
    const row = sql
      .exec<{ state: string; lifted_at: number | null }>(
        "SELECT state, lifted_at FROM suspensions WHERE id = ?",
        id ?? "",
      )
      .toArray()[0];
    const ended =
      kind === "lift"
        ? row?.state !== "lifted" || (row?.lifted_at ?? 0) <= now - 3 * DAY
        : row?.state !== "active";
    if (ended) core.storage.kv.delete(key);
  }
}

/**
 * Raises, updates and clears the discipline alerts, and queues the player's messages (design 18.6, 8.7). Each is judged
 * from the stored state, and each message has an id of its own cause, so a repeat run or a redelivery sends nothing twice.
 * The player hears what the league decided, never an early warning (D26).
 */
export function detectDiscipline(core: Core, now: number) {
  const quiet = quietTimes(core);
  if (!quiet) return;
  seedRules(core.storage);
  const sql = core.storage.sql;
  const zone = quiet.timeZone;
  const guildId = core.storage.kv.get<string>("guild-id");
  const today = todayIn(now, zone).toString();
  const wanted = new Set<string>();
  const want = (kind: string, key: string) => wanted.add(`${kind}|${key}`);
  const at = quietAdjust(
    now,
    undefined,
    zone,
    quiet.team.quietStart,
    quiet.team.quietEnd,
  );
  const send = (
    id: string,
    personId: string,
    message: () => Message,
    when = at,
  ) => {
    if (!guildId) return;
    // A message skipped because the player cannot be reached is not sent later, when it would be stale.
    const skipped = `disc-dm:${id}:skipped`;
    if (core.storage.kv.get(skipped) !== undefined) return;
    const to = discordIdOf(sql, personId);
    if (!to || dmBlocked(sql, personId)) {
      core.storage.kv.put(skipped, 1);
      return;
    }
    noticeOnce(core, {
      id: `${id}:${to}`,
      userId: to,
      message: message(),
      at: when,
    });
  };

  forgetEnded(core, now);

  for (const row of rowsOf(sql, "state = 'active'")) {
    const personId = row.person_id;
    const item = standing(sql, personId).items.find((i) => i.id === row.id);
    const covered = item?.covered ?? [];
    const first = covered[0] ? versus(sql, covered[0]) : undefined;
    const name = nameOf(sql, personId);
    const teamId = row.team_id;
    if (teamId) want("suspension", `susp:${row.id}`);
    const lines = [
      row.source === "league"
        ? `${textEmoji("league")} ${DISC_LEAGUE_POSTED} <t:${noon(row.on_date, zone)}:D>`
        : `${textEmoji("rank_c")} ${DISC_ADDED_ON} <t:${noon(row.on_date, zone)}:D>`,
    ];
    const out = sitsOut(sql, covered);
    if (out) lines.push(`${textEmoji("calendar")} ${DISC_SITS_OUT} ${out}`);
    if (teamId)
      raiseAlert(core, {
        kind: "suspension",
        teamId,
        key: `susp:${row.id}`,
        title: `${textEmoji("susp_active")} ${name} · ${discSuspendedShort(lengthWords(row))}`,
        lines,
        mention: !!first && first.at - now <= 72 * HOUR,
        now,
      });
    if (guildId) {
      const shape = `${row.games ?? "u"}|${row.on_date}`;
      send(`disc:${row.id}:${shape}`, personId, () =>
        suspensionDm(sql, guildId, row, zone, covered),
      );
      if (
        !row.open_ended &&
        row.games !== null &&
        servedCount(sql, row.id) >= row.games &&
        !sql
          .exec(
            "SELECT 1 FROM suspension_rules WHERE suspension_id=? AND json_extract(resolved,'$.closedBy')='rules'",
            row.id,
          )
          .toArray().length
      )
        send(`served:${row.id}`, personId, () => servedDm(sql, guildId, row));
    }
    const appeal = appealOf(sql, row);
    if (appeal.deadline && !row.appeal_sent_on) {
      const remindAt = noon(
        Temporal.PlainDate.from(appeal.deadline)
          .subtract({ days: APPEAL_LEAD_DAYS })
          .toString(),
        zone,
      );
      if (now >= remindAt && today <= appeal.deadline) {
        const due = noon(appeal.deadline, zone);
        if (teamId) {
          want("appeal-due", `appeal:${row.id}`);
          raiseAlert(core, {
            kind: "appeal-due",
            teamId,
            key: `appeal:${row.id}`,
            title: `${textEmoji("appeal")} ${discAppealDue(name)}`,
            lines: [`${discAppealBy(`<t:${due}:D>`)} · <t:${due}:R>`],
            mention: false,
            now,
          });
        }
        const deadline = appeal.deadline;
        if (guildId)
          send(
            `appeal:${row.id}`,
            personId,
            () => appealDm(sql, guildId, row, deadline, zone, covered),
            quietAdjust(
              Math.max(now, remindAt),
              undefined,
              zone,
              quiet.team.quietStart,
              quiet.team.quietEnd,
            ),
          );
      }
    }
  }

  // A suspension lifted a moment ago is told once, with the time it was lifted in the id.
  if (guildId)
    for (const row of rowsOf(
      sql,
      "state = 'lifted' AND lifted_at > ?",
      now - 3 * DAY,
    ))
      send(`lift:${row.id}:${row.lifted_at}`, row.person_id, () =>
        liftedDm(sql, guildId, row),
      );

  // An early warning is the product's guess: the Captains see it, the player does not.
  for (const event of sql
    .exec<{
      id: string;
      person_id: string;
      team_id: string;
      game_id: string;
      minimum: number | null;
      open_ended: number;
      version: number;
    }>(
      "SELECT id, person_id, team_id, game_id, minimum, open_ended, version FROM discipline_events WHERE warning = 'open'",
    )
    .toArray()) {
    want("suspension", `warn:${event.id}`);
    const game = versus(sql, event.game_id);
    raiseAlert(core, {
      kind: "suspension",
      teamId: event.team_id,
      gameId: event.game_id,
      key: `warn:${event.id}`,
      title: `${textEmoji("susp_likely")} ${DISC_LIKELY} · ${nameOf(sql, event.person_id)}`,
      lines: [
        ...(game
          ? [`${textEmoji("game")} ${game.name} · <t:${game.at}:D>`]
          : []),
        `${textEmoji("league_decides")} ${DISC_LEAGUE_DECIDES}${event.minimum ? ` · ${discLikelyGames(event.minimum, event.open_ended === 1)}` : ""}`,
      ],
      // Its Dismiss answers the warning as the message shows it.
      seen: event.version,
      mention: false,
      now,
    });
  }

  // A sheet penalty the product cannot classify or place on a player.
  for (const pen of sql
    .exec<{
      id: string;
      team_id: string;
      game_id: string;
      person_id: string | null;
      sheet_name: string;
      period: string;
      clock: string;
      infraction: string;
      class: string;
    }>(
      `SELECT p.id, p.team_id, p.game_id, p.person_id, p.sheet_name, p.period, p.clock, p.infraction, p.class
         FROM penalties p JOIN games g ON g.id = p.game_id
        WHERE p.superseded_at IS NULL AND (p.class = 'unknown' OR p.person_id IS NULL)
          AND g.archived_at IS NULL AND p.created_at > ?`,
      now - RECENT,
    )
    .toArray()) {
    want("penalty-check", `pen:${pen.id}`);
    const period =
      pen.period === "OT"
        ? DISC_OVERTIME
        : pen.period
          ? `${["", "1st", "2nd", "3rd"][Number(pen.period)] ?? pen.period} period`
          : "";
    const unlinked = pen.person_id === null;
    const what = escapeMarkdown(pen.infraction || DISC_PENALTY);
    raiseAlert(core, {
      kind: "penalty-check",
      teamId: pen.team_id,
      gameId: pen.game_id,
      key: `pen:${pen.id}`,
      title: unlinked
        ? `${textEmoji("link_suggested")} ${DISC_UNLINKED} · ${escapeMarkdown(pen.sheet_name || DISC_PLAYER)}`
        : `${textEmoji("pen_unknown")} ${DISC_CHECK} · ${nameOf(sql, pen.person_id as string)}`,
      lines: [
        [
          unlinked && pen.class !== "unknown"
            ? `${textEmoji(`pen_${pen.class}` as Parameters<typeof textEmoji>[0])} ${what}`
            : what,
          pen.clock,
          period,
        ]
          .filter(Boolean)
          .join(" · "),
      ],
      mention: false,
      now,
    });
  }

  // A cause that is gone ends its alert.
  for (const alert of sql
    .exec<{ id: string; kind: string; detail: string }>(
      "SELECT id, kind, detail FROM ca_alerts WHERE resolved_at IS NULL AND kind IN ('suspension','appeal-due','penalty-check')",
    )
    .toArray()) {
    const key = (JSON.parse(alert.detail) as { key?: string }).key ?? "";
    if (!wanted.has(`${alert.kind}|${key}`)) resolveAlert(core, alert.id, now);
  }
}

/** The next appeal reminder, and the end of an appeal's last day, when the alert must go. */
export function disciplineWakes(core: Core, now: number): number[] {
  const quiet = quietTimes(core);
  if (!quiet) return [];
  const sql = core.storage.sql;
  const times: number[] = [];
  for (const row of rowsOf(sql, "state = 'active' AND team_id IS NOT NULL")) {
    const { deadline } = appealOf(sql, row);
    if (!deadline || row.appeal_sent_on) continue;
    const remind = quietAdjust(
      noon(
        Temporal.PlainDate.from(deadline)
          .subtract({ days: APPEAL_LEAD_DAYS })
          .toString(),
        quiet.timeZone,
      ),
      undefined,
      quiet.timeZone,
      quiet.team.quietStart,
      quiet.team.quietEnd,
    );
    const end =
      Temporal.PlainDate.from(deadline)
        .add({ days: 1 })
        .toZonedDateTime(quiet.timeZone).epochMilliseconds / 1000;
    for (const at of [remind, end]) if (at > now) times.push(at * 1000);
  }
  return times;
}

/** A discipline DM about a cause that has gone is not sent: an appeal already recorded, a suspension no longer in force. */
export function disciplineNoticeReady(
  core: Core,
  noticeId: string,
): "send" | "drop" {
  const sql = core.storage.sql;
  const [kind, id = ""] = noticeId.split(":");
  const row = rowsOf(sql, "id = ?", id)[0];
  if (!row) return "drop";
  if (kind === "disc" || kind === "served" || kind === "appeal")
    if (row.state !== "active") return "drop";
  if (kind === "appeal" && row.appeal_sent_on) return "drop";
  if (kind === "lift" && row.state !== "lifted") return "drop";
  return "send";
}

export const isDisciplineNotice = (noticeId: string) =>
  /^(?:disc|lift|served|appeal):/.test(noticeId);

// ---- The Captains' and the player's controls ----

type Seat = {
  personId: string;
  who: {
    access: TeamContext["access"];
    rank: Standing["who"]["rank"];
    actorId: string;
  };
};

const alertOf = (core: Core, ref: string) =>
  core.storage.sql
    .exec<{
      id: string;
      team_id: string;
      resolved_at: number | null;
      detail: string;
    }>("SELECT id, team_id, resolved_at, detail FROM ca_alerts")
    .toArray()
    .find((row) => alertRef(row.id) === ref);

const keyOf = (detail: string) =>
  (JSON.parse(detail) as { key?: string }).key ?? "";

/** The caller as a Captain or Alternate of the team, or the private refusal. */
function leadOf(
  context: TeamContext,
  teamId: string,
): { seat: Seat } | { error: object } {
  const seat = captainSeat(context, teamId);
  if (!seat) return { error: privateReply(CA_ONLY, refusalRows(context.dm)) };
  return {
    seat: {
      personId: seat.personId,
      who: {
        access: context.access,
        rank: seat.who.rank,
        actorId: context.actor.id,
      },
    },
  };
}

const MARKS = DISC_REASONS;

const modal = (id: string, title: string, ...labels: LabelBuilder[]) => ({
  type: 9,
  data: new ModalBuilder()
    .setCustomId(id)
    .setTitle(title)
    .addLabelComponents(...labels)
    .toJSON(),
});
const select = (
  label: string,
  id: string,
  options: { label: string; value: string; default?: boolean }[],
) =>
  new LabelBuilder()
    .setLabel(label)
    .setStringSelectMenuComponent(
      new StringSelectMenuBuilder()
        .setCustomId(id)
        .setRequired(true)
        .addOptions(options),
    );

function addModal(
  ref: string,
  minimum: number | null,
  today: Temporal.PlainDate,
) {
  const days = Array.from({ length: 15 }, (_, back) =>
    today.subtract({ days: back }),
  );
  return modal(
    `tm:alert:${ref}:add-susp-submit`,
    DISC_ADD,
    select(DISC_LENGTH, "length", [
      { label: DISC_GAMES, value: "games", default: true },
      { label: DISC_UNTIL_LEAGUE_UP, value: "open" },
    ]),
    new LabelBuilder().setLabel(DISC_GAMES).setTextInputComponent(
      new TextInputBuilder()
        .setCustomId("games")
        .setStyle(1)
        .setRequired(false)
        .setMaxLength(2)
        .setValue(minimum ? String(minimum) : ""),
    ),
    select(
      DISC_DATE,
      "date",
      days.map((date, back) => ({
        label:
          back === 0
            ? DISC_TODAY
            : back === 1
              ? DISC_YESTERDAY
              : dateLabel(date, Temporal.Now.plainDateISO(DEFAULT_TIMEZONE)),
        value: date.toString(),
        default: back === 0,
      })),
    ),
  );
}

const warningOf = (core: Core, alert: { detail: string }) => {
  const id = keyOf(alert.detail);
  return id.startsWith("warn:")
    ? core.storage.sql
        .exec<{
          id: string;
          person_id: string;
          team_id: string;
          minimum: number | null;
          warning: string;
          basis: string;
          version: number;
          decided_by: string | null;
        }>(
          "SELECT id, person_id, team_id, minimum, warning, basis, version, decided_by FROM discipline_events WHERE id = ?",
          id.slice(5),
        )
        .toArray()[0]
    : undefined;
};

const confirmed = (title: string, dm: boolean, lines: string[] = []) =>
  privateMessage(richMessage(title, lines, refusalRows(dm), [], GREY));

/** Add suspension, Dismiss and Appeal sent on a discipline alert (`tm:alert:<ref>:<action>`), for the team's Captains and Alternates. */
export const disciplineAlert: TeamHandler = (context) => {
  const { core, i, target } = context;
  const sql = core.storage.sql;
  const action = target.action ?? "";
  const alert = alertOf(core, target.subject);
  if (!alert) return privateReply(DISC_ALERT_GONE, refusalRows(context.dm));
  const led = leadOf(context, alert.team_id);
  if ("error" in led) return led.error;
  const { seat } = led;
  const zone = quietTimes(core)?.timeZone ?? "America/Los_Angeles";
  const now = Math.floor(Date.now() / 1000);
  const warning = warningOf(core, alert);
  seedRules(core.storage);
  // A Dismiss from the message as it was, or from before versions, shows the warning as it is now.
  const moved = () => {
    if (warning?.warning !== "open" || target.arg === String(warning.version))
      return;
    const detail = JSON.parse(alert.detail) as {
      title: string;
      lines: string[];
      key: string;
    };
    return privateMessage(
      richMessage(
        DISC_WARNING_CHANGED_HERE,
        [
          detail.title,
          ...detail.lines,
          ...penaltiesOf(sql, warning.basis).map((p) =>
            escapeMarkdown(p.infraction),
          ),
        ],
        [
          {
            type: 1,
            components: disciplineRows(
              detail.key,
              target.subject,
              context.dm,
              warning.version,
            ),
          },
        ],
        [],
        GREY,
      ),
    );
  };
  const closed = () =>
    says(
      warning?.decided_by && warning.decided_by !== seat.who.actorId
        ? "beaten"
        : "settled",
      {},
    );
  if (action === "add-susp" || action === "dismiss") {
    if (warning?.warning !== "open")
      return privateReply(closed(), refusalRows(context.dm));
    return action === "dismiss"
      ? (moved() ??
          modal(
            `tm:alert:${target.subject}:dismiss-submit:${warning.version}`,
            DISC_DISMISS,
            select(
              DISC_REASON,
              "reason",
              MARKS.map(([value, label]) => ({ label, value })),
            ),
          ))
      : addModal(target.subject, warning.minimum, todayIn(now, zone));
  }
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    try {
      if (action === "dismiss-submit") {
        const reason = modalValue(i, "reason")?.values?.[0] ?? "";
        if (!MARKS.some(([value]) => value === reason))
          throw new InputError(`${CHOOSE_REASON}.`);
        if (warning?.warning !== "open")
          return privateReply(closed(), refusalRows(context.dm));
        const changed = moved();
        if (changed) return changed;
        decideWarning(
          core,
          { sql, who: seat.who, personId: seat.personId, now, zone },
          warningById(core, warning.id) as Warning,
          { decision: "keep", reason, version: warning.version },
        );
        return confirmed(DISC_DISMISSED, context.dm);
      }
      if (action === "add-susp-submit") {
        if (warning?.warning !== "open")
          return privateReply(closed(), refusalRows(context.dm));
        const open = modalValue(i, "length")?.values?.[0] === "open";
        decideWarning(
          core,
          { sql, who: seat.who, personId: seat.personId, now, zone },
          warningById(core, warning.id) as Warning,
          {
            decision: "apply",
            openEnded: open,
            games: open ? undefined : modalValue(i, "games")?.value,
            date: modalValue(i, "date")?.values?.[0],
          },
        );
        return confirmed(DISC_ADDED, context.dm);
      }
      if (action === "appeal-sent") {
        const key = keyOf(alert.detail);
        if (!key.startsWith("appeal:"))
          return privateReply(DISC_EXPIRED, refusalRows(context.dm));
        const id = key.slice("appeal:".length);
        return recordAppeal(context, seat, id, now, zone, alert.id);
      }
    } catch (error) {
      if (error instanceof InputError)
        return privateReply(
          error.message.replace(/\.$/, ""),
          refusalRows(context.dm),
        );
      throw error;
    }
    return privateReply(DISC_EXPIRED, refusalRows(context.dm));
  });
};

/** Records the appeal as sent today, for the player or a Captain or Alternate of the team; a deadline already past is said, not refused. */
function recordAppeal(
  context: TeamContext,
  seat: Seat,
  suspensionId: string,
  now: number,
  zone: string,
  alertId?: string,
) {
  const { core } = context;
  const sql = core.storage.sql;
  const row = rowsOf(sql, "id = ?", suspensionId)[0];
  if (!row) return privateReply(DISC_SUSP_GONE, refusalRows(context.dm));
  if (row.appeal_sent_on)
    return privateReply(DISC_APPEAL_DONE, refusalRows(context.dm));
  const deadline = appealOf(sql, row).deadline;
  applyDisciplineAction(
    { sql, who: seat.who, personId: seat.personId, now, zone },
    { action: "susp-appeal", id: row.id, expectedVersion: row.version },
  );
  if (alertId) {
    claimAlert(core, alertId, seat.personId, now);
    resolveAlert(core, alertId, now, undefined, "person");
  }
  const late = deadline !== null && todayIn(now, zone).toString() > deadline;
  return confirmed(
    DISC_APPEAL_RECORDED,
    context.dm,
    late ? [DISC_APPEAL_LATE] : [],
  );
}

/** `tm:dm:<guildId>:<suspensionId>:appeal-sent`: the player records their own appeal. */
export const dmAppealSent: TeamHandler = (context) => {
  const { core, i, target } = context;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const seat = seatOf(context, context.actor);
    const row = rowsOf(core.storage.sql, "id = ?", target.subject)[0];
    if (!seat || !row || row.person_id !== seat.personId)
      return privateReply(DISC_SUSP_GONE, refusalRows(true));
    seedRules(core.storage);
    try {
      return recordAppeal(
        context,
        {
          personId: seat.personId,
          who: {
            access: context.access,
            rank: seat.who.rank,
            actorId: context.actor.id,
          },
        },
        row.id,
        Math.floor(Date.now() / 1000),
        quietTimes(core)?.timeZone ?? "America/Los_Angeles",
      );
    } catch (error) {
      if (error instanceof InputError)
        return privateReply(
          error.message.replace(/\.$/, ""),
          refusalRows(true),
        );
      throw error;
    }
  });
};

/** `tm:dm:<guildId>:<suspensionId>:rules`: the suspension rule, privately. */
export const dmRules: TeamHandler = (context) =>
  ruleReply(context.core, "suspension", context.dm);

/** `tm:dm:<guildId>:<suspensionId>:appeals`: the appeal rule, privately. */
export const dmAppeals: TeamHandler = (context) =>
  ruleReply(context.core, "appeal", context.dm);
