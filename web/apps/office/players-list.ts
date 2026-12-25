import { leagueRowRef } from "../../../src/people/ref";
import type { PlayerRow, playersView } from "../../../src/team/players";

export type PlayersView = NonNullable<ReturnType<typeof playersView>> & {
  /** What the teams' league sources offer: `roster` is whether any reads rosters. */
  league: { roster: boolean };
  csrf: string;
  timeZone: string;
  guildId: string;
};
export type MatchReview = NonNullable<PlayersView["matchReview"]>;
type Suggestion = PlayerRow["suggestions"][number];

/** Statuses that need a league roster. Without one there is nothing to filter by. */
export const FROM_ROSTER = [
  "review",
  "conflict",
  "league-only",
  "not-on-league",
];
export const STATUSES = [
  { value: "review", label: "Review" },
  { value: "conflict", label: "Conflict" },
  { value: "league-only", label: "League only" },
  { value: "not-on-league", label: "Not on league" },
  { value: "suspended", label: "Suspended" },
  { value: "likely", label: "Likely suspension" },
  { value: "ignored", label: "Hidden" },
];

/** League-only keys can contain a name, so an address carries a digest of them. */
export const playerRef = (row: PlayerRow) =>
  row.personId ?? leagueRowRef(row.key);
export const playerName = (row: PlayerRow) =>
  row.name || row.discord?.name || "Player";
export const leagueKey = (target: string) =>
  target.split(":").slice(0, 2).join(":");
export const suggestionRefs = (row: PlayerRow) =>
  row.suggestions.map((s) => s.ref);
export const teamIds = (row: PlayerRow) => [
  ...new Set([...row.teams, ...row.leagueTeams]),
];

/** What a selection was made on. A row that changed since is no longer chosen. */
export const selectionKey = (row: PlayerRow) =>
  JSON.stringify([
    row.key,
    row.name,
    row.number,
    row.teams,
    row.status,
    row.links,
    row.suggestions,
    row.candidates,
  ]);

/** A match that one press for many cannot settle. */
export const conflicted = (row: PlayerRow) =>
  row.status === "conflict" ||
  row.suggestions.length !== 1 ||
  row.suggestions.some(
    (s) =>
      s.holder ||
      s.others.length ||
      row.links.some(
        (link) =>
          leagueKey(link.ref) === leagueKey(s.ref) && link.ref !== s.ref,
      ),
  );

const SHARED = ["name", "number", "role"];
/** Why a league player is suggested, in words: "Same name and number". */
export function reasons(evidence: string[]) {
  const shared = evidence.filter((item) => SHARED.includes(item));
  const same =
    shared.length > 1
      ? `${shared.slice(0, -1).join(", ")} and ${shared.at(-1)}`
      : shared[0];
  return [
    same && `Same ${same}`,
    evidence.includes("last-season") && "Played last season",
  ]
    .filter(Boolean)
    .join(". ");
}

export const chipText = (
  player: Pick<Suggestion, "name" | "number" | "leagueTeam">,
) =>
  [
    [player.name, player.number].filter(Boolean).join(" "),
    player.leagueTeam ?? "",
  ]
    .filter(Boolean)
    .join(", ");

/** The league's own spelling and number, where they differ from the club's. */
export function leagueWords(
  row: { name: string; number: string },
  league: { name: string; number: string },
) {
  const number =
    league.number === row.number || !league.number ? "" : league.number;
  if (league.name === row.name && !number) return "";
  return `${[league.name, number].filter(Boolean).join(" ")} in the league`;
}

/** What a conflict is with. */
function conflictWord({ suggestions, candidates }: PlayerRow) {
  const held = suggestions.find((s) => s.holder)?.holder;
  if (held) return `Linked to ${held.name}`;
  if (suggestions.length > 1) return `${suggestions.length} possible matches`;
  const other = suggestions[0]?.others[0];
  if (other) return `Also matches ${other.name}`;
  // A league player nobody is linked to: the people it is suggested for.
  if (candidates.length > 1)
    return `Suggested for ${candidates.length} players`;
  return candidates[0] ? `Suggested for ${candidates[0].name}` : "Conflict";
}

/** The word beside a name. `quiet` asks for nothing. An ordinary row has none. */
export function statusWord(
  row: PlayerRow,
): { word: string; quiet?: boolean } | null {
  if (row.status === "conflict") return { word: conflictWord(row) };
  if (row.suspended) return { word: "Suspended" };
  if (row.likely) return { word: "Likely suspension" };
  if (row.status === "review")
    return {
      word: row.suggestions.some((s) => s.claim) ? "Waiting" : "Suggested link",
    };
  if (row.status === "not-on-league") return { word: "Not on league" };
  if (row.status === "league-only") return { word: "League only", quiet: true };
  if (row.status === "ignored") return { word: "Hidden", quiet: true };
  return null;
}

export const toDecide = (row: PlayerRow) => {
  const said = statusWord(row);
  return !!said && !said.quiet;
};

export type Order = {
  column: string;
  direction: "ascending" | "descending";
} | null;

/** Decisions first, or by the heading that was pressed. */
export function ordered(rows: readonly PlayerRow[], by: Order) {
  const last = (row: PlayerRow) => (row.number === "" ? Infinity : +row.number);
  const compare = (a: PlayerRow, b: PlayerRow) =>
    by?.column === "number"
      ? last(a) - last(b) || 0
      : by
        ? playerName(a).localeCompare(playerName(b), "en", {
            sensitivity: "base",
          })
        : Number(toDecide(b)) - Number(toDecide(a));
  const sign = by?.direction === "descending" ? -1 : 1;
  return [...rows].sort((a, b) => sign * compare(a, b));
}

export function found(rows: readonly PlayerRow[], text: string) {
  const needle = text.trim().toLowerCase();
  if (!needle) return [...rows];
  const said = (name?: string | null) =>
    (name ?? "").toLowerCase().includes(needle);
  return rows.filter(
    (row) =>
      said(row.name) ||
      said(row.discord?.name) ||
      (row.number !== "" && row.number === needle.replace(/^#/, "")) ||
      row.links.some((link) => said(link.name)) ||
      row.suggestions.some((s) => said(s.name)),
  );
}

/** How many of the club's players a chip would show. The full list leaves out
 * the ignored, so there is no count of those. */
export function countOf(
  rows: readonly PlayerRow[],
  filter: { team?: string; status?: string },
) {
  if (filter.status === "ignored") return undefined;
  return rows.filter((row) => {
    const on = teamIds(row);
    if (
      filter.team === "none"
        ? on.length > 0
        : filter.team && !on.includes(filter.team)
    )
      return false;
    if (!filter.status) return true;
    if (filter.status === "suspended") return row.suspended;
    if (filter.status === "likely") return row.likely;
    return row.status === filter.status;
  }).length;
}

export type Bulk = "player-link" | "player-dismiss" | "player-ignore";
export type Batch =
  { kind: "all"; review: MatchReview } | { kind: Bulk; rows: PlayerRow[] };
export const BATCH_LIMIT = 200;

/** Who a batch is for, who it leaves out, and what is sent. */
export function batchOf(batch: Batch, restoring: boolean) {
  if (batch.kind === "all")
    return {
      count: batch.review.matches.length,
      rows: [],
      out: [],
      over: false,
      payload: {
        action: "player-confirm-strong",
        expectedMatches: batch.review.revision,
      },
    };
  const { kind } = batch;
  const out = kind === "player-link" ? batch.rows.filter(conflicted) : [];
  const rows = batch.rows.filter((row) => !out.includes(row));
  return {
    count: rows.length,
    rows,
    out,
    over: kind !== "player-ignore" && rows.length > BATCH_LIMIT,
    payload:
      kind === "player-ignore"
        ? {
            action: kind,
            subjects: rows.map((row) => `person:${row.personId}`),
            clear: restoring,
          }
        : {
            action: kind,
            items: rows.map((row) => ({
              personId: row.personId,
              expectedSuggestions: suggestionRefs(row),
            })),
          },
  };
}

/** Whether what the pane shows is still what the club has. */
export const batchChanged = (
  batch: Batch,
  latest: MatchReview | undefined,
  players: readonly PlayerRow[],
) => {
  if (batch.kind === "all") return batch.review.revision !== latest?.revision;
  const now = new Set(players.map(selectionKey));
  return batch.rows.some((row) => !now.has(selectionKey(row)));
};

/** A match the player asked for is accepted. One the club only suggests is confirmed. */
export const matchVerb = (claimed: readonly boolean[]) =>
  claimed.length && claimed.every(Boolean) ? "Accept" : "Confirm";

/** What a press for another pane does to the one that stands: nothing while a
 * batch is being sent, and typed words are asked about before the form goes. */
export const paneStep = (standing: unknown, next: unknown, sending: boolean) =>
  sending ? "stay" : standing === "add" && next !== "add" ? "ask" : "go";

/** What a join takes along. Nothing to take has no row; a single thing just moves. */
export const movedRows = (moved: {
  teams: number;
  stats: number;
  answers: number;
  lineupSpots: number;
  penalties: number;
  suspensions: number;
  phone: boolean;
  leagueLink: boolean;
}) =>
  (
    [
      ["Teams", moved.teams],
      ["Game records", moved.stats],
      ["Answers", moved.answers],
      ["Lineup spots", moved.lineupSpots],
      ["Penalties", moved.penalties],
      ["Suspensions", moved.suspensions],
      ["Phone number", moved.phone && "Moves"],
      ["League link", moved.leagueLink && "Moves"],
    ] as const
  ).flatMap(([name, count]) =>
    count ? [{ key: name, name, end: String(count) }] : [],
  );

/**
 * Who a team's players are: by role, by hand and on the league's roster, as the
 * team's own side lists them. Every count of a team's players comes from here.
 */
export const playsFor = (player: {
  teams: readonly string[];
  leagueTeams?: readonly string[];
}) => new Set([...player.teams, ...(player.leagueTeams ?? [])]);
