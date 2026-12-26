import { ANSWERS_CLOSED, CA_ONLY, SEAT } from "../copy";
import { enqueueNotice } from "../core/delivery";
import { gameDateTime } from "../core/game-clock";
import { InputError } from "../errors";
import { noMentions } from "../protocol";
import { type Answerer, answersOpen, seated } from "./availability";
import { refreshGameCard } from "./card-post";
import { suspendedAmong } from "./eligibility";
import { onGameMerged } from "./league/game-merged";
import { playerKind, skaterPositions } from "./positions";
import { publishSpare, rosterAnswered } from "./roster";
import { gameSettings } from "./settings";

type Sql = Pick<SqlStorage, "exec">;

/** Who among these people is suspended for the game: the one filter every seat, count and lineup reads. */
export { suspendedAmong };

/** Which maximum a player counts against: Goalie when Goalie is their first position on that team. */
export type Seat = "skater" | "goalie";
/** Goalies settle first: a goalie spot is the one a game cannot do without. */
const SEATS: readonly Seat[] = ["goalie", "skater"];
const KEY = { skater: "skaters", goalie: "goalies" } as const;

export type Waiter = {
  personId: string;
  kind: Seat;
  /** First choice: "G" for a goalie, C, W or D for a skater, "S" for a skater with no ranking. */
  position: string;
  /** One-based place on that seat's waitlist. */
  place: number;
};
export type SeatMove = {
  personId: string;
  kind: Seat;
  /** Published as a Spare because the lineup was already out. */
  spare: boolean;
};

type Game = {
  id: string;
  team_id: string;
  starts_at: number;
  status: string;
  archived_at: number | null;
  time_zone: string;
};
type HeldRow = {
  person_id: string;
  wait_seq: number | null;
  guest: number;
  reconfirm: number;
  seat: Seat;
};

function findGame(sql: Sql, gameId: string): Game {
  const game = sql
    .exec<Game>(
      "SELECT id, team_id, starts_at, status, archived_at, time_zone FROM games WHERE id = ?",
      gameId,
    )
    .toArray()[0];
  if (!game) throw new InputError("Game not found.");
  return game;
}

export const seatOf = (sql: Sql, personId: string, teamId: string): Seat =>
  playerKind(sql, personId, teamId) === "goalie" ? "goalie" : "skater";

/** The seat someone takes in a game: a sub the kind of the ask they accepted, anyone else their own on the team. */
export function seatIn(
  sql: Sql,
  game: { id: string; team_id: string },
  personId: string,
  guest: boolean,
): Seat {
  const asked = guest
    ? sql
        .exec<{ kind: Seat }>(
          "SELECT a.kind FROM sub_ask_people p JOIN sub_asks a ON a.id = p.ask_id WHERE a.game_id = ? AND p.person_id = ? AND p.state = 'accepted' ORDER BY p.answered_at DESC LIMIT 1",
          game.id,
          personId,
        )
        .toArray()[0]?.kind
    : undefined;
  return asked ?? seatOf(sql, personId, game.team_id);
}

/** The team's maximums after inheritance; null is no maximum, so nobody waits. */
export function maximums(
  sql: Sql,
  teamId: string,
): { skaters: number | null; goalies: number | null } {
  const settings = gameSettings(sql, teamId);
  return { skaters: settings.max_skaters, goalies: settings.max_goalies };
}

/** Every In held for the game, a reconfirm included (it keeps its place), playing first, then the waitlist in order; `suspended` marks a player the gate excludes. */
const heldAll = (
  sql: Sql,
  game: Game,
): (HeldRow & { suspended: boolean })[] => {
  const rows = sql
    .exec<Omit<HeldRow, "seat">>(
      "SELECT person_id, wait_seq, guest, reconfirm FROM availability WHERE game_id = ? AND status = 'in' ORDER BY wait_seq, first_set_at, person_id",
      game.id,
    )
    .toArray();
  const out = suspendedAmong(
    sql,
    game.id,
    rows.map((row) => row.person_id),
  );
  return rows.map((row) => ({
    ...row,
    suspended: out.has(row.person_id),
    seat: seatIn(sql, game, row.person_id, row.guest === 1),
  }));
};

/** The In rows that count: a player suspended for the game holds no seat and no place (18.7); a stored place or seat comes back when the suspension ends, and nobody is removed to make room. */
const held = (sql: Sql, game: Game): HeldRow[] =>
  heldAll(sql, game).filter((row) => !row.suspended);

/** For a goalie on the waitlist: the maximum and who is in net. */
export function netsTaken(sql: Sql, gameId: string, personId: string) {
  const game = findGame(sql, gameId);
  const rows = held(sql, game);
  const max = maximums(sql, game.team_id).goalies;
  if (rows.find((row) => row.person_id === personId)?.seat !== "goalie") return;
  const holders = rows
    .filter((row) => row.seat === "goalie" && holdsSeat(row))
    .map((row) => row.person_id);
  return max !== null && holders.length ? { max, holders } : undefined;
}

/** In and not waiting. A reconfirm row (the game's date changed) keeps its seat, or its place if waiting, but does not move up. */
const holdsSeat = (row: HeldRow) => row.wait_seq === null;

/** The one count the card, the web and Game Day show: playing and waiting per seat, with the maximums. */
export function benchCount(sql: Sql, gameId: string) {
  const game = findGame(sql, gameId);
  const max = maximums(sql, game.team_id);
  const count = {
    skaters: { in: 0, max: max.skaters },
    goalies: { in: 0, max: max.goalies },
    waitlist: { skaters: 0, goalies: 0 },
  };
  for (const row of held(sql, game))
    if (holdsSeat(row)) count[KEY[row.seat]].in++;
    else count.waitlist[KEY[row.seat]]++;
  return count;
}

/** The player's seat when it is at or over its maximum, with how many hold it: a move in then takes it past the maximum and asks first. Discord and Game Day both ask this. */
export function seatFull(
  sql: Sql,
  game: { id: string; team_id: string },
  personId: string,
) {
  const seat = seatOf(sql, personId, game.team_id);
  const count = benchCount(sql, game.id)[
    seat === "goalie" ? "goalies" : "skaters"
  ];
  return count.max !== null && count.in >= count.max
    ? { seat, in: count.in, max: count.max }
    : null;
}

/** The one list of who is In and playing: the In counts, All Showed and the lineup read it. `benchCount` is wider on purpose: a reconfirming player keeps their seat there, so a seat is never given away. */
export { seated };

/** Everyone In and holding a seat (not waiting), a reconfirming player included: those who are still playing though their answer awaits a second look. */
export const seatHolders = (sql: Sql, gameId: string): Set<string> =>
  new Set(
    held(sql, findGame(sql, gameId))
      .filter(holdsSeat)
      .map((row) => row.person_id),
  );

/** The waitlist in place order; `kind` or `position` narrows it (`S` is any skater, `G` a goalie). */
export function waitingFor(
  sql: Sql,
  gameId: string,
  opts: { kind?: Seat; position?: string } = {},
): Waiter[] {
  const game = findGame(sql, gameId);
  const places = { skater: 0, goalie: 0 };
  return held(sql, game)
    .filter((row) => row.wait_seq !== null)
    .map((row) => {
      const ranked =
        row.seat === "goalie"
          ? []
          : skaterPositions(sql, row.person_id, game.team_id);
      return {
        waiter: {
          personId: row.person_id,
          kind: row.seat,
          position: row.seat === "goalie" ? "G" : (ranked[0] ?? "S"),
          place: ++places[row.seat],
        },
        ranked: ranked as string[],
      };
    })
    .filter(({ waiter, ranked }) => {
      if (opts.kind && waiter.kind !== opts.kind) return false;
      const position = opts.position;
      if (!position) return true;
      if (position === "G") return waiter.kind === "goalie";
      if (waiter.kind !== "skater") return false;
      return position === "S" || ranked.includes(position);
    })
    .map(({ waiter }) => waiter);
}

/** The one-based place of a waiting player on their seat's waitlist; null when they are playing or not In. */
export function waitlistPlace(
  sql: Sql,
  gameId: string,
  personId: string,
): number | null {
  return (
    waitingFor(sql, gameId).find((w) => w.personId === personId)?.place ?? null
  );
}

/**
 * A new In (called from `afterAnswer`, in the answer's transaction): over the maximum of their seat,
 * or behind someone already waiting, they go to the end of the waitlist. A sub never waits.
 */
export function joinSeat(sql: Sql, gameId: string, personId: string) {
  const game = findGame(sql, gameId);
  const rows = heldAll(sql, game);
  const mine = rows.find((row) => row.person_id === personId);
  if (!mine || mine.guest || mine.wait_seq !== null) return;
  const max = maximums(sql, game.team_id)[KEY[mine.seat]];
  if (max === null) return;
  // A suspended player answered In anyway takes the normal rule: a free seat, else a place.
  const others = rows.filter(
    (row) =>
      row.seat === mine.seat && row.person_id !== personId && !row.suspended,
  );
  const playing = others.filter(holdsSeat).length;
  if (playing < max && !others.some((row) => row.wait_seq !== null)) return;
  sql.exec(
    "UPDATE availability SET wait_seq = (SELECT COALESCE(MAX(wait_seq), 0) + 1 FROM availability WHERE game_id = ?), moved_up_at = NULL WHERE game_id = ? AND person_id = ?",
    game.id,
    game.id,
    personId,
  );
}

/** Maybe or Out leaves the waitlist and forgets a move up. */
export const leaveSeat = (sql: Sql, gameId: string, personId: string) =>
  sql.exec(
    "UPDATE availability SET wait_seq = NULL, moved_up_at = NULL WHERE game_id = ? AND person_id = ? AND status <> 'in'",
    gameId,
    personId,
  );

/** Held until the team tick sets a send time, like the other change DMs. */
const HOLD = 4_102_444_800_000;
/** The Moved up DM: one per move (the id holds its time); `noticeReady` builds it, or drops it, when it goes out. */
export const movedUpNoticeId = (gameId: string, at: number, userId: string) =>
  `game:${gameId}:movedup:${at}:${userId}`;

function queueMovedUp(sql: Sql, game: Game, personId: string, at: number) {
  for (const { discord_id } of sql
    .exec<{ discord_id: string }>(
      "SELECT discord_id FROM profiles WHERE person_id = ?",
      personId,
    )
    .toArray())
    enqueueNotice(
      { sql },
      {
        id: movedUpNoticeId(game.id, at, discord_id),
        userId: discord_id,
        ring: "dm.offWaitlist",
        startsAt: game.starts_at,
        module: "team",
        at: HOLD,
        message: { allowed_mentions: noMentions },
      },
    );
}

/** One waiting player plays: a Spare at once when the lineup is out, else the draft takes them in; told by DM. */
function moveUp(sql: Sql, game: Game, row: HeldRow, now: number): SeatMove {
  sql.exec(
    "UPDATE availability SET wait_seq = NULL, moved_up_at = ?, version = version + 1 WHERE game_id = ? AND person_id = ?",
    now,
    game.id,
    row.person_id,
  );
  const spare = publishSpare(sql, game.id, row.person_id, now);
  if (!spare) rosterAnswered(sql, game.id, row.person_id, now);
  refreshGameCard(sql, game.id);
  queueMovedUp(sql, game, row.person_id, now);
  return { personId: row.person_id, kind: row.seat, spare };
}

/**
 * The skater who was in and said Out on the day of the game, the newest first. On that day nobody
 * on the skaters' waitlist is put in unasked: the Captain is asked.
 */
export function droppedSkater(
  sql: Sql,
  game: { id: string; team_id: string; starts_at: number; time_zone: string },
) {
  const day = (seconds: number) =>
    gameDateTime(seconds, game.time_zone).toPlainDate();
  return sql
    .exec<{ person_id: string; set_at: number }>(
      `SELECT a.person_id, a.set_at FROM availability a
       WHERE a.game_id = ?1 AND a.status = 'out'
         AND EXISTS (SELECT 1 FROM availability_log l WHERE l.game_id = ?1 AND l.person_id = a.person_id AND l.status = 'in')
       ORDER BY a.set_at DESC`,
      game.id,
    )
    .toArray()
    .find(
      (row) =>
        seatOf(sql, row.person_id, game.team_id) !== "goalie" &&
        day(row.set_at).equals(day(game.starts_at)),
    );
}

/**
 * While answers are open, each seat under its maximum (or with none) moves its first waiting
 * player up, goalies first. A team whose Captain and Alternates are missing or cannot be written to has `nobodyToAsk`. In the caller's transaction; a second run changes nothing.
 */
export function settleSeats(
  sql: Sql,
  gameId: string,
  now: number,
  nobodyToAsk = false,
): SeatMove[] {
  const game = findGame(sql, gameId);
  if (!answersOpen(game, now)) return [];
  const max = maximums(sql, game.team_id);
  const moves: SeatMove[] = [];
  for (const seat of SEATS) {
    if (seat === "skater" && !nobodyToAsk && droppedSkater(sql, game)) continue;
    const limit = max[KEY[seat]];
    for (;;) {
      const rows = held(sql, game).filter((row) => row.seat === seat);
      const first = rows.find((row) => row.wait_seq !== null && !row.reconfirm);
      if (!first) break;
      const playing = rows.filter(holdsSeat).length;
      if (limit !== null && playing >= limit) break;
      moves.push(moveUp(sql, game, first, now));
    }
  }
  return moves;
}

// The merged game may hold two places in a line or more players than its maximum; settling queues the moved-up notices (their ids repeat, so a second run adds none).
// It runs once the answers are merged and before the lineup, the sub asks and the suspension rows follow, which keeps who is seated as it was.
onGameMerged(
  "seats",
  (sql, _from, to, now) => {
    // Both games counted their own places from one, so the merged list may hold two waiters at one place: number them again in the order they read.
    sql.exec(
      `UPDATE availability SET wait_seq = (
         SELECT n FROM (
           SELECT person_id, ROW_NUMBER() OVER (ORDER BY wait_seq, first_set_at, person_id) AS n
           FROM availability WHERE game_id = ?1 AND wait_seq IS NOT NULL
         ) r WHERE r.person_id = availability.person_id)
       WHERE game_id = ?1 AND wait_seq IS NOT NULL`,
      to,
    );
    settleSeats(sql, to, now);
  },
  { after: ["availability", "penalties"] },
);

/** A Captain's or Alternate's waitlist control: their own team's game, while answers are open. */
function control(
  sql: Sql,
  who: Pick<Answerer, "rank">,
  gameId: string,
  now: number,
) {
  const game = findGame(sql, gameId);
  const rank = who.rank(game.team_id);
  if (rank !== "captain" && rank !== "alternate") throw new InputError(CA_ONLY);
  if (!answersOpen(game, now)) throw new InputError(ANSWERS_CLOSED);
  return game;
}

const heldRow = (sql: Sql, game: Game, personId: string) => {
  const row = held(sql, game).find((r) => r.person_id === personId);
  if (!row) throw new InputError("Answers changed.");
  return row;
};

/** Move in: a waiting player plays, even past the maximum. */
export function moveIn(
  sql: Sql,
  who: Pick<Answerer, "rank">,
  gameId: string,
  personId: string,
  now: number,
): SeatMove {
  const game = control(sql, who, gameId, now);
  const row = heldRow(sql, game, personId);
  if (row.wait_seq === null) throw new InputError("Answers changed.");
  return moveUp(sql, game, row, now);
}

/** To waitlist: only while the player's seat is over its maximum; they come back 1st. */
export function toWaitlist(
  sql: Sql,
  who: Pick<Answerer, "rank">,
  gameId: string,
  personId: string,
  now: number,
) {
  const game = control(sql, who, gameId, now);
  const row = heldRow(sql, game, personId);
  if (row.wait_seq !== null || row.guest)
    throw new InputError("Answers changed.");
  const count = benchCount(sql, game.id)[KEY[row.seat]];
  if (count.max === null || count.in <= count.max)
    throw new InputError(`${SEAT[row.seat]} are not over the maximum.`);
  sql.exec(
    "UPDATE availability SET wait_seq = (SELECT COALESCE(MIN(wait_seq), 1) - 1 FROM availability WHERE game_id = ?), moved_up_at = NULL, version = version + 1 WHERE game_id = ? AND person_id = ?",
    game.id,
    game.id,
    personId,
  );
  rosterAnswered(sql, game.id, personId, now);
  refreshGameCard(sql, game.id);
}

/** Move up (-1) or down (1) one place on their seat's waitlist; at either end nothing changes. */
export function moveWaiter(
  sql: Sql,
  who: Pick<Answerer, "rank">,
  gameId: string,
  personId: string,
  by: -1 | 1,
  now: number,
) {
  const game = control(sql, who, gameId, now);
  const mine = heldRow(sql, game, personId);
  if (mine.wait_seq === null) throw new InputError("Answers changed.");
  const line = held(sql, game).filter(
    (row) => row.seat === mine.seat && row.wait_seq !== null,
  );
  const at = line.findIndex((row) => row.person_id === personId);
  const other = line[at + by];
  if (!other) return;
  for (const [row, seq] of [
    [mine, other.wait_seq],
    [other, mine.wait_seq],
  ] as const)
    sql.exec(
      "UPDATE availability SET wait_seq = ?, version = version + 1 WHERE game_id = ? AND person_id = ?",
      seq,
      game.id,
      row.person_id,
    );
  refreshGameCard(sql, game.id);
}

/** After a team's maximum changed: every game still open settles. Lowering one moves nobody out. */
export function rebalanceTeam(
  sql: Sql,
  teamId: string,
  now: number,
): SeatMove[] {
  return sql
    .exec<{ id: string }>(
      "SELECT id FROM games WHERE team_id = ? AND status = 'scheduled' AND archived_at IS NULL AND starts_at > ? ORDER BY starts_at, id",
      teamId,
      now,
    )
    .toArray()
    .flatMap((game) => settleSeats(sql, game.id, now));
}
