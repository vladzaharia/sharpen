import { checkFilmCredits, type Payer } from "../../credits/film";
import { sha256Hex } from "../../sha256";
import type { IceEvent } from "../../stick-puck/film-calendar";
import { admit } from "./admission";
import { type BudgetQuote, budgetMonth } from "./budget";
import { BudgetError } from "./budget-pricing";
import { expectVideo } from "./evidence";
import { gameJerseys } from "./game-jerseys";
import { iceAccess } from "./ice-source";
import { allowances, mediaPermission, type Runtime } from "./resources";
import type { ScoutGame, ScoutTeam } from "./scout";
import { chartAssignments } from "./scrimmage-conflicts";
import type {
  RunRequest,
  VideoCheck,
  VideoDispatch,
  VideoReview,
} from "./video-api";
import type { CoachingActor } from "./view";

const digest = (value: unknown) =>
  sha256Hex(new TextEncoder().encode(JSON.stringify(value)));
const changed = "Availability changed. Check the video again.";

type Approval = {
  confirmation: string;
  expires: number;
  request: string;
  checked: string[];
  completed?: VideoCheck[];
};

// An approval covers the people behind the selected jerseys as they
// stood at preview time. Keep account and report data inside this digest.
function assignmentState(sql: SqlStorage, who: CoachingActor, r: RunRequest) {
  const { gameId, assignment } = r;
  if (!gameId || !assignment.numbers.length) return;
  const selected = JSON.stringify(assignment.numbers.map((n) => n.personId));
  const players = sql
    .exec(
      `SELECT p.id,p.number,f.discord_id,report.report,
       (SELECT max(id) FROM team_audit WHERE team_id=g.team_id AND after=g.id
         AND subject='film-correction' AND person_id=p.id) AS correction
     FROM games g JOIN people p ON p.id IN (SELECT value FROM json_each(?2))
     LEFT JOIN profiles f ON f.person_id=p.id
     LEFT JOIN game_film report ON report.person_id=p.id AND report.game_id=g.id
     WHERE g.id=?1 ORDER BY p.id`,
      gameId,
      selected,
    )
    .toArray();
  // Include the linked league slot, even if the new occupant would wear the
  // same number. Changes to unselected jerseys do not invalidate a correction.
  const proposals =
    gameJerseys(sql, who, [gameId])
      .get(gameId)
      ?.filter(({ player }) =>
        assignment.numbers.some(
          (n) =>
            n.personId === player.personId ||
            n.number === Number(player.number),
        ),
      ) ?? [];
  return [
    players,
    chartAssignments(sql, gameId),
    ...(proposals.length ? [proposals] : []),
  ];
}

function check(request: RunRequest, q: BudgetQuote, credits = 0): VideoCheck {
  const {
    duplicate,
    upgrade,
    clips,
    downloads,
    downloadMinutes,
    footageMinutes,
  } = q;
  return {
    id: request.id,
    credits,
    level: request.level,
    duplicate,
    upgrade,
    clips,
    downloads,
    downloadMinutes,
    footageMinutes,
  };
}

function capacity(
  quotes: BudgetQuote[],
  budget: ReturnType<typeof allowances>["budget"],
) {
  const remaining = budget.remaining;
  if (!remaining) return;
  const active = quotes.filter((q) => !q.duplicate);
  const sum = (key: keyof typeof remaining) =>
    active.reduce((n, q) => n + q[key], 0);
  if (
    sum("downloads") > remaining.downloads ||
    sum("downloadMinutes") > remaining.downloadMinutes ||
    sum("footageMinutes") > remaining.footageMinutes
  )
    throw new BudgetError("allowance");
}

/** Run inside the Workshop transaction. Only a random confirmation and the
 * observable scope leave the server. A newer preview replaces the actor's
 * previous one for this team, without reserving a download or retaining a roster. */
export function reviewOrder(
  storage: DurableObjectStorage,
  who: CoachingActor,
  env: Runtime,
  teams: ScoutTeam[],
  input: unknown,
  confirm?: unknown,
  schedule: readonly (ScoutGame | undefined)[] = [],
  ice?: IceEvent,
  asked?: Payer,
): { result: VideoReview; dispatch: VideoDispatch[] } {
  const { sql, kv } = storage;
  const { guildId, teamId, userId, now } = who;
  if (ice) iceAccess(sql, who);
  else mediaPermission(sql, who);
  expectVideo(Array.isArray(input) && input.length > 0 && input.length <= 10);
  const requests = input as RunRequest[];
  if (ice) expectVideo(requests.length === 1);
  expectVideo(new Set(requests.map((r) => r?.id)).size === requests.length);
  if (requests.length > 1)
    expectVideo(
      requests.every(
        (r) =>
          r?.level !== "own" &&
          r?.recording &&
          Array.isArray(r.feeds) &&
          r.feeds.length === 0,
      ),
      "Choose scouting games with recordings.",
    );
  const payer = asked === undefined ? (who.staff ? "team" : "player") : asked;
  expectVideo(payer === "player" || (payer === "team" && who.staff));
  const owner = ice ? ["ice", who.staff, who.personId] : [];
  const key = `hone:review:${digest([guildId, teamId, userId, ...owner])}`;
  const request = digest([
    budgetMonth(now),
    payer,
    requests,
    ...(ice ? [ice.id, ice.kind, ice.startsAt, ice.endsAt] : []),
  ]);
  const pending = confirm === undefined ? undefined : kv.get<Approval>(key);
  if (confirm !== undefined) {
    expectVideo(
      pending &&
        pending.confirmation === confirm &&
        pending.request === request &&
        pending.expires > now,
      changed,
    );
    if (pending.completed)
      return {
        result: {
          teamId,
          confirmation: pending.confirmation,
          payer,
          games: pending.completed.map((g) => ({
            ...g,
            duplicate: true,
            credits: 0,
          })),
        },
        dispatch: [],
      };
  }
  const decisions = requests.map((r) =>
    admit(sql, who, env, r, teams, false, undefined, ice, payer),
  );
  const quotes = decisions.map((d) => d.quote);
  // LiveBarn debits a whole half hour. Two different games on the same
  // sheet can share that block even when their playing times don't overlap.
  // Refuse the batch before holding either game. Existing results and
  // cached upgrades make no recording request.
  const blocks = new Set<string>();
  const checked = decisions.map(({ game, quote, charge }, i) => {
    const r = requests[i] as RunRequest;
    if (!quote.duplicate && quote.downloads && game && r.recording) {
      const sheet = [r.recording.venue, r.recording.surface].map((s) =>
        s.trim().replace(/\s+/g, " ").toLowerCase(),
      );
      for (
        let block = Math.floor(game.startsAt / 1800);
        block * 1800 < game.endsAt;
        block++
      ) {
        const key = JSON.stringify([...sheet, block]);
        expectVideo(
          !blocks.has(key),
          "Two games share a LiveBarn recording. Choose one of them.",
        );
        blocks.add(key);
      }
    }
    return digest([
      game,
      quote,
      charge,
      !quote.duplicate && assignmentState(sql, who, r),
      ...(schedule[i] ? [schedule[i]] : []),
    ]);
  });
  expectVideo(
    new Set(quotes.map((q) => q.fixtureId)).size === quotes.length,
    "Choose each game once.",
  );
  capacity(quotes, allowances(sql, who, env).budget);
  // One approval covers one account. Preflight the entire order again at
  // confirmation, before any of its games can reserve credits or start.
  const charges = decisions.flatMap(({ charge }) => (charge ? [charge] : []));
  const first = charges[0];
  if (first) {
    expectVideo(
      charges.every(
        (c) =>
          c.teamId === teamId &&
          c.userId === (payer === "team" ? null : userId),
      ),
      changed,
    );
    // A Captain or Alternate is quoted open ice the account cannot cover, so
    // that they can pick the other one. The confirmation checks it again.
    if (!ice || !who.staff || confirm !== undefined)
      checkFilmCredits(
        sql,
        who,
        { ...first, amount: charges.reduce((n, c) => n + c.amount, 0) },
        false,
      );
  }
  const confirmation = pending?.confirmation ?? crypto.randomUUID();
  const dispatch: VideoDispatch[] = [];
  const games = quotes.map((quote, i) => {
    const r = requests[i] as RunRequest;
    const tight = decisions[i]?.tight && { tight: true as const };
    if (!pending)
      return { ...check(r, quote, decisions[i]?.charge?.amount), ...tight };
    // Re-evaluate the whole batch before any runner is woken. A concurrent
    // duplicate is harmless. Replacing an existing game with new work is not.
    expectVideo(quote.duplicate || pending.checked[i] === checked[i], changed);
    const held = admit(
      sql,
      who,
      env,
      r,
      teams,
      true,
      quote.totalMicros,
      ice,
      payer,
    );
    if (held.dispatch) {
      expectVideo(
        !quote.duplicate && held.quote.clips === quote.clips,
        changed,
      );
      dispatch.push(held.dispatch);
    }
    return { ...check(r, held.quote, held.charge?.amount), ...tight };
  });
  const approval: Approval = pending
    ? { ...pending, checked: [], completed: games }
    : { confirmation, request, expires: now + 15 * 60, checked };
  kv.put(key, approval);
  return { result: { teamId, payer, confirmation, games }, dispatch };
}
