import {
  Button,
  Empty,
  ListRow,
  RowList,
  SearchField,
  SelectField,
} from "../../../packages/ui/src";
import {
  categories,
  effortLabels,
  levels,
} from "../../../src/training/practice";
import { DrillStats } from "../../apps/hone/lesson";
import {
  bookmark,
  defaults,
  type Filters,
  findDrills,
  roles,
  sizes,
  spaces,
} from "./library";

export function Browse({
  filters,
  change,
}: {
  filters: Filters;
  change: (next: Filters) => void;
}) {
  const matches = findDrills(filters);
  const clear = () => change(defaults);
  const field = (key: keyof Filters, label: string, values: string[]) => (
    <SelectField
      label={label}
      options={values.map((value) => ({ value, label: value }))}
      value={filters[key]}
      onValueChange={(value) => change({ ...filters, [key]: value })}
    />
  );
  const reset = (
    <Button onClick={clear} variant="quiet">
      Clear filters
    </Button>
  );

  return (
    <div className="training-stack" id="drills">
      <search aria-label="Drill filters" className="training-stack">
        <SearchField
          label="Search drills"
          hideLabel
          placeholder="Search drills, skills or gear"
          value={filters.query}
          onChange={(event) =>
            change({ ...filters, query: event.currentTarget.value })
          }
        />
        <div className="training-fields">
          {field("category", "Category", categories)}
          {field("size", "People", sizes)}
          {field("role", "Roles", roles)}
          {field("level", "Difficulty", levels)}
          {field("intensity", "Intensity", effortLabels)}
          {field("space", "Space", spaces)}
        </div>
      </search>
      {matches.length ? (
        <div>
          <div className="training-bar">
            <h2 aria-live="polite">
              {matches.length} {matches.length === 1 ? "drill" : "drills"}
            </h2>
            {reset}
          </div>
          <RowList label="Drills" cells={{ last: true }}>
            {matches.map(({ i, x }) => (
              <ListRow
                key={x.id}
                name={x.title}
                open={<a id={x.id} href={bookmark(x)} />}
                meta={
                  <>
                    {x.minutes} min · {x.skill}
                    {!x.parallel &&
                      x.selectedCount >
                        x.roles.length + Number(x.selectedGoalie) &&
                      x.selectedCount > 1 &&
                      " · Take turns"}
                    <DrillStats i={i} x={x} />
                  </>
                }
              />
            ))}
          </RowList>
        </div>
      ) : (
        <div role="status">
          <Empty action={reset}>No drills match.</Empty>
        </div>
      )}
    </div>
  );
}
