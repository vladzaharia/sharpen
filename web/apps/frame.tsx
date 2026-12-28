import { useQuery } from "@tanstack/react-query";
import { useLocation } from "@tanstack/react-router";
import { ChevronLeft, Share2 } from "lucide-react";
import {
  createContext,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { Portal } from "../../packages/ui/src";
import type { Paint } from "../../packages/ui/src/paint";
import type { TeamColor } from "../../src/core/theme";
import type { Job } from "../../src/shell/jobs";
import { appsQuery, embedded } from "../client";
import { useSignal } from "../offline/signal";
import type { TeamPicker } from "../shell/account/choices";
import {
  ACCOUNT_TITLE,
  AccountDoor,
  AccountTheme,
} from "../shell/account/context";
import { SideArea, type Sides } from "../shell/area";
import type { Tool } from "../shell/header";
import { Place, useArrival } from "../shell/place";
import { Shell, type ShellProps } from "../shell/shell";
import { useHeaderMenu } from "./header-menu";
import { IconUnlock } from "./icon-unlock";
import { NamedPage } from "./named";
import { SHARE_LINK, useSharePage } from "./page-actions";
import {
  GeneralTools,
  type HeaderTeam,
  SettingsTarget,
  staysInApp,
  useAppChooser,
  useAppTheme,
} from "./shell";

/** What a page tells the frame it stands in. */
type PageFacts = {
  /** The team of the page, for the header. */
  team?: HeaderTeam & { id?: string; guildId?: string };
  /** The choice of teams in My account, when the page has its own. */
  teamPicker?: TeamPicker;
  /** The team whose colors it takes. Null for none, missing for the one in the header. */
  themeTeamId?: string | null;
  teamLoading?: boolean;
  /** The menu entry that is lit, where the address alone does not tell. */
  marked?: string;
};
const NOTHING: PageFacts = {};
const Tell = createContext<(facts: PageFacts) => void>(() => {});
export const PageTells = Tell.Provider;

/** What the page now shown has told. */
export function usePageFacts() {
  const [facts, tell] = useState(NOTHING);
  return { facts, tell };
}

/** Says who the page is about, for the header and its colors. */
export function useTell(facts: PageFacts) {
  const tell = useContext(Tell);
  const latest = useRef(facts.teamPicker);
  useLayoutEffect(() => {
    latest.current = facts.teamPicker;
  });
  // A page says all of it at every render. Only another word is news: functions are asked for later.
  const key = JSON.stringify(facts);
  useLayoutEffect(() => {
    const { teamPicker, ...own } = JSON.parse(key) as PageFacts;
    tell({
      ...own,
      ...(teamPicker && {
        teamPicker: {
          ...teamPicker,
          select: (id, close) => latest.current?.select(id, close),
          next: (id) => latest.current?.next?.(id),
        },
      }),
    });
  }, [key, tell]);
  useLayoutEffect(() => () => tell(NOTHING), [tell]);
}

/** The shell with what every app opens from it: other apps, My account, the link of the page. */
const NO_SIDES: Sides = {};

export function AppFrame({
  jobs,
  themeTeams,
  themeTeamId,
  account,
  sides = NO_SIDES,
  tools = [],
  children,
  ...shell
}: Omit<ShellProps, "switcher" | "account" | "signal" | "jobs"> & {
  jobs?: Job[];
  /** Undefined until they are read. */
  themeTeams?: readonly TeamColor[];
  themeTeamId?: string | null;
  /** The account center. The number in the header opens it. */
  account: ReactNode;
  /** What opens beside whichever page the person is on. */
  sides?: Sides;
}) {
  const { app } = shell;
  const { theme, granted } = useAppTheme({ app, themeTeams, themeTeamId });
  const signal = useSignal();
  const chooser = useAppChooser(app, theme);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useHeaderMenu();
  const [slot, attach] = useState<HTMLFieldSetElement | null>(null);
  const page = useSharePage();
  const stays = staysInApp(app);
  // The list as it was read for the menu: a menu of one app is none. Until it is known the menu stands.
  // One app is asked about again: whoever became a Captain since has two.
  const known = useQuery({
    ...appsQuery(),
    enabled: ({ state }) => !stays && state.data?.apps.length === 1,
  }).data?.apps;
  const alone = !stays && known?.length === 1 && known[0]?.id === app;
  const installed = !embedded && stays && granted;
  const share: Tool[] =
    page && installed
      ? [{ name: SHARE_LINK, sign: <Share2 />, onPress: page.share }]
      : [];
  return (
    <SettingsTarget.Provider value={{ slot, attach }}>
      <AccountDoor.Provider value={{ anchor: button, menu, alone }}>
        <Shell
          {...shell}
          jobs={jobs}
          signal={signal}
          tools={[...tools, ...share]}
          switcher={
            stays || alone
              ? undefined
              : {
                  ref: chooser.button as RefObject<HTMLButtonElement | null>,
                  open: chooser.open,
                  onPress: chooser.show,
                }
          }
          account={{
            ref: button,
            open: menu.active === ACCOUNT_TITLE,
            onPress: () => menu.show(ACCOUNT_TITLE),
          }}
        >
          {children}
          <SideArea sides={sides} />
          {chooser.guides}
          <AccountTheme.Provider value={theme}>{account}</AccountTheme.Provider>
        </Shell>
      </AccountDoor.Provider>
      {!stays && chooser.dialog}
      {installed && page?.dialog}
      {installed && theme.canChangeIcon && (
        <IconUnlock
          key={app}
          anchor={button}
          theme={theme}
          enabled={!chooser.open}
        />
      )}
      {slot && !chooser.open && (
        <Portal container={slot}>
          <GeneralTools
            app={app}
            theme={theme}
            openGuides={chooser.openGuides}
          />
        </Portal>
      )}
    </SettingsTarget.Provider>
  );
}

/** A page from before the redesign, inside the new frame. */
export function OldPage({
  title,
  kind = "low",
  paint = kind === "bare" ? "black" : "accent",
  sign,
  fact,
  actions,
  back,
  className = "",
  wide,
  place,
  named,
  children,
  ...facts
}: PageFacts & {
  title: string;
  /** Low under its name, up to the edges with its name only spoken, or with a heading of its own. */
  kind?: "low" | "bare" | "own";
  /** What the name of a low page stands on: the field that lies under the header. */
  paint?: Paint;
  sign?: ReactElement;
  /** Beside the name, such as a count. */
  fact?: ReactNode;
  actions?: ReactNode;
  /** It has panes of its own and takes all the room. */
  wide?: boolean;
  /** The address it stands for, where one frame goes from page to page. */
  place?: string;
  /** Its own heading is its name. */
  named?: boolean;
  /** Back to the page this one belongs to. On a phone the header has it. */
  back?: (sign: ReactNode) => ReactNode;
  className?: string;
  children: ReactNode;
}) {
  useTell(facts);
  const pathname = useLocation({ select: (location) => location.pathname });
  // What is shown while the next page loads is still this one.
  const [first] = useState(pathname);
  const id = `${place ?? first} ${title}`;
  const inside = (
    <div
      className={`old-page ${kind === "low" ? "" : "old-page--own "}${className}`}
    >
      {back?.(<ChevronLeft size={18} aria-hidden />)}
      {children}
    </div>
  );
  if (kind === "own")
    return (
      <OwnHeading id={id} title={title} named={named}>
        {inside}
      </OwnHeading>
    );
  return (
    <NamedPage value={true}>
      <Place
        id={id}
        title={title}
        paint={paint}
        low={kind === "low" || kind === "bare"}
        bare={kind === "bare"}
        wide={wide}
        sign={sign}
        fact={fact}
        action={actions}
      >
        {inside}
      </Place>
    </NamedPage>
  );
}

/** The screen's heading says more than the name of the place, such as a person's name. */
function OwnHeading({
  id,
  title,
  named,
  children,
}: {
  id: string;
  title: string;
  named?: boolean;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  // A page that is loading or could not be read has no heading yet.
  const [unnamed, setUnnamed] = useState(true);
  const [heard, setHeard] = useState<string>();
  useLayoutEffect(() => {
    const page = root.current;
    if (!page) return;
    let held: Element | null = null;
    const look = () => {
      const own = page.querySelector<HTMLElement>("h1:not([data-spoken])");
      setUnnamed(!own);
      // A matchup is named by its label; its text runs the crests into the names.
      setHeard(
        own?.getAttribute("aria-label") || own?.textContent || undefined,
      );
      const heading = own ?? page.querySelector("h1");
      if (heading) heading.tabIndex = -1;
      // The name of a person replaces the one that stood while it loaded, and takes over its focus.
      if (held && !held.isConnected && document.activeElement === document.body)
        heading?.focus({ preventScroll: true });
      held = document.activeElement?.matches("h1")
        ? document.activeElement
        : null;
    };
    look();
    // At once, or two headings of the same name stand there until React's next turn.
    const changes = new MutationObserver(() => flushSync(look));
    changes.observe(page, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    page.addEventListener("focusin", look);
    return () => {
      changes.disconnect();
      page.removeEventListener("focusin", look);
    };
  }, []);
  const arrival = useArrival(id, (named && heard) || title);
  return (
    <div ref={root} className="shell-place__bare">
      <div ref={arrival}>
        {children}
        {unnamed && title && (
          <h1 className="sr-only" data-spoken>
            {title}
          </h1>
        )}
      </div>
    </div>
  );
}
