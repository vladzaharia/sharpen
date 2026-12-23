import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import {
  ArrowLeft,
  CalendarClock,
  ExternalLink,
  Hash,
  History,
  Key,
  MessageSquare,
  Pencil,
  ShieldAlert,
  Swords,
  Upload,
  Users,
} from "lucide-react";
import { type ReactElement, type ReactNode, useState } from "react";
import { Sweater } from "../../../packages/ui/src";
import { Slab } from "../../../packages/ui/src/slab";
import { APP_NAMES } from "../../../src/core/app-names";
import { jerseySettings } from "../../../src/core/jerseys";
import {
  ApiError,
  appHref,
  embedded,
  get,
  openOutside,
  type Teams,
  workspaceKey,
} from "../../client";
import { QueryContent, QueryFailure } from "../../dashboard";
import { RosterStyles, useRosterDenial } from "../../office-roster";
import { useOwnProfilePath } from "../../own-profile";
import { Styles } from "../../shell/styles";
import { DisciplinePanel, DisciplineSummary } from "../../team/discipline";
import { UploadFile } from "../../team/league";
import { describe, MessagesPanel } from "../../team/messages";
import { channelName, roleGone, roleName } from "../../team-links";
import { IconButton, toast, when } from "../../ui";
import { usePageDetail } from "../../use-page-search";
import { useWrite } from "../../use-write";
import { scopedSearch, useWorkspace } from "../../workspace";
import mark from "../hone/mark.css?url";
import { OfficePane, PaneRows } from "./parts/office-pane";
import css from "./team.css?url";
import { type Act, gameTime, type TeamData, useNextGames } from "./team-data";
import { type Open, TeamDialog } from "./team-dialog";
import { HonePlus, PlusMark, RankingSources } from "./team-film";
import { TeamLineups } from "./team-lineups";
import { TeamMembers } from "./team-members";
import { linkOf, useTeams } from "./teams-data";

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
  const search = useSearch({ strict: false });
  const teams = useTeams();
  const query = useQuery({
    queryKey: [...workspaceKey(guild), "team", teamId],
    queryFn: async ({ signal }) => {
      const page = await get<TeamData>("/api/team/team", {
        guild,
        values: { id: teamId },
        signal,
      });
      if (page.team.id !== teamId || (page.guildId && page.guildId !== guild))
        throw new Error("Team unavailable.");
      return page;
    },
    retry: (count, error) =>
      !(error instanceof ApiError && error.status < 500) && count < 2,
  });
  const known = teams.data?.teams.find((team) => team.id === teamId);
  if (query.data && !query.isError)
    return (
      <Team
        key={`${guild}:${query.data.manager}:${query.data.administrator}`}
        data={query.data}
        teams={teams.data}
        retry={() => void teams.refetch()}
        onClose={onClose}
      />
    );
  return (
    <OfficePane title={known?.name ?? "Team"} onClose={onClose}>
      {query.isError ? (
        <QueryFailure
          error={query.error}
          retry={() => void query.refetch()}
          action={
            <Link
              className="button"
              to={manager ? "/teams" : mine}
              search={scopedSearch(search, guild)}
            >
              {manager ? "Teams" : "My profile"}
            </Link>
          }
        />
      ) : (
        <QueryContent query={query}>{() => null}</QueryContent>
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
  | { onClick: () => void; disabled?: boolean }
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
  discipline: "Discipline",
  messages: "Messages",
  history: "History",
  sources: "Ranking sources",
};
type Page = keyof typeof PAGES;

function Team({
  data,
  teams,
  retry,
  onClose,
}: {
  data: TeamData;
  teams?: Teams;
  retry: () => void;
  onClose: () => void;
}) {
  const scope = useWorkspace();
  const { guild } = scope;
  const manager = scope.manager && data.manager;
  const editable = manager && scope.administrator && data.administrator;
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const detail = usePageDetail("detail");
  const denied = useRosterDenial(guild, "team");
  const write = useWrite(guild, data.csrf, "team");
  const [open, setOpen] = useState<Open | "upload">();
  const close = () => setOpen(undefined);
  const { id, name } = data.team;
  const team = manager ? teams?.teams.find((one) => one.id === id) : undefined;
  const game = useNextGames(manager)?.get(id);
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
        : part === "members" || part === "discipline"
          ? part
          : part === "messages" && data.messages
            ? part
            : undefined;
  const wanted = detail.value === "usage" ? "film" : part;
  const shown: Tab =
    TABS.find((tab) => tab === wanted && (tab !== "film" || plus)) ?? "team";

  if (open && open !== "upload" && teams)
    return (
      <TeamDialog
        data={teams}
        dialog={open}
        retry={retry}
        onClose={close}
        onDeleted={() =>
          void navigate({
            to: "/teams",
            replace: true,
            search: scopedSearch(search, guild),
          })
        }
      />
    );

  const link = teams && team && linkOf(teams, team);
  const dialog = (kind: "roles" | "channel") => team && setOpen({ kind, team });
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
    discipline: () => (
      <DisciplinePanel
        teamId={id}
        teamName={name}
        manager={manager}
        members={active}
      />
    ),
    messages: () =>
      messages && (
        <MessagesPanel
          teamId={id}
          teamName={name}
          messages={messages}
          lineupEnabled={data.lineupEnabled}
          matchPositions={data.matchPositions}
          csrf={data.csrf}
          timeZone={data.timeZone}
          guildId={data.guildId}
          editable={editable}
        />
      ),
    history: () => (
      <PaneRows
        label="History"
        rows={data.history.map((row) => ({
          key: String(row.id),
          name: row.what,
          under: [`${row.who} · ${when(row.at / 1000, data.timeZone)}`],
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
        {manager && (
          <DisciplineSummary
            teamId={id}
            members={active}
            review={() => go("discipline")}
          />
        )}
        <ul className="office-team__rows" aria-label="Team">
          <Line
            sign={<Users aria-hidden />}
            name="Players"
            end={active.length}
            onClick={() => go("members")}
          />
          {game && (
            <Line
              sign={<Swords aria-hidden />}
              name={game.opponent || "Practice"}
              under="Next game"
              end={gameTime(game.startsAt, data.timeZone)}
              render={(body) => (
                <Link
                  to="/games/$gameId"
                  params={{ gameId: game.id }}
                  search={scopedSearch(search, guild)}
                >
                  {body}
                </Link>
              )}
            />
          )}
          <Line
            sign={<ShieldAlert aria-hidden />}
            name="Discipline"
            onClick={() => go("discipline")}
          />
          {messages && (
            <Line
              sign={<MessageSquare aria-hidden />}
              name="Messages"
              end={describe.open_days(messages.settings)}
              onClick={() => go("messages")}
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
              name="Upload"
              onClick={() => setOpen("upload")}
            />
          )}
          {data.history.length > 0 && (
            <Line
              sign={<History aria-hidden />}
              name="History"
              onClick={() => detail.open("history")}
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
              sign={<Key aria-hidden />}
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
        {messages &&
          [
            { name: "Who’s in", end: describe.open_days(messages.settings) },
            { name: "Game day", end: describe.gameday(messages.settings) },
            data.lineupEnabled !== false && {
              name: "Lineup",
              end: describe.roster_publish_minutes(messages.settings),
            },
          ].map(
            (post) =>
              post && (
                <Line
                  key={post.name}
                  sign={<CalendarClock aria-hidden />}
                  {...post}
                  onClick={() => go("messages")}
                />
              ),
          )}
      </ul>
    ),
    film: () => (
      <HonePlus
        guild={guild}
        team={id}
        on={data.honePlusEnabled === true}
        busy={write.isPending}
        blocked={!data.serverHoneEnabled || !data.honeEnabled}
        change={(enabled) => void act({ action: "hone-plus", enabled })}
      />
    ),
  };
  const linked = !!link || !!messages;

  return (
    <OfficePane title={name} onClose={onClose} className="office-team">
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
          <div className="office-team__sweaters">
            <Sweater side="front" colors={kit?.home} crest={crest} />
            {kit && <Sweater side="front" colors={kit.away} crest={crest} />}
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
          {parts[shown]()}
        </>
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
