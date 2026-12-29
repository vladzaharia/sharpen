import { InputError } from "../../errors";
import { coachingSeat } from "../gameday";
import type { Who } from "../games";
import { personOf } from "../positions";
import { lineupSettings } from "../smartmatch/method";
import { hasRecording, withdrawnFilm } from "./storage";

/** The Hone+ addendum to the privacy policy. Only a team with Hone+ is sent it; a new text takes a new version. */
export const HONE_PRIVACY = {
  version: 7,
  parts: [
    {
      title: "Game film",
      lines: [
        "Teams can upload recordings, and Hone+ can fetch recordings made by the rink’s own cameras: of your games, scrimmages, practices and ice sessions, and of an opponent’s games when your team prepares for them. Everyone on the ice can be in them.",
        "When your team prepares for an opponent, we count how that team skates, changes and takes faceoffs from league game film, never single players.",
      ],
    },
    {
      title: "What we keep",
      lines: [
        "From your team’s recordings we keep a replay of the whole rink, with where skaters are on the ice and the sweater numbers we can read. We match those numbers to your team’s roster. Replays stay until we are asked to delete them. Clips from an opponent’s games open for 30 days.",
        "With each replay we keep how everyone on the ice, both teams, stood and moved, so the game can be shown in 3D. Everyone is kept at the same size. Everyone who can open the replay sees it. We never use it to recognize or compare anyone. If you ask to be left out, it is taken out too, and all of it goes when the replay goes.",
        "When you rate what Hone+ says, we keep your rating and comment to improve it. Your team never sees them, and they are deleted when you are removed.",
      ],
    },
    {
      title: "Teaching",
      lines: [
        "We also save adult league games and ice sessions from the rinks’ own cameras, to study how teams play and to teach and test Hone+, including those of teams that do not use Sharpen. For those teams we keep the game, the side and the sweater numbers, and no names. We keep this film, and everything we made from it, for up to 24 months.",
        "Recordings your team uploads, the replays we keep for your team and clips from an opponent’s games are used only to show them to you and to find errors in Hone+, never to teach it.",
        "We may offer services built on what Hone+ learned to others, including the company that runs the rinks’ cameras. They report what happens on the ice, never who someone is. We do not give them film, names, rosters or feedback about players.",
        "To be left out, email support@sharpen.here with your team, your number and the dates you played. We delete the film we saved from those games, and we save none of your later games. If you change teams, write to us again. To do that we keep your team, number and dates on a list. What Hone+ already learned stays, and the next version is made without it.",
      ],
    },
    {
      title: "Counted from your games",
      lines: [
        "From your team’s recordings we count what happens on the ice for each sweater number, in each game and over a season, such as ice time, rest, speed and distance, and later passes and shots. Your team can see where each of its players skated and how long in each zone. Everything else we count about you opens only to you and your Captains and Alternates. The time you share on the ice with a teammate opens to that teammate too.",
        "We count the team you played too, by sweater number and without names. Everyone on your team sees the numbers on the sweaters in a replay. Only your Captains and Alternates see what we count for a number on the other team. All of it goes when the game’s film goes.",
      ],
    },
    {
      title: "Who processes it",
      lines: [
        "OpenAI may process still pictures from game film. We do not send it your team’s roster or the link to your account.",
        "Cloudflare hosts Sharpen. Its models also sort the comments you leave on answers, to tell us what to improve.",
        "Discord delivers our private messages and keeps its own copy.",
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
        "This also works for a game you played against a team with Hone+. Nobody then sees what we read or counted for your number in that game.",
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
