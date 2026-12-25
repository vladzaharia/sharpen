import { matchupName } from "../copy";
import { playerPaths } from "../core/player-paths";
import { publicUrl } from "../hosts";
import { CANONICAL_ORIGIN } from "../origin";
import type { PlayerGames } from "./views";

/** Octets in a line of the file, the folding space of a continuation included. */
const LINE = 75;

const text = (value: string) =>
  value
    .replace(/[\\;,]/g, "\\$&")
    // Every kind of line break a person can type is written as one.
    .replace(/\r\n|[\r\n\u0085\u2028\u2029]/g, "\\n")
    // No other control character may stand in a value.
    .replace(/\p{Cc}/gu, "");

/** RFC 5545 3.1: a long line goes on after CRLF and a space, never inside one character. */
function fold(line: string) {
  const encoder = new TextEncoder();
  let out = "";
  let used = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (used + size > LINE) {
      out += "\r\n ";
      used = 1;
    }
    out += char;
    used += size;
  }
  return out;
}

const utc = (seconds: number) =>
  new Date(seconds * 1000).toISOString().replace(/[-:]|\.\d{3}/g, "");

/**
 * The person's games ahead as a calendar file, from their own "games" view. A copy: nothing in the calendar that took
 * it changes later. An invitation to sub counts once it is accepted, and a postponed game has no time to put down.
 */
export function calendarFile(
  view: Pick<PlayerGames, "games" | "teams" | "now">,
  { guildId, origin }: { guildId: string; origin: string },
) {
  const mine = new Set(view.teams.map((team) => team.id));
  const host = new URL(CANONICAL_ORIGIN).hostname;
  const events = view.games
    .filter(
      (game) =>
        game.state !== "postponed" &&
        (!game.guest ||
          game.guest.state === "accepted" ||
          mine.has(game.teamId)),
    )
    .flatMap((game) => {
      const path = playerPaths.game.replace(
        "$gameId",
        encodeURIComponent(game.id),
      );
      const page = publicUrl(
        `${path}?guild=${encodeURIComponent(guildId)}`,
        origin,
      );
      const place = game.place || game.rink;
      return [
        "BEGIN:VEVENT",
        `UID:${game.id}@${host}`,
        `DTSTAMP:${utc(view.now)}`,
        `DTSTART:${utc(game.startsAt)}`,
        // An end has to follow its start.
        ...(game.endsAt > game.startsAt ? [`DTEND:${utc(game.endsAt)}`] : []),
        `SUMMARY:${text(matchupName(game.teamName, game))}`,
        ...(place ? [`LOCATION:${text(place)}`] : []),
        `URL:${new URL(page, origin).href}`,
        ...(game.state === "cancelled" ? ["STATUS:CANCELLED"] : []),
        "END:VEVENT",
      ];
    });
  return `${[
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Sharpen//Games//EN",
    ...events,
    "END:VCALENDAR",
  ]
    .map(fold)
    .join("\r\n")}\r\n`;
}
