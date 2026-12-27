import { isMutationId } from "../../core/ledger";
import type { Core } from "../../core/module";
import { sha256Hex } from "../../sha256";
import { iceEvents } from "../../stick-puck/film-calendar";
import { personOf } from "../positions";
import { rinkFilmMinutes } from "./budget-pricing";
import { expectVideo } from "./evidence";
import { leftOut } from "./forget";
import { checkForgotten } from "./forgotten";
import {
  type IceAction,
  type IceCatalog,
  type IcePattern,
  type IcePreview,
  type IcePrint,
  type IceSession,
  iceJumps,
} from "./ice-api";
import { iceCameras } from "./ice-camera";
import { type IceInk, printed } from "./ice-prints";
import { iceRink } from "./ice-rinks";
import { iceAccess, iceRequest } from "./ice-source";
import { iceCameraSql, iceFixtureSql, iceReviewSql } from "./ice-sql";
import { assignIceJersey, claimIceJersey, releaseIceJersey } from "./people";
import { available } from "./practice";
import { readFixedAgain } from "./record/numbers";
import { publishedReplay } from "./replay-parent";
import { printKey, validColor } from "./replay-print";
import { allowances } from "./resources";
import { reviewOrder } from "./review-order";
import { isMetric, topics } from "./topics";
import type { RunStatus, VideoDispatch } from "./video-api";
import { runDetail, runDetailSql } from "./video-status";
import type { CoachingActor } from "./view";

type Sql = Pick<SqlStorage, "exec">;
type Job = {
  id: string;
  request: string;
  starts_at: number;
  ends_at: number;
  revision: number;
  state: RunStatus;
  waiting: number;
  partial: number;
  active: number;
  playable: number;
  reviewed: number | null;
  seconds: number | null;
  account: string | null;
};
type Link = {
  job: string;
  person_id: string;
  number: number;
  color: number;
  disputed: number;
  left: number;
};
const changed = "Session changed. Open it again.";
const digest = (data: unknown) =>
  sha256Hex(new TextEncoder().encode(JSON.stringify(data)));

function records(sql: Sql, a: CoachingActor, session?: string) {
  return sql
    .exec<Job>(
      `SELECT j.id,j.request,j.starts_at,j.ends_at,j.revision,j.state,j.active,${runDetailSql},
    CASE WHEN ${publishedReplay("?2")} AND ((j.state='complete' AND j.active=1) OR
      (j.state IN ('failed','uncertain') AND j.active=0 AND json_type(j.coverage,'$.replayOnly')='true')) THEN 1 ELSE 0 END playable,
    CASE WHEN json_valid(j.coverage) THEN json_extract(j.coverage,'$.screening.reviewed') END reviewed,
    CASE WHEN json_valid(j.coverage) THEN json_extract(j.coverage,'$.screening.reviewedSeconds') END seconds,
    (SELECT c.account FROM credit_entries c WHERE c.team_id=j.team_id AND c.reference='hone:'||j.id AND c.state<>'released') account
    FROM hone_jobs j WHERE j.team_id=?1 AND ${iceFixtureSql} AND j.ends_at<=?2
    AND (?3 IS NULL OR json_extract(j.request,'$.sessionId')=?3)
    ORDER BY j.ends_at DESC,j.created DESC,j.rowid DESC`,
      a.teamId,
      a.now,
      session ?? null,
    )
    .toArray();
}

function identities(sql: Sql, a: CoachingActor, jobs: Job[]) {
  const links = new Map<string, Link[]>();
  if (!jobs.length) return links;
  for (const row of sql.exec<Link>(
    `SELECT n.job,n.person_id,n.number,n.color,n.disputed,
      n.person_id IN (SELECT person_id FROM lineup_excluded) "left"
    FROM hone_numbers n JOIN hone_jobs j ON j.id=n.job WHERE j.team_id=?1
    AND n.job IN (SELECT value FROM json_each(?2)) ORDER BY n.number,n.color`,
    a.teamId,
    JSON.stringify(jobs.map((j) => j.id)),
  )) {
    const entries = links.get(row.job) ?? [];
    entries.push(row);
    links.set(row.job, entries);
  }
  return links;
}

function detail(a: CoachingActor, j: Job, links: Link[]): IceSession {
  const request = JSON.parse(j.request) as VideoDispatch["request"];
  const { sessionKind, sessionId, recording } = request;
  expectVideo(sessionId && sessionKind && recording);
  const event: IceSession = {
    id: sessionId,
    kind: sessionKind,
    venue: recording.venue,
    surface: recording.surface,
    startsAt: j.starts_at,
    endsAt: j.ends_at,
    going: false,
    requestable: false,
    status: j.state,
    ...runDetail(j),
    // Nobody learns that another player paid.
    ...(j.account === "" && { paid: "team" as const }),
    ...(j.account === a.userId && { paid: "player" as const }),
    ...(j.playable && { replay: `game-${j.id}` }),
  };
  if (j.state !== "complete" || !j.active || !j.playable) return event;
  if (j.reviewed != null) event.reviewed = j.reviewed;
  if (j.seconds != null) event.reviewedSeconds = j.seconds;
  event.observations = 0;
  const inks = request.assignment.numbers as IceInk[];
  if (!Array.isArray(inks) || !inks.length || inks.length > 50) return event;
  const keys = new Set<number>();
  const prints: IcePrint[] = [];
  for (const ink of inks) {
    if (
      ink?.goalie !== false ||
      !printed(ink.number) ||
      !validColor(ink.color) ||
      !Number.isFinite(ink.at) ||
      ink.at < 0 ||
      ink.at >= j.ends_at - j.starts_at
    )
      return event;
    const { number, color, at } = ink;
    const more = iceJumps(ink, j.ends_at - j.starts_at).slice(1);
    const print = { number, color, at, ...(more.length && { more }) };
    const key = printKey(number, color);
    if (keys.has(key)) return event;
    keys.add(key);
    const owner = links.find((l) => l.number === number && l.color === color);
    const wearer = a.staff &&
      owner &&
      !owner.left && {
        wearer: owner.person_id,
        ...((ink.released || owner.disputed) && { unsure: true as const }),
      };
    if (owner && owner.person_id === a.personId && !owner.disputed) {
      prints.push({
        ...print,
        mine: ink.automatic ? "auto" : "manual",
        ...wearer,
      });
      event.personal = 0;
    } else
      prints.push({
        ...print,
        ...(owner && { taken: true as const }),
        ...wearer,
      });
  }
  event.prints = prints;
  if (!a.personId) return event;
  const version = digest([
    a.guildId,
    a.teamId,
    a.staff,
    a.userId,
    a.personId,
    j.id,
    j.revision,
    j.request,
    links,
  ]).slice(0, 32);
  if (a.staff) event.assign = version;
  if (!links.some((l) => l.person_id === a.personId && l.disputed))
    event.version = version;
  return event;
}

// Open ice can include other clubs. Report observed decisions across the
// session, never a club score or a list of other people's private reviews.
function summarize(sql: Sql, items: Map<string, IceSession>) {
  const sessions = new Map<string, IceSession>();
  const own: { job: string; jersey: number | null }[] = [];
  for (const event of items.values()) {
    if (!event.replay || event.status !== "complete" || !event.prints?.length)
      continue;
    const job = event.replay.slice("game-".length);
    const mine = event.prints.find((p) => p.mine);
    sessions.set(job, event);
    own.push({ job, jersey: mine ? printKey(mine.number, mine.color) : null });
  }
  if (!own.length) return;
  type Pattern = Omit<IcePattern, "mine"> & {
    job: string;
    personal: number;
    positive: number;
    start: number | null;
  };
  for (const row of sql.exec<Pattern>(
    `WITH observed AS (
      SELECT c.job,c.start,r.metric,r.observed,
        r.jersey=json_extract(j.value,'$.jersey') mine
      FROM json_each(?) j JOIN hone_clips c ON c.job=json_extract(j.value,'$.job')
      JOIN hone_reads r ON c.id=r.clip
      WHERE c.angle='rink' AND r.observed IN (0,1) AND r.jersey IS NOT NULL
        AND r.side='home' AND r.confidence BETWEEN 0.8 AND 1
    ) SELECT job,metric AS key,sum(observed) hits,count(*) seen,
      count(*) FILTER(WHERE mine) personal,count(*) FILTER(WHERE mine AND observed=1) positive,
      min(start) FILTER(WHERE mine) start
      FROM observed GROUP BY job,metric ORDER BY job,personal DESC,seen DESC,metric`,
    JSON.stringify(own),
  )) {
    const event = sessions.get(row.job);
    if (!event || !isMetric(row.key) || topics[row.key].kind !== "own")
      continue;
    const pattern: IcePattern = {
      key: row.key,
      hits: row.hits,
      seen: row.seen,
    };
    if (
      event.personal !== undefined &&
      row.personal &&
      row.start !== null &&
      row.start >= 0 &&
      row.start < event.endsAt - event.startsAt
    ) {
      pattern.mine = {
        hits: row.positive,
        seen: row.personal,
        start: row.start,
      };
      event.personal += row.personal;
    }
    event.observations = (event.observations ?? 0) + row.seen;
    event.patterns ??= [];
    event.patterns.push(pattern);
  }
}

export function iceCatalog(core: Core, a: CoachingActor): IceCatalog {
  const { sql } = core.storage;
  iceAccess(sql, a);
  const jobs = records(sql, a);
  const owners = identities(sql, a, jobs);
  const items = new Map<string, IceSession>();
  for (const j of jobs) {
    const event = detail(a, j, owners.get(j.id) ?? []);
    if (!items.has(event.id)) items.set(event.id, event);
  }
  summarize(sql, items);
  const capacity = core.env && allowances(sql, a, core.env);
  const events = iceEvents(core, a.userId, a.now);
  for (const item of events) {
    const found = items.get(item.id);
    const requestable = !!capacity?.livebarn && !!iceRink(item);
    if (!found) items.set(item.id, { ...item, requestable });
    else {
      found.going = item.going;
      if (
        item.calendarKey &&
        found.kind === item.kind &&
        found.startsAt === item.startsAt &&
        found.endsAt === item.endsAt &&
        found.venue === item.venue &&
        found.surface === item.surface
      )
        found.calendarKey = item.calendarKey;
      found.requestable =
        requestable &&
        (found.status === "failed" || found.status === "cancelled") &&
        !found.replay;
    }
  }
  for (const [id, { session, upload }] of iceCameras(
    sql,
    a,
    events,
    !!capacity?.upload,
  )) {
    const row = items.get(id) ?? {
      ...session,
      going: false,
      requestable: false,
    };
    items.set(id, { ...row, goalieCamera: upload ? "upload" : "clips" });
  }
  for (const item of items.values())
    if (item.requestable && item.endsAt - item.startsAt > rinkFilmMinutes * 60)
      item.long = true;
  return {
    teamId: a.teamId,
    events: [...items.values()]
      .filter((e) => e.status !== "withdrawn")
      .sort((x, y) => y.endsAt - x.endsAt || x.id.localeCompare(y.id)),
  };
}

// Unlike a game sheet, a drop-in jersey belongs only to the person who
// matched it for this session. A correction frees it for the real wearer,
// even if the original recording has expired.
export function disputeIce(sql: Sql, a: CoachingActor, game: string) {
  const unavailable = "That review is unavailable.";
  expectVideo(
    !a.staff &&
      a.personId &&
      personOf(sql, a.userId) === a.personId &&
      game.startsWith("ice-"),
    unavailable,
  );
  // A private camera assignment is not a skater print. A correction
  // withholds it without putting the sweater back into the shared pool.
  if (game.startsWith("ice-goalie-")) {
    const changed = sql.exec(
      `UPDATE hone_numbers SET disputed=1
        WHERE person_id=? AND goalie=1 AND disputed=0 AND job IN (
          SELECT j.id FROM hone_jobs j WHERE j.team_id=? AND j.game_id IS NULL AND ${iceReviewSql}=?
          AND ((j.state='complete' AND j.active=1) OR j.state IN ('reserved','running')) AND ${iceCameraSql})`,
      a.personId,
      a.teamId,
      game,
    );
    expectVideo(changed.rowsWritten, unavailable);
    return;
  }
  const [job] = sql
    .exec<Pick<Job, "id" | "request"> & { number: number; color: number }>(
      `SELECT j.id,j.request,n.number,n.color FROM hone_jobs j
     JOIN hone_numbers n ON n.job=j.id AND n.person_id=? AND n.disputed=0
     WHERE j.id=? AND j.team_id=? AND j.state='complete' AND j.active=1
       AND ${iceFixtureSql}`,
      a.personId,
      game.slice(4),
      a.teamId,
    )
    .toArray();
  expectVideo(job, unavailable);
  releaseIceJersey(sql, a.personId, job, job.number, job.color);
}

function match(
  sql: Sql,
  a: CoachingActor,
  input: Extract<IceAction, { version: string }>,
) {
  const { sessionId, version, number, color } = input;
  expectVideo(input.action !== "assign" || a.staff);
  expectVideo(
    a.personId &&
      personOf(sql, a.userId) === a.personId &&
      printed(number) &&
      validColor(color) &&
      typeof version === "string",
    changed,
  );
  const job = records(sql, a, sessionId)[0];
  expectVideo(job, changed);
  const links = identities(sql, a, [job]).get(job.id) ?? [];
  const event = detail(a, job, links);
  const print = event.prints?.find(
    (p) => p.number === number && p.color === color,
  );
  const current = input.action === "assign" ? event.assign : event.version;
  expectVideo(current === version && print, changed);
  if (input.action === "assign") {
    const { person } = input;
    if (person === null) expectVideo(print.taken || print.mine, changed);
    else {
      expectVideo(
        typeof person === "string" && available(sql, a).has(person),
        "Choose a player on this team.",
      );
      checkForgotten(sql, a.userId, [{ personId: person, number }]);
      expectVideo(
        !links.some(
          (l) =>
            l.person_id === person &&
            (l.number !== number || l.color !== color),
        ),
        "Remove their other jersey first.",
      );
    }
    assignIceJersey(sql, person, job, number, color, {
      id: a.userId,
      at: a.now,
    });
    // Who is left out of film can take a sweater only for themself, and what was changed to another number must go.
    if (person !== null && leftOut(sql, person)) readFixedAgain(sql, a.now);
    return;
  }
  expectVideo(!print.taken, changed);
  if (input.action === "match") {
    expectVideo(
      !print.mine && !links.some((x) => x.person_id === a.personId),
      "Remove your current match first.",
    );
    claimIceJersey(sql, a.personId, job, number, color);
    if (leftOut(sql, a.personId)) readFixedAgain(sql, a.now);
  } else {
    expectVideo(print.mine, changed);
    releaseIceJersey(sql, a.personId, job, number, color);
  }
}

// The caller owns a synchronous Workshop transaction. Clients can select a
// session or a visible print. They cannot choose a rink, time, owner, clip
// ceiling, recording credentials or level. A Captain or Alternate may choose
// whether the team's credits or their own pay, and which player of the team
// wore a print.
export function iceChange(
  core: Core,
  a: CoachingActor,
  raw: unknown,
): IceCatalog | IcePreview {
  iceAccess(core.storage.sql, a);
  expectVideo(raw && typeof raw === "object" && !Array.isArray(raw));
  const input = raw as IceAction;
  const { action, sessionId } = input;
  expectVideo(
    typeof sessionId === "string" && /^[a-f0-9]{32}$/.test(sessionId),
    changed,
  );
  const fields = [
    "team",
    "action",
    "sessionId",
    ...(action === "assign"
      ? ["version", "number", "color", "person"]
      : action === "match" || action === "unmatch"
        ? ["version", "number", "color"]
        : action === "run"
          ? ["id", "confirmation", "payer"]
          : ["id", "payer"]),
  ];
  expectVideo(
    Object.keys(raw).every((k) => fields.includes(k)) &&
      (!("team" in raw) || raw.team === a.teamId),
  );
  if (action === "match" || action === "unmatch" || action === "assign") {
    match(core.storage.sql, a, input);
    return iceCatalog(core, a);
  }
  expectVideo(
    (action === "preview" || action === "run") &&
      isMutationId(input.id) &&
      core.env,
  );
  const event = iceEvents(core, a.userId, a.now).find(
    (x) => x.id === sessionId,
  );
  expectVideo(event, "This time is no longer listed.");
  const prior = records(core.storage.sql, a, sessionId)[0];
  expectVideo(
    !prior ||
      (prior.state !== "withdrawn" &&
        !(prior.playable && prior.state === "failed")),
    changed,
  );
  if (action === "run") expectVideo(isMutationId(input.confirmation), changed);
  const { result } = reviewOrder(
    core.storage,
    a,
    core.env,
    [],
    [iceRequest(input.id, event)],
    action === "run" ? input.confirmation : undefined,
    [],
    event,
    input.payer,
  );
  if (action === "run") return iceCatalog(core, a);
  const game = result.games[0];
  expectVideo(game);
  return {
    teamId: a.teamId,
    sessionId,
    id: input.id,
    confirmation: result.confirmation,
    clips: game.clips,
    credits: game.credits,
    payer: result.payer,
    minutes: Math.ceil((event.endsAt - event.startsAt) / 60),
    duplicate: game.duplicate,
  };
}
