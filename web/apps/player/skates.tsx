import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { QrCode, X } from "lucide-react";
import {
  type MouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ConfirmDialog, Failure } from "../../../packages/ui/src";
import { paintProps } from "../../../packages/ui/src/paint";
import { SCAN_STICKER, SCAN_STICKER_OTHER } from "../../../src/copy";
import { moduleOn } from "../../../src/core/module-registry";
import { HOLLOW_CATALOG } from "../../../src/hollows";
import { playerPaths } from "../../routes";
import { Failed, useFailedPaint, useNoSignal } from "../../shell/failed";
import { useFrame } from "../../shell/frame";
import { useBackCloses } from "../../shell/layers";
import { Place } from "../../shell/place";
import { Touches } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { useTourPlan } from "../../tour/context";
import { usePageDetail } from "../../use-page-search";
import { useWorkspace } from "../../workspace";
import {
  homeQuery,
  type PlayerSharpening,
  type Read,
  type SharpeningReservation,
  sharpeningQuery,
} from "./api";
import { usePlayerIdentity } from "./app";
import {
  clock,
  clubSearch,
  dateShort,
  GameClock,
  PlayerLoading,
  useNow,
  useWrite,
} from "./shared";
import { SkateLogView } from "./skate-log-view";
import { ChangeDeck } from "./skates/change";
import {
  bookable,
  type Deck,
  type Refusal,
  type Sheet,
  type Skates,
  SkatesProvider,
} from "./skates/context";
import { Elsewhere, FormRefused } from "./skates/deck-parts";
import { Hero, HeroWaits } from "./skates/hero";
import { HomeDeck } from "./skates/home";
import { askingOf, RequestDeck } from "./skates/request";
import { ReserveDeck } from "./skates/reserve";
import { EverythingElse, PageRows, Stall } from "./skates/rest";
import { type LogState, useSkateLog } from "./skates/use-skate-log";
import { unreadZone } from "./skates/zone";
import styles from "./skates.css?url";
import rest from "./skates-rest.css?url";

const TITLE = "My skates";

/** Below 1100 px the page itself holds all of it, and no "Details" is needed. */
function Beside({ children }: { children: ReactNode }) {
  const { pane } = useFrame();
  if (!pane) return null;
  return (
    <Touches of="skates" title={TITLE}>
      {children}
    </Touches>
  );
}

export function SharpeningPage() {
  const { guild } = useWorkspace();
  const query = useQuery({ ...sharpeningQuery(guild), retry: false });
  const { data } = query;
  // How many teams I have decides what a session says: the page waits for it, once.
  const who = usePlayerIdentity();
  const [drawn, setDrawn] = useState("");
  const quiet = drawn !== guild && who.isLoading;
  if (data && !quiet && drawn !== guild) setDrawn(guild);
  return (
    <>
      <Styles href={styles} />
      <Styles href={rest} />
      {data && !quiet ? (
        <GameClock value={data.serverClock}>
          <Loaded key={guild} data={data} />
        </GameClock>
      ) : query.isError ? (
        <Unread
          key={guild}
          error={query.error}
          retry={() => void query.refetch()}
        />
      ) : (
        <Waits />
      )}
    </>
  );
}

/** The page while it is read: the pair in its holder on the ice, and the lines under it. */
function Waits() {
  return (
    <>
      <Place id="skates" title={TITLE} paint="accent" bare>
        <div className="stride-skates">
          <HeroWaits />
          <div className="stride-skates__page stride-skates__wait">
            <PlayerLoading hero={false} />
          </div>
        </div>
      </Place>
      <Beside>{null}</Beside>
    </>
  );
}

/** Why a scanned skate sticker ended up here, until it is closed. */
function Sticker() {
  const search = useSearch({ strict: false }) as { sticker?: string };
  const navigate = useNavigate();
  if (search.sticker !== "mine" && search.sticker !== "other") return null;
  return (
    <div className="stride-skates__sticker" role="status">
      <QrCode aria-hidden />
      <p>{search.sticker === "mine" ? SCAN_STICKER : SCAN_STICKER_OTHER}</p>
      <button
        type="button"
        aria-label="Close"
        onClick={() =>
          void navigate({
            to: ".",
            search: { ...search, sticker: undefined },
            replace: true,
          })
        }
      >
        <X aria-hidden />
      </button>
    </div>
  );
}

/** Cancels a slot. What the shop says no to stays in the question. */
function CancelSlot({
  slot,
  open,
  zone,
  last,
  onClose,
}: {
  slot: SharpeningReservation;
  /** The last read still lets me cancel it. */
  open: boolean;
  zone: string;
  /** Nothing else can be reserved once it is gone. */
  last: boolean;
  onClose: () => void;
}) {
  const { write, isBusy } = useWrite();
  const [error, setError] = useState<Error>();
  const at = slot.at ?? slot.startsAt;
  const day = dateShort(at, zone);
  const time = slot.at === null ? "" : `, ${clock(slot.at, zone)}`;
  return (
    <ConfirmDialog
      title="Cancel your slot?"
      confirm="Cancel slot"
      cancel="Keep slot"
      tone="danger"
      busy={isBusy("cancel")}
      disabled={!open}
      onClose={onClose}
      onConfirm={async () => {
        setError(undefined);
        const outcome = await write(
          "cancel",
          "cancel-reservation",
          { sessionId: slot.sessionId, slot: slot.slot },
          { inlineFailure: true, recheck: true, waitForRead: true },
        );
        if (outcome.ok) {
          onClose();
          outcome.notify("Slot cancelled");
        } else if (outcome.kind === "failed" || outcome.kind === "changed")
          setError(new Error(outcome.message));
      }}
    >
      <p>
        Slot {slot.slot}, {day}
        {time}
      </p>
      {last && <p>No other session is open</p>}
      {slot.at !== null && <Elsewhere at={slot.at} zone={zone} />}
      <FormRefused error={error} />
    </ConfirmDialog>
  );
}

/** Refusals that a fresh read does not show, by the words the shop answers with. */
const ENDED: Record<string, string> = {
  "Your sharpening for this event is already recorded.": "Sharpened",
  "Offer ended": "Offer ended",
};

/** The log and its forms over the page. A shortcut names what is to be opened,
    and the open list has an address, so Back and Forward find it. */
function useLogLayer(log: LogState) {
  const { guild } = useWorkspace();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const detail = usePageDetail("skates");
  const search = useSearch({ strict: false }) as {
    skates?: string;
    pair?: string;
  };
  const navigate = useNavigate();
  const shortcut: Sheet | null =
    search.skates === "history"
      ? { is: "log" }
      : search.skates === "log"
        ? log.log?.pairs.length
          ? { is: "skate", pairId: search.pair }
          : { is: "pair", next: "skate" }
        : null;
  return {
    shown:
      sheet ??
      (log.status === "ready" || log.status === "stale" ? shortcut : null),
    open: (next: Sheet) => {
      if (next.is !== "log") return setSheet(next);
      setSheet(null);
      detail.open("history");
    },
    /** A form saved: back to the list it was opened from, or closed. */
    done: () => (search.skates === "history" ? setSheet(null) : close()),
    close,
  };
  function close() {
    setSheet(null);
    if (!search.skates) return;
    if (search.skates === "history") detail.close();
    else
      void navigate({
        to: playerPaths.sharpening,
        search: clubSearch(guild),
        replace: true,
        resetScroll: false,
      });
  }
}

/** A deck takes the place of what was pressed, so the focus goes with it: to
 * the new deck's name, and on the way back to the button that opened it. */
function useDeckFocus(deck: Deck["is"]) {
  const root = useRef<HTMLDivElement>(null);
  const opener = useRef("");
  const was = useRef(deck);
  useEffect(() => {
    if (was.current === deck) return;
    was.current = deck;
    const page = root.current;
    const at = document.activeElement;
    if (!page || (at && at !== document.body)) return;
    const target =
      deck === "home"
        ? [...page.querySelectorAll<HTMLElement>(PRESSED)].find(
            (el) => nameOf(el) === opener.current,
          )
        : page.querySelector<HTMLElement>("h2");
    if (!target) return;
    if (target.matches("h2")) target.tabIndex = -1;
    target.focus({ preventScroll: true });
  }, [deck]);
  const pressed = useCallback((event: MouseEvent) => {
    const button = (event.target as Element).closest(PRESSED);
    if (was.current === "home" && button) opener.current = nameOf(button);
  }, []);
  return { root, pressed };
}

const PRESSED = "button, a[href]";
const nameOf = (el: Element) =>
  el.getAttribute("aria-label") ?? el.textContent ?? "";

/** The first read failed. The log is on this device, so it stays usable. */
function Unread({ error, retry }: { error: unknown; retry: () => void }) {
  const { guild } = useWorkspace();
  const log = useSkateLog();
  const layer = useLogLayer(log);
  const [held, hold] = useState<string>();
  const [now] = useState(() => Math.floor(Date.now() / 1000));
  const zone = unreadZone(usePlayerIdentity().data?.timeZone);
  const pairs = log.log?.pairs ?? [];
  const pairId = (pairs.find(({ id }) => id === held) ?? pairs[0])?.id;
  const kept = pairs.length > 0;
  const lost = useFailedPaint();
  const nothing = () => {};
  const skates: Skates = {
    data: {
      csrf: "",
      guildId: guild,
      viewer: { discordId: "" },
      registered: true,
      saved: null,
      current: null,
      hollows: [],
      sessions: [],
      reservations: [],
      requests: [],
      history: [],
      timeZone: zone,
      now,
    },
    now,
    zone,
    namesZone: true,
    log,
    pairId,
    hold,
    booked: [],
    sessions: [],
    available: [],
    onSkates: null,
    want: "",
    setWant: nothing,
    told: "",
    setTold: nothing,
    games: new Map(),
    deck: { is: "home" },
    go: nothing,
    busy: false,
    setBusy: nothing,
    refusal: null,
    setRefusal: nothing,
    open: layer.open,
    cancel: nothing,
  };
  return (
    <SkatesProvider value={skates}>
      <Place id="skates" title={TITLE} paint={lost} bare>
        <div className="stride-skates is-unread">
          <Sticker />
          <div className="stride-skates__failed" {...paintProps(lost)}>
            <Failed
              under
              scene="unread"
              what={TITLE}
              error={error}
              retry={retry}
            />
          </div>
          {kept && (
            <div className="stride-skates__page">
              <EverythingElse />
            </div>
          )}
        </div>
      </Place>
      {kept && (
        <Beside>
          <EverythingElse />
        </Beside>
      )}
      {layer.shown && log.log && (
        <SkateLogView {...layer} sheet={layer.shown} />
      )}
    </SkatesProvider>
  );
}

function Loaded({ data: read }: { data: Read<PlayerSharpening> }) {
  const [ended, setEnded] = useState<Record<string, string>>({});
  const data = useMemo(
    () => ({
      ...read,
      sessions: read.sessions.map((session) => ({
        ...session,
        ended: ended[session.id],
      })),
    }),
    [read, ended],
  );
  const { guild } = useWorkspace();
  const teamOn = moduleOn(useWorkspace(), "team");
  const silent = useNoSignal();
  const now = useNow(data.serverClock, 30_000);
  const zone = data.timeZone;
  const log = useSkateLog(read);
  const layer = useLogLayer(log);
  const home = useQuery({
    ...homeQuery(guild),
    retry: false,
    enabled: teamOn,
  }).data;
  const [held, hold] = useState<string>();
  const [deck, setDeck] = useState<Deck>({ is: "home" });
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [cancelling, setCancelling] = useState<SharpeningReservation | null>(
    null,
  );
  const current = data.current?.id ?? null;
  const [picked, setWant] = useState<string>();
  const [told, setTold] = useState("");
  const [asked, setAsking] = useState("");
  const available = useMemo(
    () =>
      HOLLOW_CATALOG.filter(({ id }) =>
        data.hollows.some((hollow) => hollow.available && hollow.id === id),
      ),
    [data.hollows],
  );
  const booked = [...data.reservations].sort(
    (a, b) => (a.at ?? a.startsAt) - (b.at ?? b.startsAt),
  );
  const sessions = data.sessions
    .map((session) => (teamOn ? session : { ...session, game: null }))
    .filter(
      ({ id, mine }) =>
        !mine && !booked.some(({ sessionId }) => sessionId === id),
    )
    .sort((a, b) => a.startsAt - b.startsAt);
  const games = useMemo(
    () =>
      new Map(
        [
          home?.lastGame,
          home?.hero?.game,
          ...(home?.stream ?? []).map((item) =>
            item.kind === "game" ? item.game : null,
          ),
        ]
          .filter((game) => !!game)
          .map((game) => [game.id, game]),
      ),
    [home],
  );
  const pairs = log.log?.pairs ?? [];
  const pairId = (pairs.find(({ id }) => id === held) ?? pairs[0])?.id;

  const go = useCallback((next: Deck) => setDeck(next), []);
  const focus = useDeckFocus(deck.is);
  // Each deck begins at the blade it is about.
  useLayoutEffect(() => {
    if (deck.is !== "home") window.scrollTo(0, 0);
  }, [deck.is]);
  useBackCloses(deck.is !== "home", () => go({ is: "home" }));

  const skates: Skates = {
    data: teamOn
      ? data
      : {
          ...data,
          sessions: data.sessions.map((session) => ({
            ...session,
            game: null,
          })),
        },
    now,
    zone,
    log,
    pairId,
    hold,
    booked,
    sessions,
    available,
    onSkates: current,
    want: picked ?? data.saved?.id ?? current ?? "",
    setWant,
    told,
    setTold,
    games,
    deck,
    go: (next) => {
      // A slot that is changed starts from its own hollow.
      if (next.is === "change" && next.slot) setWant(next.slot.hollowId);
      if (next.is === "home") setWant(undefined);
      setRefusal(null);
      go(next);
    },
    busy,
    setBusy,
    refusal,
    setRefusal: (next) => {
      const why = next && ENDED[next.words];
      if (why && next.session)
        setEnded((was) => ({ ...was, [next.session as string]: why }));
      setRefusal(next);
    },
    open: layer.open,
    cancel: setCancelling,
  };
  const asking = askingOf(asked, skates);

  const existing = data.reservations.find(
    ({ canChange, canCancel }) => canChange || canCancel,
  );
  const opening =
    !existing && available.length
      ? sessions.find((session) => bookable(session, now))
      : undefined;
  useTourPlan(
    "strideSlot",
    !data.registered
      ? { steps: [] }
      : existing
        ? {
            subject: existing.sessionId,
            steps: [
              existing.canChange && existing.canCancel
                ? "player-reservation"
                : existing.canChange
                  ? "player-change-only"
                  : "player-cancel-only",
            ],
          }
        : opening && (deck.is !== "reserve" || deck.sessionId === opening.id)
          ? {
              subject: opening.id,
              steps: [
                "player-reserve",
                "player-slot-time",
                "player-slot-hollow",
              ],
            }
          : { steps: [] },
  );

  // What the shop says now, when a refusal brought a fresh read.
  const mine =
    cancelling &&
    booked.find(
      ({ sessionId, slot }) =>
        sessionId === cancelling.sessionId && slot === cancelling.slot,
    );
  return (
    <SkatesProvider value={skates}>
      <Place id="skates" title={TITLE} paint="accent" bare>
        <div
          ref={focus.root}
          className="stride-skates"
          onClickCapture={focus.pressed}
        >
          <Hero asking={asking} />
          {deck.is === "home" && <Sticker />}
          {deck.is === "home" &&
            (log.status === "broken" ||
              (log.status === "stale" && !silent)) && (
              <Failure
                error={
                  new Error(
                    log.status === "broken"
                      ? "Can’t open the skate log on this device."
                      : "Couldn’t update the skate log.",
                  )
                }
                retry={log.retry}
              />
            )}
          {deck.is === "home" && <HomeDeck />}
          {deck.is === "reserve" && <ReserveDeck sessionId={deck.sessionId} />}
          {deck.is === "change" && <ChangeDeck {...deck} />}
          {deck.is === "request" && (
            <RequestDeck hollow={asking} setHollow={setAsking} />
          )}
          {deck.is === "home" && (
            <div className="stride-skates__page">
              <PageRows />
              <EverythingElse />
            </div>
          )}
        </div>
      </Place>
      <Beside>
        <Stall />
        <EverythingElse />
      </Beside>
      {cancelling && (
        <CancelSlot
          slot={mine ?? cancelling}
          open={Boolean(mine?.canCancel)}
          zone={zone}
          last={
            !data.sessions.some((session) =>
              bookable(
                session.id === (mine ?? cancelling).sessionId
                  ? { ...session, mine: false, full: false }
                  : session,
                now,
              ),
            )
          }
          onClose={() => setCancelling(null)}
        />
      )}
      {layer.shown && log.log && (
        <SkateLogView {...layer} sheet={layer.shown} />
      )}
    </SkatesProvider>
  );
}
