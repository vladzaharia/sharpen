import { Temporal } from "@js-temporal/polyfill";
import {
  CA_ONLY,
  CHOOSE_REASON,
  DISC_ADD,
  DISC_ADDED,
  DISC_ALERT_GONE,
  DISC_APPEAL_DONE,
  DISC_APPEAL_LATE,
  DISC_APPEAL_RECORDED,
  DISC_DISMISSED,
  DISC_EXPIRED,
  DISC_GAME,
  DISC_GAMES,
  DISC_MY_GAMES,
  DISC_OVERTIME,
  DISC_PENALTY,
  DISC_REASONS,
  DISC_SUSP_GONE,
  DISC_WARNING_CHANGED_HERE,
  SUSP_APPEAL,
  SUSP_APPEAL_BY,
  SUSP_AWAY,
  SUSP_BACK_ON,
  SUSP_BY_GAMES,
  SUSP_BY_LEAGUE,
  SUSP_DECIDED_ON,
  SUSP_FOR,
  SUSP_LINES_UNSENT,
  SUSP_NOT_ON_LINES,
  SUSP_NOTHING_POSTED,
  SUSP_OUT,
  SUSP_OUT_OF_LINES,
  SUSP_STILL_YOURS,
  SUSP_YOU_SIT,
  SUSP_YOURS_OVER,
  suspAppealDue,
  suspAppealNoted,
  suspCaptainAdded,
  suspComing,
  suspInOrOut,
  suspIs,
  suspIsOut,
  suspLeaguePosted,
  suspMayMiss,
  suspNoMatch,
  suspPenaltyAt,
  suspPractice,
  suspPutAway,
  suspStands,
  suspTeamLead,
  suspToCheck,
  suspUntil,
  suspWhyPlays,
  suspYouAre,
  suspYoursLifted,
} from "../copy";
import { enqueueNotice } from "../core/delivery";
import {
  clock,
  today as clubToday,
  dayLabel,
  dayOfDate,
  gameDateTime,
  weekdayOf,
} from "../core/game-clock";
import { runMutation } from "../core/ledger";
import type { Core } from "../core/module";
import {
  alert,
  cut,
  F,
  fact,
  form,
  list,
  name,
  press,
  rowsOfFour,
  sentence,
  stubs,
} from "../discord/parts";
import { says } from "../discord/refusals";
import { escapeMarkdown } from "../discord-layout";
import { modalValue, privateMessage, privateReply } from "../discord-ui";
import { textEmoji } from "../emojis";
import { InputError } from "../errors";
import { nameOf } from "../people/facts";
import type { Message } from "../protocol";
import {
  alertRef,
  claimAlert,
  currentCa,
  raiseAlert,
  resolveAlert,
} from "./alerts";
import { shownAnswers } from "./availability";
import { publishLineup } from "./captain/lineup";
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
import { PublishIssuesError, suspendedAmong } from "./eligibility";
import { captainSeat, type Standing, standing as seatOf } from "./game-discord";
import { HIDDEN_PLAYER, hiddenSql } from "./league/hidden";
import { onIce } from "./lineup-slots";
import { myGamesId } from "./my-games";
import { quietTimes } from "./posts";
import { dmBlocked } from "./profile";
import { readRoster, scratchSlots } from "./roster";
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

/** A calendar date as one instant, at noon in the server's zone. */
const noon = (date: string, zone: string) =>
  Temporal.PlainDate.from(date).toZonedDateTime({
    timeZone: zone,
    plainTime: "12:00",
  }).epochMilliseconds / 1000;

type Game = {
  id: string;
  kind: string;
  opponent: string | null;
  rink: string | null;
  starts_at: number;
};
const GAME_COLUMNS = "id, kind, opponent, rink, starts_at";

const gameAt = (sql: Sql, gameId: string) =>
  sql
    .exec<Game>(`SELECT ${GAME_COLUMNS} FROM games WHERE id = ?`, gameId)
    .toArray()[0];

/** The team's next game after an instant; a practice only when asked for. */
const nextOf = (
  sql: Sql,
  teamId: string | null,
  after: number,
  kinds = "'game','playoff'",
) =>
  sql
    .exec<Game>(
      `SELECT ${GAME_COLUMNS} FROM games WHERE team_id = ? AND kind IN (${kinds}) AND status = 'scheduled' AND archived_at IS NULL AND starts_at > ? ORDER BY starts_at, id LIMIT 1`,
      teamId,
      after,
    )
    .toArray()[0];

const vs = (game: Game) =>
  game.opponent ? `vs ${escapeMarkdown(game.opponent)}` : DISC_GAME;
const dateOf = (game: Game, zone: string) =>
  dayLabel(game.starts_at, null, zone);
const weekday = (game: Game, zone: string) =>
  weekdayOf(gameDateTime(game.starts_at, zone));
const calendarDay = (date: Parameters<typeof dayOfDate>[0]) =>
  dayOfDate(date, clubToday());

const teamName = (sql: Sql, teamId: string | null) => {
  const row = sql
    .exec<{ name: string }>("SELECT name FROM teams WHERE id = ?", teamId)
    .toArray()[0];
  return row && name(row.name);
};
const who = (sql: Sql, personId: string) => name(nameOf(sql, personId));

/** The games a suspension still covers, with those already gone from the schedule left out. */
const gamesOf = (sql: Sql, ids: readonly string[]) =>
  ids.flatMap((id) => gameAt(sql, id) ?? []);

/** The first covered game that has the player on its lines. */
const onLines = (
  sql: Sql,
  covered: readonly Game[],
  personId: string,
  now: number,
) => {
  for (const game of covered) {
    if (game.starts_at <= now) continue;
    const roster = readRoster(sql, game.id);
    const slot = roster?.slots.find(
      (s) => s.personId === personId && onIce(s.slot),
    );
    if (roster && slot) return { game, roster, slot: slot.slot };
  }
  return undefined;
};

/** The infractions of the penalties behind a warning or a suspension. */
const infractions = (sql: Sql, basis: string) =>
  list(
    penaltiesOf(sql, basis).flatMap((p) =>
      p.infraction ? [escapeMarkdown(p.infraction)] : [],
    ),
  );

/** "Match penalty, Thu vs Northshore": what a suspension is for, where a game's penalties led to it. */
function behind(sql: Sql, suspensionId: string, zone: string) {
  const event = sql
    .exec<{ basis: string; game_id: string }>(
      "SELECT basis, game_id FROM discipline_events WHERE suspension_id = ? ORDER BY local_date DESC LIMIT 1",
      suspensionId,
    )
    .toArray()[0];
  const what = event && infractions(sql, event.basis);
  if (!what) return undefined;
  const game = gameAt(sql, event.game_id);
  return game ? `${what}, ${weekday(game, zone)} ${vs(game)}` : what;
}

/** An open-ended suspension has no count of games. */
const gamesCount = (row: Pick<SuspensionRow, "games" | "open_ended">) =>
  row.open_ended === 1 ? null : row.games;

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

/** The next practice, unless the suspension bars the player from it. */
const practiceOf = (sql: Sql, row: SuspensionRow, now: number) => {
  const practice = nextOf(sql, row.team_id, now, "'practice'");
  return practice &&
    !suspendedAmong(sql, practice.id, [row.person_id]).has(row.person_id)
    ? practice
    : undefined;
};

/** The first game after the last one sat out, once every game owed is on the schedule. */
const backOn = (sql: Sql, row: SuspensionRow, covered: readonly Game[]) => {
  const owed = gamesCount(row);
  const last = covered.at(-1);
  return owed !== null &&
    last &&
    covered.length >= owed - servedCount(sql, row.id)
    ? nextOf(sql, row.team_id, last.starts_at)
    : undefined;
};

function suspensionDm(
  sql: Sql,
  guildId: string,
  row: SuspensionRow,
  zone: string,
  covered: readonly Game[],
): Message {
  const now = Math.floor(Date.now() / 1000);
  const { deadline } = appealOf(sql, row);
  const practice = practiceOf(sql, row, now);
  const back = backOn(sql, row, covered);
  const posted = calendarDay(row.on_date);
  const rule = press("therule", dmId(guildId, row.id, "rules"));
  return alert({
    say: `${textEmoji("susp_active")} ${suspTeamLead(teamName(sql, row.team_id), suspYouAre(gamesCount(row)))}`,
    note:
      row.source === "league"
        ? suspLeaguePosted(posted)
        : suspCaptainAdded(posted),
    facts: [
      covered.length > 0 &&
        fact(
          "calendar",
          SUSP_YOU_SIT,
          list(covered.slice(0, 3).map((g) => `${dateOf(g, zone)} ${vs(g)}`)),
        ),
      !!deadline && fact("appeal", SUSP_APPEAL_BY, calendarDay(deadline)),
      !!practice &&
        fact(
          "answer_in",
          SUSP_STILL_YOURS,
          suspPractice(dateOf(practice, zone)),
        ),
      !!back && fact("game", SUSP_BACK_ON, `${dateOf(back, zone)} ${vs(back)}`),
    ],
    buttons:
      deadline && !row.appeal_sent_on
        ? [press("ownappeal", dmId(guildId, row.id, "appeal-sent")), rule]
        : [rule],
  });
}

/** The next game to answer, under a message that says the player can play again. */
function playAgain(
  sql: Sql,
  guildId: string,
  zone: string,
  say: string,
  next: Game | undefined,
): Message {
  if (!next)
    return sentence({
      say,
      buttons: [
        {
          type: 2,
          style: 2,
          label: DISC_MY_GAMES,
          custom_id: myGamesId({ dm: true, guildId }),
        },
      ],
    });
  const coming = shownAnswers(sql, next.id).filter(
    (a) => a.status === "in",
  ).length;
  const answer = (action: "in" | "maybe" | "out") =>
    press(action, dmId(guildId, next.id, action));
  return stubs({
    say,
    items: [
      {
        say: suspInOrOut(
          `${weekday(next, zone)} ${clock(next.starts_at, zone)} ${vs(next)}`,
        ),
        note: [
          calendarDay(gameDateTime(next.starts_at, zone)),
          next.rink && name(next.rink),
          suspComing(coming),
        ]
          .filter(Boolean)
          .join(", "),
        buttons: [answer("in"), answer("maybe"), answer("out")],
      },
    ],
  });
}

function liftedDm(
  sql: Sql,
  guildId: string,
  row: SuspensionRow,
  zone: string,
): Message {
  const next = nextOf(
    sql,
    row.team_id,
    Math.max(row.lifted_at ?? 0, Math.floor(Date.now() / 1000)),
  );
  return playAgain(
    sql,
    guildId,
    zone,
    `${textEmoji("complete")} ${suspTeamLead(teamName(sql, row.team_id), suspYoursLifted(next && weekday(next, zone)))}`,
    next,
  );
}

function servedDm(
  sql: Sql,
  guildId: string,
  row: SuspensionRow,
  zone: string,
): Message {
  return playAgain(
    sql,
    guildId,
    zone,
    `${textEmoji("susp_served")} ${suspTeamLead(teamName(sql, row.team_id), SUSP_YOURS_OVER)}`,
    nextOf(sql, row.team_id, Math.floor(Date.now() / 1000)),
  );
}

function appealDm(
  sql: Sql,
  guildId: string,
  row: SuspensionRow,
  deadline: string,
  zone: string,
  covered: readonly Game[],
): Message {
  const game = covered[0];
  return alert({
    say: `${textEmoji("appeal")} ${suspTeamLead(teamName(sql, row.team_id), suspYouAre(gamesCount(row)))}`,
    facts: [
      fact("appeal", SUSP_APPEAL_BY, calendarDay(deadline)),
      !!game &&
        fact("calendar", SUSP_YOU_SIT, `${dateOf(game, zone)} ${vs(game)}`),
    ],
    buttons: [
      press("ownappeal", dmId(guildId, row.id, "appeal-sent")),
      press("therule", dmId(guildId, row.id, "appeals")),
    ],
  });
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
    const covered = gamesOf(sql, item?.covered ?? []);
    const first = covered[0];
    const teamId = row.team_id;
    if (teamId) {
      want("suspension", `susp:${row.id}`);
      const lines = onLines(sql, covered, personId, now);
      const forWhat = behind(sql, row.id, zone);
      const { deadline } = appealOf(sql, row);
      raiseAlert(core, {
        kind: "suspension",
        teamId,
        key: `susp:${row.id}`,
        about: [personId],
        title: suspTeamLead(
          teamName(sql, teamId),
          suspIs(
            who(sql, personId),
            gamesCount(row),
            lines && weekday(lines.game, zone),
          ),
        ),
        lines: [
          ...(first
            ? [
                fact(
                  "susp_active",
                  SUSP_OUT,
                  list(covered.slice(0, 3).map((g) => dateOf(g, zone))),
                ),
              ]
            : []),
          ...(forWhat ? [fact("pen_match", SUSP_FOR, forWhat)] : []),
          ...(deadline && !row.appeal_sent_on && today <= deadline
            ? [fact("appeal", SUSP_APPEAL, suspUntil(calendarDay(deadline)))]
            : []),
        ],
        // Its "Take out of the lines" stands only while there is somebody to take out.
        seen: lines ? 1 : 0,
        mention: !!first && first.starts_at - now <= 72 * HOUR,
        now,
      });
    }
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
        send(`served:${row.id}`, personId, () =>
          servedDm(sql, guildId, row, zone),
        );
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
        if (teamId) {
          want("appeal-due", `appeal:${row.id}`);
          raiseAlert(core, {
            kind: "appeal-due",
            teamId,
            key: `appeal:${row.id}`,
            about: [personId],
            title: suspTeamLead(
              teamName(sql, teamId),
              suspAppealDue(who(sql, personId), calendarDay(appeal.deadline)),
            ),
            lines: [],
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
        liftedDm(sql, guildId, row, zone),
      );

  // An early warning is the product's guess: the Captains see it, the player does not.
  for (const event of sql
    .exec<{
      id: string;
      person_id: string;
      team_id: string;
      game_id: string;
      basis: string;
      version: number;
    }>(
      "SELECT id, person_id, team_id, game_id, basis, version FROM discipline_events WHERE warning = 'open'",
    )
    .toArray()) {
    want("suspension", `warn:${event.id}`);
    const next = nextOf(sql, event.team_id, now);
    const what = infractions(sql, event.basis);
    raiseAlert(core, {
      kind: "suspension",
      teamId: event.team_id,
      gameId: event.game_id,
      key: `warn:${event.id}`,
      about: [event.person_id],
      title: suspTeamLead(
        teamName(sql, event.team_id),
        suspMayMiss(who(sql, event.person_id), next && weekday(next, zone)),
      ),
      lines: [
        ...(what ? [fact("susp_likely", "", what)] : []),
        fact("league_decides", "", SUSP_NOTHING_POSTED),
      ],
      // Its "Not suspended" answers the warning as the message shows it.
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
      seconds: number | null;
      hidden: number;
    }>(
      `SELECT p.id, p.team_id, p.game_id, p.person_id, p.sheet_name, p.period, p.clock, p.infraction, p.class, p.seconds,
              ${hiddenSql(sql, "g.provider", "g.league_ref", "p.player_ref")} AS hidden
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
    const what = escapeMarkdown(pen.infraction || DISC_PENALTY);
    const game = gameAt(sql, pen.game_id);
    const emoji =
      pen.class === "unknown"
        ? "pen_unknown"
        : (`pen_${pen.class}` as Parameters<typeof textEmoji>[0]);
    raiseAlert(core, {
      kind: "penalty-check",
      teamId: pen.team_id,
      gameId: pen.game_id,
      key: `pen:${pen.id}`,
      // A name the league gave that matches nobody could be anybody's.
      ...(pen.person_id === null ? {} : { about: [pen.person_id] }),
      title: suspTeamLead(
        teamName(sql, pen.team_id),
        pen.person_id === null
          ? suspNoMatch(
              pen.seconds && Math.round(pen.seconds / 60),
              pen.sheet_name
                ? name(pen.hidden ? HIDDEN_PLAYER : pen.sheet_name)
                : null,
            )
          : suspToCheck(who(sql, pen.person_id)),
      ),
      lines: [
        fact(
          emoji,
          "",
          suspPenaltyAt(
            what,
            period,
            pen.clock,
            game ? `${weekday(game, zone)} ${vs(game)}` : "",
          ),
        ),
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

function addModal(
  ref: string,
  player: string,
  minimum: number | null,
  today: Temporal.PlainDate,
) {
  const games = Array.from(
    { length: Math.max(10, minimum ?? 0) },
    (_, i) => i + 1,
  ).slice(0, 25);
  return form(`tm:alert:${ref}:add-susp-submit`, DISC_ADD, [
    F.choose("length", suspIsOut(player), [
      { label: SUSP_BY_GAMES, value: "games", on: true },
      { label: SUSP_BY_LEAGUE, value: "open" },
    ]),
    F.select(
      "games",
      DISC_GAMES,
      games.map((n) => ({
        label: `${n} ${n === 1 ? "game" : "games"}`,
        value: String(n),
        on: n === (minimum ?? 1),
      })),
      false,
    ),
    F.select(
      "date",
      SUSP_DECIDED_ON,
      Array.from({ length: 15 }, (_, back) => {
        const date = today.subtract({ days: back }).toString();
        return { label: calendarDay(date), value: date, on: back === 0 };
      }),
    ),
  ]);
}

/** A choice or a typed value, whichever form the field was sent from. */
const sent = (i: TeamContext["i"], id: string) => {
  const field = modalValue(i, id);
  return field?.values?.[0] ?? field?.value;
};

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
  privateMessage(
    sentence({
      say: title,
      note: lines.join("\n") || undefined,
      more: rowsOfFour(refusalRows(dm)),
    }),
  );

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
      sentence({
        say: DISC_WARNING_CHANGED_HERE,
        note: [
          detail.title,
          ...detail.lines,
          ...penaltiesOf(sql, warning.basis).map((p) =>
            escapeMarkdown(p.infraction),
          ),
        ].join("\n"),
        more: rowsOfFour([
          {
            type: 1,
            components: disciplineRows(
              detail.key,
              target.subject,
              context.dm,
              warning.version,
            ),
          },
        ]),
      }),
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
    const player = nameOf(sql, warning.person_id);
    return action === "dismiss"
      ? (moved() ??
          form(
            `tm:alert:${target.subject}:dismiss-submit:${warning.version}`,
            suspPutAway(player),
            [
              F.choose(
                "reason",
                cut(suspWhyPlays(player), 45),
                SUSP_AWAY.map(([value, label]) => ({ label, value })),
              ),
            ],
          ))
      : addModal(target.subject, player, warning.minimum, todayIn(now, zone));
  }
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    try {
      if (action === "dismiss-submit") {
        const reason = sent(i, "reason") ?? "";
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
        const open = sent(i, "length") === "open";
        decideWarning(
          core,
          { sql, who: seat.who, personId: seat.personId, now, zone },
          warningById(core, warning.id) as Warning,
          {
            decision: "apply",
            openEnded: open,
            games: open ? undefined : sent(i, "games"),
            date: sent(i, "date"),
          },
        );
        return confirmed(DISC_ADDED, context.dm);
      }
      if (action === "pull") {
        const key = keyOf(alert.detail);
        if (!key.startsWith("susp:"))
          return privateReply(DISC_EXPIRED, refusalRows(context.dm));
        const row = rowsOf(sql, "id = ?", key.slice("susp:".length))[0];
        return takeOut(context, seat, row, now);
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

/** Takes a suspended player off the next lines that still have them, and sends the new lines where lines are out. */
function takeOut(
  context: TeamContext,
  seat: Seat,
  row: SuspensionRow | undefined,
  now: number,
) {
  const { core } = context;
  const sql = core.storage.sql;
  if (row?.state !== "active")
    return privateReply(DISC_SUSP_GONE, refusalRows(context.dm));
  const covered = gamesOf(
    sql,
    standing(sql, row.person_id).items.find((i) => i.id === row.id)?.covered ??
      [],
  );
  const lines = onLines(sql, covered, row.person_id, now);
  if (!lines) return privateReply(SUSP_NOT_ON_LINES, refusalRows(context.dm));
  const { roster, game, slot } = lines;
  const next = scratchSlots(
    sql,
    game.id,
    seat.personId,
    roster.revision,
    [slot],
    now,
  );
  let unsent = false;
  if (next.state === "published")
    try {
      publishLineup(core, game.id, seat.personId, next.revision, now);
    } catch (error) {
      if (!(error instanceof PublishIssuesError)) throw error;
      unsent = true;
    }
  detectDiscipline(core, now);
  return confirmed(
    SUSP_OUT_OF_LINES,
    context.dm,
    unsent ? [SUSP_LINES_UNSENT] : [],
  );
}

/** Records the appeal as sent today, for the player or a Captain or Alternate of the team; a deadline already past is said, not refused. */
function recordAppeal(
  context: TeamContext,
  seat: Seat,
  suspensionId: string,
  now: number,
  zone: string,
  alertId?: string,
  /** What the player's own message turns into. */
  noted?: (row: SuspensionRow) => object,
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
  if (noted && !late) return noted(row);
  return confirmed(
    DISC_APPEAL_RECORDED,
    context.dm,
    late ? [DISC_APPEAL_LATE] : [],
  );
}

/** The player's message once their appeal is recorded: who on the team sees that they sent one. */
function appealNoted(context: TeamContext, row: SuspensionRow) {
  const sql = context.core.storage.sql;
  const leads = row.team_id
    ? currentCa(context.core, row.team_id)
        .filter((c) => c.personId !== row.person_id)
        .map((c) => who(sql, c.personId))
    : [];
  return sentence({
    say: suspTeamLead(teamName(sql, row.team_id), suspAppealNoted),
    note: suspStands(list(leads), leads.length > 1),
    buttons: [
      press(
        "therule",
        dmId(
          context.core.storage.kv.get<string>("guild-id") ?? "",
          row.id,
          "rules",
        ),
      ),
    ],
  });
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
        undefined,
        (mine) => ({ type: 7, data: appealNoted(context, mine) }),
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
