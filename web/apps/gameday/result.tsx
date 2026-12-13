import { useState } from "react";
import {
  ALERT_NOT_SAVED,
  LEAGUE_DECIDING,
  OPPONENT_FALLBACK,
  RESULT_REVIEW,
  RESULT_SAVE,
  RESULT_SAVING,
  resultAction,
  UNOFFICIAL,
} from "../../../src/copy";
import {
  ResultFields,
  type ResultValues,
  readResult,
  resultDefaults,
  resultProblem,
} from "../../team/result-form";
import { useTourPlan } from "../../tour/context";
import { Button, Form, InFlight, Sheet } from "../../ui";
import { needsOf, pendingKeys } from "./alerts-model";
import { gameTitle } from "./gameday";
import type { Game, GamePayload, Payload, ResultScore } from "./ops";
import { Alert } from "./parts";

type Send = (payload: Payload) => Promise<void>;
type ResultOp = Extract<GamePayload, { action: "result-enter" }>;

/** The league result differences waiting for a Captain: the facts and the two answers Discord shows. */
const reviews = (game: Game) =>
  needsOf(game).filter(({ key }) =>
    (game.leagueChanges ?? []).some(
      (change) => key === `league:${change.id}` && change.kind === "result",
    ),
  );

/** What the device shows for the score: the saved one, or the last change waiting to be sent. */
export function shownResult(game: Game, ops: { payload: object }[]) {
  const queued = ops
    .map(({ payload }) => payload as Payload)
    .filter(
      (op): op is ResultOp =>
        op.action === "result-enter" && op.gameId === game.id,
    )
    .at(-1);
  return { queued, saved: game.result };
}

/** Whether a Captain or Alternate may enter the score now: the game started and the league has not reported one. */
export const mayEnter = (game: Game, nowMs: number) =>
  game.kind !== "practice" &&
  game.status !== "cancelled" &&
  game.status !== "postponed" &&
  game.startsAt * 1000 <= nowMs &&
  game.result?.source !== "league";

/** The wrap-up's result line: the score in words and the way to enter or edit it; it keeps its height whatever it holds. */
export function ResultRow({
  game,
  nowMs,
  ops,
  online,
  send,
}: {
  game: Game;
  nowMs: number;
  ops: { payload: object }[];
  online: boolean;
  send: Send;
}) {
  const [open, setOpen] = useState(false);
  const { queued, saved } = shownResult(game, ops);
  const review = reviews(game);
  const may = mayEnter(game, nowMs);
  const eligible =
    online &&
    !queued &&
    game.kind !== "practice" &&
    game.status !== "cancelled" &&
    game.status !== "postponed";
  useTourPlan(
    "rallyScore",
    !eligible
      ? { steps: [] }
      : saved?.words
        ? {
            subject: `${game.id}:saved`,
            steps: ["gd-saved-score"],
            offer: false,
          }
        : may && !saved
          ? {
              subject: game.id,
              steps: ["gd-enter-score", "gd-score-fields", "gd-score-decision"],
            }
          : { steps: [] },
  );
  if (game.kind === "practice") return null;
  const words = queued
    ? `${Number(queued.goalsFor)}–${Number(queued.goalsAgainst)}`
    : saved?.words;
  const scored = Boolean(words);
  return (
    <>
      <div className="gd-result" data-tour="gd-result">
        <div className="gd-result-line">
          <h2
            data-tour={saved?.words && !queued ? "gd-saved-score" : undefined}
          >
            {words ?? "No result"}
          </h2>
          {!queued && saved?.unofficial && <small>{UNOFFICIAL}</small>}
          {queued &&
            (online ? (
              <small>
                <InFlight>
                  <span className="sr-only">{RESULT_SAVING}</span>
                </InFlight>
              </small>
            ) : (
              <small>{ALERT_NOT_SAVED}</small>
            ))}
        </div>
        {(may || review.length > 0) && (
          <Button
            data-tour={may && !scored ? "gd-enter-score" : undefined}
            onClick={() => setOpen(true)}
          >
            {may ? resultAction(scored) : RESULT_REVIEW}
          </Button>
        )}
      </div>
      {open && (
        <ResultSheet
          game={game}
          ops={ops}
          may={may}
          send={send}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function ResultSheet({
  game,
  ops,
  may,
  send,
  onClose,
}: {
  game: Game;
  ops: { payload: object }[];
  may: boolean;
  send: Send;
  onClose: () => void;
}) {
  const { queued, saved } = shownResult(game, ops);
  // The score this form was opened on; a score entered after that is the server's to answer, never overwritten.
  const [seen] = useState<ResultScore | null>(
    () =>
      queued?.expected ??
      (saved && saved.goalsFor !== null
        ? {
            goalsFor: saved.goalsFor,
            goalsAgainst: saved.goalsAgainst,
            decidedIn: saved.decidedIn,
          }
        : null),
  );
  const [values] = useState<ResultValues>(() =>
    queued
      ? {
          goalsFor: queued.goalsFor,
          goalsAgainst: queued.goalsAgainst,
          decidedIn: queued.decidedIn,
        }
      : resultDefaults(saved),
  );
  const [problem, setProblem] = useState<ReturnType<
    typeof resultProblem
  > | null>(null);
  const waiting = pendingKeys(ops, game.id);
  const [answered, setAnswered] = useState(new Set<string>());
  const review = reviews(game);
  const opponent = game.opponent ? String(game.opponent) : OPPONENT_FALLBACK;
  return (
    <Sheet
      title={may ? resultAction(Boolean(saved || queued)) : RESULT_REVIEW}
      onClose={onClose}
      footer={
        may && (
          <Button type="submit" form="gd-result" variant="primary">
            {RESULT_SAVE}
          </Button>
        )
      }
    >
      {review.map((need) => {
        const pending = waiting.has(need.key) || answered.has(need.key);
        return (
          <Alert
            key={need.key}
            title={need.title}
            note={pending ? LEAGUE_DECIDING : need.note}
            fixes={need.answers.map((answer) => ({
              label: answer.label,
              disabled: pending,
              onClick: () => {
                setAnswered((before) => new Set(before).add(need.key));
                void send(answer.payload);
              },
            }))}
          />
        );
      })}
      {may && (
        <Form
          id="gd-result"
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            const next = readResult(new FormData(event.currentTarget));
            const wrong = resultProblem(next);
            setProblem(wrong);
            if (wrong) return;
            void send({
              action: "result-enter",
              gameId: game.id,
              ...next,
              expected: seen,
            });
            onClose();
          }}
        >
          <ResultFields
            rally
            us={game.team?.name ?? gameTitle(game)}
            them={opponent}
            values={values}
            errors={problem ? { [problem.field]: problem.message } : {}}
          />
        </Form>
      )}
    </Sheet>
  );
}
