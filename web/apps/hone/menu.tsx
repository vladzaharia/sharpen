import { Link, useLocation, useSearch } from "@tanstack/react-router";
import {
  CalendarClock,
  ChartNoAxesColumn,
  ClipboardList,
  Dumbbell,
  LayoutDashboard,
  Route,
  Shield,
} from "lucide-react";
import { useCallback, useRef } from "react";
import { GOALIE_TRAINING, TRAINING_TITLES } from "../../../src/copy";
import { playerPaths } from "../../routes";
import { scopedSearch, useWorkspace } from "../../workspace";
import { HeaderMenuPanel, moveFocus, useHeaderMenu } from "../header-menu";
import { HoneNav, honeTitle } from "./mark";

const overview = [
  ["hub", "Overview", LayoutDashboard],
  ["findings", "Reviews", ChartNoAxesColumn],
  ["coaching", "Coaching", ClipboardList],
  ["ice", "Open ice", CalendarClock],
] as const;
const training = [
  ["onice", TRAINING_TITLES.onice, Route],
  ["away", TRAINING_TITLES.away, Dumbbell],
  ["goalies", GOALIE_TRAINING, Shield],
] as const;
const practice = [
  ["onice", "OnIce practice", Route],
  ["goalies", "Goalie practice", Shield],
] as const;
const title = honeTitle("plus");

export function HoneMenu({
  team,
  staff = false,
  current,
}: {
  team: string;
  staff?: boolean;
  current: boolean;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const first = useRef<HTMLAnchorElement>(null);
  const menu = useHeaderMenu();
  const { observe } = menu;
  const bind = useCallback(
    (node: HTMLButtonElement | null) => {
      button.current = node;
      return observe(node);
    },
    [observe],
  );
  const open = menu.active === title;
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  // Choosing the same destination again should leave a nested drill or report.
  const visit = useLocation({ select: (l) => l.state.__TSR_key });
  const list = (
    items: typeof overview | typeof training | typeof practice,
    heading?: string,
  ) => (
    <ul aria-label={heading}>
      {items.map(([page, label, Icon]) => {
        const props = {
          ref: page === "hub" ? first : undefined,
          className: "nav-link",
          search: scopedSearch(search, guild, {
            team,
            section: page === "hub" ? undefined : page,
          }),
          state: { honeVisit: visit },
          replace: true,
          preload: false as const,
          activeOptions: { exact: true },
          children: (
            <>
              <Icon size={18} aria-hidden />
              <span>{label}</span>
            </>
          ),
        };
        return (
          <li key={page}>
            {staff ? (
              <Link
                {...props}
                to="/apps/gameday/team/$view"
                params={{ view: "hone" }}
              />
            ) : (
              <Link {...props} to={playerPaths.hone} />
            )}
          </li>
        );
      })}
    </ul>
  );
  return (
    <>
      <button
        type="button"
        className="hone-nav"
        ref={bind}
        aria-current={current ? "page" : undefined}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          button.current?.focus({ preventScroll: true });
          if (open) menu.close();
          else menu.show(title);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            menu.show(title);
          }
        }}
      >
        <HoneNav tier="plus" />
      </button>
      <HeaderMenuPanel menu={menu} button={button} title={title} first={first}>
        <nav
          aria-label={title}
          className="office-sub hone-menu"
          onKeyDown={moveFocus}
        >
          {list(overview)}
          <p className="nav-heading" aria-hidden>
            {staff ? "Practice" : "Training"}
          </p>
          {staff ? list(practice, "Practice") : list(training, "Training")}
        </nav>
      </HeaderMenuPanel>
    </>
  );
}
