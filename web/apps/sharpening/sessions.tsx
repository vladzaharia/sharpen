import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Link,
  useLocation,
  useNavigate,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import {
  Ellipsis,
  List,
  Megaphone,
  Plus,
  ScanLine,
  SquareArrowOutUpRight,
  Upload,
  UserPlus,
} from "lucide-react";
import {
  type CSSProperties,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  Chips,
  ConfirmDialog,
  Empty,
  Fault,
  Menu,
  MenuItem,
  MenuLink,
} from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { wearOf } from "../../../packages/ui/src/wear";
import {
  counted,
  OPEN_IN_DISCORD,
  postFailedIn,
  WALK_IN,
} from "../../../src/copy";
import { clock, gameDay } from "../../../src/core/game-clock";
import {
  cancellable,
  sessionEditBase,
  sessionStatus,
  WORK_GRACE_SECONDS,
  workEndsAt,
} from "../../../src/session-state";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { type Dashboard, dashboardQuery } from "../../client";
import { Ring } from "../../hollows/ring";
import { grindPaths, routePaths } from "../../routes";
import { useSessionClock } from "../../session-clock";
import { Sign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import {
  Button,
  focusAfterDialog,
  IconButton,
  Notice,
  SearchField,
  toast,
} from "../../ui";
import { useCurrentPage } from "../../use-current-page";
import { usePageDetail, usePageQuery } from "../../use-page-search";
import { useWrite } from "../../use-write";
import { ExternalLink, scopedSearch, useWorkspace } from "../../workspace";
import { StockGate } from "./rings-page";
import {
  byMonth,
  changedSession,
  matching,
  nextSession,
  split,
  toGo,
  wanted,
} from "./session-facts";
import {
  CancelDialog,
  ChannelPane,
  DetailsPane,
  EditPane,
  messageLink,
  OpenSession,
  split12,
} from "./session-panes";
import { Rack, SessionRow } from "./session-parts";
import {
  pendingPost,
  type Session,
  type SessionChange,
} from "./session-status";
import css from "./sessions.css?url";
import { Stale, StockPlace } from "./stock-parts";

declare module "@tanstack/react-router" {
  interface HistoryState {
    grindChange?: { guild: string; id: string; kind: SessionChange["kind"] };
  }
}

export function Sessions() {
  const { guild } = useWorkspace();
  useQuery({ ...dashboardQuery(guild), refetchOnWindowFocus: "always" });
  return (
    <StockGate
      title="Sessions"
      sign={<Sign of="sessions" />}
      unread="Couldn’t load sessions"
    >
      {(data) => <Directory key={guild} data={data} />}
    </StockGate>
  );
}

function Directory({ data }: { data: Dashboard }) {
  const { guild, scheduler, serverClock } = useWorkspace();
  const isCurrent = useCurrentPage();
  const search = useSearch({ strict: false });
  const { pathname, state } = useLocation();
  const router = useRouter();
  const navigate = useNavigate();
  const client = useQueryClient();
  const detail = usePageDetail("session");
  const root = useRef<HTMLDivElement>(null);
  const zone = data.settings.timeZone ?? DEFAULT_TIMEZONE;
  const write = useWrite(guild, data.csrf, false, "always");
  const sending = useRef(false);
  const [local, setLocal] = useState<SessionChange>();
  const [repost, setRepost] = useState<{ session?: Session; error: unknown }>();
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

  // What somebody is about to change, kept in this history entry so that Back closes it.
  const entry =
    state.grindChange?.guild === guild ? state.grindChange : undefined;
  const active =
    entry && data.sessions.find((session) => session.id === entry.id);
  const requested: SessionChange | undefined =
    entry && local?.session.id === entry.id && local.kind === entry.kind
      ? local
      : active && entry
        ? { kind: entry.kind, session: active }
        : undefined;
  const latest =
    requested &&
    data.sessions.find((session) => session.id === requested.session.id);
  const changed = changedSession(requested, latest, {
    channels: data.channels,
    zone,
    now,
  });
  const change = changed ? undefined : requested;

  const show = (next: SessionChange) => {
    write.reset();
    setLocal(next);
    void navigate({
      to: ".",
      search: true,
      state: (previous) => ({
        ...previous,
        grindChange: { guild, id: next.session.id, kind: next.kind },
      }),
      resetScroll: false,
    });
  };
  const close = () => {
    write.reset();
    if (entry && router.history.location.state.grindChange?.id === entry.id)
      router.history.back();
  };
  const save = async (payload: object, message: string) => {
    if (sending.current) return;
    sending.current = true;
    const { queryKey } = dashboardQuery(guild);
    try {
      await write.mutateAsync(payload);
      toast(message);
      if (isCurrent()) close();
    } catch (error) {
      await client.invalidateQueries({ queryKey });
      if ("action" in payload && payload.action === "post-repost") {
        // A refusal describes this delivery attempt only. A later authoritative read
        // replaces the row when its delivery state changes.
        const session = client
          .getQueryData(queryKey)
          ?.sessions.find(
            (row) => "sessionId" in payload && row.id === payload.sessionId,
          );
        setRepost({ session, error });
      }
    } finally {
      sending.current = false;
    }
  };
  const repostSession = (session: Session) =>
    void save(
      {
        action: "post-repost",
        sessionId: session.id,
        expectedSession: sessionEditBase(session, zone),
      },
      "Reposting.",
    );
  const refused =
    write.isError &&
    write.error === repost?.error &&
    "action" in write.variables &&
    write.variables.action === "post-repost" &&
    "sessionId" in write.variables
      ? { id: write.variables.sessionId, message: write.error.message }
      : undefined;
  const refusal = (session: Session) =>
    repost?.session === session ? refused?.message : undefined;

  // The old address of the past sessions opens the same page on Past.
  const range =
    pathname === grindPaths.history
      ? "past"
      : search.range === "past" || search.range === "all"
        ? search.range
        : "upcoming";
  const behind = range === "past";
  const { ahead } = split(data.sessions, now);
  const next = behind ? undefined : nextSession(ahead);
  const found = matching(data.sessions, term, zone, data.channels);
  const listed = split(found, now);
  const coming = behind
    ? []
    : listed.ahead.filter((session) => term.trim() || session !== next);
  const gone = range === "upcoming" ? [] : listed.past;
  const selected = data.sessions.find((item) => item.id === search.session);
  const opened = useRef<string>(undefined);
  useLayoutEffect(() => {
    // Back, Escape and the close button all return to what opened the pane.
    if (selected) opened.current = selected.id;
    else if (opened.current && !search.session) {
      const id = opened.current;
      opened.current = undefined;
      if (document.activeElement === document.body)
        return focusAfterDialog(
          () =>
            root.current?.querySelector<HTMLElement>(
              `[data-session="${CSS.escape(id)}"]`,
            ) ??
            root.current?.querySelector<HTMLInputElement>("input") ??
            null,
        );
    }
  }, [selected, search.session]);
  const open = (session: Session) =>
    detail.open(session.id, { q: term || undefined });
  const kept = scopedSearch(search, guild);

  const movable = (session: Session) =>
    !session.messageId &&
    sessionStatus(session, now) === "scheduled" &&
    data.channels.some((item) => item.id !== session.channelId);
  const trouble = (session: Session) => {
    const channel = data.channels.find((item) => item.id === session.channelId);
    return channel
      ? postFailedIn("Sharpen", `#${channel.name}`)
      : "Posting channel unavailable.";
  };
  const items = (session: Session) => {
    const free = sessionStatus(session, now) === "scheduled";
    return (
      <>
        <MenuItem onClick={() => open(session)}>Details</MenuItem>
        {free && (
          <>
            <MenuItem onClick={() => show({ kind: "edit", session })}>
              Edit session
            </MenuItem>
            {movable(session) && (
              <MenuItem onClick={() => show({ kind: "channel", session })}>
                Change channel
              </MenuItem>
            )}
          </>
        )}
        {cancellable(session, now) && (
          <MenuItem
            destructive
            onClick={() => show({ kind: "cancel", session })}
          >
            Cancel session
          </MenuItem>
        )}
      </>
    );
  };
  const row = (session: Session, isPast: boolean) => (
    <SessionRow
      key={session.id}
      session={session}
      past={isPast}
      now={now}
      zone={zone}
      chosen={session === selected}
      onOpen={() => open(session)}
      menu={
        !session.cancelled && (
          <Menu
            label={session.description}
            align="end"
            trigger={
              <IconButton
                variant="quiet"
                disabled={write.isPending}
                label={`More for ${session.description}`}
              >
                <Ellipsis size={20} aria-hidden />
              </IconButton>
            }
          >
            {items(session)}
          </Menu>
        )
      }
    />
  );
  const whole = data.sessions.length === 0;
  const to = (path: string, words: string) => (
    <Link
      className={buttonClass({ variant: "primary" })}
      to={path}
      search={kept}
      data-tour={path === grindPaths.schedule ? "sessions-schedule" : undefined}
    >
      {path === grindPaths.schedule && <Plus size={18} aria-hidden />}
      {words}
    </Link>
  );
  const schedule = scheduler ? to(grindPaths.schedule, "Schedule") : undefined;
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
      <MenuLink render={<Link to={grindPaths.walkIn} search={kept} />}>
        {WALK_IN}
      </MenuLink>
      {scheduler && (
        <MenuLink render={<Link to={grindPaths.import} search={kept} />}>
          Import schedule
        </MenuLink>
      )}
      <MenuLink render={<Link to={grindPaths.reports} search={kept} />}>
        Reports
      </MenuLink>
    </Menu>
  );
  const ready = ahead.filter((session) => !session.cancelled).length;
  const troubled = ahead.filter(
    (session) => pendingPost(session, now) === "failed",
  );
  const months = (sessions: Session[], isPast: boolean) =>
    byMonth(sessions, now, zone).map((group) => (
      <section key={group.name}>
        <h2>{group.name}</h2>
        <ul>{group.sessions.map((session) => row(session, isPast))}</ul>
      </section>
    ));
  const body = (
    <div className="grind-sessions__list" ref={root}>
      {refused && !data.sessions.some((item) => item.id === refused.id) && (
        <Notice tone="error">{refused.message}</Notice>
      )}
      {search.session && !selected && (
        <Notice tone="warning">This session is no longer available.</Notice>
      )}
      {!behind && troubled.length > 0 && (
        <ul className="grind-sessions__faults">
          {troubled.map((session) => (
            <Fault
              key={session.id}
              tone="error"
              sign={<Megaphone size={20} />}
              name={`${gameDay(session.startsAt, now, zone)} isn’t posted`}
              since={refusal(session) || trouble(session)}
              action={
                <>
                  <Button
                    variant="primary"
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
      <div className="grind-sessions__bar">
        <SearchField
          label="Search sessions"
          hideLabel
          placeholder="Search sessions"
          value={term}
          onChange={(event) => setTerm(event.currentTarget.value)}
        />
        <Chips
          label="Session dates"
          single
          value={[range]}
          onChange={([value]) =>
            value &&
            void navigate({
              to: grindPaths.sessions,
              search: scopedSearch(search, guild, {
                range: value === "upcoming" ? undefined : value,
                q: term || undefined,
              }),
              resetScroll: false,
            })
          }
          options={[
            {
              value: "upcoming",
              label: "Upcoming",
              count: listed.ahead.length,
            },
            { value: "past", label: "Past", count: listed.past.length },
            { value: "all", label: "All", count: found.length },
          ]}
        />
        {tools}
      </div>
      {coming.length + gone.length === 0 &&
        (term.trim() || !next || range !== "all") && (
          <Empty
            action={
              term.trim() ? (
                <Button onClick={() => setTerm("")}>Clear search</Button>
              ) : undefined
            }
          >
            {term.trim()
              ? "No session like that"
              : behind
                ? "No past sessions"
                : next
                  ? "Nothing after that"
                  : "No upcoming sessions"}
          </Empty>
        )}
      <div
        className="grind-sessions__columns"
        data-behind={behind || undefined}
      >
        {coming.length > 0 && <div>{months(coming, false)}</div>}
        {gone.length > 0 && <div>{months(gone, true)}</div>}
      </div>
    </div>
  );
  return (
    <>
      <Styles href={css} />
      <StockPlace
        id="Sessions"
        title="Sessions"
        sign={<Sign of="sessions" />}
        fact={range === "upcoming" && ready > 0 && `${ready} ahead`}
        action={whole ? tools : schedule}
        poster={
          next && (
            <NextUp
              next={next}
              now={now}
              zone={zone}
              beside={Boolean(selected || change)}
              link={messageLink(next)}
              menu={items(next)}
              onDetails={() => open(next)}
            />
          )
        }
      >
        <div
          data-beside={selected || change ? "" : undefined}
          className="grind-sessions__under"
        >
          {whole ? (
            <Empty poster action={schedule ?? to(grindPaths.walkIn, WALK_IN)}>
              No sessions
            </Empty>
          ) : (
            body
          )}
        </div>
      </StockPlace>
      {selected && !requested && (
        <DetailsPane
          key={selected.id}
          data={data}
          zone={zone}
          now={now}
          busy={write.isPending}
          session={selected}
          refusal={refusal(selected)}
          onChange={show}
          onRepost={repostSession}
          onClose={detail.close}
        />
      )}
      {changed && !write.isPending && (
        <ConfirmDialog title="Session changed" cancel="Close" onClose={close}>
          <Notice tone="warning">
            {latest?.messageId && requested?.kind === "channel"
              ? "This announcement is already posted."
              : "Review the latest details."}
          </Notice>
        </ConfirmDialog>
      )}
      {change?.kind === "edit" && latest && (
        <EditPane
          data={data}
          session={change.session}
          latest={latest}
          zone={zone}
          now={now}
          busy={write.isPending}
          error={write.error}
          onClose={close}
          save={(payload) => save(payload, "Session saved.")}
        />
      )}
      {change?.kind === "channel" && (
        <ChannelPane
          data={data}
          session={change.session}
          zone={zone}
          now={now}
          busy={write.isPending}
          error={write.error}
          onClose={close}
          save={(payload) => save(payload, "Channel changed.")}
        />
      )}
      {change?.kind === "cancel" && (
        <CancelDialog
          data={data}
          session={change.session}
          zone={zone}
          now={now}
          busy={write.isPending}
          error={write.error}
          onClose={close}
          save={(payload) => save(payload, "Session cancelled.")}
        />
      )}
    </>
  );
}

function NextUp({
  next,
  now,
  zone,
  beside,
  link,
  menu,
  onDetails,
}: {
  next: Session;
  now: number;
  zone: string;
  beside: boolean;
  link?: string;
  menu: React.ReactNode;
  onDetails: () => void;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const time = split12(clock(next.startsAt, zone));
  const left = toGo(next);
  return (
    <div className="grind-sessions__next" data-beside={beside || undefined}>
      <p className="grind-sessions__what">
        <b>{next.description}</b>
        <span>{gameDay(next.startsAt, now, zone)}</span>
      </p>
      <p
        className="grind-sessions__time"
        style={
          {
            "--em": time.hour12.length > 4 ? 1.95 : 1.52,
          } as CSSProperties
        }
      >
        <time>
          {time.hour12}
          <small>{time.period}</small>
        </time>
        <span>
          {left > 0 && left < next.reservations.length ? (
            <>
              <b>{left} to go</b>
              {next.reservations.length} of {next.capacity} booked
            </>
          ) : (
            <>
              <b>
                {next.reservations.length} of {next.capacity}
              </b>
              booked
            </>
          )}
        </span>
      </p>
      <div className="grind-sessions__work">
        {wanted(next).length > 0 && (
          <ul
            className="grind-sessions__wants"
            aria-label="Rings to have ready"
          >
            {wanted(next)
              .slice(0, 4)
              .map(({ id, pairs }) => (
                <li key={id} data-wear={wearOf(id)}>
                  <Ring id={id} figures />
                  {counted(pairs, "pair")}
                </li>
              ))}
          </ul>
        )}
        <Rack session={next} zone={zone} />
      </div>
      <div className="grind-sessions__do">
        <OpenSession session={next} now={now}>
          {beside ? `Open ${time.hour12}` : "Open session"}
        </OpenSession>
        <div className="grind-sessions__acts">
          <button
            type="button"
            data-session={next.id}
            data-tour="session-first"
            onClick={onDetails}
          >
            <List aria-hidden /> Details
          </button>
          <Link
            to={routePaths.scan}
            search={scopedSearch(search, guild, { event: next.id })}
          >
            <ScanLine aria-hidden /> Scan
          </Link>
          {link && (
            <ExternalLink href={link} aria-label={OPEN_IN_DISCORD}>
              <SquareArrowOutUpRight aria-hidden /> Discord
            </ExternalLink>
          )}
          <Menu
            label={next.description}
            align="end"
            trigger={
              <button type="button">
                <Ellipsis aria-hidden /> More
              </button>
            }
          >
            {menu}
          </Menu>
        </div>
      </div>
    </div>
  );
}
