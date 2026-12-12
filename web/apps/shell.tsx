import { useQuery } from "@tanstack/react-query";
import {
  Link,
  type LinkComponentProps,
  useSearch,
} from "@tanstack/react-router";
import { ChevronLeft, LayoutGrid } from "lucide-react";
import type { ReactNode } from "react";
import { MY_APPS } from "../../src/copy";
import { APP_NAMES, type AppId, appMarkPath } from "../../src/core/app-names";
import { Crest } from "../brand";
import { appsQuery } from "../client";
import { Sheet } from "../ui";
import { scopedSearch, useWorkspace } from "../workspace";

export type GameBack = {
  to: "/apps/gameday";
  search: Record<string, string | undefined>;
};

export type HeaderTeam = { name: string; logo?: string | null };

export function AppHeader({
  app,
  title: fallback,
  team: selected,
  back,
  children,
  utility,
  home,
}: {
  app: AppId;
  title?: string;
  team?: HeaderTeam;
  back?: GameBack;
  children?: ReactNode;
  utility?: boolean;
  home?: Pick<LinkComponentProps<"a">, "to" | "search">;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const staff = app === "dashboard" || app === "sharpening";
  const { data } = useQuery({ ...appsQuery(), enabled: !back || staff });
  const teams = staff
    ? data?.apps
        .find((item) => item.id === app)
        ?.servers?.find((server) => server.guildId === guild)?.teams
    : undefined;
  const team = selected ?? (teams?.length === 1 ? teams[0] : undefined);
  const title = team?.name ?? (teams && teams.length > 1 ? "Home" : fallback);
  const Heading = utility ? "span" : "h1";
  const mark = (
    <img
      className="app-header-mark"
      src={appMarkPath(app)}
      width="28"
      height="28"
      alt={title === APP_NAMES[app] ? "" : APP_NAMES[app]}
    />
  );
  return (
    <header
      className={utility ? "app-header utility" : "app-header"}
      data-tour-clear
    >
      {back ? (
        <Link
          className="button button--quiet icon-button"
          aria-label="Back"
          title="Back"
          {...back}
        >
          <ChevronLeft size={20} aria-hidden />
        </Link>
      ) : data && data.apps.length > 1 ? (
        <Link
          className="button button--quiet icon-button"
          aria-label={MY_APPS}
          title={MY_APPS}
          to="/apps"
          search={scopedSearch(search, guild, { from: "app" })}
        >
          <ChevronLeft size={20} aria-hidden />
        </Link>
      ) : null}
      {home ? (
        <Link className="utility-brand" aria-label={APP_NAMES[app]} {...home}>
          {mark}
        </Link>
      ) : (
        mark
      )}
      {team && (
        <Crest
          team={{ name: team.name, logoUrl: team.logo }}
          size={22}
          decorative
        />
      )}
      {title && <Heading className="app-header-title">{title}</Heading>}
      {children}
    </header>
  );
}

export function AppSheetTitle({ app, title }: { app: AppId; title: string }) {
  return (
    <div className="app-sheet-title">
      <img src={appMarkPath(app)} width="28" height="28" alt={APP_NAMES[app]} />
      <strong>{title}</strong>
    </div>
  );
}

/** The full-screen app frame: header, content, dock, and the bottom sheets. */
export function AppShell({
  app,
  title,
  label,
  header,
  dock,
  options,
  children,
}: {
  app: AppId | "launcher";
  title: string;
  label: string;
  header?: ReactNode;
  dock?: ReactNode;
  /** The Options sheet; the launcher link joins it with the launcher. */
  options?: { title: string; onClose: () => void; children: ReactNode };
  /** Media behind the dock, then the other sheets. */
  children?: ReactNode;
}) {
  return (
    <main className="app" id="main" data-app={app} aria-label={label}>
      {header ?? (app !== "launcher" && <AppHeader app={app} title={title} />)}
      {children}
      {dock && <div className="app-dock">{dock}</div>}
      {options && (
        <Sheet
          title={options.title}
          onClose={options.onClose}
          titleContent={
            app !== "launcher" && (
              <AppSheetTitle app={app} title={options.title} />
            )
          }
        >
          {options.children}
          <Link
            className="button button--secondary"
            to="/apps"
            search={{ from: "app" }}
          >
            <LayoutGrid size={17} aria-hidden /> {MY_APPS}
          </Link>
        </Sheet>
      )}
    </main>
  );
}
