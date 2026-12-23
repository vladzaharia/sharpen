import {
  CAL_UNREADABLE,
  GAME_DAY,
  LEAGUE_UNREADABLE,
  SYNC_NOW,
  SYNC_STOPPED,
} from "../../copy";
import type { Core, Post, PostKind } from "../../core/module";
import { resolveChannel } from "../../core/slots";
import { richMessage, webUrl } from "../../discord-layout";
import { textEmoji } from "../../emojis";
import { escapeMarkdown } from "../../markdown";
import type { Message, MessageRows } from "../../protocol";
import { DEFAULT_TIMEZONE } from "../../zones";
import { seasonAlertMessage, seasonAlertPhase } from "../season";
import { quietAdjust } from "../timing";
import { activeLinks } from "./active";
import type { FeedStatus } from "./feed";
import { dashboardLink, leagueFeatures } from "./offer";
import { LINK_FAILURE_FINAL, type LinkFailure } from "./provider";
import { sourceOf } from "./sources";

const KIND = "league-alert";
const WEEK = 7 * 24 * 60 * 60 * 1000;
const OPEN_KEY = "league-alerts-open";
const RED = 0xd9534f;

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
  // The first failed page of a team: an alert left from an earlier failure is over.
  const failed = core.storage.sql
    .exec<{ n: number }>(
      "SELECT COUNT(*) AS n FROM league_jobs WHERE team_id = ? AND state = 'failed' AND kind NOT IN ('logo', 'preview', 'season-probe')",
      teamId,
    )
    .one().n;
  if (failed <= 1)
    core.storage.sql.exec(
      "UPDATE posts SET active = 0 WHERE kind = ? AND subject = ?",
      KIND,
      `failed:${teamId}`,
    );
  createAlert(core, `league:failed:${teamId}:${now}`, `failed:${teamId}`, now);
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
  label: GAME_DAY,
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

function failedMessage(core: Core, teamId: string): Message | null {
  const sql = core.storage.sql;
  const team = sql
    .exec<TeamRow>(
      "SELECT name, logo_emoji_id, logo_emoji_name FROM teams WHERE id = ? AND archived_at IS NULL",
      teamId,
    )
    .toArray()[0];
  if (!team) return null;
  if (!activeLinks(core, teamId).length)
    return richMessage(
      team.name,
      [SYNC_STOPPED],
      [{ type: 1, components: [gameDay()] }],
    );
  const failed = sql
    .exec<{ at: number }>(
      "SELECT MAX(at) AS at FROM league_sync_log WHERE team_id = ? AND outcome = 'failed' AND kind NOT IN ('logo', 'preview', 'season-probe')",
      teamId,
    )
    .one().at;
  const still = stillFailed(core, teamId);
  // A calendar that has to be replaced: Captains cannot cure it, so the control leads to the dashboard.
  if (still && calendarFailure(core, teamId))
    return richMessage(
      `${textEmoji("sync_failed")} ${escapeMarkdown(team.name)} sync failed`,
      [CAL_UNREADABLE],
      [{ type: 1, components: [dashboard(core, teamId)] }],
      [],
      RED,
    );
  const title = still
    ? `${textEmoji("sync_failed")} ${escapeMarkdown(team.name)} sync failed`
    : escapeMarkdown(team.name);
  if (!still)
    return richMessage(
      title,
      [`${textEmoji("sync")} League sync is back`],
      [{ type: 1, components: [gameDay()] }],
    );
  return richMessage(
    title,
    [failed ? `League sync failed <t:${failed}:R>` : "League sync failed"],
    [
      {
        type: 1,
        components: [
          ...(leagueFeatures(core, teamId).sync
            ? [
                {
                  type: 2 as const,
                  style: 2 as const,
                  label: SYNC_NOW,
                  custom_id: `tm:alert:${teamId}:sync`,
                },
              ]
            : []),
          gameDay(),
        ],
      },
    ],
    [],
    RED,
  );
}

function stoppedMessage(core: Core, post: Post): Message {
  const [, , provider = "", reason = "refused", at = ""] = post.id.split(":");
  return richMessage(
    `${textEmoji("sync_failed")} ${providerHost(provider)}`,
    [
      STOP_COPY[reason as StopReason] ?? STOP_COPY.refused,
      `Stopped <t:${at}:R>`,
    ],
    // One post for the whole server: the links name no team.
    [{ type: 1, components: [dashboard(core), gameDay()] }],
    [],
    RED,
  );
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
      return failedMessage(core, subject.slice(7));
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
