import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Download } from "lucide-react";
import { Empty } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { Slab } from "../../../packages/ui/src/slab";
import { wearOf } from "../../../packages/ui/src/wear";
import { CYCLES_LEFT } from "../../../src/copy";
import { hollowLabel } from "../../../src/hollows";
import type { Dashboard } from "../../client";
import { download } from "../../dashboard";
import { isFire, rim } from "../../hollows/blade";
import { Ring } from "../../hollows/ring";
import { Sign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import { Button, toast } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import css from "./reports.css?url";
import { StockGate } from "./rings-page";
import rings from "./rings-page.css?url";
import { cutWords, StockPlace } from "./stock-parts";

const TITLE = "Reports";

/** A cell that a spreadsheet must not take for a formula. */
const cell = (value: string | number) => {
  const text = String(value);
  return `"${(/^\s*[=+\-@\t\r\n]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;
};
function saveCsv(name: string, rows: (string | number)[][]) {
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
        sign={<Sign of="numbers" />}
        unread="Couldn’t load reports"
      >
        {(data, failed) => <Report data={data} failed={failed} />}
      </StockGate>
    </>
  );
}

function Report({ data, failed }: { data: Dashboard; failed: boolean }) {
  const report = useReport(data);
  return (
    <StockPlace
      id={TITLE}
      title={TITLE}
      sign={<Sign of="numbers" />}
      action={
        <div className="grind-reports__export">
          <ExportCsv onClick={report.save} disabled={report.empty || failed} />
        </div>
      }
    >
      <ReportBody data={data} />
    </StockPlace>
  );
}

export function ExportCsv({
  onClick,
  disabled,
}: {
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <Button onClick={onClick} disabled={disabled}>
      <Download size={18} aria-hidden />
      Export CSV
    </Button>
  );
}

/** What a report counts, for Grind and, `quiet`, for Front Office. */
export function useReport(data: Dashboard, quiet = false) {
  const people = useSearch({ strict: false }).by === "people";
  const used = data.hollows.filter(
    (item) => item.enabled || item.uses || item.reserved || item.completed,
  );
  const hollows = [...used].sort((a, b) => b.completed - a.completed);
  const persons = [...data.people].sort((a, b) => b.completed - a.completed);
  const nothing = !data.stats.completed && !persons.length;
  const empty =
    (quiet && nothing) || (people ? !persons.length : !hollows.length);
  // Each app's file keeps its own order of rows and its own names of hollows.
  const save = () =>
    people
      ? saveCsv("sharpen-people.csv", [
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
      : saveCsv("sharpen-hollows.csv", [
          ["Hollow", "Reserved", "Sharpened", CYCLES_LEFT, "Cycle capacity"],
          ...(quiet ? used : hollows).map((item) => [
            quiet ? item.label : hollowLabel(item.id),
            item.reserved,
            item.completed,
            cyclesLeft(item),
            item.cycle_capacity ?? 0,
          ]),
        ]);
  return { people, hollows, persons, nothing, empty, save };
}

/** By hollow or by person: the count, each hollow's share and the table. */
export function ReportBody({
  data,
  quiet = false,
}: {
  data: Dashboard;
  quiet?: boolean;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const { people, hollows, persons, nothing } = useReport(data, quiet);
  const done = data.stats.completed;
  const served = persons.filter((person) => person.completed > 0).length;
  const most = Math.max(1, ...persons.map((person) => person.completed));
  const link = scopedSearch(search, guild);
  // Front Office with nothing to count offers no views of nothing.
  if (quiet && nothing)
    return (
      <Empty
        action={
          <Link
            className={buttonClass({ variant: "secondary" })}
            to="/sessions"
            search={link}
          >
            Sessions
          </Link>
        }
      >
        No sharpenings yet
      </Empty>
    );
  return (
    <div className="grind-reports" data-quiet={quiet || undefined}>
      <div className="grind-reports__by">
        <Slab
          label={quiet ? "Group by" : "Reports"}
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
      {nothing ? (
        <Empty
          poster
          action={
            <Link
              className={buttonClass({ variant: "primary" })}
              to="/apps/sharpening"
              search={link}
            >
              Open the bench
            </Link>
          }
        >
          No sharpenings yet
        </Empty>
      ) : (
        <>
          <p className="grind-reports__sum" aria-live="polite">
            <b>{people ? served : done}</b>{" "}
            {people
              ? served === 1
                ? "person sharpened"
                : "people sharpened"
              : "sharpened"}
          </p>
          {!people ? (
            <Hollows hollows={hollows} cycles={quiet} />
          ) : quiet && !persons.length ? (
            <Empty>No reservations or sharpenings</Empty>
          ) : (
            <People persons={persons} most={most} />
          )}
        </>
      )}
    </div>
  );
}

function Hollows({
  hollows,
  cycles,
}: {
  hollows: Dashboard["hollows"];
  cycles: boolean;
}) {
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
        <div className="grind-reports__scroll">
          <table className="grind-reports__table">
            <thead>
              <tr>
                <th scope="col">Hollow</th>
                <th scope="col">Reserved</th>
                <th scope="col">Sharpened</th>
                {cycles && <th scope="col">{CYCLES_LEFT}</th>}
              </tr>
            </thead>
            <tbody>
              {hollows.map((item) => {
                return (
                  <tr key={item.id} data-wear={wearOf(item.id)}>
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
                    {cycles && <Left hollow={item} />}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

/** What the ring has left, with its bar where there is room. */
function Left({ hollow }: { hollow: Dashboard["hollows"][number] }) {
  const left = cyclesLeft(hollow);
  const capacity = hollow.cycle_capacity ?? 0;
  return (
    <td>
      <span>
        <i
          aria-hidden="true"
          style={{ ["--part" as string]: capacity ? left / capacity : 0 }}
        />
        {left}
        <small> of {capacity}</small>
      </span>
    </td>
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
      <div className="grind-reports__scroll">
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
              <tr key={person.id} data-wear={wearOf(person.id)}>
                <th scope="row">
                  <Link
                    to="/people"
                    search={{
                      ...scopedSearch(search, guild),
                      player: person.id,
                    }}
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
      </div>
    </section>
  );
}
