import { Temporal } from "@js-temporal/polyfill";
import { sha256Hex } from "../../../../sha256";
import type { LeagueGameRecord, SyncBatch } from "../../provider";
import { plainText } from "../plain";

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
  /** One unfolded line; a longer line is cut. A cut UID or DTSTART drops its event; a cut SUMMARY or LOCATION keeps its first part; any other line is ignored. */
  line: 4096,
  /** One text value kept (SUMMARY, LOCATION). */
  text: 256,
  uid: 256,
  /** Nested BEGIN levels. */
  depth: 8,
  /** Distinct time zone names looked up in one calendar: a team's season uses a few. */
  zones: 20,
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
  /** A summary that is not a game ("Practice at Main Rink"); not a loss. */
  notGame: number;
  /** Starts too far from now; not a loss. */
  outOfWindow: number;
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
  notGame: 0,
  outOfWindow: 0,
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

/** `realZone` for one calendar: each name is looked up once, and names past the cap count as unknown. */
function zoneLookup(): (name: string) => string | null {
  const seen = new Map<string, string | null>();
  return (name) => {
    let zone = seen.get(name);
    if (zone === undefined) {
      zone = seen.size < ICAL_CAPS.zones ? realZone(name) : null;
      if (seen.size < ICAL_CAPS.zones) seen.set(name, zone);
    }
    return zone;
  };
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
  // Controls (NUL, BEL, ESC and the rest of C0 and C1) never reach a card.
  let clean = "";
  for (const c of out.replace(/\s+/g, " ")) {
    const code = c.charCodeAt(0);
    if (code > 0x1f && (code < 0x7f || code > 0x9f)) clean += c;
  }
  return clean.trim();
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
export function parseCalendar(input: unknown): IcalFeed {
  const feed: IcalFeed = {
    calendar: false,
    events: [],
    skips: noSkips(),
    closed: false,
  };
  if (typeof input !== "string" || input.trim() === "") {
    feed.refused = "empty";
    return feed;
  }
  if (input.length > ICAL_CAPS.chars) {
    feed.refused = "too large";
    return feed;
  }

  // Lines end in CRLF or LF; a feed with CR alone (old Mac exports) is read too.
  const text = input.includes("\n") ? input : input.split("\r").join("\n");

  const stack: string[] = [];
  let event: IcalEvent | null = null;
  let eventBad = false;
  /** The last line read was cut at the line cap. */
  let wasCut = false;
  let sawCalendar = false;
  let zoneRead = false;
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
      wasCut = cut;
      if (cut) line = line.slice(0, ICAL_CAPS.line);
      return line;
    }
    return null;
  };

  for (let raw = next(); raw !== null; raw = next()) {
    const line = splitLine(raw);
    // A cut line matters only when the parser reads its property: UID and DTSTART make the event unusable.
    if (
      wasCut &&
      event &&
      line &&
      (line.name === "UID" || line.name === "DTSTART")
    )
      eventBad = true;
    // A cut line with no property name inside the cap is junk: nothing to read, nothing lost.
    if (wasCut && !line && sawCalendar) continue;
    if (!line) {
      if (event) eventBad = true;
      if (!sawCalendar) return { ...feed, refused: "not a calendar" };
      continue;
    }
    if (!sawCalendar) {
      if (
        line.name === "BEGIN" &&
        line.value.trim().toUpperCase() === "VCALENDAR"
      ) {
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
      // The first line only: each name costs a zone lookup, and a feed may repeat it without limit.
      if (line.name === "X-WR-TIMEZONE" && !zoneRead) {
        zoneRead = true;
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

/** A name compared the way people write it: case and surrounding spaces ignored. */
const same = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The opponent and side of a game summary: "A vs B", "A vs. B", "A v B" or "A @ B" (an @ names the visitor on its
 * left), or "A at B", which counts only when one side is the team's name. A vs says nothing of home or away, so `home`
 * is null there. When the team's name is the right side the sides swap. Null when the summary is not one of these:
 * it is not a game.
 */
export function opponentOf(
  summary: string,
  teamName: string,
): { opponent: string; home: boolean | null; rink?: string } | null {
  const words = summary.split(" ").filter((w) => w !== "");
  for (let i = 1; i < words.length - 1; i++) {
    const word = (words[i] as string).toLowerCase();
    const vs = word === "vs" || word === "vs." || word === "v";
    const at = word === "@" || word === "at";
    if (!vs && !at) continue;
    const left = words.slice(0, i).join(" ");
    let right = words.slice(i + 1).join(" ");
    const teamLeft = teamName !== "" && same(left, teamName);
    const teamRight = teamName !== "" && same(right, teamName);
    // " at " is also a word in practice names: it is a game only when a side is the team.
    if (word === "at" && !teamLeft && !teamRight) continue;
    // The visitor is on the left of an @ or "at"; a vs names no side.
    const leftHome = vs ? null : false;
    const teamHome = vs ? null : true;
    if (teamRight) return { opponent: left, home: teamHome };
    // "A vs B at C": C is where, not part of the opponent's name.
    const where = vs ? /^(.+?) at (.+)$/i.exec(right) : null;
    if (where) {
      right = where[1] as string;
      return { opponent: right, home: leftHome, rink: where[2] as string };
    }
    return { opponent: right, home: leftHome };
  }
  return null;
}

export type IcalCtx = {
  /** The link's zone: local dates and times are shown in it, and floating times are read in it. */
  zone: string;
  leagueTeamRef: string;
  /** The team's own name from the link; "at" summaries are games only when a side matches it. */
  teamName?: string;
  seasonRef: string;
  /** Epoch milliseconds, handed in: the parser never reads the clock. */
  now: number;
};

/** Events starting more than this before now, or this after it, are not read. */
const WINDOW_BACK_DAYS = 2 * 365;
const WINDOW_AHEAD_DAYS = 3 * 365;
const DAY_MS = 24 * 60 * 60 * 1000;

/** An event's start in the link zone, or why it cannot be placed. */
function placed(
  start: Start,
  zone: string,
  zoneOf: (name: string) => string | null,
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
        ? zoneOf(start.tzid)
        : zone;
  if (!own) return { skip: "unknownZone" };
  try {
    // A local time that happens twice or not at all in its zone throws.
    const zdt = Temporal.ZonedDateTime.from(
      { ...start.fields, timeZone: own },
      { disambiguation: "reject" },
    ).withTimeZone(zone);
    // The engine's record holds a wall clock, not an offset. An instant that lands in the link zone's repeated
    // hour (clocks going back) would read as two different games at one time, so it is skipped, not guessed.
    zdt.toPlainDateTime().toZonedDateTime(zone, { disambiguation: "reject" });
    return { zdt };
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
  const zoneOf = zoneLookup();
  const zone = zoneOf(ctx.zone) ?? "America/Los_Angeles";
  const teamName = ctx.teamName ?? "";

  // One event per UID: the highest SEQUENCE, the later copy on a tie. Events skipped by design (repeating,
  // all-day, not a game) are counted and never lost: they were not games this source can carry.
  const latest = new Map<string, IcalEvent>();
  for (const event of feed.events) {
    if (event.recurring) {
      skips.recurring++;
      continue;
    }
    if (event.start && event.start !== "bad" && event.start.kind === "date") {
      skips.allDay++;
      continue;
    }
    if (!opponentOf(event.summary, teamName)) {
      skips.notGame++;
      continue;
    }
    if (!event.uid) {
      skips.missingFields++;
      continue;
    }
    const kept = latest.get(event.uid);
    if (kept) skips.superseded++;
    if (!kept || event.sequence >= kept.sequence) latest.set(event.uid, event);
  }

  // The team's name in the batch: the link's, else its ref; the record needs one and an empty name would be stored.
  const team = { ref: ctx.leagueTeamRef, name: teamName || ctx.leagueTeamRef };
  const from = ctx.now - WINDOW_BACK_DAYS * DAY_MS;
  const to = ctx.now + WINDOW_AHEAD_DAYS * DAY_MS;
  const games: LeagueGameRecord[] = [];
  for (const event of latest.values()) {
    if (!event.start || event.start === "bad") {
      skips[event.start ? "badTime" : "missingFields"]++;
      continue;
    }
    const at = placed(event.start, zone, zoneOf);
    if ("skip" in at) {
      skips[at.skip]++;
      continue;
    }
    const when = at.zdt.epochMilliseconds;
    if (when < from || when > to) {
      skips.outOfWindow++;
      continue;
    }
    const found = opponentOf(event.summary, teamName);
    if (!found) continue;
    const other = { name: plainText(found.opponent) };
    games.push({
      gameRef: gameRefOf(event.uid),
      seasonRef: ctx.seasonRef,
      localDate: at.zdt.toPlainDate().toString(),
      localTime: `${String(at.zdt.hour).padStart(2, "0")}:${String(at.zdt.minute).padStart(2, "0")}`,
      rink: plainText(event.location || found.rink || ""),
      home: found.home === false ? other : team,
      away: found.home === false ? team : other,
      ...(found.home === null ? { homeKnown: false as const } : {}),
      status: event.status === "CANCELLED" ? "cancelled" : "scheduled",
    });
  }
  batch.games = games;

  // Lost: events that might have been games and are not in the batch (damaged, unreadable, cut off). A lost
  // event clears `complete`, so the engine counts no miss on a partial feed. Skipped by design is a warning only:
  // clearing `complete` for it would fail every sync of a calendar that holds a picture day.
  const lost =
    skips.badTime + skips.missingFields + skips.malformed + skips.overCap;
  const note = (n: number, one: string, many: string, why: string) => {
    if (n) batch.warnings.push(`${plural(n, one, many)} ${why}`);
  };
  note(skips.recurring, "repeating event", "repeating events", "skipped.");
  note(skips.allDay, "all-day event", "all-day events", "skipped.");
  note(
    skips.notGame,
    "event that is not a game",
    "events that are not games",
    "skipped.",
  );
  note(skips.outOfWindow, "event", "events", "too far from today skipped.");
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
