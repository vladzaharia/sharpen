import { CheckCheck, Search } from "lucide-react";
import { Pending, sideHere } from "../ui";
import { Cloth } from "./home/cloth";

/** The frame before anybody knows what stands in it: the same as in `index.html`, so nothing moves
 * when the script takes over, nor when the app does. */
export function FirstFrame({
  name,
  sweater,
}: {
  name: string;
  sweater?: boolean;
}) {
  return (
    <main aria-label={name}>
      <div className="first-frame" data-beside={sideHere() ? "" : undefined}>
        <div className="shell-header" aria-hidden="true">
          <div className="shell-header__side">
            <span className="shell-header__button">
              <i className="first-frame__mark" />
              <b className="shell-header__app" />
            </span>
          </div>
        </div>
        <div className="shell-bar" aria-hidden="true">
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
        {sweater ? (
          <div className="first-frame__sweater">
            <div>
              <Cloth waiting />
            </div>
          </div>
        ) : (
          <Pending page />
        )}
      </div>
    </main>
  );
}

/** The same without an app: My apps, whose sweater stands from the start, or a page that has no
 * banner (`frame.css`). */
export const HomePending = () => (
  <FirstFrame
    name="Sharpen"
    sweater={!("rinks" in document.documentElement.dataset)}
  />
);
