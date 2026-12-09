import { LayoutGrid } from "lucide-react";
import type { ReactNode } from "react";
import { Sheet } from "../ui";
import { useAppContext } from "./context";
import type { AppId } from "./run";

/** The full-screen app frame: header, content, dock, and the bottom sheets. */
export function AppShell({
  app,
  title,
  label,
  dock,
  options,
  children,
}: {
  app: AppId;
  title: string;
  label: string;
  dock?: ReactNode;
  /** The Options sheet; the shell ends it with Apps. */
  options?: { title: string; onClose: () => void; children: ReactNode };
  /** Media behind the dock, then the other sheets. */
  children?: ReactNode;
}) {
  const { guild } = useAppContext(app);
  return (
    <main className="app" id="main" aria-label={label}>
      <header className="app-header">
        <img src="/icon.svg" width="28" height="28" alt="Sharpen" />
        <h1>{title}</h1>
      </header>
      {children}
      {dock && <div className="app-dock">{dock}</div>}
      {options && (
        <Sheet title={options.title} onClose={options.onClose}>
          {options.children}
          <a
            className="button button--quiet"
            href={`/apps?from=app${guild ? `&guild=${guild}` : ""}`}
          >
            <LayoutGrid size={17} aria-hidden /> Apps
          </a>
        </Sheet>
      )}
    </main>
  );
}
