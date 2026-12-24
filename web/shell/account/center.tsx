import { CircleUserRound } from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Sheet } from "../../../packages/ui/src";
import { layerOpener } from "../../../packages/ui/src/focus-guards";
import type { SweaterColors } from "../../../packages/ui/src/ice";
import { useHeaderMenu } from "../../apps/header-menu";
import { Crest, clubCrest, JerseyDisc } from "../../brand";
import { embedded } from "../../client";
import { useWorkspace } from "../../workspace";
import type { Server } from "../apps";
import { useBackCloses } from "../layers";
import { Styles } from "../styles";
import styles from "./account.css?url";
import {
  type Club,
  ClubRack,
  type TeamPicker,
  TeamStripes,
  teamSign,
} from "./choices";
import {
  ACCOUNT_TITLE,
  AccountDoor,
  AccountTheme,
  Room,
  type View,
} from "./context";
import { thisDevice } from "./doors";
import { Patch, Tray } from "./parts";
import { PhoneRows } from "./phone";
import { kitStyle, SweaterHead, yokeOf } from "./sweater-head";
import { ThemeTray } from "./theme";
import themeStyles from "./theme.css?url";
import { teamSweater } from "./words";

export type AccountOptions = {
  /** The club it stands for, where the page itself is not in one. */
  current?: string;
  number?: string | null;
  name?: string;
  servers: readonly Server[];
  onServer?: (id: string) => void;
  /** Its patch opens the choice. */
  teams?: TeamPicker;
  /** Only gives its colors: the choice is on the page itself. */
  team?: Club;
  /** The teams of another club, before anything switches. */
  preview?: (server: Server, back: () => void) => ReactNode;
  /** What only an installed app has on this phone. */
  phone?: ReactNode;
  /** The app's own blocks and doors. */
  children?: ReactNode;
};

/** How long a pressed choice is seen before the account comes back. */
const SEEN = 140;

function clubSign({ name, logo }: { name: string; logo?: string | null }) {
  return logo ? (
    <Crest team={clubCrest({ name, logo })} size={32} decorative />
  ) : (
    <span className="shell-account__letter">{name.trim().charAt(0)}</span>
  );
}

function useClubs(
  servers: readonly Server[],
  can: boolean,
): { choices: Server[]; canSwitch: boolean } {
  const { guild, server } = useWorkspace();
  // A partial directory can omit the current server's display name.
  const choices = servers.flatMap((item) => {
    if (item.name?.trim()) return [item];
    return item.guildId === guild && server
      ? [{ ...item, name: server.name, icon: server.icon ?? null }]
      : [];
  });
  return {
    choices,
    canSwitch:
      !embedded && can && choices.some((item) => item.guildId !== guild),
  };
}

function Panel({
  current,
  number,
  name,
  servers,
  onServer,
  teams,
  team: named,
  preview,
  phone,
  children,
}: AccountOptions) {
  const theme = useContext(AccountTheme);
  const { guild: here, server } = useWorkspace();
  const guild = current ?? here;
  const [view, show] = useState<View>();
  const [next, look] = useState<Server>();
  const opener = useRef<ReturnType<typeof layerOpener>>(undefined);
  const panel = useRef<HTMLDivElement>(null);
  const clubs = useClubs(servers, !!(onServer || preview));
  const club =
    clubs.choices.find((item) => item.guildId === guild) ??
    (server && { name: server.name, icon: server.icon ?? null });
  const team = teams?.current ?? named;
  const canPick =
    !!teams?.choices.length && (teams.choices.length > 1 || !teams.current);

  const open = useCallback((to: View) => {
    // What was pressed, also where a press does not move the focus.
    opener.current = layerOpener();
    show(to);
  }, []);
  const back = useCallback(() => {
    show((at) => (at === "next-team" ? "club" : undefined));
  }, []);
  useBackCloses(!!view, back);
  useBackCloses(view === "next-team", back);
  const was = useRef(view);
  useLayoutEffect(() => {
    if (was.current && !view)
      opener.current?.()?.focus({ preventScroll: true });
    // Back from a club's teams returns to the club that was pressed.
    if (was.current === "next-team" && view === "club" && next)
      panel.current
        ?.querySelector<HTMLElement>(`[data-club="${next.guildId}"]`)
        ?.focus({ preventScroll: true });
    was.current = view;
  }, [view, next]);
  useEffect(() => {
    if (!view) return;
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // The search empties itself first.
      if (event.target instanceof HTMLInputElement && event.target.value)
        return;
      // Another question on top of the account takes it first.
      const layer = panel.current?.closest(".shell-account");
      if (
        event.target !== document.body &&
        !layer?.contains(event.target as Node)
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      back();
    };
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  }, [view, back]);

  const room = useMemo(
    () => ({ guild, view, open, back }),
    [guild, view, open, back],
  );
  const tray = view && view !== "until";
  const colors: Partial<SweaterColors> = teamSweater(
    team,
    theme?.choice === "team-light",
  );
  return (
    <Room.Provider value={room}>
      <div className="shell-account__room">
        <div
          className="shell-account__panel"
          ref={panel}
          style={kitStyle(colors)}
          data-view={view}
        >
          <SweaterHead
            number={number}
            name={name}
            colors={colors}
            sweater={`${guild} ${team?.id}`}
          >
            {club?.name && (
              <Patch
                sign={clubSign({ name: club.name, logo: club.icon })}
                name={club.name}
                label={`Switch club, ${club.name}`}
                onOpen={clubs.canSwitch ? () => open("club") : undefined}
              />
            )}
            {teams && (teams.current || canPick) && (
              <Patch
                sign={teamSign(teams.current ?? { id: "all", name: "" }, 32)}
                name={teams.current?.name ?? "Choose team"}
                label={
                  teams.current
                    ? `Switch team, ${teams.current.name}`
                    : "Choose team"
                }
                onOpen={canPick ? () => open("team") : undefined}
              />
            )}
          </SweaterHead>
          <div className="shell-account__rest">
            <div className="shell-account__main" inert={!!tray}>
              {children}
            </div>
            {view === "club" && (
              <Tray title="Switch club" from={ACCOUNT_TITLE} onBack={back}>
                <ClubRack
                  clubs={clubs.choices}
                  current={guild}
                  onChoose={(id) => {
                    if (preview) {
                      look(clubs.choices.find((item) => item.guildId === id));
                      show("next-team");
                    } else if (id === guild) back();
                    else onServer?.(id);
                  }}
                />
              </Tray>
            )}
            {view === "next-team" && next && (
              <Tray
                key={next.guildId}
                title={next.name ?? "Choose team"}
                from="Switch club"
                onBack={back}
              >
                {preview?.(next, () => show(undefined))}
              </Tray>
            )}
            {view === "team" && teams && (
              <Tray title="Team" from={ACCOUNT_TITLE} onBack={back}>
                <TeamStripes
                  {...teams}
                  onChoose={(id) => {
                    if (id === teams.current?.id) return back();
                    // The press stands, also when the card has moved on.
                    setTimeout(() => {
                      teams.select(id, () => {});
                      show((at) => (at === "team" ? undefined : at));
                    }, SEEN);
                    return true;
                  }}
                />
              </Tray>
            )}
            {view === "theme" && theme && (
              // The tray waits for its themes' sheets here. A wait further up hides
              // the whole card, which then forgets what was pressed in it.
              <Suspense fallback={null}>
                <ThemeTray theme={theme} />
              </Suspense>
            )}
            {view === "phone" && (
              <Tray title={thisDevice()} from={ACCOUNT_TITLE} onBack={back}>
                <PhoneRows>{phone}</PhoneRows>
              </Tray>
            )}
          </div>
        </div>
      </div>
    </Room.Provider>
  );
}

function Holder({
  team,
  onClose,
  children,
}: {
  team?: Club;
  onClose: () => void;
  children: ReactNode;
}) {
  const light = useContext(AccountTheme)?.choice === "team-light";
  return (
    <Sheet
      title={ACCOUNT_TITLE}
      className="shell-account"
      paint={{ team: yokeOf(teamSweater(team, light)) }}
      onClose={onClose}
    >
      {children}
    </Sheet>
  );
}

/** What is behind the person's number, in every app. */
export function AccountCenter(props: AccountOptions) {
  const door = useContext(AccountDoor);
  const own = useRef<HTMLButtonElement>(null);
  const ownMenu = useHeaderMenu();
  const menu = door?.menu ?? ownMenu;
  const open = menu.active === ACCOUNT_TITLE;
  const panel = open && (
    <Holder team={props.teams?.current ?? props.team} onClose={menu.close}>
      <Panel {...props} />
    </Holder>
  );
  // Loaded before the first opening, which would else wait and lose its opener.
  return (
    <>
      <Styles href={styles} />
      <Styles href={themeStyles} />
      {!door && (
        <OwnDoor
          anchor={own}
          open={open}
          number={props.number}
          onPress={() => menu.show(ACCOUNT_TITLE)}
        />
      )}
      {panel}
    </>
  );
}

function OwnDoor({
  anchor,
  open,
  number,
  onPress,
}: {
  anchor: RefObject<HTMLButtonElement | null>;
  open: boolean;
  number?: string | null;
  onPress: () => void;
}) {
  return (
    <button
      type="button"
      ref={anchor}
      title={ACCOUNT_TITLE}
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={onPress}
    >
      <span className="sr-only">{ACCOUNT_TITLE}</span>
      {number ? (
        <JerseyDisc number={number} size={32} />
      ) : (
        <CircleUserRound size={22} aria-hidden />
      )}
    </button>
  );
}
