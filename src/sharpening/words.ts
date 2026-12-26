/** How a session, its slots and its hollows are said to players, and the drawings that go with them. */
import {
  clock,
  daysAway,
  gameDateTime,
  gameDay,
  weekdayOf,
} from "../core/game-clock";
import { escapeMarkdown, escapeText } from "../discord-layout";
import { hollowSize, textEmoji } from "../emojis";
import { HOLLOW_CATALOG } from "../hollows";
import type { Reservation, SessionConfig } from "../model";
import type { PictureSpec } from "../pictures/spec";

type Sql = Pick<SqlStorage, "exec">;

/** What the server knows about a session beside its own settings. */
export type SessionPlace = {
  zone: string;
  /** "Ice Owls vs Northshore, 9:30 PM": the game the session is for. */
  game?: string;
  /** "Iceplex": where that game is. */
  arena?: string;
};

const DAY = 86_400;
export const slotAt = (
  config: Pick<SessionConfig, "startsAt" | "slotMinutes">,
  slot: number,
) => config.startsAt + slot * (config.slotMinutes ?? 5) * 60;

/** "tonight", "today", "tomorrow", "Thu", or "Thu Dec 24" once the weekday alone could be another week's. */
export function sessionDay(at: number, now: number, zone: string) {
  const day = gameDay(at, now, zone);
  if (/^To/.test(day)) return day.toLowerCase();
  const away = daysAway(at, now, zone);
  return away > 0 && away < 7 ? weekdayOf(gameDateTime(at, zone)) : day;
}
export const capital = (words: string) =>
  words.charAt(0).toUpperCase() + words.slice(1);
/** "tonight at 8:10 PM", "Thu at 8:10 PM". */
export const dayAndTime = (at: number, now: number, zone: string) =>
  `${sessionDay(at, now, zone)} at ${clock(at, zone)}`;

/** "Tonight", "Today", "Tomorrow", or "Sun Dec 20" in full, for a list. */
export const listDay = gameDay;

/** The instants at which `sessionDay` starts to say something else. */
export function dayEdges(at: number, zone: string) {
  const day = gameDateTime(at, zone).toPlainDate();
  return [day, day.subtract({ days: 1 }), day.subtract({ days: 6 })].map(
    (date) => date.toZonedDateTime(zone).epochMilliseconds / 1000,
  );
}

/** The emoji of a hollow's size, which stands beside the size in words. */
export const hollowMark = (id: string) =>
  id.startsWith("fire-")
    ? textEmoji("fire_ring")
    : textEmoji(`hollow_${id.replace(/^radius-/, "").replaceAll("-", "_")}`);
/** Its emoji and its size. */
export const hollowFact = (id: string, after = "") =>
  `${hollowMark(id)} ${hollowSize(id)}${after}`.trim();
/** How a hollow skates beside the one it is compared with, in words; FIRE by the two radii it stands between. */
export function besideHollow(id: string, from = "radius-1_2") {
  const find = (one: string) => HOLLOW_CATALOG.find((h) => h.id === one);
  const [to, than] = [find(id), find(from)];
  if (!to) return undefined;
  if (to.kind === "FIRE")
    return `Bite of ${to.guide.bite}, glide of ${to.guide.glide}`.replaceAll(
      " radius",
      "",
    );
  if (than?.kind !== "Radius" || than === to) return undefined;
  return to.guide.position < than.guide.position
    ? `More bite, less glide than ${hollowSize(from)}`
    : `More glide, less bite than ${hollowSize(from)}`;
}
export const drawn = (id: string) => hollowSize(id).replace(/″| FIRE/g, "");

/** What the session is before: its game, or what its sharpener wrote. */
export const beforeWhat = (config: SessionConfig, { game }: SessionPlace) =>
  game ? `before ${escapeMarkdown(game)}` : escapeText(config.description);
export const beforeNote = (config: SessionConfig, place: SessionPlace) =>
  place.game ? capital(beforeWhat(config, place)) : beforeWhat(config, place);

/** The game named in the session's description that follows it the same day, and its arena. */
export function sessionGame(
  sql: Sql,
  config: SessionConfig,
  zone: string,
): Pick<SessionPlace, "game" | "arena"> {
  if (
    !sql.exec("SELECT 1 FROM sqlite_master WHERE name = 'games'").toArray()
      .length
  )
    return {};
  const end = slotAt(config, config.capacity);
  const day = gameDateTime(config.startsAt, zone).toPlainDate();
  const words = config.description.toLowerCase();
  const game = sql
    .exec<{
      team: string;
      opponent: string;
      starts_at: number;
      rink: string;
    }>(
      `SELECT t.name AS team, g.opponent, g.starts_at, g.rink FROM games g JOIN teams t ON t.id = g.team_id
       WHERE g.status = 'scheduled' AND g.archived_at IS NULL AND t.archived_at IS NULL
         AND g.starts_at >= ? AND g.starts_at < ? AND g.opponent <> '' ORDER BY g.starts_at, g.id`,
      end,
      end + DAY,
    )
    .toArray()
    .find(
      (one) =>
        words.includes(one.opponent.toLowerCase()) &&
        gameDateTime(one.starts_at, zone).toPlainDate().equals(day),
    );
  if (!game) return {};
  const arena = game.rink.split(",")[0]?.trim();
  return {
    game: `${game.team} vs ${game.opponent}, ${clock(game.starts_at, zone)}`,
    ...(arena && { arena }),
  };
}

/* ---- drawings */
const stubOf = (at: number, zone: string) => {
  const date = gameDateTime(at, zone);
  return { day: weekdayOf(date), date: String(date.day) };
};
const plain = (words: string) => words.replaceAll("\u00a0", " ");

/** The session as a rack of its slots. */
export function rackPicture(
  config: SessionConfig,
  bookings: readonly Reservation[],
  { zone, arena }: SessionPlace,
  word: string,
  /** "done" once pairs were sharpened, "off" when the night came to nothing. */
  tone?: "done" | "off",
): PictureSpec {
  const stub = stubOf(config.startsAt, zone);
  const slots = Array.from({ length: config.capacity }, (_, slot) => {
    const taken = bookings.find((one) => one.slot === slot);
    if (!taken) return null;
    if (taken.outcome === "not-sharpened") return "not" as const;
    return taken.completed_at ? ("done" as const) : ("in" as const);
  });
  const free = slots.filter((slot) => !slot).length;
  return {
    face: "rack",
    alt: `Sharpening, ${stub.day} ${stub.date}, ${plain(word)}${tone ? "" : free ? `. ${free} of ${slots.length} slots free` : ". Every slot is taken"}`,
    data: {
      ...stub,
      ...(arena && { arena }),
      slots,
      word: plain(word),
      ...(tone && { tone }),
    },
  };
}

/** What was sharpened, by hollow or by member: at most five bars. */
export function tallyPicture(
  bars: readonly { word: string; pairs: number }[],
  total: number,
  since?: string,
): PictureSpec {
  const shown = bars.length > 5 ? bars.slice(0, 5) : bars;
  const pairs = (n: number) => `${n} ${n === 1 ? "pair" : "pairs"}`;
  return {
    face: "tally",
    alt: `${pairs(total)}${since ? ` since ${since}` : ""}. ${shown.map((one) => `${one.word}: ${pairs(one.pairs)}`).join(", ")}`,
    data: {
      bars: [...shown],
      total,
      ...(since && { foot: `Since ${since.slice(0, 3)}` }),
    },
  };
}

/** One pair and its hollow. */
export function pairPicture(
  hollow: string,
  at: number,
  zone: string,
  word: string,
  tone?: "done" | "off",
): PictureSpec {
  const data = { ...stubOf(at, zone), foot: plain(clock(at, zone)), word };
  return {
    face: "pair",
    alt: `${word}, ${data.day} ${data.date}, ${data.foot}. ${hollowSize(hollow)} hollow`,
    data: { hollow: drawn(hollow), ...data, ...(tone && { tone }) },
  };
}

/** From one hollow to another. */
export function swapPicture(
  from: string,
  to: string,
  at: number,
  zone: string,
): PictureSpec {
  const word = "Hollow change";
  const data = { ...stubOf(at, zone), foot: plain(clock(at, zone)), word };
  return {
    face: "swap",
    alt: `${word} from ${hollowSize(from)} to ${hollowSize(to)}, ${data.day} ${data.date}, ${data.foot}`,
    data: { from: drawn(from), to: drawn(to), ...data },
  };
}
