import { currentRoster, playerTarget } from "../league/matching";
import { recordingChanged } from "./scrimmage-sweaters";

type Sql = Pick<SqlStorage, "exec">;

// Only point the player at an outstanding match they can actually review
// in their profile. A pending or suggested link is never an assignment.
export function rosterSuggestion(sql: Sql, team: string, person: string) {
  const choices = new Set(
    sql
      .exec<{ target_ref: string }>(
        `SELECT target_ref FROM link_suggestions
    WHERE kind='player-league' AND subject_id=?1 AND source='system' AND dismissed_at IS NULL
      AND NOT EXISTS(SELECT 1 FROM player_league_links WHERE person_id=?1 AND conflict IS NULL)`,
        person,
      )
      .toArray()
      .map((s) => s.target_ref),
  );
  return (
    choices.size > 0 &&
    currentRoster(sql).some(
      (r) =>
        r.team_id === team &&
        choices.has(playerTarget(r.provider, r.league_ref, r.player_ref)),
    )
  );
}

// Freeze the league player on the team sheet at import, even if they haven't
// connected their account yet. Never give a new occupant of an old number the
// previous player's shifts. Count *all* current teammates before resolving
// accounts, including unlinked players and equivalent prints like 0 and 00.
const roster = `CREATE VIEW IF NOT EXISTS hone_roster_numbers AS
  SELECT l.team_id,CAST(r.roster_number AS INTEGER) number,
    json_array(r.provider,r.league_ref,r.season_ref,r.league_team_ref,r.player_ref) slot,
    pl.person_id
  FROM available_league_links l JOIN teams t ON t.id=l.team_id AND t.archived_at IS NULL
  JOIN league_roster r ON r.provider=l.provider AND r.league_ref=l.league_ref
    AND r.season_ref=l.season_ref AND r.league_team_ref=l.league_team_ref AND r.removed_at IS NULL
  LEFT JOIN player_league_links pl ON pl.provider=r.provider AND pl.league_ref=r.league_ref
    AND pl.player_ref=r.player_ref AND pl.conflict IS NULL
  WHERE l.conflict IS NULL AND l.confirmed_at=(
    SELECT max(confirmed_at) FROM available_league_links WHERE team_id=l.team_id AND conflict IS NULL
  ) AND (r.roster_number GLOB '[0-9]' OR r.roster_number GLOB '[0-9][0-9]');
  CREATE VIEW IF NOT EXISTS hone_team_jerseys AS
  SELECT team_id,number,slot,CASE WHEN choices=1 THEN person_id END person_id
    FROM (
      SELECT *,count(*) OVER(PARTITION BY team_id,person_id) choices,
        count(*) OVER(PARTITION BY team_id,number) wearers FROM hone_roster_numbers
    ) WHERE wearers=1;`;

function capture(existing: boolean) {
  return `INSERT INTO hone_scrimmage_roster(team_id,local_date,number,slot)
    SELECT s.team_id,s.local_date,j.number,j.slot
    FROM hone_scrimmages s JOIN hone_team_jerseys j ON j.team_id=s.team_id
    JOIN json_each(s.report,'$.skaters') sk ON CASE WHEN sk.type='object' THEN sk.value->>'$.number'=j.number END
    WHERE ${existing ? "" : "s.team_id=NEW.team_id AND s.local_date=NEW.local_date AND"}
      NOT EXISTS (SELECT 1 FROM hone_scrimmage_links x
        WHERE x.team_id=s.team_id AND x.local_date=s.local_date
        AND (x.number=j.number OR x.person_id=j.person_id))
      ${
        existing
          ? `AND NOT EXISTS (
        SELECT 1 FROM team_audit a WHERE a.team_id=s.team_id AND a.subject='scrimmage-link' AND a.after IS NULL
        AND CASE WHEN json_valid(a.before) THEN a.before->>0=s.local_date
          AND (a.before->>1=j.number OR a.person_id=j.person_id) ELSE 0 END)`
          : ""
      }
    GROUP BY s.team_id,s.local_date,j.number HAVING count(*)=1
      AND max(CASE WHEN sk.type='object' THEN sk.value->>'$.role'='skater' AND json_type(sk.value,'$.number')='integer' END);`;
}

// The snapshot contains no account ids. The current, unambiguous team link
// and an active account must still agree at every read. Manual assignments
// take precedence even when attendance or a disputed job withholds them.
const resolved = `CREATE VIEW IF NOT EXISTS scrimmage_assignments AS
  SELECT team_id,local_date,number,person_id,0 automatic,0 hidden FROM hone_scrimmage_links
  UNION ALL
  SELECT s.team_id,s.local_date,s.number,j.person_id,1,s.hidden
    FROM hone_scrimmage_roster s JOIN hone_team_jerseys j USING(team_id,number,slot)
    JOIN people p ON p.id=j.person_id AND p.merged_into IS NULL
    JOIN profiles f ON f.person_id=p.id LEFT JOIN members m ON m.id=f.discord_id
    WHERE m.left_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM hone_scrimmage_links x
        WHERE x.team_id=s.team_id AND x.local_date=s.local_date
        AND (x.number=s.number OR x.person_id=j.person_id))
      AND NOT EXISTS (SELECT 1 FROM team_audit a
        WHERE a.team_id=s.team_id AND a.person_id=j.person_id AND a.subject='scrimmage-link' AND a.after IS NULL
          AND CASE WHEN json_valid(a.before) THEN a.before->>0=s.local_date ELSE 0 END);`;

/** A player who asked to be forgotten is not matched by a later chart either. The caller rebuilds what reads the view. */
export function leaveOutForgotten(sql: Sql) {
  sql.exec("DROP VIEW IF EXISTS scrimmage_assignments");
  sql.exec(
    resolved.replace(
      "WHERE m.left_at IS NULL",
      "WHERE m.left_at IS NULL AND j.person_id NOT IN (SELECT person_id FROM lineup_excluded)",
    ),
  );
}

const oldPlayer = `DELETE FROM hone_scrimmage_roster
  WHERE slot->>0=OLD.provider AND slot->>1=OLD.league_ref AND slot->>4=OLD.player_ref;`;

const oldProfile = `DELETE FROM hone_scrimmage_roster WHERE EXISTS (
  SELECT 1 FROM player_league_links pl WHERE pl.person_id=OLD.person_id
    AND slot->>0=pl.provider AND slot->>1=pl.league_ref AND slot->>4=pl.player_ref
);`;

function missingFrom(report: string) {
  return `NOT EXISTS (SELECT 1 FROM json_each(${report},'$.skaters') sk
    WHERE CASE WHEN sk.type='object' THEN sk.value->>'$.number'=number END
    GROUP BY sk.type HAVING count(*)=1
      AND max(CASE WHEN sk.type='object' THEN sk.value->>'$.role'='skater'
        AND json_type(sk.value,'$.number')='integer' END))`;
}

export function initScrimmageRoster(sql: Sql) {
  // Replaying migrations may rebuild views and triggers. An existing snapshot
  // can be empty after an unlink, and must never be reseeded from a later team.
  const existing = sql
    .exec(
      "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='hone_scrimmage_roster'",
    )
    .toArray().length;
  sql.exec(`${roster}
    CREATE TABLE IF NOT EXISTS hone_scrimmage_roster (
      team_id TEXT NOT NULL,local_date TEXT NOT NULL,number INTEGER NOT NULL,
      slot TEXT NOT NULL CHECK(json_valid(slot)),
      hidden INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(team_id,local_date,number),
      FOREIGN KEY(team_id,local_date) REFERENCES hone_scrimmages(team_id,local_date) ON DELETE CASCADE
    );
    ${existing ? "" : capture(true)}
    ${resolved}
    CREATE TRIGGER IF NOT EXISTS hone_chart_roster AFTER INSERT ON hone_scrimmages BEGIN
      ${capture(false)}
    END;
    CREATE TRIGGER IF NOT EXISTS hone_chart_recording AFTER UPDATE OF team_id,local_date,report ON hone_scrimmages
      WHEN ${recordingChanged} BEGIN
        DELETE FROM hone_scrimmage_roster WHERE team_id=OLD.team_id AND local_date=OLD.local_date;
      END;
    CREATE TRIGGER IF NOT EXISTS hone_chart_removed AFTER UPDATE OF report ON hone_scrimmages
      WHEN (OLD.report->'$.skaters') IS NOT (NEW.report->'$.skaters') BEGIN
        DELETE FROM hone_scrimmage_links WHERE team_id=OLD.team_id AND local_date=OLD.local_date
          AND ${missingFrom("NEW.report")};
        DELETE FROM hone_scrimmage_roster WHERE team_id=OLD.team_id AND local_date=OLD.local_date
          AND ${missingFrom("NEW.report")};
      END;
    CREATE TRIGGER IF NOT EXISTS hone_chart_manual AFTER INSERT ON hone_scrimmage_links BEGIN
      DELETE FROM hone_scrimmage_roster WHERE team_id=NEW.team_id AND local_date=NEW.local_date
        AND (number=NEW.number OR slot IN (
          SELECT slot FROM hone_roster_numbers WHERE team_id=NEW.team_id AND person_id=NEW.person_id
        ));
    END;
    CREATE TRIGGER IF NOT EXISTS hone_chart_unlink AFTER DELETE ON player_league_links BEGIN
      ${oldPlayer}
    END;
    CREATE TRIGGER IF NOT EXISTS hone_chart_account_removed AFTER DELETE ON profiles BEGIN
      ${oldProfile}
    END;
    CREATE TRIGGER IF NOT EXISTS hone_chart_account_changed AFTER UPDATE OF person_id,discord_id ON profiles
      WHEN OLD.person_id IS NOT NEW.person_id OR OLD.discord_id IS NOT NEW.discord_id BEGIN
      ${oldProfile}
    END;
    CREATE TRIGGER IF NOT EXISTS hone_chart_relink AFTER UPDATE OF person_id,provider,league_ref,player_ref ON player_league_links
      WHEN OLD.person_id IS NOT NEW.person_id OR OLD.provider IS NOT NEW.provider
        OR OLD.league_ref IS NOT NEW.league_ref OR OLD.player_ref IS NOT NEW.player_ref BEGIN
      ${oldPlayer}
    END;`);
}
