import {
  ButtonBuilder,
  ContainerBuilder,
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
  TextInputBuilder,
} from "@discordjs/builders";
import {
  CA_ONLY,
  EVENT_CANCELLED,
  EVENT_ENDED,
  GAME_DAY,
  REQUEST_OUT_OF_DATE,
} from "../copy";
import { clock, dayLabel, gameDateTime } from "../core/game-clock";
import { runMutation } from "../core/ledger";
import { eventRinkGuide, gameSheet, publicRinkPath } from "../core/rink-guides";
import {
  COMPONENTS_V2,
  escapeMarkdown,
  keepOrder,
  messageRows,
  richMessage,
  webUrl,
} from "../discord-layout";
import { modalValue, privateMessage, privateReply } from "../discord-ui";
import { answerEmoji, textEmoji } from "../emojis";
import { InputError } from "../errors";
import type { TeamEvent } from "../player/views";
import {
  isSnowflake,
  type Message,
  type MessageRows,
  noMentions,
} from "../protocol";
import { sha256Hex } from "../sha256";
import { DEFAULT_TIMEZONE } from "../zones";
import { ANNOUNCEMENT_MAX, type GameAnnouncement } from "./announcements";
import { ANSWERS, type Answer } from "./availability";
import {
  type CardGame,
  calledOffStatus,
  GAME_SQL,
  gameName,
  myGamesRow,
  versus,
} from "./card";
import type { TeamContext, TeamHandler } from "./discord";
import { answerEvent } from "./event-answers";
import { readEvent } from "./events";
import { standing } from "./game-discord";
import { playerGameExtras } from "./game-extras";
import { eventAction } from "./gameday-bench";
import { settingsOf } from "./posts";

const GREY = 0x747f8d;
const PAGE = 25;
const answerWord = { in: "In", maybe: "Maybe", out: "Out" };
const changed = "This announcement changed.";
const unavailable = "Game unavailable";
const encoder = new TextEncoder();
const fingerprint = (...parts: unknown[]) =>
  sha256Hex(encoder.encode(JSON.stringify(parts)));
const button = (id: string, label: string, style: 1 | 2 | 4 = 2) =>
  new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).toJSON();
const row = (
  ...buttons: MessageRows[number]["components"]
): MessageRows[number] => ({ type: 1, components: buttons });

/** A press on a shared card always opens a fresh private response. Only an ephemeral source may be edited. */
function show({ i }: TeamContext, message: Message) {
  const reply = privateMessage(message);
  return (i.message?.flags ?? 0) & 64 ? { type: 7, data: reply.data } : reply;
}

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

const stamp = (at: number, zone: string, withDay = true) => {
  const label = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    timeZoneName: "short",
  })
    .formatToParts(at * 1000)
    .find((part) => part.type === "timeZoneName")?.value;
  const time = `${clock(at, zone, "context")} ${label ?? zone}`;
  return withDay ? `${dayLabel(at, zone)} · ${time}` : time;
};
const gameLine = (game: CardGame) => {
  const status =
    game.status === "cancelled" || game.status === "postponed"
      ? calledOffStatus(game)
      : game.status === "final"
        ? `${textEmoji("game_final")} Final`
        : game.status === "forfeit"
          ? `${textEmoji("game_forfeit")} Forfeit`
          : "";
  return [
    `${textEmoji("game")} ${gameName(game)}`,
    stamp(game.starts_at, game.time_zone),
    status,
  ]
    .filter(Boolean)
    .join(" · ");
};
const noticeRef = (s: View, action: string, note?: GameAnnouncement) =>
  s
    .key(action, s.game.starts_at, s.game.status, note?.id, note?.version)
    .slice(0, 24);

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
  return new ButtonBuilder()
    .setStyle(5)
    .setLabel(`${GAME_DAY} events`)
    .setURL(url.toString())
    .toJSON();
}

/** The gathering may meet away from the game. Its public link carries only
 * the venue and sheet, even when opened from a private team panel. */
function eventGuide(place: string) {
  const guide = eventRinkGuide(place);
  if (!guide) return [];
  return [
    new ButtonBuilder()
      .setStyle(5)
      .setLabel("Rink guide")
      .setURL(webUrl(publicRinkPath(guide.id, gameSheet(guide, place)), ""))
      .toJSON(),
  ];
}
const position = (at: number, count: number) =>
  count > 1 ? ` ${at + 1} of ${count}` : "";
const noteText = (note: GameAnnouncement) =>
  [
    escapeMarkdown(note.text),
    [
      note.by && escapeMarkdown(note.by),
      `${note.version > 1 ? "Edited" : "Posted"} <t:${note.updatedAt}:f>`,
    ]
      .filter(Boolean)
      .join(" · "),
  ].join("\n");

function eventText(s: View, event: TeamEvent, at: number) {
  const overnight = !gameDateTime(event.startsAt, s.zone)
    .toPlainDate()
    .equals(gameDateTime(event.endsAt, s.zone).toPlainDate());
  const lines = [
    `**Team event${position(at, s.events.length)}** · ${escapeMarkdown(event.title)}`,
    `${stamp(event.startsAt, s.zone)} to ${stamp(event.endsAt, s.zone, overnight)}`,
    event.place && escapeMarkdown(event.place),
    event.note && escapeMarkdown(event.note),
  ];
  if (event.game && event.game.linkedStartsAt !== event.game.startsAt) {
    lines.push(
      `${textEmoji("game_moved")} Game moved from ${stamp(event.game.linkedStartsAt, event.game.timeZone)}`,
    );
  }
  if (event.cancelled) lines.push(`${textEmoji("cancel")} ${EVENT_CANCELLED}`);
  else {
    if (!event.canAnswer) lines.push(EVENT_ENDED);
    if (event.myAnswer)
      lines.push(
        `${textEmoji(answerEmoji(event.myAnswer))} Your reply · ${answerWord[event.myAnswer]}`,
      );
    const counts = ANSWERS.filter((answer) => event.counts[answer]).map(
      (answer) =>
        `${textEmoji(answerEmoji(answer))} ${answerWord[answer]} ${event.counts[answer]}`,
    );
    if (counts.length) lines.push(counts.join(" · "));
  }
  return lines.filter(Boolean).join("\n");
}

type Page = { notice?: number; event?: number; outcome?: string };
function panel(s: View, page: Page = {}) {
  const { game, writer, announcements, events } = s;
  const a = Math.max(0, Math.min(page.notice ?? 0, announcements.length - 1));
  const e = Math.max(0, Math.min(page.event ?? 0, events.length - 1));
  const note = announcements[a];
  const event = events[e];
  const container = new ContainerBuilder().setAccentColor(GREY);
  const text = (value: string) =>
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(value),
    );
  const buttons = (...items: MessageRows[number]["components"]) => {
    if (!items.length) return;
    for (const built of messageRows(keepOrder([row(...items)])))
      container.addActionRowComponents(built);
  };
  const turn = (notice: number, event: number, label: string) =>
    button(s.control("extras-page", `${notice}.${event}`), label);
  text(`## Announcements & events\n${gameLine(game)}`);
  if (page.outcome) text(page.outcome);
  if (!note && !event) text("No announcements or events yet");
  if (note)
    text(
      `**Announcement${position(a, announcements.length)}**\n${noteText(note)}`,
    );
  if (writer) {
    const edit = (action: string, label: string, selected?: GameAnnouncement) =>
      button(s.control(action, noticeRef(s, action, selected)), label);
    buttons(
      edit("announce", "Post announcement"),
      ...(note
        ? [
            edit("announce-edit", "Edit", note),
            edit("announce-remove", "Remove", note),
          ]
        : []),
    );
  }
  buttons(
    ...(a > 0 ? [turn(a - 1, e, "Newer")] : []),
    ...(a + 1 < announcements.length ? [turn(a + 1, e, "Older")] : []),
  );
  if (event) {
    text(eventText(s, event, e));
    if (event.canAnswer) {
      const ref = eventRef(s, event);
      buttons(
        ...ANSWERS.filter((answer) => answer !== event.myAnswer).map((answer) =>
          button(s.control(`event-${answer}`, ref), answerWord[answer]),
        ),
      );
    }
    buttons(
      ...(e > 0 ? [turn(a, e - 1, "Previous event")] : []),
      ...(e + 1 < events.length ? [turn(a, e + 1, "Next event")] : []),
    );
  }
  const another = s.sql
    .exec(
      "SELECT 1 FROM games WHERE team_id=? AND id<>? AND archived_at IS NULL LIMIT 1",
      game.team_id,
      game.id,
    )
    .toArray().length;
  buttons(
    button(s.control("extras-page"), "Refresh"),
    ...(another ? [button(s.control("other-games"), "Other games")] : []),
    button(`tm:me:${game.team_id}:team`, "Back to team"),
  );
  buttons(
    ...(event ? eventGuide(event.place) : []),
    ...(writer ? [rally(s)] : []),
  );
  return show(s.context, {
    flags: COMPONENTS_V2,
    components: [container.toJSON()],
    allowed_mentions: noMentions,
  });
}

function compose(s: View, note?: GameAnnouncement) {
  const input = new TextInputBuilder()
    .setCustomId("text")
    .setStyle(2)
    .setRequired(true)
    .setMinLength(1)
    .setMaxLength(ANNOUNCEMENT_MAX);
  if (note) input.setValue(note.text);
  const action = note ? "announce-save" : "announce-post";
  const label = `Visible to ${s.game.team_name} members`;
  const field = new LabelBuilder()
    .setLabel(label.length <= 45 ? label : "Visible to team members")
    .setTextInputComponent(input);
  const modal = new ModalBuilder()
    .setCustomId(s.control(action, noticeRef(s, action, note)))
    .setTitle(note ? "Edit announcement" : "Post announcement")
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(gameLine(s.game)),
    )
    .addLabelComponents(field);
  return { type: 9, data: modal.toJSON() };
}
function confirmRemoval(s: View, note: GameAnnouncement) {
  const action = "announce-delete";
  return show(
    s.context,
    richMessage(
      "Remove announcement?",
      [gameLine(s.game), noteText(note)],
      [
        row(
          button(s.control(action, noticeRef(s, action, note)), "Remove", 4),
          button(s.control("extras-page"), "Keep"),
        ),
      ],
      [],
      GREY,
    ),
  );
}

/** Pick another fixture of this same team. Re-read the page when a value comes back. */
function otherGames(s: View) {
  const { sql, game, context } = s;
  const page = Math.max(0, Number(s.arg ?? 0));
  if (!Number.isSafeInteger(page * PAGE)) return panel(s);
  const games = sql
    .exec<CardGame>(
      `${GAME_SQL} WHERE games.team_id=? AND games.archived_at IS NULL AND games.id<>?
     ORDER BY ABS(games.starts_at-?),games.starts_at,games.id LIMIT ? OFFSET ?`,
      game.team_id,
      game.id,
      game.starts_at,
      PAGE + 1,
      page * PAGE,
    )
    .toArray();
  if (!games.length) return panel(s);
  const visible = games.slice(0, PAGE);
  if (context.target.action === "pick-game") {
    const values = context.i.data?.values;
    const selected =
      values?.length === 1 && visible.find((g) => g.id === values[0]);
    const chosen = selected && read(context, selected.id);
    if (!chosen) return panel(s, { outcome: unavailable });
    return panel(chosen);
  }
  const select = new StringSelectMenuBuilder()
    .setCustomId(s.control("pick-game", String(page)))
    .setPlaceholder("Choose a game")
    .addOptions(
      visible.map((other) => ({
        label: stamp(other.starts_at, other.time_zone),
        description: versus(other).slice(0, 100),
        value: other.id,
      })),
    );
  const rows = [
    row(select.toJSON()),
    row(
      ...(page
        ? [button(s.control("other-games", String(page - 1)), "Previous")]
        : []),
      ...(games.length > PAGE
        ? [button(s.control("other-games", String(page + 1)), "Next")]
        : []),
      button(s.control("extras-page"), "Back"),
    ),
  ];
  return show(
    context,
    richMessage(escapeMarkdown(game.team_name), [], keepOrder(rows), [], GREY),
  );
}

type Receipt = {
  eventId?: string;
  noticeId?: string;
  noticeVersion?: number;
  outcome?: string;
};
function save(s: View, apply: () => Receipt) {
  const { i, core } = s.context;
  const intent = s.key(i.type, i.data?.custom_id, modalValue(i, "text")?.value);
  // Store no rendered panel. Even a duplicate delivery must show only what this member can still read.
  const result = runMutation(
    core.storage,
    "mutations",
    `tm-extras:${i.id}`,
    () => ({ intent, ...apply() }),
  );
  if (result.intent !== intent) throw new InputError(REQUEST_OUT_OF_DATE);
  const current = read(s.context);
  if (!current) throw new InputError(unavailable);
  const event = current.events.findIndex((e) => e.id === result.eventId);
  const notice = current.announcements.findIndex(
    (n) => n.id === result.noticeId,
  );
  return panel(current, {
    event,
    notice,
    outcome:
      result.noticeId &&
      current.announcements[notice]?.version !== result.noticeVersion
        ? undefined
        : result.outcome,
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
    return { eventId: event.id, outcome: "This event or your reply changed." };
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
function change(s: View): Receipt {
  const { target, i, actor } = s.context;
  const adding = target.action === "announce-post";
  const removing = target.action === "announce-delete";
  const note = adding
    ? undefined
    : s.announcements.find(
        (item) => noticeRef(s, target.action ?? "", item) === s.arg,
      );
  if (adding ? s.arg !== noticeRef(s, "announce-post") : !note)
    throw new InputError(adding ? "This game changed." : changed);
  const value = modalValue(i, "text")?.value;
  if (
    !removing &&
    (typeof value !== "string" || i.data?.components?.length !== 1)
  )
    throw new InputError("Check the announcement.");
  const id = note?.id ?? crypto.randomUUID();
  const result = eventAction(
    s.sql,
    { personId: s.seat.personId, discordId: actor.id, rank: s.seat.who.rank },
    s.now,
    {
      action: adding
        ? "announcement-add"
        : removing
          ? "announcement-remove"
          : "announcement-edit",
      team: s.game.team_id,
      gameId: s.game.id,
      announcementId: id,
      expectedVersion: note?.version,
      text: value,
    },
    s.zone,
    id,
  );
  if (!("saved" in result)) throw new InputError(changed);
  if (removing) return { outcome: "Announcement removed." };
  if (
    !result.current ||
    !("version" in result.current) ||
    typeof result.current.version !== "number"
  )
    throw new InputError(changed);
  return {
    noticeId: id,
    noticeVersion: result.current.version,
    outcome: adding ? "Announcement posted." : "Announcement saved.",
  };
}

const route: TeamHandler = (context) => {
  const { i, target } = context;
  const { action = "" } = target;
  const refuse = () =>
    show(context, privateReply(unavailable, [myGamesRow()]).data);
  const submit = action === "announce-post" || action === "announce-save";
  if (i.type !== (submit ? 5 : 3)) return refuse();
  const privateSource = ((i.message?.flags ?? 0) & 64) !== 0;
  if (action === "gameday") {
    if (target.arg !== i.guild_id) return refuse();
  } else if (!privateSource && !(submit && !i.message)) return refuse();
  const s = read(context);
  if (!s) return refuse();
  if (action === "gameday") return panel(s);
  if (target.arg?.split(".")[0] !== s.scope) return refuse();
  const { arg } = s;
  if (action === "other-games" || action === "pick-game") return otherGames(s);
  if (action === "extras-page") {
    if (!arg || !/^\d+\.\d+$/.test(arg)) return panel(s);
    const [notice, event] = arg.split(".").map(Number);
    return panel(s, { notice, event });
  }
  try {
    const answer = ANSWERS.find((a) => action === `event-${a}`);
    if (answer) return save(s, () => respond(s, answer));
    if (!s.writer) return panel(s, { outcome: CA_ONLY });
    if (submit || action === "announce-delete") return save(s, () => change(s));
    if (action === "announce" && arg === noticeRef(s, action))
      return compose(s);
    const note = s.announcements.find(
      (item) => noticeRef(s, action, item) === arg,
    );
    if (!note) throw new InputError(changed);
    return action === "announce-remove"
      ? confirmRemoval(s, note)
      : compose(s, note);
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    return panel(s, { outcome: error.message });
  }
};

export const GAME_EXTRAS_HANDLERS: Partial<Record<string, TeamHandler>> = {
  gameday: route,
  "other-games": route,
  "pick-game": route,
  "extras-page": route,
  announce: route,
  "announce-edit": route,
  "announce-remove": route,
  "announce-delete": route,
  "announce-post": route,
  "announce-save": route,
  "event-in": route,
  "event-maybe": route,
  "event-out": route,
};
