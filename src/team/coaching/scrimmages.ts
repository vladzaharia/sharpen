import { InputError } from "../../errors";
import { namesOf } from "../../people/facts";
import { sha256Hex } from "../../sha256";
import { refreshHone } from "../hone";
import { teamMembership } from "../league/matching";
import { scrimmageSource } from "../scrimmage-source";
import { lineupSettings } from "../smartmatch/method";
import { viewerFirst } from "../viewer-first";
import { chartColors } from "./chart-colors";
import { checkForgotten } from "./forgotten";
import { type Observations, positionEnd } from "./observations";
import { onSheet } from "./replay-motion";
import { validColor } from "./replay-print";
import {
  sameSession,
  scrimmageConflict,
  scrimmageJob,
} from "./scrimmage-conflicts";
import { rosterSuggestion } from "./scrimmage-roster";
import { sweaterAgrees } from "./scrimmage-sweaters";
import {
  type Scrimmage,
  type ScrimmageHistory,
  type ScrimmageReport,
  scrimmageKey,
} from "./scrimmage-types";
import { type SkatingRead, shiftWindow } from "./study-skating";
import { teamNumbers } from "./team-numbers";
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
  const number = teamNumbers(sql, team);
  const called = namesOf(sql, ids);
  return sql
    .exec<{
      id: string;
      number: string;
      account: string | null;
    }>(
      `SELECT p.id,coalesce(p.number,'') number,f.discord_id account FROM people p
       LEFT JOIN profiles f ON f.person_id=p.id LEFT JOIN members m ON m.id=f.discord_id
       WHERE p.merged_into IS NULL AND m.left_at IS NULL
         AND p.id IN (SELECT value FROM json_each(?))
       ORDER BY p.id`,
      JSON.stringify(ids),
    )
    .toArray()
    .map((p) => ({
      ...p,
      name: called.get(p.id) ?? "Player",
      number: number(p.id, p.number),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// Resolve candidate colors in one read for the current audience. Keep an
// explicit prior color removable even after the recording is taken down.
const colors = `SELECT json_group_array(DISTINCT kit.value->>'$.color')
  FROM json_each(CASE WHEN st.status='ready' AND json_valid(st.motion) THEN st.motion END, '$.jerseys') kit
  WHERE CASE WHEN kit.type='object' THEN
    json_type(kit.value,'$.number')='integer' AND kit.value->>'$.number'=l.number
    AND json_type(kit.value,'$.seconds') IN ('integer','real') AND kit.value->>'$.seconds'>0
    AND ${sweaterAgrees("l", "(kit.value->>'$.color')")} END`;

/** Operator-imported, jersey-only video facts. The roster and the names
 * behind assignments belong exclusively to the current captain/alternate view. */
export function scrimmageHistory(
  sql: Sql,
  a: CoachingActor,
  snapshots?: Map<string, unknown[]>,
): ScrimmageHistory | undefined {
  if (a.admin || a.review || !lineupSettings(sql, a.teamId).honePlusEnabled)
    return;
  const rows = sql
    .exec<{
      date: string;
      report: string;
      revision: number;
      jerseys: string | null;
      routes: string | null;
      observations: string | null;
      plays: number | null;
      highlights: number | null;
    }>(
      `SELECT s.local_date date, s.report, s.revision,
        CASE WHEN json_valid(d.motion) THEN d.motion->'$.jerseys' END jerseys,
        CASE WHEN json_valid(d.motion) THEN d.motion->'$.routes' END routes,
        CASE WHEN json_valid(d.lessons) THEN d.lessons->'$.observations' END observations,
        CASE WHEN json_valid(d.lessons) THEN json_array_length(d.lessons,'$.plays') END plays,
        CASE WHEN json_valid(d.lessons) THEN json_array_length(d.lessons,'$.highlights') END highlights
      FROM hone_scrimmages s
      LEFT JOIN hone_studies d ON d.team_id=s.team_id AND d.source='scrimmage-'||s.local_date
        AND d.status='ready'
      WHERE s.team_id=? AND json_extract(s.report,'$.endsAt')<=?
      ORDER BY s.local_date DESC`,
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
      automatic: number;
      hidden: number;
      available: string;
      color: number | null;
      ready: number;
    }>(
      `SELECT l.local_date date,l.number,l.person_id personId,l.automatic,l.hidden,(${rows.some((row) => row.jerseys) ? colors : "'[]'"}) available,f.person_id IS NOT NULL confirmed,
          c.color,st.id AS study,st.revision AS studyRevision,st.status IS 'ready' AS ready
       FROM scrimmage_assignments l LEFT JOIN confirmed_scrimmage_film f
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
      ...(rink === scrimmageSource.rink && { venue: scrimmageSource.venue }),
      opponent,
      offensive,
      goals,
      skaters: skaters
        .filter(
          (s) =>
            s?.role === "skater" &&
            Number.isInteger(s.number) &&
            s.number >= 0 &&
            s.number <= 99 &&
            skaters.filter((other) => other?.number === s.number).length === 1,
        )
        .map((s) => ({ ...s, url: "" })),
    };
    if (row.plays !== null && row.highlights !== null)
      session.study = { plays: row.plays, highlights: row.highlights };
    const matched = links.filter((l) => l.date === date);
    const readings: SkatingRead[] | null = row.routes
      ? JSON.parse(row.routes)
      : null;
    const observed: Observations | undefined = row.observations
      ? JSON.parse(row.observations)
      : undefined;
    if (observed?.team.length) session.observations = observed.team;
    const window =
      (Array.isArray(readings) && readings.length) || observed?.positions.length
        ? shiftWindow(session.skaters)
        : undefined;
    const measured =
      row.jerseys &&
      matched.some((l) => l.automatic && l.confirmed && !l.hidden)
        ? chartColors(
            { ...session, skaters },
            { jerseys: JSON.parse(row.jerseys) },
          )
        : undefined;
    const choices = matched.map(
      ({
        number,
        personId,
        confirmed,
        color,
        ready,
        automatic,
        hidden,
        available,
      }) => {
        const options = (JSON.parse(available) as unknown[])
          .filter(validColor)
          .sort((a, b) => a - b);
        const proposed =
          automatic && !hidden ? measured?.get(number) : undefined;
        const selected =
          color ??
          (proposed !== undefined && options.includes(proposed)
            ? proposed
            : undefined);
        if (confirmed && personId === a.personId) {
          session.myNumber = number;
          if (ready && selected !== undefined && options.includes(selected))
            session.myColor = selected;
          // Include older dates outside the recap list. A sweater correction,
          // relink or chart replacement invalidates a pending player dispute.
          if (!a.staff)
            snapshots?.set(scrimmageKey(date), [
              row.revision,
              automatic,
              number,
              session.myColor,
              startsAt,
              endsAt,
              session.skaters.find((s) => s.number === number),
            ]);
        }
        const editable =
          a.staff &&
          confirmed &&
          !a.readOnly &&
          eligible.has(personId) &&
          (options.length || selected !== undefined);
        if (
          confirmed &&
          ready &&
          !hidden &&
          validColor(selected) &&
          window &&
          options.includes(selected) &&
          (a.staff ? eligible.has(personId) : personId === a.personId)
        ) {
          // Never hand the client a teammate’s private observations to filter.
          // A corrected shift or jersey immediately changes the projection.
          for (const p of observed?.positions ?? []) {
            if (p.number !== number || p.color !== selected) continue;
            const end = positionEnd(p);
            const shift = window(
              number,
              Math.round(p.at * 1e6),
              Math.round(end * 1e6),
            );
            if (!shift || end >= endsAt - startsAt) continue;
            session.positions ??= [];
            session.positions.push({ ...p, end, shift });
          }
          for (const r of readings ?? [])
            if (
              r?.number === number &&
              r.color === selected &&
              Number.isSafeInteger(r.shift) &&
              r.shift > 0 &&
              ["inside", "wide", "through"].includes(r.move) &&
              Number.isFinite(r.at) &&
              r.at >= 0 &&
              Number.isFinite(r.end) &&
              r.end > r.at &&
              r.end < endsAt - startsAt &&
              Array.isArray(r.line) &&
              r.line.length >= 2 &&
              r.line.length <= 101 &&
              r.line.every(
                (p) =>
                  Array.isArray(p) && p.length === 2 && onSheet(p[0], p[1]),
              ) &&
              window(
                number,
                Math.round(r.at * 1e6),
                Math.round(r.end * 1e6),
              ) === r.shift
            ) {
              session.routes ??= [];
              const { number, color, shift, move, at, end, line } = r;
              session.routes.push({
                number,
                color,
                shift,
                move,
                at,
                end,
                line,
              });
            }
        }
        return {
          number,
          personId,
          ...(automatic && { automatic: true as const }),
          ...(!confirmed && { withheld: true as const }),
          ...(editable && {
            sweater: {
              colors: options,
              ...(selected !== undefined && { color: selected }),
            },
          }),
        };
      },
    );
    if (a.staff) session.links = choices;
    return session;
  });
  if (!a.staff)
    return {
      sessions,
      ...(!a.readOnly &&
        a.personId &&
        rosterSuggestion(sql, a.teamId, a.personId) && {
          reviewRoster: true as const,
        }),
    };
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
    const binding = [a.teamId, date, number, person] as const;
    const manual = sql
      .exec(
        "DELETE FROM hone_scrimmage_links WHERE team_id=? AND local_date=? AND number=? AND person_id=? RETURNING number",
        ...binding,
      )
      .toArray().length;
    // Deleting a dated roster slot persists a correction. A fresh roster
    // sync or relaunch cannot reapply a number the viewer just disputed.
    check(
      manual ||
        sql.exec(
          `DELETE FROM hone_scrimmage_roster
      WHERE team_id=?1 AND local_date=?2 AND number=?3 AND EXISTS (
        SELECT 1 FROM scrimmage_assignments WHERE team_id=?1 AND local_date=?2
          AND number=?3 AND person_id=?4 AND automatic=1)`,
          ...binding,
        ).rowsWritten,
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
  let data = scrimmageHistory(sql, a);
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
  // A Captain's word always wins: what film linked by itself and says otherwise goes.
  for (const date of dates)
    sql.exec(
      `DELETE FROM hone_numbers WHERE sheet=1 AND (number=?3 OR person_id=?4)
        AND NOT (person_id IS ?4 AND number=?3 AND (?5 IS NULL OR color=?5))
        AND job IN (SELECT j.id FROM hone_scrimmages s JOIN games g ON ${sameSession}
          JOIN hone_jobs j ON ${scrimmageJob} WHERE s.team_id=?1 AND s.local_date=?2)`,
      a.teamId,
      date,
      number,
      person,
      typeof body.sweater === "number" ? body.sweater : null,
    );
  // Read again: what gave way may have hidden a chart entry.
  data = scrimmageHistory(sql, a);
  check(data?.roster);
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
      if (current.automatic) {
        sql.exec(
          "UPDATE hone_scrimmage_roster SET hidden=1 WHERE team_id=? AND local_date=? AND number=?",
          a.teamId,
          date,
          number,
        );
      } else {
        sql.exec(
          "DELETE FROM hone_scrimmage_colors WHERE team_id=? AND local_date=? AND number=?",
          a.teamId,
          date,
          number,
        );
      }
    } else {
      check(
        validColor(color) &&
          colors.includes(color) &&
          (current.automatic || color !== before),
      );
      if (current.automatic) {
        // Only a deliberate staff confirmation promotes a roster match to
        // a manual assignment with draft pairing weight.
        sql.exec(
          "INSERT INTO hone_scrimmage_links(team_id,local_date,number,person_id) VALUES(?,?,?,?)",
          a.teamId,
          date,
          number,
          person,
        );
      }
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
      checkForgotten(sql, a.userId, [{ personId: person, number }]);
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
