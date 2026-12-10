import { describe, expect, it } from "vitest";
import { LEAGUE_DECIDED, POST_RETRIED } from "../src/copy";
import {
  hasNeeds,
  inPlace,
  type Need,
  needsOf,
  pendingKeys,
  receipt,
} from "../web/apps/gameday/alerts-model";

const change = {
  id: "c1",
  what: "result",
  league: { us: 4, them: 3 },
  ours: { us: 3, them: 4 },
  choices: [
    { label: "Use league", decision: "use-league" },
    { label: "Keep ours", decision: "keep-ours" },
  ],
};
// biome-ignore lint/suspicious/noExplicitAny: a partial snapshot is all the model reads
const snap = (extra: Record<string, unknown> = {}): any => ({
  id: "g1",
  post: null,
  leagueChanges: [],
  ...extra,
});

describe("alert model", () => {
  it("counts a failed post and each league change, in one order", () => {
    const game = snap({
      post: { failed: true, retryable: true, reason: "Discord kept failing" },
      leagueChanges: [change, { ...change, id: "c2" }],
    });
    expect(needsOf(game).map((need) => need.key)).toEqual([
      "post",
      "league:c1",
      "league:c2",
    ]);
    expect(hasNeeds(game)).toBe(true);
    expect(needsOf(game)[0]?.answers).toHaveLength(1);
    expect(needsOf(game)[1]?.answers).toHaveLength(2);
  });

  it("offers no retry for a post that cannot be retried", () => {
    const [need] = needsOf(
      snap({ post: { failed: true, retryable: false, reason: "No access" } }),
    );
    expect(need?.answers).toEqual([]);
  });

  it("counts nothing for a sent post, no changes, or what a player is sent", () => {
    expect(needsOf(snap({ post: { failed: false } }))).toEqual([]);
    expect(needsOf(snap())).toEqual([]);
    expect(needsOf({ id: "g1" } as never)).toEqual([]);
    expect(hasNeeds(snap())).toBe(false);
  });

  it("words a receipt after the person's own action", () => {
    const game = snap({
      post: { failed: true, retryable: true, reason: "x" },
      leagueChanges: [change],
    });
    const [post, league] = needsOf(game) as [Need, Need];
    expect(receipt(post, post.answers[0]?.payload as never)).toBe(POST_RETRIED);
    expect(receipt(league, league.answers[0]?.payload as never)).toBe(
      "Use league.",
    );
    expect(receipt(league, league.answers[1]?.payload as never, false)).toBe(
      LEAGUE_DECIDED,
    );
  });

  it("marks the answers waiting in the queue as pending", () => {
    const ops = [
      { payload: { action: "post-retry", gameId: "g1" } },
      { payload: { action: "league-decide", gameId: "g1", id: "c2" } },
      { payload: { action: "league-decide", gameId: "other", id: "c3" } },
    ];
    expect([...pendingKeys(ops, "g1")].sort()).toEqual(["league:c2", "post"]);
  });

  it("keeps a lineup alert in place only if it was there when the screen opened", () => {
    const first = { id: "gp1", alerts: [{ id: "a1" }] } as never;
    expect(inPlace(first, "a1")).toBe(true);
    const later = { id: "gp1", alerts: [{ id: "a1" }, { id: "a2" }] } as never;
    expect(inPlace(later, "a2")).toBe(false);
    expect(inPlace(later, "a1")).toBe(true);
  });
});
