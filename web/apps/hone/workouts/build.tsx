import { Shuffle, SquarePen, Undo2 } from "lucide-react";
import {
  Action,
  Actions,
  Button,
  Foot,
  Group,
  Poster,
  RowList,
  SelectField,
} from "../../../../packages/ui/src";
import { Slab } from "../../../../packages/ui/src/slab";
import {
  another,
  defaultRequest,
  focuses,
  type Request,
  suggest,
  timeOptions,
} from "../../../../src/training/away/generate";
import { safety, trainingOptions } from "../../../../src/training/away/session";
import type { Workout } from "../../../../src/training/away/workout";
import type { Position, Rank } from "../../../../src/training/platform";
import { Field } from "./filters";
import { HARD, ofSheet, ROW, type Room, TENSE } from "./model";
import { Beside, LineRow, Lineup, Place, Scale, Start, Watch } from "./parts";

export type Mix = { request: Request; variant: number };
export function Build({
  request,
  variant,
  configure,
  ...room
}: Room & Mix & { configure: (next: Mix) => void }) {
  const { state, busy, open, back, browse, send, editRoutine } = room;
  // Every offered choice fills a workout (test/workout.test.ts).
  const work = ofSheet("generate", suggest(request, variant) as Workout);
  const next = another(request, variant);
  function set(patch: Partial<Request>) {
    const to = { ...request, ...patch };
    if (to.focus && !focuses(to).includes(to.focus)) to.focus = undefined;
    configure({ request: to, variant: 0 });
  }
  const reset = () =>
    configure({
      request: { ...defaultRequest, role: request.role },
      variant: 0,
    });
  const minutes = (
    <div className="hone-workouts__budget">
      <Slab
        label="How long, in minutes"
        options={timeOptions.map((m) => ({
          value: String(m),
          label: String(m),
        }))}
        value={String(request.minutes)}
        onChange={(m) => set({ minutes: Number(m) as Request["minutes"] })}
      />
    </div>
  );
  const ranks = (names: string[]) =>
    [1, 2, 3].map((i) => ({ value: String(i), label: names[i] ?? "" }));
  return (
    <Place
      title="Build one"
      className="hone-workouts__build"
      {...{ back, busy, browse }}
      fact={request.focus}
      field={
        <>
          <Lineup sheet={work.sheet} open={open} />
          <Poster lines={[`${work.minutes} min`]} cap={0.125} width={0.6} />
          {minutes}
          <div className="hone-workouts__toscale">
            <Scale sheet={work.sheet} />
          </div>
          <Foot>
            <div className="hone-workouts__duo">
              <Start
                {...{ state, busy, open }}
                begin={() =>
                  send({
                    op: "workout",
                    move: "start-sheet",
                    sheet: work.sheet,
                  })
                }
              />
              <Button
                size="big"
                disabled={next === undefined}
                onClick={() =>
                  next !== undefined && configure({ request, variant: next })
                }
              >
                <Shuffle aria-hidden />
                Another
              </Button>
            </div>
            <Actions>
              <Action
                sign={<SquarePen />}
                disabled={busy}
                onClick={() => editRoutine(work.sheet)}
              >
                Customize
              </Action>
              <Action sign={<Undo2 />} onClick={reset}>
                Reset
              </Action>
            </Actions>
            <Watch {...{ state, busy }} sheet={work.sheet} name={work.name} />
          </Foot>
        </>
      }
    >
      <Beside of="Build one" title="What you have">
        <Group name="What you have">
          <div className="hone-workouts__form">
            <Field label="Position">
              <Slab
                label="Position"
                options={[
                  { value: "skater", label: "Skater" },
                  { value: "goalie", label: "Goalie" },
                ]}
                value={request.role}
                onChange={(role) =>
                  set({ role: role as Position, equipment: "None" })
                }
              />
            </Field>
            <Field label="Location">
              <Slab
                label="Location"
                options={["Home", "Gym"].map((value) => ({
                  value,
                  label: value,
                }))}
                value={request.place}
                onChange={(place) => set({ place: place as Request["place"] })}
              />
            </Field>
            <SelectField
              label="Equipment"
              value={request.equipment}
              options={trainingOptions(request.role).equipment.map((value) => ({
                value,
                label:
                  value === "None"
                    ? "No equipment"
                    : value === "All equipment"
                      ? "Any"
                      : value,
              }))}
              onValueChange={(equipment) => set({ equipment })}
            />
            <SelectField
              label="Focus"
              value={request.focus ?? "Any focus"}
              options={["Any focus", ...focuses(request)].map((value) => ({
                value,
                label: value,
              }))}
              onValueChange={(f) =>
                set({ focus: f === "Any focus" ? undefined : f })
              }
            />
            <Field label="Hardest">
              <Slab
                label="Hardest"
                options={ranks(HARD)}
                value={String(request.level)}
                onChange={(v) => set({ level: Number(v) as Rank })}
              />
            </Field>
            <Field label="Most intense">
              <Slab
                label="Most intense"
                options={ranks(TENSE)}
                value={String(request.intensity)}
                onChange={(v) => set({ intensity: Number(v) as Rank })}
              />
            </Field>
          </div>
        </Group>
        <Group name="In it" fact={String(work.sheet.lines.length)}>
          <RowList label="In it" cells={ROW}>
            {work.sheet.lines.map((l) => (
              <LineRow key={l.id} line={l} open={open} />
            ))}
          </RowList>
        </Group>
        <p className="hone-workouts__safe">{safety}</p>
      </Beside>
    </Place>
  );
}
