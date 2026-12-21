import { useQuery } from "@tanstack/react-query";
import { Link, useRouter, useSearch } from "@tanstack/react-router";
import { RotateCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { officeAccess } from "../src/core/office";
import type { SyncSource } from "../src/sync-history";
import { PageSheet } from "./apps/page-actions";
import { profileQuery, syncHistoryQuery } from "./client";
import { QueryFailure } from "./dashboard";
import { FilterBar, ListRow, RowList } from "./list";
import { syncOverview } from "./office-home";
import { OverviewStyles, priority, SyncList, SyncOutcome } from "./office-sync";
import { Button, Empty, PageHeading, Pending, when } from "./ui";
import { scopedSearch, useWorkspace } from "./workspace";

function Attempts({ source, zone }: { source: SyncSource; zone?: string }) {
  if (source.unavailable) return <Empty>History unavailable.</Empty>;
  if (!source.attempts.length) return <Empty>No sync yet.</Empty>;
  return (
    <RowList label="Attempts" cells={{}}>
      {source.attempts.map(({ id, outcome, at, retryAt, reason }) => (
        <ListRow
          key={id}
          className="list-row--wrap"
          name={
            <span className="office-entry">
              {when(at / 1000, zone)} <SyncOutcome status={outcome} />
            </span>
          }
          meta={
            (reason || retryAt != null) && (
              <>
                {reason && <span>{reason}</span>}
                {retryAt != null && (
                  <span>Next attempt {when(retryAt / 1000, zone)}</span>
                )}
              </>
            )
          }
        />
      ))}
    </RowList>
  );
}

function History({ history }: { history: SyncSource[] }) {
  const scope = useWorkspace();
  const search = useSearch({ strict: false });
  const router = useRouter();
  const viewer = useQuery({ ...profileQuery(scope.guild), enabled: false });
  const zone = viewer.data?.timeZone;
  const [wide, setWide] = useState<boolean>();
  const measure = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const resize = () =>
      setWide(
        getComputedStyle(node).getPropertyValue("--detail").trim() === "inline",
      );
    const observer = new ResizeObserver(resize);
    observer.observe(node);
    observer.observe(node.firstElementChild as Element);
    resize();
    return () => observer.disconnect();
  }, []);
  const summary = syncOverview(history);
  const found = summary.sources.find((row) => row.id === search.source);
  const failed =
    search.status === "failed" &&
    (!search.source || found?.status === "Failed");
  const rows = summary.sources
    .filter((row) => !failed || row.status === "Failed")
    .sort(priority);
  const id = found?.id ?? (wide ? rows[0]?.id : undefined);
  const selected = history.find((row) => row.id === id);
  const link = scopedSearch(search, scope.guild);
  function filter(failures: boolean, replace = false) {
    void router.navigate({
      to: "/sync-history",
      search: { ...link, status: failures ? "failed" : undefined },
      replace,
      resetScroll: false,
    });
  }

  // Retire a missing source, even if it returns on a later poll.
  useEffect(() => {
    if (search.source && !found)
      void router.navigate({
        to: "/sync-history",
        search: scopedSearch(search, scope.guild),
        replace: true,
        resetScroll: false,
      });
  }, [search, found, router, scope.guild]);

  function close() {
    // Back returns to the exact list position. A cold deep link or a source
    // opened from Home has no list entry beneath it.
    if (router.history.location.state.syncList) router.history.back();
    else filter(failed, true);
  }

  const title = selected ? `${selected.name} · ${selected.task}` : "";
  const members = selected?.id === "members" &&
    officeAccess(scope).sharpening && (
      <Link className="button" to="/profiles" search={link}>
        People
      </Link>
    );
  return (
    <div className="office-sync-layout" ref={measure}>
      <section className="office-group">
        <FilterBar
          tour="office-sync-filter"
          segment={{
            label: "Latest attempt",
            value: failed ? "failed" : "all",
            onChange: (value) => filter(value === "failed"),
            options: [
              { value: "all", label: "All" },
              { value: "failed", label: "Failed" },
            ],
          }}
        />
        {rows.length ? (
          <SyncList
            rows={rows}
            zone={zone}
            selected={id}
            failed={failed}
            wide={wide}
          />
        ) : (
          <Empty>{failed ? "No recorded failures." : "No sync history."}</Empty>
        )}
      </section>
      {selected &&
        wide !== undefined &&
        (wide ? (
          <section
            className="office-group office-attempts"
            data-tour="office-attempts"
          >
            <header className="panel-heading">
              <h2>{title}</h2>
              {members}
            </header>
            <Attempts source={selected} zone={zone} />
          </section>
        ) : (
          <PageSheet
            title={title}
            onClose={close}
            className="office-attempts"
            footer={members}
          >
            <Attempts source={selected} zone={zone} />
          </PageSheet>
        ))}
    </div>
  );
}

export function SyncHistory() {
  const scope = useWorkspace();
  const query = useQuery(syncHistoryQuery(scope));
  if (!officeAccess(scope).server)
    return <PageHeading title="Manager access required" />;
  return (
    <div className="office-history">
      <OverviewStyles />
      <PageHeading title="Sync history">
        <Button
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          <RotateCw size={16} aria-hidden /> Refresh
        </Button>
      </PageHeading>
      {query.isError ? (
        <QueryFailure error={query.error} retry={() => void query.refetch()} />
      ) : query.isPending ? (
        <Pending page />
      ) : (
        <History history={query.data} />
      )}
    </div>
  );
}
