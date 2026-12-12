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
import { appsQuery } from "../client";
import { Sheet } from "../ui";
import { scopedSearch, useWorkspace } from "../workspace";

export type GameBack = {
  to: "/apps/gameday";
  search: Record<string, string | undefined>;
};

function LauncherBack() {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const { data } = useQuery(appsQuery());
  // The list groups all server grants by app, including Stride.
  if (!data || data.apps.length < 2) return null;
  return (
    <Link
      className="button button--quiet icon-button"
      aria-label={MY_APPS}
      title={MY_APPS}
      to="/apps"
      search={scopedSearch(search, guild, { from: "app" })}
    >
      <ChevronLeft size={20} aria-hidden />
    </Link>
  );
}

export function AppHeader({
  app,
  title,
  lead,
  back,
  children,
  utility,
  home,
}: {
  app: AppId;
  title?: string;
  lead?: ReactNode;
  back?: GameBack;
  children?: ReactNode;
  utility?: boolean;
  home?: Pick<LinkComponentProps<"a">, "to" | "search">;
}) {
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
      ) : (
        <LauncherBack />
      )}
      {home ? (
        <Link className="utility-brand" aria-label={APP_NAMES[app]} {...home}>
          {mark}
        </Link>
      ) : (
        mark
      )}
      {lead}
      {title && <h1>{title}</h1>}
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
