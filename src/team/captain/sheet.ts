/** The league's sheet disagrees with ours: what it changes, asked of the Captain. */

import { SHEET_WORDS } from "../../copy";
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
function read(line: string, cased: (name: string) => string) {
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
      // The scorer and the assists are written one after the other: each name the sheet knows is recased.
      parts: [cased(rest.trim())],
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
  // Longest first, so one name inside another is not taken for it.
  const known = [...names].sort((a, b) => b[0].length - a[0].length);
  const cased = (text: string) =>
    known.reduce((out, [plain, name]) => out.replaceAll(plain, name), text);
  const by = (lines: string[] = []) =>
    new Map(
      lines.map((line) => {
        const one = read(line, cased);
        return [one.key, one] as const;
      }),
    );
  const league = by(detail.league);
  const ours = by(detail.yours);
  return [...new Set([...league.keys(), ...ours.keys()])].flatMap((key) => {
    const now = league.get(key);
    const was = ours.get(key);
    const next = now?.parts.join(", ");
    const before = was?.parts.join(", ");
    if (next === before) return [];
    return [
      {
        goal: key.startsWith("g "),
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
  const day = new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    timeZone: game.time_zone,
  }).format(game.starts_at * 1000);
  return alert({
    say: SHEET_WORDS.ask(escapeMarkdown(game.team_name), changes.length, day),
    facts: changes
      .slice(0, 3)
      .map(
        (one): Fact => [
          "stat_goal",
          escapeMarkdown(one.label),
          escapeMarkdown(one.value),
        ],
      ),
    buttons: [
      [
        press("use", id(`sheet-use:${shown}`), {
          label: SHEET_WORDS.take(changes.length),
        }),
        press("keep", id(`sheet-keep:${shown}`)),
        press("open", webUrl(`/apps/gameday/${game.id}`), {
          label: SHEET_WORDS.open,
        }),
      ],
    ],
  });
}
