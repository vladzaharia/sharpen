import { useQueryClient } from "@tanstack/react-query";
import {
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  useLocation,
} from "@tanstack/react-router";
import { LayoutGrid, Server } from "lucide-react";
import { lazy, Suspense, useEffect } from "react";
import { Pending } from "../../../../packages/ui/src";
import { DELETION_REQUESTS, USER_REPORTS } from "../../../../src/core/app-head";
import type { Entry } from "../../../../src/shell/directory";
import { appHref } from "../../../client";
import { accountHref } from "../../../hosts";
import { AccountCenter } from "../../../shell/account/center";
import {
  DoorFace,
  door,
  PhoneDoor,
  SignOutDoor,
} from "../../../shell/account/doors";
import { Doors } from "../../../shell/account/parts";
import { browserHistory } from "../../../shell/history";
import { connectLayers } from "../../../shell/layers";
import { Styles } from "../../../shell/styles";
import { AppFrame, OldPage } from "../../frame";
import { AccountPage } from "./accounts";
import { AuditPage } from "./audit";
import { CreditsPage } from "./credits";
import styles from "./platform.css?url";
import { ServersPage } from "./servers";

const Promotions = lazy(() => import("../../../promotion/page"));

const entry = (
  id: string,
  sign: Entry["sign"],
  name: string,
  to: string,
): Entry => ({ id, group: "settings", sign, name, to });
const ENTRIES: Entry[] = [
  entry("servers", "icon:shield", "Servers", "/platform"),
  entry("accounts", "icon:users", "Accounts", "/platform/accounts"),
  entry("reports", "icon:megaphone", "Reports", USER_REPORTS),
  entry("deletions", "icon:inbox", "Deletion requests", DELETION_REQUESTS),
  entry("audit", "icon:history", "Audit", "/platform/audit"),
  entry(
    "promotions",
    "icon:clipboard-list",
    "Promotions",
    "/platform/promotion",
  ),
];

/** The reports and deletion requests are drawn by the server: this address has to be read
 * from it. */
function ServerDrawn() {
  useEffect(() => location.reload(), []);
  return <Pending page />;
}

function Screen({ path }: { path: string }) {
  const server = path.match(/^\/platform\/servers\/(\d{17,20})$/)?.[1];
  const credits = path.match(
    /^\/platform\/servers\/(\d{17,20})\/credits$/,
  )?.[1];
  const account = path.match(/^\/platform\/accounts\/(\d{17,20})$/)?.[1];
  if (credits) return <CreditsPage key={credits} guild={credits} />;
  if (account || path === "/platform/accounts")
    return <AccountPage open={account} />;
  if (path === "/platform/audit") return <AuditPage />;
  if (path === USER_REPORTS || path === DELETION_REQUESTS)
    return <ServerDrawn />;
  if (path === "/platform/promotion")
    return (
      <OldPage title="Promotions" kind="own">
        <Suspense fallback={<Pending page />}>
          <Promotions />
        </Suspense>
      </OldPage>
    );
  return <ServersPage open={server} />;
}

function Operator() {
  return (
    <AccountCenter servers={[]} onServer={() => {}}>
      <Doors>
        <a className={door} href={accountHref()}>
          <DoorFace sign={<Server />} name="Account" />
        </a>
        <a className={door} href={appHref("/apps")}>
          <DoorFace sign={<LayoutGrid />} name="My apps" />
        </a>
        <SignOutDoor />
        <PhoneDoor />
      </Doors>
    </AccountCenter>
  );
}

function Frame() {
  const client = useQueryClient();
  const path = useLocation({ select: (location) => location.pathname });
  useEffect(() => {
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) void client.resetQueries({ queryKey: ["platform"] });
    };
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, [client]);
  const here =
    [...ENTRIES].reverse().find((item) => path.startsWith(item.to)) ??
    ENTRIES[0];
  return (
    <div className="office-platform">
      <Styles href={styles} />
      <AppFrame
        app="dashboard"
        level={undefined}
        entries={ENTRIES}
        marked={here?.id}
        bar={{ next: "/platform", first: ENTRIES[0], main: ENTRIES[1] }}
        teams={new Map()}
        viewer={{}}
        where={{
          name: "All servers",
          sign: <Server size={28} aria-hidden />,
        }}
        themeTeams={[]}
        account={<Operator />}
      >
        <Screen path={path} />
      </AppFrame>
    </div>
  );
}

const root = createRootRoute({ component: Frame });
const page = (path: string) =>
  createRoute({ getParentRoute: () => root, path, component: () => null });

let router: ReturnType<typeof make> | undefined;
function make() {
  const history = browserHistory();
  const made = createRouter({
    history,
    routeTree: root.addChildren([page("/platform"), page("/platform/$")]),
  });
  connectLayers(history, made);
  return made;
}

export function PlatformApp() {
  router ??= make();
  return <RouterProvider router={router as never} />;
}
