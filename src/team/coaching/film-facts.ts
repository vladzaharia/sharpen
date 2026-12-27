/** What an automatic order knows about a game without asking anyone. It never
 * guesses: a fact that nothing saved says is missing. */
import { fixtureSide, storedJerseys } from "../../core/jerseys";
import { filmPeople } from "../film";
import type { GameRow } from "../games";
import { hint } from "./film-hints";
import { gameJerseys, jerseyRecords } from "./game-jerseys";
import { gameRecording } from "./ice-rinks";
import { resolvedOpponent } from "./identity";
import type {
  Assignment,
  JerseyColors,
  Recording,
  VideoDispatch,
} from "./video-api";

type Sql = Pick<SqlStorage, "exec">;
export type Missing = "side" | "opponent" | "rink" | "colors";

const savedKits = (sql: Sql, teamId: string) =>
  storedJerseys(
    sql
      .exec<{ jerseys: string | null }>(
        "SELECT jerseys FROM teams WHERE id=? AND archived_at IS NULL",
        teamId,
      )
      .toArray()[0]?.jerseys,
  )?.jerseyColors;

/** The team on this server the opponent is, when the schedule links one. */
function linkedOpponent(sql: Sql, g: GameRow, opponent: string) {
  const [provider, league, season, ref] = JSON.parse(opponent) as string[];
  if (provider === "club") return league;
  if (provider === "name") return;
  const linked = sql
    .exec<{ team_id: string }>(
      `SELECT DISTINCT team_id FROM team_league_links WHERE provider=? AND league_ref=?
       AND season_ref=? AND league_team_ref=? AND conflict IS NULL AND team_id<>?`,
      provider,
      league,
      season,
      ref,
      g.team_id,
    )
    .toArray();
  return linked.length === 1 ? linked[0]?.team_id : undefined;
}

function gameColors(
  sql: Sql,
  g: GameRow,
  side: "home" | "away",
  opponent: string,
): JerseyColors | undefined {
  const other = side === "home" ? "away" : "home";
  const ours = savedKits(sql, g.team_id)?.[side];
  if (!ours) return;
  const linked = linkedOpponent(sql, g, opponent);
  let theirs = linked ? savedKits(sql, linked)?.[other] : undefined;
  if (!theirs) {
    // A kit a person confirmed against the same opponent on the same side.
    const confirmed = sql
      .exec<{ colors: string }>(
        `SELECT json_extract(request,'$.assignment.colors') colors FROM hone_jobs
         WHERE team_id=?1 AND level='own' AND our_side=?2 AND owner<>'auto' AND state<>'withdrawn'
         AND (CASE our_side WHEN 'home' THEN away_ref ELSE home_ref END)=?3
         AND json_extract(request,'$.assignment.colors') IS NOT NULL
         ORDER BY created DESC LIMIT 1`,
        g.team_id,
        side,
        opponent,
      )
      .toArray()[0];
    if (confirmed)
      theirs = (JSON.parse(confirmed.colors) as JerseyColors)[other];
  }
  if (!theirs) return;
  if (Object.values(ours).sort().join() === Object.values(theirs).sort().join())
    return;
  return side === "home"
    ? { home: ours, away: theirs }
    : { home: theirs, away: ours };
}

export function gameFacts(
  sql: Sql,
  g: GameRow,
):
  | { missing: Missing }
  | {
      recording: Recording;
      expectedSide: "home" | "away";
      colors?: JerseyColors;
    } {
  const competitive = g.kind !== "scrimmage";
  const side = competitive ? fixtureSide(g) : "home";
  if (!side) return { missing: "side" };
  const opponent = competitive ? resolvedOpponent(sql, g) : "";
  if (competitive && !opponent) return { missing: "opponent" };
  const sheet = gameRecording(g.rink);
  if (!sheet) return { missing: "rink" };
  const colors = competitive ? gameColors(sql, g, side, opponent) : undefined;
  if (competitive && !colors) return { missing: "colors" };
  return {
    recording: { ...sheet, view: "pano" },
    expectedSide: side,
    ...(colors && { colors }),
  };
}

/** Only a person the official sheet lists with the same number is named. */
export function sheetJerseys(sql: Sql, g: GameRow) {
  const records =
    jerseyRecords(sql, g.team_id, JSON.stringify([g.id])).get(g.id) ?? [];
  const listed = records.filter((r) => r.sheet);
  const proposals =
    gameJerseys(sql, { teamId: g.team_id, userId: "auto" }, [g.id]).get(g.id) ??
    [];
  const eligible = filmPeople(sql, g);
  const numbers: Assignment["numbers"] = [];
  for (const { player } of proposals) {
    const number = Number(player.number);
    if (
      eligible.has(player.personId) &&
      !numbers.some((n) => n.personId === player.personId) &&
      listed.some((r) => r.person === player.personId && r.number === number)
    )
      numbers.push({
        personId: player.personId,
        number,
        goalie: player.role === "goalie",
      });
  }
  return { listed: !!listed.length, numbers };
}

/** At the order: what the sheet named already, else our lineup's numbers as hints. */
export function prepareNames(sql: Sql, game: GameRow, order: VideoDispatch) {
  const job = order.id;
  const { numbers } = sheetJerseys(sql, game);
  const { assignment } = order.request;
  for (const n of numbers)
    if (assignment.numbers.some((a) => a.number === n.number))
      sql.exec(
        "INSERT OR IGNORE INTO hone_sheet_names(job,person_id,number) VALUES(?,?,?)",
        job,
        n.personId,
        n.number,
      );
  if (sheetJerseys(sql, game).listed) return;
  const lineup =
    gameJerseys(sql, { teamId: game.team_id, userId: "auto" }, [game.id]).get(
      game.id,
    ) ?? [];
  for (const { player } of lineup) {
    const number = Number(player.number ?? Number.NaN);
    if (!Number.isInteger(number) || number < 0) continue;
    if (assignment.numbers.some((a) => a.number === number)) continue;
    const goalie = player.role === "goalie";
    hint(sql, job, number, goalie);
    assignment.numbers = [...assignment.numbers, { number, goalie }];
  }
}
