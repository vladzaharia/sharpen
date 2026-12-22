import { useQuery } from "@tanstack/react-query";
import { CircleUserRound } from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Sheet } from "../../../packages/ui/src";
import type { SweaterColors } from "../../../packages/ui/src/ice";
import { useHeaderMenu } from "../../apps/header-menu";
import { Crest, clubCrest, JerseyDisc } from "../../brand";
import { appsQuery, embedded, type Server as StaffServer } from "../../client";
import { useWorkspace } from "../../workspace";
import type { Server } from "../apps";
import { FrameContext } from "../frame";
import { useBackCloses } from "../layers";
import { Task } from "../side";
import { Styles } from "../styles";
import blocks from "./blocks.css?url";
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
import head from "./head.css?url";
import { Patch, Tray } from "./parts";
import { PhoneRows } from "./phone";
import { kitStyle, SweaterHead } from "./sweater-head";
import { teamSweater } from "./words";

export type AccountOptions = {
  number?: string | null;
  name?: string;
  servers: readonly Server[];
  onServer?: (id: string) => void;
  /** Its patch opens the choice. */
  teams?: TeamPicker;
  /** Only named on the sweater: the choice is on the page itself. */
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
    <span className="account__letter">{name.trim().charAt(0)}</span>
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
  const { guild, server } = useWorkspace();
  const [view, show] = useState<View>();
  const [next, look] = useState<Server>();
  const opener = useRef<HTMLElement | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const clubs = useClubs(servers, !!(onServer || preview));
  const club =
    clubs.choices.find((item) => item.guildId === guild) ??
    (server && { name: server.name, icon: server.icon ?? null });
  const team = teams?.current ?? named;
  const canPick =
    !!teams?.choices.length && (teams.choices.length > 1 || !teams.current);

  const open = useCallback((to: View) => {
    opener.current = document.activeElement as HTMLElement | null;
    show(to);
  }, []);
  const back = useCallback(() => {
    show((at) => (at === "next-team" ? "club" : undefined));
  }, []);
  useBackCloses(!!view, back);
  useBackCloses(view === "next-team", back);
  const was = useRef(view);
  useLayoutEffect(() => {
    if (was.current && !view) opener.current?.focus({ preventScroll: true });
    was.current = view;
  }, [view]);
  useEffect(() => {
    if (!view) return;
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // The search empties itself first.
      if (event.target instanceof HTMLInputElement && event.target.value)
        return;
      // Another question on top of the account takes it first.
      const layer = panel.current?.closest(".account");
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

  const room = useMemo(() => ({ view, open, back }), [view, open, back]);
  const tray = view && view !== "until";
  const colors: Partial<SweaterColors> = teamSweater(
    team,
    theme?.choice === "team-light",
  );
  return (
    <Room.Provider value={room}>
      <Styles href={head} />
      <Styles href={blocks} />
      <div className="account__room">
        <div
          className="account__panel"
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
            {(team || canPick) && (
              <Patch
                sign={teamSign(team ?? { id: "all", name: "" }, 32)}
                name={team?.name ?? "Choose team"}
                label={team ? `Switch team, ${team.name}` : "Choose team"}
                onOpen={canPick ? () => open("team") : undefined}
              />
            )}
          </SweaterHead>
          <div className="account__rest">
            <div className="account__main" inert={!!tray}>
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
              <Tray title="Switch team" from={ACCOUNT_TITLE} onBack={back}>
                <TeamStripes
                  {...teams}
                  onChoose={(id) => {
                    if (id === teams.current?.id) return back();
                    setTimeout(() => {
                      teams.select(id, () => {});
                      show(undefined);
                    }, SEEN);
                  }}
                />
              </Tray>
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
  onClose,
  children,
}: {
  onClose: () => void;
  children: ReactNode;
}) {
  // The office still has the header from before the shell.
  const Layer = useContext(FrameContext) ? Task : Sheet;
  return (
    <Layer title={ACCOUNT_TITLE} className="account" onClose={onClose}>
      {children}
    </Layer>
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
    <Holder onClose={menu.close}>
      <Panel {...props} />
    </Holder>
  );
  if (door) return panel;
  return (
    <>
      <OwnDoor
        anchor={own}
        open={open}
        number={props.number}
        onPress={() => menu.show(ACCOUNT_TITLE)}
      />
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

/** Only include grants supplied by this workspace. Use registrations solely
 * to label those choices with the member's own name and number. */
export function StaffAccount({
  servers,
  onSelect,
  children,
  ...props
}: Omit<AccountOptions, "servers" | "onServer" | "children"> & {
  servers: readonly StaffServer[];
  onSelect: (id: string) => void;
  /** Whether this person has a profile of their own here. */
  children: (registered: boolean) => ReactNode;
}) {
  const { guild } = useWorkspace();
  const apps = useQuery(appsQuery());
  const players = apps.isSuccess
    ? apps.data.apps.find((app) => app.id === "player")?.servers
    : undefined;
  const identity = players?.find((item) => item.guildId === guild)?.identity;
  return (
    <AccountCenter
      {...props}
      name={identity?.name}
      number={identity?.number}
      servers={servers.map(({ id, name, icon }) => ({
        guildId: id,
        name,
        icon: icon ?? null,
        identity: players?.find((item) => item.guildId === id)?.identity,
      }))}
      onServer={onSelect}
    >
      {children(!!identity)}
    </AccountCenter>
  );
}
