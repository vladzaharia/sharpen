import { fixtureSide, jerseyColors } from "../../core/jerseys";
import { isMutationId } from "../../core/ledger";
import { halted } from "../../core/platform";
import { isReviewGuild } from "../../core/review-scope";
import { features } from "../../credits/catalog";
import { checkFilmCredits, filmCharge, type Payer } from "../../credits/film";
import { type CreditCharge, creditBalance } from "../../credits/ledger";
import { InputError } from "../../errors";
import type { IceEvent } from "../../stick-puck/film-calendar";
import { teamBroken, teamOn } from "../discord-controls";
import { filmPeople } from "../film";
import type { GameRow } from "../games";
import { filmDateAgrees } from "../smartmatch/evidence";
import { lineupSettings } from "../smartmatch/method";
import {
  type BudgetQuote,
  type BudgetRequest,
  bindDuplicate,
  holdBudget,
  priorAlias,
  quoteBudget,
} from "./budget";
import {
  LongFilmError,
  likelyRinkFilmMinutes,
  rinkFilmMinutes,
} from "./budget-pricing";
import { expectVideo } from "./evidence";
import {
  gameFacts,
  type Missing,
  prepareNames,
  sheetJerseys,
} from "./film-facts";
import { filmPlans } from "./film-limits";
import {
  askAgain,
  filmLimited,
  keptUntil,
  recordedBy,
  type Span,
  sheetReview,
  unbought,
} from "./film-standing";
import { checkForgotten } from "./forgotten";
import { visiblePlayers } from "./game-jerseys";
import {
  type Camera,
  cameraBudget,
  cameraInput,
  cameraPermission,
  cameraRequest,
  HELD_FOR,
} from "./goalie-camera";
import { atGameRink, iceRink } from "./ice-rinks";
import { iceAccess, iceFixture, iceRequest } from "./ice-source";
import { resolvedOpponent } from "./identity";
import { scoutCacheLimit } from "./replay-format";
import { printKey, validColor } from "./replay-print";
import {
  filmReady,
  liveBarnAccess,
  mediaPermission,
  type Runtime,
  uploadPath,
} from "./resources";
import type { ScoutGame } from "./scout-games";
import { chartAssignments } from "./scrimmage-conflicts";
import { recordOnly } from "./storage";
import type { Side } from "./topics";
import { checkedBytes, SOURCE_LIMIT } from "./uploads";
import type {
  Assignment,
  JerseyColors,
  Recording,
  RunRequest,
  VideoDispatch,
} from "./video-api";
import { type CoachingActor, gameTitle } from "./view";

type Sql = Pick<SqlStorage, "exec">;
type TeamRef = { id: string; name: string };
type Fixture = {
  id?: string;
  sessionId?: string;
  key?: string;
  rink?: string;
  startsAt: number;
  endsAt: number;
  kind: string;
  home: TeamRef;
  away: TeamRef;
  side: Side | null;
};
const int = (n: number, min: number, max: number) =>
  Number.isSafeInteger(n) && n >= min && n <= max;

function label(value: string) {
  expectVideo(
    typeof value === "string" &&
      value.trim().length > 0 &&
      value.length <= 120 &&
      !/[\p{Cc}\p{Cf}]/u.test(value),
  );
  return value.trim().replace(/\s+/g, " ");
}

function scoutClub(input: string, teams: TeamRef[], team: string): TeamRef {
  const exact = teams.find((t) => t.id === input);
  if (exact) return exact;
  const name = label(input);
  expectVideo(
    !name.startsWith("[") && name.toLowerCase() !== team.toLowerCase(),
    "Use team film for your own games.",
  );
  const names = teams.filter(
    (t) => t.name.toLowerCase() === name.toLowerCase(),
  );
  expectVideo(names.length <= 1, "Choose the club from the schedule.");
  return names[0] ?? { id: JSON.stringify(["name", name.toLowerCase()]), name };
}

function event(
  sql: Sql,
  a: CoachingActor,
  request: RunRequest,
  teams: TeamRef[],
  ice?: IceEvent | Camera["session"],
): Fixture {
  const team = sql
    .exec<{ name: string }>(
      "SELECT name FROM teams WHERE id=? AND archived_at IS NULL",
      a.teamId,
    )
    .one();
  if (ice) return iceFixture(ice, a.teamId, team.name);
  if (request.level === "own") {
    expectVideo(typeof request.gameId === "string" && !request.fixture);
    const g = sql
      .exec<GameRow>(
        `SELECT * FROM games WHERE team_id=? AND id=? AND archived_at IS NULL AND status IN ('final','scheduled')`,
        a.teamId,
        request.gameId,
      )
      .toArray()[0];
    expectVideo(g, "Choose a completed game or practice.");
    const competitive = g.kind === "game" || g.kind === "playoff";
    const expected = request.assignment.expectedSide;
    const side: Side = competitive ? (fixtureSide(g) ?? expected) : "home";
    expectVideo(
      expected === side,
      "Check your team’s home or away assignment.",
    );
    const us = { id: JSON.stringify(["local", a.teamId]), name: team.name };
    const them = {
      id: competitive ? resolvedOpponent(sql, g) : "",
      name: gameTitle(g),
    };
    expectVideo(
      !competitive || !!them.id,
      "Check the opponent on the game schedule.",
    );
    return {
      id: g.id,
      rink: g.rink,
      startsAt: g.starts_at,
      endsAt: g.ends_at,
      kind: g.kind,
      home: side === "home" ? us : them,
      away: side === "home" ? them : us,
      side,
    };
  }
  const f = request.fixture;
  expectVideo(
    f &&
      !request.gameId &&
      int(f.minutes, 1, 180) &&
      Number.isSafeInteger(f.startsAt) &&
      typeof f.home === "string" &&
      typeof f.away === "string",
  );
  const home = scoutClub(f.home, teams, team.name),
    away = scoutClub(f.away, teams, team.name);
  expectVideo(home.id !== away.id, "Choose two different teams.");
  return {
    key: f.key,
    startsAt: f.startsAt,
    endsAt: f.startsAt + 60 * f.minutes,
    kind: "game",
    home,
    away,
    side: null,
  };
}

function colors(values: JerseyColors | undefined) {
  expectVideo(values, "Confirm both jersey colors.");
  const kits = jerseyColors(values);
  expectVideo(kits, "Check both jersey colors.");
  const { home, away } = kits;
  // The reviewer compares the two teams' color sets, ignoring order.
  expectVideo(
    Object.values(home).sort().join() !== Object.values(away).sort().join(),
    "The jerseys need a distinguishing color.",
  );
  return { home, away };
}

type CameraLink = {
  person: string;
  number: number;
  color: number;
  side: string;
  disputed: number;
};
export const cameraLinks = (sql: Sql, teamId: string, gameId: string) =>
  sql
    .exec<CameraLink>(
      `SELECT n.person_id person,n.number,n.color,j.our_side side,n.disputed
       FROM hone_jobs j JOIN hone_numbers n ON n.job=j.id
       WHERE j.game_id=? AND j.team_id=? AND j.request->>'$.goalieCamera' IS NOT NULL
       AND j.state IN('reserved','running','complete','uncertain')`,
      gameId,
      teamId,
    )
    .toArray();
export function agrees(p: CameraLink, n: Assignment["numbers"][number]) {
  const same = n.number === p.number && (n.color ?? 0) === p.color;
  return n.personId === p.person ? same && n.goalie && !p.disputed : !same;
}

function assignment(
  sql: Sql,
  a: CoachingActor,
  game: Fixture,
  input: Assignment,
): Assignment {
  const competitive = game.kind === "game" || game.kind === "playoff";
  const expectedSide = input.expectedSide;
  expectVideo(
    Array.isArray(input.numbers) &&
      input.numbers.length <= 50 &&
      (game.id || !input.numbers.length),
  );
  const eligible = game.id
    ? filmPeople(sql, { team_id: a.teamId, id: game.id })
    : new Set<string>();
  const prior = game.id
    ? sql
        .exec<{ person_id: string; number: number; goalie: number }>(
          `SELECT f.person_id,json_extract(f.report,'$.number') number,json_extract(f.report,'$.role')='goalie' goalie FROM game_film f JOIN games g ON f.game_id=g.id WHERE f.game_id=? AND ${filmDateAgrees}`,
          game.id,
        )
        .toArray()
    : [];
  if (game.id && game.kind === "scrimmage" && input.numbers.length)
    prior.push(...chartAssignments(sql, game.id));
  const visible = visiblePlayers(
    sql,
    a.userId,
    input.numbers.map((n) => n?.personId),
  );
  const used = new Set<number>();
  const numbers: Assignment["numbers"] = input.numbers.map((n) => {
    expectVideo(
      n &&
        int(n.number, 0, 99) &&
        !used.has(printKey(n.number, n.color)) &&
        eligible.delete(n.personId) &&
        visible.has(n.personId) &&
        typeof n.goalie === "boolean" &&
        !(n.goalie && game.kind === "scrimmage"),
      "Confirm one player and role for each jersey.",
    );
    used.add(printKey(n.number, n.color));
    const link = { number: n.number, personId: n.personId, goalie: n.goalie };
    if (competitive) {
      expectVideo(n.color === undefined, "Confirm both teams’ jersey colors.");
      return link;
    }
    expectVideo(validColor(n.color), "Confirm each player’s sweater color.");
    return { ...link, color: n.color };
  });
  if (game.id && game.kind !== "scrimmage") {
    // A secondary view has its own receipt. Do not silently change the
    // goalie or reuse their sweater when the rink recording arrives later.
    for (const p of cameraLinks(sql, a.teamId, game.id)) {
      expectVideo(
        p.side === expectedSide && numbers.every((n) => agrees(p, n)),
        "Check the goalie and jersey on the existing review.",
      );
    }
  }
  // A number-only report cannot decide between two sweaters. The
  // captain must confirm its owner in the very same assignment.
  for (const p of prior) {
    const matching = numbers.find((n) => n.personId === p.person_id);
    const other = numbers.some(
      (n) => n.number === p.number && n.personId !== p.person_id,
    );
    expectVideo(
      (!matching ||
        (matching.number === p.number && matching.goalie === !!p.goalie)) &&
        (!other || (!competitive && matching)),
      "Confirm the player and jersey in the existing report.",
    );
  }
  return {
    expectedSide,
    numbers,
    ...(competitive && { colors: colors(input.colors) }),
  };
}

function recordingRequest(
  r: Recording | undefined,
  env: Runtime,
  rink?: string,
) {
  if (!r) return;
  expectVideo(liveBarnAccess(env), "LiveBarn is unavailable.");
  expectVideo(r.view === "auto" || r.view === "pano");
  // Older clients can request a provider crop. All new jobs use one full-rink master.
  const recording = {
    venue: label(r.venue),
    surface: label(r.surface),
    view: "pano" as const,
  };
  expectVideo(atGameRink(recording, rink), "Choose the rink on the schedule.");
  return recording;
}

export function blocks(start: number, end: number) {
  return Math.ceil(end / 1800) - Math.floor(start / 1800);
}
function fixtureId(sql: Sql, a: CoachingActor, g: Fixture) {
  // A league merge reparents the game reference while preserving the original
  // receipt. Never mint a second authorization for the surviving schedule id.
  if (g.id) {
    const existing = sql
      .exec<{ fixture: string }>(
        `SELECT fixture FROM hone_jobs WHERE team_id=? AND game_id=?
      AND (request->>'$.goalieCamera') IS NULL
      AND state IN ('complete','reserved','running','uncertain')
      ORDER BY (state='uncertain') DESC,created DESC LIMIT 1`,
        a.teamId,
        g.id,
      )
      .toArray()[0];
    if (existing) return existing.fixture;
  }
  if (!g.id && !g.sessionId) {
    const prior = sql
      .exec<{ fixture: string }>(
        `SELECT fixture FROM hone_jobs WHERE team_id=?1 AND game_id IS NULL
      AND level IN('medium','deep') AND state IN('complete','reserved','running','uncertain')
      AND NOT ${recordOnly("hone_jobs")}
      AND ((?2 IS NOT NULL AND json_extract(request,'$.fixture.key')=?2)
        OR (starts_at=?3 AND ((home_ref=?4 AND away_ref=?5) OR (home_ref=?5 AND away_ref=?4))))
      ORDER BY (state='uncertain') DESC,created DESC LIMIT 1`,
        a.teamId,
        g.key ?? null,
        g.startsAt,
        g.home.id,
        g.away.id,
      )
      .toArray()[0];
    if (prior) return prior.fixture;
  }
  // Level and requesting side never identify a distinct recording.
  const base = JSON.stringify(
    g.sessionId
      ? ["ice", g.sessionId]
      : g.id
        ? ["game", g.id]
        : g.key
          ? ["league", g.key]
          : ["scout", g.startsAt, ...[g.home.id, g.away.id].sort()],
  );
  const revisions = sql
    .exec<{ n: number }>(
      `SELECT count(DISTINCT fixture) n FROM hone_jobs WHERE team_id=? AND state='withdrawn' AND json_extract(fixture,'$[0]')=?`,
      a.teamId,
      base,
    )
    .one().n;
  return JSON.stringify([base, revisions]);
}

type Decision = {
  quote: BudgetQuote;
  charge?: CreditCharge;
  dispatch?: VideoDispatch;
  game?: Fixture;
};
/** The caller pairs admission and the hold in a single transaction. */
export function admit(
  sql: Sql,
  a: CoachingActor,
  env: Runtime,
  raw: unknown,
  teams: TeamRef[],
  commit: boolean,
  ceiling?: unknown,
  ice?: IceEvent,
  payer?: Payer,
): Decision {
  if (ice) iceAccess(sql, a);
  else mediaPermission(sql, a);
  const input = raw as RunRequest;
  if (ice) {
    expectVideo(iceRink(ice), "Recording unavailable for this rink.");
    expectVideo(
      input &&
        /^[a-f0-9]{32}$/.test(ice.id) &&
        (ice.kind === "stick-puck" || ice.kind === "drop-in") &&
        JSON.stringify(input) === JSON.stringify(iceRequest(input.id, ice)),
    );
  } else {
    expectVideo(
      input &&
        typeof input === "object" &&
        ![
          "sessionId",
          "sessionKind",
          "personal",
          "openIce",
          "sessionStart",
          "sessionEnd",
          "goalieCamera",
          "cameraSession",
          "cameraSyncMs",
        ].some((key) => Object.hasOwn(input, key)),
    );
  }
  return consider(
    sql,
    a,
    env,
    input,
    teams,
    commit,
    ceiling,
    ice ? { ice, payer } : undefined,
  );
}

// Only server-built, single-angle requests can use automatic admission.
export function admitCamera(
  storage: DurableObjectStorage,
  a: CoachingActor,
  env: Runtime,
  id: unknown,
) {
  const { sql } = storage;
  const input = cameraRequest(storage, a, id);
  if (!input) return;
  const { dispatch } = consider(
    sql,
    a,
    env,
    input.request,
    [],
    true,
    undefined,
    { camera: input.camera },
  );
  expectVideo(dispatch, "This clip has already been submitted.");
  return dispatch;
}

/** A Captain's or an Alternate's answer to a held clip. Yes orders it with
 * the team paying, once; a second answer of the same kind does nothing. A
 * refused order leaves the clip waiting. The player's position stays as it is. */
export function answerGoalie(
  storage: DurableObjectStorage,
  a: CoachingActor,
  env: Runtime,
  id: unknown,
  yes: unknown,
): { dispatch?: VideoDispatch; discard?: string } {
  const { sql } = storage;
  cameraPermission(sql, a);
  expectVideo(a.staff && isMutationId(id) && typeof yes === "boolean");
  const [row] = sql
    .exec<{ held: string; camera: string; created: number }>(
      "SELECT held,goalie_camera camera,created FROM hone_uploads WHERE team_id=? AND id=? AND held IS NOT NULL AND completed IS NOT NULL",
      a.teamId,
      id,
    )
    .toArray();
  expectVideo(row, "Clip unavailable.");
  const answer = yes ? "yes" : "no";
  if (row.held === answer) return {};
  expectVideo(row.held === "waiting", "This clip was already answered.");
  if (!yes) {
    sql.exec("UPDATE hone_uploads SET held='no' WHERE id=?", id);
    return { discard: uploadPath(a.guildId, a.teamId, id, true) };
  }
  expectVideo(row.created >= a.now - HELD_FOR, "Clip unavailable.");
  const { startsAt, endsAt, held, staff, ...asked } = JSON.parse(
    row.camera,
  ) as Camera;
  // A start corrected while the clip waited moves the offset, so the clip keeps its real time.
  const [game] = sql
    .exec<{ startsAt: number; endsAt: number }>(
      "SELECT starts_at startsAt,ends_at endsAt FROM games WHERE id=? AND team_id=?",
      asked.gameId,
      a.teamId,
    )
    .toArray();
  if (game) {
    asked.offset += startsAt - game.startsAt;
    expectVideo(
      asked.offset >= 0 &&
        asked.offset + asked.seconds <= game.endsAt - game.startsAt,
      "This session changed. Choose the clip again.",
    );
  }
  const camera = cameraInput(storage, a, asked);
  // The order is the Captain's from here, and its file is read like a new one.
  sql.exec(
    "UPDATE hone_uploads SET held='yes',owner=?,created=?,goalie_camera=? WHERE id=?",
    a.userId,
    a.now,
    JSON.stringify(camera),
    id,
  );
  return { dispatch: admitCamera(storage, a, env, id) };
}

export type FilmSkip =
  Missing | "credits" | "reviewed" | "long" | "unavailable";
type AutoOrder =
  | { dispatch: VideoDispatch; reason?: never }
  | { reason: FilmSkip; dispatch?: never };
const HOUR = 3600;
/** No order later than this: LiveBarn's own retention time is not known. A
 * skipped game is asked again after `FILM_RETRY`. */
export const FILM_KEPT = 48 * HOUR;
export const FILM_RETRY = 6 * HOUR;
/** Order a finished game's film by itself, at most once a game, from the team's
 * monthly credits. Everything is read and written in one transaction. Undefined
 * means there is nothing to do now. */
export function admitGame(
  storage: DurableObjectStorage,
  env: Runtime,
  { guildId, teamId, gameId }: Record<"guildId" | "teamId" | "gameId", string>,
  now: number,
): AutoOrder | undefined {
  const { sql } = storage;
  return storage.transactionSync((): AutoOrder | undefined => {
    const settings = lineupSettings(sql, teamId);
    if (
      isReviewGuild(guildId) ||
      halted(storage.kv) ||
      !teamOn({ storage }) ||
      teamBroken({ storage }) ||
      !settings.honePlusEnabled ||
      !settings.filmAuto ||
      !liveBarnAccess(env) ||
      !filmReady(env)
    )
      return;
    const game = sql
      .exec<GameRow>(
        `SELECT g.* FROM games g JOIN team_hone h ON h.team_id=g.team_id
         JOIN teams t ON t.id=g.team_id AND t.archived_at IS NULL
         WHERE g.team_id=? AND g.id=? AND g.archived_at IS NULL AND g.status IN ('scheduled','final')
         AND g.kind IN ('game','playoff','scrimmage') AND g.ends_at>h.film_from
         AND ${keptUntil("g", storage.kv.get<Span>("film-hold"))}>=?
         AND ${recordedBy("g")}<=? AND ${askAgain("g")}<=?`,
        teamId,
        gameId,
        now,
        now,
        now,
      )
      .toArray()[0];
    if (!game) return;
    const row = sql
      .exec<{
        job: string | null;
        reason: string | null;
        attempts: number;
        at: number;
        again: number | null;
      }>(
        `SELECT a.job,a.reason,a.attempts,a.at,${unbought("j")} again FROM hone_film_auto a
         LEFT JOIN hone_jobs j ON j.id=a.job WHERE a.team_id=? AND a.game_id=?`,
        teamId,
        gameId,
      )
      .toArray()[0];
    if (
      row &&
      ((row.reason && row.at > now - FILM_RETRY) ||
        (row.job && (!row.again || row.attempts >= 3)))
    )
      return;
    // Any review of this game, ordered by anyone, closes it. Only one that cost
    // nothing leaves it open: cancelled, or an automatic order that failed.
    if (
      sql
        .exec(
          `SELECT 1 FROM hone_jobs o WHERE team_id=? AND game_id=?
           AND request->>'$.goalieCamera' IS NULL
           AND NOT (${unbought("o")} AND (o.state='cancelled' OR o.owner='auto'))`,
          teamId,
          gameId,
        )
        .toArray().length
    )
      return;
    const skip = (reason: FilmSkip) => {
      sql.exec(
        `INSERT INTO hone_film_auto(team_id,game_id,reason,at) VALUES(?,?,?,?)
         ON CONFLICT(team_id,game_id) DO UPDATE SET reason=excluded.reason,at=excluded.at`,
        teamId,
        gameId,
        reason,
        now,
      );
      return { reason };
    };
    // The same game entered twice is bought once.
    if (sheetReview(sql, game)) return skip("reviewed");
    const facts = gameFacts(sql, game);
    if ("missing" in facts) return skip(facts.missing);
    const sheet =
      game.kind === "scrimmage"
        ? { listed: true, numbers: [] }
        : sheetJerseys(sql, game);
    const balance = creditBalance(sql, { teamId, userId: null }, now);
    const price =
      features[game.kind === "scrimmage" ? "scrimmage" : "game"].credits;
    // Extra credits are spent only by a person.
    if (balance.available - balance.grantBalance < price)
      return skip("credits");
    const actor: CoachingActor = {
      guildId,
      teamId,
      userId: "auto",
      now,
      staff: true,
      admin: false,
      review: false,
    };
    const { recording, expectedSide, colors } = facts;
    const attempt = (numbers: Assignment["numbers"]) =>
      storage.transactionSync(() =>
        consider(
          sql,
          actor,
          env,
          {
            id: crypto.randomUUID(),
            gameId,
            level: "own",
            feeds: [],
            recording,
            assignment: { expectedSide, numbers, ...(colors && { colors }) },
          },
          [],
          true,
          undefined,
          { auto: true },
        ),
      );
    // A goalie camera review may disagree with the sheet: leave that player out.
    const links = cameraLinks(sql, teamId, gameId);
    const numbers = sheet.numbers.filter((n) =>
      links.every((p) => agrees(p, n)),
    );
    let decision: Decision;
    try {
      try {
        decision = attempt(numbers);
      } catch (error) {
        // Whatever else disagrees with the sheet: name nobody.
        if (
          !(error instanceof InputError) ||
          error instanceof LongFilmError ||
          !numbers.length
        )
          throw error;
        decision = attempt([]);
      }
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      return skip(error instanceof LongFilmError ? "long" : "unavailable");
    }
    // Without a dispatch, a standing review already answers for this game.
    const { dispatch } = decision;
    if (dispatch && game.kind !== "scrimmage")
      prepareNames(sql, game, dispatch);
    const job = dispatch?.id ?? decision.quote.jobId;
    sql.exec(
      `INSERT INTO hone_film_auto(team_id,game_id,job,at) VALUES(?,?,?,?)
       ON CONFLICT(team_id,game_id) DO UPDATE SET job=excluded.job,reason=NULL,at=excluded.at,
       attempts=attempts+(job IS NOT NULL)`,
      teamId,
      gameId,
      job,
      now,
    );
    return dispatch && { dispatch };
  });
}

/** Order the reading of another team's game for its record alone: no plays, no
 * credits and nothing for OpenAI. The caller has chosen the game and kept within
 * its limits. Undefined when nothing is ordered: it cannot be now, or this game
 * was bought already. */
export function orderRecord(
  storage: DurableObjectStorage,
  env: Runtime,
  { guildId, teamId }: Record<"guildId" | "teamId", string>,
  game: ScoutGame,
  now: number,
): VideoDispatch | undefined {
  const { sql } = storage;
  const { venue, surface, startsAt } = game;
  const sheet = venue && surface ? iceRink({ venue, surface }) : undefined;
  const endsAt = startsAt + game.minutes * 60;
  return storage.transactionSync(() => {
    if (
      !sheet ||
      endsAt > now ||
      !int(game.minutes, 1, rinkFilmMinutes) ||
      isReviewGuild(guildId) ||
      halted(storage.kv) ||
      !teamOn({ storage }) ||
      teamBroken({ storage }) ||
      !lineupSettings(sql, teamId).honePlusEnabled ||
      !liveBarnAccess(env) ||
      !filmReady(env)
    )
      return;
    const id = crypto.randomUUID();
    // Its own fixture, so that a review a person orders never joins it.
    const fixture = JSON.stringify(["record", game.key]);
    // Bought, or still being read: asking again writes nothing.
    if (
      sql
        .exec(
          "SELECT 1 FROM hone_budget_jobs WHERE team_id=? AND fixture_id=? AND (completed=1 OR actual IS NULL)",
          teamId,
          fixture,
        )
        .toArray().length
    )
      return;
    const quote = holdBudget(
      sql,
      {
        teamId,
        jobId: id,
        fixtureId: fixture,
        level: "medium",
        minutes: game.minutes,
        feeds: 1,
        downloads: blocks(startsAt, endsAt),
        rankedClips: 0,
      },
      now,
      true,
    );
    const request: VideoDispatch["request"] = {
      id,
      level: "medium",
      recordOnly: true,
      feeds: [],
      recording: { venue: sheet.venue, surface: sheet.surface, view: "pano" },
      assignment: { expectedSide: "home", numbers: [] },
      fixture: {
        key: game.key,
        home: game.home,
        away: game.away,
        startsAt,
        minutes: game.minutes,
      },
    };
    sql.exec(
      `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,
      home_ref,away_ref,home_name,away_name,our_side,request,quote)
      VALUES(?,?,NULL,?,'medium','game','auto','reserved',?,?,?,?,?,?,?,?,NULL,?,?)`,
      id,
      teamId,
      fixture,
      now,
      now,
      startsAt,
      endsAt,
      game.home,
      game.away,
      game.homeName,
      game.awayName,
      JSON.stringify(request),
      JSON.stringify(quote),
    );
    return {
      guildId,
      teamId,
      id,
      kind: "game",
      startsAt,
      endsAt,
      level: "medium",
      request,
      quote,
    };
  });
}

function consider(
  sql: Sql,
  a: CoachingActor,
  env: Runtime,
  input: RunRequest,
  teams: TeamRef[],
  commit: boolean,
  ceiling: unknown,
  source?:
    | { camera: Camera; ice?: never; payer?: never }
    | { ice: IceEvent; payer?: Payer; camera?: never }
    // Set only by admitGame; nothing a client sends reaches it.
    | { auto: true; ice?: never; payer?: never; camera?: never },
): Decision {
  const { ice, camera, payer } = source ?? {};
  const auto = !!source && "auto" in source;
  expectVideo(
    input &&
      isMutationId(input.id) &&
      ["own", "medium", "deep"].includes(input.level) &&
      input.assignment &&
      ["home", "away"].includes(input.assignment.expectedSide) &&
      Array.isArray(input.feeds) &&
      input.feeds.length <= 12,
  );
  const ready = filmReady(env);
  expectVideo(ready, "Video processing is unavailable.");
  const game = event(sql, a, input, teams, ice ?? camera?.session);
  expectVideo(
    input.skills === undefined ||
      (input.skills === true &&
        input.level === "own" &&
        game.kind === "practice"),
  );
  const plan =
    filmPlans[
      input.level !== "own"
        ? input.level
        : ice?.kind === "drop-in"
          ? "game"
          : input.skills
            ? "skills"
            : game.kind === "scrimmage" || game.kind === "practice"
              ? game.kind
              : "game"
    ];
  const seconds = game.endsAt - game.startsAt;
  expectVideo(
    int(seconds, 1, 180 * 60) &&
      game.endsAt <= a.now &&
      game.startsAt >= a.now - 180 * 86400,
    "Choose a completed game from the last 180 days.",
  );
  const clip = camera && cameraBudget(a, input.id, camera);
  const fixture = clip?.fixtureId ?? fixtureId(sql, a, game);
  // A private open-ice upload has no game sheet. cameraRequest built the
  // single assignment after rechecking this member and the listing.
  const scope = camera?.session
    ? input.assignment
    : assignment(sql, a, game, input.assignment);
  const key = { teamId: a.teamId, jobId: input.id };
  const alias = priorAlias(sql, key, fixture, input.level);
  if (alias) return { quote: alias };
  const old = sql
    .exec<{
      id: string;
      fixture: string;
      level: string;
      state: string;
      request: string;
      updated: number;
      quote: string;
      cache: number;
    }>(
      `SELECT id,fixture,level,state,request,updated,
     coalesce((SELECT actual FROM hone_budget_jobs b WHERE b.job_id=j.id AND b.team_id=j.team_id),quote) quote,
     cache FROM hone_jobs j WHERE team_id=?1 AND (id=?2 OR
     (fixture=?3 AND state IN('complete','reserved','running','uncertain'))) ORDER BY (id=?2) DESC, (level='deep') DESC,created DESC LIMIT 1`,
      a.teamId,
      input.id,
      fixture,
    )
    .toArray()[0];
  // The same order again gets its receipt, whoever was forgotten since.
  if (old?.id !== input.id) checkForgotten(sql, a.userId, scope.numbers);
  if (old) {
    expectVideo(
      old.fixture === fixture && (!game.id || old.level === "own"),
      "That request belongs to another game.",
    );
    if (
      old.id === input.id ||
      !(old.level === "medium" && input.level === "deep")
    ) {
      if (["failed", "cancelled", "withdrawn"].includes(old.state))
        throw new InputError("Start a new review.");
      if (commit && old.id !== input.id)
        return { quote: bindDuplicate(sql, key, old.id, input.level) };
      return {
        quote: { ...(JSON.parse(old.quote) as BudgetQuote), duplicate: true },
      };
    }
    expectVideo(
      old.state === "complete" &&
        int(old.cache, 1, scoutCacheLimit) &&
        old.updated > a.now - 6 * 86400,
      "No additional clips are available for this game.",
    );
    const before = JSON.parse(old.request) as RunRequest;
    // Avoid relabelling the cached packet on an upgrade.
    expectVideo(
      JSON.stringify(before.assignment.colors) ===
        JSON.stringify(scope.colors) &&
        before.assignment.expectedSide === scope.expectedSide &&
        before.fixture?.startsAt === game.startsAt &&
        before.fixture?.minutes === (game.endsAt - game.startsAt) / 60 &&
        before.fixture?.home === game.home.id &&
        before.fixture.away === game.away.id,
      "Use the original home and away assignments.",
    );
  }
  // Only a team's own game has a rink to hold a recording to; ice and camera requests are built here.
  const recording = old
    ? undefined
    : recordingRequest(
        input.recording,
        env,
        source && !auto ? undefined : game.rink,
      );
  const downloads = recording ? blocks(game.startsAt, game.endsAt) : 0;
  const ids = new Set<string>();
  let size = 0,
    duration = recording ? seconds : 0;
  const feeds = (old ? [] : input.feeds).map((f) => {
    expectVideo(
      f &&
        isMutationId(f.id) &&
        !ids.has(f.id) &&
        int(f.offset, -1800, seconds) &&
        int(f.seconds, 1, 14400) &&
        f.offset + f.seconds <= seconds + 1800,
    );
    expectVideo(
      f.angle === "rink" ||
        (f.angle === "goalie" &&
          (camera?.session || (game.kind !== "scrimmage" && !!game.id))),
      "Use a rink view for this game.",
    );
    expectVideo(
      f.panorama === undefined || (f.angle === "rink" && f.panorama === true),
    );
    ids.add(f.id);
    duration += f.seconds;
    size += checkedBytes(sql, a, f.id, input.level, !!camera);
    return {
      id: f.id,
      offset: f.offset,
      seconds: f.seconds,
      angle: f.angle,
      ...(f.panorama && { panorama: true as const }),
      ...(camera && f.held && { held: true as const }),
    };
  });
  expectVideo(
    (duration > 0 || old) &&
      duration <= 14400 &&
      size <= SOURCE_LIMIT &&
      downloads + feeds.length <= 12,
    "Choose up to four hours of footage.",
  );
  const level = input.level;
  // The team's own game from the rink's recording gets advice from its record.
  // Uploads, goalie cameras and a person's session are still read as clips.
  const advice =
    !old &&
    !camera &&
    !ice &&
    !!recording &&
    !feeds.length &&
    level === "own" &&
    game.kind !== "practice";
  // The Workshop keeps the account mapping solely in hone_numbers. Private
  // sessions need an independent record of the color confirmed for each role.
  const request: VideoDispatch["request"] = {
    id: input.id,
    level,
    ...(input.skills && { skills: true }),
    ...(camera && { goalieCamera: camera.staff ? "gameday" : "player" }),
    ...(camera?.syncMs && { cameraSyncMs: camera.syncMs }),
    feeds,
    recording,
    assignment: {
      ...scope,
      numbers: scope.numbers.map(({ number, goalie, color }) => ({
        number,
        goalie,
        ...(color !== undefined && { color }),
      })),
    },
    ...(camera?.session
      ? { cameraSession: camera.session }
      : ice
        ? {
            sessionId: ice.id,
            sessionKind: ice.kind,
            sessionStart: ice.startsAt,
            sessionEnd: ice.endsAt,
            ...(!a.staff && { personal: true as const }),
          }
        : game.id
          ? { gameId: game.id }
          : {
              fixture: {
                ...(game.key && { key: game.key }),
                home: game.home.id,
                away: game.away.id,
                startsAt: game.startsAt,
                minutes: seconds / 60,
              },
            }),
  };
  // Sum the actual feed lengths, including partial blocks. The ledger's
  // duration is in ceil minutes. Every downloaded block counts separately.
  const billing: BudgetRequest = clip ?? {
    teamId: a.teamId,
    jobId: input.id,
    fixtureId: fixture,
    level,
    downloads,
    minutes: Math.max(1, Math.ceil(duration / 60)),
    feeds: 1,
    // One shared clock, even when camera feeds overlap. A cached upgrade
    // can examine only the retained cuts from the previous pass.
    ...(advice && { advice }),
    ...(!old &&
      !advice && {
        screenWindows: Math.ceil(seconds / 8),
        profile: plan.profile,
        rankedClips: plan.clips,
      }),
    // The ledger subtracts already reviewed clips from this fixture total.
    // Only count extras the processor actually saved in the private packet.
    ...(old && {
      rankedClips: (JSON.parse(old.quote) as BudgetQuote).clips + old.cache,
    }),
  };
  const quote = (commit ? holdBudget : quoteBudget)(sql, billing, a.now, ready);
  expectVideo(quote.clips > 0, "No new clips qualify for review.");
  expectVideo(!old || (quote.upgrade && quote.clips <= old.cache));
  if (quote.duplicate) return { quote };
  // The hold above is taken back with the caller's transaction. An upload not
  // marked as the whole rink is searched as one picture, not in parts: several
  // times faster, so this limit is not its limit.
  const rinkFilm = feeds.reduce(
    (total, f) => total + (f.panorama ? f.seconds : 0),
    recording ? seconds : 0,
  );
  const likely = likelyRinkFilmMinutes * 60;
  const long = rinkFilm > rinkFilmMinutes * 60;
  // Here film from every camera counts, and a rink upload need not be marked:
  // it may be the whole rink.
  const limited = duration > likely && filmLimited(sql, a);
  if (long || limited)
    throw new LongFilmError(
      ice
        ? "session"
        : recording && !game.id && !game.key
          ? "choose"
          : "upload",
      limited,
    );
  const charge = filmCharge(a, quote, {
    kind: game.kind,
    skills: input.skills,
    goalieSeconds: camera?.seconds,
    sessionKind: ice?.kind,
    payer,
  });
  if (!commit) return { quote, game, charge };
  expectVideo(quote.state === "held");
  expectVideo(
    camera ||
      auto ||
      (typeof ceiling === "number" &&
        Number.isSafeInteger(ceiling) &&
        quote.totalMicros <= ceiling),
    "Availability changed. Check the video again.",
  );
  checkFilmCredits(sql, a, charge, true);
  const { teamId, guildId } = a;
  const dispatch: VideoDispatch = {
    teamId,
    guildId,
    id: input.id,
    kind: game.kind,
    startsAt: game.startsAt,
    endsAt: game.endsAt,
    level,
    request,
    quote,
    ...(old && { previous: old.id }),
  };
  sql.exec(
    `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,
    home_ref,away_ref,home_name,away_name,our_side,request,quote)
    VALUES(?,?,?,?,?,?,?,'reserved',?,?,?,?,?,?,?,?,?,?,?)`,
    input.id,
    teamId,
    game.id ?? null,
    fixture,
    level,
    game.kind,
    a.userId,
    a.now,
    a.now,
    game.startsAt,
    game.endsAt,
    game.home.id,
    game.away.id,
    game.home.name,
    game.away.name,
    game.side,
    JSON.stringify(
      scope.colors
        ? { ...request, assignment: { ...scope, numbers: [] } }
        : request,
    ),
    JSON.stringify(quote),
  );
  for (const { number, personId, goalie, color } of scope.numbers)
    sql.exec(
      "INSERT INTO hone_numbers(job,person_id,number,goalie,color) VALUES(?,?,?,?,?)",
      input.id,
      personId,
      number,
      Number(goalie),
      color ?? 0,
    );
  for (const f of feeds)
    sql.exec("UPDATE hone_uploads SET job=? WHERE id=?", input.id, f.id);
  return { dispatch, quote, charge };
}
