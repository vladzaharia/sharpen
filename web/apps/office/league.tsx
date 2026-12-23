import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Ellipsis, Trophy } from "lucide-react";
import { useEffect, useState } from "react";
import {
  Button,
  Empty,
  Failure,
  Group,
  IconButton,
  Menu,
  MenuItem,
  MenuLink,
  Notice,
  Pending,
} from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import {
  LEAGUE_NO_TEAM_LINKED,
  LEAGUE_UPDATE_ALL,
  LEAGUE_UPDATE_NOW,
  LINK_A_TEAM,
} from "../../../src/copy";
import { InFlight } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import { useSyncHistory } from "./attempts";
import { ChangeList } from "./changes";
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
import { OldSeasons } from "./old-seasons";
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
  if (query.data?.guildId === guild && !failed)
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
        <Failure error={failed.error} retry={() => void failed.refetch()} />
      ) : query.data ? (
        <Failure
          error={new Error("Server changed.")}
          retry={() => void query.refetch()}
        />
      ) : (
        <Pending page />
      )}
    </LeaguePlace>
  );
}

function League({ data }: { data: LeagueRead }) {
  const { administrator } = useWorkspace();
  const search = useSearch({ strict: false });
  const sync = useLeagueSync(data);
  const upload = useUpload(data);
  const at: LeagueAt =
    search.part === "review" ||
    search.part === "seasons" ||
    search.part === "teams"
      ? search.part
      : !data.teams.length && canRecover(data, administrator)
        ? "seasons"
        : "teams";
  const only = at === "teams" && !sync.able && upload.able;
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
      upload={upload.able && !only ? upload : undefined}
      action={
        only ? (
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
        <ChangeList data={data} />
      ) : at === "seasons" ? (
        <OldSeasons key={String(administrator)} data={data} />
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
        <Empty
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
        </Empty>
      )}
      {data.newSeason && (
        <Group name="New season">
          <div className="office-league__season">
            <Trophy aria-hidden />
            <b>{data.newSeason.name}</b>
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
