import type { ReactNode } from "react";
import { interfaceMarkPath } from "../src/core/app-names";
import { entryApp } from "../src/core/sweater";
import { internalPath } from "../src/hosts";
import { ThemeButton } from "./apps/theme-picker";
import { appHref } from "./client";
import { HockeySweater } from "./entry-sweater";
import { useProductTheme } from "./theme";
import { Button, useRecoveryFocus } from "./ui";

/* Access and recovery share the sign-in layout and the requested app’s crest. */
export function AccessCard({
  title,
  children,
  onSignOut,
  signingOut = false,
}: {
  title: string;
  children?: ReactNode;
  onSignOut?: () => void;
  signingOut?: boolean;
}) {
  const actions = useRecoveryFocus();
  const address = new URL(location.pathname + location.search, location.origin);
  const app = entryApp(internalPath(address) + address.search);
  const theme = useProductTheme(app ?? "launcher");
  return (
    <div className="access-surface">
      <div className="wardrobe">
        <header className="site-top">
          <span className="site-lockup">
            <img
              src={interfaceMarkPath("launcher", "snow")}
              width={30}
              height={30}
              alt=""
            />
            <span>Sharpen</span>
          </span>
          <ThemeButton theme={theme} />
        </header>
        <HockeySweater app={app} />
      </div>
      <div className="entry-content">
        <main id="main" className="entry-body">
          <h1 className={title === "Sharpen" ? "sr-only" : undefined}>
            {title}
          </h1>
          <div className="access-actions" ref={actions}>
            {children}
            {onSignOut && (
              <Button onClick={onSignOut} disabled={signingOut} variant="quiet">
                Sign out
              </Button>
            )}
          </div>
        </main>
        <footer className="entry-footer">
          <nav aria-label="Legal">
            <a href={appHref("/privacy")}>Privacy</a>
            <a href={appHref("/terms")}>Terms</a>
          </nav>
        </footer>
      </div>
    </div>
  );
}
