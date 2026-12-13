import { useQueryClient } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { Bell } from "lucide-react";
import { useRef, useState } from "react";
import {
  ALERT_NOT_SAVED,
  ALERTS_TITLE,
  alertsLabel,
  DISC_ADD,
  DISC_DISMISS,
  LEAGUE_DECIDING,
  POST_RETRYING,
  sheetDiffersTitle,
} from "../../../src/copy";
import { Button, Sheet, toast } from "../../ui";
import { scopedSearch } from "../../workspace";
import {
  type AlertOp,
  hasNeeds,
  inPlace,
  type Need,
  needsOf,
  pendingKeys,
  receipt,
  type Snapshot,
} from "./alerts-model";
import { todayKey, useListSend } from "./game-actions";
import { bannerAlerts, slotTitle } from "./lineup-model";
import type { Game, Payload } from "./ops";
import { Alert } from "./parts";
import { ReviewButtons, ReviewSheet } from "./review-form";
import type { GameStep } from "./steps";

type LineupAlertData = Game["alerts"][number];

export { hasNeeds, inPlace, type Need, needsOf };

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
  // Each need keeps the place it was first seen in, so answering one never moves the rest.
  const places = useRef(new Map<string, number>());
  for (const { key } of [...open, ...kept.map(({ need }) => need)])
    if (!places.current.has(key)) places.current.set(key, places.current.size);
  const place = (key: string) => places.current.get(key) ?? 0;
  const shown = [
    ...open.map((need) => ({ need, done: null as string | null })),
    ...kept.map(({ need, done }) => ({ need, done })),
  ]
    .filter(({ need }) => !dismissed.has(need.key))
    .sort((a, b) => place(a.need.key) - place(b.need.key));
  return {
    shown,
    acted: (need: Need, done: string) =>
      setActed((before) => new Map(before).set(need.key, { need, done })),
    dismiss: (need: Need) =>
      setDismissed((before) => new Set(before).add(need.key)),
  };
}

/**
 * The game screen's alerts: one button in the top bar with the count, and a sheet that lists
 * them with their answers and receipts. The top bar has a fixed place, so an alert arriving on
 * the poll never moves a seat or a control. Answers join the game's queue, so they wait for a
 * connection like every other change.
 */
export function useGameAlerts({
  game,
  time,
  online,
  ops,
  send,
  onStep,
  step,
}: {
  game: Game;
  time: { lineupOpen: boolean };
  online: boolean;
  ops: { payload: object }[];
  send: (payload: Payload) => Promise<void>;
  onStep: (step: GameStep) => void;
  step: GameStep;
}) {
  inPlace(game, "");
  const needs = useNeeds(game);
  const [open, setOpen] = useState(false);
  const [ask, setAsk] = useState<{
    need: Need;
    decision: "apply" | "keep";
  } | null>(null);
  const [acted, setActed] = useState(new Map<string, LineupAlertData>());
  const [dismissed, setDismissed] = useState(new Set<string>());
  const waiting = pendingKeys(ops, game.id);
  const later = [
    ...bannerAlerts(game).filter(
      (alert) => step !== "lineup" || !inPlace(game, alert.id),
    ),
    ...[...acted.values()].filter(
      (alert) => !game.alerts.some((item) => item.id === alert.id),
    ),
  ].filter((alert) => !dismissed.has(alert.id));
  const count =
    needs.shown.filter(({ done }) => done === null).length +
    later.filter((alert) => game.alerts.some((item) => item.id === alert.id))
      .length;
  const bell = count > 0 && (
    <Button variant="quiet" data-tour="gd-alerts" onClick={() => setOpen(true)}>
      <Bell size={16} aria-hidden />
      {count}
      <span>{alertsLabel(count).slice(String(count).length)}</span>
    </Button>
  );
  const sheet = open && (
    <Sheet title={ALERTS_TITLE} onClose={() => setOpen(false)}>
      <ul className="alert-list gd-alert-sheet">
        {needs.shown.map(({ need, done }) => {
          const pending = waiting.has(need.key);
          return (
            <li key={need.key}>
              <Alert
                title={need.title}
                tone={need.error ? "error" : "warning"}
                note={
                  pending
                    ? !online
                      ? ALERT_NOT_SAVED
                      : need.error
                        ? POST_RETRYING
                        : LEAGUE_DECIDING
                    : need.note
                }
                dealt={done !== null}
                done={done}
                fixes={[
                  ...(need.review
                    ? (["apply", "keep"] as const).map((decision) => ({
                        label: decision === "apply" ? DISC_ADD : DISC_DISMISS,
                        disabled: pending,
                        onClick: () => setAsk({ need, decision }),
                      }))
                    : []),
                  ...(need.go
                    ? [
                        {
                          label: need.go.label,
                          onClick: () => {
                            setOpen(false);
                            onStep("lineup");
                          },
                        },
                      ]
                    : []),
                  ...need.answers.map((answer) => ({
                    label: answer.label,
                    disabled: pending,
                    onClick: () => {
                      needs.acted(need, receipt(need, answer.payload, false));
                      void send(answer.payload);
                    },
                  })),
                ]}
                onDismiss={
                  done !== null ? () => needs.dismiss(need) : undefined
                }
              />
            </li>
          );
        })}
        {later.map((alert) => (
          <li key={alert.id}>
            <LineupAlert
              alert={alert}
              game={game}
              canAct={online && time.lineupOpen}
              dealt={!game.alerts.some((item) => item.id === alert.id)}
              send={(payload) => {
                setActed((before) => new Map(before).set(alert.id, alert));
                return send(payload);
              }}
              onStep={(step) => {
                setOpen(false);
                onStep(step);
              }}
              onDismiss={() =>
                setDismissed((before) => new Set(before).add(alert.id))
              }
            />
          </li>
        ))}
      </ul>
    </Sheet>
  );
  const form = ask && (
    <ReviewSheet
      gameId={game.id}
      need={ask.need}
      decision={ask.decision}
      dates={game.reviewDates ?? []}
      onSend={(need, payload) => {
        needs.acted(need, receipt(need, payload, false));
        void send(payload);
      }}
      onClose={() => setAsk(null)}
    />
  );
  return {
    bell,
    sheet:
      sheet || form ? (
        <>
          {sheet}
          {form}
        </>
      ) : (
        sheet
      ),
  };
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
  const scope = useSearch({ strict: false });
  const needs = useNeeds(game);
  const run = useListSend(guild);
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<{
    need: Need;
    decision: "apply" | "keep";
  } | null>(null);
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
  return [
    ask && (
      <ReviewSheet
        key="review-sheet"
        gameId={game.id}
        need={ask.need}
        decision={ask.decision}
        dates={game.reviewDates ?? []}
        onSend={answer}
        onClose={() => setAsk(null)}
      />
    ),
    ...needs.shown.map(({ need, done }) => (
      <li
        key={need.key}
        className="gd-need gd-need--alert"
        data-tone={need.error ? "error" : undefined}
        data-dealt={done !== null ? "" : undefined}
      >
        <span className="gd-line-label">{need.title}</span>
        {(done ?? (busy && need.error ? POST_RETRYING : need.note)) && (
          <span className="gd-need-note">
            {done ?? (busy && need.error ? POST_RETRYING : need.note)}
          </span>
        )}
        {(need.answers.length > 0 || need.go || need.review) && (
          <span className="gd-need-answers">
            {need.go && (
              <Link
                className="button button--secondary"
                to="/apps/gameday/$gameId"
                params={{ gameId: game.id }}
                search={scopedSearch(scope, guild, { tab: need.go.tab })}
              >
                {need.go.label}
              </Link>
            )}
            {need.review && (
              <ReviewButtons
                disabled={!online || busy || done !== null}
                onAsk={(decision) => setAsk({ need, decision })}
              />
            )}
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
    )),
  ];
}

/** The place on the lineup an alert is about: its slot's group, or Not placed for a late answer. */
export const alertPlace = (alert: LineupAlertData) =>
  alert.kind === "late-in"
    ? "Not placed"
    : alert.slot
      ? slotTitle(alert.slot)
      : null;

/**
 * A lineup alert in the group it is about, with its one fix and Dismiss for this device.
 * A fix claims the alert on the server only once it is applied, so a fix that fails leaves no
 * claim behind; Claim says who is on it, and a claim never stops the other Captain or Alternate acting.
 */
export function LineupAlert({
  alert,
  game,
  canAct,
  dealt,
  send,
  onStep,
  onDismiss,
}: {
  alert: LineupAlertData;
  game: Game;
  canAct: boolean;
  dealt: boolean;
  send: (payload: Payload) => Promise<void>;
  onStep: (step: GameStep) => void;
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
            : sheetDiffersTitle(name);
  const base = { gameId: game.id, alertId: alert.id } as const;
  const suggest = alert.suggest;
  const who = suggest ? people.get(suggest.personId)?.name : undefined;
  const off = !canAct;
  const fixes =
    alert.kind === "late-out" && suggest
      ? [
          {
            label: `${who ?? "Player"} → ${slotTitle(suggest.slot)}`,
            disabled: off,
            onClick: () =>
              void send({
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
              onClick: () => void send({ action: "alert-add-spare", ...base }),
            },
            {
              label: "Keep off",
              disabled: off,
              onClick: () => void send({ action: "alert-keep-off", ...base }),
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
