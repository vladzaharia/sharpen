import {
  CalendarCheck,
  CalendarDays,
  ContactRound,
  ListTodo,
  ScanLine,
  Search,
} from "lucide-react";
import { HONE_PLUS, TRAINING } from "../../src/copy";
import { recalledTraining } from "../shell/recalled";
import { Sign } from "../shell/sign";
import { Pending, sideHere } from "../ui";
import { Cloth } from "./home/cloth";
import { HoneMark } from "./hone/mark";

/** The frame before anybody knows what stands in it: the same as in `index.html`, so nothing moves
 * when the script takes over, nor when the app does. */
export function FirstFrame({
  name,
  sweater,
}: {
  name: string;
  sweater?: boolean;
}) {
  const plus = recalledTraining() === "plus";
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
          {/* Each app's own places; `frame.css` shows the ones of this app. */}
          <span
            className="shell-bar__place"
            data-for="player gameday sharpening"
          >
            <span className="shell-bar__sign">
              <ListTodo />
            </span>
            <span>Next</span>
          </span>
          <span className="shell-bar__place" data-for="dashboard">
            <span className="shell-bar__sign">
              <CalendarCheck />
            </span>
            <span>This week</span>
          </span>
          <span className="shell-bar__place" data-for="dashboard">
            <span className="shell-bar__sign">
              <ContactRound />
            </span>
            <span>People</span>
          </span>
          <span className="shell-bar__place" data-for="sharpening">
            <span className="shell-bar__sign">
              <ScanLine />
            </span>
            <span>Scan</span>
          </span>
          <span className="shell-bar__place" data-for="player">
            <span className="shell-bar__sign">
              <CalendarDays />
            </span>
            <span>Calendar</span>
          </span>
          <span className="shell-bar__place" data-for="gameday" />
          {/* `frame.css` shows Training only where that is what was here last. */}
          <span
            className={`shell-bar__place${plus ? "" : " first-frame__training"}`}
            data-for="player gameday"
          >
            <span className="shell-bar__sign">
              {plus ? <HoneMark plus size={24} /> : <Sign of="training" />}
            </span>
            <span>{plus ? HONE_PLUS : TRAINING}</span>
          </span>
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
