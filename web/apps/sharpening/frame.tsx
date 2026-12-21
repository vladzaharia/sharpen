import {
  Link,
  useLocation,
  useNavigate,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import {
  CalendarDays,
  ChartNoAxesColumn,
  ClipboardList,
  Disc3,
  Ellipsis,
  History,
  Inbox,
  Send,
  Tags,
  UserRoundPlus,
} from "lucide-react";
import type { ReactNode } from "react";
import { SESSION_POSTS, WALK_IN } from "../../../src/copy";
import { APP_NAMES } from "../../../src/core/app-names";
import { officeAccess } from "../../../src/core/office";
import { appHref, embedded, rememberServer } from "../../client";
import { grindPaths, isGrindPath, routePaths } from "../../routes";
import { WorkStyles } from "../../sharpening";
import { Sheet } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import { StaffAccount } from "../account-center";
import { AppHeader, AppNav, AppPage, AppShell, StaffServer } from "../shell";
import styles from "./grind.css?url";
import { GrindPlans } from "./work-tours";

declare module "@tanstack/react-router" {
  interface HistoryState {
    grindMore?: true;
  }
}

const moreLinks = [
  { to: grindPaths.labels, label: "Labels", icon: Tags },
  { to: grindPaths.requests, label: "Requests", icon: Inbox },
  { to: grindPaths.history, label: "Past sessions", icon: History },
  { to: grindPaths.reports, label: "Reports", icon: ChartNoAxesColumn },
];

export function GrindHeader({
  direct,
  camera,
  event,
}: {
  direct?: boolean;
  camera?: boolean;
  /** An open session can receive a walk-in. Other destinations start unattached. */
  event?: string;
}) {
  const scope = useWorkspace();
  const { guild, servers = [] } = scope;
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const router = useRouter();
  const { pathname, state } = useLocation();
  const link = scopedSearch(search, guild);
  const bench = event ? scopedSearch(search, guild, { event }) : link;
  const scheduling =
    pathname === grindPaths.schedule || pathname === grindPaths.import;
  const switchingTo = scheduling
    ? grindPaths.sessions
    : isGrindPath(pathname)
      ? pathname
      : routePaths.scan;
  return (
    <>
      <WorkStyles />
      {direct ? (
        <GrindPlans />
      ) : (
        pathname !== routePaths.scan &&
        pathname !== grindPaths.walkIn &&
        !(pathname === grindPaths.history && search.event) && (
          <GrindPlans pair={{ steps: ["grind-scan"], offer: false }} />
        )
      )}
      <link rel="stylesheet" href={styles} precedence="grind" />
      <AppHeader
        app="sharpening"
        context={<StaffServer servers={direct ? [] : servers} />}
        identity={
          <StaffAccount
            servers={direct ? [] : servers}
            onSelect={(id) => {
              rememberServer(id);
              void navigate({
                to: switchingTo,
                replace: true,
                search: scopedSearch(search, id),
              });
            }}
          >
            {!direct && !camera && (
              <>
                <Link
                  className="account-action"
                  to={grindPaths.hollows}
                  search={link}
                  replace
                >
                  <Disc3 size={20} aria-hidden />
                  Hollows
                </Link>
                <Link
                  className="account-action"
                  to={grindPaths.labels}
                  search={link}
                  replace
                >
                  <Tags size={20} aria-hidden />
                  Labels
                </Link>
              </>
            )}
          </StaffAccount>
        }
        nav={
          !direct &&
          !camera && (
            <AppNav label={APP_NAMES.sharpening}>
              <Link
                to={routePaths.scan}
                activeOptions={{ exact: true, includeSearch: false }}
                aria-label="Bench"
                search={bench}
              >
                <ClipboardList aria-hidden />
                <span>Bench</span>
              </Link>
              <Link
                to={grindPaths.sessions}
                aria-current={scheduling ? "page" : undefined}
                aria-label="Sessions"
                search={link}
              >
                <CalendarDays aria-hidden />
                <span>Sessions</span>
              </Link>
              <Link
                to={grindPaths.walkIn}
                data-tour="grind-walk"
                activeOptions={{ includeSearch: false }}
                aria-label={WALK_IN}
                search={bench}
              >
                <UserRoundPlus aria-hidden />
                <span>{WALK_IN}</span>
              </Link>
              <Link to={grindPaths.hollows} aria-label="Hollows" search={link}>
                <Disc3 aria-hidden />
                <span>Hollows</span>
              </Link>
              <button
                type="button"
                aria-label="More"
                aria-haspopup="dialog"
                aria-expanded={!!state.grindMore}
                aria-current={
                  moreLinks.some((item) => item.to === pathname)
                    ? "page"
                    : undefined
                }
                onClick={() =>
                  void navigate({
                    to: ".",
                    search: true,
                    hash: true,
                    state: (previous) => ({ ...previous, grindMore: true }),
                    resetScroll: false,
                    hashScrollIntoView: false,
                  })
                }
              >
                <Ellipsis aria-hidden />
                <span>More</span>
              </button>
            </AppNav>
          )
        }
      />
      {!direct && !camera && state.grindMore && (
        <Sheet title="More" onClose={() => router.history.back()}>
          <nav className="grind-more" aria-label="More">
            {moreLinks.map(({ to, label, icon: Icon }) => (
              <Link
                key={to}
                to={to}
                search={link}
                replace
                className="button button--quiet"
              >
                <Icon size={18} aria-hidden />
                {label}
              </Link>
            ))}
            {!embedded && officeAccess(scope).sharpening && (
              <a
                className="button button--quiet"
                href={appHref(
                  `/settings/sharpening?${new URLSearchParams({ guild, part: "posts" })}`,
                )}
              >
                <Send size={18} aria-hidden />
                {SESSION_POSTS}
              </a>
            )}
          </nav>
        </Sheet>
      )}
    </>
  );
}

export function GrindPage({
  header = <GrindHeader />,
  children,
  wide,
}: {
  header?: ReactNode;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <AppShell
      app="sharpening"
      title={APP_NAMES.sharpening}
      label={APP_NAMES.sharpening}
      header={header}
    >
      <AppPage>
        <div
          className={
            wide ? "app-content grind-tools" : "app-content grind-start"
          }
        >
          {children}
        </div>
      </AppPage>
    </AppShell>
  );
}
