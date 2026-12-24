import { Temporal } from "@js-temporal/polyfill";
import { PHONE_REFUSED } from "../copy";
import { enqueueNotice } from "../core/delivery";
import { InputError } from "../errors";
import { DEFAULT_TIMEZONE } from "../zones";
import { cannotContact, hasBlocked } from "./contact";
import { phoneSetMessage } from "./dm-messages";
import { leagueRoster } from "./league/matching";
import { effectiveRank, type RankRoles } from "./ranks";

type Sql = Pick<SqlStorage, "exec">;

/** Who is acting, for the rank checks: the server's rank roles, and whether the actor manages the server (dashboard). */
export type PhoneActor = {
  roles: RankRoles;
  manager?: boolean;
  /** The actor's role when the caller already knows it (Game Day); otherwise it is read from their ranks. */
  role?: "captain" | "alternate" | "manager";
  /** The server, for the DM that tells the person; without it no DM is queued. */
  guildId?: string;
  /** The server's name, so a person in two servers knows which one saved the number. */
  guildName?: string;
};

export type PhoneRole = "self" | "captain" | "alternate" | "manager";

/** E.164 with a US default: ten digits, or eleven starting with 1, or a plus and 8 to 15 digits. Anything else is refused. */
function normalizePhone(input: string): string {
  const text = input.trim();
  const digits = text.replace(/\D/g, "");
  const plus = text.startsWith("+");
  const clean = /^[+\d\s().-]+$/.test(text);
  if (clean && plus && /^[1-9]\d{7,14}$/.test(digits)) return `+${digits}`;
  if (clean && !plus && digits.length === 10 && /^[2-9]/.test(digits))
    return `+1${digits}`;
  if (clean && !plus && digits.length === 11 && /^1[2-9]/.test(digits))
    return `+${digits}`;
  throw new InputError("Enter a valid phone number.");
}

/**
 * What a request ledger keeps in place of a number: an HMAC-SHA-256 of the request id and the
 * normalised number (an empty one for a clear), keyed from the server's secret with a fixed label,
 * so a replay can tell whether the number changed without the number being stored or guessable. An invalid number hashes as typed; the save refuses it.
 */
export async function phoneDigest(
  secret: string,
  requestId: string,
  input: string,
): Promise<string> {
  let number = input.trim();
  if (number !== "")
    try {
      number = normalizePhone(number);
    } catch {
      // The save itself refuses it.
    }
  const encoder = new TextEncoder();
  const sign = async (key: BufferSource, data: string) =>
    new Uint8Array(
      await crypto.subtle.sign(
        "HMAC",
        await crypto.subtle.importKey(
          "raw",
          key,
          { name: "HMAC", hash: "SHA-256" },
          false,
          ["sign"],
        ),
        encoder.encode(data),
      ),
    );
  const key = await sign(encoder.encode(secret), "phone digest v1");
  const bytes = await sign(key, `${requestId}:${number}`);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Teams the person is on, by role or by roster. */
function onTeams(sql: Sql, roles: RankRoles, personId: string): string[] {
  const listed = new Set(
    sql
      .exec<{ team_id: string }>(
        "SELECT p.team_id FROM team_players p JOIN teams t ON t.id = p.team_id WHERE p.person_id = ? AND t.archived_at IS NULL",
        personId,
      )
      .toArray()
      .map((row) => row.team_id),
  );
  const onRoster = leagueRoster(sql as SqlStorage);
  for (const { id } of sql
    .exec<{ id: string }>("SELECT id FROM teams WHERE archived_at IS NULL")
    .toArray())
    if (effectiveRank(sql, roles, personId, id, undefined, onRoster))
      listed.add(id);
  return [...listed];
}

/** Whether the viewer is a Captain or Alternate of a team the person is on. */
function leadsTeamOf(
  sql: Sql,
  roles: RankRoles,
  viewerId: string,
  personId: string,
) {
  const onRoster = leagueRoster(sql as SqlStorage);
  return onTeams(sql, roles, personId).some((teamId) => {
    const rank = effectiveRank(
      sql,
      roles,
      viewerId,
      teamId,
      undefined,
      onRoster,
    );
    return rank === "captain" || rank === "alternate";
  });
}

/**
 * The only way to read a number. Non-null for the player, and for a Captain or
 * Alternate of a team the player is on; null for everyone else.
 */
export function phoneFor(
  sql: Sql,
  viewerPersonId: string,
  personId: string,
  roles: RankRoles,
): string | null {
  if (
    viewerPersonId !== personId &&
    (!leadsTeamOf(sql, roles, viewerPersonId, personId) ||
      cannotContact(sql, viewerPersonId, personId))
  )
    return null;
  return (
    sql
      .exec<{ phone: string }>(
        "SELECT phone FROM person_phones WHERE person_id = ?",
        personId,
      )
      .toArray()[0]?.phone ?? null
  );
}

/** The role the actor holds toward the person: a server manager is "manager", else the highest rank on a team they share. */
function roleOf(
  sql: Sql,
  actor: PhoneActor,
  actorId: string,
  personId: string,
): Exclude<PhoneRole, "self"> {
  if (actor.role) return actor.role;
  if (actor.manager === true) return "manager";
  const onRoster = leagueRoster(sql as SqlStorage);
  const ranks = onTeams(sql, actor.roles, personId).map((teamId) =>
    effectiveRank(sql, actor.roles, actorId, teamId, undefined, onRoster),
  );
  return ranks.includes("captain") ? "captain" : "alternate";
}

/** How a number came to be held, by role only: never a name or an id. A refusal outlasts the number it cleared. */
export function phoneSource(
  sql: Sql,
  personId: string,
): { by: PhoneRole | null; at: number | null; refused: boolean } {
  const held = sql
    .exec<{ set_at: number }>(
      "SELECT set_at FROM person_phones WHERE person_id = ?",
      personId,
    )
    .toArray()[0];
  const meta = sql
    .exec<{ set_role: PhoneRole | null; refused_at: number | null }>(
      "SELECT set_role, refused_at FROM person_phone_meta WHERE person_id = ?",
      personId,
    )
    .toArray()[0];
  return {
    by: held ? (meta?.set_role ?? null) : null,
    at: held?.set_at ?? null,
    refused: meta?.refused_at != null,
  };
}

/**
 * Sets or, with null or an empty string, clears a number. The player may; so
 * may a Captain or Alternate of one of their teams, and a manager. When the
 * actor is not the player, the audit row says "set", "changed" or "cleared",
 * never the number. Blocking the player keeps this: the number is the team's.
 * Somebody the player blocked may not.
 */
export function setPhone(
  sql: Sql,
  actorPersonId: string,
  personId: string,
  input: string | null,
  now: number,
  actor: PhoneActor,
) {
  const mayWrite =
    actorPersonId === personId ||
    actor.manager === true ||
    leadsTeamOf(sql, actor.roles, actorPersonId, personId);
  if (!mayWrite || hasBlocked(sql, personId, actorPersonId))
    throw new InputError("Only the player or a Captain can set this.");
  if (input !== null && typeof input !== "string")
    throw new InputError("Enter a valid phone number.");
  const next =
    input === null || input.trim() === "" ? null : normalizePhone(input);
  const self = actorPersonId === personId;
  // Setting a number against the person's refusal is refused; clearing one never is.
  if (!self && next !== null && phoneSource(sql, personId).refused)
    throw new InputError(PHONE_REFUSED, "phone");
  const before =
    sql
      .exec<{ phone: string }>(
        "SELECT phone FROM person_phones WHERE person_id = ?",
        personId,
      )
      .toArray()[0]?.phone ?? null;
  if (self && next === null)
    sql.exec(
      `INSERT INTO person_phone_meta (person_id, refused_at) VALUES (?, ?)
       ON CONFLICT(person_id) DO UPDATE SET set_role = NULL, refused_at = excluded.refused_at, told_day = NULL`,
      personId,
      now,
    );
  if (next === before) return;
  const role = self ? "self" : roleOf(sql, actor, actorPersonId, personId);
  if (next !== null)
    sql.exec(
      `INSERT INTO person_phone_meta (person_id, set_role) VALUES (?, ?)
       ON CONFLICT(person_id) DO UPDATE SET set_role = excluded.set_role, refused_at = NULL,
         told_day = CASE WHEN excluded.set_role = 'self' THEN NULL ELSE told_day END`,
      personId,
      role,
    );
  if (next === null)
    sql.exec("DELETE FROM person_phones WHERE person_id = ?", personId);
  else
    sql.exec(
      `INSERT INTO person_phones (person_id, phone, set_by, set_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(person_id) DO UPDATE SET phone = excluded.phone, set_by = excluded.set_by, set_at = excluded.set_at`,
      personId,
      next,
      actorPersonId,
      now,
    );
  if (role === "self") return;
  if (next !== null && actor.guildId) {
    const who = sql
      .exec<{ discord_id: string }>(
        "SELECT discord_id FROM profiles WHERE person_id = ? ORDER BY discord_id LIMIT 1",
        personId,
      )
      .toArray()[0];
    // At most one DM per person per local day, however many times the number changes.
    const day = Temporal.Instant.fromEpochMilliseconds(now * 1000)
      .toZonedDateTimeISO(DEFAULT_TIMEZONE)
      .toPlainDate()
      .toString();
    const told =
      sql
        .exec<{ told_day: string | null }>(
          "SELECT told_day FROM person_phone_meta WHERE person_id = ?",
          personId,
        )
        .toArray()[0]?.told_day === day;
    if (who && !told) {
      enqueueNotice(
        { sql },
        {
          id: `phone-set:${personId}:${day}`,
          userId: who.discord_id,
          ring: "dm.answeredFor",
          startsAt: null,
          module: "team",
          message: phoneSetMessage(
            actor.guildId,
            role,
            next,
            actor.guildName,
            sql
              .exec<{ name: string }>(
                "SELECT name FROM people WHERE id = ?",
                actorPersonId,
              )
              .toArray()[0]?.name,
          ),
        },
      );
      sql.exec(
        "UPDATE person_phone_meta SET told_day = ? WHERE person_id = ?",
        day,
        personId,
      );
    }
  }
  sql.exec(
    "INSERT INTO team_audit (team_id, person_id, subject, before, after, actor_id, at) VALUES (NULL, ?, 'phone', NULL, ?, ?, ?)",
    personId,
    next === null ? "cleared" : before === null ? "set" : "changed",
    actorPersonId,
    now,
  );
}

/** Removes the number when the player leaves the server or their last team. A refusal stays: it is the person's, not the number's. */
export function forgetPhone(sql: Sql, personId: string) {
  sql.exec("DELETE FROM person_phones WHERE person_id = ?", personId);
  sql.exec(
    "UPDATE person_phone_meta SET set_role = NULL WHERE person_id = ?",
    personId,
  );
}
