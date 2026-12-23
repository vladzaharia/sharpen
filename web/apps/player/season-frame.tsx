import { useNavigate } from "@tanstack/react-router";
import type { ComponentProps, ReactNode } from "react";
import { type Paint, paintProps } from "../../../packages/ui/src/paint";
import { Slab } from "../../../packages/ui/src/slab";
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

export type SeasonView = "me" | "results" | "leaders" | "team";
export const VIEWS: { value: SeasonView; label: string }[] = [
  { value: "me", label: "Me" },
  { value: "results", label: "Results" },
  { value: "leaders", label: "Leaders" },
  { value: "team", label: "Team" },
];

/** Where each view of the season is, for the season page and All games. */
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
  view,
  paint,
  dress,
  picked,
  line,
  beside,
  under,
  waits,
  of,
  children,
  ...page
}: Pick<
  ComponentProps<typeof PlayerPage>,
  "team" | "teamPicker" | "teamLoading"
> & {
  title: string;
  view: SeasonView;
  paint: Paint;
  /** A field with nothing on it yet, dressed by a special theme. */
  dress?: boolean;
  /** The team the other tabs open with. */
  picked?: string;
  /** The line under the tabs. */
  line?: ReactNode;
  /** Beside the page from 1100 px, under it below. */
  beside?: ReactNode;
  /** Under the page at every width. */
  under?: ReactNode;
  /** It is on its way: the pane keeps its place. */
  waits?: boolean;
  /** Whose it is, so another person starts at the top. */
  of: string;
  children: ReactNode;
}) {
  const { pane } = useFrame();
  useTop(paint);
  const open = useOpenView(picked);
  return (
    <PlayerPage title={title} kind="bare" paint={paint} {...page}>
      <Styles href={styles} />
      <div
        className="stride-season"
        data-full={(!beside && !waits) || undefined}
      >
        <div
          className="stride-season__over"
          {...paintProps(paint)}
          data-dress={dress ? "flush" : undefined}
        >
          <Slab
            className="stride-season__tabs"
            views
            label="Season"
            options={VIEWS}
            value={view}
            onChange={open}
          />
          {line && <div className="stride-season__row">{line}</div>}
        </div>
        <div
          className="stride-season__hero"
          {...paintProps(paint)}
          data-dress={dress ? "" : undefined}
        >
          {children}
        </div>
        {beside && !pane && <div className="stride-season__rest">{beside}</div>}
        {under && <div className="stride-season__rest">{under}</div>}
      </div>
      {(beside || waits) && pane && (
        <Touches of={of} title={title} paint="black">
          {beside && <div>{beside}</div>}
        </Touches>
      )}
    </PlayerPage>
  );
}
