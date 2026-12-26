import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Ellipsis, Megaphone, Plus, Repeat2, Upload } from "lucide-react";
import { useState } from "react";
import {
  AddButton,
  Empty,
  Fault,
  Menu,
  MenuLink,
} from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { Chips } from "../../../../packages/ui/src/chips";
import {
  ADD_SESSIONS_FROM_FILE,
  postFailedIn,
  UPCOMING,
} from "../../../../src/copy";
import { clock, gameDay } from "../../../../src/core/game-clock";
import { moduleOn } from "../../../../src/core/module-registry";
import { WORK_GRACE_SECONDS, workEndsAt } from "../../../../src/session-state";
import { DEFAULT_TIMEZONE } from "../../../../src/zones";
import { type Dashboard, dashboardQuery } from "../../../client";
import { useSessionClock } from "../../../session-clock";
import { Place } from "../../../shell/place";
import { Sign } from "../../../shell/sign";
import { Styles } from "../../../shell/styles";
import { useTourPlan } from "../../../tour/context";
import { Button, IconButton, Notice, SearchField } from "../../../ui";
import { usePageQuery } from "../../../use-page-search";
import { scopedSearch, useWorkspace } from "../../../workspace";
import { PlanSide } from "../../sharpening/plan";
import { matching, sharpened, split } from "../../sharpening/session-facts";
import { pendingPost, type Session } from "../../sharpening/session-status";
import paneCss from "../../sharpening/sessions.css?url";
import { DayCell, dayCellCss } from "../day-cell";
import { OfficePane } from "../parts/office-pane";
import { EmptyPage, LoadingRows, Read } from "../states";
import { useSessionActions } from "./actions";
import css from "./sessions.css?url";
import { SessionSide } from "./side";

function Ticks({ places, on }: { places: number; on: number }) {
  return (
    <span className="office-sessions__ticks" aria-hidden="true">
      {Array.from({ length: places }, (_, slot) => (
        <i
          // biome-ignore lint/suspicious/noArrayIndexKey: a slot is its place in the session
          key={slot}
          data-on={slot < on || undefined}
        />
      ))}
    </span>
  );
}

type Range = "upcoming" | "past" | "cancelled";

const RANGES: readonly { value: Range; label: string }[] = [
  { value: "upcoming", label: UPCOMING },
  { value: "past", label: "Past" },
  { value: "cancelled", label: "Cancelled" },
];

/** Front Office's sessions: one table, narrowed to what is coming, past or cancelled. */
export function SessionList({ data }: { data: Dashboard }) {
  const { guild, scheduler, serverClock } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const zone = data.settings.timeZone ?? DEFAULT_TIMEZONE;
  const { text: term, change: setTerm } = usePageQuery();
  const now = useSessionClock(
    data.sessions.flatMap((session) => [
      {
        startsAt: session.startsAt,
        endsAt: workEndsAt(session),
        cancelled: session.cancelled,
      },
      {
        startsAt: workEndsAt(session) - WORK_GRACE_SECONDS,
        endsAt: session.publishAt,
        cancelled: session.cancelled,
      },
    ]),
    data.settings.timeZone,
    serverClock,
  );

  const actions = useSessionActions(data, now);
  const {
    write,
    change,
    changed,
    show,
    refused,
    refusal,
    repostSession,
    movable,
  } = actions;
  // Another session taken up, after whatever was typed was asked about: its form is left.
  const [beside, setBeside] = useState(search.session);
  if (beside !== search.session) {
    setBeside(search.session);
    actions.drop();
  }
  // Scheduling and the file stand beside the list, at their own addresses.
  const adding =
    scheduler && (search.view === "schedule" || search.view === "import")
      ? search.view
      : undefined;

  // Without a chip chosen, the list opens on the one holding the session beside it.
  const chosen = data.sessions.find((item) => item.id === search.session);
  const held = split(chosen ? [chosen] : [], now);
  const range: Range =
    search.range === "past" ||
    search.range === "upcoming" ||
    search.range === "cancelled"
      ? search.range
      : chosen?.cancelled
        ? "cancelled"
        : held.past.length > 0
          ? "past"
          : "upcoming";
  const listed = split(matching(data.sessions, term, zone, data.channels), now);
  const sets: Record<Range, Session[]> = {
    upcoming: listed.ahead.filter((session) => !session.cancelled),
    past: listed.past.filter((session) => !session.cancelled),
    cancelled: [...listed.ahead, ...listed.past].filter(
      (session) => session.cancelled,
    ),
  };
  const rows = sets[range];
  const whole = data.sessions.length === 0;
  // The form beside the list says its own steps.
  useTourPlan(
    "officeSessions",
    adding
      ? undefined
      : !scheduler || changed
        ? { steps: [] }
        : {
            subject: `${zone}:true:0`,
            steps: [
              "sessions-schedule",
              "office-schedule-date",
              "office-schedule-slots",
              "office-schedule-post",
              ...(data.channels.length ? ["office-schedule-channel"] : []),
            ],
          },
  );
  const troubled = split(data.sessions, now).ahead.filter(
    (session) => pendingPost(session, now) === "failed",
  );
  const channel = (session: Session) =>
    data.channels.find((item) => item.id === session.channelId);
  const kept = scopedSearch(search, guild, {
    range: range === "upcoming" ? undefined : range,
    q: term || undefined,
  });

  const post = (session: Session) => {
    const delivery = pendingPost(session, now);
    if (delivery === "failed")
      return <span className="office-sessions__bad">Post failed</span>;
    if (delivery === "retrying")
      return <span className="office-sessions__warn">Retrying</span>;
    if (delivery && session.publishAt && session.publishAt > now)
      return (
        <span className="office-sessions__note">
          <span className="office-sessions__hour">Posts</span>{" "}
          <span className="office-sessions__hour">
            {gameDay(session.publishAt, now, zone).replace(
              /^(Today|Tonight|Tomorrow)/,
              (word) => word.toLowerCase(),
            )}
          </span>{" "}
          <span className="office-sessions__hour office-sessions__posts-at">
            {clock(session.publishAt, zone)}
          </span>
        </span>
      );
    const name = channel(session)?.name;
    return name ? <span>#{name}</span> : null;
  };

  const table = (name: string, rows: Session[], past: boolean) => {
    // No cancelled session with work done: the column keeps its place without a name in view.
    const counted =
      range !== "cancelled" || rows.some((session) => sharpened(session) > 0);
    return (
      <table
        className="office-sessions__table"
        data-past={past || undefined}
        aria-label={name}
      >
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col">Time</th>
            <th scope="col">Name</th>
            {past ? (
              <th scope="col">
                <span className={counted ? undefined : "sr-only"}>
                  Sharpened
                </span>
              </th>
            ) : (
              <>
                <th scope="col">Post</th>
                <th scope="col">Booked</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((session) => (
            <tr
              key={session.id}
              data-session={session.id}
              data-tour={
                session.id === rows[0]?.id ? "session-first" : undefined
              }
              data-cancelled={session.cancelled || undefined}
              aria-current={search.session === session.id || undefined}
            >
              <td className="office-sessions__day">
                <DayCell at={session.startsAt} now={now} zone={zone} />
              </td>
              <td className="office-sessions__time">
                {clock(session.startsAt, zone)}
              </td>
              <td className="office-sessions__name">
                <Link
                  to="/sessions"
                  search={{ ...kept, session: session.id }}
                  resetScroll={false}
                  data-session={session.id}
                >
                  {session.description}
                </Link>
                {session.seriesId && (
                  <Repeat2 size={15} role="img" aria-label="Repeats" />
                )}
              </td>
              {past ? (
                <td className="office-sessions__done">
                  {counted &&
                    (!session.cancelled || sharpened(session) > 0) && (
                      <>
                        <Ticks
                          places={session.reservations.length}
                          on={sharpened(session)}
                        />
                        <span>
                          {sharpened(session)} of {session.reservations.length}
                          <span className="sr-only"> sharpened</span>
                        </span>
                      </>
                    )}
                </td>
              ) : (
                <>
                  <td className="office-sessions__post">{post(session)}</td>
                  <td className="office-sessions__booked">
                    <Ticks
                      places={session.capacity}
                      on={session.reservations.length}
                    />
                    <span>
                      {session.reservations.length} of {session.capacity}
                      <span className="sr-only"> booked</span>
                    </span>
                  </td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    );
  };

  const schedule = (primary: boolean) =>
    scheduler && (
      <Link
        className={buttonClass({ variant: primary ? "primary" : "secondary" })}
        to="/sessions"
        search={scopedSearch(search, guild, { view: "schedule" })}
        data-tour={primary || !whole ? "sessions-schedule" : undefined}
      >
        <Plus size={18} aria-hidden />
        <span className="ui-add__word">Schedule</span>
      </Link>
    );
  const tools = (
    <Menu
      label="Session tools"
      align="end"
      trigger={
        <IconButton label="Session tools">
          <Ellipsis size={20} aria-hidden />
        </IconButton>
      }
    >
      {scheduler && (
        <MenuLink
          render={
            <Link
              to="/sessions"
              search={scopedSearch(search, guild, { view: "import" })}
            />
          }
        >
          <Upload size={16} aria-hidden /> {ADD_SESSIONS_FROM_FILE}
        </MenuLink>
      )}
      <MenuLink
        render={
          <Link
            to="/sessions"
            search={scopedSearch(search, guild, { view: "reports" })}
          />
        }
      >
        Reports
      </MenuLink>
    </Menu>
  );
  const on = moduleOn(data, "sharpening");
  return (
    <Place
      id="office-sessions"
      title="Sessions"
      paint="snow"
      low
      wide
      sign={<Sign of="calendar" />}
      action={
        on && (
          <div className="office-sessions__head">
            {tools}
            {/* A side has its own lime button: one in view. */}
            {!whole && schedule(!chosen && !change && !adding)}
          </div>
        )
      }
    >
      <Styles href={paneCss} />
      <Styles href={css} />
      <Styles href={dayCellCss} />
      {!on ? (
        <EmptyPage sign={<Sign of="calendar" />}>
          Sharpening access required
        </EmptyPage>
      ) : (
        <div className="office-sessions">
          {refused && !data.sessions.some((item) => item.id === refused.id) && (
            <Notice tone="error">{refused.message}</Notice>
          )}
          {search.session &&
            !data.sessions.some((item) => item.id === search.session) && (
              <Notice tone="warning">That session is no longer here.</Notice>
            )}
          {range === "upcoming" && troubled.length > 0 && (
            <ul className="office-sessions__faults">
              {troubled.map((session) => (
                <Fault
                  key={session.id}
                  tone="error"
                  sign={<Megaphone size={20} />}
                  name={`${gameDay(session.startsAt, now, zone)} isn’t posted`}
                  since={
                    refusal(session) ||
                    (channel(session)
                      ? postFailedIn("Sharpen", `#${channel(session)?.name}`)
                      : "Posting channel unavailable.")
                  }
                  action={
                    <>
                      <Button
                        disabled={write.isPending}
                        onClick={() => repostSession(session)}
                      >
                        Repost
                      </Button>
                      {movable(session) && (
                        <Button
                          disabled={write.isPending}
                          onClick={() => show({ kind: "channel", session })}
                        >
                          Change channel
                        </Button>
                      )}
                    </>
                  }
                />
              ))}
            </ul>
          )}
          {whole ? (
            <EmptyPage
              sign={<Sign of="calendar" />}
              action={schedule(true) || undefined}
            >
              No sessions yet
            </EmptyPage>
          ) : (
            <>
              <div className="office-sessions__bar">
                <SearchField
                  label="Find a session"
                  hideLabel
                  placeholder="Find a session"
                  value={term}
                  onChange={(event) => setTerm(event.currentTarget.value)}
                />
                <Chips
                  single
                  label="Session dates"
                  options={RANGES.map((option) => ({
                    ...option,
                    count: sets[option.value].length,
                  }))}
                  value={[range]}
                  onChange={([next]) => {
                    // The chosen chip stays chosen.
                    if (next)
                      void navigate({
                        to: "/sessions",
                        search: scopedSearch(search, guild, {
                          range: next,
                          q: term || undefined,
                          session: search.session,
                        }),
                        resetScroll: false,
                      });
                  }}
                />
              </div>
              {rows.length === 0 ? (
                <Empty
                  action={
                    term.trim() ? (
                      <Button onClick={() => setTerm("")}>Clear search</Button>
                    ) : undefined
                  }
                >
                  {term.trim()
                    ? "No matching sessions"
                    : {
                        upcoming: "No sessions coming up",
                        past: "No past sessions",
                        cancelled: "No cancelled sessions",
                      }[range]}
                </Empty>
              ) : (
                table(
                  {
                    upcoming: "Upcoming sessions",
                    past: "Past sessions",
                    cancelled: "Cancelled sessions",
                  }[range],
                  rows,
                  range !== "upcoming",
                )
              )}
            </>
          )}
        </div>
      )}
      {on && !adding && chosen && !change && !changed && (
        <SessionSide
          data={data}
          session={chosen}
          zone={zone}
          now={now}
          busy={write.isPending}
          refusal={refusal(chosen)}
          movable={movable(chosen)}
          onChange={show}
          onRepost={() => repostSession(chosen)}
          onClose={() =>
            void navigate({
              to: "/sessions",
              search: { ...kept, session: undefined },
              resetScroll: false,
            })
          }
        />
      )}
      {actions.dialogs}
      {on && adding && (
        <PlanSide
          key={`${guild}:${adding}`}
          data={data}
          importing={adding === "import"}
        />
      )}
    </Place>
  );
}

/** The page at /sessions for whoever may see the list. */
export function ListPage() {
  const { guild, scheduler, enabledModules } = useWorkspace();
  const query = useQuery({
    ...dashboardQuery(guild),
    refetchOnWindowFocus: "always",
  });
  const { view } = useSearch({ strict: false });
  const navigate = useNavigate();
  const content = (
    <Read what="sessions" query={query}>
      {(data) => <SessionList key={guild} data={data} />}
    </Read>
  );
  if (query.data) return content;
  // Nothing to list yet: the page keeps its head above the rows to come, or what went wrong.
  return (
    <Place
      id="office-sessions"
      title="Sessions"
      paint="snow"
      low
      wide
      sign={<Sign of="calendar" />}
      // The head's buttons stand where they will, so nothing jumps when the list arrives.
      action={
        query.isPending &&
        enabledModules.includes("sharpening") && (
          <div className="office-sessions__head">
            <IconButton label="Session tools" disabled>
              <Ellipsis size={20} aria-hidden />
            </IconButton>
            {scheduler && (
              <AddButton variant="primary" disabled>
                Schedule
              </AddButton>
            )}
          </div>
        )
      }
    >
      <Styles href={css} />
      {/* A side asked for by its address keeps its room while the list is read. */}
      {query.isPending &&
        scheduler &&
        (view === "schedule" || view === "import") && (
          <OfficePane
            title={view === "import" ? ADD_SESSIONS_FROM_FILE : "Schedule"}
            onClose={() =>
              void navigate({
                to: "/sessions",
                search: (last) => ({ ...last, view: undefined }),
              })
            }
          >
            <LoadingRows what="sessions" />
          </OfficePane>
        )}
      {query.isPending ? <LoadingRows what="sessions" /> : content}
    </Place>
  );
}
