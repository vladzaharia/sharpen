import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { CalendarDays, RotateCw, Settings } from "lucide-react";
import { Children, type ReactNode } from "react";
import { Metric } from "../packages/ui/src";
import { counted, MODULE_NAMES, SESSION_POSTS } from "../src/copy";
import { moduleOn } from "../src/core/module-registry";
import { officeAccess, officeAttention } from "../src/core/office";
import { zoneLabel } from "../src/zones";
import { type OfficeHome, officeHomeQuery, syncHistoryQuery } from "./client";
import { QueryFailure } from "./dashboard";
import { ListRow, RowList } from "./list";
import { syncOverview } from "./office-home";
import {
  OverviewStyles,
  priority,
  SyncList,
  type SyncSummary,
} from "./office-sync";
import { accessRefused } from "./query-client";
import { Badge, Button, Failure, PageHeading, Pending } from "./ui";
import { scopedSearch, useWorkspace } from "./workspace";

function Entries({
  title,
  children,
  tour,
}: {
  title: string;
  children: ReactNode;
  tour?: string;
}) {
  if (!Children.toArray(children).length) return null;
  return (
    <section className="office-group" data-tour={tour}>
      <h2>{title}</h2>
      <RowList label={title} cells={{ last: true }}>
        {children}
      </RowList>
    </section>
  );
}

function Entry({
  name,
  fact,
  open,
}: {
  name: string;
  fact?: ReactNode;
  open: React.ComponentProps<typeof ListRow>["open"];
}) {
  return (
    <ListRow
      className="list-row--wrap"
      name={
        <span className="office-entry">
          {name}
          {fact != null && <span>{fact}</span>}
        </span>
      }
      open={open}
    />
  );
}

function Recent({
  summary,
  zone,
  fallback,
}: {
  summary?: SyncSummary;
  zone: string;
  fallback: ReactNode;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const rows = summary?.sources.toSorted(priority).slice(0, 5);
  return (
    <section className="office-group" data-tour="office-syncs">
      <header className="panel-heading">
        <h2>Recent syncs</h2>
        <Link
          className="button button--quiet"
          to="/sync-history"
          search={scopedSearch(search, guild)}
        >
          View history
        </Link>
      </header>
      {fallback ??
        (rows?.length ? (
          <SyncList rows={rows} zone={zone} compact />
        ) : (
          <p className="empty">No sync history.</p>
        ))}
    </section>
  );
}

export function HomeSummary({
  data,
  syncs,
  historyFallback,
  retry,
  fetching,
}: {
  data: OfficeHome;
  syncs?: SyncSummary;
  historyFallback?: ReactNode;
  retry: () => void;
  fetching: boolean;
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
  const reports = (by: "hollow" | "people") => ({
    ...link,
    view: "reports",
    by,
  });
  const section = (name: string, part?: string) => (
    <Link
      to="/settings/$section"
      params={{ section: name }}
      search={{ ...link, part }}
    />
  );
  const failed =
    syncs && !syncs.unavailable && syncs.sources.some((row) => row.latest)
      ? syncs.failed
      : undefined;
  const due = officeAttention({
    server: server && { ...server, teams },
    sharpening: work,
  });
  const served = work && counted(work.served, "person served", "people served");
  const showRoles = server && !work;
  const showChannels = showRoles && registered == null;
  return (
    <>
      <section
        className="office-totals"
        aria-label={scope.server?.name ?? "Totals"}
        data-tour="office-totals"
      >
        {server && (
          <Link to="/settings" search={link}>
            <Metric
              value={server.modulesOn}
              label={server.modulesOn === 1 ? "Module on" : "Modules on"}
            />
          </Link>
        )}
        {registered != null && (
          <Link to="/profiles" search={{ ...link, registered: "1" }}>
            <Metric
              value={registered}
              label={
                registered === 1 ? "Registered profile" : "Registered profiles"
              }
            />
          </Link>
        )}
        {work && (
          <Link to="/sessions" search={reports("hollow")}>
            <Metric
              value={work.completed}
              label={work.completed === 1 ? "Sharpening" : "Sharpenings"}
            />
          </Link>
        )}
        {!server && work && (
          <Link to="/sessions" search={reports("people")}>
            <Metric
              value={work.served}
              label={work.served === 1 ? "Person served" : "People served"}
            />
          </Link>
        )}
        {showRoles && (
          <Link
            to="/settings/$section"
            params={{ section: "roles" }}
            search={link}
          >
            <Metric
              value={server.roles}
              label={server.roles === 1 ? "Role" : "Roles"}
            />
          </Link>
        )}
        {showChannels && (
          <Link
            to="/settings/$section"
            params={{ section: "channels" }}
            search={link}
          >
            <Metric
              value={server.channels}
              label={server.channels === 1 ? "Channel" : "Channels"}
            />
          </Link>
        )}
        {server && failed != null && (
          <Link to="/sync-history" search={{ ...link, status: "failed" }}>
            <Metric
              value={failed}
              label={failed === 1 ? "Failed sync" : "Failed syncs"}
            />
          </Link>
        )}
      </section>
      <div className="office-summary">
        <div>
          <Entries title="Needs attention" tour="office-attention">
            {server?.unavailable.map((id) => (
              <Entry
                key={id}
                name={MODULE_NAMES[id]}
                fact={<Badge tone="warning">Unavailable</Badge>}
                open={<Link to="/settings" search={link} />}
              />
            ))}
            {!!due.held && (
              <Entry
                name={counted(due.held, "league change")}
                open={
                  <Link to="/league" search={{ ...link, part: "review" }} />
                }
              />
            )}
            {!!due.requests && (
              <Entry
                name={counted(due.requests, "hollow request")}
                open={<Link to="/requests" search={link} />}
              />
            )}
            {!!due.failedPanels && (
              <Entry
                name={SESSION_POSTS}
                fact={
                  <Badge tone="error">
                    {counted(due.failedPanels, "post failed", "posts failed")}
                  </Badge>
                }
                open={section("sharpening", "posts")}
              />
            )}
            {!!due.lowRings && (
              <Entry
                name="Hollows"
                fact={
                  <Badge tone="warning">
                    {counted(due.lowRings, "low ring")}
                  </Badge>
                }
                open={<Link to="/hollows" search={link} />}
              />
            )}
          </Entries>
          {work?.lowRings === null && (
            <Failure
              error={new Error("Couldn’t check ring life.")}
              action={
                <Button disabled={fetching} onClick={retry}>
                  <RotateCw size={16} aria-hidden /> Try again
                </Button>
              }
            />
          )}
          {server && server.modulesOn > 0 && (
            <Entries title="Enabled modules" tour="office-modules">
              {teams && (
                <Entry
                  name={MODULE_NAMES.team}
                  fact={counted(teams.count, "team")}
                  open={<Link to="/teams" search={link} />}
                />
              )}
              {moduleOn(scope, "sharpening") &&
                !server.unavailable.includes("sharpening") && (
                  <Entry
                    name={MODULE_NAMES.sharpening}
                    fact={served ?? "Booking"}
                    open={
                      work ? (
                        <Link to="/sessions" search={reports("people")} />
                      ) : (
                        section("sharpening", "booking")
                      )
                    }
                  />
                )}
              {ice && (
                <Entry
                  name={MODULE_NAMES["stick-puck"]}
                  fact={
                    ice.rinks === null
                      ? "Choose area"
                      : counted(ice.rinks, "rink")
                  }
                  open={section("ice-times", "rinks")}
                />
              )}
            </Entries>
          )}
        </div>
        <div>
          {server ? (
            <>
              <Entries title="Server settings" tour="office-server-settings">
                <Entry
                  name="Roles"
                  fact={showRoles ? null : server.roles}
                  open={section("roles")}
                />
                <Entry
                  name="Channels"
                  fact={showChannels ? null : server.channels}
                  open={section("channels")}
                />
                <Entry
                  name="Time zone"
                  fact={zoneLabel(data.timeZone)}
                  open={section("time")}
                />
              </Entries>
              <Recent
                summary={syncs}
                zone={data.timeZone}
                fallback={historyFallback}
              />
            </>
          ) : (
            work && (
              <Entries title="Tools" tour="office-tools">
                {!work.lowRings && (
                  <Entry
                    name="Hollows"
                    open={<Link to="/hollows" search={link} />}
                  />
                )}
                <Entry
                  name="People"
                  open={<Link to="/profiles" search={link} />}
                />
                {!work.requests && (
                  <Entry
                    name="Requests"
                    open={<Link to="/requests" search={link} />}
                  />
                )}
                <Entry
                  name="Reports"
                  open={<Link to="/sessions" search={reports("hollow")} />}
                />
                <Entry
                  name="Labels"
                  open={<Link to="/labels" search={link} />}
                />
              </Entries>
            )
          )}
        </div>
      </div>
    </>
  );
}

export function Overview() {
  const scope = useWorkspace();
  const search = useSearch({ strict: false });
  const access = officeAccess(scope);
  const home = useQuery(officeHomeQuery(scope));
  const history = useQuery(syncHistoryQuery(scope));
  const link = scopedSearch(search, scope.guild);
  if (!access.home) return <PageHeading title="Staff access required" />;
  const choose =
    scope.administrator && home.isSuccess && home.data.server?.modulesOn === 0;
  const denied =
    access.server && history.isError && accessRefused(history.error);
  const retryHome = () => void home.refetch();
  const historyError = history.isError ? (
    <QueryFailure error={history.error} retry={() => void history.refetch()} />
  ) : null;
  return (
    <div className="app-content office-overview">
      <OverviewStyles />
      <PageHeading
        title={access.server ? "Server overview" : MODULE_NAMES.sharpening}
      >
        {access.server ? (
          <Link
            className="button button--primary"
            data-tour="office-settings"
            to="/settings"
            search={link}
          >
            <Settings size={17} aria-hidden />{" "}
            {choose ? "Choose modules" : "Settings"}
          </Link>
        ) : (
          <Link
            className="button button--primary"
            data-tour="office-sessions"
            to="/sessions"
            search={link}
          >
            <CalendarDays size={17} aria-hidden /> Sessions
          </Link>
        )}
      </PageHeading>
      {home.isError ? (
        <QueryFailure error={home.error} retry={retryHome} />
      ) : denied ? (
        historyError
      ) : home.isPending ? (
        <Pending page />
      ) : (
        <HomeSummary
          data={home.data}
          syncs={
            access.server && history.isSuccess
              ? syncOverview(history.data)
              : undefined
          }
          historyFallback={history.isPending ? <Pending /> : historyError}
          retry={retryHome}
          fetching={home.isFetching}
        />
      )}
    </div>
  );
}
