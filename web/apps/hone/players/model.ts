import { evenings } from "../../../../src/team/coaching/evening";
import { roleOf } from "../../../../src/team/coaching/reads";
import { keyOf } from "../../../../src/team/coaching/report-key";
import {
  type Finding,
  isRisk,
  topics,
} from "../../../../src/team/coaching/topics";
import type { HoneData } from "../../../../src/team/coaching/view";
import { viewerFirst } from "../../../../src/team/viewer-first";
import { clubZone } from "../club-zone";
import type { DateClip } from "../date/model";
import type { Dated } from "../one/dates";
import { ownShifts } from "../one/own-film";
import { clipsOf } from "../review/clips";
import {
  forGame,
  gameDates,
  person,
  resolve,
  reviewJersey,
} from "../review/model";

/** Whom the address names: a page opened here holds the player, a link their
 * key. */
export function playerOf(data: HoneData, asked?: string) {
  if (!asked) return;
  return [
    ...(data.evidence?.players ?? []).map((p) => p.id),
    ...(data.reviews ?? []).map((r) => r.personId),
    ...data.practice.roster.map((p) => p.id),
  ].find((id) => id === asked || keyOf(id) === asked);
}

export type PlayerRow = {
  id: string;
  /** What the address holds of them. */
  key: string;
  name: string;
  number?: string;
  /** The number on the film of every chosen game, and its color. */
  wore?: string;
  color?: string;
  /** What needs work first. */
  habit?: Finding;
  /** Games with numbers and nothing seen yet. */
  games: number;
  /** Shifts on the film of the chosen scrimmages. */
  shifts: number;
  /** Where the film saw them. Empty before it did. */
  roles: Role[];
};
export type Role = "skater" | "goalie";

/** A clip of a player, with whose it is. */
export type PlayerClip = DateClip & { player: PlayerRow };

/** How well a habit goes, whichever way it is counted. */
const share = ({ key, hits, seen }: Finding) =>
  isRisk(key) ? 1 - hits / seen : hits / seen;

/** What was seen of a player, what needs work first. */
export const habitsOf = (findings: Finding[]) =>
  findings
    .filter((f) => f.seen > 0 && topics[f.key].kind !== "scout")
    .toSorted((a, b) => share(a) - share(b) || b.seen - a.seen);

const seenOf = (data: HoneData, id: string, game?: string) =>
  habitsOf(forGame(resolve(data, { kind: "player", id }).findings ?? [], game));

/** Every clip of these habits, the newest date first. A play that somebody
 * said is not theirs stands nowhere outside its own game. */
export const newest = (findings: Finding[]): DateClip[] =>
  findings
    .flatMap((f) => clipsOf(f).map((clip) => ({ ...clip, habit: f.key })))
    .filter((clip) => !clip.item.out)
    .toSorted(
      (a, b) => b.row.at - a.row.at || +a.matched - +b.matched || b.at - a.at,
    );

/** The players of the team, those with film before those without. */
export function playerRows(data: HoneData, asked?: string) {
  const ids = new Set([
    ...(data.evidence?.players ?? []).map((p) => p.id),
    ...(data.reviews ?? []).map((r) => r.personId),
    ...data.practice.roster.map((p) => p.id),
  ]);
  const dates = new Map<string, Dated>();
  const me = data.practice.self?.id;
  const evening = evenings(data, clubZone());
  const game = asked && evening.id(asked);
  const rows = [...ids].flatMap((id): PlayerRow[] => {
    const info = person(data, id);
    if (!info) return [];
    const findings = resolve(data, { kind: "player", id }).findings ?? [];
    // A pair's recap stands under the archive's address.
    const reviews = (data.reviews ?? [])
      .filter((r) => r.personId === id)
      .map((r) => ({ ...r, gameId: evening.id(r.gameId) }));
    const film = ownShifts(data, { kind: "player", id });
    for (const { game: date, session } of film)
      dates.set(date, {
        id: date,
        at: session.startsAt,
        title: session.opponent,
        session: "scrimmage",
      });
    for (const d of datesOf(findings, reviews, evening)) dates.set(d.id, d);
    const shown = film.filter((f) => !game || f.game === game);
    const here = gameDates(findings, reviews).filter(
      (d) => !game || evening.id(d.id) === game,
    );
    const print =
      here.length > 0
        ? reviewJersey(here, findings, reviews, info.number)
        : undefined;
    const [habit] = seenOf(data, id, game);
    return [
      {
        id,
        key: keyOf(id),
        name: info.name,
        number: String(print?.number ?? info.number ?? "") || undefined,
        wore: print?.number,
        color: print?.color,
        habit,
        // The review of a scrimmage is no game: its shifts are counted.
        games: [...new Set(here.map((d) => evening.id(d.id)))].filter(
          (id) => !film.some((f) => f.game === id),
        ).length,
        shifts: shown.reduce((sum, f) => sum + f.shifts.length, 0),
        roles: rolesOf(findings, reviews, game, shown.length > 0),
      },
    ];
  });
  return {
    rows: viewerFirst(
      rows.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)),
      (p) => p.id === me && !!p.habit,
    ),
    dates: [...dates.values()].sort((a, b) => b.at - a.at),
  };
}

const rank = (p: PlayerRow) => (p.habit ? 0 : p.games || p.shifts ? 1 : 2);

type Reviews = NonNullable<HoneData["reviews"]>;

/** A roster position alone does not say who was in net. */
function rolesOf(
  findings: Finding[],
  reviews: Reviews,
  game?: string,
  skated?: boolean,
) {
  const roles = new Set<Role>([
    ...(skated ? (["skater"] as const) : []),
    ...habitsOf(forGame(findings, game)).map(roleOf),
    ...reviews.filter((r) => !game || r.gameId === game).map((r) => r.role),
  ]);
  return [...roles];
}

/** The film whose sweaters can still be linked to this player. */
export function linkable(data: HoneData, { id, number }: Linked) {
  const sessions = data.scrimmages?.sessions ?? [];
  const linked =
    !!number ||
    data.reviews?.some((r) => r.personId === id) ||
    sessions.some((s) => s.links?.some((l) => l.personId === id));
  return linked ? undefined : sessions[0];
}
type Linked = Pick<PlayerRow, "id" | "number">;

/** Every date of one player, the newest first, one for a pair. */
export function datesOf(
  findings: Finding[],
  reviews: Reviews,
  evening: ReturnType<typeof evenings>,
): Dated[] {
  const sessions = new Map(
    findings.flatMap((f) => f.games.map((g) => [g.id, g.session] as const)),
  );
  const dates = gameDates(findings, reviews).map((d) => {
    const id = evening.id(d.id);
    return {
      ...d,
      id,
      session:
        evening.session(id) || d.id.startsWith("scrimmage-")
          ? ("scrimmage" as const)
          : sessions.get(d.id),
    };
  });
  return [...new Map(dates.map((d) => [d.id, d])).values()];
}

/** The newest play of each player, the newest of all first. */
export function newClips(
  data: HoneData,
  rows: readonly PlayerRow[],
  game?: string,
): PlayerClip[] {
  return rows
    .flatMap((player) => {
      const [clip] = newest(seenOf(data, player.id, game));
      return clip && player.id !== data.practice.self?.id
        ? [{ ...clip, player }]
        : [];
    })
    .toSorted((a, b) => b.row.at - a.row.at);
}

/** What was sent and can still be watched, by the date of the clip: the day it
 * was sent is not kept. */
export function sentClips(
  data: HoneData,
  rows: readonly PlayerRow[],
  game?: string,
): PlayerClip[] {
  const sent = new Set(data.sent);
  if (!sent.size) return [];
  return rows
    .flatMap((player) => {
      const once = new Set<string>();
      return newest(seenOf(data, player.id, game)).flatMap((clip) => {
        if (!sent.has(`${player.id}.${clip.id}`) || once.has(clip.id))
          return [];
        once.add(clip.id);
        return [{ ...clip, player }];
      });
    })
    .toSorted((a, b) => b.row.at - a.row.at);
}

/** Beside its column a longer line stands on two, parted where they come out
 * nearest in length. */
export function inTwo(words: string) {
  if (words.length < 13) return [words];
  const all = words.split(" ");
  const cuts = all
    .slice(1)
    .map((_, n) => [all.slice(0, n + 1).join(" "), all.slice(n + 1).join(" ")]);
  const longest = (pair: string[]) => Math.max(...pair.map((p) => p.length));
  return cuts.toSorted((a, b) => longest(a) - longest(b))[0] ?? [words];
}
