import { type ReactNode, useRef, useState } from "react";
import {
  Board,
  move,
  Plate,
  Refusal,
  type Score,
  toast,
} from "../../../packages/ui/src";
import { celly } from "../../../packages/ui/src/celly";
import { feel } from "../../../packages/ui/src/feel";
import { sweaterNameAmong } from "../../../packages/ui/src/sweater-name";
import { NOBODY_NAMED, RESULT_SAVE } from "../../../src/copy";
import type { JerseyPair } from "../../../src/core/jerseys";
import { Task } from "../../shell/side";
import { plural } from "../../team/format";
import { Button, ConfirmDialog } from "../../ui";
import { Queue } from "./bench";
import { firstName } from "./day/words";
import type { ScreenProps } from "./frame";
import { ScoreBoard, Scorers } from "./game/scorers";
import { useSendInOrder } from "./lineup-send";
import {
  countedRows,
  type Draft,
  draftOf,
  draftRow,
  goalsToName,
  hatTrick,
  namesOf,
  nextGoal,
  type Row,
  toSend,
  withHelper,
} from "./night-goals";
import type { Game } from "./ops";
import { useRallyQueues } from "./queues";

const WHO = "Who scored?";
const goalName = (at: number) => `Goal ${at + 1}`;

/** Our goals in order. They are named here on the night; the league's own only stand here. */
export function GoalsBody({
  props,
  score,
  decidedIn,
  naming,
  colors,
  onDone,
  children,
}: {
  props: ScreenProps;
  score: Score | null;
  decidedIn?: string | null;
  naming: boolean;
  colors?: JerseyPair;
  onDone: () => void;
  children: ReactNode;
}) {
  const { game, online } = props;
  /** The goal the task was opened at. */
  const [at, setAt] = useState<number | null>(null);
  const names = namesOf(game);
  const counted = countedRows(game, score, decidedIn);
  const draft = draftOf(
    game.nightGoals?.goals ?? [],
    score ? goalsToName(score, decidedIn) : 0,
  );
  const rows: Row[] = naming
    ? draft.map((goal, index) => ({
        ...draftRow(goal, names),
        fact: goal ? counted[index]?.fact : undefined,
      }))
    : counted;
  const next = naming ? nextGoal(draft) : null;
  return (
    <>
      <Queue props={props} />
      <div className="rally-scorers__pair">
        {score && <ScoreBoard props={props} score={score} />}
        <Scorers
          label="Goals"
          rows={rows}
          colors={colors}
          disabled={!online}
          onPick={naming ? setAt : undefined}
        />
      </div>
      <div className="rally-roll__foot rally-roll__foot--beside rally-roll__foot--choose">
        {naming && (
          <div className="rally-roll__row rally-wrap-up__choose">
            <Button
              variant={next === null ? "primary" : undefined}
              className="rally-roll__main"
              onClick={onDone}
            >
              Done
            </Button>
            {next !== null && (
              <Button
                variant="primary"
                className="rally-roll__main"
                disabled={!online}
                onClick={() => setAt(next)}
              >
                Name goals
              </Button>
            )}
          </div>
        )}
        {children}
      </div>
      {at !== null && (
        <NameGoals
          props={props}
          first={at}
          stored={draft}
          names={names}
          colors={colors}
          onClose={() => setAt(null)}
          onNamed={() => {
            setAt(null);
            onDone();
          }}
        />
      )}
    </>
  );
}

type Edit = { draft: Draft; version: string };

/** One goal after the other: who scored, who helped, then the next one by itself. */
function NameGoals({
  props: { game, guild, online },
  first,
  stored,
  names,
  colors,
  onClose,
  onNamed,
}: {
  props: ScreenProps;
  first: number;
  /** The list as the server holds it, with a place for each goal of the score. */
  stored: Draft;
  names: ReturnType<typeof namesOf>;
  colors?: JerseyPair;
  onClose: () => void;
  onNamed: () => void;
}) {
  const send = useSendInOrder(guild);
  const { queue } = useRallyQueues().game.offline;
  const [at, setAt] = useState(first);
  const [helpers, setHelpers] = useState(false);
  /** What was changed here, over the version it was read at. Until then the page's list stands. */
  const [edit, setEdit] = useState<Edit | null>(null);
  const [before, setBefore] = useState<{ at: number; draft: Draft }[]>([]);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<Error>();
  const [leaving, setLeaving] = useState(false);
  const board = useRef<HTMLOListElement>(null);
  const live = game.nightGoals;
  const draft = edit?.draft ?? stored;
  const goal = draft[at] ?? null;
  const next = nextGoal(draft, at);
  const may = (live?.may ?? []).filter((id) => names.has(id));
  const number = (id: string) =>
    Number.parseInt(names.get(id)?.number ?? "", 10) ||
    (names.get(id)?.number ? 0 : 1000);
  const people = may.toSorted(
    (a, b) =>
      number(a) - number(b) ||
      (names.get(a)?.name ?? "").localeCompare(names.get(b)?.name ?? ""),
  );
  const all = people.map((id) => names.get(id)?.name ?? "");

  const change = (to: Draft) => {
    setRefused(undefined);
    setEdit({ draft: to, version: edit?.version ?? live?.version ?? "" });
  };
  const go = (to: number) => {
    setHelpers(false);
    setAt(to);
  };
  const scored = (scorerId: string | null) => {
    feel("tick");
    if (!goal || goal.scorerId !== scorerId) {
      if (before.at(-1)?.at !== at) setBefore([...before, { at, draft }]);
      const assistIds = scorerId
        ? (goal?.assistIds ?? []).filter((id) => id !== scorerId)
        : [];
      change(draft.with(at, { scorerId, assistIds }));
      const place = board.current?.children[at]?.firstElementChild;
      if (place instanceof HTMLElement && scorerId) {
        move(
          place,
          [
            { translate: "0 -7px", scale: "1.12", offset: 0.5 },
            { translate: "0 0", scale: "1" },
          ],
          { from: { translate: "0 12px", scale: "0.7" }, ms: 380 },
        );
        celly(place, {
          kind: "goal",
          colors: colors && [colors.primary, colors.secondary],
        });
      }
    }
    if (scorerId) setHelpers(true);
    else if (next !== null) go(next);
  };
  const helped = (id: string) => {
    if (!goal) return;
    feel("tick");
    change(draft.with(at, withHelper(goal, id)));
  };
  /** Nobody helped: that ends the goal, as a second helper would. */
  const alone = () => {
    if (!goal) return;
    feel("tick");
    if (goal.assistIds.length)
      change(draft.with(at, { ...goal, assistIds: [] }));
    if (next !== null) go(next);
  };
  const undo = () => {
    const last = before.at(-1);
    if (!last) return;
    feel("tick");
    const rest = before.slice(0, -1);
    setBefore(rest);
    if (rest.length) change(last.draft);
    else {
      setRefused(undefined);
      setEdit(null);
    }
    go(last.at);
  };
  const save = async () => {
    if (!edit || busy) return;
    const goals = toSend(edit.draft, live?.may ?? []);
    setBusy(true);
    setRefused(undefined);
    try {
      const answer = (await send({
        action: "goals-set",
        gameId: game.id,
        version: edit.version,
        goals,
      })) as {
        saved?: boolean;
        conflict?: { current: NonNullable<Game["nightGoals"]> };
      };
      if (answer?.conflict) {
        // Theirs stands on the page now, and naming goes on from there.
        const theirs = draftOf(answer.conflict.current.goals, stored.length);
        setEdit(null);
        setBefore([]);
        go(nextGoal(theirs) ?? 0);
        return;
      }
      if (!answer?.saved)
        return setRefused(
          (navigator.onLine
            ? (queue.missed() as Error | undefined)
            : new TypeError()) ?? new Error("Couldn’t save the goals"),
        );
      feel("light");
      const three = hatTrick(live?.goals ?? [], goals);
      toast(
        three
          ? `Hat trick for ${firstName(names.get(three)?.name ?? "")}`
          : "Goals saved",
        "success",
        { scope: "goals" },
      );
      if (nextGoal(edit.draft) === null) onNamed();
      else onClose();
    } catch (error) {
      setRefused(error as Error);
    } finally {
      setBusy(false);
      setLeaving(false);
    }
  };
  const named = draft.filter(
    (one, index) =>
      one && JSON.stringify(one) !== JSON.stringify(stored[index]),
  ).length;
  const keep = named ? `Save ${plural(named, "goal")}` : RESULT_SAVE;
  const on = helpers ? goal?.assistIds : goal && [goal.scorerId];
  return (
    <Task
      title={helpers ? "Assists" : WHO}
      fact={`${goalName(at)} of ${draft.length}`}
      back={helpers ? { to: WHO, onClick: () => setHelpers(false) } : undefined}
      onClose={() => (edit ? setLeaving(true) : onClose())}
      // It asks itself: what was named is kept with one press.
      unsaved={false}
      busy={busy}
      footer={
        <>
          {refused && <Refusal error={refused} />}
          <Button disabled={!before.length || busy} onClick={undo}>
            Undo
          </Button>
          {helpers && next !== null ? (
            <Button
              key="next"
              variant="primary"
              disabled={busy}
              onClick={() => go(next)}
            >
              Next goal
            </Button>
          ) : (
            <Button
              key="save"
              variant="primary"
              disabled={!edit || !online || busy}
              onClick={() => void save()}
            >
              {RESULT_SAVE}
            </Button>
          )}
        </>
      }
    >
      <ol className="rally-wrap-up__strip" aria-label="Goals" ref={board}>
        {draft.map((one, index) => {
          const row = draftRow(one, names);
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: a goal is its place in the order
            <li key={index}>
              <button
                type="button"
                aria-current={index === at ? "step" : undefined}
                aria-label={[goalName(index), row.name, row.meta]
                  .filter(Boolean)
                  .join(", ")}
                onClick={() => go(index)}
              >
                <Plate
                  number={row.number}
                  state={row.name ? undefined : "open"}
                />
              </button>
            </li>
          );
        })}
      </ol>
      <div className="rally-wrap-up__picks">
        <Board
          key={helpers ? "helpers" : "scorer"}
          label={helpers ? "Assists" : WHO}
          lines={[
            {
              places: people.map((id) => ({
                id,
                name: sweaterNameAmong(names.get(id)?.name ?? "", all),
                number: names.get(id)?.number,
                state: on?.includes(id) ? "here" : "unmarked",
                pressed: on?.includes(id),
                blocked:
                  helpers && id === goal?.scorerId ? "Scored" : undefined,
              })),
            },
          ]}
          onPress={helpers ? helped : scored}
        />
      </div>
      <Button
        className="rally-wrap-up__strip-nobody"
        aria-pressed={
          helpers
            ? !goal?.assistIds.length
            : goal !== null && goal.scorerId === null
        }
        onClick={helpers ? alone : () => scored(null)}
      >
        {helpers ? "No assists" : NOBODY_NAMED}
      </Button>
      {leaving && (
        <ConfirmDialog
          title={`${keep}?`}
          confirm={keep}
          busy={busy}
          disabled={!online}
          onConfirm={() => void save()}
          onClose={() => setLeaving(false)}
        >
          <Button disabled={busy} onClick={onClose}>
            Discard
          </Button>
        </ConfirmDialog>
      )}
    </Task>
  );
}
