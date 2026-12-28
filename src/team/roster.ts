import { SCRATCH as SCRATCH_WORD } from "../copy";
import { InputError } from "../errors";
import { namesOf, spellingsOf } from "../people/facts";
import {
  heldAnswersFor,
  registeredAnswers,
  registeredFor,
} from "./availability";
import {
  checkPublish,
  type PublishGate,
  recordPublish,
  suspendedAmong,
} from "./eligibility";
import { onGameMerged } from "./league/game-merged";
import { buildLineup, fnv1a, type LineupPlayer, type Position } from "./lineup";
import {
  isSkaterSlot,
  onIce,
  sameSpot,
  slotKind,
  slotLine,
  slotOrder,
  slotTitle,
} from "./lineup-slots";
import { lineupRanks } from "./positions";
import { gameSettings } from "./settings";
import {
  buildSmartLineup,
  type LineupMethod,
  SMARTMATCH_GENERATOR,
  TRADITIONAL_GENERATOR,
} from "./smartmatch/build";
import { type LineupOptions, lineupOptions } from "./smartmatch/method";
import { noteProposed, notePublished } from "./smartmatch/receipts";
import { buildSkaterLines } from "./smartmatch/skater-lines";
import { levelsFor, modelVersion, pairsFor } from "./smartmatch/store";
import { acceptedSpot } from "./sub-seat";
import { benchCount, type Seat, seatIn } from "./waitlist";

export { type SlotKind, slotKind, slotLine, slotOrder } from "./lineup-slots";

/**
 * The lineup store (design 9.3): at most one active roster per game, built from the people In,
 * optionally using ranked positions. Every write runs in the caller's transaction. Before publishing, an answer or
 * a ranking change rebuilds the unlocked slots; a Captain's or Alternate's move locks its slots, and
 * nothing automatic undoes it. After publishing nothing rebuilds: answers are staged until Update Lineup.
 */

type Sql = Pick<SqlStorage, "exec">;
export type SlotPosition = Position | "X";
export type RosterSlot = {
  slot: string;
  personId: string | null;
  position: SlotPosition;
  line: number;
  rankUsed: number | null;
  source: "auto" | "ca";
  locked: boolean;
  vacatedBy: string | null;
};
/** A filled slot as the players were told it. */
export type PublishedSlot = {
  slot: string;
  personId: string;
  rankUsed: number | null;
};
export type Roster = {
  gameId: string;
  state: "draft" | "published";
  revision: number;
  inputHash: string;
  needsReview: string[];
  publishedRevision: number | null;
  publishedBy: string | null;
  publishedAt: number | null;
  publishedSlots: PublishedSlot[] | null;
  /** The slots on the ice nobody filled when it was published (none for a lineup published before they were kept). */
  publishedOpen: string[];
  /** The players who left a place after an earlier publish that was still open at this one: their late out still stands. */
  publishedOut: string[];
  publishes: number;
  updatedBy: string | null;
  updatedAt: number;
  slots: RosterSlot[];
};
/** Where one player stands in a published lineup; null when they are not in it. */
export type Spot = PublishedSlot | null;

const GENERATOR = "lineup-1";

/** `L1C`, `L1W1`, `P1L`, `G1` are places on the ice; `S<n>` spares, `UN<n>` In but not placed, `SC<n>` not playing. */
export const slotPosition = (slot: string): SlotPosition =>
  /^L\d+C$/.test(slot)
    ? "C"
    : /^L\d+W\d+$/.test(slot)
      ? "W"
      : /^P\d+[LR]$/.test(slot)
        ? "D"
        : /^G\d+$/.test(slot)
          ? "G"
          : "X";
/** The slot in words: "Line 1 Center", "D pair 2", "Goalie", "Spare". */
export function slotWords(slot: string): string {
  const n = slotLine(slot);
  switch (slotKind(slot)) {
    case "line":
      if (isSkaterSlot(slot)) return slotTitle(slot);
      return `Line ${n} ${slotPosition(slot) === "C" ? "center" : "wing"}`;
    case "pair":
      return `D pair ${n}`;
    case "goal":
      return n === 1 ? "Goalie" : "Backup goalie";
    case "spare":
      return "Spare";
    case "unplaced":
      return "Not placed";
    case "scratch":
      return SCRATCH_WORD;
  }
}

type RosterRow = {
  game_id: string;
  state: "draft" | "published";
  input_hash: string;
  needs_review: string;
  revision: number;
  published_revision: number | null;
  published_by: string | null;
  published_at: number | null;
  published_slots: string | null;
  publishes: number;
  updated_by: string | null;
  updated_at: number;
};
type SlotRow = {
  slot: string;
  person_id: string | null;
  position: SlotPosition;
  line: number;
  rank_used: number | null;
  source: "auto" | "ca";
  locked: number;
  vacated_by: string | null;
};

/** The snapshot is one JSON list: filled slots as the players were told them, then the open ones with a null player. */
type Stored = Omit<PublishedSlot, "personId"> & {
  personId: string | null;
  /** On an open slot: the player who left it after an earlier publish. */
  vacatedBy?: string;
};
const stored = (json: string) => JSON.parse(json) as Stored[];
export const publishedFilled = (json: string) =>
  stored(json).filter((s): s is PublishedSlot => s.personId !== null);
const publishedOpen = (json: string) =>
  stored(json)
    .filter((s) => s.personId === null)
    .map((s) => s.slot);

/** Open slots on the ice (lines, pairs, goalies): the spots a lineup still needs filled. */
export const openSlots = (slots: RosterSlot[]) =>
  slots.filter((s) => onIce(s.slot) && !s.personId).map((s) => s.slot);

export function readRoster(sql: Sql, gameId: string): Roster | null {
  return loadRoster(sql, gameId, false);
}

function loadRoster(
  sql: Sql,
  gameId: string,
  includePaused: boolean,
): Roster | null {
  const row = sql
    .exec<RosterRow>(
      "SELECT * FROM rosters WHERE game_id = ? AND (paused = 0 OR ?)",
      gameId,
      Number(includePaused),
    )
    .toArray()[0];
  if (!row) return null;
  const slots = sql
    .exec<SlotRow>("SELECT * FROM roster_slots WHERE game_id = ?", gameId)
    .toArray()
    .map(
      (s): RosterSlot => ({
        slot: s.slot,
        personId: s.person_id,
        position: s.position,
        line: s.line,
        rankUsed: s.rank_used,
        source: s.source,
        locked: s.locked === 1,
        vacatedBy: s.vacated_by,
      }),
    )
    .sort((a, b) => slotOrder(a.slot, b.slot));
  return {
    gameId,
    state: row.state,
    revision: row.revision,
    inputHash: row.input_hash,
    needsReview: JSON.parse(row.needs_review) as string[],
    publishedRevision: row.published_revision,
    publishedBy: row.published_by,
    publishedAt: row.published_at,
    publishedSlots: row.published_slots
      ? publishedFilled(row.published_slots)
      : null,
    publishedOpen: row.published_slots
      ? publishedOpen(row.published_slots)
      : [],
    publishedOut: row.published_slots
      ? stored(row.published_slots).flatMap((s) =>
          s.personId === null && s.vacatedBy ? [s.vacatedBy] : [],
        )
      : [],
    publishes: row.publishes,
    updatedBy: row.updated_by,
    updatedAt: row.updated_at,
    slots,
  };
}

type Game = { id: string; team_id: string; starts_at: number; status: string };
const findGame = (sql: Sql, gameId: string) => {
  const game = sql
    .exec<Game>(
      "SELECT id, team_id, starts_at, status FROM games WHERE id = ?",
      gameId,
    )
    .toArray()[0];
  if (!game) throw new InputError("Game not found.");
  return game;
};

/**
 * A player's ranks on the game's team, from `playerKind` and `skaterPositions`. A sub or guest who accepted a seat is
 * placed by it: a goalie seat is goal only; a skater seat reads the seat's position, then their first ranked
 * position, then forward.
 */
const ranksOf = (
  sql: Sql,
  personId: string,
  teamId: string,
  gameId: string,
): ReturnType<typeof lineupRanks> => {
  const own = lineupRanks(sql, personId, teamId);
  const spot = acceptedSpot(sql, gameId, personId);
  if (!spot) return own;
  if (spot.kind === "goalie") return { C: null, W: null, D: null, G: 1 };
  const first = (["C", "W", "D"] as const)
    .filter((p) => own[p])
    .sort((a, b) => (own[a] as number) - (own[b] as number))[0];
  const order = [
    ...new Set(
      [spot.position, first, "C", "W"].filter(
        (p): p is "C" | "W" | "D" => p === "C" || p === "W" || p === "D",
      ),
    ),
  ].slice(0, 3);
  return {
    C: null,
    W: null,
    D: null,
    ...Object.fromEntries(order.map((p, at) => [p, (at + 1) as 1 | 2 | 3])),
    G: null,
  };
};

/** The people In, earliest answer first, with their ranked positions. */
const pool = (
  sql: Sql,
  gameId: string,
  teamId: string,
  matchPositions: boolean,
): LineupPlayer[] => {
  const answers = registeredAnswers(sql, gameId);
  // A player suspended for the game is not offered a place; a Captain can still place them by hand (18.7).
  const out = suspendedAmong(
    sql,
    gameId,
    answers.map((row) => row.person_id),
  );
  return answers
    .filter((row) => !out.has(row.person_id))
    .map((row) => ({
      personId: row.person_id,
      ranks: matchPositions
        ? ranksOf(sql, row.person_id, teamId, gameId)
        : seatIn(
              sql,
              { id: gameId, team_id: teamId },
              row.person_id,
              !!row.guest,
            ) === "goalie"
          ? { G: 1 }
          : {},
      answeredAt: row.first_set_at,
      debt: 0,
    }));
};

const template = (sql: Sql, teamId: string, matchPositions: boolean) => {
  const settings = gameSettings(sql, teamId);
  return {
    ...(matchPositions ? {} : { matchPositions }),
    lines: settings.max_lines as 1 | 2 | 3 | 4,
    pairs: settings.max_pairs as 2 | 3,
    goalies: settings.goalies,
  };
};

const rankAt = (ranks: LineupPlayer["ranks"], position: SlotPosition) =>
  position === "X" ? null : (ranks[position] ?? null);

function fnv(text: string) {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

/** The generator a roster built with this method carries. A roster from before methods existed keeps `lineup-1`. */
const generatorOf = (method: LineupMethod) =>
  method === "smartmatch" ? SMARTMATCH_GENERATOR : TRADITIONAL_GENERATOR;

const methodIn = (generator: string): LineupMethod | null =>
  generator === SMARTMATCH_GENERATOR
    ? "smartmatch"
    : generator === TRADITIONAL_GENERATOR
      ? "traditional"
      : null;

const rosterGenerator = (sql: Sql, gameId: string) =>
  sql
    .exec<{ generator: string }>(
      "SELECT generator FROM rosters WHERE game_id = ?",
      gameId,
    )
    .toArray()[0]?.generator ?? GENERATOR;

/**
 * Everything a build reads, so that the same input is not built twice: who is In and when they answered, their
 * ranks, the shape, the locked slots, the generator and the version of the team's model. The unlocked slots are
 * the build's own output and are not part of it.
 */
const inputHash = (
  generator: string,
  gameId: string,
  players: LineupPlayer[],
  shape: ReturnType<typeof template>,
  inIds: Set<string>,
  kept: RosterSlot[],
  version: number,
) =>
  fnv(
    JSON.stringify([
      generator,
      gameId,
      shape,
      players.map((p) => [p.personId, p.ranks, p.answeredAt]),
      [...inIds].sort(),
      kept.map((s) => [s.slot, s.personId, s.vacatedBy]),
      version,
    ]),
  );

/** A forward line and its corresponding pair become one numbered line.
 * Keep hand placements that fit, and discard unlocked position preferences. */
function compatibleSlots(
  current: RosterSlot[],
  matchPositions: boolean,
  lines: number,
) {
  if (matchPositions) return current.filter((s) => !isSkaterSlot(s.slot));
  const places = ["W1", "C", "W2", "L", "R"];
  return current.flatMap((s): RosterSlot[] => {
    if (!["line", "pair"].includes(slotKind(s.slot))) return [s];
    if (s.line > lines) return [];
    if (isSkaterSlot(s.slot)) return [s];
    if (!s.locked) return [];
    const index = places.findIndex((suffix) => s.slot.endsWith(suffix));
    return [
      {
        ...s,
        slot: `L${s.line}S${index + 1}`,
        position: "X",
        rankUsed: null,
      },
    ];
  });
}

/** Switching back to matched positions: keep a captain’s numbered line where
 * the matched position fits. Swaps stay within that position, so a line lock
 * can never decide who dresses or assign someone a position by seat number. */
function restoreLineLocks(slots: RosterSlot[], wanted: Map<string, number>) {
  for (const [id, line] of wanted) {
    const from = slots.find((s) => s.personId === id);
    if (!from || from.locked || from.position === "G") continue;
    const to =
      from.line === line
        ? from
        : slots.find(
            (s) =>
              s.position === from.position &&
              s.line === line &&
              !s.locked &&
              (!s.personId || wanted.get(s.personId) !== line),
          );
    if (!to) continue;
    [from.personId, to.personId] = [to.personId, from.personId];
    [from.rankUsed, to.rankUsed] = [to.rankUsed, from.rankUsed];
    to.locked = true;
    to.source = "ca";
  }
}

/**
 * Rebuilds the unlocked slots from who is In. A locked slot whose player left stays open and names them.
 * A roster built with a method arranges its lines with that method once the team has a stored model; a team
 * without one is built as before. `cached` is the hash of the last build: the same input returns the slots as
 * they stand.
 */
function generate(
  sql: Sql,
  game: Game,
  current: RosterSlot[],
  generator: string,
  cached: string | null = null,
) {
  const { matchPositions, honeEnabled } = lineupOptions(sql, game.team_id);
  // An older draft may still carry its original generator after a restore or a failed rebuild.
  if (!honeEnabled) generator = TRADITIONAL_GENERATOR;
  const players = pool(sql, game.id, game.team_id, matchPositions);
  const shape = template(sql, game.team_id, matchPositions);
  const lineLocks = new Map<string, number>();
  if (matchPositions) {
    for (const s of current)
      if (s.locked && s.personId && isSkaterSlot(s.slot))
        lineLocks.set(s.personId, s.line);
  }
  current = compatibleSlots(current, matchPositions, shape.lines);
  // Everyone In, suspended or not: a Captain's hand placement of a suspended player stays (18.7).
  const inIds = new Set(registeredFor(sql, game.id));
  const keptAll: RosterSlot[] = [];
  const held = new Set(
    current.flatMap((s) => (s.locked && s.personId ? [s.personId] : [])),
  );
  for (const slot of current) {
    if (!slot.locked) continue;
    if (!slot.personId && slot.vacatedBy && inIds.has(slot.vacatedBy)) {
      // They answered In again: back to the slot they left, unless a Captain placed them elsewhere since.
      if (!held.has(slot.vacatedBy)) {
        held.add(slot.vacatedBy);
        keptAll.push({
          ...slot,
          personId: slot.vacatedBy,
          vacatedBy: null,
          rankUsed: rankAt(
            players.find((p) => p.personId === slot.vacatedBy)?.ranks ?? {},
            slot.position,
          ),
        });
      }
      continue;
    }
    if (slot.personId && !inIds.has(slot.personId)) {
      if (onIce(slot.slot))
        keptAll.push({ ...slot, personId: null, vacatedBy: slot.personId });
      continue;
    }
    keptAll.push(slot);
  }
  // One lock per person: a second lock on someone already placed (earliest slot wins) opens and is rebuilt.
  const placed = new Set<string>();
  const kept = keptAll.filter((s) => {
    if (!s.personId) return true;
    if (placed.has(s.personId)) return false;
    placed.add(s.personId);
    return true;
  });
  const aside = new Set(
    kept.filter((s) => !onIce(s.slot) && s.personId).map((s) => s.personId),
  );
  const method = methodIn(generator);
  // An earlier automatic exchange is not a preference. Rebuild SmartMatch
  // from the attendance and locks, including when its last signal disappears.
  // Keep goalie continuity and hand placements across every type of rebuild.
  const previous = new Map(
    current.flatMap((s) =>
      s.personId &&
      (method !== "smartmatch" ||
        s.source === "ca" ||
        s.locked ||
        s.position === "G")
        ? [[s.personId, s.slot] as const]
        : [],
    ),
  );
  const version = (() => {
    if (!method) return 0;
    try {
      return modelVersion(sql, game.team_id, game.id, "ranking");
    } catch {
      // The model could not be read: the plain ranked lineup stands. The log names the game only.
      console.error(
        JSON.stringify({ event: "lineup_rebuild_failed", gameId: game.id }),
      );
      return 0;
    }
  })();
  const hash = inputHash(
    generator,
    game.id,
    players,
    shape,
    inIds,
    kept,
    version,
  );
  // What arranged these lines: the method needs a stored model, and a team without one is built as before.
  const built = method === "smartmatch" && !version ? GENERATOR : generator;
  if (cached !== null && cached === hash)
    return { slots: current, hash, generator: built };
  const input = {
    gameId: game.id,
    players: players
      .filter((p) => !aside.has(p.personId))
      .map((p) => {
        const slot = previous.get(p.personId);
        return slot && onIce(slot) ? { ...p, previous: slot } : p;
      }),
    template: shape,
    locked: kept
      .filter((s) => onIce(s.slot))
      .map((s) => ({ slot: s.slot, personId: s.personId })),
  };
  const result = (() => {
    const ids = input.players.map((p) => p.personId);
    if (!matchPositions) {
      const plain = {
        ...input,
        method: method ?? "smartmatch",
        levels: {},
        pairs: {},
      };
      if (!version) return buildSkaterLines(plain);
      try {
        return buildSkaterLines({
          ...plain,
          levels: levelsFor(sql, game.team_id, ids),
          pairs: pairsFor(sql, game.team_id, ids),
        });
      } catch {
        console.error(
          JSON.stringify({ event: "lineup_rebuild_failed", gameId: game.id }),
        );
        return buildSkaterLines(plain);
      }
    }
    if (!method || !version) return buildLineup(input);
    try {
      return buildSmartLineup({
        ...input,
        method,
        levels: levelsFor(sql, game.team_id, ids),
        pairs: pairsFor(sql, game.team_id, ids),
      });
    } catch {
      // The arrangement failed: the plain ranked lineup stands. The log names the game only.
      console.error(
        JSON.stringify({ event: "lineup_rebuild_failed", gameId: game.id }),
      );
      return buildLineup({ ...input, continuity: "position" });
    }
  })();
  const ranks = new Map(players.map((p) => [p.personId, p.ranks]));
  const byName = new Map(kept.map((s) => [s.slot, s]));
  const slots: RosterSlot[] = result.slots.map((s) => {
    const locked = byName.get(s.slot);
    if (locked) return locked;
    return {
      slot: s.slot,
      personId: s.personId,
      position: s.position,
      line: slotLine(s.slot),
      rankUsed: s.personId
        ? rankAt(ranks.get(s.personId) ?? {}, s.position)
        : null,
      source: "auto",
      locked: false,
      vacatedBy: null,
    };
  });
  if (lineLocks.size) restoreLineLocks(slots, lineLocks);
  const others = kept.filter((s) => !onIce(s.slot));
  const used = new Set(others.map((s) => s.slot));
  let n = 0;
  for (const personId of result.spares) {
    let name: string;
    do name = `S${++n}`;
    while (used.has(name));
    others.push({
      slot: name,
      personId,
      position: "X",
      line: 0,
      rankUsed: null,
      source: "auto",
      locked: false,
      vacatedBy: null,
    });
  }
  return { slots: [...slots, ...others], hash, generator: built };
}

/** The review note a changed start time leaves; publishing the lineup clears it (design 7.6). */
export const TIME_CHANGED = "Time changed";

/**
 * A league merge: the lineup follows the game that survives. Where both have one the published one stays,
 * else the one updated last (a tie keeps the survivor's).
 */
export function moveRoster(sql: Sql, from: string, to: string) {
  const mine = loadRoster(sql, from, true);
  if (!mine) return;
  const theirs = loadRoster(sql, to, true);
  const keepMine =
    !theirs ||
    (mine.state === theirs.state
      ? mine.updatedAt > theirs.updatedAt
      : mine.state === "published");
  if (!keepMine) {
    sql.exec("DELETE FROM rosters WHERE game_id = ?", from);
    return;
  }
  const row = sql
    .exec<Record<string, string | number | null>>(
      "SELECT * FROM rosters WHERE game_id = ?",
      from,
    )
    .one();
  sql.exec("DELETE FROM rosters WHERE game_id IN (?, ?)", from, to);
  const columns = Object.keys(row);
  sql.exec(
    `INSERT INTO rosters (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
    ...columns.map((c) => (c === "game_id" ? to : (row[c] as never))),
  );
  for (const s of mine.slots)
    sql.exec(
      "INSERT INTO roster_slots (game_id, slot, person_id, position, line, rank_used, source, locked, vacated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      to,
      s.slot,
      s.personId,
      s.position,
      s.line,
      s.rankUsed,
      s.source,
      s.locked ? 1 : 0,
      s.vacatedBy,
    );
}

// The lineup follows the survivor after seats are settled, which may have placed a moved-up player in the survivor's lineup.
onGameMerged("roster", moveRoster, {
  tables: ["rosters", "roster_slots"],
  after: ["seats"],
});

/** A game's start time moved: its lineup, if one exists, asks to be looked at again. No revision change. */
export function markTimeChanged(sql: Sql, gameId: string) {
  const roster = readRoster(sql, gameId);
  if (!roster || roster.needsReview.includes(TIME_CHANGED)) return;
  sql.exec(
    "UPDATE rosters SET needs_review = ? WHERE game_id = ?",
    JSON.stringify([TIME_CHANGED, ...roster.needsReview]),
    gameId,
  );
}

const review = (sql: Sql, slots: RosterSlot[]) => {
  const vacated = slots.flatMap((s) =>
    s.vacatedBy && !s.personId ? [{ by: s.vacatedBy, slot: s.slot }] : [],
  );
  const names = namesOf(
    sql,
    vacated.map((s) => s.by),
  );
  return vacated.map(
    (s) => `${names.get(s.by) ?? "Player"} is out, ${slotWords(s.slot)}`,
  );
};

const same = (a: RosterSlot[], b: RosterSlot[]) => {
  const key = (slots: RosterSlot[]) =>
    JSON.stringify([...slots].sort((x, y) => x.slot.localeCompare(y.slot)));
  return key(a) === key(b);
};

/** Writes the slots and moves the revision on when they changed; returns whether they did. */
function save(
  sql: Sql,
  roster: Roster,
  slots: RosterSlot[],
  by: string | null,
  now: number,
  hash = roster.inputHash,
) {
  if (same(roster.slots, slots)) {
    if (hash !== roster.inputHash)
      sql.exec(
        "UPDATE rosters SET input_hash = ? WHERE game_id = ?",
        hash,
        roster.gameId,
      );
    return false;
  }
  sql.exec("DELETE FROM roster_slots WHERE game_id = ?", roster.gameId);
  for (const s of slots)
    sql.exec(
      "INSERT INTO roster_slots (game_id, slot, person_id, position, line, rank_used, source, locked, vacated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      roster.gameId,
      s.slot,
      s.personId,
      s.position,
      s.line,
      s.rankUsed,
      s.source,
      s.locked ? 1 : 0,
      s.vacatedBy,
    );
  sql.exec(
    "UPDATE rosters SET revision = revision + 1, input_hash = ?, needs_review = ?, updated_by = ?, updated_at = ? WHERE game_id = ?",
    hash,
    JSON.stringify([
      ...(roster.needsReview.includes(TIME_CHANGED) ? [TIME_CHANGED] : []),
      ...review(sql, slots),
    ]),
    by,
    now,
    roster.gameId,
  );
  return true;
}

/** The game's roster, created as a draft on first use; a draft is brought up to date with the answers. */
export function ensureRoster(
  sql: Sql,
  gameId: string,
  by: string,
  now: number,
): Roster {
  const game = findGame(sql, gameId);
  const options = lineupOptions(sql, game.team_id);
  if (!options.lineupEnabled)
    throw new InputError("Lineups are off for this team.");
  let roster = readRoster(sql, gameId);
  if (!roster) {
    sql.exec(
      "INSERT INTO rosters (game_id, state, generator, updated_by, updated_at) VALUES (?, 'draft', ?, ?, ?) ON CONFLICT(game_id) DO UPDATE SET paused = 0, generator = excluded.generator WHERE paused = 1",
      gameId,
      generatorOf(options.method),
      by,
      now,
    );
    roster = readRoster(sql, gameId) as Roster;
  }
  if (roster.state === "draft") {
    const next = generate(
      sql,
      game,
      roster.slots,
      rosterGenerator(sql, gameId),
      roster.inputHash,
    );
    if (save(sql, roster, next.slots, null, now, next.hash)) {
      noteProposed(sql, gameId, now, next.generator);
      roster = readRoster(sql, gameId) as Roster;
    }
  }
  return roster;
}

const hasRosters = (sql: Sql) =>
  sql.exec("SELECT 1 FROM sqlite_master WHERE name = 'rosters'").toArray()
    .length > 0;

const storages = new WeakMap<
  object,
  Pick<DurableObjectStorage, "transactionSync">
>();
/** The server's storage, so a lineup rebuild can run as its own nested transaction. */
export const registerRosterStorage = (
  storage: Pick<DurableObjectStorage, "transactionSync"> & { sql: object },
) => storages.set(storage.sql, storage);

/** Runs `step` as a nested transaction when the server's storage is known, so its failure undoes only its own writes. */
export function inNestedTransaction(sql: Sql, step: () => void) {
  const storage = storages.get(sql);
  if (storage) storage.transactionSync(step);
  else step();
}

/** The note a failed rebuild leaves on the lineup; the next rebuild that works clears it. */
export const REBUILD_FAILED = "Lineup not updated";

/**
 * Runs a rebuild so that its failure undoes only itself: the player's answer or ranking, written by the
 * caller in the same transaction, stands. The failure is logged and the lineup is flagged for review.
 */
function rebuild(sql: Sql, gameId: string, step: () => void) {
  try {
    const storage = storages.get(sql);
    if (storage) storage.transactionSync(step);
    else step();
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "lineup_rebuild_failed",
        gameId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    const roster = readRoster(sql, gameId);
    if (roster && !roster.needsReview.includes(REBUILD_FAILED))
      sql.exec(
        "UPDATE rosters SET needs_review = ? WHERE game_id = ?",
        JSON.stringify([...roster.needsReview, REBUILD_FAILED]),
        gameId,
      );
  }
}

/**
 * An answer changed (called inside `answer`'s transaction). A draft rebuilds its unlocked slots.
 * A published lineup is staged: an Out leaves the player's slot open and listed for review, a spare's
 * row goes, and a late In waits as not placed (`UN<n>`) for a Captain or Alternate.
 * Automatic changes carry no author: the lineup changed, nobody moved it.
 */
export function rosterAnswered(
  sql: Sql,
  gameId: string,
  personId: string,
  now: number,
) {
  if (!hasRosters(sql)) return;
  const roster = readRoster(sql, gameId);
  if (!roster) {
    // The first In on a game still to come starts its draft; a later answer then rebuilds it.
    if (!registeredFor(sql, gameId).includes(personId)) return;
    rebuild(sql, gameId, () => {
      const game = findGame(sql, gameId);
      if (
        game.status === "scheduled" &&
        game.starts_at > now &&
        lineupOptions(sql, game.team_id).lineupEnabled
      )
        ensureRoster(sql, gameId, "auto", now);
    });
    return;
  }
  rebuild(sql, gameId, () => {
    const game = findGame(sql, gameId);
    if (roster.state === "draft") {
      const next = generate(
        sql,
        game,
        roster.slots,
        rosterGenerator(sql, gameId),
        roster.inputHash,
      );
      if (save(sql, roster, next.slots, null, now, next.hash))
        noteProposed(sql, gameId, now, next.generator);
      return;
    }
    const isIn = registeredFor(sql, gameId).includes(personId);
    const mine = roster.slots.find((s) => s.personId === personId);
    let slots = roster.slots;
    if (!isIn && mine)
      slots = !onIce(mine.slot)
        ? slots.filter((s) => s !== mine)
        : slots.map((s) =>
            s === mine ? { ...s, personId: null, vacatedBy: personId } : s,
          );
    else if (isIn && !mine) {
      const used = new Set(slots.map((s) => s.slot));
      let n = 0;
      let name: string;
      do name = `UN${++n}`;
      while (used.has(name));
      slots = [
        ...slots,
        {
          slot: name,
          personId,
          position: "X",
          line: 0,
          rankUsed: null,
          source: "auto",
          locked: false,
          vacatedBy: null,
        },
      ];
    } else return;
    save(sql, roster, slots, null, now);
  });
}

const POSITIONS_CHANGED = ": positions changed";
/** A review note that only says a ranking changed: the Captain clears it by pressing Update Lineup. */
export const isPositionsNote = (note: string) =>
  note.endsWith(POSITIONS_CHANGED);

/** A ranking changed: see `rosterRankedMany`. */
export function rosterRanked(sql: Sql, personId: string, now: number) {
  rosterRankedMany(sql, [personId], now);
}

/**
 * Rankings changed for these people, in one pass: each coming game they are In for that has no published
 * lineup has its card's revision raised once and its draft rebuilt once; a published lineup they are in asks
 * to be looked at, once per roster.
 */
export function rosterRankedMany(
  sql: Sql,
  personIds: Iterable<string>,
  now: number,
) {
  const changed = new Set(personIds);
  if (!changed.size || !hasRosters(sql)) return;
  const seconds = Math.floor(now / 1000);
  const names = namesOf(sql, [...changed]);
  for (const { game_id } of sql
    .exec<{ game_id: string }>(
      `SELECT rosters.game_id FROM rosters JOIN games ON games.id = rosters.game_id
       WHERE rosters.state = 'published' AND games.starts_at > ?`,
      seconds,
    )
    .toArray()) {
    const roster = readRoster(sql, game_id) as Roster;
    if (roster.slots.some((s) => isSkaterSlot(s.slot))) continue;
    const notes = (roster.publishedSlots ?? [])
      .flatMap((slot) =>
        slot.personId && changed.has(slot.personId) ? [slot.personId] : [],
      )
      .map((id) => `${names.get(id) ?? "Player"}${POSITIONS_CHANGED}`)
      .filter((note) => !roster.needsReview.includes(note));
    if (notes.length)
      sql.exec(
        "UPDATE rosters SET needs_review = ? WHERE game_id = ?",
        JSON.stringify([...roster.needsReview, ...new Set(notes)]),
        game_id,
      );
  }
  const open = new Map<string, boolean>();
  for (const row of sql
    .exec<{ game_id: string; person_id: string; draft: number }>(
      `SELECT a.game_id, a.person_id, (r.state = 'draft' AND r.paused = 0 AND a.reconfirm = 0) AS draft
       FROM availability a JOIN games ON games.id = a.game_id
       LEFT JOIN rosters r ON r.game_id = a.game_id
       WHERE a.status = 'in' AND games.starts_at > ? AND (r.state IS NULL OR r.state = 'draft')`,
      seconds,
    )
    .toArray())
    if (changed.has(row.person_id))
      open.set(row.game_id, (open.get(row.game_id) ?? false) || !!row.draft);
  for (const [game_id, draft] of open) {
    sql.exec(
      "UPDATE posts SET revision = revision + 1 WHERE module = 'team' AND id = ?",
      `game:${game_id}:card`,
    );
    if (draft)
      rebuild(sql, game_id, () => {
        const roster = readRoster(sql, game_id) as Roster;
        const next = generate(
          sql,
          findGame(sql, game_id),
          roster.slots,
          rosterGenerator(sql, game_id),
          roster.inputHash,
        );
        if (save(sql, roster, next.slots, null, seconds, next.hash))
          noteProposed(sql, game_id, seconds, next.generator);
      });
  }
}

/** A stale write is refused with who changed the lineup since. */
function checkRevision(sql: Sql, roster: Roster, revision: number) {
  if (roster.revision !== revision)
    throw new InputError(changedBy(sql, roster));
}

/** "Lineup changed by Kim", or "Lineup changed" when nobody moved it (an answer, the automatic publish). */
export function changedBy(sql: Sql, roster: Roster) {
  const name =
    roster.updatedBy &&
    spellingsOf(sql, [roster.updatedBy]).get(roster.updatedBy)?.[0];
  return name ? `Lineup changed by ${name}` : "Lineup changed";
}

const required = (sql: Sql, gameId: string) => {
  const roster = readRoster(sql, gameId);
  if (!roster) throw new InputError("Lineup changed");
  return roster;
};

export const SPARE = "spare";
export const SCRATCH = "scratch";

/**
 * A Captain's or Alternate's move (Move… then Move to…): into an open slot, a swap with the player there,
 * to Spare, or to Scratch. The slots it fills are locked; the slot it empties opens for the next rebuild.
 */
export function moveSlot(
  sql: Sql,
  gameId: string,
  by: string,
  from: string,
  to: string,
  revision: number,
  now: number,
) {
  const roster = required(sql, gameId);
  checkRevision(sql, roster, revision);
  const source = roster.slots.find((s) => s.slot === from && s.personId);
  if (!source?.personId) throw new InputError("Choose a player to move");
  const person = source.personId;
  const fill = (s: RosterSlot, personId: string): RosterSlot => ({
    ...s,
    personId,
    source: "ca",
    locked: true,
    vacatedBy: null,
    rankUsed: rankAt(
      ranksOf(sql, personId, findGame(sql, gameId).team_id, gameId),
      s.position,
    ),
  });
  const empty = (s: RosterSlot): RosterSlot => ({
    ...s,
    personId: null,
    source: "auto",
    locked: false,
    vacatedBy: null,
    rankUsed: null,
  });
  let slots = roster.slots;
  if (to === SPARE || to === SCRATCH) {
    if (slotKind(from) === (to === SPARE ? "spare" : "scratch")) return roster;
    const prefix = to === SPARE ? "S" : "SC";
    const used = new Set(slots.map((s) => s.slot));
    let n = 0;
    let name: string;
    do name = `${prefix}${++n}`;
    while (used.has(name));
    slots = [
      ...slots.flatMap((s) =>
        s !== source ? [s] : !onIce(s.slot) ? [] : [empty(s)],
      ),
      fill(
        {
          slot: name,
          personId: null,
          position: "X",
          line: 0,
          rankUsed: null,
          source: "ca",
          locked: true,
          vacatedBy: null,
        },
        person,
      ),
    ];
  } else {
    const target = slots.find((s) => s.slot === to);
    if (!target || !onIce(target.slot) || sameSpot(target.slot, source.slot))
      throw new InputError("Choose where to move them");
    const other = target.personId;
    slots = slots.flatMap((s) => {
      if (s === target) return [fill(s, person)];
      if (s !== source) return [s];
      if (other) return [fill(s, other)];
      return !onIce(s.slot) ? [] : [empty(s)];
    });
  }
  save(sql, roster, slots, by, now);
  return readRoster(sql, gameId) as Roster;
}

/**
 * The team chose a method while looking at this game: its working slots take the method as it stands now and rebuild,
 * keeping their locks. On a published lineup what players were told stays as published, and the rebuild waits as edits
 * for Update lineup. A game with no roster yet is left alone.
 */
export function adoptMethod(
  sql: Sql,
  gameId: string,
  now: number,
  filmChanged = false,
) {
  const roster = readRoster(sql, gameId);
  if (!roster) return;
  // A draft already built with the team's method has nothing to take: the same choice again rebuilds nothing.
  if (
    !filmChanged &&
    rosterGenerator(sql, gameId) ===
      generatorOf(lineupOptions(sql, findGame(sql, gameId).team_id).method)
  )
    return;
  rebuild(sql, gameId, () => {
    const game = findGame(sql, gameId);
    const generator = generatorOf(lineupOptions(sql, game.team_id).method);
    sql.exec(
      "UPDATE rosters SET generator = ? WHERE game_id = ?",
      generator,
      gameId,
    );
    const next = generate(sql, game, roster.slots, generator);
    if (save(sql, roster, next.slots, null, now, next.hash))
      noteProposed(sql, gameId, now, next.generator);
  });
}

/**
 * A team changes whether it makes lineups or matches skater positions. Past
 * games are history. Retire upcoming publications, keeping only manual locks
 * and a monotonically increasing revision so old buttons cannot publish again.
 * Switching formats leaves the published snapshot alone until Update lineup.
 */
export function changeLineups(
  sql: Sql,
  teamId: string,
  options: LineupOptions,
  by: string,
  now: number,
) {
  const upcoming =
    "SELECT id FROM games WHERE team_id = ? AND starts_at > ? AND status NOT IN ('final', 'forfeit') AND archived_at IS NULL";
  sql.exec(
    `UPDATE games SET gameday_revision = gameday_revision + 1 WHERE id IN (${upcoming})`,
    teamId,
    now,
  );
  sql.exec(
    `UPDATE posts SET revision = revision + 1 WHERE module = 'team' AND id IN
    (SELECT 'game:' || id || ':card' FROM (${upcoming}))`,
    teamId,
    now,
  );
  if (!options.lineupEnabled) {
    sql.exec(
      `DELETE FROM roster_slots WHERE locked = 0 AND game_id IN (${upcoming})`,
      teamId,
      now,
    );
    sql.exec(
      `UPDATE rosters SET paused = 1, state = 'draft', revision = revision + 1,
      input_hash = '', needs_review = '[]', published_revision = NULL, published_slots = NULL,
      published_by = NULL, published_at = NULL, published_issues = NULL, publishes = 0,
      updated_by = ?, updated_at = ? WHERE game_id IN (${upcoming})`,
      by,
      now,
      teamId,
      now,
    );
    return;
  }
  sql.exec(
    `UPDATE rosters SET paused = 0 WHERE paused = 1 AND game_id IN (${upcoming})`,
    teamId,
    now,
  );
  for (const { id, revision } of sql
    .exec<{ id: string; revision: number | null }>(
      `SELECT g.id, r.revision FROM (${upcoming}) g LEFT JOIN rosters r ON r.game_id = g.id
     WHERE r.game_id IS NOT NULL OR EXISTS (SELECT 1 FROM availability a WHERE a.game_id = g.id
       AND a.status = 'in' AND a.wait_seq IS NULL AND a.reconfirm = 0)`,
      teamId,
      now,
    )
    .toArray()) {
    if (revision === null) ensureRoster(sql, id, by, now);
    else rebuildRoster(sql, id, by, revision, now);
  }
}

/** Rebuild (after "Rebuild lineup?"): regenerates the unlocked slots, published or not. */
export function rebuildRoster(
  sql: Sql,
  gameId: string,
  by: string,
  revision: number,
  now: number,
  /** Hand moves are given up too; the goalie keeps the net. */
  { dropMoves = false } = {},
) {
  const roster = required(sql, gameId);
  checkRevision(sql, roster, revision);
  const game = findGame(sql, gameId);
  const kept = dropMoves
    ? roster.slots
        .filter((s) => s.position === "G")
        .map((s): RosterSlot => ({ ...s, locked: false, source: "auto" }))
    : roster.slots;
  // An explicit Rebuild takes the team's method as it stands now, and is never answered from the cache.
  const generator = generatorOf(lineupOptions(sql, game.team_id).method);
  sql.exec(
    "UPDATE rosters SET generator = ? WHERE game_id = ?",
    generator,
    gameId,
  );
  const next = generate(sql, game, kept, generator);
  if (save(sql, roster, next.slots, by, now, next.hash))
    noteProposed(sql, gameId, now, next.generator);
  return readRoster(sql, gameId) as Roster;
}

export const filled = (slots: RosterSlot[]): PublishedSlot[] =>
  slots.flatMap((s) =>
    s.personId
      ? [{ slot: s.slot, personId: s.personId, rankUsed: s.rankUsed }]
      : [],
  );

/** The players whose spot differs between two published lineups, with both spots. */
export function spotChanges(before: PublishedSlot[], after: PublishedSlot[]) {
  const was = new Map(before.map((s) => [s.personId, s]));
  const now = new Map(after.map((s) => [s.personId, s]));
  return [...new Set([...was.keys(), ...now.keys()])]
    .filter((id) => !sameSpot(was.get(id)?.slot, now.get(id)?.slot))
    .map((personId) => ({
      personId,
      before: was.get(personId) ?? null,
      after: now.get(personId) ?? null,
    }));
}

/** Edits since the last publish, counted per player whose spot would change. */
export const stagedChanges = (roster: Roster) =>
  roster.state === "published"
    ? Math.max(
        Number(formatChanged(roster)),
        spotChanges(roster.publishedSlots ?? [], filled(roster.slots)).length,
      )
    : 0;

export type PublishResult = {
  roster: Roster;
  /** False when the same lineup was already out: nothing was written. */
  changed: boolean;
  first: boolean;
  /** For an update: the players whose spot moved, was added or was removed. */
  moved: ReturnType<typeof spotChanges>;
};

/** Publish Lineup and Update Lineup: one write; the caller updates the card and queues the notices in the same transaction. */
export function publishRoster(
  sql: Sql,
  gameId: string,
  by: string,
  revision: number,
  now: number,
  gate: PublishGate = {},
): PublishResult {
  const roster = required(sql, gameId);
  const snapshot = filled(roster.slots);
  const first = roster.state === "draft";
  if (!first && !stagedChanges(roster)) {
    // Only positions notes pending: reviewing them clears them; the lineup stays as it is.
    if (roster.needsReview.some(isPositionsNote)) {
      sql.exec(
        "UPDATE rosters SET needs_review = ? WHERE game_id = ?",
        JSON.stringify(roster.needsReview.filter((n) => !isPositionsNote(n))),
        gameId,
      );
      return {
        roster: readRoster(sql, gameId) as Roster,
        changed: false,
        first: false,
        moved: [],
      };
    }
    return { roster, changed: false, first: false, moved: [] };
  }
  checkRevision(sql, roster, revision);
  if (!snapshot.length) throw new InputError("Nobody is In yet");
  // A real write follows: with a hard issue it needs the caller's acknowledgement of exactly these issues (18.7).
  const hard = checkPublish(sql, gameId, gate);
  // A place left after the last publish and still open stays a late out: publishing does not fill it.
  const told = new Set([
    ...(roster.publishedSlots ?? []).map((s) => s.personId),
    ...roster.publishedOut,
  ]);
  sql.exec(
    `UPDATE rosters SET state = 'published', published_revision = revision, published_by = ?, published_at = ?,
       published_slots = ?, publishes = publishes + 1, updated_at = ?, needs_review = ? WHERE game_id = ?`,
    by,
    now,
    JSON.stringify([
      ...snapshot,
      ...roster.slots
        .filter((s) => onIce(s.slot) && !s.personId)
        .map((s) => ({
          slot: s.slot,
          personId: null,
          rankUsed: null,
          ...(!first && s.vacatedBy && told.has(s.vacatedBy)
            ? { vacatedBy: s.vacatedBy }
            : {}),
        })),
    ]),
    now,
    JSON.stringify(
      roster.needsReview.filter(
        (note) => note !== TIME_CHANGED && !isPositionsNote(note),
      ),
    ),
    gameId,
  );
  recordPublish(sql, gameId, by, hard, now);
  notePublished(sql, gameId, now, by !== "auto");
  return {
    roster: readRoster(sql, gameId) as Roster,
    changed: true,
    first,
    moved: first ? [] : spotChanges(roster.publishedSlots ?? [], snapshot),
  };
}

/** The player's spot in the published lineup; undefined while no lineup is out. */
export function publishedSpot(
  sql: Sql,
  gameId: string,
  personId: string,
): Spot | undefined {
  const row = sql
    .exec<{ published_slots: string | null }>(
      "SELECT published_slots FROM rosters WHERE game_id = ? AND state = 'published'",
      gameId,
    )
    .toArray()[0];
  if (!row?.published_slots) return undefined;
  return (
    publishedFilled(row.published_slots).find((s) => s.personId === personId) ??
    null
  );
}

/** `publishedSpot` for several games from one read: games with no lineup out are left out of the map. */
export function publishedSpots(
  sql: Sql,
  gameIds: readonly string[],
  personId: string,
): Map<string, Spot> {
  const spots = new Map<string, Spot>();
  if (gameIds.length === 0) return spots;
  for (const row of sql
    .exec<{ game_id: string; published_slots: string | null }>(
      `SELECT game_id, published_slots FROM rosters WHERE state = 'published' AND game_id IN (${gameIds.map(() => "?").join(",")})`,
      ...gameIds,
    )
    .toArray())
    if (row.published_slots)
      spots.set(
        row.game_id,
        publishedFilled(row.published_slots).find(
          (s) => s.personId === personId,
        ) ?? null,
      );
  return spots;
}

/** A change to a published lineup that nobody has dealt with: a rostered player went Out, or a player went In after it came out. */
export type LateChange = {
  kind: "late-out" | "late-in";
  personId: string;
  /** The place left open, or the not-placed slot the late player waits in. */
  slot: string;
};

/** Never publish an individual fill into a different formation. */
function formatChanged(roster: Roster) {
  const wasUnmatched =
    roster.publishedSlots?.some((s) => isSkaterSlot(s.slot)) ||
    roster.publishedOpen.some(isSkaterSlot);
  return wasUnmatched !== roster.slots.some((s) => isSkaterSlot(s.slot));
}

/**
 * The late changes on a published lineup, read from the lineup itself so a repeat finds the same ones.
 * A late out stands while its place is open and the player who left holds no other slot (one who
 * answered In again waits as a late In); a late In stands while the player waits not placed.
 */
export function lateChanges(roster: Roster): LateChange[] {
  if (roster.state !== "published" || formatChanged(roster)) return [];
  const told = new Set([
    ...(roster.publishedSlots ?? []).map((s) => s.personId),
    ...roster.publishedOut,
  ]);
  const placed = new Set(roster.slots.flatMap((s) => s.personId ?? []));
  return roster.slots.flatMap((s): LateChange[] =>
    !s.personId &&
    s.vacatedBy &&
    onIce(s.slot) &&
    told.has(s.vacatedBy) &&
    !placed.has(s.vacatedBy)
      ? [{ kind: "late-out", personId: s.vacatedBy, slot: s.slot }]
      : s.personId && slotKind(s.slot) === "unplaced"
        ? [{ kind: "late-in", personId: s.personId, slot: s.slot }]
        : [],
  );
}

/**
 * The first log entry of each player's current answer identifies a late change, even when
 * the same player leaves the same place twice. Read the game's log once for all changes.
 */
export function lateOccurrences(sql: Sql, roster: Roster) {
  const changes = lateChanges(roster);
  const kinds = new Map(changes.map((late) => [late.personId, late.kind]));
  const starts = new Map<string, { id: number; at: number }>();
  if (changes.length)
    for (const row of sql.exec<{
      person_id: string;
      id: number;
      status: string;
      at: number;
    }>(
      "SELECT person_id, id, status, at FROM availability_log WHERE game_id = ? ORDER BY id",
      roster.gameId,
    )) {
      const kind = kinds.get(row.person_id);
      if (!kind) continue;
      if ((row.status === "in") !== (kind === "late-in"))
        starts.delete(row.person_id);
      else if (!starts.has(row.person_id)) starts.set(row.person_id, row);
    }
  // Older answers and some guest seats have no corresponding log entry.
  const times = new Map<string, number>();
  if (starts.size < kinds.size)
    for (const row of sql.exec<{ person_id: string; set_at: number }>(
      "SELECT person_id, set_at FROM availability WHERE game_id = ?",
      roster.gameId,
    ))
      times.set(row.person_id, row.set_at);
  const occurrences = changes.map((late) => {
    const start = starts.get(late.personId);
    const at = start?.at ?? times.get(late.personId);
    const key = `${late.personId}:${start?.id ?? `a${at ?? 0}`}`;
    return { late, key, at };
  });
  const byKey = new Map(occurrences.map(({ late, key }) => [key, late]));
  return {
    revision: roster.revision,
    occurrences,
    find(kind: string, key: string | undefined) {
      const late = key ? byKey.get(key) : undefined;
      return late?.kind === kind ? late : undefined;
    },
  };
}

/**
 * The players free to fill an open place, best first: spares, then players not placed, each the one who
 * ranked the place's position highest. A goal is filled only by someone who ranked Goalie.
 */
export function fillCandidates(
  sql: Sql,
  roster: Roster,
  slot: string,
): { from: string; personId: string }[] {
  const open = roster.slots.find((s) => s.slot === slot);
  if (!open || open.personId || !onIce(open.slot)) return [];
  const teamId = findGame(sql, roster.gameId).team_id;
  const cost = (s: RosterSlot) =>
    rankAt(
      ranksOf(sql, s.personId as string, teamId, roster.gameId),
      open.position,
    ) ?? 9;
  return (["spare", "unplaced"] as const).flatMap((kind) =>
    roster.slots
      .filter(
        (s) =>
          s.personId &&
          slotKind(s.slot) === kind &&
          (isSkaterSlot(open.slot)
            ? !ranksOf(sql, s.personId, teamId, roster.gameId).G
            : open.position !== "G" || cost(s) < 9),
      )
      .sort((a, b) => cost(a) - cost(b) || slotOrder(a.slot, b.slot))
      .map((s) => ({ from: s.slot, personId: s.personId as string })),
  );
}

/** The best fill for an open place among the players not already offered elsewhere. */
export function fillFor(
  sql: Sql,
  roster: Roster,
  slot: string,
  taken: ReadonlySet<string> = new Set(),
): { from: string; personId: string } | null {
  return (
    fillCandidates(sql, roster, slot).find((c) => !taken.has(c.personId)) ??
    null
  );
}

/**
 * Move In on a late alert: one player from Spare or Not placed into one open place, and only that
 * change published. Every other staged edit stays staged, and every other open place stays open.
 */
export function publishFill(
  sql: Sql,
  gameId: string,
  by: string,
  revision: number,
  slot: string,
  personId: string,
  now: number,
  gate: PublishGate = {},
): PublishResult {
  const roster = required(sql, gameId);
  checkRevision(sql, roster, revision);
  const hole = roster.slots.find((s) => s.slot === slot);
  const from = roster.slots.find((s) => s.personId === personId);
  if (
    roster.state !== "published" ||
    formatChanged(roster) ||
    !hole ||
    hole.personId ||
    !onIce(hole.slot) ||
    !from ||
    !["spare", "unplaced"].includes(slotKind(from.slot))
  )
    throw new InputError(changedBy(sql, roster));
  // The filling player's hard issues go through the publish gate; a fill adds nothing the others did not face.
  const hard = checkPublish(sql, gameId, gate, personId);
  const after = moveSlot(sql, gameId, by, from.slot, slot, revision, now);
  const json = sql
    .exec<{ published_slots: string }>(
      "SELECT published_slots FROM rosters WHERE game_id = ?",
      gameId,
    )
    .one().published_slots;
  const before = stored(json);
  const next: Stored[] = [
    ...before.filter((s) => s.slot !== slot && s.personId !== personId),
    {
      slot,
      personId,
      rankUsed: after.slots.find((s) => s.slot === slot)?.rankUsed ?? null,
    },
  ].sort(
    (a, b) =>
      Number(a.personId === null) - Number(b.personId === null) ||
      slotOrder(a.slot, b.slot),
  );
  const text = JSON.stringify(next);
  sql.exec(
    "UPDATE rosters SET published_by = ?, published_at = ?, published_slots = ?, publishes = publishes + 1 WHERE game_id = ?",
    by,
    now,
    text,
    gameId,
  );
  recordPublish(sql, gameId, by, hard, now, true);
  notePublished(sql, gameId, now, true);
  return {
    roster: readRoster(sql, gameId) as Roster,
    changed: true,
    first: false,
    moved: spotChanges(publishedFilled(json), publishedFilled(text)),
  };
}

/**
 * A player who moved up from the waitlist after the lineup came out: a Spare at once, and only that
 * row published (as `publishFill` publishes one change). False when no lineup is out.
 */
export function publishSpare(
  sql: Sql,
  gameId: string,
  personId: string,
  now: number,
): boolean {
  if (!hasRosters(sql)) return false;
  const roster = readRoster(sql, gameId);
  if (roster?.state !== "published") return false;
  if (roster.slots.some((s) => s.personId === personId)) return true;
  const used = new Set(roster.slots.map((s) => s.slot));
  let n = 0;
  let name: string;
  do name = `S${++n}`;
  while (used.has(name));
  save(
    sql,
    roster,
    [
      ...roster.slots,
      {
        slot: name,
        personId,
        position: "X",
        line: 0,
        rankUsed: null,
        source: "auto",
        locked: false,
        vacatedBy: null,
      },
    ],
    null,
    now,
  );
  const json = sql
    .exec<{ published_slots: string }>(
      "SELECT published_slots FROM rosters WHERE game_id = ?",
      gameId,
    )
    .one().published_slots;
  const next: Stored[] = [
    ...stored(json).filter((s) => s.personId !== personId),
    { slot: name, personId, rankUsed: null },
  ].sort(
    (a, b) =>
      Number(a.personId === null) - Number(b.personId === null) ||
      slotOrder(a.slot, b.slot),
  );
  sql.exec(
    "UPDATE rosters SET published_slots = ?, publishes = publishes + 1 WHERE game_id = ?",
    JSON.stringify(next),
    gameId,
  );
  return true;
}

/**
 * More players dressed than a seat's maximum (after a Move in or a lowered maximum): how many too
 * many, the maximums they pass, and who to scratch per seat (subs first, then the latest answers).
 * Both counts come from the same dressed slots, so N too many always comes with N suggestions.
 */
export function overMaximum(
  sql: Sql,
  roster: Roster,
): { limit: number; over: number; suggested: string[] } | null {
  const game = findGame(sql, roster.gameId);
  const bench = benchCount(sql, roster.gameId);
  // Everyone holding a seat, as `benchCount` counts them: a reconfirming player keeps theirs; a waiting or suspended player holds none, so they never count toward the maximum.
  const holding = heldAnswersFor(sql, roster.gameId).filter(
    (row) => row.status === "in" && row.wait_seq === null,
  );
  const suspended = suspendedAmong(
    sql,
    roster.gameId,
    holding.map((row) => row.person_id),
  );
  const answers = new Map(
    holding
      .filter((row) => !suspended.has(row.person_id))
      .map((row) => [row.person_id, row]),
  );
  const seat = (personId: string) =>
    seatIn(sql, game, personId, answers.get(personId)?.guest === 1);
  const sub = (s: RosterSlot) =>
    answers.get(s.personId as string)?.guest ? 0 : 1;
  const answered = (s: RosterSlot) =>
    answers.get(s.personId as string)?.first_set_at ?? 0;
  const scratchFirst = (a: RosterSlot, b: RosterSlot) =>
    sub(a) - sub(b) ||
    answered(b) - answered(a) ||
    fnv1a(`${roster.gameId}:${a.personId}`) -
      fnv1a(`${roster.gameId}:${b.personId}`);
  const dressed = roster.slots.filter(
    (s) => s.personId && slotKind(s.slot) !== "scratch",
  );
  // Until the old Maximum is converted, a team with only that one counts everyone dressed against it.
  const old =
    bench.skaters.max === null && bench.goalies.max === null
      ? gameSettings(sql, game.team_id).max_dressed
      : null;
  if (old !== null) {
    if (dressed.length <= old) return null;
    const over = dressed.length - old;
    const suggested = [...dressed]
      .sort(scratchFirst)
      .slice(0, over)
      .map((s) => s.slot);
    return { limit: old, over, suggested };
  }
  let limit = 0;
  let over = 0;
  const suggested: string[] = [];
  for (const [kind, key] of [
    ["goalie", "goalies"],
    ["skater", "skaters"],
  ] as [Seat, "goalies" | "skaters"][]) {
    const max = bench[key].max;
    if (max === null) continue;
    const seatedHere = dressed.filter(
      (s) =>
        answers.has(s.personId as string) &&
        seat(s.personId as string) === kind,
    );
    const extra = seatedHere.length - max;
    if (extra <= 0) continue;
    limit += max;
    over += extra;
    suggested.push(
      ...seatedHere
        .sort(scratchFirst)
        .slice(0, extra)
        .map((s) => s.slot),
    );
  }
  return over ? { limit, over, suggested } : null;
}

/** Scratches the players in the given slots (Apply, or the ones a Captain or Alternate chose), one revision at a time. */
export function scratchSlots(
  sql: Sql,
  gameId: string,
  by: string,
  revision: number,
  slots: string[],
  now: number,
) {
  let roster = required(sql, gameId);
  checkRevision(sql, roster, revision);
  const who = slots.flatMap((slot) => {
    const s = roster.slots.find((x) => x.slot === slot);
    return s?.personId ? [s.personId] : [];
  });
  for (const personId of who) {
    const from = roster.slots.find((s) => s.personId === personId);
    if (!from) continue;
    roster = moveSlot(
      sql,
      gameId,
      by,
      from.slot,
      SCRATCH,
      roster.revision,
      now,
    );
  }
  return roster;
}
