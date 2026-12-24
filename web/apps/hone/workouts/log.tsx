import { Repeat, RotateCcw, Trash2, Trophy } from "lucide-react";
import { type CSSProperties, useState } from "react";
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
import { clock } from "../away/tools";
import { SaveWorkout } from "../health";
import { BestRow, bestSets, LogRow } from "./log-parts";
import {
  bestWords,
  dateOf,
  dayOf,
  inMonth,
  type Logged,
  logged,
  monthName,
  monthOf,
  newBests,
  presets,
  ROW,
  type Room,
} from "./model";
import { Beside, LineRow, Lineup, Nobody, Place, WorkoutRow } from "./parts";

const quick = ["steady-edges", "ankle-control", "forecheck-feet"];
const spent = (item: WorkoutLog) => elapsedSeconds(item, item.at) ?? 0;

export function Log({ rally, ...room }: Room & { rally: WorkoutLog[] }) {
  const { state, busy, open, back, browse } = room;
  const log = logged(state.log);
  const old = logged(rally);
  const newest = log[0];
  const bests = bestSets(state);
  const kept = old.length > 0 && (
    <Group name="Saved in Rally">
      <RowList label="Saved in Rally" cells={ROW}>
        {old.map((l) => (
          <LogRow
            key={l.item.id}
            {...l}
            prefix="rally"
            state={state}
            open={open}
          />
        ))}
      </RowList>
    </Group>
  );
  if (!newest)
    return (
      <Place
        title="Log"
        tab="log"
        {...{ back, busy, browse }}
        field={
          <Nobody
            ids={["side-lunge", "side-plank", "squat"]}
            lines={["Nothing", "logged yet"]}
          >
            <Button
              variant="primary"
              size="big"
              wide
              onClick={() => browse("sessions")}
            >
              Choose a workout
            </Button>
          </Nobody>
        }
      >
        <Beside of="Log" title="Quick ones">
          {kept}
          <Group name="Quick ones">
            <RowList label="Quick ones" cells={ROW}>
              {quick.map((id) => {
                const w = presets.find((p) => p.id === id);
                return w && <WorkoutRow key={id} work={w} open={open} />;
              })}
            </RowList>
          </Group>
        </Beside>
      </Place>
    );
  const month = log.filter(
    ({ item }) => inMonth(item.at) === inMonth(newest.item.at),
  );
  const minutes = Math.round(month.reduce((a, l) => a + spent(l.item), 0) / 60);
  const moves = month.reduce((a, l) => a + l.sheet.lines.length, 0);
  const sets = month.reduce((a, l) => a + setCount(l.sheet), 0);
  const runs = log.slice(0, 8).reverse();
  return (
    <Place
      title={monthName(newest.item.at)}
      tab="log"
      {...{ back, busy, browse }}
      fact={plural(month.length, "workout")}
      field={
        <>
          <Poster
            lines={[minutes ? `${minutes} min` : plural(sets, "set")]}
            cap={0.2}
          />
          <p className="hone-workouts__said">
            <span>{plural(moves, "exercise")}</span>
            {minutes > 0 && <span>{plural(sets, "set")}</span>}
          </p>
          <ol
            className="hone-workouts__runs"
            style={{ "--n": Math.max(4, runs.length) } as CSSProperties}
          >
            {runs.map(({ item, sheet }) => (
              <li key={item.id}>
                <button
                  type="button"
                  aria-label={`${sheet.name}, ${dateOf(item.at)}, ${plural(setCount(sheet), "set")}`}
                  onClick={() => open(`log-${item.id}`)}
                >
                  <em>
                    {setCount(sheet)}
                    <small>{setCount(sheet) === 1 ? "set" : "sets"}</small>
                  </em>
                  <span>
                    {sheet.lines.map((l) => (
                      <span key={l.id}>
                        {l.sets.map((s, i) => (
                          // biome-ignore lint/suspicious/noArrayIndexKey: a set is its place
                          <i key={`${i}-${s.value}`} />
                        ))}
                      </span>
                    ))}
                  </span>
                  <b>{dayOf(item.at)}</b>
                  <small>{monthOf(item.at)}</small>
                </button>
              </li>
            ))}
          </ol>
        </>
      }
    >
      <Group name="Workouts">
        <RowList label="Workouts" cells={ROW}>
          {log.map((l) => (
            <LogRow key={l.item.id} {...l} state={state} open={open} />
          ))}
        </RowList>
      </Group>
      {(bests.length > 0 || kept) && (
        <Beside of="Log" title="Personal bests">
          {bests.length > 0 && (
            <Group name="Personal bests">
              <RowList label="Personal bests" cells={ROW}>
                {bests.map((b) => (
                  <BestRow key={b.x.id} {...b} open={open} />
                ))}
              </RowList>
            </Group>
          )}
          {kept}
        </Beside>
      )}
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
