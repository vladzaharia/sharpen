import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import {
  LEAGUE_DECIDED,
  leagueChangeNote,
  leagueChangeTitle,
  POST_FAILED_LABEL,
  POST_RETRIED,
  POST_RETRY,
  POST_RETRYING,
} from "../../../src/copy";
import { Button, toast } from "../../ui";
import { todayKey, useListSend } from "./game-actions";
import { slotTitle } from "./lineup-model";
import type { Game, GamePayload, Payload } from "./ops";
import { Alert } from "./parts";

type Snapshot = Pick<Game, "id" | "post" | "leagueChanges">;
type AlertOp = Extract<GamePayload, { action: "post-retry" | "league-decide" }>;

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
      title: leagueChangeTitle(change.what),
      note: leagueChangeNote(change.league, change.ours),
      error: false,
      answers: change.choices.map((choice, at) => ({
        label: choice.label,
        payload: {
          action: "league-decide",
          gameId: game.id,
          id: change.id,
          decision: choice.decision,
          ...(choice.target ? { target: choice.target } : {}),
        },
        primary: at === 0,
      })),
    });
  return needs;
}
export const hasNeeds = (game: Snapshot) => needsOf(game).length > 0;

type Acted = { need: Need; done: string };

/**
 * The needs to show: the open ones, then the ones answered here, kept in place as a
 * receipt so the rows below never move. An answer the server refused leaves its need open.
 */
function useNeeds(game: Snapshot) {
  const open = needsOf(game);
  const [acted, setActed] = useState(new Map<string, Acted>());
  const [dismissed, setDismissed] = useState(new Set<string>());
  const live = new Set(open.map((need) => need.key));
  const kept = [...acted.values()].filter(({ need }) => !live.has(need.key));
  const shown = [
    ...open.map((need) => ({ need, done: null as string | null })),
    ...kept.map(({ need, done }) => ({ need, done })),
  ].filter(({ need }) => !dismissed.has(need.key));
  return {
    shown,
    acted: (need: Need, done: string) =>
      setActed((before) => new Map(before).set(need.key, { need, done })),
    dismiss: (need: Need) =>
      setDismissed((before) => new Set(before).add(need.key)),
  };
}

const receipt = (need: Need, payload: AlertOp) => {
  if (payload.action === "post-retry") return POST_RETRIED;
  const label = need.answers.find(
    (answer) => answer.payload === payload,
  )?.label;
  return label ? `${label}.` : LEAGUE_DECIDED;
};

/**
 * A failed post and the league's differences on the game screen, each with its answers. The
 * answers join the game's queue, so they wait for a connection like every other change.
 */
export function GameAlerts({
  game,
  online,
  ops,
  send,
}: {
  game: Game;
  online: boolean;
  ops: { payload: object }[];
  send: (payload: Payload) => Promise<void>;
}) {
  const needs = useNeeds(game);
  const waiting = ops.some((op) => {
    const { action, gameId } = op.payload as Payload & { gameId?: string };
    return (
      gameId === game.id &&
      (action === "post-retry" || action === "league-decide")
    );
  });
  if (needs.shown.length === 0) return null;
  return (
    <ul className="alert-list" aria-label="Alerts">
      {needs.shown.map(({ need, done }) => (
        <li key={need.key}>
          <Alert
            title={need.title}
            tone={need.error ? "error" : "warning"}
            note={waiting && need.error ? POST_RETRYING : need.note}
            dealt={done !== null}
            done={done}
            fixes={need.answers.map((answer) => ({
              label: answer.label,
              disabled: !online || waiting,
              onClick: () => {
                needs.acted(need, receipt(need, answer.payload));
                void send(answer.payload);
              },
            }))}
            onDismiss={done !== null ? () => needs.dismiss(need) : undefined}
          />
        </li>
      ))}
    </ul>
  );
}

/** The same needs as rows in Home's "Needs you"; Home has no queue, so each answer waits for the server. */
export function NeedRows({
  game,
  guild,
  online,
}: {
  game: Snapshot;
  guild: string;
  online: boolean;
}) {
  const needs = useNeeds(game);
  const run = useListSend(guild);
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const answer = (need: Need, payload: AlertOp) => {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    run(payload)
      .then(() => {
        needs.acted(need, receipt(need, payload));
        // Home reads the answer again, so the need leaves the snapshot and its receipt stays.
        void client.invalidateQueries({ queryKey: todayKey(guild) });
      })
      .catch((error: Error) => toast(error.message, "error"))
      .finally(() => {
        active.current = false;
        setBusy(false);
      });
  };
  return needs.shown.map(({ need, done }) => (
    <li
      key={need.key}
      className="gd-need gd-need--alert"
      data-tone={need.error ? "error" : undefined}
      data-dealt={done !== null ? "" : undefined}
    >
      <span className="gd-line-label">{need.title}</span>
      <span className="gd-need-note">
        {done ?? (busy && need.error ? POST_RETRYING : need.note)}
      </span>
      {need.answers.length > 0 && (
        <span className="gd-need-answers">
          {need.answers.map((item) => (
            <Button
              key={item.label}
              variant={item.primary ? "primary" : "secondary"}
              disabled={!online || busy || done !== null}
              onClick={() => answer(need, item.payload)}
            >
              {item.label}
            </Button>
          ))}
        </span>
      )}
    </li>
  ));
}

type LineupAlertData = Game["alerts"][number];

/** The place on the lineup an alert is about: its slot's group, or Not placed for a late answer. */
export const alertPlace = (alert: LineupAlertData) =>
  alert.kind === "late-in"
    ? "Not placed"
    : alert.slot
      ? slotTitle(alert.slot)
      : null;

/**
 * A lineup alert in the group it is about, with its one fix and Dismiss for this device.
 * Acting claims it first, so the other Captain or Alternate sees who is on it; a claim
 * never stops them acting.
 */
export function LineupAlert({
  alert,
  game,
  online,
  dealt,
  send,
  onStep,
  onDismiss,
}: {
  alert: LineupAlertData;
  game: Game;
  online: boolean;
  dealt: boolean;
  send: (payload: Payload) => Promise<void>;
  onStep: (step: "after") => void;
  onDismiss: () => void;
}) {
  const people = new Map(game.people.map((person) => [person.id, person]));
  const name = alert.personId ? people.get(alert.personId)?.name : undefined;
  const min = game.team?.minDressed ?? 0;
  // The count the server alerted on: saved answers only, as the Discord alert counts.
  const inCount = game.answers.filter((a) => a.status === "in").length;
  const title =
    alert.kind === "late-out"
      ? `Late out · ${name ?? "A player"}${alert.slot ? ` (${slotTitle(alert.slot)})` : ""}`
      : alert.kind === "late-in"
        ? `Late in · ${name ?? "A player"}`
        : alert.kind === "goalie-out"
          ? `Goalie out${name ? ` · ${name}` : ""}`
          : alert.kind === "below-min"
            ? `In ${inCount} · need ${min}`
            : "Game sheet differs";
  const base = { gameId: game.id, alertId: alert.id } as const;
  const act = async (payload: Payload) => {
    await send({ action: "alert-claim", ...base });
    await send(payload);
  };
  const suggest = alert.suggest;
  const who = suggest ? people.get(suggest.personId)?.name : undefined;
  const off = !online;
  const fixes =
    alert.kind === "late-out" && suggest
      ? [
          {
            label: `${who ?? "Player"} → ${slotTitle(suggest.slot)}`,
            disabled: off,
            onClick: () =>
              void act({
                action: "alert-apply",
                ...base,
                slot: suggest.slot,
                personId: suggest.personId,
                revision: suggest.revision,
              }),
          },
        ]
      : alert.kind === "late-in"
        ? [
            {
              label: "Add as spare",
              disabled: off,
              onClick: () => void act({ action: "alert-add-spare", ...base }),
            },
            {
              label: "Keep off",
              disabled: off,
              onClick: () => void act({ action: "alert-keep-off", ...base }),
            },
          ]
        : alert.kind === "sheet-differs"
          ? [{ label: "Review", onClick: () => onStep("after") }]
          : [];
  return (
    <Alert
      title={title}
      fixes={fixes}
      dealt={dealt}
      claim={{
        by: alert.claimedBy,
        onClaim: () => void send({ action: "alert-claim", ...base }),
        disabled: off,
      }}
      onDismiss={onDismiss}
    />
  );
}
