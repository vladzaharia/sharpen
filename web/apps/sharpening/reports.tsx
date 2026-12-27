import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Download } from "lucide-react";
import type { ReactNode } from "react";
import { Empty } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { SelectField } from "../../../packages/ui/src/forms";
import { Plate } from "../../../packages/ui/src/plate";
import { Slab } from "../../../packages/ui/src/slab";
import { wearOf } from "../../../packages/ui/src/wear";
import { CYCLES_LEFT } from "../../../src/copy";
import { monthOf, today } from "../../../src/core/game-clock";
import { hollowLabel } from "../../../src/hollows";
import { reportPeriod } from "../../../src/sharpening/report-period";
import {
  type Dashboard,
  get,
  type PeriodReport,
  workspaceKey,
} from "../../client";
import { download } from "../../dashboard";
import { isFire, rim } from "../../hollows/blade";
import { Ring } from "../../hollows/ring";
import { SeasonPick } from "../../parts/season/top";
import { SideLink } from "../../shell/area";
import { Sign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import { Button, toast } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import results from "../calendar/results.css?url";
import { FailedRead } from "../office/states";
import css from "./reports.css?url";
import { StockGate } from "./rings-page";
import rings from "./rings-page.css?url";
import { RowsWaiting } from "./rows-waiting";
import { cutWords, StockPlace, Unread, wornWords } from "./stock-parts";
import { StockScene } from "./stock-scene";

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
      <Styles href={results} />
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

/** The report as the address asks for it: all time as read, else one month or season. */
function usePeriod(all: Dashboard) {
  const { guild } = useWorkspace();
  const period = reportPeriod(useSearch({ strict: false }).period);
  const query = useQuery({
    queryKey: [...workspaceKey(guild), "report", period],
    queryFn: ({ signal }) =>
      get<PeriodReport>("/api/report", {
        guild,
        values: { period },
        signal,
      }),
    enabled: !!period,
    refetchOnWindowFocus: "always",
  });
  const month = monthOf(today(all.settings.timeZone), true);
  const read = period ? query.data : undefined;
  const counts = new Map(read?.hollows.map((hollow) => [hollow.id, hollow]));
  const data: Dashboard = read
    ? {
        ...all,
        hollows: all.hollows.map((hollow) => ({
          ...hollow,
          reserved: counts.get(hollow.id)?.reserved ?? 0,
          completed: counts.get(hollow.id)?.completed ?? 0,
        })),
        people: read.people,
        stats: { ...all.stats, completed: read.completed },
      }
    : all;
  return {
    period,
    month,
    data,
    // A period that could not be read again shows no older numbers.
    error: period ? query.error : null,
    pending: !!period && query.isPending,
    retry: () => void query.refetch(),
  };
}

/** What a report counts, for Grind and, `quiet`, for Front Office. */
export function useReport(all: Dashboard, quiet = false) {
  const people = useSearch({ strict: false }).by === "people";
  const read = usePeriod(all);
  const { data, period, month } = read;
  const used = data.hollows.filter(
    (item) => item.enabled || item.uses || item.reserved || item.completed,
  );
  const hollows = [...used].sort((a, b) => b.completed - a.completed);
  const persons = [...data.people].sort((a, b) => b.completed - a.completed);
  const nothing = !data.stats.completed && !persons.length;
  const empty =
    read.pending ||
    !!read.error ||
    ((quiet || !!period) && nothing) ||
    (people ? !persons.length : !hollows.length);
  const span = period === "month" ? month.toLowerCase() : period;
  const file = (kind: string) => `sharpen-${kind}${span ? `-${span}` : ""}.csv`;
  // Each app's file keeps its own order of rows and its own names of hollows.
  const save = () =>
    people
      ? saveCsv(file("people"), [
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
      : saveCsv(file("hollows"), [
          ["Hollow", "Reserved", "Sharpened", CYCLES_LEFT, "Cycle capacity"],
          ...(quiet ? used : hollows).map((item) => [
            quiet ? item.label : hollowLabel(item.id),
            item.reserved,
            item.completed,
            cyclesLeft(item),
            item.cycle_capacity ?? 0,
          ]),
        ]);
  return { ...read, people, hollows, persons, nothing, empty, save };
}

/** By hollow or by person: the count, each hollow's share and the table. */
export function ReportBody({
  data: all,
  quiet = false,
}: {
  data: Dashboard;
  quiet?: boolean;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const report = useReport(all, quiet);
  const { data, people, hollows, persons, nothing, period, month } = report;
  const done = data.stats.completed;
  const worn = numbers(all);
  const most = Math.max(1, ...persons.map((person) => person.completed));
  const link = scopedSearch(search, guild);
  const none =
    period === "month"
      ? ["No sharpenings", `in ${month}`]
      : period === "season"
        ? ["No sharpenings", "this season"]
        : ["No sharpenings", "yet"];
  const periods = [
    { id: "all", name: "All" },
    { id: "month", name: month },
    { id: "season", name: "Season" },
  ];
  const pickPeriod = (next?: string) =>
    void navigate({
      to: ".",
      search: (old) =>
        ({ ...old, period: reportPeriod(next ?? "all") }) as never,
      resetScroll: false,
    });
  // Front Office with nothing to count offers no views of nothing.
  if (quiet && nothing && !period)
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
          views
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
        {quiet ? (
          <SelectField
            label="Period"
            hideLabel
            className="grind-reports__period"
            options={periods.map(({ id, name }) => ({
              value: id,
              label: name,
            }))}
            value={period ?? "all"}
            onValueChange={pickPeriod}
          />
        ) : (
          <SeasonPick
            label="Period"
            all={false}
            seasons={periods}
            season={period ?? "all"}
            onPick={pickPeriod}
          />
        )}
      </div>
      {report.error ? (
        quiet ? (
          <FailedRead
            what="reports"
            error={report.error}
            retry={report.retry}
          />
        ) : (
          <Unread page said="Couldn’t load reports" retry={report.retry} />
        )
      ) : report.pending ? (
        <RowsWaiting said="Loading reports" />
      ) : nothing ? (
        quiet ? (
          <Empty
            action={
              <Link
                className={buttonClass({ variant: "primary" })}
                to="/sessions"
                search={link}
              >
                Sessions
              </Link>
            }
          >
            {none.join(" ")}
          </Empty>
        ) : (
          <StockScene lines={none} art="reports">
            <Link
              className={buttonClass({
                variant: "primary",
                size: "big",
                wide: true,
              })}
              to="/apps/sharpening"
              search={link}
            >
              Go to bench
            </Link>
          </StockScene>
        )
      ) : (
        <>
          <p className="grind-reports__sum" aria-live="polite">
            <b>{done}</b> {done === 1 ? "pair sharpened" : "pairs sharpened"}
          </p>
          {!people ? (
            <Hollows hollows={hollows} />
          ) : quiet && !persons.length ? (
            <Empty>No bookings or sharpenings</Empty>
          ) : (
            <People persons={persons} most={most} worn={worn} quiet={quiet} />
          )}
        </>
      )}
    </div>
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
      <Counts
        label="Usage by hollow"
        by="hollow"
        heads={["Hollow", "Reserved", "Sharpened", CYCLES_LEFT]}
        parts
        rows={hollows.map((item) => ({
          id: item.id,
          face: (
            <span>
              <Ring id={item.id} />
              <Named
                name={cutWords(item.id)}
                also={[
                  [item.reserved, "reserved"],
                  [item.completed, "sharpened"],
                ]}
              />
            </span>
          ),
          counts: [item.reserved, item.completed],
          last: cyclesLeft(item),
          full: item.cycle_capacity ?? 0,
        }))}
      />
    </>
  );
}

type CountRow = {
  id: string;
  face: ReactNode;
  counts: [number, number];
  last: number;
  /** What the bar measures the last count against. */
  full: number;
};

/** One row for each hollow or person. Where it is narrow, two counts go under
 * the name and the last one stands large over its bar. */
function Counts({
  label,
  by,
  heads,
  rows,
  parts,
}: {
  label: string;
  by: "hollow" | "people";
  heads: [string, string, string, string];
  rows: CountRow[];
  /** Says in words what the last count is a part of. */
  parts?: boolean;
}) {
  // As wide as the longest number, so that every bar starts on one line.
  const digits = String(Math.max(...rows.map((row) => row.last))).length;
  return (
    <section aria-label={label} className="grind-reports__counts">
      <table
        className="grind-reports__table"
        data-by={by}
        style={{ ["--digits" as string]: digits }}
      >
        <thead>
          <tr>
            {heads.map((head) => (
              <th key={head} scope="col">
                {head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} data-wear={wearOf(row.id)}>
              <th scope="row">{row.face}</th>
              {row.counts.map((count, i) => (
                <td key={heads[i + 1]} data-none={!count || undefined}>
                  {count}
                </td>
              ))}
              <td data-none={!row.last || undefined}>
                <span>
                  <i
                    aria-hidden="true"
                    data-tape={by === "people" || undefined}
                    style={{
                      ["--part" as string]: row.full ? row.last / row.full : 0,
                    }}
                  />
                  <b>{row.last}</b>
                  {parts && <small> of {row.full}</small>}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** The name, and under it in a narrow row what has no column there. */
function Named({
  name,
  also,
}: {
  name: string;
  also: [count: number, word: string][];
}) {
  const said = also
    .filter(([count]) => count)
    .map(([count, word]) => `${count}\u00a0${word}`)
    .join(", ");
  return (
    <span className="grind-reports__name">
      <b>{name}</b>
      {said && <small> {said}</small>}
    </span>
  );
}

/** The numbers already read with the bookings and the requests. */
const numbers = (data: Dashboard) =>
  new Map([
    ...data.requests.map(
      (r) => [r.user_id, { number: r.number, letter: r.letter }] as const,
    ),
    ...data.sessions
      .flatMap((session) => session.reservations)
      .map(
        (r) =>
          [r.user_id, { number: r.player_number, letter: r.letter }] as const,
      ),
  ]);

function People({
  persons,
  most,
  worn,
  quiet,
}: {
  persons: Dashboard["people"];
  most: number;
  worn: ReturnType<typeof numbers>;
  /** In the Front Office a person opens beside the report. */
  quiet?: boolean;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  return (
    <Counts
      label="Sharpenings by person"
      by="people"
      heads={["Person", "Reserved", "Cancelled", "Sharpened"]}
      rows={persons.map((person) => {
        const { number, letter } = worn.get(person.id) ?? {};
        const face = (
          <>
            <Plate
              number={number}
              name={person.name}
              letter={letter ?? undefined}
              label={
                number ? wornWords(number, letter ?? undefined) : undefined
              }
            />
            <Named
              name={person.name}
              also={[
                [person.reservations, "reserved"],
                [person.cancellations, "cancelled"],
              ]}
            />
          </>
        );
        return {
          id: person.id,
          face: quiet ? (
            <SideLink side={`person/${person.id}`}>{face}</SideLink>
          ) : (
            <Link
              to="/people"
              search={{ ...scopedSearch(search, guild), player: person.id }}
            >
              {face}
            </Link>
          ),
          counts: [person.reservations, person.cancellations],
          last: person.completed,
          full: most,
        };
      })}
    />
  );
}
