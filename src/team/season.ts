import { editionWords } from "../copy";
import type { Access } from "../core/access";
import { dayLabel } from "../core/game-clock";
import type { Core } from "../core/module";
import { teamLogoPath } from "../core/team-logos";
import { cut, rowsOfFour, sentence } from "../discord/parts";
import { webUrl } from "../discord-layout";
import { textEmoji } from "../emojis";
import { InputError } from "../errors";
import { escapeMarkdown } from "../markdown";
import type { Message } from "../protocol";
import { serverDefault } from "./defaults";
import { recountAll } from "./discipline";
import { createAlert } from "./league/alerts";
import { forgetDivisionSeason } from "./league/division-rows";
import { legacyLeagueRefs, sourceOf } from "./league/sources";
import { expireWarnings } from "./penalties";
import { seasonLinksFull } from "./players";
import { playoffAlerts, playoffView } from "./playoff";
import { quietTimes } from "./posts";
import { BOOK_REGISTRY } from "./rules/books/books";
import { selectedBooks } from "./rules/books/team";
import { seasonKey, seasonName, seasonPath } from "./season-label";
import { changeSeason, isSeasonChange, seasonImpact } from "./season-removal";

export { seasonName };

type Sql = Pick<SqlStorage, "exec">;
type Payload = Record<string, unknown>;

export type SeasonRow = {
  provider: string;
  league_ref: string;
  season_ref: string;
  name: string;
  source_name: string;
  removed_at: number | null;
  restored_at: number | null;
  removal_version: number;
  state: "discovered" | "imported" | "archived";
  started_at: number | null;
  started_by: string | null;
  first_game_at: number | null;
  last_game_at: number | null;
  discovered_at: number;
  archived_at: number | null;
};

/** The actor recorded when a season starts by itself. */
export const AUTO = "auto";
const DAY = 24 * 60 * 60;
/** A season archives this long after its last game, unless a later season started first. */
const ARCHIVE_AFTER = 14 * DAY;
const SEASON_COLUMNS =
  "provider, league_ref, season_ref, name, source_name, removed_at, restored_at, removal_version, state, started_at, started_by, first_game_at, last_game_at, discovered_at, archived_at";
const decidedKey = (row: SeasonRow) =>
  `season-decided:${row.provider}:${row.league_ref}:${row.season_ref}`;
const alertId = (row: SeasonRow) => `league:season:${seasonKey(row)}`;
const subjectOf = (row: SeasonRow) =>
  `season:${row.provider}:${row.league_ref}:${row.season_ref}`;
const number = (ref: string) => (/^\d+$/.test(ref) ? Number(ref) : null);

const seasons = (sql: Sql, where = "1", ...args: (string | number)[]) =>
  sql
    .exec<SeasonRow>(
      `SELECT ${SEASON_COLUMNS} FROM league_seasons WHERE removed_at IS NULL AND (${where}) ORDER BY provider, league_ref, CAST(season_ref AS INTEGER), season_ref`,
      ...args,
    )
    .toArray();

/** Old bare links work only if a reference has always identified a single season, including deleted rows. */
export function findSeason(
  sql: Sql,
  ref: string,
  includeRemoved = false,
): SeasonRow | null {
  const rows = sql
    .exec<SeasonRow>(
      `SELECT ${SEASON_COLUMNS} FROM league_seasons WHERE ${ref.includes(":") ? "provider || ':' || league_ref || ':' || season_ref" : "season_ref"} = ? LIMIT 2`,
      ref,
    )
    .toArray();
  if (rows.length > 1) throw new InputError("Choose a season.");
  const row = rows[0];
  return row && (includeRemoved || row.removed_at === null) ? row : null;
}

const sameLeague = (a: SeasonRow, b: SeasonRow) =>
  a.provider === b.provider && a.league_ref === b.league_ref;

/** The latest started season before this one in its league. */
function previousOf(sql: Sql, row: SeasonRow): SeasonRow | null {
  const ref = number(row.season_ref);
  if (ref === null) return null;
  return (
    seasons(
      sql,
      "provider = ? AND league_ref = ? AND started_at IS NOT NULL AND CAST(season_ref AS INTEGER) < ?",
      row.provider,
      row.league_ref,
      ref,
    ).at(-1) ?? null
  );
}

/** A season after one that already started, and not started itself: the one a manager sets up next. */
function isNew(sql: Sql, row: SeasonRow): boolean {
  return (
    row.started_at === null &&
    row.state !== "archived" &&
    row.first_game_at !== null &&
    previousOf(sql, row) !== null
  );
}

type Link = { team_id: string; league_team_ref: string };
const linksOf = (sql: Sql, row: SeasonRow) =>
  sql
    .exec<Link>(
      "SELECT team_id, league_team_ref FROM team_league_links l WHERE provider = ? AND league_ref = ? AND season_ref = ? AND conflict IS NULL AND EXISTS (SELECT 1 FROM teams t WHERE t.id = l.team_id AND t.archived_at IS NULL)",
      row.provider,
      row.league_ref,
      row.season_ref,
    )
    .toArray();
const inSeason = (sql: Sql, row: SeasonRow, teamRef: string) =>
  sql
    .exec<{ name: string }>(
      "SELECT name FROM league_teams WHERE provider = ? AND league_ref = ? AND season_ref = ? AND league_team_ref = ?",
      row.provider,
      row.league_ref,
      row.season_ref,
      teamRef,
    )
    .toArray()[0]?.name ?? null;

function audit(
  sql: Sql,
  row: SeasonRow,
  before: unknown,
  after: unknown,
  actorId: string,
  now: number,
) {
  sql.exec(
    "INSERT INTO team_audit (subject, before, after, actor_id, at) VALUES (?, ?, ?, ?, ?)",
    `season:${row.provider}:${row.league_ref}:${row.season_ref}`,
    JSON.stringify(before),
    JSON.stringify(after),
    actorId,
    now,
  );
}

/** Links each team of the previous season to the same league team in this one; returns how many it linked. */
function linkSameTeams(
  sql: Sql,
  row: SeasonRow,
  previous: SeasonRow,
  actorId: string,
  now: number,
): number {
  let linked = 0;
  const taken = new Set(linksOf(sql, row).map((link) => link.team_id));
  for (const link of linksOf(sql, previous)) {
    if (
      taken.has(link.team_id) ||
      !inSeason(sql, row, link.league_team_ref) ||
      seasonLinksFull(
        sql,
        link.team_id,
        row.provider,
        row.league_ref,
        row.season_ref,
      )
    )
      continue;
    // `rowsWritten` counts index rows too: one link is one team.
    linked += sql.exec(
      "INSERT OR IGNORE INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      link.team_id,
      row.provider,
      row.league_ref,
      row.season_ref,
      link.league_team_ref,
      actorId,
      now,
    ).rowsWritten
      ? 1
      : 0;
  }
  return linked;
}

/** Sets `started_at` once; a second press, or a second manager, changes nothing. True when this call started it. */
function start(sql: Sql, row: SeasonRow, actorId: string, now: number) {
  const started =
    sql.exec(
      "UPDATE league_seasons SET started_at = ?, started_by = ? WHERE provider = ? AND league_ref = ? AND season_ref = ? AND started_at IS NULL AND removed_at IS NULL AND state != 'archived'",
      now,
      actorId,
      row.provider,
      row.league_ref,
      row.season_ref,
    ).rowsWritten > 0;
  if (!started) return false;
  audit(sql, row, null, { started_at: now }, actorId, now);
  // The season's alert is edited to say it started, and retires a day later (8.3).
  sql.exec(
    "UPDATE posts SET expires_at = ? WHERE subject = ? AND kind = 'league-alert' AND active = 1",
    (now + DAY) * 1000,
    subjectOf(row),
  );
  return true;
}

/** True when every team of the previous season is in this one under the same league team id, and nothing is linked by hand yet. */
function carriesOver(sql: Sql, row: SeasonRow, previous: SeasonRow) {
  const before = linksOf(sql, previous);
  return (
    before.length > 0 &&
    linksOf(sql, row).length === 0 &&
    before.every((link) => inSeason(sql, row, link.league_team_ref) !== null)
  );
}

/** Whether automatic rollover may run in this league: a season there was started by hand before. */
const startedByHand = (sql: Sql, row: SeasonRow) =>
  sql
    .exec(
      "SELECT 1 FROM league_seasons WHERE removed_at IS NULL AND provider = ? AND league_ref = ? AND started_at IS NOT NULL AND started_by IS NOT ?",
      row.provider,
      row.league_ref,
      AUTO,
    )
    .toArray().length > 0;

/**
 * Decides a found season once, after this league's probes settle: it starts by
 * itself only when Start automatically is on, a season was started by hand,
 * it is the only new season, and every team carries over with the same league
 * team id (7.2 step 7). Otherwise one alert asks a manager.
 */
function decide(core: Core, now: number) {
  const sql = core.storage.sql;
  const auto =
    core.storage.kv.get<{ team?: { autoRollover?: boolean } }>("settings")?.team
      ?.autoRollover === true;
  const found = seasons(sql).filter((row) => isNew(sql, row));
  for (const row of found) {
    if (
      core.storage.kv.get(decidedKey(row)) ||
      legacyLeagueRefs(row.provider, row.league_ref).some((ref) =>
        core.storage.kv.get(decidedKey({ ...row, league_ref: ref })),
      )
    )
      continue;
    const probing = sql
      .exec<{ payload: string }>(
        "SELECT payload FROM league_jobs WHERE kind = 'season-probe' AND state IN ('due','waiting') AND due_at <= ?",
        now,
      )
      .toArray()
      .some((job) => {
        const payload = JSON.parse(job.payload) as {
          provider?: string;
          leagueRef?: string;
        };
        return (
          payload.provider === row.provider &&
          payload.leagueRef === row.league_ref
        );
      });
    if (probing) continue;
    const previous = previousOf(sql, row);
    const only = found.filter((other) => sameLeague(other, row)).length === 1;
    core.storage.transactionSync(() => {
      createAlert(core, alertId(row), subjectOf(row), now);
      if (
        auto &&
        only &&
        previous &&
        startedByHand(sql, row) &&
        carriesOver(sql, row, previous)
      ) {
        linkSameTeams(sql, row, previous, AUTO, now);
        start(sql, row, AUTO, now);
      }
      core.storage.kv.put(decidedKey(row), now);
    });
  }
}

/** Archives a season after its last game: 14 days later, or once a later season has started (7.2 step 8). */
function archive(core: Core, now: number) {
  const sql = core.storage.sql;
  for (const row of seasons(sql, "state != 'archived'")) {
    const span = sql
      .exec<{ last: number | null }>(
        "SELECT MAX(ends_at) AS last FROM games WHERE provider = ? AND league_ref = ? AND season_ref = ?",
        row.provider,
        row.league_ref,
        row.season_ref,
      )
      .one();
    if (span.last === null || span.last > now) continue;
    const ref = number(row.season_ref);
    const successor =
      ref !== null &&
      sql
        .exec(
          "SELECT 1 FROM league_seasons WHERE removed_at IS NULL AND provider = ? AND league_ref = ? AND started_at IS NOT NULL AND CAST(season_ref AS INTEGER) > ?",
          row.provider,
          row.league_ref,
          ref,
        )
        .toArray().length > 0;
    if (now < span.last + ARCHIVE_AFTER && !successor) continue;
    core.storage.transactionSync(() => {
      const games = sql
        .exec<{ id: string }>(
          "SELECT id FROM games WHERE provider = ? AND league_ref = ? AND season_ref = ? AND archived_at IS NULL",
          row.provider,
          row.league_ref,
          row.season_ref,
        )
        .toArray();
      for (const game of games) {
        sql.exec("UPDATE games SET archived_at = ? WHERE id = ?", now, game.id);
        // Nothing unposted goes out for it, and none of its league jobs is sent.
        sql.exec(
          "UPDATE posts SET active = 0 WHERE active = 1 AND message_id IS NULL AND substr(id, 1, length(?1)) = ?1",
          `game:${game.id}:`,
        );
        sql.exec(
          "DELETE FROM league_jobs WHERE state = 'due' AND (substr(id, 1, length(?1)) = ?1 OR (substr(id, 1, 15) = 'schedule-check:' AND instr(id, ?2) > 0) OR id = ?3)",
          `results:${game.id}:`,
          `:pre:${game.id}:`,
          `preview:${game.id}`,
        );
      }
      sql.exec(
        "UPDATE league_seasons SET state = 'archived', archived_at = ? WHERE provider = ? AND league_ref = ? AND season_ref = ?",
        now,
        row.provider,
        row.league_ref,
        row.season_ref,
      );
      forgetDivisionSeason(sql, row);
      // A suspension still owing carries to the next season's games (design 18.6 rule 8).
      recountAll(sql, now);
      audit(sql, row, row.state, "archived", AUTO, now);
    });
  }
}

/** The team tick's season work: decide found seasons, then archive finished ones. */
export function seasonTick(core: Core, now = Math.floor(Date.now() / 1000)) {
  decide(core, now);
  archive(core, now);
  core.storage.transactionSync(() => expireWarnings(core.storage.sql, now));
  core.storage.transactionSync(() => playoffAlerts(core, now));
}

/** The manager's season writes (design 11.8). Runs inside the team mutation. */
export function seasonAction(
  sql: Sql,
  access: Pick<Access, "manager"> & Partial<Pick<Access, "administrator">>,
  actorId: string,
  payload: Payload,
  now: number,
  zone?: string,
  core?: Core,
): Record<string, unknown> {
  if (!access.manager) throw new InputError("Only a manager can change this.");
  const action = String(payload.action);
  const changing = isSeasonChange(action);
  if (changing && !access.administrator)
    throw new InputError("Only a server administrator can do this.");
  const row = findSeason(sql, String(payload.season ?? ""), changing);
  if (!row) throw new InputError("Season not found.");
  if (changing && core) {
    const saved = changeSeason(core, row, actorId, payload, now, zone);
    audit(
      sql,
      row,
      { deleted: row.removed_at !== null, version: row.removal_version },
      { deleted: action === "season-delete", version: saved.version },
      actorId,
      now,
    );
    return saved;
  }
  if ((payload.version ?? 0) !== row.removal_version)
    throw new InputError("The season changed. Review it again.");
  if (action === "season-start") {
    if (row.state === "archived") throw new InputError("This season is over.");
    if (row.started_at !== null) return { started: false };
    const games = sql
      .exec<{ n: number }>(
        "SELECT COUNT(*) AS n FROM games WHERE provider = ? AND league_ref = ? AND season_ref = ?",
        row.provider,
        row.league_ref,
        row.season_ref,
      )
      .one().n;
    if (!games) throw new InputError("Link a team to this season first.");
    return { started: start(sql, row, actorId, now) };
  }
  if (action === "season-name") {
    const name = typeof payload.name === "string" ? payload.name.trim() : "";
    if (!name || name.length > 40)
      throw new InputError("Name: 1–40 characters.", "name");
    if (name === row.name) return {};
    sql.exec(
      "UPDATE league_seasons SET name = ? WHERE provider = ? AND league_ref = ? AND season_ref = ?",
      name,
      row.provider,
      row.league_ref,
      row.season_ref,
    );
    audit(sql, row, row.name, name, actorId, now);
    return {};
  }
  if (action === "season-type") {
    const type = payload.type === "" ? null : payload.type;
    if (type !== null && type !== "fw" && type !== "summer")
      throw new InputError("Choose Fall and winter or Summer.", "type");
    const before = sql
      .exec<{ season_type: string | null }>(
        "SELECT season_type FROM league_seasons WHERE provider = ? AND league_ref = ? AND season_ref = ?",
        row.provider,
        row.league_ref,
        row.season_ref,
      )
      .one().season_type;
    if (before === type) return {};
    sql.exec(
      "UPDATE league_seasons SET season_type = ? WHERE provider = ? AND league_ref = ? AND season_ref = ?",
      type,
      row.provider,
      row.league_ref,
      row.season_ref,
    );
    audit(sql, row, before, type, actorId, now);
    return {};
  }
  if (action === "season-exempt" || action === "season-unexempt") {
    if (row.state === "archived") throw new InputError("This season is over.");
    const teamId = String(payload.teamId ?? "");
    const personId = String(payload.personId ?? "");
    const onTeam = playoffView(sql, row, now, zone)
      ?.teams.find((team) => team.teamId === teamId)
      ?.players.some((player) => player.personId === personId);
    if (!onTeam) throw new InputError("Player not found.");
    const counted =
      sql
        .exec<{ regular_ref: string | null }>(
          "SELECT regular_ref FROM league_seasons WHERE provider = ? AND league_ref = ? AND season_ref = ?",
          row.provider,
          row.league_ref,
          row.season_ref,
        )
        .one().regular_ref ?? row.season_ref;
    const marking = action === "season-exempt";
    const changed = marking
      ? sql.exec(
          "INSERT OR IGNORE INTO playoff_exemptions (team_id, person_id, season_ref, noted_by, noted_at) VALUES (?, ?, ?, ?, ?)",
          teamId,
          personId,
          counted,
          actorId,
          now,
        ).rowsWritten
      : sql.exec(
          "DELETE FROM playoff_exemptions WHERE team_id = ? AND person_id = ? AND season_ref = ?",
          teamId,
          personId,
          counted,
        ).rowsWritten;
    if (changed)
      audit(
        sql,
        row,
        marking ? null : { exempt: personId, teamId },
        marking ? { exempt: personId, teamId } : null,
        actorId,
        now,
      );
    return {};
  }
  if (action === "season-link") {
    if (row.state === "archived") throw new InputError("This season is over.");
    const previous = previousOf(sql, row);
    if (!previous) throw new InputError("No earlier season to carry over.");
    const linked = linkSameTeams(sql, row, previous, actorId, now);
    if (linked) audit(sql, row, null, { linked }, actorId, now);
    return { linked };
  }
  throw new InputError("Unknown action.");
}

export const SEASON_ACTIONS = [
  "season-delete",
  "season-restore",
  "season-start",
  "season-name",
  "season-link",
  "season-type",
  "season-exempt",
  "season-unexempt",
];

type Counts = { games: number; teams: number; posts: number; channels: number };

type ChannelOf = (teamId: string) => string | undefined;

/** What Start season sends: one Who's in card per coming game of a team with somewhere to post. */
function startCounts(
  sql: Sql,
  row: SeasonRow,
  now: number,
  channelOf: ChannelOf,
): Counts {
  const games = sql
    .exec<{ team_id: string }>(
      `SELECT g.team_id
       FROM games g JOIN teams t ON t.id = g.team_id
       WHERE g.provider = ? AND g.league_ref = ? AND g.season_ref = ? AND g.status IN ('scheduled','postponed')
         AND g.archived_at IS NULL AND g.time_issue IS NULL AND g.starts_at > ? AND t.archived_at IS NULL`,
      row.provider,
      row.league_ref,
      row.season_ref,
      now,
    )
    .toArray()
    .map((game) => ({ ...game, channel_id: channelOf(game.team_id) }));
  const posting = games.filter((game) => game.channel_id);
  return {
    games: games.length,
    teams: new Set(games.map((game) => game.team_id)).size,
    posts: posting.length,
    channels: new Set(posting.map((game) => game.channel_id)).size,
  };
}

const status = (row: SeasonRow) =>
  row.state === "archived"
    ? ("archived" as const)
    : row.started_at !== null
      ? ("running" as const)
      : ("not-started" as const);

/** The Season page (design 11.8): its teams against the previous season, its schedule per team, and what Start season sends. */
type ClashGame = {
  id: string;
  team_id: string;
  kind: string;
  opponent: string;
  starts_at: number;
  ends_at: number;
};

/** Each hand-added game still to be played that runs into a game of this season, with those games. */
function seasonClashes(
  sql: Sql,
  season: { provider: string; league_ref: string; season_ref: string },
  now: number,
) {
  const columns = "id, team_id, kind, opponent, starts_at, ends_at";
  const toPlay =
    "status IN ('scheduled','postponed') AND archived_at IS NULL AND starts_at > ?";
  return sql
    .exec<ClashGame>(
      `SELECT ${columns} FROM games WHERE source = 'manual' AND ${toPlay} ORDER BY starts_at, id`,
      now,
    )
    .toArray()
    .flatMap((own) => {
      const league = sql
        .exec<ClashGame>(
          `SELECT ${columns} FROM games WHERE team_id = ? AND provider = ? AND league_ref = ? AND season_ref = ? AND starts_at < ? AND ? < ends_at AND ${toPlay} ORDER BY starts_at, id`,
          own.team_id,
          season.provider,
          season.league_ref,
          season.season_ref,
          own.ends_at,
          own.starts_at,
          now,
        )
        .toArray();
      return league.length ? [{ teamId: own.team_id, own, league }] : [];
    });
}

export function seasonView(
  sql: Sql,
  ref: string,
  now: number,
  auto: boolean,
  channelOf: ChannelOf = () => undefined,
  zone?: string,
  viewer?: Parameters<typeof seasonImpact>[3],
) {
  const row = findSeason(sql, ref, Boolean(viewer));
  if (!row) return null;
  const previous = previousOf(sql, row);
  const linked = new Map(
    linksOf(sql, row).map((link) => [link.team_id, link.league_team_ref]),
  );
  const before = new Map(
    (previous ? linksOf(sql, previous) : []).map((link) => [
      link.team_id,
      link.league_team_ref,
    ]),
  );
  const teamRows = new Map(
    sql
      .exec<{ id: string; name: string; logo_emoji_id: string | null }>(
        "SELECT id, name, logo_emoji_id FROM teams WHERE archived_at IS NULL",
      )
      .toArray()
      .map((team) => [team.id, team]),
  );
  const teams = [...new Set([...before.keys(), ...linked.keys()])]
    .filter((id) => teamRows.has(id))
    .map((id) => {
      const logoId = teamRows.get(id)?.logo_emoji_id ?? null;
      const was = before.get(id);
      const now_ = linked.get(id);
      const suggestion =
        !now_ && was && inSeason(sql, row, was) !== null ? was : null;
      return {
        id,
        name: teamRows.get(id)?.name ?? "",
        logo_emoji_id: logoId,
        logo: teamLogoPath(logoId),
        previous: was && previous ? inSeason(sql, previous, was) : null,
        current: now_ ? inSeason(sql, row, now_) : null,
        suggestion: suggestion ? inSeason(sql, row, suggestion) : null,
        missing: !now_ && !suggestion,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  const clashes = seasonClashes(sql, row, now);
  const schedule = sql
    .exec<{
      team_id: string;
      name: string;
      games: number;
      first: number;
      last: number;
    }>(
      `SELECT g.team_id, t.name, COUNT(*) AS games, MIN(g.starts_at) AS first, MAX(g.starts_at) AS last
       FROM games g JOIN teams t ON t.id = g.team_id
       WHERE g.provider = ? AND g.league_ref = ? AND g.season_ref = ? AND t.archived_at IS NULL
       GROUP BY g.team_id ORDER BY t.name COLLATE NOCASE`,
      row.provider,
      row.league_ref,
      row.season_ref,
    )
    .toArray()
    .map((team) => ({
      teamId: team.team_id,
      name: team.name,
      games: team.games,
      first: team.first,
      last: team.last,
      overlaps: clashes.filter((pair) => pair.teamId === team.team_id).length,
    }));
  const left =
    previous &&
    sql
      .exec<{ n: number }>(
        "SELECT COUNT(*) AS n FROM games WHERE provider = ? AND league_ref = ? AND season_ref = ? AND archived_at IS NULL AND status IN ('scheduled','postponed') AND starts_at > ?",
        previous.provider,
        previous.league_ref,
        previous.season_ref,
        now,
      )
      .one().n;
  const rules = sql
    .exec<{ id: string; title: string; revision_label: string }>(
      "SELECT id, title, revision_label FROM rule_sets WHERE authority = 'league' AND state = 'published' AND provider = ? AND league_ref = ? ORDER BY published_at DESC",
      row.provider,
      row.league_ref,
    )
    .toArray();
  const bound = sql
    .exec<{ rule_set_id: string }>(
      "SELECT rule_set_id FROM season_rule_sets WHERE provider = ? AND league_ref = ? AND season_ref = ?",
      row.provider,
      row.league_ref,
      row.season_ref,
    )
    .toArray()[0]?.rule_set_id;
  return {
    id: row.season_ref,
    key: seasonKey(row),
    version: row.removal_version,
    source: sourceOf(row.provider)?.name ?? "League",
    removal: viewer
      ? seasonImpact(sql, row, now, viewer, zone).preview
      : undefined,
    name: seasonName(row),
    status: status(row),
    startedAt: row.started_at,
    startedAutomatically: row.started_by === AUTO,
    firstGameAt: row.first_game_at,
    lastGameAt: row.last_game_at,
    previous: previous
      ? { id: previous.season_ref, name: seasonName(previous) }
      : null,
    /** Start automatically shows only after a season was started by hand (7.2 step 7). */
    autoRollover: startedByHand(sql, row) ? auto : null,
    teams,
    schedule,
    clashes,
    start: {
      ...startCounts(sql, row, now, channelOf),
      previousLeft:
        previous && left ? { name: seasonName(previous), games: left } : null,
    },
    rules: {
      options: rules.map((set) => ({
        id: set.id,
        name: `${set.title} ${editionWords(set.revision_label)}`.trim(),
      })),
      value: bound ?? null,
      /** What the server plays by, where the season has no rules of its own. */
      server:
        selectedBooks(serverDefault(sql, "rulebook").choice)
          .map((id) => BOOK_REGISTRY[id].name)
          .join(", then ") || null,
    },
    playoff: playoffView(sql, row, now, zone),
  };
}
export type SeasonView = NonNullable<ReturnType<typeof seasonView>>;

/** The League page's seasons and its New season notice. */
export function leagueSeasons(sql: Sql, admin = false) {
  const rows = seasons(sql).filter(
    (row) =>
      admin ||
      row.started_at !== null ||
      linksOf(sql, row).length > 0 ||
      isNew(sql, row),
  );
  const found = rows.filter((row) => isNew(sql, row));
  const entry = (row: SeasonRow) => ({
    id: row.season_ref,
    key: seasonKey(row),
    source: sourceOf(row.provider)?.name ?? "League",
    name: seasonName(row),
    status: status(row),
    first: row.first_game_at,
    last: row.last_game_at,
  });
  return {
    seasons: rows.map(entry).reverse(),
    deletedSeasons: admin
      ? sql
          .exec<SeasonRow>(
            `SELECT ${SEASON_COLUMNS} FROM league_seasons WHERE removed_at IS NOT NULL ORDER BY removed_at DESC,season_ref`,
          )
          .toArray()
          .map(entry)
      : undefined,
    newSeason: found.length
      ? {
          id: found[0]?.season_ref ?? "",
          key: seasonKey(found[0] as SeasonRow),
          name: seasonName(found[0] as SeasonRow),
        }
      : null,
  };
}

/** The Alerts post of a season: found, then edited in place once it starts (8.3). */
export function seasonAlertMessage(
  core: Core,
  subject: string,
): Message | null {
  const [, provider = "", league = "", ref = ""] = subject.split(":");
  const row = seasons(
    core.storage.sql,
    "provider = ? AND league_ref = ? AND season_ref = ?",
    provider,
    league,
    ref,
  )[0];
  if (!row) return null;
  const url = webUrl(seasonPath(row));
  const lines =
    row.started_at === null
      ? [
          `${textEmoji("league")} New season found`,
          ...(row.first_game_at
            ? [
                `${textEmoji("calendar")} First game ${dayLabel(row.first_game_at, Math.floor(Date.now() / 1000), quietTimes(core)?.timeZone)}`,
              ]
            : []),
        ]
      : [
          `${textEmoji("league")} ${row.started_by === AUTO ? "Started automatically" : "Season started"}`,
        ];
  return sentence({
    say: escapeMarkdown(cut(seasonName(row), 60)),
    note: lines.join("\n"),
    more: rowsOfFour([
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 5,
            label: row.started_at === null ? "Set up season" : "Open season",
            url,
          },
        ],
      },
    ]),
  });
}

export function seasonAlertPhase(core: Core, subject: string): string {
  const [, provider = "", league = "", ref = ""] = subject.split(":");
  const row = seasons(
    core.storage.sql,
    "provider = ? AND league_ref = ? AND season_ref = ?",
    provider,
    league,
    ref,
  )[0];
  return row?.started_at ? "started" : "found";
}
