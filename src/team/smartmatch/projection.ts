import type { Timing } from "../availability";
import { disabledFactors } from "../coaching/preferences";
import { matchupSignals } from "../coaching/signals";
import { slotLine } from "../lineup-slots";
import {
  attendanceAgrees,
  completeTotals,
  finishedGame,
  linkedStats,
  seatOf,
} from "./evidence";
import type { Role } from "./rating";
import type { Factor } from "./sources";

type Sql = Pick<SqlStorage, "exec">;
const DAY = 86400;
export type Production = {
  game: string;
  id: string;
  role: Role | null;
  goals: number;
  assists: number;
  age: number;
  numberedLine?: number;
};
type Skills = {
  support: string[];
  retrieval: string[];
  finish: string[];
};
export type Signals = Skills & {
  pressure: "one" | "two" | null;
  games: number;
  attempts: number;
  roles?: Partial<Record<Role, Skills>>;
};
export type DraftProjection = {
  gameId: string;
  positional: boolean;
  production: Production[];
  availability: { id: string; timing: Timing; lateMinutes?: number | null }[];
  signals: Signals | null;
  disabled?: readonly Factor[];
};

/** Only a published skating assignment supplies a comparable role. A numbered
 * assignment or a sheet alone can contribute to position-free groups. */
function officialGames(
  sql: Sql,
  teamId: string,
  before: number,
  positional: boolean,
) {
  type Row = Omit<Production, "role"> & {
    seat: string | null;
    pim: number | null;
  };
  const rows = sql
    .exec<Row>(
      `WITH recent AS (
       SELECT id,team_id,provider,league_ref,season_ref,game_ref,starts_at
       FROM games g WHERE g.team_id=?1 AND ${finishedGame} AND g.starts_at>=?2 AND g.ends_at<=?3
     ), named AS (
       SELECT g.id game, (?3-g.starts_at)/86400.0 age, who.id id, s.goals,s.assists,s.pim,s.goalie
       FROM recent g ${linkedStats}
       WHERE s.league_team_ref=CASE WHEN g.provider IS NULL THEN g.team_id ELSE (
           SELECT min(l.league_team_ref) FROM team_league_links l
           WHERE l.team_id=g.team_id AND l.provider=g.provider AND l.league_ref=g.league_ref
             AND (g.season_ref IS NULL OR g.season_ref=l.season_ref) AND l.conflict IS NULL
           HAVING count(DISTINCT l.league_team_ref)=1
         ) END
     )
     SELECT n.game,n.id,n.age,n.goals,n.assists,n.pim,json_extract(seat.value,'$.slot') seat
     FROM named n
     LEFT JOIN attendance a ON a.game_id=n.game AND a.person_id=n.id
     LEFT JOIN rosters r ON r.game_id=n.game AND r.state='published'
     LEFT JOIN json_each(CASE WHEN json_valid(r.published_slots) THEN r.published_slots ELSE '[]' END) seat
        ON CASE WHEN seat.type='object' THEN json_extract(seat.value,'$.personId') END=n.id
     WHERE n.id IS NOT NULL AND n.id NOT IN (SELECT person_id FROM lineup_excluded)
       AND ${attendanceAgrees}
     GROUP BY n.game,n.id HAVING count(*)=1 AND n.goalie=0
     ORDER BY n.game,n.id`,
      teamId,
      before - 90 * DAY,
      before,
    )
    .toArray();
  return rows
    .filter(completeTotals)
    .flatMap(({ seat, pim: _, ...row }): Production[] => {
      const role = seat === null ? null : seatOf(seat).type;
      if (role === "G" || role === "out" || (!role && positional)) return [];
      const numberedLine = !role && seat ? slotLine(seat) : undefined;
      return [{ ...row, role, ...(numberedLine ? { numberedLine } : {}) }];
    });
}

/** Read in the caller's transaction. No recommendations, private practice
 * records, roster names or free text enter the ranking inputs. */
export function readProjection(
  sql: Sql,
  teamId: string,
  gameId: string,
  positional: boolean,
  plus: boolean,
  hasPairs = false,
): DraftProjection | null {
  const game = sql
    .exec<{ starts_at: number; kind: string }>(
      `SELECT g.starts_at,g.kind FROM games g JOIN teams t ON t.id=g.team_id
       WHERE g.team_id=? AND g.id=? AND g.archived_at IS NULL AND t.archived_at IS NULL
         AND g.status='scheduled' AND g.ends_at>g.starts_at`,
      teamId,
      gameId,
    )
    .toArray()[0];
  if (!game) return null;
  const disabled = disabledFactors(sql, teamId);
  const availability = sql
    .exec<{ id: string; timing: Timing; lateMinutes: number | null }>(
      `SELECT person_id id,timing,running_late_minutes lateMinutes FROM availability
       WHERE game_id=? AND status='in' AND wait_seq IS NULL AND reconfirm=0 AND timing!='on_time'
       ORDER BY person_id`,
      gameId,
    )
    .toArray();
  const competitive = game.kind === "game" || game.kind === "playoff";
  const production =
    competitive &&
    !(
      disabled.includes("production") &&
      disabled.includes("skillCover") &&
      (positional || disabled.includes("chemistry"))
    )
      ? officialGames(sql, teamId, game.starts_at, positional)
      : [];
  const signals =
    plus &&
    competitive &&
    positional &&
    !(disabled.includes("video") && disabled.includes("matchup"))
      ? qualifiedSignals(sql, teamId, gameId, disabled)
      : null;
  if (
    !hasPairs &&
    !availability.length &&
    !production.length &&
    !signals &&
    !disabled.length
  )
    return null;
  return { gameId, positional, production, availability, signals, disabled };
}

function qualifiedSignals(
  sql: Sql,
  teamId: string,
  gameId: string,
  disabled: Factor[],
): Signals | null {
  const signals = matchupSignals(sql, teamId, gameId);
  if (!signals.roles) return null;
  const excluded = new Set(
    sql
      .exec<{ person_id: string }>("SELECT person_id FROM lineup_excluded")
      .toArray()
      .map((r) => r.person_id),
  );
  const usable = (ids: string[]) =>
    Array.from(new Set(ids.filter((id) => !excluded.has(id)))).sort();
  const support = usable(signals.support),
    retrieval = usable(signals.retrieval),
    finish = disabled.includes("video") ? [] : usable(signals.finish);
  if (!support.length && !retrieval.length && !finish.length) return null;
  const roles: NonNullable<Signals["roles"]> = {};
  for (const role of ["F", "D"] as const) {
    const group = signals.roles[role];
    if (!group) continue;
    roles[role] = {
      support: support.filter((id) => group.support.includes(id)),
      retrieval: retrieval.filter((id) => group.retrieval.includes(id)),
      finish: finish.filter((id) => group.finish.includes(id)),
    };
  }
  const { games, attempts } = signals;
  const qualified =
    !disabled.includes("matchup") &&
    Number.isSafeInteger(games) &&
    games >= 3 &&
    Number.isSafeInteger(attempts) &&
    attempts >= 12;
  if (disabled.includes("video") && (!qualified || !signals.pressure))
    return null;
  return {
    pressure: qualified ? signals.pressure : null,
    games: qualified ? games : 0,
    attempts: qualified ? attempts : 0,
    support,
    retrieval,
    finish,
    roles,
  };
}
