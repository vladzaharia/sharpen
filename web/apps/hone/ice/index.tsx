import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Compass } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Button,
  Empty,
  Group,
  InFlight,
  Notice,
  Pending,
} from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import {
  type IcePrint,
  iceHighlights,
  iceJumps,
} from "../../../../src/team/coaching/ice-api";
import { ApiError, workspaceKey } from "../../../client";
import { useSignal } from "../../../offline/signal";
import { playerPaths } from "../../../routes";
import { useSide } from "../../../shell/area";
import { PageBack } from "../../../shell/back";
import { usePane } from "../../../shell/frame";
import { Place } from "../../../shell/place";
import { Touches } from "../../../shell/side";
import { Styles } from "../../../shell/styles";
import { Failure } from "../../../ui";
import { useCurrentPage } from "../../../use-current-page";
import { clubSearch } from "../../player/shared";
import { useAccount, useClub } from "../cost-sheet";
import costStyles from "../cost-sheet.css?url";
import type { Payer } from "../credit-view";
import { CREDITS_TAB } from "../credits";
import { plusPaint } from "../film";
import { FilmStyles } from "../film/styles";
import { iceAction, iceQuery, listed, type Scope } from "./api";
import styles from "./ice.css?url";
import {
  approval,
  canStart,
  currentPrint,
  publication,
  type Review,
  sameRecording,
  standing,
} from "./model";
import { keepPayer, lastPayer } from "./payer";
import { Confirm, NoSessions, Session } from "./session";
import { Sessions } from "./sessions";

type Props = Scope & {
  session?: string;
  camera: (sessionId: string) => void;
  select: (sessionId: string) => void;
  refresh: () => Promise<void>;
  watch: (
    replayId: string,
    at?: number,
    number?: number,
    color?: number,
  ) => void;
  onBack: () => void;
};

export function IceFilm(props: Props) {
  return (
    <Workspace
      key={JSON.stringify([props.guild, props.team, props.staff])}
      {...props}
    />
  );
}

function failure(error: unknown, message: string) {
  return error instanceof ApiError && error.status < 500
    ? error
    : new Error(message);
}

/** The calendar of the app that is open, with Find ice turned on. */
function FindIce({ guild, team, staff }: Scope) {
  const at = {
    className: buttonClass({ variant: "primary" }),
    children: (
      <>
        <Compass aria-hidden />
        Find ice
      </>
    ),
  };
  return staff ? (
    <Link
      to="/apps/gameday/team/$view"
      params={{ view: "calendar" }}
      search={clubSearch(guild, { team, preference: "ice" })}
      {...at}
    />
  ) : (
    <Link
      to={playerPaths.schedule}
      search={clubSearch(guild, { preference: "ice" })}
      {...at}
    />
  );
}

function Workspace(props: Props) {
  const { session, select, refresh, watch, onBack } = props;
  const currentPage = useCurrentPage();
  const client = useQueryClient();
  const { on } = useSignal();
  const navigate = useNavigate();
  const side = useSide();
  const search = useSearch({ strict: false });
  const locked = useRef(false);
  const [stage, setStage] = useState<"preview" | "save" | "watch">();
  const busy = !!stage;
  const options = iceQuery(props, busy);
  const query = useQuery(options);
  const request = useMutation(iceAction(props));
  const [review, show] = useState<Review>();
  // A Captain or Alternate says who pays, and has said it before on this device.
  const [asked, ask] = useState<Payer>(() => lastPayer(props));
  const team = useAccount(props, "team");
  const own = useAccount(props, "player");
  const priced = review && "preview" in review && review.preview.payer;
  const payer = priced || (props.staff ? asked : "player");
  const account = payer === "player" ? own : team;
  const payers = props.staff
    ? {
        value: payer,
        team,
        own,
        choose: (payer: Payer) => {
          ask(payer);
          keepPayer(props, payer);
        },
      }
    : undefined;
  // Someone ordered it before: the poster says so, there is nothing to confirm.
  const already = !!review && "preview" in review && review.preview.duplicate;
  const club = useClub(props);
  const [error, fail] = useState<Error>();
  const events =
    !query.error && query.isFetchedAfterMount ? query.data?.events : undefined;
  const event =
    session !== undefined ? events?.find((e) => e.id === session) : events?.[0];
  const { pane } = usePane();
  const details = useRef<HTMLElement>(null);
  const focus = useRef<string>(undefined);
  const published = useRef<string>(undefined);
  const first = useRef<string>(undefined);
  const opener = useRef<HTMLElement | null>(null);

  // The action that opened the dialog can disappear after a successful write.
  useLayoutEffect(() => {
    if (review || busy || !opener.current) return;
    const target = opener.current;
    opener.current = null;
    if (document.activeElement === document.body) {
      (target.isConnected ? target : details.current)?.focus({
        preventScroll: true,
      });
    }
  }, [review, busy]);

  // The button that asked is gone from the poster that answers.
  useLayoutEffect(() => {
    if (already) details.current?.focus({ preventScroll: true });
  }, [already]);

  // Pin the first session so a new listing never silently replaces it on refresh.
  useEffect(() => {
    if (
      !event ||
      session !== undefined ||
      first.current === event.id ||
      !currentPage()
    )
      return;
    first.current = event.id;
    select(event.id);
  }, [currentPage, event, session, select]);

  useLayoutEffect(() => {
    show(undefined);
    fail(undefined);
    if (focus.current && focus.current === session) {
      details.current?.focus({ preventScroll: true });
      details.current?.scrollIntoView({ block: "nearest" });
      focus.current = undefined;
    }
  }, [session]);

  // The replay player reads the parent catalog. Publish changes there too,
  // including the first playable recording while analysis is still running.
  useEffect(() => {
    if (!events?.length) show(undefined);
    if (!events) return;
    const next = publication(events);
    const changed =
      published.current !== undefined && published.current !== next;
    published.current = next;
    if (changed && currentPage())
      void refresh().catch(() => {
        if (currentPage()) fail(new Error("Couldn’t refresh the team review."));
      });
  }, [events, refresh, currentPage]);

  function pick(id: string) {
    if (locked.current || (review && !already) || !currentPage()) return;
    if (session === id) {
      details.current?.focus();
      return;
    }
    focus.current = id;
    select(id);
  }

  function latest() {
    const state = client.getQueryState(options.queryKey);
    if (state?.status !== "success") return;
    return state.data?.events.find((e) => e.id === event?.id);
  }

  async function act(
    stage: "preview" | "save" | "watch",
    print?: IcePrint,
    start?: number,
    payer = asked,
  ) {
    if (!event || locked.current || !currentPage()) return;
    locked.current = true;
    // A change of payer asks from inside the dialog, which is not the opener.
    if (
      stage === "preview" &&
      !review &&
      document.activeElement instanceof HTMLElement
    )
      opener.current = document.activeElement;
    setStage(stage);
    fail(undefined);
    try {
      if (stage === "watch") {
        await refresh();
        if (!currentPage()) return;
        const current = latest();
        const wearer = current && print && currentPrint(current, print);
        if (
          !event.replay ||
          !listed(client, props, event.replay, event.id) ||
          !current ||
          !sameRecording(event, current) ||
          (print && !wearer) ||
          (start !== undefined &&
            (!wearer ||
              (!iceJumps(wearer, current.endsAt - current.startsAt).includes(
                start,
              ) &&
                !(
                  wearer.mine &&
                  iceHighlights(current).some((h) => h.example?.start === start)
                ))))
        ) {
          fail(new Error("Replay changed. Choose it again."));
          return;
        }
        if (print)
          watch(event.replay, start ?? print.at, print.number, print.color);
        else watch(event.replay);
        return;
      }
      // Keep an older poll from overwriting a successful write.
      await client.cancelQueries({ queryKey: options.queryKey, exact: true });
      if (!currentPage()) return;
      const current = latest();
      const action =
        stage === "preview"
          ? canStart(event) &&
            sameRecording(event, current) && {
              action: "preview" as const,
              id: crypto.randomUUID(),
              sessionId: event.id,
              ...(props.staff && { payer }),
            }
          : review && approval(review, current, props.staff);
      if (!action) {
        show(undefined);
        fail(new Error("Session changed. Open it again."));
        return;
      }
      // What each account has is read again beside every new price.
      if (stage === "preview")
        void client.invalidateQueries({
          queryKey: [...workspaceKey(props.guild), "credits", "left"],
        });
      const result = await request.mutateAsync(action);
      if (!currentPage()) return;
      if (result.preview) {
        if (result.preview.duplicate) await query.refetch();
        if (currentPage()) show({ event, preview: result.preview });
      } else {
        show(undefined);
        published.current = publication(result.saved.events);
        client.setQueryData(options.queryKey, result.saved);
        await refresh().catch(() => {
          if (currentPage())
            fail(new Error("Couldn’t refresh the team review."));
        });
      }
    } catch (e) {
      if (!currentPage()) return;
      show(undefined);
      fail(
        failure(
          e,
          stage === "watch"
            ? "Couldn’t open the replay."
            : stage === "preview"
              ? "Couldn’t check this session."
              : "Check the session before trying again.",
        ),
      );
      // A missing reply doesn't mean a write failed. Read back, never repeat it.
      if (stage !== "watch") await query.refetch();
    } finally {
      locked.current = false;
      setStage(undefined);
      // Also without an answer: it may have been charged.
      if (stage === "save")
        void client.invalidateQueries({
          queryKey: [...workspaceKey(props.guild), "credits"],
        });
    }
  }

  const again = () => void query.refetch();
  const list = events && events.length > 0 && (
    <Sessions
      events={events}
      selected={event?.id}
      busy={busy}
      fetching={query.isFetching}
      select={pick}
      refresh={again}
    />
  );

  const news = error ? (
    <Notice tone="error">{error.message}</Notice>
  ) : (
    stage === "watch" && <InFlight>Opening replay</InFlight>
  );

  function content() {
    if (query.error)
      return (
        <div className="hone-ice__alone">
          <Failure
            error={failure(query.error, "Couldn’t load open ice.")}
            retry={again}
          />
        </div>
      );
    if (!events)
      return (
        <div className="hone-ice__alone">
          <Pending />
        </div>
      );
    if (!events.length)
      return (
        <NoSessions>
          <FindIce {...props} />
          <Button disabled={query.isFetching} onClick={again}>
            Refresh
          </Button>
        </NoSessions>
      );
    return (
      <>
        <section
          className="hone-ice__details"
          ref={details}
          tabIndex={-1}
          aria-label="Session details"
        >
          {event ? (
            <Session
              key={JSON.stringify([event.id, event.replay, event.version])}
              event={event}
              busy={busy}
              checking={stage === "preview"}
              staff={props.staff}
              club={club?.name}
              left={account?.left}
              payers={payers}
              news={news}
              already={already ? () => show(undefined) : undefined}
              analyze={() => void act("preview")}
              camera={() => props.camera(event.id)}
              play={(print, start) => void act("watch", print, start)}
              match={(print) => {
                if (locked.current || review || !currentPage()) return;
                fail(undefined);
                if (document.activeElement instanceof HTMLElement)
                  opener.current = document.activeElement;
                show({ event, print });
              }}
            />
          ) : (
            <div className="hone-ice__alone">
              {news}
              <Empty>Session unavailable</Empty>
            </div>
          )}
        </section>
        {!pane && <Group name="Sessions">{list}</Group>}
        {review && !already && (
          <Confirm
            review={review}
            current={event}
            busy={busy}
            close={() => {
              if (!locked.current) show(undefined);
            }}
            submit={() => void act("save")}
            offline={!on}
            credits={() => {
              // A player's credits open beside this page; Rally's have their own.
              if (!props.staff) {
                show(undefined);
                return side.open(`credits/${props.team}`);
              }
              void navigate({
                to: "/apps/gameday/team/$view",
                params: { view: "settings" },
                search: {
                  ...search,
                  guild: props.guild,
                  team: props.team,
                  tab: CREDITS_TAB,
                },
              });
            }}
            account={account}
            payers={
              payers && priced
                ? {
                    ...payers,
                    value: busy ? asked : priced,
                    choose: (payer) => {
                      if (locked.current || payer === priced) return;
                      payers.choose(payer);
                      void act("preview", undefined, undefined, payer);
                    },
                  }
                : undefined
            }
            club={club}
          />
        )}
      </>
    );
  }
  const state = event && !already && standing(event, props.staff).state;
  const plain = state === "failed" || state === "held";
  return (
    <>
      <FilmStyles href={styles} />
      <Styles href={costStyles} />
      <PageBack onBack={onBack} disabled={busy} />
      <Place
        bare
        id="hone-ice"
        title="Open ice"
        paint={plusPaint}
        low={!events || (events.length > 0 && (!event || plain))}
      >
        <div className="hone-ice">{content()}</div>
      </Place>
      {pane && !query.error && events?.length !== 0 && (
        <Touches of="hone.ice" title="Open ice" paint={plusPaint} beside>
          {list || <Pending />}
        </Touches>
      )}
    </>
  );
}
