import { Temporal } from "@js-temporal/polyfill";

/** Days since the last sharpen that count as the maximum, and for a member never sharpened. */
export const OFFER_MAX_DAYS = 56;

export type OfferMember = {
  userId: string;
  /** Epoch ms of the most recent completed sharpening on this server, null when never. */
  lastSharpenAt: number | null;
  /** Has a saved Sharpen profile. Without one the member is never returned and is left out of pTeam. */
  hasProfile: boolean;
  /** Answered In for the game. */
  registered: boolean;
  /** Epoch ms of the In answer; only read for registered members. */
  answeredAt: number | null;
  /**
   * May receive an offer now (booking role and window, no reservation, no offer yet). An
   * ineligible member is still ranked, so it shapes the percentiles, but is never returned.
   */
  eligible: boolean;
};

export type OfferSettings = {
  offerHoldDays: number;
  timeZone: string;
};

export type RankedOffer = {
  userId: string;
  days: number;
  pTeam: number;
  pIn: number;
  score: number;
  registered: boolean;
};

const WEIGHT_T = 0.5;
const WEIGHT_IN = 0.3;
const WEIGHT_TEAM = 0.2;

function wholeDays(
  lastSharpenAt: number | null,
  now: number,
  timeZone: string,
): number {
  if (lastSharpenAt === null) return OFFER_MAX_DAYS;
  const local = (ms: number) =>
    Temporal.Instant.fromEpochMilliseconds(ms)
      .toZonedDateTimeISO(timeZone)
      .toPlainDate();
  const days = local(lastSharpenAt).until(local(now), {
    largestUnit: "days",
  }).days;
  return Math.min(OFFER_MAX_DAYS, Math.max(0, days));
}

/** Percentile per value: 1 the most days, 0 the fewest, ties share the mean rank, a lone value is 1. */
function percentiles(days: number[]): number[] {
  const n = days.length;
  if (n === 1) return [1];
  return days.map((d) => {
    let below = 0;
    let equal = 0;
    for (const other of days) {
      if (other < d) below++;
      else if (other === d) equal++;
    }
    const meanRank = below + (equal + 1) / 2;
    return (meanRank - 1) / (n - 1);
  });
}

/**
 * Orders the members of one team who may receive an offer, best first. Percentiles are taken
 * over every member with a profile (pTeam) and every member who answered In, with or without a
 * profile (pIn), eligible or not. Members without a profile, ineligible members and those inside the hold (fewer than offerHoldDays calendar days in the
 * server time zone since their last sharpen) are ranked but never returned. Order: score
 * descending, longer days, earlier In answer, user id.
 */
export function rankOffers(
  members: readonly OfferMember[],
  now: number,
  settings: OfferSettings,
): RankedOffer[] {
  const pool = members.map((m) => ({
    m,
    days: wholeDays(m.lastSharpenAt, now, settings.timeZone),
  }));
  const profiled = pool.filter((x) => x.m.hasProfile);
  const teamP = percentiles(profiled.map((x) => x.days));
  const teamByUser = new Map(
    profiled.map((x, i) => [x.m.userId, teamP[i] as number]),
  );
  // An In member without a profile counts as never sharpened here.
  const registered = pool.filter((x) => x.m.registered);
  const inP = percentiles(
    registered.map((x) => (x.m.hasProfile ? x.days : OFFER_MAX_DAYS)),
  );
  const inByUser = new Map(
    registered.map((x, i) => [x.m.userId, inP[i] as number]),
  );

  const ranked = pool.flatMap((x) => {
    if (!x.m.hasProfile || !x.m.eligible || x.days < settings.offerHoldDays)
      return [];
    const pTeam = teamByUser.get(x.m.userId) as number;
    const pIn = inByUser.get(x.m.userId) ?? pTeam;
    const score =
      WEIGHT_T * (x.days / OFFER_MAX_DAYS) +
      WEIGHT_IN * pIn +
      WEIGHT_TEAM * pTeam;
    return [
      {
        userId: x.m.userId,
        days: x.days,
        pTeam,
        pIn,
        score,
        registered: x.m.registered,
        answeredAt: x.m.registered
          ? (x.m.answeredAt ?? Number.POSITIVE_INFINITY)
          : Number.POSITIVE_INFINITY,
      },
    ];
  });
  ranked.sort(
    (a, b) =>
      b.score - a.score ||
      b.days - a.days ||
      a.answeredAt - b.answeredAt ||
      (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0),
  );
  return ranked.map(({ answeredAt: _answeredAt, ...r }) => r);
}

/** free slots + offerExtra - outstanding offers, never below 0. */
export function offerCapacity(input: {
  freeSlots: number;
  offerExtra: number;
  outstanding: number;
}): number {
  return Math.max(0, input.freeSlots + input.offerExtra - input.outstanding);
}

export type TeamShareInput = {
  teamId: string;
  /** Epoch ms the team's game starts; a person on two teams counts for the earlier game. */
  startsAt: number;
  /** The team's registered eligible members without an offer, with their rankOffers score. */
  members: readonly { userId: string; score: number }[];
};

/**
 * Splits capacity over the teams sharing a session. Each team gets a share proportional to its
 * registered eligible members, at least 1 while capacity lasts (the teams with the highest top
 * score first), the remainder one by one to the team with the highest unserved score. A share
 * never exceeds the team's registered eligible members. A person on several teams counts once,
 * for the team whose game starts first (design 8.10), then the lower team id.
 */
export function shareOffers(
  capacity: number,
  teams: readonly TeamShareInput[],
): Map<string, number> {
  const shares = new Map<string, number>(teams.map((t) => [t.teamId, 0]));
  const owner = new Map<string, { teamId: string; startsAt: number }>();
  for (const t of teams)
    for (const m of t.members) {
      const cur = owner.get(m.userId);
      if (
        !cur ||
        t.startsAt < cur.startsAt ||
        (t.startsAt === cur.startsAt && t.teamId < cur.teamId)
      )
        owner.set(m.userId, { teamId: t.teamId, startsAt: t.startsAt });
    }
  const live = teams
    .map((t) => ({
      teamId: t.teamId,
      scores: t.members
        .filter((m) => owner.get(m.userId)?.teamId === t.teamId)
        .map((m) => m.score)
        .sort((a, b) => b - a),
    }))
    .filter((t) => t.scores.length > 0)
    .sort((a, b) => (a.teamId < b.teamId ? -1 : a.teamId > b.teamId ? 1 : 0));
  let left = Math.max(0, Math.floor(capacity));
  if (live.length === 0 || left === 0) return shares;

  const unserved = (t: { teamId: string; scores: number[] }) =>
    t.scores[shares.get(t.teamId) as number] ?? Number.NEGATIVE_INFINITY;
  const byUnserved = (a: (typeof live)[number], b: (typeof live)[number]) =>
    unserved(b) - unserved(a) ||
    (a.teamId < b.teamId ? -1 : a.teamId > b.teamId ? 1 : 0);

  if (left < live.length) {
    for (const t of [...live].sort(byUnserved).slice(0, left))
      shares.set(t.teamId, 1);
    return shares;
  }
  const total = live.reduce((sum, t) => sum + t.scores.length, 0);
  for (const t of live) {
    const share = Math.max(
      1,
      Math.min(t.scores.length, Math.floor((left * t.scores.length) / total)),
    );
    shares.set(t.teamId, share);
  }
  left -= [...shares.values()].reduce((sum, n) => sum + n, 0);
  // The minimum of 1 can overshoot capacity: take back from the largest shares.
  while (left < 0) {
    const biggest = [...live].sort(
      (a, b) =>
        (shares.get(b.teamId) as number) - (shares.get(a.teamId) as number),
    )[0] as (typeof live)[number];
    shares.set(biggest.teamId, (shares.get(biggest.teamId) as number) - 1);
    left++;
  }
  while (left > 0) {
    const open = live.filter(
      (t) => (shares.get(t.teamId) as number) < t.scores.length,
    );
    const next = open.sort(byUnserved)[0];
    if (!next) break;
    shares.set(next.teamId, (shares.get(next.teamId) as number) + 1);
    left--;
  }
  return shares;
}
