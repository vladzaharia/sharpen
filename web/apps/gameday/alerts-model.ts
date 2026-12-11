import {
  LEAGUE_DECIDED,
  leagueChangeNote,
  leagueChangeTitle,
  POST_FAILED_LABEL,
  POST_RETRIED,
  POST_RETRY,
} from "../../../src/copy";
import type { Game, GamePayload } from "./ops";

export type Snapshot = Pick<Game, "id" | "post" | "leagueChanges">;
export type AlertOp = Extract<
  GamePayload,
  { action: "post-retry" | "league-decide" }
>;

/** One thing the game's snapshot asks a Captain to deal with, with the answers it offers. */
export type Need = {
  key: string;
  title: string;
  note: string | null;
  error: boolean;
  answers: { label: string; payload: AlertOp; primary: boolean }[];
};

/** A failed post and the league's differences as the snapshot reports them; one order, so one answer never moves the rest. */
export function needsOf(game: Snapshot): Need[] {
  const needs: Need[] = [];
  const { post } = game;
  if (post?.failed)
    needs.push({
      key: "post",
      title: POST_FAILED_LABEL,
      note: post.reason,
      error: true,
      answers: post.retryable
        ? [
            {
              label: POST_RETRY,
              payload: { action: "post-retry", gameId: game.id },
              primary: true,
            },
          ]
        : [],
    });
  for (const change of game.leagueChanges ?? [])
    needs.push({
      key: `league:${change.id}`,
      title: change.title ?? leagueChangeTitle(change.what),
      note: change.note ?? leagueChangeNote(change.league, change.ours),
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
  return needs;
}
export const hasNeeds = (game: Snapshot) => needsOf(game).length > 0;

export const receipt = (need: Need, payload: AlertOp, certain = true) => {
  if (payload.action === "post-retry") return POST_RETRIED;
  // On the game screen the answer joins the queue and can lose the race, so it says only that it is decided.
  if (!certain) return LEAGUE_DECIDED;
  const label = need.answers.find(
    (answer) => answer.payload === payload,
  )?.label;
  return label ? `${label}.` : LEAGUE_DECIDED;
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
