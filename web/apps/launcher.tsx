import { useQuery } from "@tanstack/react-query";
import { Link, useRouter, useSearch } from "@tanstack/react-router";
import { CircleUser } from "lucide-react";
import { useEffect, useState } from "react";
import { MY_APPS } from "../../src/copy";
import { appMarkPath } from "../../src/core/app-names";
import { pickServer } from "../../src/core/app-selection";
import { hostMode, publicUrl } from "../../src/hosts";
import { CANONICAL_ORIGIN } from "../../src/origin";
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
import { Avatar, Brand, Empty, Failure, Pending, SelectField } from "../ui";
import { ExternalLink, signInUrl } from "../workspace";
import { APP_PRELOAD } from "./registry";
import { AppShell } from "./shell";

type Entry = AppList["apps"][number];
type Server = Entry["servers"][number];

/** Where the person goes straight away: the only app, in a frame the Activity can show or in the browser. */
function directTarget(list: AppList, named?: string) {
  const app = list.apps[0];
  if (list.apps.length !== 1 || !app || (embedded && app.embedded !== "frame"))
    return undefined;
  const server = pickServer(app.servers, rememberedServer(), named);
  return server && `${app.route}?guild=${server.guildId}`;
}

export function Launcher() {
  const search = useSearch({ strict: false });
  const router = useRouter();
  const apps = useQuery(appsQuery());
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
    for (const server of app.servers)
      if (!servers.has(server.guildId) || server.today)
        servers.set(server.guildId, server);
  const all = [...servers.values()];
  const guild =
    all.find((server) => server.guildId === chosen)?.guildId ??
    pickServer(all, rememberedServer(), search.guild)?.guildId;
  const rows =
    list?.apps.flatMap((app) => {
      const server = app.servers.find((item) => item.guildId === guild);
      return server ? [{ app, server }] : [];
    }) ?? [];
  const scoped = guild ? { guild } : {};
  const player = rows.find(({ app }) => app.id === "player");
  const identity = player?.server.identity;
  const origin = embedded
    ? CANONICAL_ORIGIN
    : (globalThis.location?.origin ?? CANONICAL_ORIGIN);

  const selected = guild && servers.get(guild);
  return (
    <AppShell app="launcher" title={MY_APPS} label={MY_APPS}>
      <div className="launcher-screen">
        <header className="launcher-bar">
          <div className="launcher-wrap">
            <Brand to="/apps" search={{ from: "app" }} />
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
                  href={publicUrl(
                    guild ? `/signin?guild=${guild}` : "/signin",
                    origin,
                  )}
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
            {all.length > 1 ? (
              <SelectField
                className="launcher-select"
                label="Server"
                hideLabel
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
            <Failure error={apps.error} retry={() => void apps.refetch()} />
          ) : !list || target ? (
            <Pending />
          ) : !rows.length ? (
            <Empty
              action={
                <ExternalLink
                  className="button button--secondary"
                  href={publicUrl("/docs/start/apps", origin)}
                >
                  App guide
                </ExternalLink>
              }
            >
              No apps available for this account.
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
                        search={{ guild: server.guildId }}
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
