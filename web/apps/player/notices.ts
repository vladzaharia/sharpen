import { DUTY_NAMES } from "../../../src/copy";
import type { PlayerGameRow, PlayerHome } from "../../../src/player/views";
import type { GameAnnouncement } from "../../../src/team/announcements";
import {
  type AnnouncementVersion,
  unreadAnnouncements,
} from "../announcement-notices";
import {
  clock,
  knownDuty,
  needsAnswer,
  previousTime,
  relativeDay,
  weekdayLong,
} from "./shared";

export type StrideNotice = {
  id: string;
  game: PlayerGameRow;
  text: string;
  when: string;
  /** What can be put away. A game that waits for an answer cannot. */
  note?: GameAnnouncement;
};

const DAY = 86_400;

/** "today", "tomorrow", "Wednesday", then the date. */
function dayWords(at: number, now: number, timeZone: string) {
  const day = relativeDay(at, now, timeZone);
  if (day === "Today" || day === "Tomorrow") return day.toLowerCase();
  return at - now < 6 * DAY ? weekdayLong(at, timeZone) : day;
}

function waiting(game: PlayerGameRow, sub: boolean, now: number): StrideNotice {
  const { startsAt, timeZone, opponent, teamName } = game;
  const day = dayWords(startsAt, now, timeZone);
  const time = clock(startsAt, timeZone);
  const who = opponent || teamName;
  const before = previousTime(game);
  const moved = !sub && game.reconfirm && before;
  return {
    id: `game ${game.id}`,
    game,
    text: moved
      ? `Moved to ${day}, ${time}`
      : sub
        ? `Can you sub ${day}?`
        : `In for ${day}?`,
    when: moved ? `${who}, was ${before}` : `${who}, ${time}`,
  };
}

/** What is new for this person, from what the home page has read: games that
 * wait for an answer, then what the captains wrote about the next game. */
export function strideNotices(
  { hero, stream }: Pick<PlayerHome, "hero" | "stream">,
  put: readonly AnnouncementVersion[],
  now: number,
): StrideNotice[] {
  const games = new Map<string, StrideNotice>();
  const wait = (game: PlayerGameRow, sub: boolean) => {
    if (game.startsAt > now && !games.has(game.id))
      games.set(game.id, waiting(game, sub, now));
  };
  if (hero && hero.stage !== "final" && needsAnswer(hero.game))
    wait(hero.game, !!hero.game.guest);
  for (const item of stream)
    if (item.kind === "ask") wait(item.ask.game, true);
    else if (item.kind === "unanswered" || item.kind === "time-changed")
      wait(item.game, false);
  const list = [...games.values()];
  if (!hero || hero.game.guest) return list;
  const { game, announcements = [] } = hero;
  const { timeZone } = game;
  const notes = unreadAnnouncements(
    announcements.filter(
      ({ audience, text }) => audience === "team" && text.trim(),
    ),
    put,
  );
  for (const note of notes) {
    const day = relativeDay(note.updatedAt, now, timeZone);
    const time = clock(note.updatedAt, timeZone);
    list.push({
      id: `note ${note.id}`,
      game,
      text: note.text,
      when: [note.by, day === "Today" ? time : `${day}, ${time}`]
        .filter(Boolean)
        .join(", "),
      note,
    });
  }
  return list;
}

/** What the directory can say beside a place, from the same read. A place
 * without a fact says nothing. */
export function strideFacts(
  { hero, stream, lastGame }: Pick<PlayerHome, "hero" | "stream" | "lastGame">,
  now: number,
): { week?: string; result?: string; duty?: string } {
  const ahead = (at: number) => at > now && at <= now + 7 * DAY;
  let plans =
    hero && hero.stage !== "final" && ahead(hero.game.startsAt) ? 1 : 0;
  for (const item of stream) {
    const at =
      "game" in item
        ? item.game.startsAt
        : "startsAt" in item
          ? item.startsAt
          : undefined;
    if (at && ahead(at)) plans++;
  }
  const mine = hero && hero.stage !== "final" ? hero.game : undefined;
  const duty = mine?.duties[0];
  return {
    ...(plans > 0 && { week: `${plans} this week` }),
    ...(lastGame?.result?.score && { result: lastGame.result.score }),
    ...(mine &&
      duty && {
        duty: `${knownDuty(duty) ? DUTY_NAMES[duty] : duty} ${dayWords(mine.startsAt, now, mine.timeZone)}`,
      }),
  };
}
