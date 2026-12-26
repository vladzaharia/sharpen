/** A Captain or Alternate hands over for some days: the form, what each of the two reads, and the end. */

import { Temporal } from "@js-temporal/polyfill";
import { CA_ONLY, DUTY_NAMES } from "../../copy";
import { enqueueNotice } from "../../core/delivery";
import { dayOfDate, gameDateTime } from "../../core/game-clock";
import { runMutation } from "../../core/ledger";
import type { Core } from "../../core/module";
import {
  alert,
  type Button,
  type Buttons,
  F,
  form,
  jobs,
  list,
  name,
  only,
  press,
  sentence,
  sheet,
  view,
} from "../../discord/parts";
import { under } from "../../discord/views/private";
import { modalValue } from "../../discord-ui";
import type { Message } from "../../protocol";
import { DEFAULT_TIMEZONE } from "../../zones";
import { currentCa } from "../alerts";
import { openLines } from "../captain-day";
import { type CardGame, GAME_SQL } from "../card";
import type { TeamContext, TeamHandler } from "../discord";
import { gameDuties } from "../duties";
import { teamPlayerKinds } from "../positions";
import { settingsOf } from "../posts";
import { outcomeEmoji, resultGame } from "../result";
import { dmId } from "../sub-messages";
import { headline } from "../ticket/final";
import { dayClock, weekday } from "../ticket/times";
import {
  endHandover,
  findHandover,
  forgetPersonHandovers,
  HANDOVER_DAYS,
  type Handover,
  handoverOf,
  isOpen,
  openHandovers,
  RINGS_A_DAY,
  saveHandover,
} from "./handover-store";
import { namesIn, nowSeconds, show } from "./part";

export const handoverPrefix = "handover:";
type Notice = "to" | "no" | "still" | "home";
const OTHER = "other";
/** Days in a list, before "Another day". */
const LISTED = 24;
const BACK_HOUR = 18;
/** A welcome that could not be queued on its day is not sent long after. */
const LATE = 3 * 3600;

const zoneOf = (core: Core) => settingsOf(core)?.timeZone ?? DEFAULT_TIMEZONE;
const guildOf = (core: Core) => core.storage.kv.get<string>("guild-id") ?? "";
const at = (core: Core, subject: string, action: string) =>
  dmId(guildOf(core), subject, action);
const seatOf = (core: Core, teamId: string, personId: string) =>
  currentCa(core, teamId).find((one) => one.personId === personId);
const teamOf = (core: Core, teamId: string) =>
  core.storage.sql
    .exec<{ name: string }>(
      "SELECT name FROM teams WHERE id = ? AND archived_at IS NULL",
      teamId,
    )
    .toArray()[0];
const nameIn = (core: Core, teamId: string, personId: string) =>
  namesIn(core.storage.sql, teamId).written(personId);
/** Under a week the first day's weekday says which day it is. */
const span = (row: Handover) => {
  const first = dayOfDate(row.first_day, null);
  const days = Temporal.PlainDate.from(row.first_day).until(row.last_day).days;
  const from = days > 0 && days < 7 ? first.split(" ")[0] : first;
  return `from ${from} to ${dayOfDate(row.last_day, null)}`;
};

/** The team's games that start in a span, the first few. */
const gamesIn = (core: Core, teamId: string, from: number, to: number) =>
  core.storage.sql
    .exec<CardGame>(
      `${GAME_SQL} WHERE games.team_id = ? AND games.status = 'scheduled' AND games.archived_at IS NULL
         AND games.starts_at >= ? AND games.starts_at < ? ORDER BY games.starts_at, games.id LIMIT 3`,
      teamId,
      from,
      to,
    )
    .toArray();
const what = (game: CardGame) =>
  game.opponent && game.kind !== "practice"
    ? `vs ${name(game.opponent)}`
    : game.kind;
const titleOf = (game: CardGame) =>
  `${dayClock(game.starts_at, game.time_zone)} ${what(game)}`;
const capitalized = (words: string) =>
  words.charAt(0).toUpperCase() + words.slice(1);
const inCount = (core: Core, gameId: string) =>
  core.storage.sql
    .exec<{ n: number }>(
      "SELECT COUNT(*) AS n FROM availability WHERE game_id = ? AND status = 'in'",
      gameId,
    )
    .one().n;

const calendar = (core: Core) => press("calendar", at(core, "me", "calendar"));
const lines = (core: Core, gameId: string) =>
  press("lines", at(core, gameId, "handover-lines"), { label: "Lineup" });

/* ---- what the two read */

/** The message to the other one, as the row stands now. */
function toMessage(
  core: Core,
  row: Handover,
  now: number,
): Message | undefined {
  const team = teamOf(core, row.team_id);
  if (!team || row.ended === "seat") return;
  const from = nameIn(core, row.team_id, row.from_person);
  if (row.ended !== null) {
    // Taken back before anything arrived: there is nothing to correct.
    if (row.ended === "back" && !row.message_id) return;
    return sentence({
      say: `${name(team.name)}: ${from} keeps the team`,
      ...(row.ended === "no" && { note: `${from} knows you can't` }),
      buttons: [
        [
          row.ended === "no" && row.ends_at > now
            ? press("undo", at(core, row.id, "handover-undo"))
            : calendar(core),
        ],
      ],
    });
  }
  if (row.ends_at <= now) return;
  const buttons = [
    press("cant", at(core, row.id, "handover-cant"), { label: "I can't" }),
    calendar(core),
  ] as const;
  const say = `${name(team.name)}: the team is yours ${span(row)}`;
  const note = `${from} is away`;
  const { lines: items } = openFor(core, row, "to", now);
  if (!items.length) return sentence({ say, note, buttons: [buttons] });
  return jobs({ say, note, items, buttons });
}

/** What is open for the one a message goes to: for the days handed over, or now that they are over. */
const openFor = (core: Core, row: Handover, kind: "to" | "home", now: number) =>
  openLines(
    core,
    {
      key: `${row.id}:${kind}`,
      teamId: row.team_id,
      personId: kind === "to" ? row.to_person : row.from_person,
      ...(kind === "to" && {
        span: { from: row.starts_at, to: row.ends_at },
      }),
    },
    now,
  );

/** A message with rows as it stands, for a press on one of them. */
export function handedView(core: Core, key: string, now: number) {
  const [id = "", kind] = key.split(":");
  const row = findHandover(core.storage.sql, id);
  if (!row || (kind !== "to" && kind !== "home")) return;
  const { items, keys } = openFor(core, row, kind, now);
  const message = RENDER[kind](core, row, now);
  return message && { message, keys, items };
}

/** To the one who handed over: the other one can't. */
function noMessage(
  core: Core,
  row: Handover,
  now: number,
): Message | undefined {
  const team = teamOf(core, row.team_id);
  if (!team || row.ended !== "no") return;
  const [next] = gamesIn(core, row.team_id, now, Number.MAX_SAFE_INTEGER);
  return alert({
    say: `${name(team.name)}: ${nameIn(core, row.team_id, row.to_person)} can't take the team. It is still yours`,
    facts: [next && `${titleOf(next)}, ${inCount(core, next.id)} in`],
    buttons: [
      [
        press("else", at(core, row.team_id, "handover-new")),
        next ? lines(core, next.id) : calendar(core),
      ],
    ],
  });
}

const takeBack = (core: Core, row: Handover) =>
  press("undo", at(core, row.id, "handover-back"), { label: "Take it back" });

/** To the one who handed over: the no was taken back. */
function stillMessage(
  core: Core,
  row: Handover,
  now: number,
): Message | undefined {
  const team = teamOf(core, row.team_id);
  if (!team || row.ended !== null || row.ends_at <= now) return;
  return sentence({
    say: `${name(team.name)}: ${nameIn(core, row.team_id, row.to_person)} has the team ${span(row)}`,
    buttons: [[takeBack(core, row)]],
  });
}

/** To the one who handed over, on the last day. */
function homeMessage(
  core: Core,
  row: Handover,
  now: number,
): Message | undefined {
  const team = teamOf(core, row.team_id);
  if (!team || row.ended !== null) return;
  const { sql } = core.storage;
  const played = sql
    .exec<CardGame>(
      `${GAME_SQL} WHERE games.team_id = ? AND games.status IN ('scheduled', 'final', 'forfeit') AND games.archived_at IS NULL
         AND games.starts_at >= ? AND games.starts_at < ? ORDER BY games.starts_at DESC, games.id LIMIT 5`,
      row.team_id,
      row.starts_at,
      now,
    )
    .toArray()
    .reverse();
  const coming = gamesIn(core, row.team_id, now, Number.MAX_SAFE_INTEGER);
  const [next] = coming;
  const goalies = teamPlayerKinds(sql, row.team_id);
  const inGoal = (gameId: string) =>
    sql
      .exec<{ person_id: string }>(
        "SELECT person_id FROM availability WHERE game_id = ? AND status = 'in' ORDER BY set_at, person_id",
        gameId,
      )
      .toArray()
      .filter((one) => goalies.get(one.person_id) === "goalie")
      .map((one) => nameIn(core, row.team_id, one.person_id));
  const day = (game: CardGame) => weekday(game.starts_at, game.time_zone);
  const results = played.flatMap((game) => {
    const final = resultGame(sql, game.id);
    if (!final || final.goals_for === null) return [];
    const keeper = inGoal(game.id);
    return [
      [outcomeEmoji(final), day(game), headline(final)] as const,
      ...(keeper.length
        ? [["pos_g", "Goalie", list(keeper, "and")] as const]
        : []),
    ];
  });
  // Who has the next duty: the first that somebody was given.
  const [duty] = coming.flatMap((game) =>
    gameDuties(sql, game.id).flatMap(({ duty, personId }) =>
      personId
        ? [
            [
              `duty_${duty}`,
              `${DUTY_NAMES[duty]} ${dayOfDate(gameDateTime(game.starts_at, game.time_zone).toPlainDate(), null)}`,
              nameIn(core, row.team_id, personId),
            ] as const,
          ]
        : [],
    ),
  );
  const away = [...results, ...(duty ? [duty] : [])];
  const groups = [
    ...(away.length ? [{ say: "While you were away", facts: away }] : []),
    ...(next
      ? [
          {
            say: "Next",
            facts: [
              [
                "calendar",
                dayClock(next.starts_at, next.time_zone),
                `${capitalized(what(next))}, ${inCount(core, next.id)} in`,
              ] as const,
            ],
          },
        ]
      : []),
  ];
  const { lines: items } = openFor(core, row, "home", now);
  const buttons = [
    ...(next ? [lines(core, next.id)] : []),
    calendar(core),
  ] as unknown as Buttons;
  return items.length
    ? jobs({ say: `${name(team.name)}: welcome back`, items, groups, buttons })
    : sheet({
        say: `${name(team.name)}: welcome back. Nothing is waiting for you`,
        groups,
        buttons: [buttons],
      });
}

const RENDER = {
  to: toMessage,
  no: noMessage,
  still: stillMessage,
  home: homeMessage,
} as const;

/* ---- notices */

const noticeId = (row: Handover, kind: Notice) =>
  `${handoverPrefix}${row.id}:${kind}`;
const noticeOf = (core: Core, id: string) => {
  const [rowId = "", kind] = id.slice(handoverPrefix.length).split(":");
  return { row: findHandover(core.storage.sql, rowId), kind: kind as Notice };
};

function send(core: Core, row: Handover, kind: Notice) {
  const person = kind === "to" ? row.to_person : row.from_person;
  const seat = seatOf(core, row.team_id, person);
  if (!seat) return;
  enqueueNotice(core.storage, {
    id: noticeId(row, kind),
    userId: seat.discordId,
    ring: kind === "no" ? "captain.trouble" : "captain.week",
    startsAt: null,
    module: "team",
    replace: true,
    at: Date.now(),
    message: {} as Message,
  });
}

export function handoverReady(core: Core, id: string): "send" | "drop" {
  const { row, kind } = noticeOf(core, id);
  const person = kind === "to" ? row?.to_person : row?.from_person;
  // Both seats, by the rows as they are now.
  if (
    !row ||
    !person ||
    !seatOf(core, row.team_id, person) ||
    (kind !== "no" &&
      row.ended === null &&
      !seatOf(
        core,
        row.team_id,
        kind === "to" ? row.from_person : row.to_person,
      ))
  )
    return "drop";
  const message = RENDER[kind](core, row, nowSeconds());
  if (!message) return "drop";
  core.storage.sql.exec(
    "UPDATE notices SET message = ? WHERE id = ?",
    JSON.stringify(message),
    id,
  );
  return "send";
}

export function handoverSent(
  core: Core,
  id: string,
  sent?: { channelId: string; messageId: string },
) {
  const { row, kind } = noticeOf(core, id);
  if (!sent || !row || (kind !== "to" && kind !== "no")) return;
  core.storage.sql.exec(
    kind === "to"
      ? "UPDATE captain_handovers SET channel_id = ?, message_id = ? WHERE id = ?"
      : "UPDATE captain_handovers SET no_channel_id = ?, no_message_id = ? WHERE id = ?",
    sent.channelId,
    sent.messageId,
    row.id,
  );
}

export function handoverEdit(core: Core, id: string) {
  if (!id.startsWith(handoverPrefix)) return undefined;
  const { row, kind } = noticeOf(core, id);
  // The news that a no was taken back goes where the no was read.
  const [channelId, messageId] =
    kind === "to"
      ? [row?.channel_id, row?.message_id]
      : kind === "still"
        ? [row?.no_channel_id, row?.no_message_id]
        : [];
  return channelId && messageId ? { channelId, messageId } : undefined;
}

/* ---- the end */

const holds = (core: Core, row: Handover) =>
  !!teamOf(core, row.team_id) &&
  !!seatOf(core, row.team_id, row.from_person) &&
  !!seatOf(core, row.team_id, row.to_person);

/** Run by the alarm: a seat or a team that is gone ends it, and the welcome goes out on the last day. */
export function sweepHandovers(core: Core, now: number) {
  const { sql } = core.storage;
  for (const row of openHandovers(sql, now - LATE)) {
    if (!holds(core, row)) {
      endHandover(sql, row.id, "seat", now);
      continue;
    }
    if (row.back_told || row.back_at > now) continue;
    sql.exec("UPDATE captain_handovers SET back_told = 1 WHERE id = ?", row.id);
    send(core, row, "home");
  }
}

/** When there is next something to end or say, in epoch milliseconds. */
export function handoverWake(core: Core): number[] {
  const times = openHandovers(core.storage.sql, nowSeconds()).flatMap((row) =>
    !holds(core, row) ? [0] : row.back_told ? [] : [row.back_at * 1000],
  );
  return times.length ? [Math.min(...times)] : [];
}

/** For removing a person from a server: whoever had handed to them hears first again, not told why. */
export function forgetHandoversOf(core: Core, personId: string) {
  const now = nowSeconds();
  for (const row of forgetPersonHandovers(core.storage.sql, personId, now)) {
    const seat = seatOf(core, row.team_id, row.from_person);
    const team = teamOf(core, row.team_id);
    if (!seat || !team) continue;
    enqueueNotice(core.storage, {
      // Its own prefix: the row is gone, and a `handover:` notice is read from its row.
      id: `handover-first:${row.id}`,
      userId: seat.discordId,
      ring: "captain.week",
      startsAt: null,
      module: "team",
      at: Date.now(),
      message: sentence({
        say: `${name(team.name)}: you hear first again`,
        buttons: [[calendar(core)]],
      }),
    });
  }
}

/* ---- the private place */

const said = (
  context: TeamContext,
  say: string,
  buttons: Buttons = under(context, "everything"),
) => show(context, only(sentence({ say, buttons: [buttons] })));

const others = (core: Core, teamId: string, me: string) =>
  currentCa(core, teamId).filter((one) => one.personId !== me);

/** The teams where the presser holds a seat and there is somebody to hand to. */
const mine = (core: Core, actor: string) =>
  core.storage.sql
    .exec<{ id: string }>(
      "SELECT id FROM teams WHERE archived_at IS NULL ORDER BY name, id",
    )
    .toArray()
    .flatMap(({ id }) => {
      const me = currentCa(core, id).find((one) => one.discordId === actor);
      return me && others(core, id, me.personId).length
        ? [{ teamId: id, me }]
        : [];
    });

/** The list, with "Another day"; typed fields take its place after that was picked. */
const dayField = (
  core: Core,
  id: "from" | "back",
  label: string,
  typed: boolean,
) => {
  const today = Temporal.Now.plainDateISO(zoneOf(core));
  return typed
    ? F.write(id, label, { must: true, max: 10, hint: today.toString() })
    : F.select(id, label, [
        ...Array.from({ length: LISTED }, (_, n) => {
          const value = today.add({ days: n }).toString();
          return { value, label: dayOfDate(value, null) };
        }),
        { value: OTHER, label: "Another day" },
      ]);
};

function handForm(
  context: TeamContext,
  teamId: string,
  me: string,
  typed = false,
) {
  const { core } = context;
  const to = others(core, teamId, me);
  const names = namesIn(core.storage.sql, teamId);
  const who = to.length === 1 ? names.plain(to[0]?.personId ?? null) : "";
  const fields = [
    F.say(`Only you ${who ? `and ${who}` : "two"} see these days`),
    ...(who
      ? []
      : [
          F.select(
            "to",
            "To",
            to.map((one) => ({
              value: one.personId,
              label: names.plain(one.personId),
            })),
          ),
        ]),
    dayField(core, "from", "Away from", typed),
    dayField(core, "back", "Back on", typed),
  ];
  return form(
    at(core, teamId, "handover-send"),
    who ? `Hand over to ${who}` : "Hand over",
    fields as unknown as Parameters<typeof form>[2],
  );
}

/** While it runs or is to come: who has the team and when, and the way to take it back. */
const whileAway = (context: TeamContext, row: Handover) =>
  view({
    body: [
      sentence({
        say: `${nameIn(context.core, row.team_id, row.to_person)} has the team ${span(row)}`,
        note: "Your own games still ring",
        buttons: [[takeBack(context.core, row)]],
      }),
    ].flatMap((one) => one.components ?? []),
    ways: under(context, "everything"),
  });

function open(context: TeamContext, teamId: string, me: string, typed = false) {
  const row = handoverOf(context.core.storage.sql, teamId, me);
  return row && isOpen(row, nowSeconds())
    ? show(context, whileAway(context, row))
    : handForm(context, teamId, me, typed);
}

/** The presser's seat on the team named, checked again at every press. */
function seated(
  context: TeamContext,
  run: (teamId: string, me: string) => object,
) {
  const found = mine(context.core, context.actor.id);
  const one =
    found.find((team) => team.teamId === context.target.subject) ??
    (found.length === 1 ? found[0] : undefined);
  if (one) return run(one.teamId, one.me.personId);
  if (!found.length) return said(context, CA_ONLY);
  return said(
    context,
    "Which team?",
    found.slice(0, 4).map((team) =>
      press("open", at(context.core, team.teamId, "handover"), {
        label: teamOf(context.core, team.teamId)?.name ?? "Team",
      }),
    ) as readonly Button[] as Buttons,
  );
}

const once = (context: TeamContext, run: () => object) =>
  runMutation(context.core.storage, "mutations", `tm-int:${context.i.id}`, run);

function save(context: TeamContext, teamId: string, me: string) {
  const { core, i } = context;
  const { sql } = core.storage;
  const value = (id: string) => {
    const read = modalValue(i, id);
    return read?.value ?? read?.values?.[0] ?? "";
  };
  const open_ = handoverOf(sql, teamId, me);
  if (open_ && isOpen(open_, nowSeconds()))
    return show(context, whileAway(context, open_));
  const can = others(core, teamId, me);
  const to =
    can.length === 1 ? can[0] : can.find((one) => one.personId === value("to"));
  const picked = [value("from"), value("back")];
  const again: Buttons = [
    press("open", at(core, teamId, "handover-typed"), {
      label: "Another day",
    }),
  ];
  if (picked.includes(OTHER)) return said(context, "Type the days", again);
  const zone = zoneOf(core);
  const today = Temporal.Now.plainDateISO(zone);
  let first: Temporal.PlainDate;
  let last: Temporal.PlainDate;
  try {
    [first, last] = picked.map((day) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day ?? "")) throw new RangeError("day");
      return Temporal.PlainDate.from(day as string, { overflow: "reject" });
    }) as [Temporal.PlainDate, Temporal.PlainDate];
  } catch {
    return said(context, "That is not a day", again);
  }
  if (Temporal.PlainDate.compare(first, today) < 0)
    return said(context, "That day has passed", again);
  if (Temporal.PlainDate.compare(last, first) < 0)
    return said(context, "Back on is before Away from", again);
  if (
    first.until(last).days >= HANDOVER_DAYS ||
    today.until(first).days >= HANDOVER_DAYS
  )
    return said(context, `${HANDOVER_DAYS} days at most`, again);
  if (!to) return said(context, CA_ONLY);
  const now = nowSeconds();
  const seconds = (date: Temporal.PlainDate, hour = 0) =>
    date.toZonedDateTime({
      timeZone: zone,
      plainTime: new Temporal.PlainTime(hour),
    }).epochMilliseconds / 1000;
  const key = `${to.personId}|${first}|${last}`;
  const rangToday = open_?.rang_day === today.toString() ? open_.rang : 0;
  // Told once for the same days; a new message rings, an edit does not.
  const delivered = open_?.to_person === to.personId && !!open_.message_id;
  const ring =
    (!delivered || open_?.rang_what !== key) && rangToday < RINGS_A_DAY;
  // Nobody would be told, so nothing is handed over.
  if (!ring && !delivered) return said(context, "Try again tomorrow");
  const id = crypto.randomUUID().replaceAll("-", "").slice(0, 16);
  saveHandover(sql, {
    id,
    team_id: teamId,
    from_person: me,
    to_person: to.personId,
    first_day: first.toString(),
    last_day: last.toString(),
    starts_at: seconds(first),
    ends_at: seconds(last.add({ days: 1 })),
    back_at: seconds(last, BACK_HOUR),
    made_at: now,
    rang_what: ring ? key : (open_?.rang_what ?? ""),
    rang_day: today.toString(),
    rang: rangToday + (ring ? 1 : 0),
  });
  if (ring)
    sql.exec(
      "UPDATE captain_handovers SET channel_id = NULL, message_id = NULL WHERE id = ?",
      id,
    );
  const row = findHandover(sql, id) as Handover;
  if (ring || row.message_id) send(core, row, "to");
  return show(context, whileAway(context, row));
}

/** The row named by the press, when the presser is the one it names. */
function own(context: TeamContext, side: "from_person" | "to_person") {
  const { core, actor, target } = context;
  const row = findHandover(core.storage.sql, target.subject);
  return row && seatOf(core, row.team_id, row[side])?.discordId === actor.id
    ? row
    : undefined;
}

const GONE = "This has changed";

export const HANDOVER_HANDLERS: Partial<Record<string, TeamHandler>> = {
  handover: (context) =>
    seated(context, (teamId, me) => open(context, teamId, me)),
  "handover-new": (context) =>
    seated(context, (teamId, me) => open(context, teamId, me)),
  "handover-typed": (context) =>
    seated(context, (teamId, me) => open(context, teamId, me, true)),
  "handover-send": (context) =>
    once(context, () =>
      seated(context, (teamId, me) => save(context, teamId, me)),
    ),
  "handover-cant": (context) =>
    once(context, () => {
      const { sql } = context.core.storage;
      const row = own(context, "to_person");
      if (!row) return said(context, GONE);
      const now = nowSeconds();
      if (isOpen(row, now) && endHandover(sql, row.id, "no", now)) {
        sql.exec("DELETE FROM notices WHERE id = ?", noticeId(row, "still"));
        send(context.core, findHandover(sql, row.id) as Handover, "no");
      }
      const after = findHandover(sql, row.id) as Handover;
      const message = toMessage(context.core, after, now);
      return message ? { type: 7, data: message } : said(context, GONE);
    }),
  "handover-undo": (context) =>
    once(context, () => {
      const { sql } = context.core.storage;
      const row = own(context, "to_person");
      const now = nowSeconds();
      if (
        row?.ended !== "no" ||
        row.ends_at <= now ||
        !holds(context.core, row)
      )
        return said(context, GONE);
      sql.exec(
        "UPDATE captain_handovers SET ended_at = NULL, ended = NULL WHERE id = ?",
        row.id,
      );
      // A no that was not yet read is simply dropped; one that was is put right.
      const unread = sql
        .exec(
          "DELETE FROM notices WHERE id = ? RETURNING id",
          noticeId(row, "no"),
        )
        .toArray().length;
      if (!unread)
        send(context.core, findHandover(sql, row.id) as Handover, "still");
      const message = toMessage(
        context.core,
        findHandover(sql, row.id) as Handover,
        now,
      );
      return message ? { type: 7, data: message } : said(context, GONE);
    }),
  "handover-back": (context) =>
    once(context, () => {
      const { sql } = context.core.storage;
      const row = own(context, "from_person");
      if (!row) return said(context, GONE);
      const now = nowSeconds();
      if (isOpen(row, now) && endHandover(sql, row.id, "back", now)) {
        const after = findHandover(sql, row.id) as Handover;
        if (after.message_id) send(context.core, after, "to");
        else sql.exec("DELETE FROM notices WHERE id = ?", noticeId(row, "to"));
      }
      return said(context, "You hear first again");
    }),
};
