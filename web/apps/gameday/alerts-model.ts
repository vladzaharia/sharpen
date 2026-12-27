import {
  BELOW_MINIMUM,
  belowMinimumNote,
  DISC_ADDED,
  DISC_DISMISSED,
  DISC_LIKELY,
  discLikelyGames,
  INELIGIBLE_IN_LINEUP,
  isOnIt,
  issueTag,
  KEEP_OURS,
  LEAGUE_DECIDED,
  leagueChangeNote,
  leagueChangeTitle,
  OPEN_LINEUP,
  POST_FAILED_LABEL,
  POST_RETRIED,
  SUSPENDED_IN_LINEUP,
  scheduleTitle,
  USE_LEAGUE,
} from "../../../src/copy";
import type { Game, GamePayload } from "./ops";

export type Snapshot = Pick<Game, "id" | "post" | "leagueChanges"> &
  Partial<Pick<Game, "eligibility" | "people" | "reviews" | "reviewDates">>;
export type AlertOp = Extract<
  GamePayload,
  { action: "post-retry" | "league-decide" | "susp-review" }
>;

/** What the sign before a need stands for. */
export type NeedSign = "failed" | "time" | "place" | "sheet" | "ban" | "lineup";

/** One thing the game's snapshot asks a Captain to deal with, with the answers it offers. */
export type Need = {
  key: string;
  sign: NeedSign;
  title: string;
  note: string | null;
  error: boolean;
  answers: { label: string; payload: AlertOp; primary: boolean }[];
  /** A way to the place on the game where a Captain deals with it; the need clears when the server stops reporting it. */
  go?: { label: string; tab: "lineup" };
  /** An early warning: Add suspension and Dismiss each ask what Discord asks before they send. */
  review?: {
    id: string;
    minimum: number | null;
    openEnded: boolean;
    version: number;
  };
};

const sentence = (words: string) =>
  words.charAt(0).toUpperCase() + words.slice(1);

/** A failed post and the league's differences as the snapshot reports them; one order, so one answer never moves the rest. */
export function needsOf(game: Snapshot): Need[] {
  const needs: Need[] = [];
  const { post } = game;
  if (post?.failed)
    needs.push({
      key: "post",
      sign: "failed",
      title: POST_FAILED_LABEL,
      note: post.reason,
      error: true,
      answers: post.retryable
        ? [
            {
              label: "Try again",
              payload: { action: "post-retry", gameId: game.id },
              primary: true,
            },
          ]
        : [],
    });
  for (const change of game.leagueChanges ?? []) {
    // The league's words may hold the mark themselves: cut at ours.
    const note = change.title ? (change.note ?? "") : "";
    const cut = note.lastIndexOf(" · Ours ");
    const says = (cut < 0 ? note : note.slice(0, cut)) || undefined;
    const ours = cut < 0 ? "" : note.slice(cut + 3);
    needs.push({
      key: `league:${change.id}`,
      sign: !change.title
        ? "sheet"
        : change.title === scheduleTitle("time")
          ? "time"
          : "place",
      // What the source says is the news; ours stands under it.
      title: change.title
        ? (says ?? change.title)
        : leagueChangeTitle(change.what),
      note: change.title
        ? ours || null
        : leagueChangeNote(change.league, change.ours),
      error: false,
      answers: change.choices.map((choice, at) => ({
        label: choice.label,
        payload: {
          action: "league-decide",
          gameId: game.id,
          id: change.id,
          decision: choice.decision,
          ...(choice.target ? { target: choice.target } : {}),
          ...(change.seenAt === undefined ? {} : { seenAt: change.seenAt }),
        },
        primary: at === 0,
      })),
    });
  }
  // The open eligibility and below-start states the Discord alerts show, from the same server function.
  const names = new Map((game.people ?? []).map((p) => [p.id, p.name]));
  for (const issue of game.eligibility?.lineup ?? [])
    needs.push({
      key: `eligibility:${issue.kind}:${issue.personId}`,
      sign: "ban",
      title:
        issue.kind === "suspended" ? SUSPENDED_IN_LINEUP : INELIGIBLE_IN_LINEUP,
      note: [
        names.get(issue.personId),
        issue.kind === "suspended"
          ? issue.of == null
            ? null
            : `${issue.game ?? 1} of ${issue.of}`
          : issueTag(issue)?.text,
        issue.claimedBy ? isOnIt(issue.claimedBy) : null,
      ]
        .filter(Boolean)
        .join(" · "),
      error: false,
      answers: [],
      go: { label: OPEN_LINEUP, tab: "lineup" },
    });
  const short = game.eligibility?.belowStart;
  if (short)
    needs.push({
      key: "below-start",
      sign: "lineup",
      title: BELOW_MINIMUM,
      note: [
        belowMinimumNote(short.count, short.minimum, short.source),
        short.claimedBy ? isOnIt(short.claimedBy) : null,
      ]
        .filter(Boolean)
        .join(" · "),
      error: false,
      answers: [],
      go: { label: OPEN_LINEUP, tab: "lineup" },
    });
  for (const review of game.reviews ?? [])
    needs.push({
      key: `review:${review.id}`,
      sign: "ban",
      title: `${DISC_LIKELY}: ${review.name}`,
      note: review.minimum
        ? sentence(discLikelyGames(review.minimum, review.openEnded))
        : null,
      error: false,
      answers: [],
      review: {
        id: review.id,
        minimum: review.minimum,
        openEnded: review.openEnded,
        version: review.version,
      },
    });
  return needs;
}
export const hasNeeds = (game: Snapshot) => needsOf(game).length > 0;

export const receipt = (need: Need, payload: AlertOp, certain = true) => {
  if (payload.action === "post-retry") return POST_RETRIED.replace(/\.$/, "");
  if (payload.action === "susp-review")
    return payload.decision === "apply" ? DISC_ADDED : DISC_DISMISSED;
  // On the game screen the answer joins the queue and can lose the race, so it says only that it is decided.
  const decided = LEAGUE_DECIDED.replace(/\.$/, "");
  if (!certain) return decided;
  const label = need.answers.find(
    (answer) => answer.payload === payload,
  )?.label;
  return label ?? decided;
};

/** A settled need says what came of it: a post that went out no longer says it failed. */
export const settledWords = (need: Need, done: string) => {
  const said = done.replace(/\.$/, "");
  if (need.key === "post") return { title: said };
  const what = need.key.startsWith("league:")
    ? /^League (\w+) differs$/.exec(need.title)?.[1]
    : undefined;
  if (what && said === USE_LEAGUE) return { title: `League ${what} used` };
  if (what && said === KEEP_OURS) return { title: `Our ${what} kept` };
  return { title: need.title, note: done };
};

/** The needs whose answer is waiting in the queue, by need key. */
export function pendingKeys(ops: { payload: object }[], gameId: string) {
  const keys = new Set<string>();
  for (const op of ops) {
    const {
      action,
      gameId: at,
      id,
    } = op.payload as {
      action?: string;
      gameId?: string;
      id?: string;
    };
    if (at !== gameId) continue;
    if (action === "post-retry") keys.add("post");
    if (action === "league-decide") keys.add(`league:${id}`);
    if (action === "susp-review")
      keys.add(`review:${(op.payload as { reviewId?: string }).reviewId}`);
  }
  return keys;
}

/**
 * The lineup alerts the person already had in front of them when the screen opened. They stay in
 * their group; one that arrives later goes to the Alerts sheet, so nothing on the screen moves.
 */
const placed = new Map<string, Set<string>>();
export function inPlace(game: Pick<Game, "id" | "alerts">, alertId: string) {
  let ids = placed.get(game.id);
  if (!ids) {
    ids = new Set(game.alerts.map((alert) => alert.id));
    placed.set(game.id, ids);
  }
  return ids.has(alertId);
}
