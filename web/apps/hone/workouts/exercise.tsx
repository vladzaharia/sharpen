import {
  Activity,
  Check,
  Dumbbell,
  ExternalLink,
  Gauge,
  Plus,
} from "lucide-react";
import { type CSSProperties, useState } from "react";
import {
  Action,
  Actions,
  Foot,
  Group,
  ListRow,
  Poster,
  RowList,
  Steps,
} from "../../../../packages/ui/src";
import { Slab } from "../../../../packages/ui/src/slab";
import type { Exercise } from "../../../../src/training/away/catalog";
import {
  forPosition,
  otherPosition,
} from "../../../../src/training/away/positions";
import {
  exerciseRating,
  planLimit,
} from "../../../../src/training/away/session";
import {
  measure,
  prescribe,
  weightText,
} from "../../../../src/training/away/workout";
import { positionName } from "../../../../src/training/platform";
import { plural } from "../../../team/format";
import { SaveAction } from "../save-action";
import { Demo, usePlayer } from "./demo";
import {
  both,
  dateOf,
  gearOf,
  HARD,
  lineOf,
  linesOf,
  logged,
  lower,
  ROW,
  type Room,
  setWords,
  short,
  TENSE,
} from "./model";
import { Beside, Place, Start, Watch } from "./parts";

export function ExercisePage({ x: move, ...room }: Room & { x: Exercise }) {
  // Told for the position of whoever reads it, where the exercise has both.
  const x = forPosition(move, room.role) ?? move;
  const { state, busy, open, back, browse, change } = room;
  const player = usePlayer();
  const [way, setWay] = useState("As shown");
  const line = lineOf(x);
  const plan = state.plan ?? [];
  const added = plan.includes(x.id);
  const saved = state.saved.includes(x.id);
  const other = otherPosition(x);
  const { difficulty, intensity } = exerciseRating(x);
  const step = player.time < 25 ? 0 : player.time < 75 ? 1 : 2;
  return (
    <Place
      title="Exercise"
      named
      {...{ back, busy, browse }}
      field={
        <>
          <Demo x={x} player={player} />
          <Poster as="h1" lines={linesOf(x.title)} cap={0.115} />
          <p className="hone-workouts__said">
            <b>
              {short(line)}
              {both(x) && " each side"}
            </b>
            <span>rest {line.rest} s</span>
          </p>
          <Foot>
            <Start
              {...{ state, busy, open }}
              begin={() => change("start", x.id)}
            >
              Start exercise
            </Start>
            <Actions>
              <Action
                sign={added ? <Check /> : <Plus />}
                aria-pressed={added}
                disabled={busy || (!added && plan.length >= planLimit)}
                onClick={() => void change(added ? "remove" : "add", x.id)}
              >
                {added ? "In plan" : "Add to plan"}
              </Action>
              <SaveAction
                saved={saved}
                disabled={busy}
                onClick={() => void change(saved ? "unsave" : "save", x.id)}
              />
            </Actions>
            <Watch
              {...{ state, busy }}
              name={x.title}
              sheet={prescribe(x.title, [x])}
            />
          </Foot>
        </>
      }
    >
      <Beside of="Exercise" title={x.title}>
        <Group name="Steps">
          <p className="hone-workouts__lead">{x.setup}</p>
          <Steps
            label="Steps"
            items={x.steps}
            current={step}
            onPick={(i) => player.seek(i * 50)}
          />
        </Group>
        <Group name="Form check">
          <p className="hone-workouts__lead">{x.target}</p>
          <p className="hone-workouts__lead">{x.fix}</p>
          <Slab
            label="How hard"
            options={["Easier", "As shown", "Harder"].map((value) => ({
              value,
              label: value,
            }))}
            value={way}
            onChange={setWay}
          />
          <p className="hone-workouts__lead" aria-live="polite">
            {way === "Easier"
              ? x.easier
              : way === "Harder"
                ? x.harder
                : `${short(line)}${both(x) ? " each side" : ""}, rest ${line.rest} s.`}
          </p>
        </Group>
        <Group name="On the ice">
          <p className="hone-workouts__lead">
            <b>{x.focus}.</b> {x.why}
          </p>
          {other && (
            <p className="hone-workouts__lead hone-workouts__lead--soft">
              <b>{positionName(other.role)}.</b> {other.why}
            </p>
          )}
          <ul className="hone-workouts__facts">
            <li>
              <Activity aria-hidden />
              {x.muscles}
            </li>
            <li>
              <Dumbbell aria-hidden />
              {gearOf(x)}
            </li>
            <li>
              <Gauge aria-hidden />
              {HARD[difficulty]}, {lower(TENSE[intensity] ?? "")} intensity
            </li>
          </ul>
        </Group>
        <Past x={x} {...room} />
        <RowList label="Source" cells={{ fact: true }}>
          <ListRow
            open={<a href={x.source} target="_blank" rel="noreferrer" />}
            name="Exercise guide"
            meta={new URL(x.source).host.replace(/^(www|cdn)\./, "")}
            fact={<ExternalLink aria-hidden />}
          />
        </RowList>
      </Beside>
    </Place>
  );
}

/** What was done of it before, by weight, count or volume. */
function Past({ x, state, open }: Room & { x: Exercise }) {
  const rows = logged(state.log).flatMap(({ item, sheet }) => {
    const line = sheet.lines.find((l) => l.id === x.id);
    return line ? [{ item, line, unit: item.unit ?? state.unit ?? "kg" }] : [];
  });
  const { timed } = measure(x);
  const loaded = rows.some((r) => r.line.sets.some((s) => s.grams));
  const kinds = [
    ...(loaded ? ["Load"] : []),
    timed ? "Time" : "Reps",
    "Sets",
    ...(loaded ? ["Volume"] : []),
  ];
  const [chosen, choose] = useState<string>();
  const kind = chosen ?? kinds[0] ?? "Sets";
  if (!rows.length) return null;
  const value = ({ sets }: (typeof rows)[number]["line"]) =>
    kind === "Load"
      ? Math.max(...sets.map((s) => s.grams ?? 0))
      : kind === "Sets"
        ? sets.length
        : kind === "Volume"
          ? sets.reduce((a, s) => a + s.value * (s.grams ?? 0), 0)
          : Math.max(...sets.map((s) => s.value));
  const bars = rows.slice(0, 7).reverse();
  const top = Math.max(1, ...bars.map((b) => value(b.line)));
  const say = (v: number, unit: "kg" | "lb") =>
    kind === "Load" || kind === "Volume" ? weightText(v, unit) : `${v}`;
  return (
    <Group name="History" fact={plural(rows.length, "time")}>
      {rows.length > 1 && (
        <>
          <Slab
            label="Measure"
            options={kinds.map((k) => ({ value: k, label: k }))}
            value={kind}
            onChange={choose}
          />
          <ol
            className="hone-workouts__bars"
            style={{ "--n": bars.length } as CSSProperties}
          >
            {bars.map(({ item, line, unit }) => (
              <li
                key={item.id}
                data-top={value(line) === top || undefined}
                style={{ "--v": value(line) / top } as CSSProperties}
              >
                <button type="button" onClick={() => open(`log-${item.id}`)}>
                  <em>{say(value(line), unit)}</em>
                  <i />
                  <small>{dateOf(item.at)}</small>
                </button>
              </li>
            ))}
          </ol>
        </>
      )}
      <RowList label="Previous sets" cells={ROW}>
        {rows.slice(0, 6).map(({ item, line, unit }) => (
          <ListRow
            key={item.id}
            item={item.id}
            open={
              <button type="button" onClick={() => open(`log-${item.id}`)} />
            }
            name={dateOf(item.at)}
            meta={setWords(line, unit)}
          />
        ))}
      </RowList>
    </Group>
  );
}
