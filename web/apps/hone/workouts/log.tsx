import { Repeat, RotateCcw, Trash2, Trophy } from "lucide-react";
import { useState } from "react";
import {
  Action,
  Actions,
  Button,
  ConfirmDialog,
  Foot,
  Group,
  Poster,
  RowList,
} from "../../../../packages/ui/src";
import type { WorkoutLog } from "../../../../src/training/away/workout";
import {
  elapsedSeconds,
  milestones,
  movementFor,
  setCount,
  weightText,
  workoutTotals,
} from "../../../../src/training/away/workout";
import { plural } from "../../../team/format";
import { MovingLine, StillRow } from "../away/moving";
import { clock } from "../away/tools";
import { SaveWorkout } from "../health";
import { LogEmpty, LogMonths, LogTotal, QuickOnes } from "../log-frame";
import { useWide } from "../replay/use-wide";
import { BestRow, bestSets, LogRow } from "./log-parts";
import {
  bestWords,
  dateOf,
  idsOf,
  type Logged,
  logged,
  newBests,
  presets,
  ROW,
  type Room,
  strong,
} from "./model";
import { Beside, LineRow, Lineup, Place } from "./parts";
import { PlanGroup } from "./workouts";

const quick = ["steady-edges", "ankle-control", "forecheck-feet"];
const spent = (item: WorkoutLog) => elapsedSeconds(item, item.at) ?? 0;

export function Log({ rally, ...room }: Room & { rally: WorkoutLog[] }) {
  const { state, busy, open, back, browse } = room;
  const log = logged(state.log);
  const old = logged(rally);
  const newest = log[0];
  const bests = bestSets(state);
  const wide = useWide();
  const kept = old.length > 0 && (
    <Group name="Saved in Rally">
      <ul className="hone-log__rows" aria-label="Saved in Rally">
        {old.map((l) => (
          <LogRow
            key={l.item.id}
            {...l}
            prefix="rally"
            state={state}
            open={open}
          />
        ))}
      </ul>
    </Group>
  );
  /** The plan beside, where there is a side; the bests under it. */
  const side = (wide || bests.length > 0) && (
    <Beside of="Log" title={wide ? "Workout plan" : "Personal bests"}>
      {wide && <PlanGroup {...room} />}
      {bests.length > 0 && (
        <Group name="Personal bests">
          <RowList label="Personal bests" cells={ROW}>
            {bests.map((b) => (
              <BestRow key={b.x.id} {...b} open={open} />
            ))}
          </RowList>
        </Group>
      )}
    </Beside>
  );
  if (!newest)
    return (
      <Place
        title="Log"
        tab="log"
        bare
        {...{ back, busy, browse }}
        field={
          <LogEmpty
            action="Browse workouts"
            disabled={busy}
            pick={() => browse("sessions")}
            picture={
              <MovingLine
                ids={["side-lunge", "side-plank", "squat"]}
                quiet
                className="hone-workouts__line--bare hone-workouts__line--nobody"
              />
            }
          />
        }
      >
        <QuickOnes
          items={quick.flatMap((id) => {
            const w = presets.find((p) => p.id === id);
            return w
              ? [
                  {
                    id,
                    picture: (
                      <span className="hone-workouts__pic hone-workouts__pic--line">
                        <StillRow ids={idsOf(w.sheet)} />
                      </span>
                    ),
                    name: w.name,
                    meta: strong(w),
                    minutes: w.minutes,
                    open: () => open(id),
                  },
                ]
              : [];
          })}
        />
        {kept}
        {side}
      </Place>
    );
  const minutes = Math.round(log.reduce((a, l) => a + spent(l.item), 0) / 60);
  const moves = log.reduce((a, l) => a + l.sheet.lines.length, 0);
  const sets = log.reduce((a, l) => a + setCount(l.sheet), 0);
  const runs = log.slice(0, 8).reverse();
  return (
    <Place
      title="Log"
      tab="log"
      bare
      {...{ back, busy, browse }}
      field={
        <LogTotal
          total={minutes ? `${minutes} min` : plural(sets, "set")}
          facts={[
            plural(log.length, "workout"),
            plural(moves, "exercise"),
            ...(minutes > 0 ? [plural(sets, "set")] : []),
          ]}
          runs={runs.map(({ item, sheet }) => ({
            id: item.id,
            at: item.at,
            label: `${sheet.name}, ${dateOf(item.at)}, ${plural(setCount(sheet), "set")}`,
            figure: setCount(sheet),
            unit: setCount(sheet) === 1 ? "set" : "sets",
            stacks: sheet.lines.map((l) => l.sets.length),
            open: () => open(`log-${item.id}`),
          }))}
        />
      }
    >
      <LogMonths
        label="Workouts"
        entries={log}
        at={({ item }) => item.at}
        row={(l) => <LogRow key={l.item.id} {...l} state={state} open={open} />}
      />
      {kept}
      {side}
    </Place>
  );
}

export function LoggedPage({
  item,
  sheet,
  archived,
  forget,
  leave,
  ...room
}: Room &
  Logged & {
    archived: boolean;
    forget: () => Promise<boolean>;
    leave: () => void;
  }) {
  const { state, busy, open, back, browse, send, editRoutine } = room;
  const [asked, ask] = useState(false);
  const unit = state.unit ?? item.unit ?? "kg";
  const bests = archived ? [] : newBests(state, item);
  const best = bests[0];
  const at = state.log.indexOf(item);
  const total = workoutTotals(sheet);
  const seconds = spent(item);
  const before = (id: string, kind: string) =>
    state.log
      .slice(at + 1)
      .flatMap((l, i) => milestones(l, state.log.slice(at + 2 + i)))
      .find((m) => m.id === id && m.kind === kind);
  return (
    <Place
      title={sheet.name}
      {...{ back, busy, browse }}
      fact={dateOf(item.at)}
      field={
        <>
          <Lineup sheet={sheet} open={open} />
          <Poster
            lines={[
              best
                ? bestWords(best, unit)
                : seconds
                  ? clock(seconds)
                  : plural(total.sets, "set"),
            ]}
            cap={0.17}
          />
          <p className="hone-workouts__said">
            {best ? (
              <b>
                <Trophy aria-hidden />
                New best, {movementFor(best.id).title.toLowerCase()}
              </b>
            ) : (
              <span>{plural(sheet.lines.length, "exercise")}</span>
            )}
          </p>
          <div className="hone-workouts__sums">
            {seconds > 0 && (
              <span>
                <b>{clock(seconds)}</b>long
              </span>
            )}
            <span>
              <b>{total.sets}</b>
              {total.sets === 1 ? "set" : "sets"}
            </span>
            {total.volume > 0 && (
              <span>
                <b>{Math.round(Number(weightText(total.volume, unit)))}</b>
                {unit} lifted
              </span>
            )}
            {total.reps > 0 && (
              <span>
                <b>{total.reps}</b>
                {total.reps === 1 ? "rep" : "reps"}
              </span>
            )}
            {total.seconds > 0 && !total.volume && (
              <span>
                <b>{clock(total.seconds)}</b>held
              </span>
            )}
          </div>
          {!archived && (
            <Foot>
              <Button
                variant="primary"
                size="big"
                wide
                disabled={busy}
                onClick={async () => {
                  if (
                    state.active ||
                    (await send({ op: "workout", move: "repeat", id: item.id }))
                  )
                    open("active");
                }}
              >
                <RotateCcw aria-hidden />
                {state.active ? "Resume workout" : "Repeat workout"}
              </Button>
              <Actions>
                <Action
                  sign={<Repeat />}
                  disabled={busy}
                  onClick={() => editRoutine(sheet)}
                >
                  Save as routine
                </Action>
                <Action
                  sign={<Trash2 />}
                  disabled={busy}
                  onClick={() => ask(true)}
                >
                  Remove
                </Action>
              </Actions>
              <SaveWorkout kind="strength" entry={item} />
            </Foot>
          )}
          {archived && (
            <Foot>
              <Actions>
                <Action
                  sign={<Trash2 />}
                  disabled={busy}
                  onClick={() => ask(true)}
                >
                  Remove
                </Action>
              </Actions>
            </Foot>
          )}
        </>
      }
    >
      <Beside of="Logged workout" title="What you did">
        <Group name="What you did">
          <RowList label="What you did" cells={ROW}>
            {sheet.lines.map((l, i) => (
              <LineRow
                key={l.id}
                line={l}
                unit={unit}
                paired={!!(l.pair || sheet.lines[i - 1]?.pair)}
                logged
                open={open}
              />
            ))}
          </RowList>
        </Group>
        {bests.length > 0 && (
          <Group name="Personal bests">
            <RowList
              label="Personal bests"
              cells={ROW}
              className="hone-workouts__news"
            >
              {bests.map((b) => {
                const was = before(b.id, b.kind);
                return (
                  <BestRow
                    key={`${b.id}-${b.kind}`}
                    x={movementFor(b.id)}
                    words={bestWords(b, unit)}
                    when={was ? `Before: ${bestWords(was, unit)}` : ""}
                    open={open}
                  />
                );
              })}
            </RowList>
          </Group>
        )}
        {sheet.note && (
          <Group name="Note">
            <p className="hone-workouts__lead">{sheet.note}</p>
          </Group>
        )}
      </Beside>
      {asked && (
        <ConfirmDialog
          title="Remove this workout?"
          confirm="Remove"
          cancel="Keep it"
          tone="danger"
          busy={busy}
          onClose={() => ask(false)}
          onConfirm={async () => {
            if (await forget()) leave();
          }}
        >
          {sheet.name}, {dateOf(item.at)}
        </ConfirmDialog>
      )}
    </Place>
  );
}
