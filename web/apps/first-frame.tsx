import { CheckCheck, Search } from "lucide-react";
import type { AppId } from "../../src/core/app-names";

/** The apps that stand in the shell. `frame.css` names them as well, for the time before a script. */
const SHELL_APPS: ReadonlySet<AppId> = new Set<AppId>([
  "player",
  "gameday",
  "sharpening",
  "dashboard",
]);
export const inShell = (app: AppId) => SHELL_APPS.has(app);

/** The frame before anybody knows what stands in it: the same as in `index.html`, so nothing moves
 * when the script takes over, nor when the app does. */
export function FirstFrame({ name }: { name: string }) {
  return (
    <main aria-label={name}>
      <div className="first-frame" aria-hidden="true">
        <div className="shell-header">
          <div className="shell-header__side">
            <span className="shell-header__button">
              <i className="first-frame__mark" />
              <b className="shell-header__app" />
            </span>
          </div>
        </div>
        <div className="shell-bar">
          <span className="shell-bar__place">
            <span className="shell-bar__sign">
              <CheckCheck />
            </span>
            <span>Next</span>
          </span>
          <span className="shell-bar__place" />
          <span className="shell-bar__place" />
          <span className="shell-bar__place">
            <span className="shell-bar__sign">
              <Search />
            </span>
            <span>Everything</span>
          </span>
        </div>
      </div>
      <p className="sr-only" role="status">
        Loading…
      </p>
    </main>
  );
}
