import { EVENT_CANCELLED, EVENT_ENDED, REQUEST_OUT_OF_DATE } from "../copy";
import { clock, dayAndTime, gameDateTime } from "../core/game-clock";
import { runMutation } from "../core/ledger";
import { eventRinkGuide, gameSheet, publicRinkPath } from "../core/rink-guides";
import { press, row, text, view } from "../discord/parts";
import { refused } from "../discord/refusals";
import { under } from "../discord/views/private";
import { escapeMarkdown, escapeText, webUrl } from "../discord-layout";
import { privateMessage } from "../discord-ui";
import { answerEmoji, textEmoji } from "../emojis";
import { InputError } from "../errors";
import type { TeamEvent } from "../player/views";
import { isSnowflake } from "../protocol";
import { sha256Hex } from "../sha256";
import { DEFAULT_TIMEZONE } from "../zones";
import type { GameAnnouncement } from "./announcements";
import { ANSWERS, type Answer } from "./availability";
import { type CardGame, calledOffStatus, GAME_SQL } from "./card";
import type { TeamContext, TeamHandler } from "./discord";
import { answerEvent } from "./event-answers";
import { readEvent } from "./events";
import { standing } from "./game-discord";
import { playerGameExtras } from "./game-extras";
import { settingsOf } from "./posts";

const answerWord = { in: "In", maybe: "Maybe", out: "Out" };
const unavailable = "This game is gone";
const encoder = new TextEncoder();
const fingerprint = (...parts: unknown[]) =>
  sha256Hex(encoder.encode(JSON.stringify(parts)));
type Buttons = Parameters<typeof row>[0];

function read(context: TeamContext, id = context.target.subject) {
  const { core, i, actor } = context;
  const guild = i.guild_id;
  if (!isSnowflake(guild) || guild !== core.storage.kv.get("guild-id")) return;
  const seat = standing(context, actor);
  if (!seat) return;
  const sql = core.storage.sql;
  const zone = settingsOf(core)?.timeZone ?? DEFAULT_TIMEZONE;
  const now = Math.floor(Date.now() / 1000);
  const extras = playerGameExtras(
    sql,
    {
      personId: seat.personId,
      actorId: actor.id,
      rank: seat.who.rank,
      now,
      zone,
    },
    id,
  );
  if (!extras) return;
  const game = sql.exec<CardGame>(`${GAME_SQL} WHERE games.id=?`, id).one();
  const rank = seat.who.rank(game.team_id);
  const writer = rank === "captain" || rank === "alternate";
  // A fingerprint keeps UUIDs and versions inside Discord’s 40-character argument.
  // It identifies the exact private choice shown. The live rank above grants access.
  const key = (...parts: unknown[]) =>
    fingerprint(guild, actor.id, seat.personId, game.team_id, id, ...parts);
  const scope = key("panel").slice(0, 10);
  const control = (action: string, arg?: string) =>
    `tm:game:${game.id}:${action}:${scope}${arg ? `.${arg}` : ""}`;
  const arg = context.target.arg?.slice(scope.length + 1);
  return {
    context,
    sql,
    seat,
    game,
    now,
    zone,
    guild,
    writer,
    key,
    scope,
    control,
    arg,
    ...extras,
  };
}
type View = NonNullable<ReturnType<typeof read>>;

const eventKey = (s: View, event: TeamEvent) =>
  s.key("event", event.id).slice(0, 12);
function eventRef(s: View, event: TeamEvent) {
  const saved = readEvent(s.sql, event.id);
  if (!saved || saved.teamId !== s.game.team_id || saved.gameId !== s.game.id)
    throw new InputError("Event not found.");
  const version = s
    .key("answer", event.id, saved.version, event.myAnswerVersion)
    .slice(0, 12);
  return `${eventKey(s, event)}.${version}`;
}
function rally(s: View) {
  const url = new URL(
    webUrl(`/apps/gameday/${encodeURIComponent(s.game.id)}`, s.guild),
  );
  url.searchParams.set("team", s.game.team_id);
  url.searchParams.set("tab", "game");
  return press("rally", url.toString());
}

/** The gathering may meet away from the game. Its public link carries only
 * the venue and sheet, even when opened from a private team page. */
function eventGuide(place: string) {
  const guide = eventRinkGuide(place);
  return guide
    ? [
        press(
          "guide",
          webUrl(publicRinkPath(guide.id, gameSheet(guide, place)), ""),
        ),
      ]
    : [];
}
const noteText = (note: GameAnnouncement, now: number, zone: string) =>
  [
    `**${escapeText(note.text)}**`,
    [note.by && escapeMarkdown(note.by), dayAndTime(note.updatedAt, now, zone)]
      .filter(Boolean)
      .join(", "),
  ].join("\n");

function eventText(s: View, event: TeamEvent) {
  const overnight = !gameDateTime(event.startsAt, s.zone)
    .toPlainDate()
    .equals(gameDateTime(event.endsAt, s.zone).toPlainDate());
  const lines = [
    `**${escapeMarkdown(event.title)}**`,
    `${dayAndTime(event.startsAt, s.now, s.zone)} to ${overnight ? dayAndTime(event.endsAt, s.now, s.zone) : clock(event.endsAt, s.zone, "context")}`,
    event.place && escapeMarkdown(event.place),
    event.note && escapeText(event.note),
  ];
  if (event.game && event.game.linkedStartsAt !== event.game.startsAt)
    lines.push(
      `${textEmoji("game_moved")} The game moved from ${dayAndTime(event.game.linkedStartsAt, s.now, event.game.timeZone)}`,
    );
  if (event.cancelled) lines.push(`${textEmoji("cancel")} ${EVENT_CANCELLED}`);
  else {
    if (!event.canAnswer) lines.push(EVENT_ENDED);
    if (event.myAnswer)
      lines.push(
        `${textEmoji(answerEmoji(event.myAnswer))} Your answer: ${answerWord[event.myAnswer]}`,
      );
    const counts = ANSWERS.filter((answer) => event.counts[answer]).map(
      (answer) => `${event.counts[answer]} ${answerWord[answer].toLowerCase()}`,
    );
    if (counts.length) lines.push(counts.join(", "));
  }
  return lines.filter(Boolean).join("\n");
}

type Page = {
  notice?: number;
  event?: number;
  outcome?: string;
  mark?: "denied";
};
/** What the team wrote about a game and what it does around it: a message and an event at a time. */
function panel(s: View, page: Page = {}) {
  const { game, announcements, events } = s;
  const a = Math.max(0, Math.min(page.notice ?? 0, announcements.length - 1));
  const e = Math.max(0, Math.min(page.event ?? 0, events.length - 1));
  const note = announcements[a];
  const event = events[e];
  const day = dayAndTime(game.starts_at, s.now, game.time_zone);
  const turn = (
    action: "newer" | "older",
    notice: number,
    at: number,
    label?: string,
  ) =>
    press(action, s.control("extras-page", `${notice}.${at}`), {
      ...(label && { label }),
    });
  const rows = (...all: ReturnType<typeof press>[][]) =>
    all.flatMap((one) => (one.length ? [row(one as unknown as Buttons)] : []));
  const ref = event?.canAnswer ? eventRef(s, event) : "";
  return privateMessage(
    view({
      done: page.outcome,
      mark: page.mark,
      body: [
        text(
          note || event
            ? `### Team news for ${day}`
            : `### Nothing is up for ${day}`,
        ),
        ...(game.status === "cancelled" || game.status === "postponed"
          ? [text(calledOffStatus(game))]
          : []),
        ...(note ? [text(noteText(note, s.now, s.zone))] : []),
        ...rows([
          ...(a > 0 ? [turn("newer", a - 1, e)] : []),
          ...(a + 1 < announcements.length ? [turn("older", a + 1, e)] : []),
        ]),
        ...(event ? [text(eventText(s, event))] : []),
        ...rows(
          event?.canAnswer
            ? ANSWERS.filter((answer) => answer !== event.myAnswer).map(
                (answer) => press(answer, s.control(`event-${answer}`, ref)),
              )
            : [],
          [
            ...(e > 0 ? [turn("newer", a, e - 1, "Previous event")] : []),
            ...(e + 1 < events.length
              ? [turn("older", a, e + 1, "Next event")]
              : []),
          ],
          [
            ...(event ? eventGuide(event.place) : []),
            ...(s.writer
              ? [
                  press("tell", `tm:game:${game.id}:words`, { look: "plain" }),
                  rally(s),
                ]
              : []),
          ],
        ),
      ],
      ways: under(s.context, "everything"),
    }),
    s.context.i,
  );
}

type Receipt = { eventId: string; outcome?: string };
function save(s: View, apply: () => Receipt) {
  const { i, core } = s.context;
  const intent = s.key(i.type, i.data?.custom_id);
  // Store no rendered page. Even a duplicate delivery must show only what this member can still read.
  const result = runMutation(
    core.storage,
    "mutations",
    `tm-extras:${i.id}`,
    () => ({ intent, ...apply() }),
  );
  if (result.intent !== intent) throw new InputError(REQUEST_OUT_OF_DATE);
  const current = read(s.context);
  if (!current) throw new InputError(unavailable);
  return panel(current, {
    event: current.events.findIndex((e) => e.id === result.eventId),
    outcome: result.outcome,
    mark: result.outcome ? "denied" : undefined,
  });
}

function respond(s: View, answer: Answer): Receipt {
  const arg = s.arg;
  const event = s.events.find(
    (item) => eventKey(s, item) === arg?.split(".")[0],
  );
  if (!event) throw new InputError("Event not found.");
  if (!event.canAnswer) return { eventId: event.id };
  if (eventRef(s, event) !== arg)
    return { eventId: event.id, outcome: "This event changed. Answer again" };
  answerEvent(
    s.sql,
    s.seat.who,
    event.id,
    answer,
    s.now,
    event.myAnswerVersion,
  );
  return { eventId: event.id };
}

const route: TeamHandler = (context) => {
  const { i, target } = context;
  const { action = "" } = target;
  const refuse = () =>
    privateMessage(
      refused(unavailable, [row([press("next", "tm:me:-:next")])]),
      i,
    );
  if (i.type !== 3) return refuse();
  const privateSource = ((i.message?.flags ?? 0) & 64) !== 0;
  if (action === "gameday") {
    if (target.arg !== i.guild_id) return refuse();
  } else if (!privateSource) return refuse();
  const s = read(context);
  if (!s) return refuse();
  if (action === "gameday") return panel(s);
  if (target.arg?.split(".")[0] !== s.scope) return refuse();
  const { arg } = s;
  const answer = ANSWERS.find((a) => action === `event-${a}`);
  if (!answer) {
    if (!arg || !/^\d+\.\d+$/.test(arg)) return panel(s);
    const [notice, event] = arg.split(".").map(Number);
    return panel(s, { notice, event });
  }
  try {
    return save(s, () => respond(s, answer));
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    return panel(s, { outcome: error.message, mark: "denied" });
  }
};

export const GAME_EXTRAS_HANDLERS: Partial<Record<string, TeamHandler>> = {
  gameday: route,
  "extras-page": route,
  "event-in": route,
  "event-maybe": route,
  "event-out": route,
};
