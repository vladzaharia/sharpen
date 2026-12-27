import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Ellipsis, Info, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import {
  Button,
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
  LINK_A_TEAM,
  SYNC_NOW,
} from "../../../src/copy";
import { ApiError } from "../../client";
import { Sign } from "../../shell/sign";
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
          <Button
            variant={upload.dialog ? "secondary" : "primary"}
            onClick={() => upload.open("")}
          >
            Add from a file
          </Button>
        ) : (
          at === "teams" &&
          sync.able && (
            <Button
              variant={upload.dialog ? "secondary" : "primary"}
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

/** The way out that the first strip says is not said again by the next. */
const saidOnce = (text: string, first = "") =>
  first.includes(UPLOAD_INSTEAD)
    ? text.replace(` ${UPLOAD_INSTEAD}`, "")
    : text;
const UPLOAD_INSTEAD = "Upload the schedule instead.";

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
          aria-label={`${failed ? "Try again" : SYNC_NOW}, ${team.name}`}
          aria-busy={sync.asked === team.id || undefined}
          disabled={sync.checking || !sync.isReady(team)}
          onClick={() => sync.one(team)}
        >
          {sync.asked === team.id && (
            <InFlight>
              <span className="sr-only">Updating</span>
            </InFlight>
          )}
          {failed ? "Try again" : SYNC_NOW}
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
      {data.notices.map((notice, i) => (
        <div
          key={notice.text}
          className="office-league__note"
          data-tone={notice.tone}
          role="status"
        >
          <TriangleAlert size={18} aria-hidden />
          <b>
            {i ? saidOnce(notice.text, data.notices[0]?.text) : notice.text}
          </b>
          {i === 0 && upload.able && (
            <Button onClick={() => upload.open("")}>Add from a file</Button>
          )}
        </div>
      ))}
      {data.teams.length ? (
        <FeedTable
          data={data}
          sources={history.data}
          sync={sync}
          action={action}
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
    </>
  );
}
