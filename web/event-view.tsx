import { useQuery } from "@tanstack/react-query";
import {
  Link,
  useNavigate,
  useParams,
  useSearch,
} from "@tanstack/react-router";
import { ScanLine } from "lucide-react";
import { useState } from "react";
import { OFFERS_LIVE } from "../src/core/offers";
import { ApiError, type EventRoster, embedded, profileQuery } from "./client";
import { ReservationRows, useEventRoster } from "./event-reservations";
import { appHref } from "./hosts";
import { PageActions } from "./list";
import { PlayerWorkSheet } from "./player";
import { RowMenuItem } from "./row-menu";
import {
  Badge,
  Button,
  Failure,
  Notice,
  PageHeading,
  Panel,
  Pending,
  Sheet,
  StatusBadge,
  toast,
  when,
} from "./ui";
import { ExternalLink, scopedSearch, useWorkspace } from "./workspace";

export function EventView() {
  const { eventId } = useParams({ from: "/events/$eventId" });
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const query = useEventRoster(guild, eventId);
  if (query.data) return <Roster key={query.data.id} event={query.data} />;
  if (query.isPending) return <Pending page />;
  const missing = query.error instanceof ApiError && query.error.status === 404;
  return (
    <>
      <PageHeading title="Event" />
      <Failure
        error={query.error as Error}
        retry={() => void query.refetch()}
        action={
          missing ? (
            <Link
              className="button"
              to="/sessions"
              search={scopedSearch(search, guild)}
            >
              Sessions
            </Link>
          ) : undefined
        }
      />
    </>
  );
}

function Roster({ event }: { event: EventRoster }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const [expanded, setExpanded] = useState(false);
  const navigate = useNavigate();
  const selected = event.reservations.find(
    (r) => r.user_id === search.reservation,
  );
  const player = selected?.user_id;
  function selectPlayer(id?: string) {
    void navigate({
      to: "/events/$eventId",
      params: { eventId: event.id },
      search: scopedSearch(search, guild, { reservation: id }),
      replace: true,
      resetScroll: false,
    });
  }
  const profile = useQuery({
    ...profileQuery(guild, player),
    enabled: Boolean(player) && event.status !== "cancelled",
    staleTime: 0,
  });
  const confirmed = profile.data?.profile.reservations.some(
    (r) => r.session_id === event.id && !r.cancelled,
  );
  const done =
    event.reservations.filter(
      (r) => r.completed_at && r.outcome !== "not-sharpened",
    ).length + event.walkups.length;
  const total = event.reservations.length + event.walkups.length;
  const scanButton = (
    <>
      <ScanLine size={18} aria-hidden /> Scan
    </>
  );
  return (
    <>
      <PageHeading title={event.description}>
        <PageActions
          primary={
            event.workOpen ? (
              embedded ? (
                <ExternalLink
                  className="button button--primary"
                  href={appHref(
                    `/apps/sharpening?guild=${guild}&event=${event.id}`,
                  )}
                >
                  {scanButton}
                </ExternalLink>
              ) : (
                <Link
                  className="button button--primary"
                  to="/apps/sharpening"
                  search={scopedSearch(search, guild, { event: event.id })}
                >
                  {scanButton}
                </Link>
              )
            ) : undefined
          }
        >
          <RowMenuItem
            render={
              <Link
                to="/sessions"
                search={scopedSearch(search, guild, { session: event.id })}
              />
            }
          >
            Sessions
          </RowMenuItem>
        </PageActions>
      </PageHeading>
      <Panel
        title="Reservations"
        actions={
          total > 0 && (
            <div className="actions roster-actions">
              <Badge>
                {done}/{total} sharpened
              </Badge>
              {event.reservations.length > 1 && (
                <Button
                  variant="quiet"
                  className="roster-toggle"
                  aria-pressed={expanded}
                  onClick={() => setExpanded(!expanded)}
                >
                  Details
                </Button>
              )}
            </div>
          )
        }
      >
        <div className="actions muted event-when">
          {when(event.startsAt, event.timeZone)}
          {OFFERS_LIVE && event.offers.sent > 0 && (
            <span>
              Offers: {event.offers.sent} sent, {event.offers.reserved}{" "}
              reserved, {event.offers.open} open
            </span>
          )}
          {event.status === "cancelled" && <StatusBadge status="cancelled" />}
        </div>
        <ReservationRows
          event={event}
          expanded={expanded}
          onSelect={selectPlayer}
        />
      </Panel>
      {player &&
        (profile.data && confirmed && event.status !== "cancelled" ? (
          <PlayerWorkSheet
            key={player}
            context={profile.data}
            target={{ kind: "event", id: event.id }}
            eventName={event.description}
            onClose={() => selectPlayer()}
            onSaved={(msg) => {
              toast(msg);
              selectPlayer();
            }}
          />
        ) : (
          <Sheet
            title={selected?.name || "Reservation"}
            onClose={() => selectPlayer()}
          >
            {event.status === "cancelled" ? (
              <Notice>Session cancelled.</Notice>
            ) : profile.error ? (
              <Failure
                error={profile.error}
                retry={() => void profile.refetch()}
              />
            ) : profile.data && !profile.isFetching ? (
              <Notice>This reservation is no longer available.</Notice>
            ) : (
              <Pending />
            )}
          </Sheet>
        ))}
    </>
  );
}
