import { Bookmark, Check, ListChecks, Plus } from "lucide-react";
import { useState } from "react";
import {
  Button,
  Chips,
  Empty,
  Group,
  Poster,
} from "../../../../packages/ui/src";
import {
  exerciseRating,
  planLimit,
  selectExercises,
} from "../../../../src/training/away/session";
import { compareTraining } from "../../../../src/training/platform";
import { BodyMap } from "../away/moving";
import { SortMenu } from "../find";
import { useWide } from "../replay/use-wide";
import { FiltersTask, sortsOf, used } from "./filters";
import {
  type Filters,
  lineOf,
  linesOf,
  MUSCLES,
  PRESSED,
  short,
} from "./model";
import { Pic, Place } from "./parts";
import { type Browse, Seek, Yours } from "./workouts";

export function Exercises(room: Browse) {
  const { state, busy, open, back, browse, change, filters, filter } = room;
  const [asked, ask] = useState(false);
  const wide = useWide();
  const [all, showAll] = useState(false);
  const plan = state.plan ?? [];
  const find = ({ only, max: _, sort = "Easiest", ...rest }: Filters) =>
    selectExercises({
      ...rest,
      saved: only === "Saved" ? state.saved : undefined,
    })
      .filter((x) => only !== "In plan" || plan.includes(x.id))
      .sort((a, b) =>
        compareTraining(
          { title: a.title, rating: exerciseRating(a) },
          { title: b.title, rating: exerciseRating(b) },
          sort,
          rest.query ?? "",
        ),
      );
  const list = find(filters);
  const { muscle } = filters;
  const press = (next?: string) =>
    filter({ ...filters, muscle: next === muscle ? undefined : next });
  const chosen = new Set(
    Object.keys(PRESSED).filter((part) => muscle && PRESSED[part] === muscle),
  );
  const there = MUSCLES.filter(
    (m) => m === muscle || find({ ...filters, muscle: m }).length,
  );
  const shown = all ? list : list.slice(0, 12);
  const clear = () => filter({ role: room.role });
  return (
    <Place
      tab="library"
      {...{ back, busy, browse }}
      field={
        <>
          <div className="hone-workouts__map">
            <BodyMap chosen={chosen} press={(part) => press(PRESSED[part])} />
            <span>Front</span>
            <span>Back</span>
          </div>
          <Poster
            lede="Press a muscle"
            lines={linesOf(muscle ?? "Any muscle")}
            cap={0.12}
          />
          <Chips
            label="Muscle"
            single
            options={[
              { value: "Any", label: "Any" },
              ...there.map((value) => ({ value, label: value })),
            ]}
            value={[muscle ?? "Any"]}
            onChange={([to]) =>
              filter({ ...filters, muscle: to === "Any" ? undefined : to })
            }
          />
        </>
      }
    >
      <Group
        name="Exercises"
        fact={String(list.length)}
        action={
          <SortMenu
            sort={filters.sort ?? "Easiest"}
            options={sortsOf("exercises")}
            setSort={(sort) => filter({ ...filters, sort })}
          />
        }
      >
        <Seek
          label="Search exercises"
          {...{ filters, filter, count: used(filters, room.role) }}
          more={() => ask(true)}
        />
        <div className="hone-workouts__only">
          <Chips
            label="Show only"
            options={[
              { value: "Saved", label: "Saved", sign: <Bookmark /> },
              { value: "In plan", label: "In plan", sign: <ListChecks /> },
            ]}
            value={filters.only ? [filters.only] : []}
            onChange={(v) =>
              filter({ ...filters, only: v.at(-1) as Filters["only"] })
            }
          />
        </div>
        {list.length ? (
          <ul className="hone-workouts__tiles">
            {shown.map((x) => {
              const added = plan.includes(x.id);
              return (
                <li key={x.id}>
                  <button
                    type="button"
                    className="hone-workouts__tile"
                    onClick={() => open(x.id)}
                  >
                    <Pic id={x.id} />
                    <b>{x.title}</b>
                    <small>{short(lineOf(x))}</small>
                  </button>
                  <button
                    type="button"
                    className="hone-workouts__tile-add"
                    aria-pressed={added}
                    aria-label={`${added ? "Remove from plan" : "Add to plan"}: ${x.title}`}
                    disabled={busy || (!added && plan.length >= planLimit)}
                    onClick={() => void change(added ? "remove" : "add", x.id)}
                  >
                    {added ? <Check aria-hidden /> : <Plus aria-hidden />}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <Empty
            action={
              <Button onClick={clear}>
                {filters.only ? "Show all" : "Clear filters"}
              </Button>
            }
          >
            {filters.only === "In plan"
              ? "No exercises in the plan"
              : filters.only === "Saved"
                ? "No saved exercises"
                : "No exercises match"}
          </Empty>
        )}
        {shown.length < list.length && (
          <Button wide onClick={() => showAll(true)}>
            Show all {list.length}
          </Button>
        )}
      </Group>
      {wide && <Yours {...room} />}
      {asked && (
        <FiltersTask
          {...{ filters, filter, role: room.role }}
          kind="exercises"
          count={(f) => find(f).length}
          close={() => ask(false)}
        />
      )}
    </Place>
  );
}
