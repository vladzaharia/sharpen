import { Link } from "@tanstack/react-router";
import { LayoutGrid } from "lucide-react";
import type { ReactNode } from "react";
import { MY_APPS } from "../../src/copy";
import { APP_NAMES, type AppId, appMarkPath } from "../../src/core/app-names";
import { Sheet } from "../ui";

/** The full-screen app frame: header, content, dock, and the bottom sheets. */
export function AppShell({
  app,
  title,
  label,
  brand = false,
  header,
  dock,
  options,
  children,
}: {
  app: AppId | "launcher";
  title: string;
  label: string;
  /** The logo and title header, for the launcher and Game Day; the Sharpening camera has none. */
  brand?: boolean;
  /** An app's own header, in place of the brand header. */
  header?: ReactNode;
  dock?: ReactNode;
  /** The Options sheet; the launcher link joins it with the launcher. */
  options?: { title: string; onClose: () => void; children: ReactNode };
  /** Media behind the dock, then the other sheets. */
  children?: ReactNode;
}) {
  return (
    <main className="app" id="main" data-app={app} aria-label={label}>
      {header ??
        (brand && (
          <header className="app-header">
            <img
              src={
                app === "launcher"
                  ? "/brand/four-reverse.svg"
                  : appMarkPath(app)
              }
              width="28"
              height="28"
              alt={
                app === "launcher"
                  ? "Sharpen"
                  : title === APP_NAMES[app]
                    ? ""
                    : APP_NAMES[app]
              }
            />
            <h1>{title}</h1>
          </header>
        ))}
      {children}
      {dock && <div className="app-dock">{dock}</div>}
      {options && (
        <Sheet title={options.title} onClose={options.onClose}>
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
