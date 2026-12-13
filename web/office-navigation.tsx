import { useQueryClient } from "@tanstack/react-query";
import {
  Link,
  useLocation,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import { CircleUser, Ellipsis, LogOut, RotateCw, X } from "lucide-react";
import {
  cloneElement,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { Popover } from "../packages/ui/src";
import { MODULE_NAMES, MY_PROFILE } from "../src/copy";
import { publicUrl } from "../src/hosts";
import { AppHeader, AppNav, StaffIdentity } from "./apps/shell";
import {
  appHref,
  embedded,
  type ProfileContext,
  profileAccessKey,
  profileQuery,
  workspaceKey,
} from "./client";
import {
  currentDestination,
  groupItems,
  type NavGroup,
  type NavItem,
  officeNavigation,
} from "./navigation";
import { ownProfilePath } from "./own-profile";
import { Avatar, Button, IconButton, Sheet, toast } from "./ui";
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

function moveFocus(event: KeyboardEvent<HTMLElement>) {
  if (
    !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key) ||
    event.metaKey ||
    event.altKey ||
    event.ctrlKey
  )
    return;
  const links = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>(
      "a[href],button:not(:disabled)",
    ),
  );
  const i = links.indexOf(event.target as HTMLElement);
  if (i < 0) return;
  event.preventDefault();
  const last = links.length - 1;
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? last
        : (i + (event.key === "ArrowUp" ? last : 1)) % links.length;
  links[next]?.focus();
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
      {menu.wide ? (
        <Popover
          anchor={button}
          finalFocus={button}
          label={title}
          open={open}
          onOpenChange={(next) => {
            if (next) menu.show(title);
            // Base UI dismisses the previous popover on the same click that
            // opens the next one. Let that click replace its history entry first.
            else requestAnimationFrame(menu.close);
          }}
          initialFocus={first}
          align={group ? "start" : "end"}
          className="office-popup"
        >
          <header>
            <h2>{title}</h2>
            <IconButton variant="quiet" label="Close" onClick={menu.close}>
              <X size={18} aria-hidden />
            </IconButton>
          </header>
          {contents}
        </Popover>
      ) : (
        open && (
          <Sheet
            title={title}
            onClose={menu.close}
            initialFocus={first}
            className="office-menu"
          >
            {contents}
          </Sheet>
        )
      )}
    </>
  );
}

export function OfficeHeader({
  context,
  viewer,
}: {
  context: ReactNode;
  viewer: ProfileContext;
}) {
  const scope = useWorkspace();
  const router = useRouter();
  // A fresh mount follows a grant change, server switch or reload. A menu
  // left in history must never reopen in a different workspace.
  const [owner] = useState(() => crypto.randomUUID());
  const { pathname, state } = useLocation();
  const dismissed = useRef<typeof state>(null);
  const search = useSearch({ strict: false });
  const active =
    state.headerMenu?.owner === owner ? state.headerMenu.label : undefined;
  const teams = useTeamOverview(
    scope.guild,
    active === MODULE_NAMES.team || pathname.startsWith("/league"),
  );
  const navigation = officeNavigation(
    scope,
    teams.isSuccess ? teams.data : undefined,
  );
  const current = currentDestination(navigation, pathname, search);
  const [wide, setWide] = useState(false);
  // Use the shared header's real container breakpoint, including text zoom.
  const observe = useCallback((node: HTMLDivElement | null) => {
    const bar = node?.closest(".app-header")?.querySelector(".app-nav");
    if (!bar) return;
    const measure = () => setWide(getComputedStyle(bar).position === "static");
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    // A single active destination hides the bar. Staff actions still adapt.
    if (bar.parentElement) observer.observe(bar.parentElement);
    measure();
    return () => observer.disconnect();
  }, []);
  const menu: MenuState = {
    tools: useStaffActions(viewer),
    wide,
    loadingTeams: teams.isFetching,
    active,
    show: (label) => {
      if (label === active) return;
      void router.navigate({
        to: ".",
        search: true,
        hash: true,
        state: (previous) => ({ ...previous, headerMenu: { label, owner } }),
        replace: !!active,
        resetScroll: false,
        hashScrollIntoView: false,
      });
    },
    close: () => {
      const entry = router.history.location.state;
      const visible = entry.headerMenu;
      if (
        !active ||
        visible?.owner !== owner ||
        visible.label !== active ||
        dismissed.current === entry
      )
        return;
      // A simultaneous Escape and outside click dismiss just this entry.
      dismissed.current = entry;
      router.history.back();
    },
  };
  return (
    <AppHeader
      app="dashboard"
      context={context}
      identity={<StaffIdentity />}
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
