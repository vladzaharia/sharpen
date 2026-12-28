import { useQuery } from "@tanstack/react-query";
import {
  Link,
  useLocation,
  useNavigate,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import {
  ArrowLeft,
  BadgeCheck,
  ExternalLink,
  Hash,
  History,
  Pencil,
  RefreshCw,
  Upload,
} from "lucide-react";
import {
  type ReactElement,
  type ReactNode,
  type Ref,
  useCallback,
  useRef,
  useState,
} from "react";
import { Badge, Sweater } from "../../../packages/ui/src";
import { Slab } from "../../../packages/ui/src/slab";
import { SUSPENSIONS } from "../../../src/copy";
import { APP_NAMES } from "../../../src/core/app-names";
import { dayLabel } from "../../../src/core/game-clock";
import { jerseySettings } from "../../../src/core/jerseys";
import {
  ApiError,
  appHref,
  embedded,
  openOutside,
  type Teams,
} from "../../client";
import { Moved } from "../../moved";
import { RosterStyles, useRosterDenial } from "../../office-roster";
import { personalLink, useOwnProfilePath } from "../../own-profile";
import { accessRefused } from "../../query-client";
import { Sign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import { describe } from "../../team/messages";
import { channelName, roleGone, roleName } from "../../team-links";
import { IconButton, toast, when } from "../../ui";
import { usePageDetail } from "../../use-page-search";
import { useWrite } from "../../use-write";
import { scopedSearch, useWorkspace } from "../../workspace";
import mark from "../hone/mark.css?url";
import { SHARED } from "../page-actions";
import { fetchLeague } from "./league-changes";
import { TeamMessages } from "./messages";
import { OfficePane, PaneRows } from "./parts/office-pane";
import { EmptyPage, FailedRead, LoadingRows } from "./states";
import { SuspensionsFact } from "./suspension-side";
import { leagueState } from "./sync-words";
import css from "./team.css?url";
import {
  type Act,
  gameTime,
  type TeamData,
  teamQuery,
  useNextGames,
} from "./team-data";
import { type Open, TeamDialog } from "./team-dialog";
import { HonePlus, PlusMark, RankingSources } from "./team-film";
import { TeamLineups } from "./team-lineups";
import { TeamMembers } from "./team-members";
import { linkOf, useTeams } from "./teams-data";
import { UploadFile } from "./upload";

/** One team, beside the list. */
export function TeamPane({
  teamId,
  onClose,
}: {
  teamId: string;
  onClose: () => void;
}) {
  const { guild, manager } = useWorkspace();
  const mine = useOwnProfilePath(guild);
  const { pathname } = useLocation();
  const search = useSearch({ strict: false });
  const teams = useTeams();
  const query = useQuery(teamQuery(guild, teamId));
  const known = teams.data?.teams.find((team) => team.id === teamId);
  // Its League line stands above the others, so the pane waits for that too.
  const league = useQuery({ ...fetchLeague(guild), enabled: manager });
  // Only the first answer is waited for: a refused read asks again when the pane
  // mounts, and waiting on that would unmount it and ask for ever.
  const waiting =
    manager &&
    ((league.isLoading && !league.isFetched) ||
      (teams.isLoading && !teams.isFetched));
  if (query.data && !query.isError && !waiting)
    return (
      <Team
        key={`${guild}:${query.data.manager}:${query.data.administrator}`}
        data={query.data}
        teams={teams.data}
        failed={manager && !teams.data ? teams.error : null}
        retry={() => void teams.refetch()}
        onClose={onClose}
      />
    );
  const gone = query.error instanceof ApiError && query.error.status === 404;
  const back = manager
    ? { to: "/teams", search: scopedSearch(search, guild) }
    : personalLink(guild, pathname, {
        to: mine,
        search: scopedSearch(search, guild),
      });
  return (
    <OfficePane
      {...SHARED}
      // Blank until the team is known, so that no other title stands there first.
      title={gone ? "Team not found" : (known?.name ?? "\u00a0")}
      onClose={onClose}
    >
      {gone ? (
        <EmptyPage
          sign={<Sign of="teams" />}
          action={
            <Link className="button" {...back}>
              {manager ? "All teams" : "My profile"}
            </Link>
          }
        />
      ) : query.isError ? (
        <FailedRead
          what="the team"
          error={query.error}
          retry={() => void query.refetch()}
          action={
            accessRefused(query.error) && (
              <Link className="button" {...back}>
                {manager ? "Teams" : "My profile"}
              </Link>
            )
          }
        />
      ) : (
        <>
          <Styles href={css} />
          {/* The sweaters' place, so that nothing below moves when they come. */}
          <div className="office-pane__card office-team__card">
            <div className="office-team__sweaters">
              <Sweater side="front" />
            </div>
          </div>
          <LoadingRows what="the team" />
        </>
      )}
    </OfficePane>
  );
}

/** A line of the pane that opens something. */
function Line({
  sign,
  name,
  under,
  end,
  ...press
}: {
  sign: ReactElement;
  name: string;
  under?: string;
  end?: ReactNode;
} & (
  | {
      onClick: () => void;
      disabled?: boolean;
      ref?: Ref<HTMLButtonElement>;
    }
  | { render: (body: ReactNode) => ReactElement }
)) {
  const body = (
    <>
      {sign}
      <span className="office-team__name">
        <b>{name}</b>
        {under && <small>{under}</small>}
      </span>
      {end && <span className="office-team__end">{end}</span>}
    </>
  );
  return (
    <li>
      {"render" in press ? (
        press.render(body)
      ) : (
        <button type="button" {...press}>
          {body}
        </button>
      )}
    </li>
  );
}

const TABS = ["lineups", "discord", "film"] as const;
type Tab = "team" | (typeof TABS)[number];
const PAGES = {
  members: "Players",
  messages: "Messages",
  history: "History",
  sources: "Ranking sources",
};
type Page = keyof typeof PAGES;

function Team({
  data,
  teams,
  failed,
  retry,
  onClose,
}: {
  data: TeamData;
  teams?: Teams;
  /** A manager's read of the teams failed: the lines that need it are missing. */
  failed: Error | null;
  retry: () => void;
  onClose: () => void;
}) {
  const scope = useWorkspace();
  const { guild } = scope;
  const manager = scope.manager && data.manager;
  const editable = manager && scope.administrator && data.administrator;
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const router = useRouter();
  const detail = usePageDetail("detail");
  // Closing History puts the focus back on the row that opened it.
  const fromHistory = useRef(false);
  const historyRow = useCallback((row: HTMLButtonElement | null) => {
    if (!row || !fromHistory.current) return;
    fromHistory.current = false;
    row.focus();
  }, []);
  const denied = useRosterDenial(guild, "team");
  const write = useWrite(guild, data.csrf, "team");
  const [open, setOpen] = useState<Open | "upload">();
  const close = () => setOpen(undefined);
  const { id, name } = data.team;
  const team = manager ? teams?.teams.find((one) => one.id === id) : undefined;
  const games = useNextGames(manager);
  const game = games?.get(id);
  const record = teams?.records?.[id];
  // As the League column of Teams: a manager's read, only for a confirmed link.
  const league = useQuery({ ...fetchLeague(guild), enabled: manager }).data
    ?.teams;
  const feed = leagueState(
    league?.find((one) => one.id === id),
    (at) => dayLabel(at, Date.now() / 1000, data.timeZone),
  );
  const plus = editable && typeof data.honePlusEnabled === "boolean";
  const hone = editable && !!data.serverHoneEnabled && data.honeEnabled;
  const active = data.members.filter((member) => !member.inactive);

  const act: Act = async (payload) => {
    if (!manager || write.isPending) return;
    try {
      await write.mutateAsync({ teamId: id, ...payload });
      toast(
        payload.action === "rank-set" || payload.action === "rank-clear"
          ? "Rank saved."
          : payload.method
            ? "Lineup method saved."
            : "Lineup settings saved.",
        "success",
        `${guild}:roster:${id}`,
      );
    } catch (error) {
      if (denied(error)) return;
      toast(
        error instanceof Error ? error.message : "Unable to save.",
        "error",
      );
    }
  };

  const go = (part?: string) =>
    void navigate({
      to: "/teams/$teamId",
      params: { teamId: id },
      search: scopedSearch(search, guild, { part }),
    });
  const { part } = search;
  const page: Page | undefined =
    detail.value === "history" && data.history.length > 0
      ? "history"
      : detail.value === "sources" && hone
        ? "sources"
        : part === "members"
          ? part
          : part === "messages" && data.messages
            ? part
            : undefined;
  const wanted = detail.value === "usage" ? "film" : part;
  const shown: Tab =
    TABS.find((tab) => tab === wanted && (tab !== "film" || plus)) ?? "team";

  // The old address of a team's suspensions leads to their page.
  if (part === "discipline")
    return (
      <Moved
        to="/suspensions"
        search={scopedSearch(search, guild, {
          part: undefined,
          team: id,
          player: search.player,
        })}
      />
    );

  const link = teams && team && linkOf(teams, team);
  const dialog = (kind: "roles" | "channel") => team && setOpen({ kind, team });
  // This week asks for a team's channel by its address.
  const asked = search.action === "channel" && link;
  const opened: Open | "upload" | undefined =
    open ?? (asked && team ? { kind: "channel", team } : undefined);
  const shut = () => {
    close();
    if (asked)
      void navigate({
        to: "/teams/$teamId",
        params: { teamId: id },
        search: scopedSearch(search, guild, { action: undefined }),
        replace: true,
      });
  };
  const channelId = link?.channelId ?? link?.effective?.channelId;
  const channel = teams && channelName(teams, channelId ?? "");
  const kit = team && jerseySettings(team)?.jerseyColors;
  const crest = {
    name,
    logoUrl: data.team.logo_emoji_id
      ? `/team-logos/${data.team.logo_emoji_id}.png`
      : null,
  };
  const { messages } = data;

  const pages: Record<Page, () => ReactNode> = {
    members: () => (
      <TeamMembers
        data={data}
        manager={manager}
        editable={editable}
        busy={write.isPending}
        act={act}
      />
    ),
    messages: () =>
      messages && <TeamMessages data={data} editable={editable} beside />,
    history: () => (
      <PaneRows
        label="History"
        rows={data.history.map((row) => ({
          key: String(row.id),
          name: row.what,
          under: [`${row.who}, ${when(row.at / 1000, data.timeZone)}`],
        }))}
      />
    ),
    sources: () => (
      <RankingSources
        guild={guild}
        team={id}
        plus={data.honePlusEnabled === true}
        close={detail.close}
      />
    ),
  };

  const parts = {
    team: () => (
      <>
        <ul className="office-team__rows" aria-label="Team">
          <Line
            sign={<Sign of="people" />}
            name="Players"
            onClick={() => go("members")}
          />
          {feed && (
            <Line
              sign={<RefreshCw aria-hidden />}
              name="League"
              end={
                feed.tone ? (
                  <Badge tone={feed.tone === "danger" ? "error" : feed.tone}>
                    {feed.words}
                  </Badge>
                ) : (
                  feed.words
                )
              }
              render={(body) =>
                manager ? (
                  <Link
                    to="/settings/$section"
                    params={{ section: "teams" }}
                    search={{ ...scopedSearch(search, guild), part: "league" }}
                  >
                    {body}
                  </Link>
                ) : (
                  <div>{body}</div>
                )
              }
            />
          )}
          {manager && (
            <Line
              sign={<Sign of="suspensions" />}
              name={SUSPENSIONS}
              end={<SuspensionsFact teamId={id} />}
              render={(body) => (
                <Link
                  to="/suspensions"
                  search={scopedSearch(search, guild, {
                    part: undefined,
                    team: id,
                  })}
                >
                  {body}
                </Link>
              )}
            />
          )}
          {team && (
            <Line
              sign={<Pencil aria-hidden />}
              name="Name, logo and jerseys"
              onClick={() => setOpen({ kind: "edit", team })}
            />
          )}
          {manager && (
            <Line
              sign={<Upload aria-hidden />}
              name="Add from a file"
              onClick={() => setOpen("upload")}
            />
          )}
          {data.history.length > 0 && (
            <Line
              sign={<History aria-hidden />}
              name="History"
              ref={historyRow}
              onClick={() => {
                fromHistory.current = true;
                detail.open("history");
              }}
            />
          )}
          <Line
            sign={<ExternalLink aria-hidden />}
            name={`Open in ${APP_NAMES.gameday}`}
            render={(body) => {
              const href = appHref(`/apps/gameday?guild=${guild}&team=${id}`);
              return (
                <a
                  href={href}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(event) => {
                    if (!embedded) return;
                    event.preventDefault();
                    void openOutside(href);
                  }}
                >
                  {body}
                </a>
              );
            }}
          />
        </ul>
      </>
    ),
    lineups: () => (
      <TeamLineups
        data={data}
        manager={manager}
        editable={editable}
        busy={write.isPending}
        act={act}
        sources={hone ? () => detail.open("sources") : undefined}
      />
    ),
    discord: () => (
      <ul className="office-team__rows" aria-label="Discord">
        {link && teams && (
          <>
            <Line
              sign={<BadgeCheck aria-hidden />}
              name="Roles"
              end={
                link.roles
                  .map((role) =>
                    roleGone(teams, role)
                      ? "Deleted role"
                      : `@${roleName(teams, role.id)}`,
                  )
                  .join(" ") || "None"
              }
              onClick={() => dialog("roles")}
            />
            <Line
              sign={<Hash aria-hidden />}
              name="Channel"
              end={
                channelId
                  ? channel
                    ? `#${channel}`
                    : teams.channels
                      ? "Deleted channel"
                      : "Unavailable"
                  : "None"
              }
              onClick={() => dialog("channel")}
            />
          </>
        )}
        {messages && (
          <Line
            sign={<Sign of="messages" />}
            name="Messages"
            end={describe.open_days(messages.settings)}
            onClick={() => go("messages")}
          />
        )}
      </ul>
    ),
    film: () => (
      <HonePlus
        guild={guild}
        team={id}
        on={data.honePlusEnabled === true}
        film={data.filmAuto === true}
        changeFilm={(enabled) => void act({ action: "film-auto", enabled })}
        busy={write.isPending}
        blocked={!data.serverHoneEnabled || !data.honeEnabled}
        change={(enabled) => void act({ action: "hone-plus", enabled })}
      />
    ),
  };
  const linked = !!link || !!messages || !!failed;
  // Back from a page inside the pane, a phone's Back included, returns to the team.
  const leave =
    part && page === part
      ? () =>
          router.history.canGoBack() ? router.history.back() : go(undefined)
      : onClose;

  return (
    <OfficePane
      {...SHARED}
      title={name}
      onClose={leave}
      className="office-team"
    >
      <Styles href={css} />
      <link rel="stylesheet" href={mark} precedence="hone-mark" />
      <RosterStyles />
      {page ? (
        <section className="office-team__page">
          <header>
            <IconButton
              label="Back"
              variant="quiet"
              onClick={() =>
                page === "history" || page === "sources"
                  ? detail.close()
                  : go(undefined)
              }
            >
              <ArrowLeft aria-hidden size={20} />
            </IconButton>
            <h3>{PAGES[page]}</h3>
          </header>
          {pages[page]()}
        </section>
      ) : (
        <>
          <div className="office-pane__card office-team__card">
            <div className="office-team__sweaters">
              <Sweater side="front" colors={kit?.home} crest={crest} />
              {kit && <Sweater side="front" colors={kit.away} crest={crest} />}
            </div>
            <dl>
              <div>
                <dt>Players</dt>
                <dd>{active.length}</dd>
              </div>
              {record && (
                <div>
                  <dt>Record</dt>
                  <dd>{record}</dd>
                </div>
              )}
              {games && (
                <div className="office-team__next">
                  <dt>Next game</dt>
                  <dd>
                    {game ? (
                      <Link
                        to="/games/$gameId"
                        params={{ gameId: game.id }}
                        search={scopedSearch(search, guild)}
                      >
                        <b>{game.opponent || "Practice"}</b>
                        <small>{gameTime(game.startsAt, data.timeZone)}</small>
                      </Link>
                    ) : (
                      "None"
                    )}
                  </dd>
                </div>
              )}
            </dl>
          </div>
          <div data-tour="office-membership">
            <Slab<Tab>
              views
              label="Team sections"
              value={shown}
              onChange={(next) => go(next === "team" ? undefined : next)}
              options={[
                { value: "team", label: "Team" },
                { value: "lineups", label: "Lineups" },
                ...(linked
                  ? [{ value: "discord" as const, label: "Discord" }]
                  : []),
                ...(plus
                  ? [
                      {
                        value: "film" as const,
                        label: <PlusMark />,
                        say: "Hone+",
                      },
                    ]
                  : []),
              ]}
            />
          </div>
          {failed && (shown === "team" || shown === "discord") && (
            <FailedRead strip what="teams" error={failed} retry={retry} />
          )}
          {parts[shown]()}
        </>
      )}
      {opened && opened !== "upload" && teams && (
        <TeamDialog
          data={teams}
          dialog={opened}
          retry={retry}
          onClose={shut}
          onDeleted={() =>
            void navigate({
              to: "/teams",
              replace: true,
              search: scopedSearch(search, guild),
            })
          }
        />
      )}
      {manager && open === "upload" && (
        <UploadFile
          csrf={data.csrf}
          teams={[{ id, name }]}
          initialTeam={id}
          guild={guild}
          onClose={close}
        />
      )}
    </OfficePane>
  );
}
