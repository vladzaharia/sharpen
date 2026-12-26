import { useIsFetching } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { ComponentProps, ReactNode } from "react";
import { type Paint, paintProps } from "../../../packages/ui/src/paint";
import { MY_SEASON, UPCOMING } from "../../../src/copy";
import { SeasonSwitch } from "../../parts/season/season-switch";
import { SEASON_VIEWS } from "../../parts/season/top";
import { playerPaths } from "../../routes";
import { useFrame } from "../../shell/frame";
import { Touches } from "../../shell/side";
import { useTop } from "../../shell/stage";
import { Styles } from "../../shell/styles";
import { scopedSearch } from "../../workspace";
import { PlayerPage } from "./app";
import { gamesSearch } from "./game-search";
import styles from "./season.css?url";
import { useSeasonPlace } from "./season-read";

type SeasonView = "upcoming" | "me" | "results" | "leaders" | "team";
export const VIEWS: { value: SeasonView; label: string }[] = [
  { value: "upcoming", label: UPCOMING },
  { value: "me", label: MY_SEASON },
  ...SEASON_VIEWS,
];

/** Where each view of the season is, for the season page and Upcoming. */
export function useOpenView(picked?: string) {
  const { guild, search, season, go } = useSeasonPlace();
  const navigate = useNavigate();
  const team = picked && { team: picked };
  const open = (next: SeasonView) => {
    if (next === "me") go({ ...team, ...(season && { season }) });
    else if (next === "team") go({ ...team, view: "team" });
    else
      void navigate({
        to: playerPaths.games,
        search: scopedSearch(
          search,
          guild,
          gamesSearch({ segment: next, ...team, ...(season && { season }) }),
        ),
      });
  };
  return open;
}

/** The field of the season with its tabs, and what stands beside it. */
export function SeasonFrame({
  title,
  name: named,
  view,
  paint,
  dress,
  picked,
  line,
  action,
  beside,
  under,
  after,
  waits,
  of,
  children,
  ...page
}: Pick<
  ComponentProps<typeof PlayerPage>,
  "team" | "teamPicker" | "teamLoading"
> & {
  title: string;
  /** Of a page inside a view, which is not named after its tab. */
  name?: string;
  view: SeasonView;
  /** None while it waits: the page stands on the ground colour. */
  paint?: Paint;
  /** A field with nothing on it yet, dressed by a special theme. */
  dress?: boolean;
  /** The team the other tabs open with. */
  picked?: string;
  /** The line under the tabs. */
  line?: ReactNode;
  /** What this view can change, at the end of that line. */
  action?: ReactNode;
  /** Beside the page from 1100 px, under it below. */
  beside?: ReactNode;
  /** At the end of the page: what may come late, so nothing moves for it. */
  after?: ReactNode;
  /** Under the page at every width. */
  under?: ReactNode;
  /** It is on its way: the pane keeps its place. */
  waits?: boolean;
  /** Whose it is, so another person starts at the top. */
  of: string;
  children: ReactNode;
}) {
  const { pane } = useFrame();
  useTop(paint ?? null);
  const field = paint ? paintProps(paint) : undefined;
  const open = useOpenView(picked);
  // While the season is read, the header cannot say yet which team it is.
  const reading = useIsFetching() > 0;
  // The Team tab is a page of its own name, as the menu says it.
  const name =
    named ??
    (view === "team"
      ? (VIEWS.find(({ value }) => value === view)?.label ?? title)
      : title);
  return (
    <PlayerPage
      title={name}
      kind="bare"
      paint={paint}
      {...page}
      teamLoading={page.teamLoading || (waits && reading)}
    >
      <Styles href={styles} />
      <div className="stride-season">
        <div
          className="stride-season__over"
          aria-busy={waits || undefined}
          {...field}
          data-dress={dress ? "flush" : undefined}
        >
          <SeasonSwitch
            label="Season"
            options={VIEWS}
            value={view}
            onChange={open}
            paint={paint}
            line={line}
            action={action}
          />
        </div>
        <div
          className="stride-season__hero"
          {...field}
          data-dress={dress ? "" : undefined}
        >
          {children}
        </div>
        {beside && !pane && <div className="stride-season__rest">{beside}</div>}
        {under && <div className="stride-season__rest">{under}</div>}
        {after}
      </div>
      {(beside || waits) && pane && (
        <Touches of={of} title={name} paint="black">
          {beside && <div className="stride-season__side">{beside}</div>}
        </Touches>
      )}
    </PlayerPage>
  );
}
