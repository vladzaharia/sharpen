import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Ellipsis, Info, Trophy } from "lucide-react";
import { useEffect, useState } from "react";
import {
  Button,
  Group,
  IconButton,
  Menu,
  MenuItem,
  MenuLink,
  Notice,
} from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import {
  DISC_DECIDED,
  LEAGUE_NO_TEAM_LINKED,
  LEAGUE_UPDATE_ALL,
  LEAGUE_UPDATE_NOW,
  LINK_A_TEAM,
} from "../../../src/copy";
import { ApiError } from "../../client";
import { Sign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import { plural } from "../../team/format";
import { InFlight } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import { useSyncHistory } from "./attempts";
import { ChangeList, DecidedList } from "./changes";
import type { LeagueTeam } from "./league-changes";
import { FeedTable } from "./league-feeds";
import {
  canRecover,
  type LeagueAt,
  LeaguePlace,
  useLeague,
  useUpload,
} from "./league-place";
import { type LeagueRead, useLeagueSync } from "./league-sync";
import seasonCss from "./season.css?url";
import { Lanes, seasonDates, useSeason } from "./season-lanes";
import { SeasonList } from "./season-list";
import { EmptyPage, FailedRead, LoadingRows } from "./states";
import { sourceParts } from "./sync-words";

function LeaveLeague({ guild }: { guild: string }) {
  const navigate = useNavigate();
  useEffect(() => {
    void navigate({
      to: "/teams",
      search: scopedSearch({}, guild),
      replace: true,
    });
  }, [guild, navigate]);
  return null;
}

export function LeaguePage() {
  const { guild, manager } = useWorkspace();
  const search = useSearch({ strict: false });
  const { overview, query } = useLeague();
  if (!manager || overview.data?.league === false)
    return <LeaveLeague guild={guild} />;
  const failed = overview.isError
    ? overview
    : query.isError
      ? query
      : undefined;
  // A failed reread keeps the page already read; a refusal does not.
  const refused =
    failed?.error instanceof ApiError &&
    [401, 403, 404].includes(failed.error.status);
  if (query.data?.guildId === guild && !refused)
    return <League key={guild} data={query.data} />;
  return (
    <LeaguePlace
      at={
        search.part === "review" || search.part === "seasons"
          ? search.part
          : "teams"
      }
    >
      {failed ? (
        <FailedRead
          what="the league"
          error={failed.error}
          retry={() => void failed.refetch()}
        />
      ) : query.data ? (
        <FailedRead what="the league" retry={() => void query.refetch()} />
      ) : (
        <LoadingRows what="the league" />
      )}
    </LeaguePlace>
  );
}

function League({ data }: { data: LeagueRead }) {
  const { administrator } = useWorkspace();
  const search = useSearch({ strict: false });
  const sync = useLeagueSync(data);
  const upload = useUpload(data);
  // "Add from a file" in the menu opens the upload over this page; another place closes it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: asking for it is what opens it.
  useEffect(() => {
    if (search.part !== "upload") upload.close();
    else if (upload.able) upload.open("");
  }, [search.part, upload.able]);
  const at: LeagueAt =
    search.part === "review" ||
    search.part === "seasons" ||
    search.part === "teams"
      ? search.part
      : !data.teams.length && canRecover(data, administrator)
        ? "seasons"
        : "teams";
  const only = at === "teams" && !sync.able && upload.able;
  const [beaten, setBeaten] = useState<string>();
  // The notice is about the visit it happened on.
  useEffect(() => {
    if (at !== "review") setBeaten(undefined);
  }, [at]);
  const traced = Boolean(
    useSyncHistory().data?.some(
      (row) =>
        row.attempts.length > 0 &&
        data.teams.some((team) => team.id === sourceParts(row.id).team),
    ),
  );
  return (
    <LeaguePlace
      at={at}
      data={data}
      traced={at === "teams" && traced}
      upload={upload.able && (!only || !data.teams.length) ? upload : undefined}
      leaving={upload.leaving}
      action={
        !data.teams.length ? undefined : only ? (
          <Button variant="primary" onClick={() => upload.open("")}>
            Add from a file
          </Button>
        ) : (
          at === "teams" &&
          sync.able && (
            <Button
              variant="primary"
              data-tour="league-update"
              aria-busy={sync.checking || undefined}
              disabled={sync.checking || !sync.ready}
              onClick={() => void sync.every()}
            >
              {sync.checking && (
                <InFlight>
                  <span className="sr-only">Updating</span>
                </InFlight>
              )}
              {LEAGUE_UPDATE_ALL}
            </Button>
          )
        )
      }
    >
      {at === "review" ? (
        <>
          {beaten && (
            <Notice tone="warning">
              <span className="office-changes__beaten">
                <Info size={18} aria-hidden /> {DISC_DECIDED}
              </span>
            </Notice>
          )}
          <ChangeList data={data} onBeaten={setBeaten} />
          <DecidedList data={data} beaten={beaten} />
        </>
      ) : at === "seasons" ? (
        <SeasonList
          key={String(administrator)}
          data={data}
          onAdd={upload.able ? () => upload.open("") : undefined}
        />
      ) : (
        <Teams data={data} sync={sync} upload={upload} />
      )}
      {upload.dialog}
    </LeaguePlace>
  );
}

function Teams({
  data,
  sync,
  upload,
}: {
  data: LeagueRead;
  sync: ReturnType<typeof useLeagueSync>;
  upload: ReturnType<typeof useUpload>;
}) {
  const { guild } = useWorkspace();
  const next = data.seasons?.find(
    (season) => season.key === data.newSeason?.key,
  );
  const search = useSearch({ strict: false });
  const history = useSyncHistory();
  const action = (team: LeagueTeam, failed: boolean) => (
    <>
      {sync.canSync(team) && (
        <Button
          aria-label={`${failed ? "Try again" : LEAGUE_UPDATE_NOW}, ${team.name}`}
          aria-busy={sync.asked === team.id || undefined}
          disabled={sync.checking || !sync.isReady(team)}
          onClick={() => sync.one(team)}
        >
          {sync.asked === team.id && (
            <InFlight>
              <span className="sr-only">Updating</span>
            </InFlight>
          )}
          {failed ? "Try again" : LEAGUE_UPDATE_NOW}
        </Button>
      )}
      <Menu
        label={`More for ${team.name}`}
        trigger={
          <IconButton label={`More for ${team.name}`}>
            <Ellipsis aria-hidden />
          </IconButton>
        }
      >
        {data.uploadTeams.some((item) => item.id === team.id) && (
          <MenuItem
            disabled={sync.checking}
            onClick={() => upload.open(team.id)}
          >
            Add from a file
          </MenuItem>
        )}
        <MenuLink
          render={
            <Link
              to="/teams/$teamId"
              params={{ teamId: team.id }}
              search={scopedSearch(search, guild)}
            />
          }
        >
          Open team
        </MenuLink>
      </Menu>
    </>
  );
  return (
    <>
      {data.notices.map((notice) => (
        <Notice key={notice.text} tone={notice.tone}>
          {notice.text}
        </Notice>
      ))}
      {data.teams.length ? (
        <FeedTable
          data={data}
          sources={history.data}
          sync={sync}
          action={action}
          upload={upload}
        />
      ) : (
        <EmptyPage
          sign={<Sign of="league" />}
          action={
            <Link
              className={buttonClass({ variant: "primary" })}
              to="/settings/$section"
              params={{ section: "teams" }}
              search={scopedSearch(search, guild, { part: "league" })}
            >
              {LINK_A_TEAM}
            </Link>
          }
        >
          {LEAGUE_NO_TEAM_LINKED(data.features.sources[0]?.name ?? "")}
        </EmptyPage>
      )}
      {data.seasons
        ?.filter((season) => season.status === "running")
        .map((season) => (
          <Running key={season.key} season={season} />
        ))}
      {data.newSeason && (
        <Group name="New season">
          <div className="office-league__season">
            <Trophy aria-hidden />
            <span>
              <b>{data.newSeason.name}</b>
              {next && (
                <small>
                  {seasonDates(next.first, next.last, data.timeZone)}
                </small>
              )}
            </span>
            <Link
              className={buttonClass({})}
              to="/league/seasons/$seasonId"
              params={{ seasonId: data.newSeason.id }}
              search={scopedSearch(search, guild, {
                season: data.newSeason.key,
              })}
            >
              Set up season
            </Link>
          </div>
        </Group>
      )}
    </>
  );
}

/** A season being played: the line of its games for each team. */
function Running({
  season,
}: {
  season: NonNullable<LeagueRead["seasons"]>[number];
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const data = useSeason(season.key, true).data;
  if (!data) return null;
  const games = data.schedule.reduce((sum, team) => sum + team.games, 0);
  return (
    <Group
      name={season.name}
      fact={games ? plural(games, "game") : undefined}
      action={
        <Link
          className={buttonClass({})}
          to="/league/seasons/$seasonId"
          params={{ seasonId: season.id }}
          search={scopedSearch(search, guild, { season: season.key })}
        >
          Open season
        </Link>
      }
    >
      <Styles href={seasonCss} />
      <Lanes data={data} />
    </Group>
  );
}
