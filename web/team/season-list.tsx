import { Link, useSearch } from "@tanstack/react-router";
import { useState } from "react";
import type { LeagueView } from "../../src/team/league/page";
import { FilterBar, ListRow, RowList } from "../list";
import { Badge, Button, Empty, Notice, Panel } from "../ui";
import { scopedSearch, useWorkspace } from "../workspace";

type Entry = LeagueView["seasons"][number];

export function seasonDates(
  first: number | null,
  last: number | null,
  timeZone: string,
) {
  const date = first ?? last;
  if (date === null) return "";
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  return last !== null && last > date
    ? format.formatRange(date * 1000, last * 1000)
    : format.format(date * 1000);
}

/** Running first, then upcoming by start, then ended with the latest first. */
function order(a: Entry, b: Entry) {
  const rank = (row: Entry) =>
    row.status === "running" ? 0 : row.status === "archived" ? 2 : 1;
  return (
    rank(a) - rank(b) ||
    (a.status === "archived"
      ? (b.last ?? 0) - (a.last ?? 0)
      : (a.first ?? Infinity) - (b.first ?? Infinity))
  );
}

export function SeasonLists({
  data,
  full = false,
}: {
  data: LeagueView & { timeZone: string };
  full?: boolean;
}) {
  const { guild, administrator } = useWorkspace();
  const search = useSearch({ strict: false });
  const [filter, setFilter] = useState("");
  const deleted =
    administrator && data.connection.admin ? (data.deletedSeasons ?? []) : [];
  const size = data.seasons.length + deleted.length;
  const query = filter.trim().toLowerCase();
  const meta = (row: Entry) =>
    [row.source, seasonDates(row.first, row.last, data.timeZone)]
      .filter(Boolean)
      .join(" · ");
  const matches = (row: Entry) =>
    !query ||
    [row.id, row.name, meta(row)].join(" ").toLowerCase().includes(query);
  const next = data.newSeason;
  const key = (row: Pick<Entry, "key" | "id">) => row.key ?? row.id;
  const setup = (row: Pick<Entry, "key" | "id">) => (
    <Link
      className="button button--primary"
      to="/league/seasons/$seasonId"
      params={{ seasonId: row.id }}
      search={scopedSearch(search, guild, { season: row.key })}
    >
      Set up season
    </Link>
  );
  const available = data.seasons.filter(matches).sort(order);
  const removed = deleted.filter(matches);
  const rows = (entries: Entry[], recovery = false) => {
    if (!entries.length) return null;
    const title = recovery ? "Deleted seasons" : "Seasons";
    return (
      <Panel title={full && !recovery ? undefined : title}>
        <RowList
          label={title}
          cells={{ badge: !recovery, action: !recovery && !!next, last: true }}
        >
          {entries.map((row) => {
            const found = !recovery && next && key(row) === key(next);
            return (
              <ListRow
                key={key(row)}
                className="list-row--wrap"
                name={row.name}
                meta={meta(row)}
                action={found ? setup(row) : undefined}
                open={
                  !found ? (
                    <Link
                      to="/league/seasons/$seasonId"
                      params={{ seasonId: row.id }}
                      search={scopedSearch(search, guild, { season: row.key })}
                    />
                  ) : undefined
                }
                badge={
                  !recovery && row.status === "archived" ? (
                    <Badge>Ended</Badge>
                  ) : undefined
                }
              />
            );
          })}
        </RowList>
      </Panel>
    );
  };
  if (!full && !size && !next) return null;
  return (
    <div className="stack">
      {full && (size > 0 || filter) && (
        <FilterBar
          search={{
            value: filter,
            onChange: setFilter,
            placeholder: "Find a season",
          }}
        />
      )}
      {next && !data.seasons.some((row) => key(row) === key(next)) && (
        <Notice>
          {next.name} {setup(next)}
        </Notice>
      )}
      {rows(available)}
      {rows(removed, true)}
      {!available.length && !removed.length && !next && !query && (
        <Empty>No seasons yet.</Empty>
      )}
      {!available.length && !removed.length && query && (
        <Empty
          action={<Button onClick={() => setFilter("")}>Clear search</Button>}
        >
          No matching seasons.
        </Empty>
      )}
    </div>
  );
}
