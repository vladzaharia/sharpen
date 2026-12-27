import { describe, expect, it } from "vitest";
import { LEAGUE_DECIDED, POST_RETRIED } from "../src/copy";
import { lineupAlertWords } from "../web/apps/gameday/alert-words";
import {
  hasNeeds,
  inPlace,
  type Need,
  needsOf,
  pendingKeys,
  receipt,
  settledWords,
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

  it("says what the answer to a league change came to", () => {
    const [need] = needsOf(snap({ leagueChanges: [change] })) as [Need];
    expect(settledWords(need, "Use league.").title).toMatch(
      /^League \w+ used$/,
    );
    expect(settledWords(need, "Keep ours.").title).toMatch(/^Our \w+ kept$/);
    expect(settledWords(need, LEAGUE_DECIDED).note).toBe(LEAGUE_DECIDED);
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

  it("leads with what the source says, with ours under it", () => {
    const schedule = (title: string, note: string) => ({
      ...change,
      id: title,
      title,
      note,
    });
    const words = needsOf(
      snap({
        leagueChanges: [
          schedule(
            "Game time differs",
            "Rink schedule says 9:45 PM · Ours 9:30 PM",
          ),
          schedule("Game rink differs", "League says Rink 3 · Ours Rink 2"),
          { ...change, league: "5–4", ours: "4–4" },
        ],
      }),
    ).map(({ sign, title, note }) => [sign, title, note]);
    expect(words).toEqual([
      ["time", "Rink schedule says 9:45 PM", "Ours 9:30 PM"],
      ["place", "League says Rink 3", "Ours Rink 2"],
      ["sheet", "League result differs", "League 5–4 · Ours 4–4"],
    ]);
  });

  it("cuts a league note only before ours, whatever the source's words hold", () => {
    const [need] = needsOf(
      snap({
        leagueChanges: [
          {
            ...change,
            title: "Game rink differs",
            note: "Rink 3 · Sheet B · Ours Rink 2 · past",
          },
        ],
      }),
    );
    expect([need?.title, need?.note]).toEqual([
      "Rink 3 · Sheet B",
      "Ours Rink 2 · past",
    ]);
  });

  it("words a lineup alert after the player, and without one when the player is gone", () => {
    const game = {
      people: [{ id: "m12", name: "Moe", number: "12" }],
      answers: [{ status: "in" }, { status: "out" }],
      team: { minDressed: 7 },
    } as never;
    const words = (kind: string, personId: string | null = "m12") =>
      lineupAlertWords({ kind, personId, slot: null } as never, game);
    expect(words("late-out")).toMatchObject({
      number: "12",
      title: "Moe dropped out late",
    });
    expect(words("late-in").title).toBe("Moe can make it after all");
    expect(words("late-in", "gone")).toMatchObject({
      number: null,
      title: "A player can make it after all",
    });
    expect(words("goalie-out", null).title).toBe("Goalie out");
    expect(words("below-min", null).note).toBe("In 1 · need 7");
  });
});
