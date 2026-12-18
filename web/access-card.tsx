import type { ReactNode } from "react";
import { REPORT_LABEL } from "../src/copy";
import { DELETE_ACCOUNT, REPORT_ABUSE } from "../src/core/app-head";
import { entryApp } from "../src/core/sweater";
import { internalPath } from "../src/hosts";
import { appHref } from "./client";
import { EntryHeader } from "./entry-header";
import { HockeySweater } from "./entry-sweater";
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
  return (
    <div className="access-surface">
      <div className="wardrobe">
        <EntryHeader app={app} />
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
              <>
                <a
                  className="button button--secondary"
                  href={appHref(REPORT_ABUSE)}
                >
                  {REPORT_LABEL}
                </a>
                <Button
                  onClick={onSignOut}
                  disabled={signingOut}
                  variant="quiet"
                >
                  Sign out
                </Button>
                <a
                  className="button button--quiet"
                  href={appHref(DELETE_ACCOUNT)}
                >
                  Delete account
                </a>
              </>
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
