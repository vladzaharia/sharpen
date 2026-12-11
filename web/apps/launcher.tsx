import { useQuery } from "@tanstack/react-query";
import { Link, useRouter, useSearch } from "@tanstack/react-router";
import { CircleUser, LogOut } from "lucide-react";
import { useEffect, useState } from "react";
import { HOME_BASE } from "../../src/copy";
import { hostMode, publicUrl } from "../../src/hosts";
import {
  ApiError,
  type AppList,
  appsQuery,
  embedded,
  rememberedServer,
  rememberServer,
} from "../client";
import { appHref } from "../hosts";
import { ownProfilePath } from "../own-profile";
import { Avatar, Button, Empty, Failure, Pending, SelectField } from "../ui";
import { ExternalLink, signInUrl, useSignOut } from "../workspace";
import { APP_REGISTRY } from "./registry";
import { AppShell } from "./shell";

type Entry = AppList["apps"][number];
type Server = Entry["servers"][number];

/** The server the list opens on: the remembered one, else one with a game or session today, else the first. */
function firstServer(servers: Server[], remembered?: string, named?: string) {
  return (
    servers.find((server) => server.guildId === named) ??
    servers.find((server) => server.guildId === remembered) ??
    servers.find((server) => server.today) ??
    servers[0]
  );
}

/** Where the person goes straight away: the only app, in a frame the Activity can show or in the browser. */
function directTarget(list: AppList, named?: string) {
  const app = list.apps[0];
  if (list.apps.length !== 1 || !app || (embedded && app.embedded !== "frame"))
    return undefined;
  const server = firstServer(app.servers, rememberedServer(), named);
  return server && `${app.route}?guild=${server.guildId}`;
}

export function Launcher() {
  const search = useSearch({ strict: false });
  const router = useRouter();
  const apps = useQuery(appsQuery());
  const { pending, signOut } = useSignOut();
  const [chosen, setChosen] = useState<string>();
  const target =
    apps.data && search.from !== "app"
      ? directTarget(apps.data, search.guild)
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

  const list = apps.data;
  const servers = new Map<string, Server>();
  for (const app of list?.apps ?? [])
    for (const server of app.servers) servers.set(server.guildId, server);
  const all = [...servers.values()];
  const guild =
    all.find((server) => server.guildId === chosen)?.guildId ??
    firstServer(all, rememberedServer(), search.guild)?.guildId;
  const rows =
    list?.apps.flatMap((app) => {
      const server = app.servers.find((item) => item.guildId === guild);
      return server ? [{ app, server }] : [];
    }) ?? [];
  const scoped = guild ? { guild } : {};

  return (
    <AppShell app="launcher" title={HOME_BASE} label={HOME_BASE} brand>
      <div className="app-page">
        <section
          className={`app-launcher${apps.error && !target ? "" : " panel"}`}
          aria-label={HOME_BASE}
        >
          {apps.error && !target ? (
            <Failure
              error={
                apps.error instanceof Error
                  ? apps.error
                  : new Error("Request failed.")
              }
              retry={() => void apps.refetch()}
            />
          ) : !list || target ? (
            <Pending />
          ) : !rows.length ? (
            <>
              <Empty>No apps.</Empty>
              <Link
                className="button button--primary"
                to="/profile"
                search={scoped}
              >
                <CircleUser size={18} aria-hidden /> My profile
              </Link>
              {!embedded && (
                <Button disabled={pending} onClick={signOut}>
                  <LogOut size={18} aria-hidden /> Sign out
                </Button>
              )}
            </>
          ) : (
            <>
              {all.length > 1 && (
                <SelectField
                  label="Server"
                  value={guild ?? ""}
                  onValueChange={(id) => {
                    if (!id) return;
                    rememberServer(id);
                    setChosen(id);
                  }}
                  options={all.map((server) => ({
                    value: server.guildId,
                    label: server.name,
                    content: (
                      <span className="actions">
                        <Avatar
                          name={server.name}
                          src={server.icon}
                          size={26}
                        />
                        {server.name}
                      </span>
                    ),
                  }))}
                />
              )}
              <ul className="app-list">
                {rows.map(({ app, server }) => {
                  const { preload } = APP_REGISTRY[app.id];
                  const content = (
                    <>
                      <img
                        className="app-icon"
                        src={`/app-icons/${app.id}/192.png`}
                        width={40}
                        height={40}
                        alt=""
                      />
                      <span>
                        <strong>{app.name}</strong>
                        <small>{server.context}</small>
                      </span>
                    </>
                  );
                  const open = () => void preload?.();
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
                          search={{ guild: server.guildId }}
                          onPointerEnter={open}
                          onFocus={open}
                        >
                          {content}
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ul>
              <div className="actions app-footer">
                <Link
                  className="button"
                  to={ownProfilePath(
                    rows.some(({ app }) => app.id === "player"),
                  )}
                  search={scoped}
                >
                  <CircleUser size={18} aria-hidden /> My profile
                </Link>
              </div>
            </>
          )}
        </section>
      </div>
    </AppShell>
  );
}
