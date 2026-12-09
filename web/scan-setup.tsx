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
import { DEFAULT_TIMEZONE } from "../src/zones";
import {
  ApiError,
  embedded,
  get,
  rememberServer,
  type Server,
  type SharpeningEvents,
  workspaceKey,
} from "./client";
import { QueryContent } from "./dashboard";
import { ReservationRows, useEventRoster } from "./event-reservations";
import { type EntryMode, type Run, ScannerExperience } from "./scanner";
import { useSessionClock } from "./session-clock";
import { WorkChoice, type WorkTarget } from "./sharpening";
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
} from "./ui";
import { ExternalLink, scopedSearch, useWorkspace } from "./workspace";

function runDay(timeZone = DEFAULT_TIMEZONE) {
  return new Intl.DateTimeFormat("en-US", { timeZone }).format(Date.now());
}
function rememberRun(key: string, target?: WorkTarget, timeZone?: string) {
  try {
    if (target)
      localStorage.setItem(
        key,
        JSON.stringify({ day: runDay(timeZone), target }),
      );
    else localStorage.removeItem(key);
  } catch {
    /* A run also works without browser storage. */
  }
}
function storedRun(
  key: string,
  events: SharpeningEvents["events"],
  timeZone?: string,
): WorkTarget | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || "null");
    if (saved?.day !== runDay(timeZone)) return;
    if (saved.target?.kind === "adhoc") return { kind: "adhoc" };
    const event = events.find(
      (item) => item.id === saved.target?.id && item.endsAt > Date.now() / 1000,
    );
    if (event) return { kind: "event", id: event.id };
  } catch {
    /* An absent or expired run returns to setup. */
  }
}

export function Scanner() {
  const { guild, servers = [] } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const code = /^\/s\/([0-9A-HJKMNP-TV-Z]{12})$/i.exec(pathname)?.[1];
  const events = useQuery({
    queryKey: [...workspaceKey(guild), "sharpening-events"],
    queryFn: ({ signal }) =>
      get<SharpeningEvents>("/api/sharpening-events", { guild, signal }),
    enabled: !embedded,
    refetchOnMount: "always",
  });
  const exit = () =>
    void navigate({ to: "/dashboard", search: scopedSearch(search, guild) });
  if (embedded || !events.data)
    return (
      <main className="scanner" id="main">
        <Sheet title="Scan setup" onClose={exit} className="sheet--setup">
          {embedded ? (
            <ExternalLink
              className="button button--primary"
              href={`https://sharpen.vlad.gg/scan?guild=${guild}${search.event ? `&event=${encodeURIComponent(search.event)}` : ""}`}
            >
              Open scanner in browser
            </ExternalLink>
          ) : events.error ? (
            <Failure
              error={
                events.error instanceof ApiError && events.error.status >= 500
                  ? new Error("Sharpen is unavailable")
                  : events.error
              }
              retry={() => void events.refetch()}
            />
          ) : (
            <Pending />
          )}
        </Sheet>
      </main>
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
  const storeKey = `sharpen-run:${data.operatorId}:${guild}`;
  const [run, setRun] = useState<Run | undefined>(() => {
    const target = directCode
      ? storedRun(storeKey, data.events, data.timeZone)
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
    void navigate({ to: "/dashboard", search: scopedSearch(search, guild) });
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
    <main className="scanner" id="main" aria-label="Skate label scanner">
      <Sheet title="Scan setup" onClose={exit} className="sheet--setup">
        {servers.length > 1 && !directCode && (
          <Field label="Server">
            <Options
              options={servers}
              value={guild}
              onChange={(e) => {
                rememberServer(e.target.value);
                void navigate({
                  to: "/scan",
                  search: scopedSearch(search, e.target.value),
                });
              }}
            />
          </Field>
        )}
        {run?.target.kind === "event" && (
          <Notice tone="warning">
            This event has ended. Choose a new sharpening session.
          </Notice>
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
    </main>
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
