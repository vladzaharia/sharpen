/** The ticket once the game is over: the score on its face, and under it what the sheet and the Captain know. */

import { Temporal } from "@js-temporal/polyfill";
import { counted, UNOFFICIAL } from "../../copy";
import type { Core } from "../../core/module";
import {
  type Buttons,
  type Fact,
  name,
  press,
  ticket,
} from "../../discord/parts";
import { nameOf } from "../../people/facts";
import { gamePicture } from "../../pictures/game";
import { orWords } from "../../pictures/post";
import type { GameSpec } from "../../pictures/spec";
import type { Message } from "../../protocol";
import { type CardGame, versus } from "../card";
import { leagueOnly } from "../night-goals";
import { mvpOf, resultGame, type Sheet, storedSheet } from "../result";
import { gameStats } from "../stats";

type Result = NonNullable<ReturnType<typeof resultGame>>;
type Player = Sheet["players"] extends Map<string, infer P> ? P : never;

const HOW: Record<string, string> = { OT: "overtime", SO: "a shootout" };

/** "Won 3–2 in a shootout against Northshore"; without a score, only that it was played. */
export function headline(game: Result): string {
  const { goals_for: ours, goals_against: theirs } = game;
  const them = game.opponent ? name(game.opponent) : "";
  if (ours === null || theirs === null)
    return `Final: ${them ? `vs ${them}` : versus(game)}`;
  const word = ours === theirs ? "Tied" : ours > theirs ? "Won" : "Lost";
  const how = HOW[game.decided_in ?? ""];
  const against = word === "Tied" ? "with" : word === "Lost" ? "to" : "against";
  return `${word} ${ours}–${theirs}${how ? ` in ${how}` : ""}${them ? ` ${against} ${them}` : ""}`;
}

/** The score as large as the ticket lets it; the plain one of the game where there is no score. */
function face(core: Core, game: Result): GameSpec | undefined {
  const spec = gamePicture(core, game);
  if (!spec) return;
  const { goals_for: ours, goals_against: theirs } = game;
  if (ours === null || theirs === null)
    return { ...spec, face: "started", alt: `Final, ${spec.alt}` };
  const how =
    game.decided_in === "OT"
      ? "overtime"
      : game.decided_in === "SO"
        ? "shootout"
        : undefined;
  return {
    face: "final",
    alt: `${headline(game).replace(/\\/g, "")}, ${spec.alt}`,
    data: { ...spec.data, ours, theirs, ...(how && { how }) },
  };
}

/** What a win may say besides its score: about the evening, never about a person. */
const AFTER_A_WIN = [
  "Handshakes, then wings.",
  "Full points, half the lungs.",
  "The drive home is shorter tonight.",
];
const AFTER_A_SHOOTOUT = "Nobody sat down for that one.";

/** One line for a team's first win of the week, the same each time the ticket is written; nothing for any other game. */
export function quip(
  core: Core,
  game: Result,
  zone: string,
): string | undefined {
  if (game.status !== "final") return;
  if ((game.goals_for ?? 0) <= (game.goals_against ?? 0)) return;
  const day = Temporal.Instant.fromEpochMilliseconds(game.starts_at * 1000)
    .toZonedDateTimeISO(zone)
    .startOfDay();
  const monday = day.subtract({ days: day.dayOfWeek - 1 });
  const earlier = core.storage.sql
    .exec(
      "SELECT 1 FROM games WHERE team_id = ? AND id != ? AND status = 'final' AND goals_for > goals_against AND starts_at >= ? AND starts_at <= ? LIMIT 1",
      game.team_id,
      game.id,
      Math.floor(monday.epochMilliseconds / 1000),
      game.starts_at,
    )
    .toArray();
  if (earlier.length) return;
  if (game.decided_in === "SO") return AFTER_A_SHOOTOUT;
  // A week has one win at most here, so its number picks the line and two weeks in a row differ.
  const week = Math.floor(monday.epochMilliseconds / (7 * 86_400_000));
  return AFTER_A_WIN[week % AFTER_A_WIN.length];
}

const saved = ({ saves, goalsAgainst }: Player) =>
  saves === null || goalsAgainst === null
    ? ""
    : `${saves} of ${saves + goalsAgainst} saved`;

/** What the sheet says of our side, and the MVP with or without one. */
function facts(core: Core, game: Result): Fact[] {
  const { sql } = core.storage;
  const sheet = storedSheet(sql, game);
  const ours = sheet ? [...sheet.players.values()].filter((p) => p.ours) : [];
  const called = (player: Player) => name(player.name);
  const tally = (of: "goals" | "assists") =>
    ours
      .filter((p) => (p[of] ?? 0) > 0)
      .sort((a, b) => (b[of] ?? 0) - (a[of] ?? 0))
      .map((p) => ((p[of] ?? 0) > 1 ? `${called(p)} ${p[of]}` : called(p)))
      .join(", ");
  const mvp = mvpOf(sql, game.id);
  const theirLine = ours.find((p) => p.personId === mvp && p.goalie);
  const goals = tally("goals");
  const assists = tally("assists");
  const minutes = ours.reduce((sum, p) => sum + (p.pim ?? 0), 0);
  const lost = (game.goals_for ?? 0) < (game.goals_against ?? 0);
  const keeper = ours.filter((p) => p.goalie && saved(p));
  const out: Fact[] = [];
  if (mvp)
    out.push([
      "mvp",
      "MVP",
      [name(nameOf(sql, mvp)), theirLine && saved(theirLine)]
        .filter(Boolean)
        .join(", "),
    ]);
  if (goals) out.push(["stat_goal", "Goals", goals]);
  if (assists) out.push(["stat_assist", "Assists", assists]);
  if (minutes)
    out.push(["stat_penalty", "Penalties", counted(minutes, "minute")]);
  // A loss says how the net held, unless the MVP's line already does.
  if (lost && keeper.length === 1 && !theirLine)
    out.push([
      "stat_save",
      "Saves",
      `${called(keeper[0] as Player)}, ${saved(keeper[0] as Player).replace(" saved", "")}`,
    ]);
  return out;
}

export function finalTicket(core: Core, card: CardGame): Message | null {
  const { sql } = core.storage;
  const game = resultGame(sql, card.id);
  if (!game || (game.status !== "final" && game.status !== "forfeit"))
    return null;
  const sheet = gameStats(leagueOnly(sql), game.id);
  const marks = [
    game.status === "forfeit" && "Forfeit",
    game.result_source === "ca" && UNOFFICIAL,
  ].filter(Boolean);
  // Three lines at most: what the sheet says comes first, the penalties last.
  const known = facts(core, game).slice(0, 3 - Math.min(marks.length, 1));
  const line =
    known.length + marks.length < 3 && quip(core, game, card.time_zone);
  const note = [line, marks.join(". ")].filter(Boolean).join("\n");
  return ticket({
    face: orWords(() => face(core, game)),
    say: headline(game),
    ...(note && { note }),
    facts: known,
    buttons: [
      ...(sheet.goalies.length + sheet.skaters.length
        ? [press("stats", `tm:game:${game.id}:game-stats`)]
        : []),
      press("mine", `tm:game:${game.id}:my-stats`),
    ] as unknown as Buttons,
  });
}
