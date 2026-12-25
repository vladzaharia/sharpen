/** The second ticket: Tonight, from the day of the game until it is over, and the line the first one shrinks to. */

import { Temporal } from "@js-temporal/polyfill";
import { lateMinutesWords } from "../../copy";
import type { Core, Post, PostKind } from "../../core/module";
import { gameRinkPath, rinkGuideFor } from "../../core/rink-guides";
import {
  type Fact,
  name,
  press,
  type Rows,
  sentence,
  ticket,
} from "../../discord/parts";
import { webUrl } from "../../discord-layout";
import { lineEmoji } from "../../emojis";
import { nameOf, numberOf } from "../../people/facts";
import { gamePicture } from "../../pictures/game";
import { orWords } from "../../pictures/post";
import type { GameSpec } from "../../pictures/spec";
import { runningLateOpen } from "../../player/games";
import type { Message } from "../../protocol";
import { type CardGame, versus } from "../card";
import { cardPostId } from "../card-post";
import { gameDuties } from "../duties";
import { slotKind, slotLine, slotOrder } from "../lineup-slots";
import { playerKind } from "../positions";
import { readRoster } from "../roster";
import { whoIsIn } from "../whos-in";
import { whoFacts } from "../whos-in-discord";
import { isNight, type TicketFacts, type TicketState } from "./state";
import { clock, dayClock, eveningWord } from "./times";
import { gameWords, kitFact } from "./week";

/** The states the second ticket draws itself; a move or a call off reads the same day and night. */
export const NIGHT_STATES = new Set<TicketState>([
  "tonight",
  "tonight_open",
  "hole",
  "filled",
  "room",
  "started",
]);

/** When the players are to be dressed, this long before the puck drops. */
export const DRESSED_BEFORE = 600;

const zoned = (at: number, timeZone: string) =>
  Temporal.Instant.fromEpochMilliseconds(at * 1000).toZonedDateTimeISO(
    timeZone,
  );
const dateOf = (at: number, timeZone: string) =>
  zoned(at, timeZone).toPlainDate();

const personName = (core: Core, personId: string) =>
  nameOf(core.storage.sql, personId);

const goalieIn = (core: Core, gameId: string) => {
  const found = core.storage.sql
    .exec<{ id: string }>(
      "SELECT pe.id FROM sub_ask_people p JOIN sub_asks a ON a.id = p.ask_id JOIN availability v ON v.game_id = a.game_id AND v.person_id = p.person_id JOIN people pe ON pe.id = p.person_id WHERE a.game_id = ? AND a.kind = 'goalie' AND p.state = 'accepted' AND v.status = 'in'",
      gameId,
    )
    .toArray()[0];
  return found && { id: found.id, name: personName(core, found.id) };
};

/** Who said they are running late, and by how much. */
function lateFact(core: Core, gameId: string): Fact | false {
  const late = core.storage.sql
    .exec<{ id: string; minutes: number | null }>(
      "SELECT p.id, a.running_late_minutes AS minutes FROM availability a JOIN people p ON p.id = a.person_id WHERE a.game_id = ? AND a.status = 'in' AND a.timing = 'late' ORDER BY a.running_late_at, p.id",
      gameId,
    )
    .toArray();
  return (
    late.length > 0 && [
      "answer_late",
      `${late.length} late`,
      late
        .map((one) =>
          one.minutes
            ? `${name(personName(core, one.id))}, ${lateMinutesWords(one.minutes).replace(/ late$/, "")}`
            : name(personName(core, one.id)),
        )
        .join("; "),
    ]
  );
}

/** The picture of a game on its night, in the state it is in. */
export function faceOf(
  core: Core,
  game: CardGame,
  state: TicketState,
  word: string,
  room: string,
): GameSpec | undefined {
  const spec = gamePicture(core, game);
  if (!spec) return;
  const face: GameSpec["face"] =
    state === "hole" || state === "filled" || state === "room"
      ? state
      : state === "started"
        ? "started"
        : "time";
  const goalie = state === "filled" ? goalieIn(core, game.id) : undefined;
  const number = goalie && numberOf(core.storage.sql, goalie.id, game.team_id);
  return {
    face,
    alt: `${state === "started" ? "Started" : word}, ${spec.alt}`,
    data: {
      ...spec.data,
      word,
      ...(game.jersey === "dark" || game.jersey === "light"
        ? { kit: game.jersey }
        : {}),
      ...(room && { room }),
      ...(state === "room" && {
        dressed: clock(game.starts_at - DRESSED_BEFORE, game.time_zone).replace(
          / [AP]M$/,
          "",
        ),
      }),
      ...(goalie && {
        seat: "goalie" as const,
        who: goalie.name,
        ...(number && { number }),
      }),
      ...(state === "hole" && { seat: "goalie" as const }),
    },
  };
}

export function nightTicket(
  core: Core,
  game: CardGame,
  facts: TicketFacts,
  state: TicketState,
  now: number,
): Message {
  const practice = game.kind === "practice";
  const word = eveningWord(game.starts_at, game.time_zone, now);
  const rink = name(game.rink.trim());
  const at = clock(game.starts_at, game.time_zone);
  const against = game.opponent ? `vs ${name(game.opponent)}` : versus(game);
  const where = [`${at} ${against}`, rink].filter(Boolean).join(", ");
  const room = facts.room.trim();
  const roomSaid = room && (/^\d/.test(room) ? `Room ${room}` : name(room));
  const open =
    facts.skaters.max === null ? 0 : facts.skaters.max - facts.skaters.in;
  const noGoalie = facts.needs.goalies > 0 && !facts.goalies.in;
  const short = facts.needs.players - facts.skaters.in - facts.goalies.in;
  const goalie = state === "filled" ? goalieIn(core, game.id)?.name : undefined;

  let say: string;
  if (practice)
    say = [`Practice ${word.toLowerCase()}`, at, rink, roomSaid]
      .filter(Boolean)
      .join(", ");
  else if (state === "hole")
    say = `${noGoalie ? `No goalie for ${word.toLowerCase()}` : `${short} short for ${word.toLowerCase()}`}. ${facts.skaters.in} ${facts.skaters.in === 1 ? "skater" : "skaters"} in`;
  else if (goalie) say = `${name(goalie)} is in goal ${word.toLowerCase()}`;
  else if (state === "room")
    say = `${[roomSaid, rink].filter(Boolean).join(", ")}. Dressed by ${clock(game.starts_at - DRESSED_BEFORE, game.time_zone)}`;
  else if (state === "started") say = `Started at ${where}`;
  else
    say = `${word}, ${where}${state === "tonight_open" && open > 0 ? `. ${open} ${open === 1 ? "spot" : "spots"} open` : ""}`;

  const lines = lineupFacts(core, game.id, goalie);
  const who = () =>
    whoFacts(
      whoIsIn(core.storage.sql, game.id, ""),
      true,
      state === "started" ? 0 : open,
    );
  const beer = gameDuties(core.storage.sql, game.id).find(
    (duty) => duty.duty === "beer",
  )?.personId;
  const beerName = beer && personName(core, beer);
  const listed: (Fact | string | false | undefined)[] =
    state === "hole"
      ? [["rink", "", where]]
      : [
          // The jersey, then the game: the face says neither. A practice is the game.
          state === "room" &&
            kitFact(
              practice
                ? { jersey: game.jersey, rink: "" }
                : {
                    jersey: game.jersey,
                    rink: `${at} ${game.opponent ? `vs ${game.opponent}` : against}`,
                  },
            ),
          state === "filled" && !!rink && ["rink", "", where],
          ...(lines ?? who()),
          state !== "started" && lateFact(core, game.id),
          state !== "started" &&
            !!beerName && ["duty_beer", "Beer", name(beerName)],
        ];

  const to = (action: string) => `tm:game:${game.id}:${action}`;
  const guildId = core.storage.kv.get<string>("guild-id");
  const guide =
    guildId &&
    rinkGuideFor(game.rink) &&
    press("guide", webUrl(gameRinkPath(game.id), guildId));
  const answering = [press("in", to("in")), press("out", to("out"))];
  // Running late is offered only while it is taken.
  const late = runningLateOpen(game, Date.now() / 1000)
    ? [press("late", to("late"))]
    : [];
  const playing =
    open > 0
      ? [press("in", to("in")), ...late, press("out", to("out"))]
      : [...late, press("drop", to("out"))];
  // Nobody to mind the net asks for a goalie, a short bench for a skater. In and Out are behind More.
  const hole = state === "hole" && [
    noGoalie ? press("know", to("know")) : press("bring", to("bring")),
    press("more", to("more")),
  ];
  const buttons =
    state === "started"
      ? []
      : hole
        ? hole
        : practice || (state === "tonight_open" && !lines)
          ? answering
          : playing;
  // The hole is one question: the rink guide waits behind More.
  const row = guide && !hole ? [...buttons, guide] : buttons;
  // A rink with no guide still leaves a started ticket one way in.
  if (!row.length) row.push(press("more", to("more")));

  return ticket({
    // A practice says its room in words and keeps the time on its face.
    face: orWords(() =>
      faceOf(
        core,
        game,
        practice && state === "room" ? "tonight" : state,
        word,
        practice && state === "room" ? "" : room,
      ),
    ),
    say,
    ...(state === "hole" && { note: holeNote(core, game, noGoalie) }),
    facts: listed as Fact[],
    buttons: (row.length ? [row] : []) as Rows,
  });
}

/** Who is out of the net, and who is looking once a Captain has started an ask. */
function holeNote(core: Core, game: CardGame, noGoalie: boolean) {
  const { sql } = core.storage;
  const out = noGoalie
    ? sql
        .exec<{ id: string }>(
          "SELECT p.id FROM availability a JOIN people p ON p.id = a.person_id WHERE a.game_id = ? AND a.status = 'out' ORDER BY p.id",
          game.id,
        )
        .toArray()
        .filter((one) => playerKind(sql, one.id, game.team_id) === "goalie")
        .map((one) => name(personName(core, one.id)))
    : [];
  const asker = sql
    .exec<{ id: string }>(
      "SELECT p.id FROM sub_asks a JOIN people p ON p.id = a.started_by WHERE a.game_id = ? AND a.state = 'asking' ORDER BY a.started_at LIMIT 1",
      game.id,
    )
    .toArray()[0]?.id;
  const askedBy = asker ? personName(core, asker) : "";
  return [
    out.length && `${out.join(" and ")} ${out.length === 1 ? "is" : "are"} out`,
    asker && `${name(askedBy.split(" ")[0] ?? askedBy)} is on it`,
  ]
    .filter(Boolean)
    .join(". ");
}

/** A published lineup, one fact a line, then the defense and who is in goal. Whoever has since dropped is left out. */
function lineupFacts(
  core: Core,
  gameId: string,
  goalie: string | undefined,
): Fact[] | undefined {
  const roster = readRoster(core.storage.sql, gameId);
  if (roster?.state !== "published") return;
  const out = new Set(
    core.storage.sql
      .exec<{ person_id: string }>(
        "SELECT person_id FROM availability WHERE game_id = ? AND status = 'out'",
        gameId,
      )
      .toArray()
      .map((row) => row.person_id),
  );
  const slots = (roster.publishedSlots ?? [])
    .filter(({ personId }) => !out.has(personId))
    .sort((a, b) => slotOrder(a.slot, b.slot));
  const names = (ids: string[]) =>
    ids.map((id) => name(personName(core, id))).join(", ");
  const on = (kind: string, line?: number) =>
    slots
      .filter(
        ({ slot }) =>
          slotKind(slot) === kind && (!line || slotLine(slot) === line),
      )
      .map(({ personId }) => personId);
  const goal = goalie ? [goalie] : on("goal");
  return [
    ...new Set(
      slots.flatMap(({ slot }) =>
        slotKind(slot) === "line" ? [slotLine(slot)] : [],
      ),
    ),
  ]
    .map((n): Fact => [lineEmoji(n), `Line ${n}`, names(on("line", n))])
    .concat(
      on("pair").length ? [["pos_d", "Defense", names(on("pair"))]] : [],
      goal.length ? [["goalie_start", "Goalie", names(goal)]] : [],
    );
}

type Card = {
  channel_id: string;
  message_id: string | null;
  active: number;
};
const cardOf = (core: Core, gameId: string) =>
  core.storage.sql
    .exec<Card>(
      "SELECT channel_id, message_id, active FROM posts WHERE id = ?",
      cardPostId(gameId),
    )
    .toArray()[0];

/** The first ticket of a game, once the second stands below it: one line and the way down. */
export function weekLine(
  gameOf: (core: Core, post: Post) => CardGame | undefined,
  factsOf: (core: Core, game: CardGame) => TicketFacts,
  keptFrom: (game: CardGame) => number,
): PostKind {
  const words = (game: CardGame) =>
    [gameWords(game), name(game.rink.trim())].filter(Boolean).join(", ");
  return {
    ring: "ticket.night",
    edges: () => [],
    phase(core, post) {
      const game = gameOf(core, post);
      if (!game) return "gone";
      if (Date.now() / 1000 >= keptFrom(game)) return "kept";
      const card = cardOf(core, game.id);
      // Until the second ticket has its id, the first one stays as it was.
      if (!card?.message_id) return "full";
      return `short:${card.message_id}:${isNight(factsOf(core, game), Date.now() / 1000)}:${dayClock(game.starts_at, game.time_zone)}:${words(game)}`;
    },
    // While the second ticket is on its way there is nothing to point down to.
    waits(core, post) {
      const game = gameOf(core, post);
      if (!game || Date.now() / 1000 >= keptFrom(game)) return false;
      const card = cardOf(core, game.id);
      return !!card?.active && !card.message_id;
    },
    render(core, post) {
      const game = gameOf(core, post);
      const card = game && cardOf(core, game.id);
      const guildId = core.storage.kv.get<string>("guild-id");
      if (!game || !card?.message_id || !guildId) return null;
      if (Date.now() / 1000 >= keptFrom(game)) return null;
      return sentence({
        say: words(game),
        buttons: [
          press(
            "down",
            `https://discord.com/channels/${guildId}/${card.channel_id}/${card.message_id}`,
            isNight(factsOf(core, game), Date.now() / 1000)
              ? {}
              : { label: "The ticket" },
          ),
        ],
      });
    },
  };
}

/**
 * The night of a game has come and its ticket was posted before it: the message becomes the week's line, and the
 * ticket goes out again as a new message. Both rows change in one step, so a restart finds one or the other.
 * A night splits once, by the date of the game.
 */
export function splitTicket(
  core: Core,
  game: CardGame,
  facts: TicketFacts,
  now: number,
) {
  if (game.status !== "scheduled" || !isNight(facts, now)) return;
  if (now >= game.starts_at) return;
  const { sql } = core.storage;
  const split = sql.exec(
    `INSERT OR IGNORE INTO posts (id, kind, channel_id, expires_at, publish_at, module, subject, message_id, revision, published_revision, published_phase, next_attempt)
     SELECT ?, 'game-week', channel_id, expires_at, publish_at, module, subject, message_id, 0, 0, 'full', 0 FROM posts
     WHERE id = ? AND active = 1 AND message_id IS NOT NULL AND published_phase NOT LIKE '%:night'`,
    `game:${game.id}:week:${dateOf(game.starts_at, game.time_zone)}`,
    cardPostId(game.id),
  ).rowsWritten;
  if (!split) return;
  sql.exec(
    "UPDATE posts SET message_id = NULL, published_revision = -1, published_phase = '', picture_key = NULL, attachment_id = NULL, sent_hash = NULL, edited_at = NULL, settle_by = NULL, send_channel = NULL, generation = generation + 1, revision = revision + 1, lost = 0, attempts = 0, next_attempt = 0 WHERE id = ?",
    cardPostId(game.id),
  );
}

/**
 * A night's ticket that was never sent and will not be gives the first message back, so it goes on saying what the
 * game is. The week row stays, retired, so that the night does not split a second time.
 */
export function mergeUnsent(core: Core) {
  const { sql } = core.storage;
  for (const week of sql
    .exec<{ id: string; card: string; message_id: string }>(
      `SELECT w.id, c.id AS card, w.message_id FROM posts w JOIN posts c ON c.id = 'game:' || w.subject || ':card'
       WHERE w.module = 'team' AND w.kind = 'game-week' AND w.active = 1 AND w.message_id IS NOT NULL
         AND w.published_phase = 'full' AND c.active = 0 AND c.message_id IS NULL`,
    )
    .toArray()) {
    sql.exec("UPDATE posts SET active = 0 WHERE id = ?", week.id);
    sql.exec(
      "UPDATE posts SET active = 1, message_id = ?, published_revision = -1, revision = revision + 1, attempts = 0, next_attempt = 0, last_error = NULL WHERE id = ?",
      week.message_id,
      week.card,
    );
  }
}
