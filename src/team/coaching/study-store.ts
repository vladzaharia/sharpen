import { refreshHone } from "../hone";
import { directReplay } from "./replay-parent";
import { recordingChanged } from "./scrimmage-sweaters";
import { hasRecording } from "./storage";
import { newMotion } from "./study-motion";

type Sql = Pick<SqlStorage, "exec">;

// One row per published full recording. Its id also identifies an incarnation:
// even a replacement with the same clock must not accept an older alarm's batch.
const published = (
  name: "NEW" | "j",
) => `${name}.level='own' AND ${name}.active=1 AND ${name}.state='complete'
  AND ${name}.game_id IS NOT NULL AND ${name}.kind IN ('game','playoff','scrimmage')
  AND ${name}.ends_at>${name}.starts_at AND ${directReplay.replaceAll("j.", `${name}.`)}
  AND CASE WHEN json_valid(${name}.coverage) THEN coalesce(json_type(${name}.coverage,'$.replay.master'),'false')='false' ELSE 0 END`;
const queueJob = `DELETE FROM hone_studies WHERE team_id=NEW.team_id AND source='game-'||NEW.id;
  INSERT INTO hone_studies(team_id,source,due)
    SELECT NEW.team_id,'game-'||NEW.id,NEW.ends_at*1000 WHERE ${published("NEW")};`;
const queueHistory = `DELETE FROM hone_studies WHERE team_id=NEW.team_id AND source='scrimmage-'||NEW.local_date;
  INSERT INTO hone_studies(team_id,source,due)
    SELECT NEW.team_id,'scrimmage-'||NEW.local_date,json_extract(NEW.report,'$.endsAt')*1000
     WHERE ${hasRecording("NEW")};`;

export function initStudies(sql: Sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS hone_studies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    source TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued',
    due INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0,
    lease INTEGER NOT NULL DEFAULT 0, cursor INTEGER NOT NULL DEFAULT 0,
    manifest TEXT, progress TEXT, motion TEXT, lessons TEXT,
    inventory TEXT, check_at INTEGER,
    home_color INTEGER, away_color INTEGER, revision INTEGER NOT NULL DEFAULT 0,
    UNIQUE (team_id,source)
  );
  CREATE TABLE IF NOT EXISTS hone_focus (
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    owner TEXT NOT NULL REFERENCES profiles(discord_id) ON DELETE CASCADE,
    revision INTEGER NOT NULL, selection TEXT, at INTEGER NOT NULL,
    PRIMARY KEY(team_id,owner)
  );
  CREATE TABLE IF NOT EXISTS hone_game_focus (
    team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL, selection TEXT, at INTEGER NOT NULL,
    PRIMARY KEY(team_id,game_id)
  );
  CREATE INDEX IF NOT EXISTS hone_studies_wake ON hone_studies(due) WHERE status='queued';
  CREATE INDEX IF NOT EXISTS hone_studies_check ON hone_studies(check_at) WHERE check_at IS NOT NULL;
  CREATE TRIGGER IF NOT EXISTS hone_study_published AFTER INSERT ON hone_jobs BEGIN
    ${queueJob}
  END;
  CREATE TRIGGER IF NOT EXISTS hone_study_changed AFTER UPDATE OF team_id,id,game_id,level,active,state,coverage,starts_at,ends_at,kind,our_side,request,quote ON hone_jobs
    WHEN NEW.team_id IS NOT OLD.team_id OR NEW.id IS NOT OLD.id OR NEW.game_id IS NOT OLD.game_id
    OR NEW.level IS NOT OLD.level OR NEW.active IS NOT OLD.active OR NEW.state IS NOT OLD.state
    OR NEW.coverage IS NOT OLD.coverage OR NEW.starts_at IS NOT OLD.starts_at OR NEW.ends_at IS NOT OLD.ends_at
    OR NEW.kind IS NOT OLD.kind OR NEW.our_side IS NOT OLD.our_side OR NEW.request IS NOT OLD.request OR NEW.quote IS NOT OLD.quote
    BEGIN
    DELETE FROM hone_studies WHERE team_id=OLD.team_id AND source='game-'||OLD.id;
    ${queueJob}
  END;
  CREATE TRIGGER IF NOT EXISTS hone_study_removed AFTER DELETE ON hone_jobs BEGIN
    DELETE FROM hone_studies WHERE team_id=OLD.team_id AND source='game-'||OLD.id;
  END;
  CREATE TRIGGER IF NOT EXISTS hone_study_report AFTER INSERT ON hone_scrimmages BEGIN
    ${queueHistory}
  END;
  CREATE TRIGGER IF NOT EXISTS hone_study_replaced AFTER UPDATE OF team_id,local_date,report ON hone_scrimmages
    WHEN ${recordingChanged}
      OR (OLD.report->'$.skaters') IS NOT (NEW.report->'$.skaters') BEGIN
    DELETE FROM hone_studies WHERE team_id=OLD.team_id AND source='scrimmage-'||OLD.local_date;
    ${queueHistory}
  END;
  CREATE TRIGGER IF NOT EXISTS hone_study_forgotten AFTER DELETE ON hone_scrimmages BEGIN
    DELETE FROM hone_studies WHERE team_id=OLD.team_id AND source='scrimmage-'||OLD.local_date;
  END;
  INSERT OR IGNORE INTO hone_studies(team_id,source,due)
    SELECT j.team_id,'game-'||j.id,j.ends_at*1000 FROM hone_jobs j WHERE ${published("j")};
  INSERT OR IGNORE INTO hone_studies(team_id,source,due)
    SELECT s.team_id,'scrimmage-'||s.local_date,json_extract(s.report,'$.endsAt')*1000
    FROM hone_scrimmages s WHERE ${hasRecording("s")};`);
}

/**
 * What a study counted by number is stale: it is emptied and the film is read anew, also one that was given up on. The
 * colors staff chose stay.
 */
export function readStudyAgain(
  sql: Sql,
  team: string,
  source: string,
  now: number,
) {
  sql.exec(
    `UPDATE hone_studies SET status='queued',cursor=0,manifest=NULL,progress=NULL,motion=NULL,lessons=NULL,
      check_at=NULL,attempts=0,due=0,lease=lease+1 WHERE team_id=? AND source=?`,
    team,
    source,
  );
  refreshHone(sql, now, team);
}

const accessible = `FROM hone_studies s JOIN team_hone h ON h.team_id=s.team_id
  JOIN teams t ON t.id=s.team_id AND t.archived_at IS NULL
  WHERE h.enabled=1 AND h.plus_enabled=1 AND h.plus_granted=1
    AND NOT EXISTS (SELECT 1 FROM server_hone WHERE id=1 AND enabled=0)`;
export const activeStudy = `${accessible} AND s.status='queued'`;
// Upgrade only the dated archive. Keep the current edition, cues, colors
// and pairs available until its next complete, inventory-checked snapshot.
export function refreshScrimmageReviews(sql: Sql) {
  sql.exec(
    `UPDATE hone_studies SET cursor=0, progress=?, check_at=1, lease=lease+1
      WHERE status='ready' AND source LIKE 'scrimmage-%' AND inventory IS NOT NULL`,
    JSON.stringify(newMotion()),
  );
  sql.exec(`UPDATE hone_studies SET cursor=0, progress=NULL, lease=lease+1
    WHERE status='queued' AND source LIKE 'scrimmage-%' AND cursor>0`);
}
export const checkStudy = `${accessible} AND s.check_at IS NOT NULL AND s.status IN ('ready','skipped')`;
export function hasStudies(sql: Sql) {
  return (
    sql
      .exec(
        "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='hone_studies'",
      )
      .toArray().length > 0
  );
}
export function studyWake(sql: Sql) {
  if (!hasStudies(sql)) return;
  return queued(sql);
}
function queued(sql: Sql) {
  return sql
    .exec<{ due: number }>(
      `SELECT due ${activeStudy} ORDER BY s.due,s.id LIMIT 1`,
    )
    .toArray()[0]?.due;
}

// Fresh footage and checkpoints take priority over rechecking an archive.
export function studyAlarm(sql: Sql) {
  if (!hasStudies(sql)) return;
  const next = queued(sql);
  const audit = sql
    .exec<{ check_at: number }>(
      `SELECT s.check_at ${checkStudy} ORDER BY s.check_at,s.id LIMIT 1`,
    )
    .toArray()[0]?.check_at;
  return audit === undefined ? next : Math.min(next ?? Infinity, audit);
}
