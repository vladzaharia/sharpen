import { useQuery } from "@tanstack/react-query";
import { Link, useParams, useSearch } from "@tanstack/react-router";
import { ChevronRight, ScanLine } from "lucide-react";
import { useState } from "react";
import { HOLLOW_CATALOG } from "../src/hollows";
import {
  type EventRoster,
  embedded,
  get,
  profileQuery,
  workspaceKey,
} from "./client";
import { QueryContent } from "./dashboard";
import { JerseyNumber, PlayerWorkSheet } from "./player";
import {
  Avatar,
  Badge,
  Button,
  Empty,
  Failure,
  HollowValue,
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
  const query = useQuery({
    queryKey: [...workspaceKey(guild), "event-roster", eventId],
    queryFn: ({ signal }) =>
      get<EventRoster>("/api/event-roster", {
        guild,
        values: { event: eventId },
        signal,
      }),
  });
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
  const [player, setPlayer] = useState<string>();
  const [receipt, setReceipt] = useState("");
  const profile = useQuery({
    ...profileQuery(guild, player),
    enabled: Boolean(player),
  });
  const done = event.reservations.filter((r) => r.completed_at).length;
  const scanButton = (
    <>
      <ScanLine size={18} aria-hidden /> Scan
    </>
  );
  return (
    <>
      <PageHeading title={event.description}>
        {event.status === "scheduled" &&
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
              {done} / {event.reservations.length} complete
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
        {!event.reservations.length && <Empty>No reservations.</Empty>}
        <div className="record-list">
          {event.reservations.map((r) => (
            <button
              type="button"
              className="record record--link"
              key={r.user_id}
              onClick={() => {
                setReceipt("");
                setPlayer(r.user_id);
              }}
            >
              <Avatar
                name={r.name}
                size={40}
                src={
                  r.avatar ? `/avatars/${r.user_id}/${r.avatar}.png` : undefined
                }
              />
              <span className="record-label">
                <strong>
                  {r.number && <JerseyNumber number={r.number} />} {r.name}
                </strong>
                <HollowValue id={r.hollow_id} catalog={HOLLOW_CATALOG} />
                {expanded && (
                  <span>
                    Slot {r.slot + 1} ·{" "}
                    {when(
                      event.startsAt + r.slot * (event.slotMinutes ?? 5) * 60,
                      event.timeZone,
                    )}{" "}
                    · 2 skates
                  </span>
                )}
              </span>
              <Badge
                tone={
                  r.completed_at
                    ? "success"
                    : r.hollow_change
                      ? "warning"
                      : "neutral"
                }
              >
                {r.completed_at
                  ? r.outcome === "not-sharpened"
                    ? "Not sharpened"
                    : "Complete"
                  : r.hollow_change
                    ? "10 passes"
                    : "Reserved"}
              </Badge>
              <ChevronRight size={17} aria-hidden />
            </button>
          ))}
        </div>
      </Panel>
      {player &&
        (profile.data ? (
          <PlayerWorkSheet
            key={player}
            context={profile.data}
            target={{ kind: "event", id: event.id }}
            eventName={event.description}
            onClose={() => setPlayer(undefined)}
            onSaved={(msg) => {
              setReceipt(msg);
              setPlayer(undefined);
            }}
          />
        ) : (
          <Sheet title="Reservation" onClose={() => setPlayer(undefined)}>
            {profile.error ? (
              <Failure
                error={profile.error}
                retry={() => void profile.refetch()}
              />
            ) : (
              <Pending />
            )}
          </Sheet>
        ))}
    </>
  );
}
