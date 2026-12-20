import { InputError } from "../../errors";
import { sha256Hex } from "../../sha256";
import { refreshHone } from "../hone";
import { teamMembership } from "../league/matching";
import { lineupSettings } from "../smartmatch/method";
import { viewerFirst } from "../viewer-first";
import { validColor } from "./replay-print";
import {
  sameSession,
  scrimmageConflict,
  scrimmageJob,
} from "./scrimmage-conflicts";
import { sweaterAgrees } from "./scrimmage-sweaters";
import {
  type Scrimmage,
  type ScrimmageHistory,
  type ScrimmageReport,
  scrimmageKey,
} from "./scrimmage-types";
import { studyColors } from "./study-store";
import type { CoachingActor } from "./view";

type Sql = Pick<SqlStorage, "exec">;
function check(
  ok: unknown,
  message = "This scrimmage is unavailable.",
): asserts ok {
  if (!ok) throw new InputError(message);
}

function players(sql: Sql, team: string) {
  const ids = teamMembership(sql, team).map((m) => m.personId);
  return sql
    .exec<{
      id: string;
      name: string;
      number: string;
      account: string | null;
    }>(
      `SELECT p.id,p.name,coalesce(p.number,'') number,f.discord_id account FROM people p
       LEFT JOIN profiles f ON f.person_id=p.id LEFT JOIN members m ON m.id=f.discord_id
       WHERE p.merged_into IS NULL AND m.left_at IS NULL
         AND p.id IN (SELECT value FROM json_each(?))
       ORDER BY p.name COLLATE NOCASE,p.id`,
      JSON.stringify(ids),
    )
    .toArray();
}

// Keep an old choice removable if its study or an overlapping assignment changes.
// Only currently eligible colors can be selected again.
function choices(
  sql: Sql,
  team: string,
  date: string,
  number: number,
  color: number | null,
) {
  const available = studyColors(sql, team, date, number);
  const colors = available.length
    ? sql
        .exec<{ color: number }>(
          `SELECT option.value AS color FROM hone_scrimmage_links l, json_each(?4) option
     WHERE l.team_id=?1 AND l.local_date=?2 AND l.number=?3 AND ${sweaterAgrees("l", "option.value")}
     ORDER BY option.key`,
          team,
          date,
          number,
          JSON.stringify(available),
        )
        .toArray()
        .map((r) => r.color)
    : [];
  if (colors.length || color !== null)
    return { colors, ...(color !== null && { color }) };
}

/** Operator-imported, jersey-only video facts. The roster and the names
 * behind assignments belong exclusively to the current captain/alternate view. */
export function scrimmageHistory(
  sql: Sql,
  a: CoachingActor,
): ScrimmageHistory | undefined {
  if (a.admin || a.review || !lineupSettings(sql, a.teamId).honePlusEnabled)
    return;
  const rows = sql
    .exec<{ date: string; report: string; revision: number }>(
      `SELECT local_date date, report, revision FROM hone_scrimmages
      WHERE team_id=? AND json_extract(report,'$.endsAt')<=?
      ORDER BY local_date DESC`,
      a.teamId,
      a.now,
    )
    .toArray();
  if (!rows.length) return;
  const links = sql
    .exec<{
      date: string;
      number: number;
      personId: string;
      confirmed: number;
      color: number | null;
      ready: number;
    }>(
      `SELECT l.local_date date,l.number,l.person_id personId,f.person_id IS NOT NULL confirmed,
          c.color,st.id AS study,st.revision AS studyRevision,st.status IS 'ready' AS ready
       FROM hone_scrimmage_links l LEFT JOIN confirmed_scrimmage_film f
         USING (team_id,local_date,person_id,number)
       LEFT JOIN hone_scrimmage_colors c USING (team_id,local_date,number)
       LEFT JOIN hone_studies st ON st.team_id=l.team_id AND st.source='scrimmage-'||l.local_date
       WHERE l.team_id=? AND (l.person_id=? OR ?=1)
       ORDER BY l.local_date DESC,l.number`,
      a.teamId,
      a.personId ?? null,
      Number(a.staff),
    )
    .toArray();
  const identities = a.staff ? players(sql, a.teamId) : [];
  const eligible = new Set(identities.map((p) => p.id));
  const sessions: Scrimmage[] = rows.map((row) => {
    const {
      date,
      startsAt,
      endsAt,
      rink,
      opponent,
      offensive,
      goals,
      skaters,
    } = JSON.parse(row.report) as ScrimmageReport;
    const session: Scrimmage = {
      date,
      startsAt,
      endsAt,
      rink,
      opponent,
      offensive,
      goals,
      skaters: skaters.map((s) => ({ ...s, url: "" })),
    };
    const matched = links.filter((l) => l.date === date);
    if (a.staff)
      session.links = matched.map(
        ({ number, personId, confirmed, color, ready }) => {
          const sweater =
            confirmed &&
            !a.readOnly &&
            eligible.has(personId) &&
            (ready || color !== null) &&
            choices(sql, a.teamId, date, number, color);
          return {
            number,
            personId,
            ...(!confirmed && { withheld: true as const }),
            ...(sweater && { sweater }),
          };
        },
      );
    const mine = matched.find((l) => l.confirmed && l.personId === a.personId);
    if (mine) {
      session.myNumber = mine.number;
      // Only the wearer's current, explicit confirmation may order a
      // viewer's replay. Never infer a preferred kit from earlier dates.
      if (mine.ready && mine.color !== null) {
        const sweater =
          session.links?.find((l) => l.number === mine.number)?.sweater ??
          choices(sql, a.teamId, date, mine.number, mine.color);
        if (sweater?.colors.includes(mine.color)) session.myColor = mine.color;
      }
    }
    return session;
  });
  if (!a.staff) return { sessions };
  // A player can gain or change accounts without changing any displayed field.
  const roster = identities.map(({ id, name, number }) => ({
    id,
    name,
    number,
  }));
  const version = sha256Hex(
    new TextEncoder().encode(
      JSON.stringify([
        a.guildId,
        a.teamId,
        a.userId,
        a.personId,
        rows.map((r) => [r.date, r.revision, r.report]),
        links,
        sessions.map((s) => s.links),
        identities,
      ]),
    ),
  ).slice(0, 24);
  return {
    sessions,
    roster: viewerFirst(roster, (p) => p.id === a.personId),
    version,
  };
}

function change(
  sql: Sql,
  a: CoachingActor,
  date: string,
  number: number,
  person: string,
  adding: boolean,
) {
  if (adding) {
    sql.exec(
      "INSERT INTO hone_scrimmage_links(team_id,local_date,number,person_id) VALUES(?,?,?,?)",
      a.teamId,
      date,
      number,
      person,
    );
  } else {
    check(
      sql
        .exec(
          "DELETE FROM hone_scrimmage_links WHERE team_id=? AND local_date=? AND number=? AND person_id=? RETURNING number",
          a.teamId,
          date,
          number,
          person,
        )
        .toArray().length === 1,
    );
  }
  const key = JSON.stringify([date, number]);
  recordChange(sql, a, date, person, adding ? null : key, adding ? key : null);
}

function recordChange(
  sql: Sql,
  a: CoachingActor,
  date: string,
  person: string,
  before: string | null,
  after: string | null,
) {
  sql.exec(
    "UPDATE hone_scrimmages SET revision=revision+1 WHERE team_id=? AND local_date=?",
    a.teamId,
    date,
  );
  sql.exec(
    "INSERT INTO team_audit(team_id,person_id,subject,before,after,actor_id,at) VALUES (?,?,?,?,?,?,?)",
    a.teamId,
    person,
    "scrimmage-link",
    before,
    after,
    a.userId,
    a.now * 1000,
  );
}

/** Called inside the existing Workshop mutation transaction. Dates must be
 * individually selected and a link must be removed before reassignment. */
export function linkScrimmage(
  sql: Sql,
  a: CoachingActor,
  body: Record<string, unknown>,
) {
  check(a.staff && !a.readOnly && !a.review && !a.admin);
  const data = scrimmageHistory(sql, a);
  check(
    data?.roster && data.version && body.version === data.version,
    "Scrimmages changed. Open the jersey again.",
  );
  const { number, person, dates } = body;
  check(
    typeof number === "number" &&
      Number.isInteger(number) &&
      number >= 0 &&
      number <= 99,
  );
  check(
    Array.isArray(dates) &&
      dates.length > 0 &&
      dates.length <= data.sessions.length &&
      new Set(dates).size === dates.length,
  );
  check(
    person === null ||
      (typeof person === "string" && data.roster.some((p) => p.id === person)),
    "Choose a player on this team.",
  );
  if ("sweater" in body || "confirmed" in body) {
    const color = body.sweater;
    check(
      body.confirmed === true &&
        dates.length === 1 &&
        typeof person === "string",
    );
    const session = data.sessions.find((s) => s.date === dates[0]);
    const current = session?.links?.find(
      (l) => l.number === number && l.personId === person,
    );
    check(session && current?.sweater && !current.withheld);
    const { color: before, colors } = current.sweater;
    const date = session.date;
    if (color === null) {
      check(before !== undefined);
      sql.exec(
        "DELETE FROM hone_scrimmage_colors WHERE team_id=? AND local_date=? AND number=?",
        a.teamId,
        date,
        number,
      );
    } else {
      check(validColor(color) && colors.includes(color) && color !== before);
      sql.exec(
        `INSERT INTO hone_scrimmage_colors(team_id,local_date,number,color) VALUES(?,?,?,?)
        ON CONFLICT(team_id,local_date,number) DO UPDATE SET color=excluded.color`,
        a.teamId,
        date,
        number,
        color,
      );
    }
    recordChange(
      sql,
      a,
      date,
      person,
      JSON.stringify([date, number, before ?? null]),
      JSON.stringify([date, number, color]),
    );
    refreshHone(sql, a.now, a.teamId);
    return;
  }
  const selected = dates.map((date) => {
    const session = data.sessions.find((s) => s.date === date);
    check(session?.links && session.skaters.some((s) => s.number === number));
    const current = session.links.find((l) => l.number === number);
    if (person !== null) {
      check(
        !current && !session.links.some((l) => l.personId === person),
        "Remove the previous link first.",
      );
      check(
        !scrimmageConflict(sql, a.teamId, session.date, number, person),
        "Check attendance and the game’s existing jersey reports.",
      );
      return { date: session.date, owner: person };
    }
    check(current);
    return { date: session.date, owner: current.personId };
  });
  check(
    new Set(selected.map((s) => s.owner)).size === 1,
    "Select dates for the same player.",
  );
  for (const item of selected)
    change(sql, a, item.date, number, item.owner, person !== null);
  refreshHone(sql, a.now, a.teamId);
}

/** A dispute removes only this person's dated attribution. The number-only
 * chart and others' links stay intact. The caller has already checked the
 * review version or the Discord snapshot. */
export function disputeScrimmage(sql: Sql, a: CoachingActor, game: string) {
  check(!a.staff && !a.admin && !a.readOnly && a.personId);
  const session = scrimmageHistory(sql, a)?.sessions.find(
    (s) => scrimmageKey(s.date) === game,
  );
  check(session?.myNumber !== undefined);
  // A delayed result must not restore the very same disputed attribution.
  // Narrow by both the overlapping class and the matching assignment.
  sql.exec(
    `UPDATE hone_numbers SET disputed=1 WHERE person_id=? AND number=? AND job IN (
       SELECT j.id FROM hone_jobs j JOIN games g ON g.id=j.game_id AND j.team_id=g.team_id
       JOIN hone_scrimmages s ON s.team_id=? AND s.local_date=?
       WHERE ${sameSession} AND ${scrimmageJob}
    )`,
    a.personId,
    session.myNumber,
    a.teamId,
    session.date,
  );
  change(sql, a, session.date, session.myNumber, a.personId, false);
  refreshHone(sql, a.now, a.teamId);
}
