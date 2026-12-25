import { isMutationId, runMutation } from "../../core/ledger";
import { InputError } from "../../errors";
import type { Settings } from "../../settings";
import { sha256Hex } from "../../sha256";
import { iceEvents } from "../../stick-puck/film-calendar";
import { DEFAULT_TIMEZONE } from "../../zones";
import { coachingSeat } from "../gameday";
import type { Who } from "../games";
import { refreshHone } from "../hone";
import { lineupSettings } from "../smartmatch/method";
import { sendClip } from "./clip-sends";
import { premiumFactor } from "./factors";
import { saveFilmSide } from "./film-sides";
import { disputeIce } from "./ice-service";
import { linkedFixture } from "./identity";
import { applyFocus } from "./learning";
import {
  applyPractice,
  checkPracticeScope,
  prepareRallyRemoval,
  rallyHistory,
} from "./practice";
import type { PracticeChange } from "./practice-api";
import { chooseFactors, preferences } from "./preferences";
import { replayLocation } from "./replays";
import { supersedeScrimmageLinks } from "./scrimmage-conflicts";
import { disputeScrimmage, linkScrimmage } from "./scrimmages";
import { updateKits } from "./study-library";
import { type CoachingActor, honeView } from "./view";

type Sql = Pick<SqlStorage, "exec">;
export type HoneSurface = "player" | "gameday" | "team";

export function coachingAccess(
  sql: Sql,
  who: Who,
  scope: HoneSurface,
  teamId: unknown,
  admin: boolean,
) {
  if (
    typeof teamId !== "string" ||
    !sql
      .exec("SELECT 1 FROM teams WHERE id=? AND archived_at IS NULL", teamId)
      .toArray().length
  )
    throw new InputError("Team unavailable.");
  if (
    (scope === "team" && admin) ||
    (scope === "player" && who.rank(teamId)) ||
    (scope === "gameday" && coachingSeat(who, teamId))
  )
    return teamId;
  throw new InputError("Team unavailable.");
}

function settings(sql: Sql, teamId: string) {
  const { options, honePlusEnabled: plus } = lineupSettings(sql, teamId);
  const saved = preferences(sql, teamId);
  return {
    hone: options.honeEnabled,
    plus,
    revision: saved.revision,
    disabled: saved.disabled.filter((id) => plus || !premiumFactor(id)),
  };
}
export type AdminState = ReturnType<typeof settings>;

export function challenge(sql: Sql, a: CoachingActor, game: unknown) {
  if (
    !a.personId ||
    typeof game !== "string" ||
    !lineupSettings(sql, a.teamId).honePlusEnabled
  )
    throw new InputError("That review is unavailable.");
  if (game.startsWith("scrimmage-")) return disputeScrimmage(sql, a, game);
  if (game.startsWith("ice-")) {
    disputeIce(sql, a, game);
  } else {
    const rows = sql
      .exec(
        `UPDATE hone_numbers SET disputed=1 WHERE person_id=? AND job IN
    (SELECT j.id FROM hone_jobs j LEFT JOIN games g ON g.id=j.game_id WHERE j.team_id=? AND j.game_id=? AND ((j.active=1 AND j.state='complete') OR j.state IN ('reserved','running')) AND ${linkedFixture}) RETURNING number`,
        a.personId,
        a.teamId,
        game,
      )
      .toArray();
    // An imported aggregate has no track to relabel. Withdraw its contribution
    // immediately. A replacement must pass the usual reviewed-import validation.
    supersedeScrimmageLinks(sql, a.teamId, game, a.personId);
    const removed = sql
      .exec(
        `DELETE FROM game_film WHERE person_id=? AND game_id=? AND EXISTS
    (SELECT 1 FROM games WHERE game_id=games.id AND team_id=? AND archived_at IS NULL) RETURNING game_id`,
        a.personId,
        game,
        a.teamId,
      )
      .toArray();
    if (!rows.length && !removed.length)
      throw new InputError("That review is unavailable.");
  }
  sql.exec(
    "INSERT INTO team_audit(team_id,person_id,subject,actor_id,at,after) VALUES (?,?,?,?,?,?)",
    a.teamId,
    a.personId,
    "film-correction",
    a.userId,
    a.now * 1000,
    game,
  );
  refreshHone(sql, a.now, a.teamId);
}

// Swift may encode the same receipt's keys in a different order after a
// restart. Keep only a digest with the mutation, never a second private log.
function receipt(
  actor: CoachingActor,
  change: PracticeChange | undefined,
  id: string,
  revision: unknown,
) {
  if (change?.op !== "watch" && change?.op !== "forget-rally") return true;
  if (change.op === "watch" && change.result?.id !== id)
    throw new InputError("Open this watch workout again.");
  const payload = JSON.stringify(
    change.op === "watch"
      ? [actor.personId, change.result]
      : [actor.personId, revision, change],
    (_key, item: unknown) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return item;
      const record = item as Record<string, unknown>;
      return Object.fromEntries(
        Object.keys(record)
          .sort()
          .map((k) => [k, record[k]]),
      );
    },
  );
  return sha256Hex(new TextEncoder().encode(payload));
}

export function coachingPanel(
  storage: DurableObjectStorage,
  a: CoachingActor,
  body?: Record<string, unknown>,
) {
  const sql = storage.sql;
  if (body) {
    const id = body.requestId;
    if (!isMutationId(id)) throw new InputError("Refresh and try again.");
    const change =
      body.action === "practice"
        ? checkPracticeScope(a.staff, body.change)
        : undefined;
    const remove =
      change?.op === "forget-rally"
        ? prepareRallyRemoval(sql, a, body.revision, change)
        : undefined;
    const key = JSON.stringify([
      "hone",
      a.teamId,
      a.userId,
      a.admin,
      a.staff,
      id,
    ]);
    const expected = receipt(a, change, id, body.revision);
    runMutation(
      storage,
      "gameday_ops",
      key,
      () => {
        if (a.admin) {
          if (body.action !== "preferences")
            throw new InputError("Choose SmartMatch inputs.");
          chooseFactors(
            sql,
            a.teamId,
            a.userId,
            a.now,
            body.revision,
            body.disabled,
          );
          refreshHone(sql, a.now, a.teamId);
        } else if (body.action === "film-side") {
          // Only a scrimmage film this viewer can open, which takes Hone+.
          if (
            typeof body.game !== "string" ||
            !body.game.startsWith("scrimmage-") ||
            !replayLocation(sql, a, body.game, () => undefined)
          )
            throw new InputError("Choose an end.");
          saveFilmSide(sql, a, body);
        } else if (body.action === "scrimmage-link") {
          linkScrimmage(sql, a, body);
        } else if (body.action === "focus") {
          applyFocus(sql, a, honeView(sql, a), body);
        } else if (body.action === "clip-send") {
          sendClip(storage, a, body);
        } else if (body.action === "study-colors") {
          updateKits(sql, a, body);
        } else if (remove) {
          remove();
        } else if (body.action === "practice") {
          const priorities = honeView(sql, a).practice.priorities;
          applyPractice(sql, { ...a, priorities }, body.revision, body.change);
        } else if (!a.staff && body.action === "dispute") {
          if (
            typeof body.game !== "string" ||
            typeof body.version !== "string" ||
            body.version !== honeView(sql, a).reviewVersions?.[body.game]
          )
            throw new InputError("Review changed. Open it again.");
          challenge(sql, a, body.game);
        } else throw new InputError("Choose an action.");
        return expected;
      },
      (saved) => {
        if (saved !== expected)
          throw new InputError(
            remove
              ? "Your training log changed. Open it again."
              : "This workout already has a different result.",
          );
      },
    );
  }
  // Never replay another device's cached grant, roster or clip list.
  if (a.admin) return settings(sql, a.teamId);
  // Look up only this player's live picks, never copy RSVPs into footage or
  // evidence. Confirmed jerseys still work when the weekly picks expire.
  const data = honeView(
    sql,
    a,
    () =>
      new Set(
        iceEvents({ storage }, a.userId, a.now)
          .filter((e) => e.going)
          .map((e) => e.id),
      ),
  );
  // Attach history only to the signed-in Stride response, after calculating
  // coaching feedback from current sessions.
  data.timeZone =
    storage.kv.get<Settings>("settings")?.timeZone ?? DEFAULT_TIMEZONE;
  const history = rallyHistory(sql, a);
  if (history) data.practice.rallyHistory = history;
  return data;
}
