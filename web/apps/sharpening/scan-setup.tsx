import { useQuery } from "@tanstack/react-query";
import {
  Link,
  useLocation,
  useNavigate,
  useSearch,
} from "@tanstack/react-router";
import {
  CalendarDays,
  Camera,
  ScanLine,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { useState } from "react";
import { APP_NAMES, appMarkPath } from "../../../src/core/app-names";
import {
  ApiError,
  embedded,
  get,
  rememberServer,
  type Server,
  type SharpeningEvents,
  workspaceKey,
} from "../../client";
import { QueryContent } from "../../dashboard";
import { ReservationRows, useEventRoster } from "../../event-reservations";
import { appHref } from "../../hosts";
import { useSessionClock } from "../../session-clock";
import { WorkChoice, type WorkTarget } from "../../sharpening";
import {
  Button,
  Failure,
  Field,
  Form,
  formData,
  Notice,
  Options,
  Pending,
  Sheet,
  when,
} from "../../ui";
import {
  ExternalLink,
  scopedSearch,
  signInUrl,
  useWorkspace,
} from "../../workspace";
import { rememberRun, runKey, storedRun } from "../run";
import { AppShell } from "../shell";
import { type EntryMode, type Run, ScannerExperience } from "./scanner";

function acceptRun(
  events: SharpeningEvents["events"],
): (saved: unknown) => WorkTarget | undefined {
  return (saved) => {
    const target = saved as { kind?: string; id?: string } | undefined;
    if (target?.kind === "adhoc") return { kind: "adhoc" };
    const event = events.find(
      (item) => item.id === target?.id && item.endsAt > Date.now() / 1000,
    );
    if (event) return { kind: "event", id: event.id };
  };
}

export function Scanner() {
  const { guild, servers = [] } = useWorkspace();
  const search = useSearch({ strict: false });
  const { pathname, searchStr } = useLocation();
  const code = /^\/s\/([0-9A-HJKMNP-TV-Z]{12})$/i.exec(pathname)?.[1];
  const events = useQuery({
    queryKey: [...workspaceKey(guild), "sharpening-events"],
    queryFn: ({ signal }) =>
      get<SharpeningEvents>("/api/sharpening-events", { guild, signal }),
    enabled: !embedded,
    refetchOnMount: "always",
  });
  if (embedded || !events.data)
    return (
      <AppShell
        app="sharpening"
        title={APP_NAMES.sharpening}
        label={APP_NAMES.sharpening}
        brand
      >
        <div className="scan-state">
          {embedded ? (
            <ExternalLink
              className="button button--primary"
              href={appHref(
                `/apps/sharpening?guild=${guild}${search.event ? `&event=${encodeURIComponent(search.event)}` : ""}`,
              )}
            >
              Open scanner in browser
            </ExternalLink>
          ) : events.error ? (
            events.error instanceof ApiError && events.error.status === 401 ? (
              <Failure
                error={events.error}
                action={
                  <a
                    className="button button--primary"
                    href={signInUrl(`${pathname}${searchStr}`)}
                  >
                    Sign in
                  </a>
                }
              />
            ) : (
              <Failure
                error={
                  events.error instanceof ApiError && events.error.status >= 500
                    ? new Error("Sharpen is unavailable")
                    : events.error
                }
                retry={() => void events.refetch()}
              />
            )
          ) : (
            <Pending />
          )}
        </div>
      </AppShell>
    );
  return (
    <RunSetup
      key={[guild, code, search.event, events.data.operatorId].join(":")}
      guild={guild}
      servers={servers}
      data={events.data}
      directCode={code}
      presetEvent={search.event}
    />
  );
}

function RunSetup({
  guild,
  servers,
  data,
  directCode,
  presetEvent,
}: {
  guild: string;
  servers: Server[];
  data: SharpeningEvents;
  directCode?: string;
  presetEvent?: string;
}) {
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const now = useSessionClock(data.events);
  const upcoming = data.events.filter((item) => item.endsAt > now);
  const options = upcoming.map((e) => ({
    id: e.id,
    name: `${e.description} · ${when(e.startsAt, data.timeZone)}`,
  }));
  const storeKey = runKey("sharpening", data.operatorId, guild);
  const [run, setRun] = useState<Run | undefined>(() => {
    const target = directCode
      ? storedRun(storeKey, acceptRun(data.events), data.timeZone)
      : undefined;
    return target ? { target, entry: "label" } : undefined;
  });
  const [choice, setChoice] = useState<WorkTarget | undefined>(() => {
    const preset = upcoming.find((e) => e.id === presetEvent);
    return preset ? { kind: "event", id: preset.id } : undefined;
  });
  const target = run?.target;
  const activeEvent =
    target?.kind === "event"
      ? upcoming.find((e) => e.id === target.id)
      : undefined;
  const valid =
    choice?.kind === "adhoc" ||
    (choice?.kind === "event" && upcoming.some((e) => e.id === choice.id));
  function exit() {
    rememberRun(storeKey);
    void navigate({
      to: directCode ? "/apps/sharpening" : "/dashboard",
      search: scopedSearch(search, guild),
    });
  }
  function start(entry: EntryMode) {
    if (!choice || !valid) return;
    rememberRun(storeKey, choice, data.timeZone);
    setRun({ target: choice, entry });
  }
  if (run && (target?.kind === "adhoc" || activeEvent))
    return (
      <ScannerExperience
        guild={guild}
        servers={servers}
        directCode={directCode}
        run={run}
        eventName={activeEvent?.description}
        onChange={() => {
          rememberRun(storeKey);
          setChoice(run.target);
          setRun(undefined);
        }}
        onExit={exit}
      />
    );
  return (
    <AppShell
      app="sharpening"
      title={APP_NAMES.sharpening}
      label="Skate label scanner"
    >
      <Sheet
        title="Scan setup"
        onClose={exit}
        className="sheet--setup"
        titleContent={
          <div className="app-sheet-title">
            <img
              src={appMarkPath("sharpening")}
              width="28"
              height="28"
              alt={APP_NAMES.sharpening}
            />
            <strong>Scan setup</strong>
          </div>
        }
      >
        {servers.length > 1 && !directCode && (
          <Field label="Server">
            <Options
              options={servers}
              value={guild}
              onChange={(e) => {
                rememberServer(e.target.value);
                void navigate({
                  to: "/apps/sharpening",
                  search: scopedSearch(search, e.target.value),
                });
              }}
            />
          </Field>
        )}
        {run?.target.kind === "event" && (
          <Notice tone="warning">This event has ended.</Notice>
        )}
        <Form
          className="stack"
          onSubmit={(event) => {
            formData(event);
            start(directCode ? "label" : "camera");
          }}
        >
          <WorkChoice events={options} target={choice} onChange={setChoice} />
          <Button variant="primary" type="submit" disabled={!valid}>
            {directCode ? (
              <ScanLine size={18} aria-hidden />
            ) : (
              <Camera size={18} aria-hidden />
            )}
            {directCode ? "Open label" : "Start camera"}
          </Button>
          {!directCode && (
            <div className="scan-grid">
              <Button disabled={!valid} onClick={() => start("people")}>
                <Search size={18} aria-hidden /> Find player
              </Button>
              <Button disabled={!valid} onClick={() => start("options")}>
                <SlidersHorizontal size={18} aria-hidden /> Options
              </Button>
            </div>
          )}
        </Form>
        {valid && choice?.kind === "event" && !directCode && (
          <RunReservations
            guild={guild}
            eventId={choice.id}
            onOpen={() => rememberRun(storeKey, choice, data.timeZone)}
          />
        )}
      </Sheet>
    </AppShell>
  );
}

function RunReservations({
  guild,
  eventId,
  onOpen,
}: {
  guild: string;
  eventId: string;
  onOpen: () => void;
}) {
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const query = useEventRoster(guild, eventId);
  return (
    <section className="run-reservations" aria-label="Event reservations">
      <div className="actions spread">
        <h3>Reservations</h3>
        <Link
          className="button button--quiet"
          to="/events/$eventId"
          params={{ eventId }}
          search={scopedSearch(search, guild)}
          onClick={onOpen}
        >
          <CalendarDays size={17} aria-hidden /> Event view
        </Link>
      </div>
      <QueryContent query={query}>
        {(event) => (
          <ReservationRows
            event={event}
            onSelect={(reservation) => {
              onOpen();
              void navigate({
                to: "/events/$eventId",
                params: { eventId },
                search: scopedSearch(search, guild, { reservation }),
              });
            }}
          />
        )}
      </QueryContent>
    </section>
  );
}
