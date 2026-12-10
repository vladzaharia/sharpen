import { Temporal } from "@js-temporal/polyfill";
import type { LeagueGameRecord, SyncBatch } from "../../provider";
import { sha256Hex } from "../../util";

/**
 * An iCalendar reader sufficient for schedule feeds. It never throws on bad input: it returns what parsed and
 * counts what it skipped. Every pass is linear in the text: lines are walked with `indexOf`, unfolded as they are
 * read, and split by a character scan; no pattern here backtracks. Recurring events are not expanded: a VEVENT
 * with RRULE, RDATE or RECURRENCE-ID is skipped and counted (the design lists them as skipped).
 */

export const ICAL_CAPS = {
  /** Characters of the whole feed. Over this nothing is read. */
  chars: 512 * 1024,
  /** VEVENTs kept; later ones are counted, not stored. */
  events: 2000,
  /** One unfolded line; a longer line is cut and its event is dropped. */
  line: 4096,
  /** One text value kept (SUMMARY, LOCATION). */
  text: 256,
  uid: 256,
  /** Nested BEGIN levels. */
  depth: 8,
} as const;

/** Why events or feeds were not used, counted. */
export type IcalSkips = {
  recurring: number;
  allDay: number;
  badTime: number;
  /** A local time that happens twice or not at all in its zone. */
  ambiguousTime: number;
  unknownZone: number;
  missingFields: number;
  malformed: number;
  /** Events past the cap. */
  overCap: number;
  /** Older revisions of an event, replaced by a higher SEQUENCE; not a loss. */
  superseded: number;
};

type Start =
  | { kind: "utc"; fields: DateTimeFields }
  | { kind: "zoned"; fields: DateTimeFields; tzid: string }
  | { kind: "floating"; fields: DateTimeFields }
  | { kind: "date" };

type DateTimeFields = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

export type IcalEvent = {
  uid: string;
  sequence: number;
  status: string;
  summary: string;
  location: string;
  /** null: no DTSTART; "bad": one that does not read. */
  start: Start | "bad" | null;
  end: Start | null;
  recurring: boolean;
};

export type IcalFeed = {
  /** False when the text is not a calendar: nothing else is filled. */
  calendar: boolean;
  /** Why a non-calendar or oversize feed was refused. */
  refused?: "not a calendar" | "too large" | "empty";
  /** The calendar's own IANA zone (X-WR-TIMEZONE), when it names a real one. */
  zone?: string;
  events: IcalEvent[];
  skips: IcalSkips;
  /** END:VCALENDAR was reached. */
  closed: boolean;
};

const noSkips = (): IcalSkips => ({
  recurring: 0,
  allDay: 0,
  badTime: 0,
  ambiguousTime: 0,
  unknownZone: 0,
  missingFields: 0,
  malformed: 0,
  overCap: 0,
  superseded: 0,
});

/** The valid IANA zone name, or null. */
function realZone(name: string): string | null {
  if (!name || name.length > 64) return null;
  try {
    Temporal.Instant.fromEpochMilliseconds(0).toZonedDateTimeISO(name);
    return name;
  } catch {
    return null;
  }
}

/** `\n` `\,` `\;` `\\` in a text value; any other escape keeps its character. */
function unescapeText(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length && out.length < ICAL_CAPS.text; i++) {
    const c = raw[i] as string;
    if (c === "\\" && i + 1 < raw.length) {
      const n = raw[i + 1] as string;
      out += n === "n" || n === "N" ? " " : n;
      i++;
    } else out += c;
  }
  return out.replace(/\s+/g, " ").trim();
}

type Line = { name: string; params: Map<string, string>; value: string };

/** A content line split at its name, parameters and value, by one scan. Null when it has no colon. */
function splitLine(text: string): Line | null {
  let i = 0;
  while (i < text.length && text[i] !== ":" && text[i] !== ";") i++;
  if (i >= text.length) return null;
  const name = text.slice(0, i).toUpperCase();
  const params = new Map<string, string>();
  while (text[i] === ";") {
    i++;
    const keyStart = i;
    while (i < text.length && !":;=".includes(text[i] as string)) i++;
    const key = text.slice(keyStart, i).toUpperCase();
    let value = "";
    if (text[i] === "=") {
      i++;
      // A value may be quoted and hold ":" and ";".
      while (i < text.length && text[i] !== ":" && text[i] !== ";") {
        if (text[i] === '"') {
          i++;
          const start = i;
          while (i < text.length && text[i] !== '"') i++;
          value += text.slice(start, i);
          i++;
        } else value += text[i++];
      }
    }
    if (key && !params.has(key)) params.set(key, value);
  }
  if (text[i] !== ":") return null;
  return { name, params, value: text.slice(i + 1) };
}

function digits(text: string, from: number, count: number): number | null {
  let n = 0;
  for (let i = from; i < from + count; i++) {
    const code = text.charCodeAt(i);
    if (!(code >= 48 && code <= 57)) return null;
    n = n * 10 + code - 48;
  }
  return n;
}

/** DTSTART and DTEND values: `19970714`, `19970714T173000`, `19970714T173000Z`. Null when it is none of them. */
function dateTime(line: Line): Start | null {
  const v = line.value.trim();
  const year = digits(v, 0, 4);
  const month = digits(v, 4, 2);
  const day = digits(v, 6, 2);
  if (year === null || month === null || day === null) return null;
  if (v.length === 8) return { kind: "date" };
  if (v[8] !== "T") return null;
  const hour = digits(v, 9, 2);
  const minute = digits(v, 11, 2);
  const second = digits(v, 13, 2);
  if (hour === null || minute === null || second === null) return null;
  const fields = { year, month, day, hour, minute, second };
  if (v.length === 16 && v[15] === "Z") return { kind: "utc", fields };
  if (v.length !== 15) return null;
  if (line.params.get("VALUE") === "DATE") return null;
  const tzid = line.params.get("TZID");
  return tzid ? { kind: "zoned", fields, tzid } : { kind: "floating", fields };
}

/**
 * Reads a feed. Counted skips cover events; `calendar` is false and `refused` is set for text that is not a
 * calendar or is over the character cap, before any line is read.
 */
export function parseCalendar(text: unknown): IcalFeed {
  const feed: IcalFeed = {
    calendar: false,
    events: [],
    skips: noSkips(),
    closed: false,
  };
  if (typeof text !== "string" || text.trim() === "") {
    feed.refused = "empty";
    return feed;
  }
  if (text.length > ICAL_CAPS.chars) {
    feed.refused = "too large";
    return feed;
  }

  const stack: string[] = [];
  let event: IcalEvent | null = null;
  let eventBad = false;
  let sawCalendar = false;
  let pos = text.charCodeAt(0) === 0xfeff ? 1 : 0;

  /** The next unfolded line, or null at the end of the text. */
  const next = (): string | null => {
    while (pos < text.length) {
      let end = text.indexOf("\n", pos);
      if (end < 0) end = text.length;
      let line = text.slice(pos, text[end - 1] === "\r" ? end - 1 : end);
      pos = end + 1;
      if (line === "") continue;
      // Folded continuation lines start with a space or a tab.
      let cut = line.length > ICAL_CAPS.line;
      for (;;) {
        const c = text.charCodeAt(pos);
        if (c !== 32 && c !== 9) break;
        let e = text.indexOf("\n", pos);
        if (e < 0) e = text.length;
        if (!cut) {
          line += text.slice(pos + 1, text[e - 1] === "\r" ? e - 1 : e);
          if (line.length > ICAL_CAPS.line) cut = true;
        }
        pos = e + 1;
      }
      if (cut) {
        eventBad = true;
        line = line.slice(0, ICAL_CAPS.line);
      }
      return line;
    }
    return null;
  };

  for (let raw = next(); raw !== null; raw = next()) {
    const line = splitLine(raw);
    if (!line) {
      if (event) eventBad = true;
      if (!sawCalendar) return { ...feed, refused: "not a calendar" };
      continue;
    }
    if (!sawCalendar) {
      if (line.name === "BEGIN" && line.value.toUpperCase() === "VCALENDAR") {
        sawCalendar = true;
        feed.calendar = true;
        stack.push("VCALENDAR");
        continue;
      }
      return { ...feed, refused: "not a calendar" };
    }
    if (line.name === "BEGIN") {
      const kind = line.value.trim().toUpperCase();
      if (stack.length >= ICAL_CAPS.depth) {
        feed.skips.malformed++;
        continue;
      }
      if (kind === "VEVENT") {
        // A VEVENT inside a VEVENT: the outer one never closed.
        if (event) feed.skips.malformed++;
        event = {
          uid: "",
          sequence: 0,
          status: "",
          summary: "",
          location: "",
          start: null,
          end: null,
          recurring: false,
        };
        eventBad = false;
      }
      stack.push(kind);
      continue;
    }
    if (line.name === "END") {
      const kind = line.value.trim().toUpperCase();
      const at = stack.lastIndexOf(kind);
      if (at < 0) {
        feed.skips.malformed++;
        continue;
      }
      // Anything left open above it ended without its END.
      for (const open of stack.splice(at)) {
        if (open === "VEVENT" && event && open !== kind) {
          feed.skips.malformed++;
          event = null;
        }
      }
      if (kind === "VEVENT" && event) {
        if (eventBad) feed.skips.malformed++;
        else if (feed.events.length >= ICAL_CAPS.events) feed.skips.overCap++;
        else feed.events.push(event);
        event = null;
      }
      if (kind === "VCALENDAR") {
        feed.closed = true;
        break;
      }
      continue;
    }
    const top = stack[stack.length - 1];
    if (top === "VCALENDAR") {
      if (line.name === "X-WR-TIMEZONE") {
        const zone = realZone(line.value.trim());
        if (zone) feed.zone = zone;
      }
      continue;
    }
    if (top !== "VEVENT" || !event) continue;
    switch (line.name) {
      case "UID":
        if (line.value.length > ICAL_CAPS.uid) eventBad = true;
        else event.uid = line.value.trim();
        break;
      case "SEQUENCE": {
        const n = Number(line.value.trim());
        event.sequence = Number.isSafeInteger(n) && n >= 0 ? n : 0;
        break;
      }
      case "STATUS":
        event.status = line.value.trim().toUpperCase();
        break;
      case "SUMMARY":
        event.summary = unescapeText(line.value);
        break;
      case "LOCATION":
        event.location = unescapeText(line.value);
        break;
      case "DTSTART":
        event.start = dateTime(line) ?? "bad";
        break;
      case "DTEND":
        event.end = dateTime(line);
        break;
      case "RRULE":
      case "RDATE":
      case "RECURRENCE-ID":
        event.recurring = true;
        break;
    }
  }
  if (event) feed.skips.malformed++;
  return feed;
}

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

/** The first 20 base32 characters of sha256(uid): a game ref with no ":" in it. */
export function gameRefOf(uid: string): string {
  const hex = sha256Hex(new TextEncoder().encode(uid));
  let bits = 0;
  let acc = 0;
  let out = "";
  for (let i = 0; i < hex.length && out.length < 20; i += 2) {
    acc = (acc << 8) | Number.parseInt(hex.slice(i, i + 2), 16);
    bits += 8;
    while (bits >= 5 && out.length < 20) {
      bits -= 5;
      out += BASE32[(acc >> bits) & 31];
    }
    acc &= (1 << bits) - 1;
  }
  return out;
}

const AWAY_MARKERS = new Set(["@", "at"]);

/** The opponent and side in a SUMMARY: the text after "vs", "@" or "at" ("@" and "at" are away); the whole summary otherwise, side unknown. */
export function opponentOf(summary: string): {
  opponent: string;
  home: boolean | null;
} {
  const words = summary.split(" ");
  for (let i = 0; i < words.length; i++) {
    const word = (words[i] as string).toLowerCase();
    let rest = words.slice(i + 1);
    let away = AWAY_MARKERS.has(word);
    if (!away && word !== "vs" && word !== "vs.") {
      // "@Hawks" written without a space.
      if (word.length > 1 && word[0] === "@") {
        rest = [(words[i] as string).slice(1), ...rest];
        away = true;
      } else continue;
    }
    const opponent = rest.join(" ").trim();
    if (opponent) return { opponent, home: !away };
  }
  return { opponent: summary, home: null };
}

export type IcalCtx = {
  /** The link's zone: local dates and times are shown in it, and floating times are read in it. */
  zone: string;
  leagueTeamRef: string;
  seasonRef: string;
};

/** An event's start in the link zone, or why it cannot be placed. */
function placed(
  start: Start,
  zone: string,
): { zdt: Temporal.ZonedDateTime } | { skip: keyof IcalSkips } {
  if (start.kind === "date") return { skip: "allDay" };
  try {
    // Not a real calendar date or clock time (month 13, hour 25).
    Temporal.PlainDateTime.from(start.fields, { overflow: "reject" });
  } catch {
    return { skip: "badTime" };
  }
  const own =
    start.kind === "utc"
      ? "UTC"
      : start.kind === "zoned"
        ? realZone(start.tzid)
        : zone;
  if (!own) return { skip: "unknownZone" };
  try {
    // A local time that happens twice or not at all in its zone throws.
    return {
      zdt: Temporal.ZonedDateTime.from(
        { ...start.fields, timeZone: own },
        { disambiguation: "reject" },
      ).withTimeZone(zone),
    };
  } catch {
    return { skip: "ambiguousTime" };
  }
}

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** The schedule batch for a feed text: one game per event, newest SEQUENCE of each UID. Never throws. */
export function calendarBatch(
  text: unknown,
  ctx: IcalCtx,
): { batch: SyncBatch; zone?: string; skips: IcalSkips } {
  const feed = parseCalendar(text);
  const skips = feed.skips;
  const batch: SyncBatch = {
    coverage: { season: ctx.seasonRef, complete: false },
    warnings: [],
  };
  if (!feed.calendar) {
    batch.warnings.push(
      feed.refused === "too large"
        ? "The calendar is too large."
        : "The link is not a calendar.",
    );
    return { batch, skips };
  }
  const zone = realZone(ctx.zone) ?? "America/Los_Angeles";

  // One event per UID: the highest SEQUENCE, the later copy on a tie.
  const latest = new Map<string, IcalEvent>();
  for (const event of feed.events) {
    if (!event.uid) {
      skips.missingFields++;
      continue;
    }
    if (event.recurring) {
      skips.recurring++;
      continue;
    }
    const kept = latest.get(event.uid);
    if (kept) skips.superseded++;
    if (!kept || event.sequence >= kept.sequence) latest.set(event.uid, event);
  }

  const games: LeagueGameRecord[] = [];
  for (const event of latest.values()) {
    if (!event.start || event.start === "bad") {
      skips[event.start ? "badTime" : "missingFields"]++;
      continue;
    }
    const at = placed(event.start, zone);
    if ("skip" in at) {
      skips[at.skip]++;
      continue;
    }
    const { opponent, home } = opponentOf(event.summary);
    if (!opponent) {
      skips.missingFields++;
      continue;
    }
    const team = { ref: ctx.leagueTeamRef, name: "" };
    const other = { name: opponent };
    const away = home === false;
    games.push({
      gameRef: gameRefOf(event.uid),
      seasonRef: ctx.seasonRef,
      localDate: at.zdt.toPlainDate().toString(),
      localTime: `${String(at.zdt.hour).padStart(2, "0")}:${String(at.zdt.minute).padStart(2, "0")}`,
      rink: event.location,
      home: away ? other : team,
      away: away ? team : other,
      status: event.status === "CANCELLED" ? "cancelled" : "scheduled",
      ...(home === null ? { homeKnown: false as const } : {}),
    });
  }
  batch.games = games;

  const lost =
    skips.recurring +
    skips.allDay +
    skips.badTime +
    skips.ambiguousTime +
    skips.unknownZone +
    skips.missingFields +
    skips.malformed +
    skips.overCap;
  const note = (n: number, one: string, many: string, why: string) => {
    if (n) batch.warnings.push(`${plural(n, one, many)} ${why}`);
  };
  note(skips.recurring, "repeating event", "repeating events", "skipped.");
  note(skips.allDay, "all-day event", "all-day events", "skipped.");
  note(skips.badTime, "event", "events", "with an unreadable time skipped.");
  note(
    skips.ambiguousTime,
    "event",
    "events",
    "with an ambiguous or missing local time skipped.",
  );
  note(skips.unknownZone, "event", "events", "in an unknown zone skipped.");
  note(
    skips.missingFields,
    "event",
    "events",
    "without a start or name skipped.",
  );
  note(skips.malformed, "event", "events", "damaged and skipped.");
  note(skips.overCap, "event", "events", "over the limit skipped.");
  if (!feed.closed) batch.warnings.push("The calendar ends early.");
  batch.coverage.complete = lost === 0 && feed.closed;
  return { batch, ...(feed.zone ? { zone: feed.zone } : {}), skips };
}
