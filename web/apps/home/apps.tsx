import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import {
  Link,
  useLocation,
  useNavigate,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import {
  ArrowLeft,
  BookOpen,
  ChevronDown,
  KeyRound,
  Plus,
  RefreshCw,
  Share2,
  Smartphone,
  UserRound,
} from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Button, buttonClass } from "../../../packages/ui/src/buttons";
import { move, unseen } from "../../../packages/ui/src/motion";
import { Clock } from "../../../packages/ui/src/segment";
import { ACCESS_ERRORS, MY_APPS, MY_PROFILE } from "../../../src/copy";
import { PINNED_HOME } from "../../../src/core/app-head";
import {
  APP_DEFAULT_ACCENTS,
  APP_NAMES,
  interfaceMarkPath,
} from "../../../src/core/app-names";
import { directAppPath, pickServer } from "../../../src/core/app-selection";
import { HOME_ME } from "../../../src/core/player-paths";
import { hostMode, publicUrl } from "../../../src/hosts";
import { isSnowflake } from "../../../src/protocol";
import {
  ApiError,
  appHref,
  embedded,
  rememberedServer,
  rememberServer,
} from "../../client";
import { accountHref } from "../../hosts";
import { offlineOf } from "../../offline/attached";
import { useSignal } from "../../offline/signal";
import type { Search } from "../../router";
import account from "../../shell/account/account.css?url";
import accountBlock from "../../shell/account/block.css?url";
import { HomeAccount } from "../../shell/account/home";
import { needsSignal } from "../../shell/account/phone";
import { ThemeButton } from "../../shell/account/theme-button";
import { homeProfile } from "../../shell/account/words";
import { ServerChoice } from "../../shell/apps";
import { SideArea, useSide } from "../../shell/area";
import { Door } from "../../shell/door";
import door from "../../shell/door.css?url";
import { refusal } from "../../shell/failed";
import { leave } from "../../shell/history";
import { useOnline } from "../../shell/online";
import { useArrival } from "../../shell/place";
import place from "../../shell/place.css?url";
import signalStyle from "../../shell/signal.css?url";
import { Styles } from "../../shell/styles";
import { announceHoliday, useProductTheme } from "../../theme";
import { focusAfterDialog } from "../../ui";
import {
  ExternalLink,
  scopedSearch,
  signInUrl,
  useMembershipRefresh,
} from "../../workspace";
import { type Club, useAppDirectory } from "../directory";
import { SHARE_LINK, useHandoff, useSharePage } from "../page-actions";
import { APP_PRELOAD } from "../registry";
import { useAppChooser } from "../shell";
import apps from "./apps.css?url";
import { Cloth } from "./cloth";
import { factOf } from "./facts";
import { backKit, keepCloth } from "./kit";
import { HomeProfile, HomeProfileWait } from "./me";
import { homeSide, homeSides, noSides, preloadAccount } from "./sides";
import { Back } from "./sweater";

type State =
  "loading" | "apps" | "none" | "unavailable" | "error" | "lost" | "wait";

const MINUTE = 60_000;
/** The share of the screen's height a big word may take. */
const POSTERS: Partial<
  Record<State, { lines: [string, string]; cap: number }>
> = {
  none: { lines: ["No apps for", "this account"], cap: 0.24 },
  unavailable: { lines: ["Server", "unavailable"], cap: 0.27 },
  error: { lines: ["Couldn’t load", "your apps"], cap: 0.27 },
  lost: { lines: ["No", "signal"], cap: 0.23 },
  wait: { lines: ["Couldn’t load", "your apps"], cap: 0.27 },
};

const meSearch = (guild: string) => (now: Search) =>
  scopedSearch(now, guild, { side: undefined });

export function MyApps() {
  const search = useSearch({ strict: false });
  const router = useRouter();
  const navigate = useNavigate();
  const { list, allowed, clubs, error, outlines } = useAppDirectory();
  const requested = embedded ? undefined : search.guild;
  // My profile is its own page in this frame: nobody is sent on from it.
  const mine = useLocation({ select: ({ pathname }) => pathname === HOME_ME });
  // Path and query are read together. Back and forward move the path before `search` follows, and
  // My profile carries no `from`: read apart, a step between pages would send the person on.
  const onward = useLocation({
    select: ({ pathname, search }) =>
      (pathname === "/apps" || pathname === PINNED_HOME) &&
      (search as Search).from !== "app",
  });
  const here = mine ? HOME_ME : "/apps";
  const target =
    onward && list
      ? directAppPath(allowed, rememberedServer(), requested, embedded)
      : undefined;
  useEffect(() => {
    if (!target) return;
    // Hosts are split: the only app opens on its own host, not as a route of this one.
    if (!embedded && hostMode(location.hostname) !== "single")
      leave(publicUrl(target, location.origin), "replace");
    else router.history.replace(target);
  }, [router, target]);
  const status = error instanceof ApiError ? error.status : undefined;
  const signedOut = !embedded && status === 401;
  useEffect(() => {
    if (!signedOut) return;
    const path =
      location.pathname === PINNED_HOME
        ? PINNED_HOME
        : location.pathname === HOME_ME
          ? HOME_ME
          : "/apps";
    leave(signInUrl(path + location.search), "replace");
  }, [signedOut]);

  const selected = pickServer(clubs, rememberedServer(), requested);
  const guild = selected?.guildId;
  const refresh = useMembershipRefresh("apps", !!list && !guild);
  const signal = useSignal();
  const strip = useKeptStrip(signal);
  const outline =
    outlines && pickServer(outlines, rememberedServer(), requested);
  const known = selected ?? outline;
  const theme = useProductTheme(
    "launcher",
    known ? (known.identity?.jersey ?? null) : list || error ? null : undefined,
  );
  const kit = backKit(theme.choice, known?.identity?.jersey);
  // My profile is not the list of apps, so it carries the way to them that the apps have.
  const chooser = useAppChooser(undefined, theme, guild ?? "");
  // Without a list and without a signal there is nothing to wait for. A slow answer is no lost
  // signal: only the browser knows that there is none.
  const silent = !signal.on && !target && !list && status === undefined;
  const online = useOnline();
  const state: State = silent
    ? online
      ? "error"
      : "lost"
    : target || signedOut || (!list && !error)
      ? "loading"
      : error
        ? status === 429
          ? "wait"
          : "error"
        : selected
          ? "apps"
          : requested
            ? "unavailable"
            : "none";

  useEffect(() => {
    if (state === "apps") announceHoliday();
  }, [state]);
  const { look, style } = kit;
  // Past 14 letters a name needs the collar's room, past 24 a phone gives it a second line.
  const long = known?.name.length ?? 0;
  // A special theme and Lime are the same on everybody: they need no team to be known.
  const sewn =
    !!known || state !== "loading" || look === "edition" || look === "lime";
  useEffect(() => {
    if (state === "apps") keepCloth(theme.choice, look, style);
  }, [state, theme.choice, look, style]);

  const said = state === "error" ? refusal(error) || undefined : undefined;

  // What did not load for want of a signal loads when there is one.
  const failed = !!error && status !== 429;
  const held = useRef(false);
  useEffect(() => {
    if (!signal.on) held.current = failed;
    else if (held.current) {
      held.current = false;
      refresh();
    }
  }, [signal.on, failed, refresh]);

  const side = useSide().name;
  // A page that could not be read has nothing beside it.
  const sided = state !== "error" && state !== "lost" && state !== "wait";
  const sides = state === "apps" || state === "loading" ? homeSides : noSides;
  // My profile always holds the room beside it: whether this server has a team module is read after
  // the header is drawn, and releasing the room then would move the header.
  const [unread, setUnread] = useState(false);
  const beside = mine
    ? (state === "loading" || state === "apps") && !unread
    : Object.hasOwn(sides, side) && sided;
  const go = (id: string) => {
    rememberServer(id);
    void navigate({
      to: here,
      search: scopedSearch(search, id, { from: "app" }),
      replace: true,
      resetScroll: false,
    });
  };
  const client = useQueryClient();
  const guest = selected && homeProfile(selected) === "register";
  const handoff = useHandoff();
  const sharing = useSharePage();
  return (
    <div
      className="home-apps"
      data-no-bar=""
      // Until somebody knows the sweater it is the one the page arrived with (`cloth.css`).
      data-look={sewn ? kit.look : undefined}
      data-state={state}
      // The pane's room is held while the list loads, so nothing moves when the side arrives.
      data-pane-held={beside ? "" : undefined}
      style={sewn ? kit.style : undefined}
      data-long={long > 14 ? (long > 24 ? "two" : "") : undefined}
    >
      <Styles href={signalStyle} />
      <Styles href={place} />
      <Styles href={door} />
      <Styles href={apps} />
      {/* For what arrives with the list: a sheet asked for then would take the page away again. */}
      <Styles href={account} />
      <Styles href={accountBlock} />
      {/* Safari reads the color once per element: another yoke needs another one. */}
      <div className="home-apps__sky" aria-hidden="true">
        <i key={sewn ? JSON.stringify(style) : ""} />
      </div>
      {mine && chooser.dialog}
      <Door
        back={
          mine && (
            <Link
              to="/apps"
              search={(now) => scopedSearch(now, guild ?? "", { from: "app" })}
              aria-label={`Back to ${MY_APPS}`}
            >
              <ArrowLeft aria-hidden />
            </Link>
          )
        }
        switcher={
          mine
            ? {
                ref: chooser.button as RefObject<HTMLButtonElement | null>,
                open: chooser.open,
                onPress: chooser.show,
              }
            : undefined
        }
        signal={
          // Said once: the page itself says that it has no signal.
          unread || !list ? { ...strip, on: true, savedAt: undefined } : strip
        }
        server={
          // The line is held while the list loads, so the name does not move when it arrives.
          !list && !error && !silent ? (
            <span />
          ) : (
            clubs.length > 0 && (
              <ServerChoice
                key={clubs.map(({ guildId }) => guildId).join(":")}
                selected={selected}
                servers={clubs}
                onChange={go}
              />
            )
          )
        }
        actions={
          <>
            {state === "apps" && !guest && !mine && (
              <Link to={HOME_ME} search={meSearch(guild ?? "")}>
                <UserRound size={20} strokeWidth={2.3} aria-hidden />
                {MY_PROFILE}
              </Link>
            )}
            {state === "apps" && !embedded && (
              <Link {...homeSide("account", guild ?? "")} {...preloadAccount}>
                <KeyRound size={20} strokeWidth={2.3} aria-hidden />
                Account
              </Link>
            )}
            {/* The switcher holds the picker too, and both would open on one press. */}
            {!chooser.open && <ThemeButton theme={theme} end />}
            {state === "apps" && sharing && (
              <button
                type="button"
                className="home-apps__narrow"
                onClick={sharing.share}
              >
                <Share2 size={20} strokeWidth={2.3} aria-hidden />
                {SHARE_LINK}
              </button>
            )}
            {state === "apps" && handoff && (
              <a className="home-apps__narrow" href={handoff.href}>
                <Smartphone size={20} strokeWidth={2.3} aria-hidden />
                {handoff.label}
              </a>
            )}
          </>
        }
        footer={
          <nav className="shell-door__links" aria-label="Help">
            <ExternalLink href={appHref("/docs/start/apps")}>
              Guides
            </ExternalLink>
            <ExternalLink href={appHref("/terms")}>Terms</ExternalLink>
            <ExternalLink href={appHref("/privacy")}>Privacy</ExternalLink>
            <ExternalLink href="mailto:support@sharpen.here">
              support@sharpen.here
            </ExternalLink>
          </nav>
        }
      >
        {/* The slot is held while the list loads, so the header does not move when it arrives. */}
        {!embedded && !target && (
          <div className="home-apps__me">
            {(list || error || silent) && (
              <HomeAccount
                clubs={clubs}
                selected={selected}
                requested={requested}
                sided={sided}
                onSelect={go}
              />
            )}
          </div>
        )}
        {sharing?.dialog}
        {mine && state === "apps" ? (
          <HomeProfile
            guild={guild ?? ""}
            saved={() => void client.invalidateQueries({ queryKey: ["apps"] })}
            onUnread={setUnread}
          />
        ) : mine && state === "loading" ? (
          <HomeProfileWait guild={guild ?? ""} />
        ) : (
          <Page
            state={state}
            silent={silent}
            said={said}
            club={selected}
            outline={outline}
            guest={!!guest}
            requested={requested}
            choice={clubs.length > 0}
            installUrl={list?.installUrl}
            retry={silent ? signal.retry : refresh}
          />
        )}
        {/* Nothing is dropped from the address before the list has answered. */}
        {state !== "loading" && sided && <SideArea sides={sides} />}
      </Door>
    </div>
  );
}

/** A server that fails still counts as a signal. The list here is then the phone's copy, so the
 * strip stands and says when it was saved, until the server has answered with a list. */
function useKeptStrip(signal: ReturnType<typeof useSignal>) {
  const client = useQueryClient();
  const asking = useIsFetching({ queryKey: ["apps"] }) > 0;
  const [kept, setKept] = useState(false);
  // The copy stands before the first request is out. That is a wait, not a lost signal.
  const [asked, setAsked] = useState(false);
  if (asking && !asked) setAsked(true);
  // While a request is out, what was so before stays so.
  const next = signal.savedAt !== undefined && (asking ? kept : asked);
  if (next !== kept) setKept(next);
  // The page says when there is no signal. That it is back, the page itself shows.
  if (!next) return { ...signal, quiet: true };
  return {
    ...signal,
    quiet: true,
    on: false,
    retry: async () =>
      (await signal.retry()) &&
      offlineOf(client)?.signal.get().savedAt === undefined,
  };
}

function Page({
  state,
  silent,
  said,
  club,
  outline,
  guest,
  requested,
  choice,
  installUrl,
  retry,
}: {
  state: State;
  /** No answer came, and none may come: the first request can still be out. */
  silent: boolean;
  said?: string;
  club?: Club;
  /** While the list loads: the club as it was kept. Nothing of it is said. */
  outline?: Club;
  guest: boolean;
  requested?: string;
  choice: boolean;
  installUrl?: string;
  retry: () => unknown;
}) {
  const root: { current: HTMLDivElement | null } = useArrival("apps", MY_APPS);
  const asking = useIsFetching({ queryKey: ["apps"] }) > 0;
  // Then only what was pressed counts.
  const [pressed, setPressed] = useState(false);
  const busy = silent ? pressed : asking;
  const poster = POSTERS[state];
  // The answer to "Try again" is where the reader goes on: the first app, or the words that stayed.
  const asked = useRef<"pressed" | "sent">(undefined);
  useEffect(() => {
    if (!asked.current || state === "loading") return;
    if (busy) {
      asked.current = "sent";
      return;
    }
    if (asked.current !== "sent") return;
    asked.current = undefined;
    root.current
      ?.querySelector<HTMLElement>(
        state === "apps" ? ".home-apps__stripe" : "h1",
      )
      ?.focus();
  }, [busy, state, root]);
  // Access can go while the reader is on something that goes with it: they go on from the button.
  useEffect(() => {
    if (!poster || document.activeElement !== document.body) return;
    return focusAfterDialog(
      () =>
        root.current?.querySelector<HTMLElement>(
          ".home-apps__foot > :is(a, button:enabled)",
        ) ?? null,
      { preventScroll: true },
    );
  }, [poster, root]);
  const again = () => {
    asked.current = "pressed";
    setPressed(true);
    void Promise.resolve(retry()).finally(() => setPressed(false));
  };
  const loading = state === "loading";
  // The same sweater stays through the wait and after it: only what is sewn on arrives.
  return (
    <div
      ref={root}
      className="home-apps__page"
      aria-busy={loading || undefined}
      data-busy={(busy && !!poster) || undefined}
    >
      <p role="status" className="sr-only">
        {loading && `Loading ${MY_APPS}`}
      </p>
      <div className="home-apps__plane">
        <Cloth waiting={loading} />
        {loading ? (
          <div className="home-apps__you">
            <Back />
          </div>
        ) : poster ? (
          <>
            <div className="home-apps__you home-apps__blank">
              <Back />
            </div>
            <div className="home-apps__says">
              <Poster {...poster} />
            </div>
          </>
        ) : (
          <>
            <h1 className="sr-only" tabIndex={-1}>
              {MY_APPS}
            </h1>
            <div className="home-apps__you">
              {state === "apps" && (
                <Back
                  key={`${club?.guildId}:${club?.identity?.number}:${club?.identity?.unregistered}`}
                  name={club?.identity?.name}
                  number={club?.identity?.number ?? undefined}
                  loose={club?.identity?.unregistered}
                />
              )}
            </div>
          </>
        )}
        {guest && club && (
          <Link
            to={HOME_ME}
            search={meSearch(club.guildId)}
            className={buttonClass(
              { variant: "primary", size: "big" },
              "home-apps__join",
            )}
            onClick={needsSignal("Registering needs a signal")}
          >
            Register
          </Link>
        )}
        {loading && !outline?.rows.length ? (
          <Stitching />
        ) : loading || (state === "apps" && club) ? (
          <Hem club={club} outline={outline} />
        ) : (
          <Stitching bare />
        )}
      </div>
      {poster && (
        <Foot
          state={state}
          said={said}
          requested={requested}
          choice={choice}
          installUrl={installUrl}
          busy={busy}
          again={again}
        />
      )}
    </div>
  );
}

/** The biggest words that fit: as wide as the page, never taller than their share of the screen. */
function Poster({ lines, cap }: { lines: [string, string]; cap: number }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const big = heading.current;
    const box = big?.parentElement;
    if (!big || !box) return;
    const size = () => {
      const pad = getComputedStyle(box);
      const room =
        box.clientWidth -
        Number.parseFloat(pad.paddingLeft) -
        Number.parseFloat(pad.paddingRight);
      big.style.fontSize = "100px";
      const widest = Math.max(
        ...[...big.children].map((line) => (line as HTMLElement).offsetWidth),
      );
      // At a desk the collar rises to the right: a long line stays under it. On a turned phone
      // the button has to stand in the same view.
      const share =
        innerHeight <= 480 && innerWidth > innerHeight
          ? 0.24
          : (innerWidth >= 1100 ? Math.min(cap, 0.235) : cap) *
            (innerWidth >= 768 ? 1.3 : 1);
      const tallest = (innerHeight * share) / (0.8 * lines.length);
      big.style.fontSize = `${Math.floor(Math.min((room / widest) * 100, tallest) * 10) / 10}px`;
    };
    size();
    void document.fonts?.ready.then(size);
    addEventListener("resize", size);
    return () => removeEventListener("resize", size);
  }, [lines, cap]);
  return (
    <h1 ref={heading} className="home-apps__big" tabIndex={-1}>
      {/* One heading in two lines: the space between them is for those who hear it. */}
      <span>{lines[0]} </span>
      <span>{lines[1]}</span>
    </h1>
  );
}

const STITCHED = ["player", "gameday", "sharpening", "dashboard"] as const;

/** Where four apps would run round the sweater: only their stitching. `bare` is the page that has
 * none, where it lies low under the words; while it loads it stands where the apps will. */
function Stitching({ bare }: { bare?: boolean }) {
  return (
    <div
      className="home-apps__hem"
      data-stitched=""
      data-bare={bare ? "" : undefined}
      aria-hidden="true"
    >
      {STITCHED.map((app) => (
        <span
          key={app}
          className="home-apps__stripe"
          style={{ "--own": APP_DEFAULT_ACCENTS[app] } as CSSProperties}
        />
      ))}
    </div>
  );
}

/** The person's apps, as the stripes round the sweater. The stripes that were there last time run
 * round it at once, bare; the words come in where they stand. */
function Hem({ club, outline }: { club?: Club; outline?: Club }) {
  const search = scopedSearch(
    useSearch({ strict: false }),
    club?.guildId ?? "",
  );
  const hem = useRef<HTMLElement>(null);
  const rows = (club ?? outline)?.rows ?? [];
  const cut = rows.length > 0;
  useLayoutEffect(() => {
    if (!cut || unseen() || !hem.current) return;
    move(
      hem.current,
      // A special day's art stands just above or under the stripes and is wiped in with them.
      { clipPath: "inset(-80px 0 -80px 0)" },
      { from: { clipPath: "inset(-80px 100% -80px 0)" }, ms: 480 },
    );
  }, [cut]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the words of another club come in as the first ones did.
  useLayoutEffect(() => {
    if (unseen()) return;
    hem.current?.querySelectorAll(".home-apps__in").forEach((words, index) => {
      move(
        words,
        { opacity: 1, translate: "0 0" },
        {
          from: { opacity: 0, translate: "-10px 0" },
          ms: 320,
          delay: 40 + index * 45,
        },
      );
    });
  }, [club?.guildId]);
  const player = club?.rows.find(({ app }) => app.id === "player");
  return (
    <nav
      ref={hem}
      className="home-apps__hem"
      aria-label="Apps"
      aria-hidden={!club || undefined}
      data-count={rows.length}
      onKeyDown={(event) => {
        const step =
          event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
        if (!step) return;
        const links = [...event.currentTarget.querySelectorAll("a")];
        const next =
          links[links.indexOf(event.target as HTMLAnchorElement) + step];
        if (!next) return;
        event.preventDefault();
        next.focus();
      }}
    >
      {rows.map(({ app, server }, index, { length }) => {
        const own = {
          "--own": APP_DEFAULT_ACCENTS[app.id],
          "--at": (index + 0.5) / length - 0.5,
        } as CSSProperties;
        if (!club)
          return (
            <span key={app.id} className="home-apps__stripe" style={own} />
          );
        // Two apps can describe the same game. That fact is said once, beside Stride.
        const same =
          app.id === "gameday" && server.context === player?.server.context;
        const teams = server.teams?.map(({ name }) => name).join(" · ") ?? "";
        const context = !same
          ? server.context
          : teams === server.context
            ? ""
            : teams;
        const preload = APP_PRELOAD[app.id];
        const face = (
          <span className="home-apps__in" key={app.id}>
            <span
              className="home-apps__mark"
              aria-hidden="true"
              style={
                {
                  "--mark": `url("${interfaceMarkPath(app.id)}")`,
                } as CSSProperties
              }
            />
            <b>{APP_NAMES[app.id]}</b>
            <Waiting context={context} />
          </span>
        );
        return embedded && app.embedded === "browser" ? (
          <ExternalLink
            key={app.id}
            className="home-apps__stripe"
            data-app={app.id}
            style={own}
            href={appHref(
              `${app.route}?guild=${encodeURIComponent(club.guildId)}`,
            )}
          >
            {face}
          </ExternalLink>
        ) : (
          <Link
            key={app.id}
            className="home-apps__stripe"
            data-app={app.id}
            style={own}
            to={app.route}
            search={search}
            onPointerEnter={() => void preload?.()}
            onFocus={() => void preload?.()}
          >
            {face}
          </Link>
        );
      })}
    </nav>
  );
}

function Waiting({ context }: { context: string }) {
  const fact = factOf(context);
  if (!fact) return null;
  return (
    <span className="home-apps__fact">
      {fact.about && <small>{fact.about}</small>}
      <span>
        <span className="home-apps__words">{fact.words}</span>{" "}
        {fact.clock && <Clock {...fact.clock} />}
      </span>
    </span>
  );
}

const ADDING = "Adding Sharpen needs a signal";

/** What can be done when there is no app to open. */
function Foot({
  state,
  said,
  requested,
  choice,
  installUrl,
  busy,
  again,
}: {
  state: State;
  said?: string;
  requested?: string;
  choice: boolean;
  installUrl?: string;
  busy: boolean;
  again: () => void;
}) {
  const waiting = useMinute(state === "wait" && !busy);
  const lost = state === "unavailable";
  const pick = lost && choice;
  const add = !pick && (state === "none" || lost);
  const install = !embedded && installUrl ? new URL(installUrl) : undefined;
  if (install && requested && isSnowflake(requested)) {
    install.searchParams.set("guild_id", requested);
    install.searchParams.set("disable_guild_select", "true");
  }
  const why =
    state === "none"
      ? "Ask your Captain or manager for a role in Discord."
      : lost
        ? "Sharpen isn’t in this server, or you have no role there."
        : waiting
          ? ACCESS_ERRORS.limited
          : said;
  return (
    <div className="home-apps__foot" data-why={why ? "" : undefined}>
      {why && (
        <p
          className="home-apps__why"
          role={waiting || said ? "alert" : undefined}
        >
          {why}
        </p>
      )}
      {pick ? (
        <Button
          variant="primary"
          size="big"
          wide
          onClick={(event) =>
            event.currentTarget
              .closest(".shell-door")
              ?.querySelector<HTMLElement>(".shell-door__server button")
              ?.click()
          }
        >
          Choose a server
          <ChevronDown aria-hidden />
        </Button>
      ) : install && add ? (
        <ExternalLink
          className={buttonClass({
            variant: "primary",
            size: "big",
            wide: true,
          })}
          href={install.href}
          onClick={needsSignal(ADDING)}
        >
          <Plus aria-hidden />
          Add Sharpen
        </ExternalLink>
      ) : (
        <Button
          variant="primary"
          size="big"
          wide
          disabled={waiting || busy}
          onClick={again}
        >
          <RefreshCw aria-hidden />
          Try again
        </Button>
      )}
      <div className="home-apps__acts">
        {install && pick && (
          <ExternalLink href={install.href} onClick={needsSignal(ADDING)}>
            <Sign>
              <Plus />
            </Sign>
            Add Sharpen
          </ExternalLink>
        )}
        {(pick || (install && add)) && (
          <button type="button" disabled={busy} onClick={again}>
            <Sign>
              <RefreshCw />
            </Sign>
            Try again
          </button>
        )}
        {(state === "none" || lost) && (
          <ExternalLink href={appHref("/docs/start/apps")}>
            <Sign>
              <BookOpen />
            </Sign>
            App guide
          </ExternalLink>
        )}
        {!embedded &&
          (state === "none" || lost ? (
            <Link {...homeSide("account", requested ?? "")} {...preloadAccount}>
              <Sign>
                <KeyRound />
              </Sign>
              Account
            </Link>
          ) : (
            <a
              href={accountHref(requested ?? "")}
              onClick={needsSignal("Account needs a signal")}
            >
              <Sign>
                <KeyRound />
              </Sign>
              Account
            </a>
          ))}
      </div>
    </div>
  );
}

const Sign = ({ children }: { children: ReactNode }) => (
  <span aria-hidden="true">{children}</span>
);

/** True for a minute from the moment it begins. */
function useMinute(on: boolean) {
  const [over, setOver] = useState(false);
  useEffect(() => {
    if (!on) return;
    setOver(false);
    const timer = setTimeout(() => setOver(true), MINUTE);
    return () => clearTimeout(timer);
  }, [on]);
  return on && !over;
}
