import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Ellipsis } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { IconButton, Menu, MenuItem, MenuLink } from "../../../packages/ui/src";
import { Slab } from "../../../packages/ui/src/slab";
import { Place } from "../../shell/place";
import { Sign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import { scopedSearch, useTeamOverview, useWorkspace } from "../../workspace";
import css from "./league.css?url";
import { fetchLeague, type LeagueData } from "./league-changes";
import { TraceKey } from "./parts/trace";
import { UploadFile } from "./upload";

export type LeagueAt = "teams" | "review" | "seasons" | "history";

const PLACES = {
  teams: { title: "League sync", word: "Sync", sign: <Sign of="league" /> },
  review: {
    title: "League changes",
    word: "Changes",
    sign: <Sign of="changes" />,
  },
  seasons: { title: "Seasons", word: "Seasons", sign: <Sign of="seasons" /> },
  history: { title: "Sync history", word: "History", sign: <Sign of="past" /> },
} as const;

/** The league as its manager reads it. Not every server has one. */
export function useLeague() {
  const { guild, manager } = useWorkspace();
  const overview = useTeamOverview(guild);
  // No team's source offers a league page: the team pages hold what is left, such as an upload.
  const offered = overview.data?.league;
  const query = useQuery({
    ...fetchLeague(guild),
    enabled: manager && offered === true,
  });
  return { overview, offered: manager && offered === true, query };
}

/** An administrator can bring back a deleted season even where no team is left. */
export const canRecover = (data: LeagueData, administrator: boolean) =>
  administrator &&
  data.connection.admin &&
  Boolean(data.deletedSeasons?.length);

export function useUpload(data: LeagueData | undefined) {
  const { guild } = useWorkspace();
  const [team, setTeam] = useState<string | null>(null);
  const close = () => setTeam(null);
  /** Takes a step once unsaved words are agreed to be lost. */
  const leaving = useRef<((next: () => void) => void) | null>(null);
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  // Asked for by the address, so closed in it: the same choice can open it again.
  // Once the task has gone, or its own history entry would undo the step.
  const opened = useRef(false);
  useEffect(() => {
    if (team !== null) opened.current = true;
    else if (opened.current) {
      opened.current = false;
      if (search.part === "upload")
        void navigate({
          to: "/league",
          search: scopedSearch(search, guild, { part: undefined }),
          replace: true,
        });
    }
  }, [team, search, guild, navigate]);
  const able = Boolean(data?.uploadTeams.length);
  return {
    able,
    open: setTeam,
    close,
    leaving,
    dialog: data && able && team !== null && (
      <UploadFile
        csrf={data.csrf}
        teams={data.uploadTeams}
        initialTeam={team}
        guild={guild}
        leaving={leaving}
        onClose={close}
      />
    ),
  };
}
export type Upload = ReturnType<typeof useUpload>;

/** The frame of the four pages about the league, named as the menu names them: one row of places, one menu. */
export function LeaguePlace({
  at,
  data,
  offered = true,
  action,
  upload,
  leaving,
  traced = false,
  children,
}: {
  at: LeagueAt;
  data?: LeagueData;
  /** Without a league there is only the history. */
  offered?: boolean;
  action?: ReactNode;
  /** The file goes in the menu, unless it is the page's own button. */
  upload?: Pick<Upload, "open">;
  /** Asks before another place is chosen over an open task. */
  leaving?: Upload["leaving"];
  /** The page shows attempts as bars, so it says what they mean. */
  traced?: boolean;
  children: ReactNode;
}) {
  const { guild, administrator } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const count = data ? (data.heldTotal ?? data.held.length) : 0;
  const recovery = data && canRecover(data, administrator);
  const sources = data?.features.sources ?? [];
  const link = (part?: string) => scopedSearch(search, guild, { part });
  const go = (to: LeagueAt) => {
    const step = () =>
      void (to === "history"
        ? navigate({ to: "/sync-history", search: link() })
        : navigate({
            to: "/league",
            search: link(to === "teams" && !recovery ? undefined : to),
          }));
    if (leaving?.current) leaving.current(step);
    else step();
  };
  return (
    <Place
      id="office-sync"
      title={PLACES[at].title}
      paint="snow"
      low
      sign={PLACES[at].sign}
      fact={
        sources.length === 1 && (
          <span
            className="office-league__name"
            title={sources[0]?.name}
            data-gives-way
          >
            {sources[0]?.name}
          </span>
        )
      }
      action={
        <div className="office-league__do">
          {action}
          {offered && (
            <Menu
              label="More"
              trigger={
                <IconButton label="More">
                  <Ellipsis aria-hidden />
                </IconButton>
              }
            >
              {upload && (
                <MenuItem onClick={() => upload.open("")}>
                  Add from a file
                </MenuItem>
              )}
              <MenuLink
                render={
                  <Link
                    to="/settings/$section"
                    params={{ section: "teams" }}
                    search={link("league")}
                  />
                }
              >
                League and rinks
              </MenuLink>
              <MenuLink render={<Link to="/rules" search={link()} />}>
                Rulebook
              </MenuLink>
            </Menu>
          )}
        </div>
      }
      wide
    >
      <Styles href={css} />
      <div className="office-league">
        {offered && (
          <div className="office-league__places">
            <Slab<LeagueAt>
              label="League"
              views
              value={at}
              onChange={go}
              options={(
                Object.entries(PLACES) as [
                  LeagueAt,
                  (typeof PLACES)[LeagueAt],
                ][]
              ).map(([value, { word }]) =>
                value === "review" && count
                  ? {
                      value,
                      say: `${word}, ${count} to decide`,
                      label: (
                        <>
                          {word}{" "}
                          <b className="office-league__count">
                            {count.toLocaleString("en-US")}
                          </b>
                        </>
                      ),
                    }
                  : { value, label: word },
              )}
            />
            {traced && <TraceKey />}
          </div>
        )}
        {children}
      </div>
    </Place>
  );
}
