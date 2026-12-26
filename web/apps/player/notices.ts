import { DUTY_NAMES } from "../../../src/copy";
import type { PlayerGameRow, PlayerHome } from "../../../src/player/views";
import type { GameAnnouncement } from "../../../src/team/announcements";
import {
  type AnnouncementVersion,
  unreadAnnouncements,
} from "../announcement-notices";
import { askWords, dayInWords } from "./next/words";
import {
  clock,
  knownDuty,
  needsAnswer,
  previousTime,
  relativeDay,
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

function waiting(game: PlayerGameRow, sub: boolean, now: number): StrideNotice {
  const before = previousTime(game);
  const ask = sub ? "sub" : game.reconfirm && before ? "moved" : "answer";
  const { name, fact } = askWords(game, now, ask);
  const who = game.opponent || game.teamName;
  const time = clock(game.startsAt, game.timeZone);
  return {
    id: `game ${game.id}`,
    game,
    text: name,
    when:
      ask === "answer"
        ? `${fact} ${time}`
        : ask === "moved"
          ? `${who}, ${fact}, was ${before}`
          : `${who}, ${fact}`,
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
        duty: `${knownDuty(duty) ? DUTY_NAMES[duty] : duty} ${dayInWords(mine.startsAt, now, mine.timeZone)}`,
      }),
  };
}
