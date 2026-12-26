import { CAL_UNREADABLE, LEAGUE_UNREADABLE, SYNC_STOPPED } from "../../copy";
import {
  clock,
  dayAndTime,
  gameDateTime,
  shortDay,
  weekdayOf,
} from "../../core/game-clock";
import type { Core, Post, PostKind } from "../../core/module";
import { gameRinkPath } from "../../core/rink-guides";
import { resolveChannel } from "../../core/slots";
import {
  ACTIONS,
  alert,
  name,
  press,
  rowsOfFour,
  sentence,
} from "../../discord/parts";
import { webUrl } from "../../discord-layout";
import type { Message, MessageRows } from "../../protocol";
import { DEFAULT_TIMEZONE } from "../../zones";
import { quietTimes } from "../posts";
import { seasonAlertMessage, seasonAlertPhase } from "../season";
import { quietAdjust } from "../timing";
import { activeLinks } from "./active";
import type { FeedStatus } from "./feed";
import { dashboardLink, teamOffers } from "./offer";
import { LINK_FAILURE_FINAL, type LinkFailure } from "./provider";
import { sourceOf } from "./sources";

const KIND = "league-alert";
const WEEK = 7 * 24 * 60 * 60 * 1000;
/** A source is silent after a day without an answer. */
const SILENT = 24 * 60 * 60;
const OPEN_KEY = "league-alerts-open";

/** The league site each provider reads, for the name on an alert and the League page. */
export const providerHost = (provider: string) => {
  const hosts = sourceOf(provider)?.hosts;
  return hosts && "fixed" in hosts ? (hosts.fixed[0] ?? provider) : provider;
};

type Settings = {
  timeZone?: string;
  team?: {
    state?: string;
    quietStart?: string;
    quietEnd?: string;
  };
};

/** Why fetching stopped, in the words managers read. */
export type StopReason = "refused" | "budget" | "pages";
export const STOP_COPY: Record<StopReason, string> = {
  refused: LEAGUE_UNREADABLE,
  budget: LEAGUE_UNREADABLE,
  pages: LEAGUE_UNREADABLE,
};

/** One active alert per subject, in the Alerts channel, deferred to the end of quiet hours; none without that channel. */
export function createAlert(
  core: Core,
  id: string,
  subject: string,
  now: number,
): boolean {
  const settings = core.storage.kv.get<Settings>("settings");
  const resolved = resolveChannel(core, "team.leagueAlerts");
  if (!("channelId" in resolved)) return false;
  const channel = resolved.channelId;
  const at = quietAdjust(
    now,
    undefined,
    settings?.timeZone ?? DEFAULT_TIMEZONE,
    settings?.team?.quietStart ?? "22:00",
    settings?.team?.quietEnd ?? "08:00",
  );
  const added = core.storage.sql.exec(
    `INSERT OR IGNORE INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, module, subject)
     SELECT ?, ?, ?, ?, ?, 0, 'team', ? WHERE NOT EXISTS (SELECT 1 FROM posts WHERE kind = ? AND subject = ? AND active = 1)`,
    id,
    KIND,
    channel,
    now * 1000 + WEEK,
    at * 1000,
    subject,
    KIND,
    subject,
  );
  return added.rowsWritten > 0;
}

/** A team's page failed for good: one alert while it stays failed. Called inside the job's transaction. */
export function raiseSyncFailed(
  core: Core,
  teamId: string | null,
  now: number,
) {
  if (!teamId) return;
  // An alert from a silence the source has since ended is over.
  core.storage.sql.exec(
    `UPDATE posts SET active = 0 WHERE kind = ?1 AND subject = ?2 AND EXISTS (SELECT 1 FROM league_sync_log
       WHERE team_id = ?3 AND outcome = 'applied' AND at >= CAST(substr(posts.id, length(?4) + 1) AS INTEGER))`,
    KIND,
    `failed:${teamId}`,
    teamId,
    `league:failed:${teamId}:`,
  );
  // A calendar that needs a new link is told at once; silence after a day.
  createAlert(
    core,
    `league:failed:${teamId}:${now}`,
    `failed:${teamId}`,
    calendarFailure(core, teamId) ? now : now + SILENT,
  );
}

/** Raises an alert when fetching newly stops and clears the memory when it resumes, so a stop is told once. */
export function syncStoppedAlerts(
  core: Core,
  provider: string,
  status: FeedStatus,
  now: number,
) {
  const now_: StopReason[] = [];
  if (status.hold?.reason === "refused") now_.push("refused");
  if (status.paused) now_.push("budget");
  if (status.disallowed.length) now_.push("pages");
  // Each provider keeps its own set, so one provider's call never clears another's.
  const openKey = `${OPEN_KEY}:${provider}`;
  const open = new Set(core.storage.kv.get<string[]>(openKey) ?? []);
  const next = new Set<string>();
  for (const reason of now_) {
    const key = `${provider}:${reason}`;
    next.add(key);
    if (!open.has(key))
      createAlert(core, `league:stopped:${key}:${now}`, `stopped:${key}`, now);
  }
  if (next.size !== open.size || [...next].some((key) => !open.has(key)))
    core.storage.kv.put(openKey, [...next]);
}

/**
 * A team stopped syncing: its failed-sync alert is over, and so is the stopped alert of each source no team uses any
 * more. A posted failed alert is edited once to say the sync stopped; one not posted yet is dropped.
 */
export function resolveSyncAlerts(
  core: Core,
  teamId: string,
  idleProviders: readonly string[],
) {
  core.storage.sql.exec(
    "UPDATE posts SET revision = revision + 1, active = CASE WHEN message_id IS NULL THEN 0 ELSE active END WHERE kind = ? AND subject = ? AND active = 1",
    KIND,
    `failed:${teamId}`,
  );
  for (const provider of idleProviders) {
    core.storage.sql.exec(
      "UPDATE posts SET active = 0 WHERE kind = ? AND subject LIKE ?",
      KIND,
      `stopped:${provider}:%`,
    );
    core.storage.kv.delete(`${OPEN_KEY}:${provider}`);
  }
}

type TeamRow = {
  name: string;
  logo_emoji_id: string | null;
  logo_emoji_name: string | null;
};

/** The link a team's alert carries: Captains and Alternates read it, so it leads to Game Day. */
const gameDay = () => ({
  type: 2 as const,
  style: 5 as const,
  label: ACTIONS.rally[0],
  url: webUrl("/apps/gameday"),
});

/** The link to the dashboard page that has what the alert is about: League where the team's source offers it. */
const dashboard = (
  core: Core,
  teamId?: string,
): MessageRows[number]["components"][number] => ({
  type: 2,
  style: 5,
  ...dashboardLink(core, teamId),
});

/** A team's sync is still failed until a response has been applied after the last failure: Sync Now makes the jobs due again, which is not yet a recovery. */
function stillFailed(core: Core, teamId: string): boolean {
  const sql = core.storage.sql;
  if (
    sql
      .exec(
        "SELECT 1 FROM league_jobs WHERE team_id = ? AND state = 'failed' AND kind NOT IN ('logo', 'preview', 'season-probe') LIMIT 1",
        teamId,
      )
      .toArray().length
  )
    return true;
  const failed = sql
    .exec<{ at: number | null }>(
      "SELECT MAX(at) AS at FROM league_sync_log WHERE team_id = ? AND outcome = 'failed' AND kind NOT IN ('logo', 'preview', 'season-probe')",
      teamId,
    )
    .one().at;
  if (failed === null) return false;
  return (
    sql
      .exec(
        "SELECT 1 FROM league_sync_log WHERE team_id = ? AND outcome = 'applied' AND kind NOT IN ('logo', 'preview', 'season-probe') AND at >= ? LIMIT 1",
        teamId,
        failed,
      )
      .toArray().length === 0
  );
}

/** Why a team's calendar link cannot be read, when only a new link cures it; null otherwise. */
function calendarFailure(core: Core, teamId: string): LinkFailure | null {
  const stored = core.storage.sql
    .exec<{ link_json: string | null }>(
      "SELECT link_json FROM team_league_sources WHERE team_id = ? AND secret IS NOT NULL",
      teamId,
    )
    .toArray()[0]?.link_json;
  if (!stored) return null;
  const failure = (JSON.parse(stored) as { failure?: LinkFailure }).failure;
  return failure && LINK_FAILURE_FINAL.includes(failure) ? failure : null;
}

/** Since when the source has not answered this team, and whether anything did after. */
function silentSince(core: Core, teamId: string, raised: number) {
  return (
    core.storage.sql
      .exec<{ at: number | null }>(
        `SELECT MIN(at) AS at FROM league_sync_log WHERE team_id = ?1 AND outcome = 'failed' AND kind NOT IN ('logo', 'preview', 'season-probe')
           AND at > COALESCE((SELECT MAX(at) FROM league_sync_log WHERE team_id = ?1 AND outcome = 'applied' AND kind NOT IN ('logo', 'preview', 'season-probe') AND at < ?2), 0)`,
        teamId,
        raised,
      )
      .one().at ?? raised
  );
}

/** "Harbor League has not answered since Tue 6:00 AM", edited in place once it answers. */
function silentMessage(core: Core, team: string, teamId: string, post: Post) {
  const sql = core.storage.sql;
  const raised = Number(post.id.split(":")[3]);
  const since = silentSince(core, teamId, raised);
  const zone =
    core.storage.kv.get<Settings>("settings")?.timeZone ?? DEFAULT_TIMEZONE;
  const source = teamOffers(core, teamId).get(teamId)?.name ?? "The league";
  // With one team there is nobody to tell it from.
  const many =
    sql
      .exec<{ n: number }>(
        "SELECT COUNT(*) AS n FROM teams WHERE archived_at IS NULL",
      )
      .one().n > 1;
  const titled = (words: string) => (many ? `${name(team)}: ${words}` : words);
  if (stillFailed(core, teamId))
    return alert({
      say: titled(
        `${source} has not answered since ${weekdayOf(gameDateTime(since, zone))} ${clock(since, zone)}`,
      ),
      facts: [
        [
          "sync_failed",
          `From ${weekdayOf(gameDateTime(since, zone))}`,
          "standings and next week's times",
        ],
        ["answer_in", "Not touched", "answers, lines and subs"],
      ],
      buttons: [press("dashboard", dashboardLink(core, teamId).url)],
    });
  // Back before anybody was told: there is nothing to take back.
  if (!post.message_id) return null;
  const moved = sql
    .exec<{ id: string; starts_at: number }>(
      "SELECT id, starts_at FROM games WHERE team_id = ? AND moved_at >= ? AND archived_at IS NULL AND status = 'scheduled' ORDER BY starts_at",
      teamId,
      since,
    )
    .toArray();
  const [game] = moved;
  const day = game && shortDay(game.starts_at, zone);
  return sentence({
    mark: "complete",
    say: titled(
      `${source} is back${
        game && moved.length === 1
          ? `. ${day} now starts at ${clock(game.starts_at, zone)}`
          : game
            ? `. ${moved.length} games have a new time`
            : ""
      }`,
    ),
    note:
      moved.length === 1
        ? "Nothing else changed while it was away"
        : game
          ? undefined
          : "Nothing changed while it was away",
    buttons: [
      game
        ? press("open", webUrl(gameRinkPath(game.id)), {
            label: `Open ${day}`,
          })
        : press("dashboard", dashboardLink(core, teamId).url),
    ],
  });
}

function failedMessage(core: Core, teamId: string, post: Post): Message | null {
  const sql = core.storage.sql;
  const team = sql
    .exec<TeamRow>(
      "SELECT name, logo_emoji_id, logo_emoji_name FROM teams WHERE id = ? AND archived_at IS NULL",
      teamId,
    )
    .toArray()[0];
  if (!team) return null;
  if (!activeLinks(core, teamId).length)
    return sentence({
      say: `${name(team.name)}: ${SYNC_STOPPED}`,
      more: rowsOfFour([{ type: 1, components: [gameDay()] }]),
    });
  // A calendar that has to be replaced: Captains cannot cure it, so the control leads to the dashboard.
  if (stillFailed(core, teamId) && calendarFailure(core, teamId))
    return sentence({
      mark: "sync_failed",
      say: `${name(team.name)} sync failed`,
      note: CAL_UNREADABLE,
      more: rowsOfFour([{ type: 1, components: [dashboard(core, teamId)] }]),
    });
  return silentMessage(core, team.name, teamId, post);
}

function stoppedMessage(core: Core, post: Post): Message {
  const [, , provider = "", reason = "refused", at = ""] = post.id.split(":");
  return sentence({
    mark: "sync_failed",
    say: `No new games from ${providerHost(provider)}`,
    note: [
      STOP_COPY[reason as StopReason] ?? STOP_COPY.refused,
      `Since ${dayAndTime(Number(at), Math.floor(Date.now() / 1000), quietTimes(core)?.timeZone)}`,
    ].join("\n"),
    // One post for the whole server: the links name no team.
    more: rowsOfFour([{ type: 1, components: [dashboard(core), gameDay()] }]),
  });
}

const subjectOf = (core: Core, post: Post) =>
  core.storage.sql
    .exec<{ subject: string | null }>(
      "SELECT subject FROM posts WHERE id = ?",
      post.id,
    )
    .toArray()[0]?.subject ?? "";

/** The alert for a failed sync or for fetching that stopped (design 8.3); a failed one is edited in place when the sync works again, never reposted. */
export const leagueAlert: PostKind = {
  ring: "league.alert",
  render(core, post) {
    const subject = subjectOf(core, post);
    if (subject.startsWith("failed:"))
      return failedMessage(core, subject.slice(7), post);
    if (subject.startsWith("season:")) return seasonAlertMessage(core, subject);
    return stoppedMessage(core, post);
  },
  phase(core, post) {
    const subject = subjectOf(core, post);
    if (subject.startsWith("season:")) return seasonAlertPhase(core, subject);
    if (!subject.startsWith("failed:")) return "stopped";
    if (!activeLinks(core, subject.slice(7)).length) return "source-stopped";
    return stillFailed(core, subject.slice(7)) ? "failed" : "recovered";
  },
  edges: () => [],
  mentions: () => ({ parse: [] }),
  repost: () => false,
};
