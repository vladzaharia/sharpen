import { useQuery } from "@tanstack/react-query";
import {
  Link,
  useNavigate,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import { ChevronRight, CircleUserRound } from "lucide-react";
import { useEffect } from "react";
import { MY_APPS, MY_PROFILE } from "../../src/copy";
import { interfaceMarkPath } from "../../src/core/app-names";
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
import { QueryFailure } from "../dashboard";
import { HockeySweater } from "../entry-sweater";
import { ownProfilePath } from "../own-profile";
import { Empty, Pending } from "../ui";
import {
  ExternalLink,
  MembershipActions,
  scopedSearch,
  signInUrl,
  useMembershipRefresh,
} from "../workspace";
import { APP_PRELOAD } from "./registry";
import { ServerChoice } from "./server-choice";
import { AppHeader, AppShell, HeaderIdentity } from "./shell";

type Entry = AppList["apps"][number];
type Server = Entry["servers"][number];

/** Game and session times stay together when a long context wraps. At large
 * text sizes the time itself may wrap if the line cannot contain it. */
function AppContext({ text }: { text: string }) {
  if (!text) return null;
  const time = /\b\d{1,2}:\d{2}\s+[ap]m$/i.exec(text);
  return (
    <small>
      {time ? (
        <>
          {text.slice(0, time.index)}
          <span>{time[0]}</span>
        </>
      ) : (
        text
      )}
    </small>
  );
}

export function Launcher() {
  const search = useSearch({ strict: false });
  const router = useRouter();
  const apps = useQuery({
    ...appsQuery(),
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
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
  // A different app can supply today's activity. Only the player grant for
  // this exact server can supply the name and number shown in the picker.
  const registrations = new Map(
    list?.apps
      .find((app) => app.id === "player")
      ?.servers.map((server) => [server.guildId, server.identity]),
  );
  const servers = new Map<string, Server>();
  for (const app of list?.apps ?? [])
    for (const server of app.servers)
      if (!servers.has(server.guildId) || server.today)
        servers.set(server.guildId, {
          ...server,
          identity: registrations.get(server.guildId),
        });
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

  const selected = guild ? servers.get(guild) : undefined;
  // Account needs the same server as the apps, even on a fresh unscoped visit.
  const accountReady = !target && Boolean(list || apps.error);
  const requested = guild ?? search.guild;
  const account = requested
    ? `/signin?guild=${encodeURIComponent(requested)}`
    : "/signin";
  return (
    <AppShell app="launcher" title={MY_APPS} label={MY_APPS}>
      <a className="skip-link" href="#apps">
        Skip to content
      </a>
      <div className="launcher-screen">
        <div className="wardrobe">
          <AppHeader
            app="launcher"
            home={{ to: "/apps", search: home(requested) }}
            context={
              <ServerChoice
                key={all.map(({ guildId }) => guildId).join(":")}
                selected={selected}
                servers={all}
                onChange={(id) => {
                  rememberServer(id);
                  void navigate({
                    to: "/apps",
                    search: home(id),
                    replace: true,
                    resetScroll: false,
                  });
                }}
              />
            }
          />
          <HockeySweater guild={guild} identity={identity} />
        </div>
        <div className="entry-content">
          <div id="apps" tabIndex={-1} className="entry-body">
            <div className="launcher-title">
              <h1>{MY_APPS}</h1>
              {!embedded && (
                <a
                  className="launcher-account"
                  href={accountReady ? appHref(account) : undefined}
                  aria-disabled={!accountReady || undefined}
                >
                  <CircleUserRound size={18} aria-hidden />
                  Account
                </a>
              )}
            </div>
            {apps.error && !target ? (
              <QueryFailure
                error={apps.error}
                retry={refreshMembership}
                accessAction={<MembershipActions retry={refreshMembership} />}
              />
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
              <>
                <nav aria-label="Available apps">
                  <ul className="app-list">
                    {rows.map(({ app, server }) => {
                      const preload = APP_PRELOAD[app.id];
                      const content = (
                        <>
                          <img
                            src={interfaceMarkPath(app.id)}
                            width={36}
                            height={36}
                            alt=""
                          />
                          <strong className="display">{app.name}</strong>
                          <AppContext text={server.context} />
                        </>
                      );
                      return (
                        <li key={app.id}>
                          {embedded && app.embedded === "browser" ? (
                            <ExternalLink
                              className="app-row"
                              href={appHref(
                                `${app.route}?guild=${server.guildId}`,
                              )}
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
                </nav>
                <Link
                  className="launcher-profile"
                  to={ownProfilePath(!!player)}
                  search={scoped}
                >
                  <HeaderIdentity number={identity?.number} />
                  <span className="launcher-person">
                    {identity?.name || MY_PROFILE}
                  </span>
                  {identity?.name && <small>{MY_PROFILE}</small>}
                  {identity?.number && <ChevronRight size={18} aria-hidden />}
                </Link>
              </>
            )}
          </div>
        </div>
      </div>
    </AppShell>
  );
}
