import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { ChartColumn, Download } from "lucide-react";
import { Group } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { Slab } from "../../../packages/ui/src/slab";
import { officeAccess } from "../../../src/core/office";
import { hollowLabel } from "../../../src/hollows";
import { type Dashboard, officeHomeQuery } from "../../client";
import { download } from "../../dashboard";
import { isFire, rim } from "../../hollows/blade";
import { Ring } from "../../hollows/ring";
import { ListRow, RowList } from "../../list";
import { Styles } from "../../shell/styles";
import { Button, toast } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import css from "./reports.css?url";
import { StockGate } from "./rings-page";
import rings from "./rings-page.css?url";
import { cutWords, StockPlace } from "./stock-parts";

const TITLE = "Reports";
const CYCLES_LEFT = "Cycles left";

/** A cell that a spreadsheet must not take for a formula. */
const cell = (value: string | number) => {
  const text = String(value);
  return `"${(/^\s*[=+\-@\t\r\n]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;
};
function save(name: string, rows: (string | number)[][]) {
  download(
    new Blob([rows.map((row) => row.map(cell).join(",")).join("\r\n")], {
      type: "text/csv;charset=utf-8",
    }),
    name,
  );
  toast(`Saved ${name}`);
}
const cyclesLeft = (hollow: Dashboard["hollows"][number]) =>
  Math.max(0, (hollow.cycle_capacity ?? 0) - (hollow.cycles_used ?? 0));

export function Reports() {
  return (
    <>
      <Styles href={rings} />
      <Styles href={css} />
      <StockGate
        title={TITLE}
        sign={<ChartColumn aria-hidden />}
        unread="Couldn’t load reports."
      >
        {(data, failed) => <Report data={data} failed={failed} />}
      </StockGate>
    </>
  );
}

function Report({ data, failed }: { data: Dashboard; failed: boolean }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const people = search.by === "people";
  const hollows = data.hollows
    .filter(
      (item) => item.enabled || item.uses || item.reserved || item.completed,
    )
    .sort((a, b) => b.completed - a.completed);
  const persons = [...data.people].sort((a, b) => b.completed - a.completed);
  const done = data.stats.completed;
  const served = persons.filter((person) => person.completed > 0).length;
  const most = Math.max(1, ...persons.map((person) => person.completed));
  const empty = people ? !persons.length : !hollows.length;
  const exportCsv = () =>
    people
      ? save("sharpen-people.csv", [
          [
            "Person",
            "Discord ID",
            "Reservations",
            "Cancellations",
            "Sharpened",
          ],
          ...data.people.map((person) => [
            person.name,
            person.id,
            person.reservations,
            person.cancellations,
            person.completed,
          ]),
        ])
      : save("sharpen-hollows.csv", [
          ["Hollow", "Reserved", "Sharpened", CYCLES_LEFT, "Cycle capacity"],
          ...hollows.map((item) => [
            hollowLabel(item.id),
            item.reserved,
            item.completed,
            cyclesLeft(item),
            item.cycle_capacity ?? 0,
          ]),
        ]);
  return (
    <StockPlace
      id={TITLE}
      title={TITLE}
      sign={<ChartColumn aria-hidden />}
      action={
        <div className="grind-reports__export">
          <Button onClick={exportCsv} disabled={empty || failed}>
            <Download size={18} aria-hidden />
            Export CSV
          </Button>
        </div>
      }
    >
      <div className="grind-reports">
        <div className="grind-reports__by">
          <Slab
            label="Reports"
            options={[
              { value: "hollow", label: "By hollow" },
              { value: "people", label: "By person" },
            ]}
            value={people ? "people" : "hollow"}
            onChange={(by) =>
              void navigate({
                to: ".",
                search: (old) => ({ ...old, by }) as never,
                resetScroll: false,
              })
            }
          />
        </div>
        {!done && !persons.length ? (
          <div className="grind-rings-page__none">
            <h2>No sharpenings yet</h2>
            <Link
              className={buttonClass({ variant: "primary" })}
              to="/apps/sharpening"
              search={scopedSearch(search, guild)}
            >
              Open the bench
            </Link>
          </div>
        ) : (
          <>
            <p className="grind-reports__sum">
              <b>{people ? served : done}</b>{" "}
              {people
                ? served === 1
                  ? "person sharpened"
                  : "people sharpened"
                : "sharpened"}
            </p>
            {people ? (
              <People persons={persons} most={most} />
            ) : (
              <Hollows hollows={hollows} />
            )}
          </>
        )}
        <Totals />
      </div>
    </StockPlace>
  );
}

/** Who the server holds, beside what was sharpened. */
function Totals() {
  const scope = useWorkspace();
  const access = officeAccess(scope);
  const search = useSearch({ strict: false });
  const link = scopedSearch(search, scope.guild);
  const home = useQuery(officeHomeQuery(scope));
  const registered = access.people ? home.data?.registered : undefined;
  const teams =
    access.server && access.teams ? home.data?.server?.teams?.count : undefined;
  if (registered == null && !teams) return null;
  return (
    <Group name="Totals">
      <RowList label="Totals" cells={{ fact: true, last: true }}>
        {registered != null && (
          <ListRow
            name="Registered profiles"
            fact={registered}
            open={<Link to="/profiles" search={{ ...link, registered: "1" }} />}
          />
        )}
        {!!teams && (
          <ListRow
            name="Teams"
            fact={teams}
            open={<Link to="/teams" search={link} />}
          />
        )}
      </RowList>
    </Group>
  );
}

function Hollows({ hollows }: { hollows: Dashboard["hollows"] }) {
  const shared = hollows.filter((item) => item.completed > 0);
  const total = shared.reduce((sum, item) => sum + item.completed, 0);
  return (
    <>
      {total > 0 && (
        <ul className="grind-reports__share" aria-label="Sharpened by hollow">
          {shared.map((item) => (
            <li key={item.id} style={{ flexGrow: item.completed }}>
              <i
                aria-hidden="true"
                data-fire={isFire(hollowLabel(item.id)) || undefined}
                style={{
                  ["--core" as string]: "#fff",
                  ["--rim" as string]: rim(hollowLabel(item.id)),
                }}
              />
              <b>{cutWords(item.id)}</b>
              <small>{Math.round((item.completed / total) * 100)}%</small>
            </li>
          ))}
        </ul>
      )}
      <section aria-label="Usage by hollow">
        <table className="grind-reports__table">
          <thead>
            <tr>
              <th scope="col">Hollow</th>
              <th scope="col">Reserved</th>
              <th scope="col">Sharpened</th>
              <th scope="col">{CYCLES_LEFT}</th>
            </tr>
          </thead>
          <tbody>
            {hollows.map((item) => {
              const left = cyclesLeft(item);
              const full = item.cycle_capacity ?? 0;
              return (
                <tr key={item.id}>
                  <th scope="row">
                    <span>
                      <Ring id={item.id} />
                      {cutWords(item.id)}
                    </span>
                  </th>
                  <td data-none={!item.reserved || undefined}>
                    {item.reserved}
                  </td>
                  <td data-none={!item.completed || undefined}>
                    {item.completed}
                  </td>
                  <td>
                    <span>
                      <i
                        aria-hidden="true"
                        style={{
                          ["--part" as string]: full ? left / full : 0,
                        }}
                      />
                      {left}
                      <small> of {full}</small>
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </>
  );
}

function People({
  persons,
  most,
}: {
  persons: Dashboard["people"];
  most: number;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  return (
    <section aria-label="Sharpenings by person">
      <table className="grind-reports__table">
        <thead>
          <tr>
            <th scope="col">Person</th>
            <th scope="col">Reserved</th>
            <th scope="col">Cancelled</th>
            <th scope="col">Sharpened</th>
          </tr>
        </thead>
        <tbody>
          {persons.map((person) => (
            <tr key={person.id}>
              <th scope="row">
                <Link
                  to="/profile"
                  search={{ ...scopedSearch(search, guild), id: person.id }}
                >
                  {person.name}
                </Link>
              </th>
              <td data-none={!person.reservations || undefined}>
                {person.reservations}
              </td>
              <td data-none={!person.cancellations || undefined}>
                {person.cancellations}
              </td>
              <td data-none={!person.completed || undefined}>
                <span>
                  <i
                    aria-hidden="true"
                    data-tape
                    style={{ ["--part" as string]: person.completed / most }}
                  />
                  {person.completed}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
