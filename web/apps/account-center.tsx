import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import {
  ArrowLeft,
  ChevronsUpDown,
  CircleUserRound,
  Server as ServerIcon,
  UserRound,
  UsersRound,
} from "lucide-react";
import {
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useId,
  useRef,
  useState,
} from "react";
import { MY_PROFILE } from "../../src/copy";
import { Crest, clubCrest, JerseyDisc } from "../brand";
import { appsQuery, embedded, type Server as StaffServer } from "../client";
import { accountHref, appWindow } from "../hosts";
import { useOwnProfilePath } from "../own-profile";
import { playerPaths } from "../routes";
import type { ProductTheme } from "../theme";
import { IconButton } from "../ui";
import { scopedSearch, useWorkspace } from "../workspace";
import { ChoiceDialog } from "./choice-dialog";
import { useHeaderMenu } from "./header-menu";
import { type Server, ServerChoices } from "./server-choice";
import type { HeaderTeam } from "./shell";
import { ThemeButton } from "./theme-picker";

export const ACCOUNT_TITLE = "My account";
export const AccountTheme = createContext<ProductTheme | null>(null);

type Club = HeaderTeam & { id: string };
export type TeamPicker = {
  current?: Club;
  choices: readonly Club[];
  select: (id: string, close: () => void) => void;
  next?: (id: string) => string | undefined;
};

export function TeamChoices({
  current,
  choices,
  select,
  next,
  close,
}: TeamPicker & { close: () => void }) {
  return (
    <fieldset className="work-choice work-choice--list pick-list choice-list account-teams">
      <legend className="sr-only">Team</legend>
      {choices.map((item) => {
        const active = item.id === current?.id;
        const game = next?.(item.id);
        return (
          <label className="work-option" key={item.id}>
            <input
              type="radio"
              name="team"
              value={item.id}
              checked={active}
              onChange={() => select(item.id, close)}
              onClick={active ? close : undefined}
            />
            <WorkspaceMark label="Team" item={item} size={32} />
            <span className="work-option-label">
              <strong>{item.name}</strong>
              {game && <small>{game}</small>}
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}

type Options = {
  number?: string | null;
  name?: string;
  app?: "player" | "gameday";
  servers: readonly Server[];
  onServer?: (id: string) => void;
  teams?: TeamPicker;
  preview?: (
    server: Server,
    close: () => void,
    loading: (pending: boolean) => void,
  ) => ReactNode;
  children?: ReactNode;
};

type Panel = "server" | "team";
type WorkspaceChoice = {
  label: "Server" | "Team";
  item?: HeaderTeam & { id?: string };
};

function WorkspaceMark({
  label,
  item,
  size = 22,
}: WorkspaceChoice & { size?: 22 | 32 }) {
  if (label === "Server" && !item?.logo)
    return <ServerIcon size={20} aria-hidden />;
  if (item && item.id !== "all" && item.id !== "none")
    return <Crest team={clubCrest(item)} size={size} decorative />;
  const Icon = item?.id === "none" ? UserRound : UsersRound;
  return <Icon size={size === 32 ? 26 : 20} aria-hidden />;
}

function WorkspaceRow({
  label,
  item,
  change,
  returned,
}: WorkspaceChoice & {
  change?: () => void;
  returned: boolean;
}) {
  const value =
    item?.name ?? (label === "Team" ? "Choose team" : "Choose a server");
  const contents = (
    <>
      <span className="account-label">
        <WorkspaceMark label={label} item={item} />
        {label}
      </span>
      <strong>{value}</strong>
    </>
  );
  if (!change) return <div className="account-row">{contents}</div>;
  return (
    <div className="account-picker">
      <button
        type="button"
        className="account-row"
        aria-label={item ? `Switch ${label.toLowerCase()}, ${value}` : value}
        data-return-focus={returned || undefined}
        onClick={change}
      >
        {contents}
      </button>
      <ChevronsUpDown size={16} aria-hidden />
    </div>
  );
}

/** The button of a frame that has its own opens the panel. */
export const AccountDoor = createContext<{
  anchor: RefObject<HTMLButtonElement | null>;
  menu: ReturnType<typeof useHeaderMenu>;
} | null>(null);

/** One popup owns the current app's choices. The app directory is a separate
 * preview, since a person can belong to more servers than this app admits. */
export function AccountCenter(props: Options) {
  const door = useContext(AccountDoor);
  const own = useRef<HTMLButtonElement>(null);
  const ownMenu = useHeaderMenu();
  const button = door?.anchor ?? own;
  const menu = door?.menu ?? ownMenu;
  const open = menu.active === ACCOUNT_TITLE;
  const panel = open && (
    <AccountPanel {...props} anchor={button} close={menu.close} />
  );
  if (door) return panel;
  return (
    <>
      <button
        type="button"
        ref={button}
        title={ACCOUNT_TITLE}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => menu.show(ACCOUNT_TITLE)}
      >
        <span className="sr-only">{ACCOUNT_TITLE}</span>
        {props.number ? (
          <JerseyDisc number={props.number} size={32} />
        ) : (
          <CircleUserRound size={22} aria-hidden />
        )}
      </button>
      {panel}
    </>
  );
}

function AccountDestination({
  app,
  name,
  number,
  team,
}: Pick<Options, "app" | "name" | "number"> & { team?: string }) {
  const { guild } = useWorkspace();
  const profile = useOwnProfilePath(guild);
  const search = useSearch({ strict: false });
  const player = app === "player";
  const local = player || embedded;
  const identity = useId();
  const props = {
    className: "account-action",
    "aria-label": local ? MY_PROFILE : "Account",
    "aria-describedby": name ? identity : undefined,
  };
  const account = (
    <>
      <CircleUserRound size={20} aria-hidden />
      <span>{props["aria-label"]}</span>
      {name && (
        <strong id={identity}>
          {name}
          {number && ` #${number}`}
        </strong>
      )}
    </>
  );
  if (local)
    return (
      <Link
        {...props}
        to={player ? playerPaths.profile : profile}
        search={scopedSearch(search, guild)}
        replace
      >
        {account}
      </Link>
    );
  // Keep the installed app in its team and offer the same account actions in Settings.
  if (app === "gameday" && appWindow())
    return team ? (
      <Link
        {...props}
        to="/apps/gameday/team/$view"
        params={{ view: "settings" }}
        search={scopedSearch(search, guild, { team, tab: "account" })}
        replace
      >
        {account}
      </Link>
    ) : null;
  return (
    <a {...props} href={accountHref(guild)}>
      {account}
    </a>
  );
}

function AccountPanel({
  anchor,
  close,
  servers,
  onServer,
  teams,
  preview,
  app,
  name,
  number,
  children,
}: Options & {
  anchor: RefObject<HTMLButtonElement | null>;
  close: () => void;
}) {
  const theme = useContext(AccountTheme);
  const { guild, server } = useWorkspace();
  const [panel, show] = useState<Panel>();
  const [returned, returnTo] = useState<Panel>();
  const [pending, loading] = useState(false);
  const [selected, choose] = useState<string>();
  const [previous, remember] = useState<string>();
  // A partial directory can omit the current server's display name.
  const choices = servers.flatMap((item) => {
    if (item.name?.trim()) return [item];
    return item.guildId === guild && server
      ? [{ ...item, name: server.name, icon: server.icon ?? null }]
      : [];
  });
  const active = choices.find((item) => item.guildId === guild);
  const current = active ?? server;
  const canSwitch =
    !embedded &&
    (onServer || preview) &&
    choices.some((item) => item.guildId !== guild);
  const target =
    canSwitch && preview
      ? choices.find((item) => item.guildId === selected)
      : undefined;
  const canPick =
    !!teams?.choices.length && (teams.choices.length > 1 || !teams.current);
  const page =
    panel === "server" && canSwitch
      ? "server"
      : panel === "team" && (selected ? target : canPick)
        ? "team"
        : undefined;
  const back = () => {
    if (target) {
      remember(target.guildId);
      choose(undefined);
      loading(false);
      show("server");
    } else {
      returnTo(page);
      show(undefined);
    }
  };
  const title =
    page === "server" ? "Switch server" : page ? "Team" : ACCOUNT_TITLE;
  return (
    <ChoiceDialog
      title={title}
      anchor={anchor}
      end
      onClose={close}
      focusKey={target && pending ? "pending" : (page ?? "account")}
      heading={
        page ? (
          <>
            <IconButton
              label={target ? "Back to servers" : "Back to My account"}
              variant="quiet"
              onClick={back}
            >
              <ArrowLeft size={19} aria-hidden />
            </IconButton>
            <h1 className="account-picker-name">{target?.name ?? title}</h1>
          </>
        ) : (
          <>
            <h1>{ACCOUNT_TITLE}</h1>
            {theme && <ThemeButton theme={theme} account />}
          </>
        )
      }
    >
      {page === "server" ? (
        <ServerChoices
          servers={choices}
          current={guild}
          drillDown={!!preview}
          returnTo={previous}
          onSelect={(id) => {
            if (preview) {
              choose(id);
              show("team");
            } else if (id === guild) back();
            else onServer?.(id);
          }}
        />
      ) : page === "team" && target ? (
        preview?.(target, close, loading)
      ) : page === "team" && teams ? (
        <TeamChoices {...teams} close={close} />
      ) : (
        <div className="account-controls choice-list">
          {(current || canSwitch) && (
            <WorkspaceRow
              label="Server"
              item={current && { name: current.name, logo: current.icon }}
              returned={returned === "server"}
              change={canSwitch ? () => show("server") : undefined}
            />
          )}
          {teams && (teams.current || canPick) && (
            <WorkspaceRow
              label="Team"
              item={teams.current}
              returned={returned === "team"}
              change={canPick ? () => show("team") : undefined}
            />
          )}
          {children}
          <AccountDestination
            app={app}
            name={name}
            number={number}
            team={teams?.current?.id}
          />
        </div>
      )}
    </ChoiceDialog>
  );
}

/** Only include grants supplied by this workspace. Use registrations solely
 * to label those choices with the member's own name and number. */
export function StaffAccount({
  servers,
  onSelect,
  ...props
}: Omit<Options, "servers" | "onServer"> & {
  servers: readonly StaffServer[];
  onSelect: (id: string) => void;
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
    />
  );
}
