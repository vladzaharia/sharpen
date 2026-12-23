import { Link, useSearch } from "@tanstack/react-router";
import type { ComponentProps, ReactNode } from "react";
import { Group } from "../../../packages/ui/src";
import { counted, MODULE_NAMES } from "../../../src/copy";
import { moduleOn } from "../../../src/core/module-registry";
import { officeAccess } from "../../../src/core/office";
import { zoneLabel } from "../../../src/zones";
import type { OfficeHome } from "../../client";
import { ListRow, RowList } from "../../list";
import {
  OverviewStyles,
  priority,
  SyncList,
  type SyncSummary,
} from "../../office-sync";
import { scopedSearch, useWorkspace } from "../../workspace";

type Row = {
  name: string;
  value?: ReactNode;
  open: ComponentProps<typeof ListRow>["open"];
};

function Rows({
  name,
  rows,
  action,
}: {
  name: string;
  rows: (Row | false | undefined)[];
  action?: ReactNode;
}) {
  const shown = rows.filter((row): row is Row => !!row);
  if (!shown.length) return null;
  return (
    <Group name={name} action={action}>
      <RowList label={name} cells={{ fact: true, last: true }}>
        {shown.map((row) => (
          <ListRow
            key={row.name}
            name={row.name}
            fact={row.value}
            open={row.open}
          />
        ))}
      </RowList>
    </Group>
  );
}

/** What the server holds, below the week: numbers, settings, tools and the last syncs. */
export function Quiet({
  data,
  syncs,
  history,
  reading,
}: {
  data: OfficeHome;
  syncs?: SyncSummary;
  /** Stands in place of the syncs when they could not be read. */
  history?: ReactNode;
  reading: boolean;
}) {
  const scope = useWorkspace();
  const access = officeAccess(scope);
  const search = useSearch({ strict: false });
  const link = scopedSearch(search, scope.guild);
  const server = access.server ? data.server : undefined;
  const teams = access.teams ? server?.teams : undefined;
  const ice = access.ice ? server?.ice : undefined;
  const work = access.sharpening ? data.sharpening : undefined;
  const registered = access.people ? data.registered : undefined;
  const section = (name: string, part?: string) => (
    <Link
      to="/settings/$section"
      params={{ section: name }}
      search={{ ...link, part }}
    />
  );
  const reports = (by: "hollow" | "people") => (
    <Link to="/sessions" search={{ ...link, view: "reports", by }} />
  );
  const failed =
    server &&
    syncs &&
    !syncs.unavailable &&
    syncs.sources.some((row) => row.latest)
      ? syncs.failed
      : 0;
  return (
    <div className="office-week__quiet">
      <Rows
        name="Totals"
        rows={[
          registered != null && {
            name: "Registered profiles",
            value: registered,
            open: <Link to="/profiles" search={{ ...link, registered: "1" }} />,
          },
          !!teams?.count && {
            name: "Teams",
            value: teams.count,
            open: <Link to="/teams" search={link} />,
          },
          work && {
            name: "Sharpenings",
            value: work.completed,
            open: reports("hollow"),
          },
          work && {
            name: "People served",
            value: work.served,
            open: reports("people"),
          },
          failed > 0 && {
            name: "Failed syncs",
            value: failed,
            open: (
              <Link to="/sync-history" search={{ ...link, status: "failed" }} />
            ),
          },
        ]}
      />
      {server ? (
        <Rows
          name="Settings"
          rows={[
            {
              name: "Modules",
              value: counted(server.modulesOn, "on", "on"),
              open: <Link to="/settings" search={link} />,
            },
            {
              name: "Roles",
              value: server.roles,
              open: section("roles"),
            },
            {
              name: "Channels",
              value: server.channels,
              open: section("channels"),
            },
            {
              name: "Time zone",
              value: zoneLabel(data.timeZone),
              open: section("time"),
            },
            moduleOn(scope, "sharpening") &&
              !server.unavailable.includes("sharpening") && {
                name: "Booking",
                open: section("sharpening", "booking"),
              },
            ice && {
              name: MODULE_NAMES["stick-puck"],
              value:
                ice.rinks === null ? "Choose area" : counted(ice.rinks, "rink"),
              open: section("ice-times", "rinks"),
            },
          ]}
        />
      ) : (
        <Rows
          name="Tools"
          rows={[
            work && {
              name: "Hollows",
              open: <Link to="/hollows" search={link} />,
            },
            work && {
              name: "People",
              open: <Link to="/profiles" search={link} />,
            },
            work && {
              name: "Requests",
              open: <Link to="/requests" search={link} />,
            },
            work && { name: "Reports", open: reports("hollow") },
            work && {
              name: "Labels",
              open: <Link to="/labels" search={link} />,
            },
          ]}
        />
      )}
      {server && (
        <Group
          className="office-week__quiet-syncs"
          name="Recent syncs"
          action={
            <Link
              className="button button--secondary"
              to="/sync-history"
              search={link}
            >
              View history
            </Link>
          }
        >
          <OverviewStyles />
          {history ??
            (syncs?.sources.length ? (
              <SyncList
                rows={syncs.sources.toSorted(priority).slice(0, 5)}
                zone={data.timeZone}
                compact
              />
            ) : (
              <p className="office-week__quiet-none" role="status">
                {reading ? "Loading" : "No sync history"}
              </p>
            ))}
        </Group>
      )}
    </div>
  );
}
