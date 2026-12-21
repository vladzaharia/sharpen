import { useQueryClient } from "@tanstack/react-query";
import {
  Link,
  useLocation,
  useNavigate,
  useSearch,
} from "@tanstack/react-router";
import { CircleUser, Ellipsis, LogOut, RotateCw, Settings } from "lucide-react";
import {
  cloneElement,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { MODULE_NAMES, MY_PROFILE } from "../src/copy";
import { officeAccess } from "../src/core/office";
import { publicUrl } from "../src/hosts";
import { ACCOUNT_TITLE, StaffAccount } from "./apps/account-center";
import { HeaderMenuPanel, moveFocus, useHeaderMenu } from "./apps/header-menu";
import { AppHeader, AppNav, StaffServer } from "./apps/shell";
import {
  appHref,
  embedded,
  type ProfileContext,
  profileAccessKey,
  profileQuery,
  type Server,
  workspaceKey,
} from "./client";
import {
  currentDestination,
  groupItems,
  type NavGroup,
  type NavItem,
  officeNavigation,
  teamScoped,
} from "./navigation";
import { ownProfilePath } from "./own-profile";
import { Avatar, Button, IconButton, toast } from "./ui";
import {
  ExternalLink,
  scopedSearch,
  useSignOut,
  useTeamOverview,
  useWorkspace,
} from "./workspace";

const actions = "Staff actions";

function Destination({
  item,
  current,
  first,
  primary,
  replace = true,
  profileId,
}: {
  item: NavItem;
  current?: NavItem;
  first?: RefObject<HTMLAnchorElement | null>;
  primary?: boolean;
  replace?: boolean;
  profileId?: string;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  return (
    <Link
      ref={first}
      className={primary ? undefined : "nav-link"}
      to={item.to}
      params={item.section ? { section: item.section } : {}}
      search={scopedSearch(search, guild, {
        part: item.part,
        view: item.view,
        id: item.to === "/labels" ? profileId : undefined,
      })}
      replace={replace}
      preload={false}
      activeOptions={{ exact: true }}
      aria-current={item === current ? "page" : undefined}
    >
      <item.icon size={18} aria-hidden />
      <span>{item.label}</span>
    </Link>
  );
}

function Destinations({
  group,
  current,
  first,
  profileId,
  busy,
}: {
  busy?: boolean;
  group: NavGroup;
  current?: NavItem;
  first: RefObject<HTMLAnchorElement | null>;
  profileId?: string;
}) {
  const list = (items: NavItem[], heading?: string) => (
    <ul aria-label={heading}>
      {items.map((item) => (
        <li key={item.label}>
          <Destination
            item={item}
            current={current}
            first={item === group.items[0] ? first : undefined}
            profileId={profileId}
          />
        </li>
      ))}
    </ul>
  );
  return (
    <nav
      aria-label={group.label}
      aria-busy={busy || undefined}
      className="office-sub"
      onKeyDown={moveFocus}
    >
      {list(group.items)}
      {group.more && (
        <>
          <p className="nav-heading" aria-hidden>
            {group.more.heading}
          </p>
          {list(group.more.items, group.more.heading)}
        </>
      )}
    </nav>
  );
}

// A pending action outlives the popover. Keep it scoped to this workspace,
// including when the person closes and reopens the menu.
function useStaffActions(viewer: ProfileContext) {
  const { guild } = useWorkspace();
  const queryClient = useQueryClient();
  const { pending: signingOut, signOut } = useSignOut();
  const [refreshing, setRefreshing] = useState(false);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  async function refresh() {
    setRefreshing(true);
    try {
      // Check access first. Refreshing in parallel could replay a private read.
      const current = await queryClient.fetchQuery({
        ...profileQuery(guild),
        staleTime: 0,
      });
      if (
        !active.current ||
        profileAccessKey(current) !== profileAccessKey(viewer)
      )
        return;
      await queryClient.invalidateQueries(
        {
          queryKey: workspaceKey(guild),
          predicate: ({ queryKey }) =>
            queryKey[2] !== "profile" || queryKey[3] !== "self",
        },
        { throwOnError: true },
      );
      if (active.current) toast("Updated.");
    } catch {
      // The active page renders the failure and retry.
    } finally {
      setRefreshing(false);
    }
  }
  return { refreshing, refresh, signingOut, signOut };
}

function StaffActions({
  viewer,
  first,
  close,
  tools,
}: {
  viewer: ProfileContext;
  first: RefObject<HTMLElement | null>;
  close: () => void;
  tools: ReturnType<typeof useStaffActions>;
}) {
  const { guild } = useWorkspace();
  const search = scopedSearch(useSearch({ strict: false }), guild);
  const { refreshing, refresh, signingOut, signOut } = tools;
  const user = viewer.profile;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(search))
    if (value) params.set(key, value);
  return (
    <nav
      className="office-sub office-resources"
      aria-label={actions}
      onKeyDown={moveFocus}
    >
      {!embedded && (
        <Link
          ref={first as RefObject<HTMLAnchorElement | null>}
          className="nav-link"
          to={ownProfilePath(viewer.player)}
          search={search}
          replace
          preload={false}
        >
          {user.avatar ? (
            <Avatar
              name={user.discord_name}
              src={`/avatars/${user.discord_id}/${user.avatar}.png`}
            />
          ) : (
            <CircleUser size={18} aria-hidden />
          )}
          {MY_PROFILE}
        </Link>
      )}
      <Button
        ref={
          embedded ? (first as RefObject<HTMLButtonElement | null>) : undefined
        }
        variant="quiet"
        disabled={refreshing || signingOut}
        onClick={() => {
          close();
          void refresh();
        }}
      >
        <RotateCw size={18} aria-hidden /> Refresh
      </Button>
      {!embedded && (
        <Button variant="quiet" onClick={signOut} disabled={signingOut}>
          <LogOut size={18} aria-hidden /> Sign out
        </Button>
      )}
      <div className="legal">
        <a href={publicUrl(`/emojis?${params}`, location.origin)}>Emojis</a>
        <ExternalLink href={appHref("/docs/admin")}>Guides</ExternalLink>
        <ExternalLink href={appHref("/terms")}>Terms</ExternalLink>
        <ExternalLink href={appHref("/privacy")}>Privacy</ExternalLink>
      </div>
    </nav>
  );
}

type MenuState = {
  tools: ReturnType<typeof useStaffActions>;
  wide: boolean;
  loadingTeams: boolean;
  active?: string;
  show: (label: string) => void;
  close: () => void;
};

function OfficeMenu({
  menu,
  group,
  current,
  viewer,
}: {
  menu: MenuState;
  group?: NavGroup;
  current?: NavItem;
  viewer: ProfileContext;
}) {
  const { pathname } = useLocation();
  const { id } = useSearch({ strict: false });
  const first = useRef<HTMLAnchorElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const title = group?.label ?? actions;
  const open = menu.active === title;
  const trigger = group ? (
    <button
      ref={button}
      type="button"
      aria-haspopup="dialog"
      aria-expanded={open}
      data-active={
        (current && groupItems(group).includes(current)) || undefined
      }
      onKeyDown={(event) => {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          menu.show(title);
        }
      }}
    >
      <group.icon size={18} aria-hidden />
      <span>{title}</span>
    </button>
  ) : (
    <IconButton
      variant="quiet"
      label={actions}
      ref={button}
      aria-haspopup="dialog"
      aria-expanded={open}
    >
      <Ellipsis size={20} aria-hidden />
    </IconButton>
  );
  const contents = group ? (
    <Destinations
      group={group}
      busy={group.label === MODULE_NAMES.team && menu.loadingTeams}
      current={current}
      first={first}
      profileId={
        pathname === "/profile" ? id || viewer.profile.discord_id : undefined
      }
    />
  ) : (
    <StaffActions
      viewer={viewer}
      first={first}
      close={menu.close}
      tools={menu.tools}
    />
  );
  // Keep one trigger mounted across the header breakpoint. Replacing it
  // with a different wrapper loses keyboard focus whenever the dock moves.
  return (
    <>
      {cloneElement(trigger, {
        onClick: () => {
          button.current?.focus({ preventScroll: true });
          if (open) menu.close();
          else menu.show(title);
        },
      })}
      <HeaderMenuPanel
        menu={menu}
        button={button}
        title={title}
        first={first}
        align={group ? "start" : "end"}
      >
        {contents}
      </HeaderMenuPanel>
    </>
  );
}

export function OfficeHeader({
  servers,
  onSelect,
  viewer,
}: {
  servers: Server[];
  onSelect: (id: string) => void;
  viewer: ProfileContext;
}) {
  const scope = useWorkspace();
  const { pathname } = useLocation();
  const search = useSearch({ strict: false });
  const navigationMenu = useHeaderMenu();
  const navigate = useNavigate();
  const workList = teamScoped(pathname) && officeAccess(scope).teams;
  const inAccount = useLocation({
    select: ({ state }) => state.headerMenu?.label === ACCOUNT_TITLE,
  });
  const { observe, active } = navigationMenu;
  const teams = useTeamOverview(
    scope.guild,
    active === MODULE_NAMES.team ||
      pathname.startsWith("/league") ||
      (workList && inAccount),
  );
  const choices = workList && teams.isSuccess ? teams.data.teams : [];
  const all = { id: "all", name: "All teams" };
  const unassigned = { id: "none", name: "No team" };
  const list = [
    all,
    ...choices,
    ...(pathname === "/players" ? [unassigned] : []),
  ];
  const navigation = officeNavigation(
    scope,
    teams.isSuccess ? teams.data : undefined,
  );
  const current = currentDestination(navigation, pathname, search);
  const menu: MenuState = {
    ...navigationMenu,
    tools: useStaffActions(viewer),
    loadingTeams: teams.isFetching,
  };
  return (
    <AppHeader
      app="dashboard"
      context={<StaffServer servers={servers} />}
      identity={
        <StaffAccount
          servers={servers}
          onSelect={onSelect}
          teams={
            choices.length > 1
              ? {
                  current: list.find((item) => item.id === search.team) ?? all,
                  choices: list,
                  select: (value) =>
                    void navigate({
                      to: pathname,
                      search: {
                        ...search,
                        team: value === "all" ? undefined : value,
                        page: undefined,
                      },
                      replace: true,
                      resetScroll: false,
                    }),
                }
              : undefined
          }
        >
          {officeAccess(scope).server && (
            <Link
              className="account-action"
              to="/settings"
              replace
              search={scopedSearch(search, scope.guild)}
            >
              <Settings size={20} aria-hidden />
              Server settings
            </Link>
          )}
          {!embedded && (
            <Link
              className="account-action"
              to={ownProfilePath(viewer.player)}
              search={scopedSearch(search, scope.guild)}
              replace
              preload={false}
            >
              <CircleUser size={20} aria-hidden />
              {MY_PROFILE}
            </Link>
          )}
        </StaffAccount>
      }
      nav={
        <AppNav label="Dashboard">
          {navigation.direct && (
            <Destination
              item={navigation.direct}
              primary
              current={current}
              replace={!!active}
            />
          )}
          {navigation.groups.map((group) => (
            <OfficeMenu
              key={group.label}
              menu={menu}
              group={group}
              current={current}
              viewer={viewer}
            />
          ))}
        </AppNav>
      }
    >
      <div className="office-tools" ref={observe}>
        <OfficeMenu menu={menu} viewer={viewer} />
      </div>
    </AppHeader>
  );
}
