import { useQuery } from "@tanstack/react-query";
import {
  Link,
  useNavigate,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import { CircleUser } from "lucide-react";
import { useEffect } from "react";
import { MY_APPS } from "../../src/copy";
import { appMarkPath } from "../../src/core/app-names";
import { directAppPath, pickServer } from "../../src/core/app-selection";
import { hostMode, publicUrl } from "../../src/hosts";
import {
  ApiError,
  type AppList,
  appHref,
  appsQuery,
  embedded,
  rememberedServer,
  rememberServer,
} from "../client";
import { ownProfilePath } from "../own-profile";
import { Avatar, Brand, Empty, Failure, Pending, SelectField } from "../ui";
import {
  ExternalLink,
  MembershipActions,
  scopedSearch,
  signInUrl,
  useMembershipRefresh,
} from "../workspace";
import { APP_PRELOAD } from "./registry";
import { AppShell } from "./shell";

type Entry = AppList["apps"][number];
type Server = Entry["servers"][number];

export function Launcher() {
  const search = useSearch({ strict: false });
  const router = useRouter();
  const apps = useQuery({ ...appsQuery(), refetchOnMount: "always" });
  const navigate = useNavigate();
  const target =
    apps.isSuccess && apps.isFetchedAfterMount && search.from !== "app"
      ? directAppPath(
          apps.data.apps,
          rememberedServer(),
          search.guild,
          embedded,
        )
      : undefined;
  useEffect(() => {
    if (!target) return;
    // Hosts are split: the only app opens on its own host, not as a route of this one.
    if (!embedded && hostMode(location.hostname) !== "single")
      location.replace(publicUrl(target, location.origin));
    else router.history.replace(target);
  }, [router, target]);
  useEffect(() => {
    if (
      !embedded &&
      apps.error instanceof ApiError &&
      apps.error.status === 401
    )
      location.replace(signInUrl(`/apps${location.search}`));
  }, [apps.error]);

  const list =
    apps.isSuccess && apps.isFetchedAfterMount ? apps.data : undefined;
  const servers = new Map<string, Server>();
  for (const app of list?.apps ?? [])
    for (const server of app.servers)
      if (!servers.has(server.guildId) || server.today)
        servers.set(server.guildId, server);
  const all = [...servers.values()];
  const guild = pickServer(all, rememberedServer(), search.guild)?.guildId;
  const refreshMembership = useMembershipRefresh("apps", !!list && !guild);
  const rows =
    list?.apps.flatMap((app) => {
      const server = app.servers.find((item) => item.guildId === guild);
      return server ? [{ app, server }] : [];
    }) ?? [];
  const scoped = scopedSearch(search, guild ?? "");
  const home = (id?: string) => scopedSearch(search, id ?? "", { from: "app" });
  const player = rows.find(({ app }) => app.id === "player");
  const identity = player?.server.identity;

  const selected = guild && servers.get(guild);
  return (
    <AppShell app="launcher" title={MY_APPS} label={MY_APPS}>
      <div className="launcher-screen">
        <header className="launcher-bar">
          <div className="launcher-wrap">
            <Brand to="/apps" search={home(guild ?? search.guild)} />
            <nav aria-label="Account">
              {selected && (
                <Link
                  className="button button--quiet launcher-profile"
                  aria-label={
                    identity
                      ? `My profile, ${identity.name}${identity.number ? `, number ${identity.number}` : ""}`
                      : "My profile"
                  }
                  to={ownProfilePath(!!player)}
                  search={scoped}
                >
                  <CircleUser size={18} aria-hidden />
                  <span className="launcher-person">
                    {identity?.name || "My profile"}
                  </span>
                  {identity?.number && (
                    <strong className="launcher-number">
                      #{identity.number}
                    </strong>
                  )}
                </Link>
              )}
              {!embedded && (
                <a
                  className="button button--quiet"
                  href={appHref(guild ? `/signin?guild=${guild}` : "/signin")}
                >
                  Account
                </a>
              )}
            </nav>
          </div>
        </header>
        <div className="launcher-wrap launcher-content">
          <div className="launcher-title">
            <h1>{MY_APPS}</h1>
            {all.length > 1 || (!guild && all.length > 0) ? (
              <SelectField
                className="launcher-select"
                label="Server"
                hideLabel
                required
                empty="Choose a server"
                value={guild ?? ""}
                onValueChange={(id) => {
                  if (!id) return;
                  rememberServer(id);
                  void navigate({
                    to: "/apps",
                    search: home(id),
                    replace: true,
                    resetScroll: false,
                  });
                }}
                options={all.map((server) => ({
                  value: server.guildId,
                  label: server.name,
                  content: (
                    <span className="launcher-server">
                      <Avatar name={server.name} src={server.icon} size={24} />
                      {server.name}
                    </span>
                  ),
                }))}
              />
            ) : selected ? (
              <span className="launcher-server">
                <Avatar name={selected.name} src={selected.icon} size={24} />
                {selected.name}
              </span>
            ) : null}
          </div>
          {apps.error && !target ? (
            <Failure error={apps.error} retry={refreshMembership} />
          ) : !list || target ? (
            <Pending />
          ) : !rows.length ? (
            <Empty
              action={
                <>
                  <MembershipActions
                    installUrl={list.installUrl}
                    guild={search.guild}
                    retry={refreshMembership}
                  />
                  <ExternalLink
                    className="button button--secondary"
                    href={appHref("/docs/start/apps")}
                  >
                    App guide
                  </ExternalLink>
                </>
              }
            >
              {search.guild
                ? "Server unavailable."
                : "No apps available for this account."}
            </Empty>
          ) : (
            <ul className="app-list" aria-label="Available apps">
              {rows.map(({ app, server }) => {
                const preload = APP_PRELOAD[app.id];
                const content = (
                  <>
                    <span className="app-icon">
                      <img
                        src={appMarkPath(app.id)}
                        width={26}
                        height={26}
                        alt=""
                      />
                    </span>
                    <span className="app-row-copy">
                      <strong>{app.name}</strong>
                      <small>{server.context}</small>
                    </span>
                  </>
                );
                return (
                  <li key={app.id} className="app-item">
                    {embedded && app.embedded === "browser" ? (
                      <ExternalLink
                        className="app-row"
                        href={appHref(`${app.route}?guild=${server.guildId}`)}
                      >
                        {content}
                      </ExternalLink>
                    ) : (
                      <Link
                        className="app-row"
                        to={app.route}
                        search={scoped}
                        onPointerEnter={() => void preload?.()}
                        onFocus={() => void preload?.()}
                      >
                        {content}
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </AppShell>
  );
}
