import { chartColors } from "./chart-colors";
import { shirtColors } from "./replay-print";
import { sameSession, scrimmageJob } from "./scrimmage-conflicts";

type Sql = Pick<SqlStorage, "exec">;

// Match historyPrefix's recording identity. Compare each numeric value directly
// so a metadata edit (or 20 vs 20.0) preserves links, even for fractional offsets.
export const recordingChanged = `(OLD.team_id IS NOT NEW.team_id OR OLD.local_date IS NOT NEW.local_date OR ${[
  "startsAt",
  "endsAt",
  "video.follow.id",
  "video.follow.start",
  "video.rink.id",
  "video.rink.start",
]
  .map(
    (field) => `(OLD.report->>'$.${field}') IS NOT (NEW.report->>'$.${field}')`,
  )
  .join(" OR ")})`;

// Use with an eligible chart row (e.g. f) and a study or confirmation color
// (e.g. c.color). The chart alone does not distinguish two same-number jerseys.
export const sweaterAgrees = (link: string, color: string) => `NOT EXISTS (
  SELECT 1 FROM (
    SELECT s.team_id,s.local_date,n.number,n.person_id,n.color
    FROM hone_scrimmages s JOIN games g ON ${sameSession}
    JOIN hone_jobs j ON ${scrimmageJob} JOIN hone_numbers n ON n.job=j.id
    WHERE n.disputed=0 AND n.color>0
  ) assigned
  WHERE assigned.team_id=${link}.team_id AND assigned.local_date=${link}.local_date
    AND assigned.number=${link}.number
    AND ((assigned.person_id=${link}.person_id AND assigned.color<>${color})
      OR (assigned.person_id<>${link}.person_id AND assigned.color=${color}))
)`;

// A later reading may call our sweaters by another color. A confirmation is of
// one of ours, so when its color is gone from the film it moves to the color the
// chart shows our skaters in.
export function followColors(
  sql: Sql,
  team: string,
  date: string,
  motion: string,
) {
  const [row] = sql
    .exec<{ report: string }>(
      "SELECT report FROM hone_scrimmages WHERE team_id=? AND local_date=?",
      team,
      date,
    )
    .toArray();
  if (!row) return;
  const read = JSON.parse(motion) as {
    jerseys: { number: number; color: number }[];
  };
  const [ours] = chartColors(JSON.parse(row.report), read).values();
  if (ours === undefined) return;
  const chosen = sql.exec<{ number: number; color: number }>(
    "SELECT number,color FROM hone_scrimmage_colors WHERE team_id=? AND local_date=?",
    team,
    date,
  );
  for (const { number, color } of chosen.toArray())
    if (
      !read.jerseys.some((j) => j.color === color) &&
      read.jerseys.some((j) => j.number === number && j.color === ours)
    )
      sql.exec(
        "UPDATE hone_scrimmage_colors SET color=? WHERE team_id=? AND local_date=? AND number=?",
        ours,
        team,
        date,
        number,
      );
}

export function initSweaters(sql: Sql) {
  // An ignored UPDATE may still run BEFORE triggers. Retire only actual changes.
  sql.exec(`CREATE TABLE IF NOT EXISTS hone_scrimmage_colors (
    team_id TEXT NOT NULL,
    local_date TEXT NOT NULL,
    number INTEGER NOT NULL,
    color INTEGER NOT NULL CHECK(typeof(color)='integer' AND color BETWEEN 1 AND ${shirtColors.length - 1}),
    PRIMARY KEY(team_id,local_date,number),
    FOREIGN KEY(team_id,local_date,number)
      REFERENCES hone_scrimmage_links(team_id,local_date,number) ON DELETE CASCADE
  );
  CREATE TRIGGER IF NOT EXISTS hone_scrimmage_recording_changed
  AFTER UPDATE OF team_id,local_date,report ON hone_scrimmages
  WHEN ${recordingChanged}
  BEGIN
    DELETE FROM hone_scrimmage_links WHERE team_id=OLD.team_id AND local_date=OLD.local_date;
  END;
  CREATE TRIGGER IF NOT EXISTS hone_scrimmage_owner_changed
  AFTER UPDATE ON hone_scrimmage_links
  WHEN OLD.person_id IS NOT NEW.person_id OR OLD.team_id IS NOT NEW.team_id
    OR OLD.local_date IS NOT NEW.local_date OR OLD.number IS NOT NEW.number
  BEGIN
    DELETE FROM hone_scrimmage_colors
      WHERE team_id=OLD.team_id AND local_date=OLD.local_date AND number=OLD.number;
  END;`);
}
