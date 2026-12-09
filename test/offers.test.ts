import { Temporal } from "@js-temporal/polyfill";
import { describe, expect, it } from "vitest";
import {
  OFFER_MAX_DAYS,
  type OfferMember,
  offerCapacity,
  rankOffers,
  shareOffers,
} from "../src/team/offers";

const TZ = "America/Los_Angeles";
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 5, 15, 19, 0, 0);
const settings = { offerHoldDays: 14, timeZone: TZ };

function member(
  userId: string,
  daysAgo: number | null,
  extra: Partial<OfferMember> = {},
): OfferMember {
  return {
    userId,
    lastSharpenAt: daysAgo === null ? null : NOW - daysAgo * DAY,
    hasProfile: true,
    registered: true,
    answeredAt: 1000,
    eligible: true,
    ...extra,
  };
}

const ids = (list: { userId: string }[]) => list.map((r) => r.userId);

describe("rankOffers", () => {
  it("orders by score: longest since a sharpen first", () => {
    const r = rankOffers(
      [member("a", 20), member("b", 40), member("c", 30)],
      NOW,
      settings,
    );
    expect(ids(r)).toEqual(["b", "c", "a"]);
    expect(r[0]?.score).toBeCloseTo(0.5 * (40 / 56) + 0.5, 10);
    expect(r[2]?.score).toBeCloseTo(0.5 * (20 / 56), 10);
  });

  it("treats a member never sharpened as 56 days", () => {
    const r = rankOffers([member("a", 30), member("n", null)], NOW, settings);
    expect(r[0]).toMatchObject({ userId: "n", days: OFFER_MAX_DAYS });
  });

  it("caps days at 56", () => {
    const r = rankOffers(
      [member("old", 200), member("n", null)],
      NOW,
      settings,
    );
    expect(r.map((x) => x.days)).toEqual([56, 56]);
  });

  it("returns nothing when everyone is inside the hold", () => {
    expect(
      rankOffers([member("a", 1), member("b", 13)], NOW, settings),
    ).toEqual([]);
  });

  it("includes a member at exactly the hold boundary and excludes one day less", () => {
    const r = rankOffers([member("in", 13), member("edge", 14)], NOW, settings);
    expect(ids(r)).toEqual(["edge"]);
  });

  it("counts calendar days in the server time zone, not elapsed hours", () => {
    // 23:30 local 14 calendar days ago is 13 days 12 hours ago: already outside the hold.
    const lastSharpenAt = Temporal.ZonedDateTime.from(
      "2026-06-01T23:30:00[America/Los_Angeles]",
    ).epochMilliseconds;
    const r = rankOffers([{ ...member("a", 0), lastSharpenAt }], NOW, settings);
    expect(r[0]?.days).toBe(14);
  });

  it("applies the hold boundary on local dates across a DST day", () => {
    const at = (iso: string) =>
      Temporal.ZonedDateTime.from(`${iso}[America/Los_Angeles]`)
        .epochMilliseconds;
    // Clocks go back on 2026-11-01: 13 calendar days is 13 days 2 hours elapsed here.
    const now = at("2026-11-02T00:30:00");
    const r = rankOffers(
      [
        { ...member("edge", 0), lastSharpenAt: at("2026-10-19T23:30:00") },
        { ...member("in", 0), lastSharpenAt: at("2026-10-20T23:30:00") },
      ],
      now,
      settings,
    );
    expect(ids(r)).toEqual(["edge"]);
    expect(r[0]?.days).toBe(14);
  });

  it("scores a lone registered member with percentile 1", () => {
    const r = rankOffers([member("a", 20)], NOW, settings);
    expect(r[0]).toMatchObject({ pTeam: 1, pIn: 1 });
    expect(r[0]?.score).toBeCloseTo(0.5 * (20 / 56) + 0.5, 10);
  });

  it("gives tied days the mean rank", () => {
    const r = rankOffers(
      [
        member("a", 20),
        member("b", 20),
        member("c", 20),
        member("d", 40),
        member("e", 15),
      ],
      NOW,
      settings,
    );
    const by = Object.fromEntries(r.map((x) => [x.userId, x]));
    expect(by.e?.pTeam).toBe(0);
    expect(by.d?.pTeam).toBe(1);
    // ranks 2,3,4 share mean 3 of 5: (3 - 1) / 4
    expect(by.a?.pTeam).toBe(0.5);
    expect(by.b?.pTeam).toBe(0.5);
    expect(by.c?.pTeam).toBe(0.5);
  });

  it("uses the team percentile for a member not yet registered", () => {
    const r = rankOffers(
      [
        member("a", 20),
        member("b", 40, { registered: false, answeredAt: null }),
        member("c", 30),
      ],
      NOW,
      settings,
    );
    const by = Object.fromEntries(r.map((x) => [x.userId, x]));
    expect(by.b?.pIn).toBe(by.b?.pTeam);
    expect(by.b?.pTeam).toBe(1);
    // registered: a and c only
    expect(by.a?.pIn).toBe(0);
    expect(by.c?.pIn).toBe(1);
    expect(by.a?.pTeam).toBe(0);
    expect(by.c?.pTeam).toBe(0.5);
  });

  it("breaks equal scores by longer days, then earlier In answer, then user id", () => {
    const same = rankOffers(
      [
        member("z", 30, { answeredAt: 500 }),
        member("y", 30, { answeredAt: 100 }),
        member("x", 30, { answeredAt: 100 }),
      ],
      NOW,
      settings,
    );
    expect(ids(same)).toEqual(["x", "y", "z"]);
    const answered = rankOffers(
      [
        member("a", 30, { answeredAt: 900 }),
        member("b", 30, { answeredAt: 100 }),
      ],
      NOW,
      settings,
    );
    expect(ids(answered)).toEqual(["b", "a"]);
  });

  it("breaks a real score tie by longer days", () => {
    // Only the 20 and 16 day members answered In. The 34 day member (not In) and the 20 day
    // member score the same although their days differ.
    const members = [
      member("long", 34, { registered: false, answeredAt: null }),
      member("short", 20),
      member("p", 34, { registered: false, answeredAt: null }),
      member("q", 39, { registered: false, answeredAt: null }),
      member("r", 53, { registered: false, answeredAt: null }),
      member("s", 16),
      member("t", 48, { registered: false, answeredAt: null }),
    ];
    const r = rankOffers(members, NOW, settings);
    const by = Object.fromEntries(r.map((x) => [x.userId, x]));
    expect(by.long?.score).toBe(by.short?.score);
    expect(by.long?.days).toBeGreaterThan(by.short?.days as number);
    expect(ids(r).indexOf("long")).toBeLessThan(ids(r).indexOf("short"));
  });

  it("ranks one registered member among several with pIn 1 and a lower pTeam", () => {
    const r = rankOffers(
      [
        member("a", 20, { registered: false, answeredAt: null }),
        member("b", 30),
        member("c", 40, { registered: false, answeredAt: null }),
      ],
      NOW,
      settings,
    );
    const b = r.find((x) => x.userId === "b");
    expect(b).toMatchObject({ pIn: 1, pTeam: 0.5 });
  });

  it("ranks ineligible members but never returns them", () => {
    const eligible = [member("a", 20), member("b", 30)];
    const alone = rankOffers(eligible, NOW, settings);
    expect(alone.find((x) => x.userId === "b")?.pTeam).toBe(1);
    const withOthers = rankOffers(
      [
        ...eligible,
        member("held", 50, { eligible: false }),
        member("recent", 2),
      ],
      NOW,
      settings,
    );
    expect(ids(withOthers)).toEqual(["b", "a"]);
    const by = Object.fromEntries(withOthers.map((x) => [x.userId, x]));
    // a: 2 of 4 below... ranks recent 0, a 1/3, b 2/3, held 1
    expect(by.a?.pTeam).toBeCloseTo(1 / 3, 10);
    expect(by.b?.pTeam).toBeCloseTo(2 / 3, 10);
    // the ineligible In answer also counts in pIn
    expect(by.b?.pIn).toBeCloseTo(2 / 3, 10);
  });

  it("takes pTeam over members with a profile only and never returns one without", () => {
    const r = rankOffers(
      [
        member("a", 20),
        member("b", 40),
        member("x", 50, { hasProfile: false }),
        member("y", 5, { hasProfile: false, registered: false }),
      ],
      NOW,
      settings,
    );
    expect(ids(r)).toEqual(["b", "a"]);
    const by = Object.fromEntries(r.map((x) => [x.userId, x]));
    expect(by.a?.pTeam).toBe(0);
    expect(by.b?.pTeam).toBe(1);
  });

  it("counts an In member without a profile as 56 days in pIn only", () => {
    const r = rankOffers(
      [member("a", 20), member("b", 40), member("x", 1, { hasProfile: false })],
      NOW,
      settings,
    );
    const by = Object.fromEntries(r.map((x) => [x.userId, x]));
    // pIn over 20, 40, 56: a 0, b 0.5
    expect(by.a?.pIn).toBe(0);
    expect(by.b?.pIn).toBe(0.5);
    expect(by.a?.pTeam).toBe(0);
    expect(by.b?.pTeam).toBe(1);
  });

  it("is deterministic for equal input in any input order", () => {
    const base = [
      member("a", 20),
      member("b", 20),
      member("c", 45, { registered: false, answeredAt: null }),
      member("d", null, { answeredAt: 5 }),
      member("e", 14),
      member("f", 3),
    ];
    const expected = rankOffers(base, NOW, settings);
    const orders = [
      [...base].reverse(),
      [base[3], base[0], base[5], base[1], base[4], base[2]] as OfferMember[],
      [base[2], base[4], base[1], base[3], base[5], base[0]] as OfferMember[],
    ];
    for (const order of orders)
      expect(rankOffers(order, NOW, settings)).toEqual(expected);
  });

  it("does not mutate its input", () => {
    const input = [member("b", 40), member("a", 20)];
    const copy = structuredClone(input);
    rankOffers(input, NOW, settings);
    expect(input).toEqual(copy);
  });
});

describe("offerCapacity", () => {
  it.each([
    [{ freeSlots: 3, offerExtra: 0, outstanding: 0 }, 3],
    [{ freeSlots: 3, offerExtra: 2, outstanding: 1 }, 4],
    [{ freeSlots: 1, offerExtra: 0, outstanding: 3 }, 0],
    [{ freeSlots: 0, offerExtra: 3, outstanding: 0 }, 3],
  ])("%o -> %i", (input, expected) => {
    expect(offerCapacity(input)).toBe(expected);
  });
});

describe("shareOffers", () => {
  const team = (teamId: string, scores: number[], startsAt = 0) => ({
    teamId,
    startsAt,
    members: scores.map((score, i) => ({ userId: `${teamId}${i}`, score })),
  });
  const obj = (m: Map<string, number>) => Object.fromEntries(m);

  it("gives a single team the whole capacity up to its registered members", () => {
    expect(obj(shareOffers(3, [team("a", [0.9, 0.8, 0.7, 0.1])]))).toEqual({
      a: 3,
    });
    expect(obj(shareOffers(5, [team("a", [0.9, 0.8])]))).toEqual({ a: 2 });
  });

  it("gives nothing at zero capacity or without registered members", () => {
    expect(obj(shareOffers(0, [team("a", [0.9])]))).toEqual({ a: 0 });
    expect(obj(shareOffers(3, [team("a", []), team("b", [0.4])]))).toEqual({
      a: 0,
      b: 1,
    });
  });

  it("two teams, three slots: proportional to members, the remainder to the highest unserved score", () => {
    const a = team("a", [0.9, 0.2, 0.1, 0.1]);
    const b = team("b", [0.8, 0.7]);
    // floor(3*4/6)=2 and floor(3*2/6)=1: no remainder, the larger team gets more
    expect(obj(shareOffers(3, [a, b]))).toEqual({ a: 2, b: 1 });
    // 4 slots over 3 and 2 members: floors 2 and 1, the remainder goes to b's 0.7
    const c = team("c", [0.9, 0.2, 0.1]);
    expect(obj(shareOffers(4, [c, b]))).toEqual({ c: 2, b: 2 });
  });

  it("three teams, three slots: one each by the at-least-one rule", () => {
    expect(
      obj(
        shareOffers(3, [
          team("a", [0.9, 0.8, 0.7, 0.6]),
          team("b", [0.5]),
          team("c", [0.4]),
        ]),
      ),
    ).toEqual({ a: 1, b: 1, c: 1 });
  });

  it("three teams, two slots: the teams with the highest top scores get one", () => {
    expect(
      obj(
        shareOffers(2, [team("a", [0.3]), team("b", [0.9]), team("c", [0.6])]),
      ),
    ).toEqual({
      a: 0,
      b: 1,
      c: 1,
    });
  });

  it("is proportional above the minimum", () => {
    const big = team("big", [0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2]);
    const small = team("small", [0.9, 0.8]);
    // 1 each, 8 left: floor(8*8/10)=6, floor(8*2/10)=1 capped at 1 -> big 7, small 2, 1 left -> big
    const r = obj(shareOffers(10, [big, small]));
    expect(r.big).toBe(8);
    expect(r.small).toBe(2);
  });

  it("splits the whole capacity in proportion to registered members", () => {
    const a = team("a", [0.5, 0.4, 0.3, 0.2, 0.1, 0.05]);
    const b = team("b", [0.9, 0.8, 0.7, 0.6]);
    expect(obj(shareOffers(5, [a, b]))).toEqual({ a: 3, b: 2 });
    // The minimum of 1 never pushes the total over capacity.
    const tiny = team("tiny", [0.1]);
    const r = obj(
      shareOffers(3, [team("big", [0.9, 0.8, 0.7, 0.6, 0.5]), tiny]),
    );
    expect(r).toEqual({ big: 2, tiny: 1 });
  });

  it("counts a person on two teams once, for the team whose game starts first", () => {
    const shared = { userId: "p", score: 0.9 };
    const a = {
      teamId: "a",
      startsAt: 2000,
      members: [shared, { userId: "a1", score: 0.5 }],
    };
    const b = {
      teamId: "b",
      startsAt: 1000,
      members: [shared, { userId: "b1", score: 0.4 }],
    };
    // p belongs to b: a has 1 member, b has 2; 3 slots -> a 1, b 2
    expect(obj(shareOffers(3, [a, b]))).toEqual({ a: 1, b: 2 });
    expect(obj(shareOffers(3, [b, a]))).toEqual({ a: 1, b: 2 });
    // one slot goes to the highest unserved score, which is p's, on b
    expect(obj(shareOffers(1, [a, b]))).toEqual({ a: 0, b: 1 });
    // equal start: the lower team id
    expect(obj(shareOffers(3, [{ ...a, startsAt: 1000 }, b]))).toEqual({
      a: 2,
      b: 1,
    });
    // the person fills one slot only
    const only = { teamId: "c", startsAt: 1, members: [shared] };
    const dup = { teamId: "d", startsAt: 2, members: [shared] };
    expect(obj(shareOffers(5, [only, dup]))).toEqual({ c: 1, d: 0 });
  });

  it("never exceeds capacity and is independent of team order", () => {
    const teams = [
      team("a", [0.5, 0.4, 0.3]),
      team("b", [0.9]),
      team("c", [0.6, 0.55]),
    ];
    for (let cap = 0; cap <= 8; cap++) {
      const forward = obj(shareOffers(cap, teams));
      const backward = obj(shareOffers(cap, [...teams].reverse()));
      expect(backward).toEqual(forward);
      const sum = Object.values(forward).reduce((s, n) => s + n, 0);
      expect(sum).toBeLessThanOrEqual(cap);
    }
  });
});
