import { Link } from "@tanstack/react-router";
import { LayoutGrid } from "lucide-react";
import type { ReactNode } from "react";
import { HOME_BASE } from "../../src/copy";
import { Sheet } from "../ui";
import type { AppId } from "./run";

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
              src="/brand/four-reverse.svg"
              width="28"
              height="28"
              alt="Sharpen"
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
            <LayoutGrid size={17} aria-hidden /> {HOME_BASE}
          </Link>
        </Sheet>
      )}
    </main>
  );
}
