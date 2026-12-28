import { contactLimits } from "../contact";
import { hiddenSql } from "../league/hidden";
import { sheetRowOf } from "../league/sheet-key";
import {
  attendanceAgrees,
  filmDateAgrees,
  seatOf,
} from "../smartmatch/evidence";
import { sameSession } from "./scrimmage-conflicts";
import type { GameJersey } from "./video-api";
import type { CoachingActor } from "./view";

type Sql = Pick<SqlStorage, "exec">;
type Proposal = { player: GameJersey; slot: string };

// Staff can still assign a manually registered skater without an account.
// The automatic list below requires a current account as well.
export function visiblePlayers(sql: Sql, userId: string, ids: string[]) {
  const visible = new Set<string>();
  if (!ids.length) return visible;
  const blocked = contactLimits(sql, userId).people;
  for (const { id } of sql.exec<{ id: string }>(
    `SELECT p.id FROM people p LEFT JOIN profiles f ON f.person_id=p.id
     LEFT JOIN members m ON m.id=f.discord_id
     WHERE p.id IN (SELECT value FROM json_each(?)) AND p.merged_into IS NULL AND m.left_at IS NULL`,
    JSON.stringify(ids),
  )) {
    if (!blocked.has(id)) visible.add(id);
  }
  return visible;
}

const fixtures = `WITH fixtures AS MATERIALIZED (
  SELECT * FROM games WHERE team_id=?1 AND id IN (SELECT value FROM json_each(?2))
    AND kind IN ('game','playoff','scrimmage') AND status IN ('final','scheduled')
    AND archived_at IS NULL
)`;

// A sheet's line is ours. A sheet somebody has yet to decide on says nothing.
const ourLine = `((g.provider IS NULL AND s.league_team_ref=g.team_id) OR EXISTS (
        SELECT 1 FROM team_league_links l WHERE l.team_id=g.team_id AND l.conflict IS NULL
        AND l.provider=g.provider AND l.league_ref=g.league_ref AND l.league_team_ref=s.league_team_ref
        AND (l.season_ref=g.season_ref OR (g.season_ref IS NULL AND l.confirmed_at=(
          SELECT max(confirmed_at) FROM available_league_links WHERE team_id=g.team_id AND conflict IS NULL)))
      ))`;
const sheetStands = `NOT EXISTS (SELECT 1 FROM league_review v WHERE v.kind='sheet' AND v.subject=g.id AND v.decision IS NULL)`;

/** The numbers both teams dressed by a game's official sheet, ours first. Numbers alone: nobody is named. */
export function teamSheets(sql: Sql, teamId: string, game: string) {
  const sheet = () => ({ skaters: [] as number[], goalies: [] as number[] });
  const ours = sheet();
  const theirs = sheet();
  for (const line of sql.exec<{
    ours: number;
    number: string;
    goalie: number;
  }>(
    `${fixtures}
    SELECT ${ourLine} ours,s.sheet_number number,s.goalie
    FROM fixtures g JOIN game_player_stats s ON ${sheetRowOf("s", "g")}
    WHERE ${sheetStands}
      AND (s.sheet_number GLOB '[0-9]' OR s.sheet_number GLOB '[0-9][0-9]')`,
    teamId,
    JSON.stringify([game]),
  ))
    (line.ours ? ours : theirs)[line.goalie ? "goalies" : "skaters"].push(
      Number(line.number),
    );
  return [ours, theirs] as const;
}

type RecordRow = {
  game: string;
  person: string | null;
  number: number | null;
  role: GameJersey["role"] | "chart" | null;
  other: string | null;
  sheet: number;
};

// Include unlinked lines when checking for a second wearer. A sheet from
// the other club cannot supply a role or claim one of our numbers.
export function jerseyRecords(sql: Sql, teamId: string, games: string) {
  const rows = sql.exec<RecordRow>(
    `${fixtures}
    SELECT g.id game,f.person_id person,
      CASE WHEN json_type(f.report,'$.number')='integer' THEN f.report->>'$.number' ELSE -1 END number,
      f.report->>'$.role' role,NULL other,0 sheet
    FROM fixtures g JOIN game_film f ON f.game_id=g.id
    WHERE CASE WHEN json_valid(f.report) THEN ${filmDateAgrees} END
    UNION ALL
    SELECT g.id,l.person_id,l.number,'chart',NULL,0 FROM fixtures g
    JOIN hone_scrimmages s ON ${sameSession}
    JOIN hone_scrimmage_links l ON l.team_id=s.team_id AND l.local_date=s.local_date
    UNION ALL
    SELECT g.id,coalesce(s.person_id,p.person_id),
      CASE WHEN s.sheet_number='' OR ${hiddenSql(sql, "s.provider", "s.league_ref", "s.player_ref")} THEN NULL
        WHEN s.sheet_number GLOB '[0-9]' OR s.sheet_number GLOB '[0-9][0-9]' THEN CAST(s.sheet_number AS INTEGER)
        ELSE -1 END,
      CASE WHEN p.conflict IS NOT NULL OR (p.person_id IS NOT NULL AND s.person_id IS NOT NULL AND p.person_id<>s.person_id)
        THEN NULL WHEN s.goalie=1 THEN 'goalie' ELSE 'skater' END,
      CASE WHEN s.person_id<>p.person_id THEN p.person_id END,1
    FROM fixtures g JOIN game_player_stats s ON ${sheetRowOf("s", "g")}
    LEFT JOIN player_league_links p ON p.provider=g.provider AND p.league_ref=g.league_ref AND p.player_ref=s.player_ref
    WHERE ${sheetStands}
      AND ${ourLine}`,
    teamId,
    games,
  );
  const grouped = new Map<string, RecordRow[]>();
  for (const row of rows) {
    const group = grouped.get(row.game) ?? [];
    group.push(row);
    grouped.set(row.game, group);
  }
  return grouped;
}

type Candidate = {
  game: string;
  kind: string;
  person: string;
  number: number;
  slot: string;
  seat: string | null;
  present: number | null;
  goalie: number;
};

function roleFor(c: Candidate, rows: RecordRow[], usual: boolean) {
  const scrimmage = c.kind === "scrimmage";
  let role: GameJersey["role"] | undefined;
  if (c.seat !== null) {
    const seat = seatOf(c.seat).type;
    if (seat === "out") return;
    role = seat === "G" ? "goalie" : "skater";
  }
  for (const r of rows) {
    if (r.other === c.person) return;
    if (r.person !== c.person) {
      if (r.number === c.number) return;
      continue;
    }
    if (r.number !== null && r.number !== c.number) return;
    // An overlapping archive can veto a conflict, never establish a new role.
    if (r.role === "chart") continue;
    if (r.role !== "goalie" && r.role !== "skater") return;
    if (role && role !== r.role) return;
    role = r.role;
  }
  if (!scrimmage)
    return role ?? (usual ? (c.goalie ? "goalie" : "skater") : undefined);
  if (role === "goalie") return;
  if (role || (c.present && !c.goalie)) return "skater";
}

// A linked row in hone_team_jerseys is already a current league member
// of gamePeople. Apply filmPeople's attendance veto in the same batched
// query for all 80 games. Never use a server number to infer a team link.
export function gameJerseys(
  sql: Sql,
  who: Pick<CoachingActor, "teamId" | "userId">,
  gameIds: string[],
  /** Also those no lineup or sheet places, at their usual position: for hints, which name nobody. */
  usual = false,
) {
  const result = new Map<string, Proposal[]>();
  if (
    !gameIds.length ||
    !sql
      .exec(
        "SELECT 1 FROM sqlite_schema WHERE type='view' AND name='hone_team_jerseys'",
      )
      .toArray().length
  )
    return result;
  const games = JSON.stringify(gameIds);
  const rows = sql
    .exec<Candidate>(
      `${fixtures}, jerseys AS MATERIALIZED (
      SELECT j.person_id person,j.number,j.slot,
        (r.position='G' OR coalesce((SELECT kind FROM player_kinds WHERE person_id=j.person_id
          AND team_id IN (?1,'') ORDER BY team_id='' LIMIT 1),'')='goalie') goalie
      FROM hone_team_jerseys j JOIN profiles f ON f.person_id=j.person_id
      JOIN league_roster r ON r.provider=j.slot->>0 AND r.league_ref=j.slot->>1
        AND r.season_ref=j.slot->>2 AND r.league_team_ref=j.slot->>3 AND r.player_ref=j.slot->>4
      WHERE j.team_id=?1 AND j.person_id NOT IN (SELECT person_id FROM lineup_excluded)
    ), seats AS (
      SELECT g.id game,e.value->>'$.personId' person,
        CASE WHEN count(*)=1 THEN coalesce(e.value->>'$.slot','') ELSE '' END seat
      FROM fixtures g JOIN rosters r ON r.game_id=g.id AND r.state='published'
      JOIN json_each(CASE WHEN json_valid(r.published_slots) THEN r.published_slots END) e
      WHERE e.type='object' GROUP BY g.id,e.value->>'$.personId'
    ), corrections AS (
      SELECT DISTINCT after game,person_id person FROM team_audit
      WHERE team_id=?1 AND subject='film-correction' AND after IN (SELECT id FROM fixtures)
    )
    SELECT g.id game,g.kind,j.person,j.number,j.slot,s.seat,
      (a.status IN ('here','late') OR (v.status='in' AND v.wait_seq IS NULL AND v.reconfirm=0)) present,
      CASE WHEN g.kind='scrimmage' THEN j.goalie OR EXISTS (
        SELECT 1 FROM sub_asks k JOIN sub_ask_people h ON h.ask_id=k.id
        WHERE k.game_id=g.id AND h.person_id=j.person AND h.state='accepted' AND k.kind='goalie'
      ) ELSE j.goalie END goalie
    FROM fixtures g CROSS JOIN jerseys j
    LEFT JOIN seats s ON s.game=g.id AND s.person=j.person
    LEFT JOIN attendance a ON a.game_id=g.id AND a.person_id=j.person
    LEFT JOIN availability v ON v.game_id=g.id AND v.person_id=j.person
    LEFT JOIN corrections c ON c.game=g.id AND c.person=j.person
    WHERE ${attendanceAgrees} AND c.person IS NULL
    ORDER BY g.id,j.number`,
      who.teamId,
      games,
    )
    .toArray();
  if (!rows.length) return result;
  const visible = visiblePlayers(sql, who.userId, [
    ...new Set(rows.map((r) => r.person)),
  ]);
  const byGame = jerseyRecords(sql, who.teamId, games);
  for (const row of rows) {
    if (!visible.has(row.person)) continue;
    const role = roleFor(row, byGame.get(row.game) ?? [], usual);
    if (!role) continue;
    const proposals = result.get(row.game) ?? [];
    if (proposals.length < 50) {
      proposals.push({
        player: { personId: row.person, number: String(row.number), role },
        slot: row.slot,
      });
      result.set(row.game, proposals);
    }
  }
  return result;
}
