import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { ChevronLeft, RotateCw } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Empty,
  IconButton,
  InFlight,
  Notice,
  Pending,
} from "../../../../packages/ui/src";
import { ICE_JERSEY } from "../../../../src/copy";
import {
  type IcePrint,
  iceHighlights,
  iceJumps,
} from "../../../../src/team/coaching/ice-api";
import { ApiError, workspaceKey } from "../../../client";
import { useSignal } from "../../../offline/signal";
import { useSide } from "../../../shell/area";
import { PageBack } from "../../../shell/back";
import { Failure } from "../../../ui";
import { useCurrentPage } from "../../../use-current-page";
import { useAccount, useClub } from "../cost-sheet";
import type { Payer } from "../credit-view";
import { CREDITS_TAB } from "../credits";
import { iceAction, iceQuery, listed, type Scope } from "./api";
import styles from "./ice.css?url";
import {
  approval,
  canStart,
  currentPrint,
  publication,
  type Review,
  sameRecording,
} from "./model";
import { keepPayer, lastPayer } from "./payer";
import { Confirm, Session, Sessions } from "./session";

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
  const [asked, ask] = useState<Payer>(() => lastPayer(props));
  const team = useAccount(props, "team");
  const own = useAccount(props, "player");
  const priced = review && "preview" in review && review.preview.payer;
  const account = priced === "player" ? own : team;
  const club = useClub(props);
  const [error, fail] = useState<Error>();
  const events =
    !query.error && query.isFetchedAfterMount ? query.data?.events : undefined;
  const event =
    session !== undefined ? events?.find((e) => e.id === session) : events?.[0];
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
    if (locked.current || review || !currentPage()) return;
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

  function content() {
    if (query.error)
      return (
        <Failure
          error={failure(query.error, "Couldn’t load open ice.")}
          retry={() => void query.refetch()}
        />
      );
    if (!events) return <Pending />;
    if (!events.length) return <Empty>No recent sessions.</Empty>;
    return (
      <div className="hi-workspace">
        <section
          className="hi-details"
          ref={details}
          tabIndex={-1}
          aria-label="Session details"
        >
          {event ? (
            <Session
              event={event}
              busy={busy}
              checking={stage === "preview"}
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
            <Empty>Session unavailable.</Empty>
          )}
          {stage === "watch" && <InFlight>Opening replay</InFlight>}
          {error && <Notice tone="error">{error.message}</Notice>}
        </section>
        <Sessions
          events={events}
          selected={event?.id}
          busy={busy}
          select={pick}
        />
        {review && (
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
              props.staff && priced
                ? {
                    value: busy ? asked : priced,
                    team,
                    own,
                    choose: (payer) => {
                      if (locked.current || payer === priced) return;
                      ask(payer);
                      keepPayer(props, payer);
                      void act("preview", undefined, undefined, payer);
                    },
                  }
                : undefined
            }
            club={club}
          />
        )}
      </div>
    );
  }
  return (
    <div className="app-content hone-ice">
      {styles && <link rel="stylesheet" href={styles} precedence="hone-ice" />}
      <header className="hi-heading">
        <PageBack onBack={onBack} disabled={busy}>
          <IconButton
            label="Back"
            variant="quiet"
            disabled={busy}
            onClick={onBack}
          >
            <ChevronLeft size={22} aria-hidden />
          </IconButton>
        </PageBack>
        <h1>Open ice</h1>
        <IconButton
          label="Refresh"
          variant="quiet"
          disabled={busy || query.isFetching}
          onClick={() => void query.refetch()}
        >
          <RotateCw size={18} aria-hidden />
        </IconButton>
      </header>
      <p className="hi-info">{ICE_JERSEY}</p>
      {content()}
    </div>
  );
}
