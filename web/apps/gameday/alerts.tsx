import { Link, useSearch } from "@tanstack/react-router";
import { useContext, useLayoutEffect, useRef, useState } from "react";
import { wearOf } from "../../../packages/ui/src/wear";
import {
  ALERT_NOT_SAVED,
  findWho,
  isOnIt,
  LEAGUE_DECIDING,
  OPEN_LINEUP,
  POST_RETRYING,
} from "../../../src/copy";
import { SideArea, useSide } from "../../shell/area";
import { Button, toast } from "../../ui";
import { scopedSearch } from "../../workspace";
import { lineupAlertWords } from "./alert-words";
import {
  type AlertOp,
  hasNeeds,
  inPlace,
  type Need,
  needsOf,
  pendingKeys,
  receipt,
  type Snapshot,
  settledWords,
} from "./alerts-model";
import { AlertRow, Notices, noticesSide } from "./alerts-sheet";
import type { ScreenProps } from "./frame";
import { useListSend } from "./game-actions";
import { bannerAlerts, slotTitle } from "./lineup-model";
import type { Game, Payload } from "./ops";
import { ReviewButtons, ReviewSheet } from "./review-form";
import type { GameStep } from "./steps";
import { RallyTells } from "./tells";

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
  findGoalie,
  settled,
}: {
  game: Game;
  time: { lineupOpen: boolean };
  online: boolean;
  ops: { payload: object }[];
  send: (payload: Payload) => Promise<unknown>;
  onStep: (step: GameStep) => void;
  step: GameStep;
  /** Opens the goalie sheet where the page has one. */
  findGoalie?: () => void;
  settled: ScreenProps["settled"];
}) {
  inPlace(game, "");
  const needs = useNeeds(game);
  const side = useSide();
  // The bell outlives the draw it was handed over in.
  const bell = useRef(side.open);
  useLayoutEffect(() => {
    bell.current = side.open;
  });
  const [ask, setAsk] = useState<{
    need: Need;
    decision: "apply" | "keep";
  } | null>(null);
  const [dismissed, setDismissed] = useState(new Set<string>());
  const waiting = pendingKeys(ops, game.id);
  const later = [
    ...bannerAlerts(game).filter(
      (alert) => step !== "lineup" || !inPlace(game, alert.id),
    ),
    ...settled.alerts.filter(
      (alert) => !game.alerts.some((item) => item.id === alert.id),
    ),
  ].filter((alert) => !dismissed.has(alert.id));
  const count =
    needs.shown.filter(({ done }) => done === null).length +
    later.filter((alert) => game.alerts.some((item) => item.id === alert.id))
      .length;
  // The bell stays while it has something to show; its count is what still waits.
  const listed = needs.shown.length + later.length > 0;
  const tell = useContext(RallyTells);
  useLayoutEffect(() => {
    tell({
      alerts: listed
        ? { count, open: () => bell.current("notices") }
        : undefined,
    });
    return () => tell({ alerts: undefined });
  }, [count, listed, tell]);
  // A step is a page under the notices: on a phone going there leaves them, beside it they stay.
  const goTo = (to: GameStep) => {
    if (to === step) side.close();
    else onStep(to);
  };
  const rows = side.name === "notices" && [
    needs.shown.map(({ need, done }) => {
      const pending = waiting.has(need.key);
      return (
        <li key={need.key} data-wear={wearOf(need.key)}>
          <AlertRow
            sign={need.sign}
            {...(done === null
              ? {
                  title: need.title,
                  note: !pending
                    ? need.note
                    : !online
                      ? ALERT_NOT_SAVED
                      : need.error
                        ? POST_RETRYING
                        : LEAGUE_DECIDING,
                }
              : settledWords(need, done))}
            dealt={done !== null}
            onDismiss={done !== null ? () => needs.dismiss(need) : undefined}
          >
            {need.review && (
              <ReviewButtons
                disabled={pending}
                onAsk={(decision) => {
                  side.close();
                  setAsk({ need, decision });
                }}
              />
            )}
            {need.go && (
              <Button onClick={() => goTo("lineup")}>{need.go.label}</Button>
            )}
            {need.answers.map((answer) => (
              <Button
                key={answer.label}
                disabled={pending}
                onClick={() => {
                  needs.acted(need, receipt(need, answer.payload, false));
                  void send(answer.payload);
                }}
              >
                {answer.label}
              </Button>
            ))}
          </AlertRow>
        </li>
      );
    }),
    later.map((alert) => (
      <li key={alert.id} data-wear={wearOf(alert.id)}>
        <LineupAlert
          alert={alert}
          game={game}
          canAct={online && time.lineupOpen}
          dealt={!game.alerts.some((item) => item.id === alert.id)}
          send={send}
          onStep={goTo}
          onLineup={step === "lineup" ? undefined : () => goTo("lineup")}
          onFindGoalie={
            findGoalie &&
            (() => {
              side.close();
              findGoalie();
            })
          }
          onDismiss={() => {
            settled.forget(alert.id);
            setDismissed((before) => new Set(before).add(alert.id));
          }}
        />
      </li>
    )),
  ];
  const form = ask && (
    <ReviewSheet
      game={game}
      need={ask.need}
      decision={ask.decision}
      onSend={(need, payload) => {
        needs.acted(need, receipt(need, payload, false));
        void send(payload);
      }}
      onClose={() => setAsk(null)}
    />
  );
  return {
    sheet: (
      <>
        <Notices value={rows}>
          <SideArea sides={noticesSide("game")} place="game" />
        </Notices>
        {form}
      </>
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
        game={game}
        need={ask.need}
        decision={ask.decision}
        onSend={answer}
        onClose={() => setAsk(null)}
      />
    ),
    ...needs.shown.map(({ need, done }) => (
      <li key={need.key}>
        <AlertRow
          sign={need.sign}
          {...(done === null
            ? {
                title: need.title,
                note: busy && need.error ? POST_RETRYING : need.note,
              }
            : settledWords(need, done))}
          dealt={done !== null}
          onDismiss={done !== null ? () => needs.dismiss(need) : undefined}
        >
          {need.review && (
            <ReviewButtons
              disabled={!online || busy}
              onAsk={(decision) => setAsk({ need, decision })}
            />
          )}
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
          {need.answers.map((item) => (
            <Button
              key={item.label}
              disabled={!online || busy}
              onClick={() => answer(need, item.payload)}
            >
              {item.label}
            </Button>
          ))}
        </AlertRow>
      </li>
    )),
  ];
}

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
  onLineup,
  onFindGoalie,
  onDismiss,
}: {
  alert: LineupAlertData;
  game: Game;
  canAct: boolean;
  dealt: boolean;
  send: (payload: Payload) => Promise<unknown>;
  onStep: (step: GameStep) => void;
  /** The way to the lineup, where the alert is not already shown on it. */
  onLineup?: () => void;
  onFindGoalie?: () => void;
  onDismiss: () => void;
}) {
  const words = lineupAlertWords(alert, game);
  const { suggest } = alert;
  const base = { gameId: game.id, alertId: alert.id } as const;
  const off = !canAct;
  const next =
    suggest && game.people.find(({ id }) => id === suggest.personId)?.name;
  return (
    <AlertRow
      {...words}
      note={
        dealt
          ? "Dealt with"
          : alert.claimedBy
            ? isOnIt(alert.claimedBy)
            : words.note
      }
      dealt={dealt}
      onDismiss={onDismiss}
    >
      {alert.kind === "late-out" && suggest && (
        <Button
          disabled={off}
          onClick={() =>
            void send({
              action: "alert-apply",
              ...base,
              slot: suggest.slot,
              personId: suggest.personId,
              revision: suggest.revision,
            })
          }
        >
          Move {next ?? "a player"} to {slotTitle(suggest.slot)}
        </Button>
      )}
      {alert.kind === "late-in" && (
        <>
          <Button
            disabled={off}
            onClick={() => void send({ action: "alert-add-spare", ...base })}
          >
            Add as spare
          </Button>
          <Button
            disabled={off}
            onClick={() => void send({ action: "alert-keep-off", ...base })}
          >
            Keep off
          </Button>
        </>
      )}
      {alert.kind === "sheet-differs" ? (
        <Button onClick={() => onStep("after")}>Review</Button>
      ) : alert.kind === "goalie-out" && onFindGoalie ? (
        <Button onClick={onFindGoalie}>{findWho("goalie", null)}</Button>
      ) : (
        onLineup &&
        alert.kind !== "late-in" && (
          <Button onClick={onLineup}>{OPEN_LINEUP}</Button>
        )
      )}
      {!alert.claimedBy && (
        <Button
          disabled={off}
          onClick={() => void send({ action: "alert-claim", ...base })}
        >
          I’m on it
        </Button>
      )}
    </AlertRow>
  );
}
