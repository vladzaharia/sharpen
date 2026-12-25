import { InputError } from "../../errors";
import { coachingSeat } from "../gameday";
import type { Who } from "../games";
import { personOf } from "../positions";
import { lineupSettings } from "../smartmatch/method";
import { hasRecording, withdrawnFilm } from "./storage";

/** The Hone+ addendum to the privacy policy. Only a team with Hone+ is sent it; a new text takes a new version. */
export const HONE_PRIVACY = {
  version: 1,
  parts: [
    {
      title: "Game film",
      lines: [
        "Teams can upload recordings, and Hone+ can fetch recordings made by the rink’s own cameras: of your games, scrimmages, practices and ice sessions, and of an opponent’s games when your team prepares for them. Everyone on the ice can be in them.",
      ],
    },
    {
      title: "What we keep",
      lines: [
        "From your team’s recordings we keep a replay of the whole rink, with where skaters are on the ice and the sweater numbers we can read. We match those numbers to your team’s roster. Replays stay until we are asked to delete them. Clips from an opponent’s games open for 30 days.",
      ],
    },
    {
      title: "Who processes it",
      lines: [
        "OpenAI may process still pictures from game film. We do not send it your team’s roster or the link to your account.",
      ],
    },
    {
      title: "Faces",
      lines: [
        "We do not recognize anyone by their face, their body or the way they skate. Within one recording we use clothing and movement to follow the same skater.",
      ],
    },
    {
      title: "Remove something",
      lines: [
        "Email support@sharpen.here with your team, your number and the dates you played.",
      ],
    },
  ],
};

/** A scrimmage's recording, a game's replay or a cut of film that has not run out. */
function keepsFilm(sql: Pick<SqlStorage, "exec">, team: string) {
  return !!sql
    .exec(
      `SELECT 1 FROM hone_scrimmages s WHERE s.team_id=?1 AND ${hasRecording("s")}
       UNION ALL SELECT 1 FROM hone_jobs j WHERE j.team_id=?1 AND NOT ${withdrawnFilm("j")}
         AND (EXISTS (SELECT 1 FROM hone_clips c WHERE c.job=j.id AND c.expires>?2)
           OR (j.level='own' AND CASE WHEN json_valid(j.coverage)
             THEN json_type(j.coverage,'$.replay.parts')='integer' ELSE 0 END))
       LIMIT 1`,
      team,
      Math.floor(Date.now() / 1000),
    )
    .toArray().length;
}

/**
 * Who may read the addendum: a person of a team with Hone+, or of one whose film is still kept.
 * Anyone else is refused as by any other read, so the refusal says nothing of the text.
 */
export function privacyReader(
  sql: Pick<SqlStorage, "exec">,
  who: Who,
  surface: "player" | "gameday",
) {
  const person = personOf(sql, who.actorId);
  const may = sql
    .exec<{ id: string; archived_at: number | null }>(
      "SELECT id, archived_at FROM teams",
    )
    .toArray()
    .some(
      ({ id, archived_at }) =>
        (surface === "gameday" ? coachingSeat(who, id) : who.rank(id)) &&
        ((archived_at === null && lineupSettings(sql, id).honePlusEnabled) ||
          keepsFilm(sql, id)),
    );
  if (!person || !may) throw new InputError("Team unavailable.");
  return person;
}

/** The addendum and the version this person has seen. A body marks a version seen, only forward. */
export function honePrivacy(
  sql: Pick<SqlStorage, "exec">,
  person: string,
  body?: Record<string, unknown>,
) {
  if (body) {
    const { version } = body;
    if (
      typeof version !== "number" ||
      !Number.isInteger(version) ||
      version < 1 ||
      version > HONE_PRIVACY.version
    )
      throw new InputError("Check the request.");
    sql.exec(
      `INSERT INTO hone_privacy_seen (person_id, version) VALUES (?, ?)
       ON CONFLICT (person_id) DO UPDATE SET version = max(version, excluded.version)`,
      person,
      version,
    );
  }
  const seen = sql
    .exec<{ version: number }>(
      "SELECT version FROM hone_privacy_seen WHERE person_id = ?",
      person,
    )
    .toArray()[0]?.version;
  return {
    version: HONE_PRIVACY.version,
    seen: seen ?? null,
    parts: HONE_PRIVACY.parts,
  };
}
