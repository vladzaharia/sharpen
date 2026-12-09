import { useQuery } from "@tanstack/react-query";
import {
  Link,
  useNavigate,
  useParams,
  useSearch,
} from "@tanstack/react-router";
import { ScanLine } from "lucide-react";
import { useState } from "react";
import { type EventRoster, embedded, profileQuery } from "./client";
import { QueryContent } from "./dashboard";
import { ReservationRows, useEventRoster } from "./event-reservations";
import { PlayerWorkSheet } from "./player";
import {
  Badge,
  Button,
  Failure,
  Notice,
  PageHeading,
  Panel,
  Pending,
  Sheet,
  when,
} from "./ui";
import { ExternalLink, scopedSearch, useWorkspace } from "./workspace";

export function EventView() {
  const { eventId } = useParams({ from: "/events/$eventId" });
  const { guild } = useWorkspace();
  const query = useEventRoster(guild, eventId);
  return (
    <QueryContent query={query}>
      {(event) => <Roster key={event.id} event={event} />}
    </QueryContent>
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
  const [receipt, setReceipt] = useState("");
  const profile = useQuery({
    ...profileQuery(guild, player),
    enabled: Boolean(player) && event.status !== "cancelled",
    staleTime: 0,
  });
  const confirmed = profile.data?.profile.reservations.some(
    (r) => r.session_id === event.id && !r.cancelled,
  );
  const done =
    event.reservations.filter((r) => r.completed_at).length +
    event.walkups.length;
  const scanButton = (
    <>
      <ScanLine size={18} aria-hidden /> Scan
    </>
  );
  return (
    <>
      <PageHeading title={event.description}>
        {event.workOpen &&
          (embedded ? (
            <ExternalLink
              className="button button--primary"
              href={`https://sharpen.vlad.gg/scan?guild=${guild}&event=${event.id}`}
            >
              {scanButton}
            </ExternalLink>
          ) : (
            <Link
              className="button button--primary"
              to="/scan"
              search={scopedSearch(search, guild, { event: event.id })}
            >
              {scanButton}
            </Link>
          ))}
        <Link
          className="button button--quiet"
          to="/sessions"
          search={scopedSearch(search, guild, { session: event.id })}
        >
          Sessions
        </Link>
      </PageHeading>
      <Panel
        title="Reservations"
        actions={
          <div className="actions">
            {" "}
            <Badge>
              {done} / {event.reservations.length + event.walkups.length}{" "}
              complete
            </Badge>
            {event.reservations.length > 0 && (
              <Button
                variant="quiet"
                aria-pressed={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? "Compact rows" : "Expand rows"}
              </Button>
            )}
          </div>
        }
      >
        <div className="actions muted">
          {when(event.startsAt, event.timeZone)}
          {event.status !== "scheduled" && (
            <Badge>
              {event.status === "complete" ? "Complete" : "Cancelled"}
            </Badge>
          )}
        </div>
        {receipt && <Notice tone="success">{receipt}</Notice>}
        <ReservationRows
          event={event}
          expanded={expanded}
          onSelect={(id) => {
            setReceipt("");
            selectPlayer(id);
          }}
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
              setReceipt(msg);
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
