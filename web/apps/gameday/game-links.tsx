import { Temporal } from "@js-temporal/polyfill";
import { Link, useSearch } from "@tanstack/react-router";
import { ArrowUpRight, Ellipsis } from "lucide-react";
import type { Search } from "../../router";
import { IconButton } from "../../ui";
import { scopedSearch } from "../../workspace";
import type { GameBack } from "../shell";
import { useRollRows } from "./attendance";
import type { ScreenProps } from "./frame";
import type { Game } from "./ops";
import type { GameStep } from "./steps";

type GameTab = GameStep | "game";
type Selection = Pick<Game, "id" | "teamId">;
export type RallyBack = GameBack & {
  to: "/apps/gameday" | "/apps/gameday/team/$view";
};

/** Carry the calendar's selection, never a destination URL or an unverified team. */
function calendarSelection({ day, view }: Search) {
  const valid: Search = {};
  if (view === "agenda" || view === "month") valid.view = view;
  if (typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day)) {
    try {
      valid.day = Temporal.PlainDate.from(day).toString();
    } catch {
      // An obsolete or invalid day falls back to the calendar's default.
    }
  }
  return valid;
}

export function gameBack(
  search: Search,
  guild: string,
  team?: string,
): RallyBack {
  if (team && search.origin === "schedule")
    return {
      to: "/apps/gameday/team/$view",
      params: { view: "games" },
      search: scopedSearch(search, guild, {
        team,
        ...calendarSelection(search),
      }),
      replace: true,
      label: "Calendar",
    };
  return { to: "/apps/gameday", search: scopedSearch(search, guild, { team }) };
}

export function gameLink(
  search: Search,
  guild: string,
  game: Selection,
  tab: GameTab,
  fromCalendar = search.origin === "schedule",
) {
  return {
    to: "/apps/gameday/$gameId" as const,
    params: { gameId: game.id },
    search: scopedSearch(search, guild, {
      team: game.teamId,
      ...(fromCalendar && { origin: "schedule", ...calendarSelection(search) }),
      tab,
    }),
  };
}

export function GameLinks({
  props,
  onOptions,
}: {
  props: ScreenProps;
  onOptions: () => void;
}) {
  const search = useSearch({ strict: false });
  const { game, guild, home } = props;
  const { ids, statusOf } = useRollRows(props);
  const here = ids.filter((id) => statusOf(id) === "here").length;
  const open = (tab: GameTab) =>
    gameLink(search, guild, game, tab, !home && search.origin === "schedule");
  return (
    <nav className="gd-game-links" aria-label="Game">
      <Link {...open(home ? "game" : "lineup")}>
        {home ? "Game details" : "Full lineup"}
        <ArrowUpRight aria-hidden size={16} />
      </Link>
      <Link {...open("roll")}>
        Roll call{" "}
        {home && props.step === "roll" && ids.length ? (
          <span>
            {here}/{ids.length}
            <span className="sr-only"> here</span>
          </span>
        ) : (
          <ArrowUpRight aria-hidden size={16} />
        )}
      </Link>
      <Link {...open("after")}>
        Wrap-up <ArrowUpRight aria-hidden size={16} />
      </Link>
      <IconButton label="Options" variant="quiet" onClick={onOptions}>
        <Ellipsis size={21} aria-hidden />
      </IconButton>
    </nav>
  );
}
