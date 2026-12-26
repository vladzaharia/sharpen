/** A team's own games and practices: add one, change it, call it off. The same calls as Rally. */

import { Temporal } from "@js-temporal/polyfill";
import {
  CA_ONLY,
  GAME_SAVED,
  PLAYER_ADD,
  SYNC_NOW,
  TIME_LIKE,
  WRITE_REFUSAL,
} from "../../copy";
import { clockOfDay, dayOfDate } from "../../core/game-clock";
import { runMutation } from "../../core/ledger";
import { teamPostChannel } from "../../core/slots";
import { forget, heldAs, hold, remember } from "../../discord/held";
import { F, form, press, row, text, view } from "../../discord/parts";
import { refused } from "../../discord/refusals";
import { readDay } from "../../discord/views/calendar";
import { answerTo, under } from "../../discord/views/private";
import { escapeMarkdown, webUrl } from "../../discord-layout";
import { modalValue, privateReply } from "../../discord-ui";
import { InputError, SkippedHour } from "../../errors";
import { gamePicture } from "../../pictures/game";
import type { Message } from "../../protocol";
import { DEFAULT_TIMEZONE } from "../../zones";
import { answerCounts } from "../availability";
import type { CardGame } from "../card";
import type { TeamContext, TeamHandler } from "../discord";
import { refusalRows } from "../dm";
import { captainSeat } from "../game-discord";
import {
  addGame,
  cancelGame,
  editGame,
  type GameEdit,
  mayWrite,
  type NewGame,
} from "../games";
import { effectiveScope } from "../league/jobs";
import { leagueFeatures } from "../league/offer";
import { parseLocalClock } from "../league/util";
import {
  cardOpensAt,
  cardPostId,
  postGameNow,
  quietTimes,
  settingsOf,
} from "../posts";
import { clock, dayClock } from "../ticket/times";
import {
  allowed,
  findCardGame,
  gid,
  isOpen,
  nowSeconds,
  parts,
  show,
  whoOf,
} from "./part";

const KINDS = [
  { value: "practice", label: "Practice" },
  { value: "game", label: "Game" },
  { value: "scrimmage", label: "Scrimmage" },
] as const;
const DAYS = 24;
const OTHER = "other";
const DRESSED = [10, 15, 20, 30];
const ZONE_NOTE = "Add the zone after the time, like 1:30 AM PST";

const zoneOf = (context: TeamContext) =>
  settingsOf(context.core)?.timeZone ?? DEFAULT_TIMEZONE;
const read = (context: TeamContext, id: string) => {
  const field = modalValue(context.i, id);
  return field && (field.values?.[0] ?? String(field.value ?? "")).trim();
};
const addId = (teamId: string) => `tm:game:${teamId}:add-submit`;
const dayLabel = (date: string) => dayOfDate(date, null);
const clockLabel = (time: string) => {
  const { hour, minute } = Temporal.PlainTime.from(time);
  return clockOfDay(hour * 60 + minute, "context");
};
/** "practice", "game vs Fog Hawks". */
/** For a heading, where Discord reads markdown. */
const named = (game: CardGame) =>
  `${game.kind}${game.opponent && game.kind !== "practice" ? ` vs ${escapeMarkdown(game.opponent)}` : ""}`;
const capital = (words: string) =>
  words.slice(0, 1).toUpperCase() + words.slice(1);

function days(zone: string, keep?: string) {
  const today = Temporal.Now.plainDateISO(zone);
  const list = Array.from({ length: DAYS }, (_, at) =>
    today.add({ days: at }).toString(),
  );
  if (keep && !list.includes(keep)) list.splice(0, 1, keep);
  return [
    ...list.map((date) => ({
      value: date,
      label: dayLabel(date),
      on: date === keep,
    })),
    { value: OTHER, label: "Another day", on: false },
  ];
}

/** The rinks the team has played at. */
const rinks = (context: TeamContext, teamId: string) =>
  context.core.storage.sql
    .exec<{ rink: string }>(
      "SELECT rink FROM games WHERE team_id = ? AND rink <> '' GROUP BY rink ORDER BY MAX(starts_at) DESC LIMIT 20",
      teamId,
    )
    .toArray()
    .map((one) => one.rink);

function rinkField(context: TeamContext, teamId: string, value = "") {
  const known = rinks(context, teamId);
  return known.length
    ? F.select(
        "rink",
        "Rink",
        [
          ...known.map((rink) => ({
            value: rink,
            label: rink.slice(0, 100),
            on: rink === value,
          })),
          { value: OTHER, label: "Another rink" },
        ],
        false,
      )
    : F.write("rinkname", "Rink", { value });
}

function addForm(
  context: TeamContext,
  teamId: string,
  /** Fields typed in place of the lists, after "Another day" or "Another rink". */
  typed: { day?: boolean; rink?: boolean } = {},
) {
  return form(addId(teamId), "Add a game or practice", [
    F.choose(
      "kind",
      "What",
      KINDS.map((kind) => ({ ...kind, on: kind.value === "practice" })),
    ),
    F.write("them", "Against", { max: 40, hint: "Empty for a practice" }),
    typed.day
      ? F.write("date", "Day", { must: true, max: 10, hint: "2027-01-20" })
      : F.select("day", "Day", days(zoneOf(context))),
    F.write("time", "Time", { must: true, max: 12, hint: TIME_LIKE }),
    typed.rink ? F.write("rinkname", "Rink") : rinkField(context, teamId),
  ]);
}

const denial = (title: string) => ({
  error: privateReply(title, refusalRows(false)),
});

/** The team's writer when they are its Captain or Alternate; otherwise what says why not. */
export function allowedTeam(context: TeamContext, teamId: string) {
  const team = context.core.storage.sql
    .exec("SELECT 1 FROM teams WHERE id = ? AND archived_at IS NULL", teamId)
    .toArray();
  if (!team.length) return denial("Team not found");
  const who = whoOf(context);
  if (!mayWrite(who, teamId)) return denial(WRITE_REFUSAL);
  const rank = who.rank(teamId);
  if (rank !== "captain" && rank !== "alternate") return denial(CA_ONLY);
  return { who };
}

/** The form to add one of the team's own games or practices. */
export const openAdd: TeamHandler = (context) => {
  const checked = allowedTeam(context, context.target.subject);
  return "error" in checked
    ? checked.error
    : addForm(context, context.target.subject);
};

/** When the game's card goes out, in words; `early` while it can be sent before then. */
function cardOut(context: TeamContext, game: CardGame) {
  const { sql } = context.core.storage;
  const posted = sql
    .exec(
      "SELECT 1 FROM posts WHERE id = ? AND message_id IS NOT NULL",
      cardPostId(game.id),
    )
    .toArray().length;
  if (posted) return { words: "is posted", early: false };
  const time = quietTimes(context.core);
  if (!time || !teamPostChannel(context.core, game.team_id))
    return { words: "is on the calendar", early: false };
  const now = nowSeconds();
  const queued = sql
    .exec<{ publish_at: number }>(
      "SELECT publish_at FROM posts WHERE id = ? AND active = 1",
      cardPostId(game.id),
    )
    .toArray()[0];
  const at = queued
    ? queued.publish_at / 1000
    : cardOpensAt(sql, game, time, now);
  if (at <= now + 60) return { words: "is going out", early: false };
  const local = (seconds: number) =>
    Temporal.Instant.fromEpochMilliseconds(seconds * 1000)
      .toZonedDateTimeISO(game.time_zone)
      .toPlainDate();
  const away = local(now).until(local(at)).days;
  const on =
    away > 1
      ? dayClock(at, game.time_zone)
      : `${away ? "tomorrow" : "today"}, ${clock(at, game.time_zone)}`;
  return { words: `goes out ${on}`, early: true };
}

/** The ways of a team's own game: post it, change it, call it off. */
const ways = (game: CardGame, early: boolean) =>
  row([
    ...(early
      ? [press("post", gid(game.id, "post-now"), { label: "Post it now" })]
      : []),
    press("card", gid(game.id, "change"), {
      label: `Change the ${game.kind}`,
      look: "plain",
    }),
    press("callsession", gid(game.id, "cancel"), {
      label: "Cancel it",
      look: "plain",
    }),
  ] as unknown as Parameters<typeof row>[0]);

const dressedBy = (game: CardGame) =>
  game.dress_minutes
    ? [
        text(
          `Dressed by ${clock(game.starts_at - 60 * game.dress_minutes, game.time_zone)}`,
        ),
      ]
    : [];

/** A game as the team will see it, with the way to post, change and call it off. */
function panel(context: TeamContext, game: CardGame, done?: string): Message {
  const out = cardOut(context, game);
  const open = isOpen(game, nowSeconds());
  return view({
    done,
    // Before the team sees it, the Captain sees the ticket they will.
    picture: out.early && open ? gamePicture(context.core, game) : undefined,
    body: [
      text(
        `### ${capital(named(game))} ${dayClock(game.starts_at, game.time_zone)} ${out.words}`,
      ),
      ...(open ? [...dressedBy(game), ways(game, out.early)] : []),
    ],
    ways: under(context, "everything"),
  });
}

/** Sync now is offered for a team with an active league link while fetching is on. */
const syncable = (core: TeamContext["core"], teamId: string) =>
  effectiveScope(core, core.league?.fetch ?? "full") !== "off" &&
  leagueFeatures(core, teamId).sync;

const finished = (game: CardGame) =>
  game.status === "final" || game.status === "forfeit";

/**
 * The Game part of a Captain's pages. A manager who writes no team here gets the way to the dashboard, where the
 * rest of their work is.
 */
export function gamePage(context: TeamContext, game: CardGame): Message {
  if (game.status !== "scheduled" && !finished(game))
    return calledOff(context, game);
  const seat = captainSeat(context, game.team_id);
  const open = isOpen(game, nowSeconds());
  const day = dayClock(game.starts_at, game.time_zone);
  const out = open ? cardOut(context, game) : undefined;
  const more = [
    ...(seat
      ? [
          press("addplayer", `tm:game:${game.team_id}:player-add:${game.id}`, {
            label: PLAYER_ADD,
          }),
          press("tell", gid(game.id, "words"), { look: "plain" }),
        ]
      : [press("dashboard", webUrl(`/games/${game.id}`))]),
    ...(syncable(context.core, game.team_id)
      ? [
          press("again", gid(game.id, "sync"), {
            label: SYNC_NOW,
            look: "plain",
          }),
        ]
      : []),
  ];
  return view({
    body: [
      text(
        `### ${capital(named(game))} ${day}${seat && out ? ` ${out.words}` : ""}`,
      ),
      ...(open ? dressedBy(game) : []),
      ...(seat && out ? [ways(game, out.early)] : []),
      row(more as unknown as Parameters<typeof row>[0]),
      ...(seat ? [parts(context.core.storage.sql, game, "game")] : []),
    ],
    ways: under(context, "everything"),
  });
}

/** A game that was called off: the way back, and the question before it. */
export function calledOff(
  context: TeamContext,
  game: CardGame,
  asked = false,
): Message {
  const seat = captainSeat(context, game.team_id);
  const what = `${named(game)} ${dayClock(game.starts_at, game.time_zone)}`;
  return view({
    body: [
      text(
        asked
          ? `### Restore ${what}?`
          : `### ${capital(what)} is ${game.status === "postponed" ? "postponed" : "cancelled"}`,
      ),
      row(
        (asked
          ? [
              press("card", gid(game.id, "restore-confirm"), {
                label: "Restore game",
              }),
              press("keepit", gid(game.id, "manage"), {
                label: "Keep it",
              }),
            ]
          : [
              press("card", gid(game.id, "restore"), { label: "Restore game" }),
              ...(seat
                ? [
                    press("tell", gid(game.id, "words"), { look: "plain" }),
                    press("rally", webUrl(`/apps/gameday/${game.id}`)),
                  ]
                : [press("dashboard", webUrl(`/games/${game.id}`))]),
            ]) as unknown as Parameters<typeof row>[0],
      ),
    ],
    ways: under(context, "everything"),
  });
}

/** The ticket can only go on a reply that is sent after the press is answered. */
function showGame(context: TeamContext, game: CardGame, done?: string) {
  const message = panel(context, game, done);
  return "pictures" in message
    ? answerTo(context, message)
    : show(context, message);
}

/** A refusal that keeps what was typed, with the way back to the form. */
export function kept(
  context: TeamContext,
  words: string,
  customId: string,
  { note, anyway, again }: { note?: string; anyway?: string; again: string },
): Message {
  const { core, i, actor } = context;
  const sql = core.storage.sql;
  const now = Date.now();
  const reopen =
    i.type === 5
      ? hold(sql, actor.id, i, now)
      : heldAs(sql, actor.id, customId, now)?.reopen;
  // A form too old to read again is opened fresh.
  const back = press("reopen", reopen ?? again);
  return refused(
    words,
    [
      row(
        anyway
          ? [back, press("reopen", anyway, { label: "Add anyway" })]
          : [back],
      ),
    ],
    note,
  );
}

const unread = (typed: string) =>
  `“${typed.slice(0, 16)}” is not a time. Nothing was saved`;

/** `8:15 PM`, `20:15`, or `1:30 AM PST` to choose the one of a time that happens twice. */
function typedTime(typed: string) {
  const zoned = /^(.+?)\s+([A-Z]{1,3}T)$/i.exec(typed);
  const time = parseLocalClock(zoned?.[1] ?? typed);
  return time === null
    ? undefined
    : { time, ...(zoned?.[2] && { pick: zoned[2].toUpperCase() }) };
}

/** The server team the typed name means, when the writer may put it on a calendar. */
function teamNamed(context: TeamContext, teamId: string, name: string) {
  const who = whoOf(context);
  return context.core.storage.sql
    .exec<{ id: string }>(
      "SELECT id FROM teams WHERE archived_at IS NULL AND id != ? AND lower(name) = lower(?)",
      teamId,
      name,
    )
    .toArray()
    .find((team) => mayWrite(who, team.id))?.id;
}

/** Adds what the form said, once per press; "Add anyway" reads the same form again. */
function add(context: TeamContext, force: boolean) {
  const { core, i, actor, target } = context;
  const { sql } = core.storage;
  const teamId = target.subject;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const checked = allowedTeam(context, teamId);
    if ("error" in checked) return checked.error;
    const id = addId(teamId);
    const again = gid(teamId, "add");
    const held = force
      ? heldAs(sql, actor.id, id, Date.now())?.values
      : undefined;
    const get = (name: string) =>
      force
        ? held?.[name] === undefined
          ? undefined
          : String([held[name]].flat()[0]).trim()
        : read(context, name);
    const kind = get("kind");
    // A form opened before this one, or one too old to read again.
    if (!kind) return addAgain(teamId);
    const zone = zoneOf(context);
    const day = get("day");
    const rink = get("rink");
    const rinkName = get("rinkname");
    const typedDay = get("date");
    const otherDay = day === OTHER && !typedDay;
    const otherRink = rink === OTHER && !rinkName;
    if (otherDay || otherRink) {
      remember(
        sql,
        actor.id,
        addForm(context, teamId, {
          day: otherDay || typedDay !== undefined,
          rink: otherRink || rinkName !== undefined,
        }).data,
        Date.now(),
      );
      return show(
        context,
        kept(context, otherDay ? "Which day?" : "Which rink?", id, { again }),
      );
    }
    const date = typedDay
      ? readDay(typedDay, Temporal.Now.plainDateISO(zone))?.toString()
      : day;
    if (!date)
      return show(
        context,
        kept(context, `"${typedDay}" is not a day. Nothing was saved`, id, {
          note: "Write it like Dec 27",
          again,
        }),
      );
    const typed = get("time") ?? "";
    const at = typedTime(typed);
    const where = rinkName ?? (rink === OTHER ? "" : (rink ?? ""));
    if (!at)
      return show(
        context,
        kept(context, unread(typed), id, {
          note: `Write it like ${TIME_LIKE}. The rest is kept: ${[kind, dayLabel(date), where].filter(Boolean).join(", ")}`,
          again,
        }),
      );
    const them = kind === "practice" ? "" : (get("them") ?? "");
    const opponentTeamId = them ? teamNamed(context, teamId, them) : undefined;
    try {
      const added = addGame(sql, checked.who, zone, nowSeconds(), {
        teamId,
        kind,
        date,
        ...at,
        ...(opponentTeamId ? { opponentTeamId } : { opponent: them }),
        rink: where,
        ...(force ? { force: true } : {}),
      } satisfies NewGame);
      forget(sql, actor.id, id);
      const game = added && findCardGame(sql, added.id);
      return game ? showGame(context, game) : addAgain(teamId);
    } catch (error) {
      // An hour the clocks skip is answered as on every form.
      if (!(error instanceof InputError) || error instanceof SkippedHour)
        throw error;
      return show(
        context,
        kept(context, error.message, id, {
          again,
          ...(error.field === "pick" && { note: ZONE_NOTE }),
          ...(error.field === "force" && {
            anyway: gid(teamId, "add-anyway"),
          }),
        }),
      );
    }
  });
}

/** The answer to a form that can no longer be read: the way to a fresh one. */
const addAgain = (teamId: string) =>
  privateReply("The game was not added", [
    row([
      press("reopen", gid(teamId, "add"), {
        label: "Add a game or practice",
      }),
    ]),
  ]);

const stored = (context: TeamContext, gameId: string) =>
  context.core.storage.sql
    .exec<{
      local_date: string;
      local_time: string;
      opponent: string;
      locker_room: string;
    }>(
      "SELECT local_date, local_time, opponent, locker_room FROM games WHERE id = ?",
      gameId,
    )
    .one();

/** The change form, with the game's own day, time and rink in it. */
function changeForm(
  context: TeamContext,
  game: CardGame,
  /** The rink is typed, after "Another rink". */
  typedRink = false,
) {
  const { local_date: date, local_time } = stored(context, game.id);
  const inNow = answerCounts(context.core.storage.sql, game.id).in;
  const dressed = [
    ...new Set([
      ...DRESSED,
      ...(game.dress_minutes ? [game.dress_minutes] : []),
    ]),
  ].sort((a, b) => a - b);
  return form(gid(game.id, "change-submit"), `Change the ${game.kind}`, [
    F.select(
      "day",
      "Day",
      days(game.time_zone, date).filter((one) => one.value !== OTHER),
      true,
      "",
      inNow
        ? `${inNow === 1 ? "1 is in and gets" : `${inNow} are in and get`} a message`
        : undefined,
    ),
    F.write("time", "Time", {
      must: true,
      max: 12,
      value: clockLabel(local_time),
    }),
    typedRink
      ? F.write("rinkname", "Rink")
      : rinkField(context, game.team_id, game.rink),
    F.select(
      "dressed",
      "Dressed by",
      dressed.map((minutes) => ({
        value: String(minutes),
        label: `${minutes} minutes before`,
        on: minutes === game.dress_minutes,
      })),
      false,
    ),
  ]);
}

const openChange: TeamHandler = (context) => {
  const checked = allowed(context, context.target.subject);
  if ("error" in checked) return checked.error;
  const { game } = checked;
  return game.status === "scheduled"
    ? changeForm(context, game)
    : showGame(context, game);
};

/**
 * Saves only what changed, as Rally does. A field the form did not have is left alone, so forms opened before
 * this one save too.
 */
const submitChange: TeamHandler = (context) => {
  const { core, i, target } = context;
  const { sql } = core.storage;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const checked = allowed(context, target.subject);
    if ("error" in checked) return checked.error;
    const { game } = checked;
    if (game.status !== "scheduled") return showGame(context, game);
    const id = gid(game.id, "change-submit");
    const again = gid(game.id, "change");
    const was = stored(context, game.id);
    const patch: GameEdit = {};
    const day = read(context, "day") ?? read(context, "date");
    if (day && day !== was.local_date) patch.date = day;
    const typed = read(context, "time");
    if (typed !== undefined) {
      const at = typedTime(typed);
      if (!at)
        return show(
          context,
          kept(context, unread(typed), id, {
            note: `Write it like ${TIME_LIKE}`,
            again,
          }),
        );
      if (at.time !== was.local_time || patch.date) {
        patch.time = at.time;
        if (at.pick) patch.pick = at.pick;
      }
    }
    const list = read(context, "rink");
    if (list === OTHER) {
      remember(
        sql,
        context.actor.id,
        changeForm(context, game, true).data,
        Date.now(),
      );
      return show(context, kept(context, "Which rink?", id, { again }));
    }
    const rink = read(context, "rinkname") ?? list;
    if (rink !== undefined && rink !== game.rink) patch.rink = rink;
    for (const key of ["opponent", "lockerRoom"] as const) {
      const value = read(context, key);
      const before = key === "opponent" ? was.opponent : was.locker_room;
      if (value !== undefined && value !== before) patch[key] = value;
    }
    const dressed = read(context, "dressed") ?? read(context, "minutes");
    if (dressed !== undefined && dressed !== String(game.dress_minutes ?? ""))
      patch.dressMinutes = dressed ? Number(dressed) : null;
    const changed = Object.keys(patch).length > 0;
    try {
      if (changed) editGame(sql, whoOf(context), nowSeconds(), game.id, patch);
    } catch (error) {
      if (!(error instanceof InputError) || error instanceof SkippedHour)
        throw error;
      return show(
        context,
        kept(context, error.message, id, {
          again,
          ...(error.field === "pick" && { note: ZONE_NOTE }),
        }),
      );
    }
    forget(sql, context.actor.id, id);
    return showGame(
      context,
      findCardGame(sql, game.id) ?? game,
      changed ? GAME_SAVED : undefined,
    );
  });
};

const made: TeamHandler = (context) => {
  const checked = allowed(context, context.target.subject);
  return "error" in checked ? checked.error : showGame(context, checked.game);
};

const postNow: TeamHandler = (context) => {
  const checked = allowed(context, context.target.subject);
  if ("error" in checked) return checked.error;
  const { game } = checked;
  const sent =
    isOpen(game, nowSeconds()) &&
    postGameNow(context.core, game.id, nowSeconds());
  return showGame(context, game, sent ? "It goes out now" : undefined);
};

const askCancel: TeamHandler = (context) => {
  const checked = allowed(context, context.target.subject);
  if ("error" in checked) return checked.error;
  const { game } = checked;
  if (!isOpen(game, nowSeconds())) return showGame(context, game);
  const inNow = answerCounts(context.core.storage.sql, game.id).in;
  const hear = inNow
    ? ` ${inNow === 1 ? "1 is in and hears it" : `${inNow} are in and hear it`}`
    : "";
  return show(
    context,
    view({
      body: [
        text(
          `### Cancel ${named(game)} ${dayLabel(
            Temporal.Instant.fromEpochMilliseconds(game.starts_at * 1000)
              .toZonedDateTimeISO(game.time_zone)
              .toPlainDate()
              .toString(),
          )}?${hear}`,
        ),
        row([
          press("callsession", gid(game.id, "cancel-confirm"), {
            label: `Cancel ${game.kind}`,
          }),
          press("keepit", gid(game.id, "made")),
        ]),
      ],
      ways: under(context, "everything"),
    }),
  );
};

const restore = (gameId: string) =>
  row([
    press("card", gid(gameId, "restore"), {
      label: "Restore game",
      look: "plain",
    }),
  ]);

const confirmCancel: TeamHandler = (context) => {
  const { core, i, target } = context;
  const { sql } = core.storage;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const checked = allowed(context, target.subject);
    if ("error" in checked) return checked.error;
    const { game } = checked;
    try {
      cancelGame(sql, whoOf(context), nowSeconds(), game.id);
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      // Only a cancelled game can be restored; any other goes back to its panel.
      return show(
        context,
        refused(error.message, [
          game.status === "cancelled"
            ? restore(game.id)
            : row([press("open", gid(game.id, "made"))]),
        ]),
      );
    }
    return show(
      context,
      view({
        done: `${capital(game.kind)} cancelled`,
        body: [
          text(
            `### ${capital(named(game))} ${dayClock(game.starts_at, game.time_zone)}`,
          ),
          restore(game.id),
        ],
        ways: under(context, "everything"),
      }),
    );
  });
};

/** `tm:game:<teamId or gameId>:<action>`, the old ids of messages already sent among them. */
export const GAME_HANDLERS: Partial<Record<string, TeamHandler>> = {
  add: openAdd,
  "add-submit": (context) => add(context, false),
  "add-anyway": (context) => add(context, true),
  made,
  "post-now": postNow,
  change: openChange,
  edit: openChange,
  dress: openChange,
  "change-submit": submitChange,
  cancel: askCancel,
  "cancel-confirm": confirmCancel,
};
