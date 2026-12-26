/** The league's sheet disagrees with ours: what it changes, asked of the Captain. */

import { SHEET_WORDS } from "../../copy";
import { gameDateTime, weekdayOf } from "../../core/game-clock";
import { alert, type Fact, press } from "../../discord/parts";
import { escapeMarkdown, webUrl } from "../../discord-layout";
import type { Message } from "../../protocol";
import type { CardGame } from "../card";
import type { LeagueSheetRecord } from "../league/provider";
import { normalizeName } from "../league/util";

const PLAYER = /^(.*) (\d+) G (\d+) A (\d+) PIM$/;
const GOALIE = /^(.*) (\d+) GA$/;
const GOAL = /^(\S+) (\d+:\d+) (.*)$/;

/** One compared line, by who or which goal it is about. */
function read(line: string, cased: (name: string) => string, names: string[]) {
  const player = PLAYER.exec(line);
  if (player) {
    const [, who = "", goals, assists, pim] = player;
    return {
      key: `p ${who}`,
      label: cased(who),
      parts: SHEET_WORDS.tally(Number(goals), Number(assists), Number(pim)),
    };
  }
  const goal = GOAL.exec(line);
  if (goal) {
    const [, period = "", clock = "", rest = ""] = goal;
    return {
      key: `g ${period} ${clock}`,
      label: SHEET_WORDS.goal(period, clock),
      parts: [scored(rest.trim(), cased, names)],
    };
  }
  const goalie = GOALIE.exec(line);
  const who = goalie?.[1] ?? line;
  return {
    key: `p ${who}`,
    label: cased(who),
    parts: [goalie ? SHEET_WORDS.against(Number(goalie[2])) : SHEET_WORDS.in],
  };
}

/** "scorer assist, assist", told apart by the names the sheet knows. */
function scored(
  text: string,
  cased: (name: string) => string,
  names: string[],
) {
  const scorer = names.find((name) => text.startsWith(`${name} `));
  if (!scorer) return cased(text);
  const others = text.slice(scorer.length + 1);
  return SHEET_WORDS.from(cased(scorer), cased(others));
}

/** The lines the league's sheet changes, each with what we had. */
export function sheetChanges(detail: {
  league?: string[];
  yours?: string[];
  sheet?: LeagueSheetRecord;
}) {
  const names = new Map(
    [...(detail.sheet?.players ?? []), ...(detail.sheet?.goalies ?? [])].map(
      (one) => [normalizeName(one.name), one.name],
    ),
  );
  // Longest first, so one name inside another is not taken for it. A plain name is letters,
  // digits and spaces, so it stands in a pattern as it is.
  const known = [...names.keys()]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  // Whole names in one pass: what was put in is not read again.
  const whole =
    known.length > 0 &&
    new RegExp(
      `(?<![\\p{L}\\p{N}])(?:${known.join("|")})(?![\\p{L}\\p{N}])`,
      "gu",
    );
  const cased = (text: string) =>
    whole ? text.replace(whole, (plain) => names.get(plain) ?? plain) : text;
  const by = (lines: string[] = []) =>
    new Map(
      lines.map((line) => {
        const one = read(line, cased, known);
        return [one.key, one] as const;
      }),
    );
  const league = by(detail.league);
  const ours = by(detail.yours);
  return [...new Set([...league.keys(), ...ours.keys()])].flatMap((key) => {
    const now = league.get(key);
    const was = ours.get(key);
    // Of a player's three counts only the ones that differ are said.
    const differs = (one?: { parts: string[] }) =>
      one?.parts.filter(
        (part, at) =>
          !now || !was || part !== (one === now ? was : now).parts[at],
      );
    const next = differs(now)?.join(", ");
    const before = differs(was)?.join(", ");
    if (next === before) return [];
    const said = next ?? before ?? "";
    const emoji = key.startsWith("g ")
      ? ("stat_goal" as const)
      : /^\d+ penalty minutes?$/.test(said)
        ? ("stat_penalty" as const)
        : ("stat_assist" as const);
    return [
      {
        emoji,
        label: now?.label ?? was?.label ?? "",
        value: SHEET_WORDS.was(next, before),
      },
    ];
  });
}

/** The question itself; `shown` is when the row was last written, so a newer sheet is never taken unseen. */
export function sheetQuestion(
  game: CardGame,
  id: (action: string) => string,
  detail: Parameters<typeof sheetChanges>[0],
  shown: number,
): Message {
  const changes = sheetChanges(detail);
  const day = weekdayOf(gameDateTime(game.starts_at, game.time_zone));
  return alert({
    say: SHEET_WORDS.ask(escapeMarkdown(game.team_name), changes.length, day),
    facts: changes
      .slice(0, 3)
      .map(
        (one): Fact => [
          one.emoji,
          escapeMarkdown(one.label),
          escapeMarkdown(one.value),
        ],
      ),
    buttons: [
      [
        press("use", id(`sheet-use:${shown}`), {
          label: SHEET_WORDS.take(changes.length),
        }),
        press("keep", id(`sheet-keep:${shown}`), {
          label: SHEET_WORDS.keep,
        }),
        press("open", webUrl(`/apps/gameday/${game.id}`), {
          label: SHEET_WORDS.open,
        }),
      ],
    ],
  });
}
