import { useQuery } from "@tanstack/react-query";
import {
  Link,
  useNavigate,
  useParams,
  useSearch,
} from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Badge, DataTable } from "../../../packages/ui/src";
import { CANT_ADD, NO_THREAD, SLOT_COPY } from "../../../src/copy";
import { APP_NAMES } from "../../../src/core/app-names";
import { dayLabel } from "../../../src/core/game-clock";
import { moduleOn } from "../../../src/core/module-registry";
import type { Team } from "../../../src/profiles";
import {
  appHref,
  embedded,
  officeHomeQuery,
  openOutside,
  type Teams,
} from "../../client";
import { QueryFailure } from "../../dashboard";
import { RosterStyles, TeamCrest, useRosterDenial } from "../../office-roster";
import { RowMenu, RowMenuItem } from "../../row-menu";
import { Place } from "../../shell/place";
import { Sign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import { diverted, plural } from "../../team-badges";
import {
  channelName,
  roleGone,
  roleName,
  type Suggestion,
  suggestionText,
  teamBadges,
  useLinkAction,
} from "../../team-links";
import { useTourPlan } from "../../tour/context";
import { Button, Empty, Failure, Pending, toast } from "../../ui";
import { useWrite } from "../../use-write";
import { scopedSearch, useWorkspace } from "../../workspace";
import { fetchLeague } from "./league-changes";
import { ModuleOffSwitch } from "./module-switch";
import { useSwap } from "./parts/office-pane";
import { NameCell, orNone, PersonCellStyles } from "./parts/person-cells";
import { playersQuery } from "./players-query";
import { leagueState } from "./sync-words";
import { TeamPane } from "./team";
import { gameTime, useNextGames } from "./team-data";
import { type Open, TeamDialog } from "./team-dialog";
import css from "./teams.css?url";
import { linkOf, useTeams } from "./teams-data";

function Frame({
  fact,
  action,
  children,
}: {
  fact?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Place
      id="office-teams"
      title="Teams"
      paint="snow"
      low
      sign={<Sign of="teams" />}
      fact={fact}
      action={action && <div className="office-teams__do">{action}</div>}
      wide
    >
      <Styles href={css} />
      <PersonCellStyles />
      <div className="office-teams">{children}</div>
    </Place>
  );
}

/** The list of teams, and the open team's pane beside it. */
export function TeamsPage() {
  const teams = useTeams();
  const { guild, manager } = useWorkspace();
  const { teamId } = useParams({ strict: false });
  const navigate = useNavigate();
  const search = useSearch({ strict: false });
  const retry = () => void teams.refetch();
  const closeTeam = () =>
    void navigate({ to: "/teams", search: scopedSearch(search, guild) });
  const pane = teamId && (
    <TeamPane key={teamId} teamId={teamId} onClose={closeTeam} />
  );
  if (teams.data && (!teams.data.manager || manager))
    return <TeamList data={teams.data} retry={retry} teamId={teamId} />;
  return (
    <Frame>
      {teams.isPending ? (
        <Pending />
      ) : (
        // A captain reads the one team and not the list.
        !teamId && (
          <QueryFailure
            error={teams.error ?? new Error("Teams unavailable.")}
            retry={retry}
          />
        )
      )}
      {pane}
    </Frame>
  );
}

/** How many people hold each team's role. */
function useCounts(on: boolean) {
  const { guild } = useWorkspace();
  const { data } = useQuery({ ...playersQuery(guild, "", ""), enabled: on });
  const counts = new Map<string, number>();
  for (const player of data?.players ?? [])
    for (const id of player.teams) counts.set(id, (counts.get(id) ?? 0) + 1);
  if (!data) return undefined;
  /** "Hal 46" for everyone who wears the letter. */
  const wearing = (teamId: string, letter: "C" | "A") =>
    data.players
      .filter((player) => player.letters?.[teamId] === letter)
      .map((player) => [player.name, player.number].filter(Boolean).join(" "))
      .join(", ");
  return { counts, wearing };
}

const isSuggestion = (item?: Suggestion): item is Suggestion => !!item;

function TeamList({
  data,
  retry,
  teamId,
}: {
  data: Teams;
  retry: () => void;
  teamId?: string;
}) {
  const [local, setLocal] = useState<Open>();
  const { swap, Held } = useSwap();
  // Another row or action takes the pane, once the typed words are asked about.
  const setDialog = (next: Open) => swap(() => setLocal(next));
  const { act, busy } = useLinkAction(data);
  const search = useSearch({ strict: false });
  const scope = useWorkspace();
  const { guild } = scope;
  const denied = useRosterDenial(guild, "teams");
  const navigate = useNavigate();
  const adding = search.action === "add-team" && data.manager;
  const dialog: Open | undefined =
    local ?? (adding ? { kind: "edit" } : undefined);
  const threadCheck = useWrite(guild, data.csrf, "team");
  const acceptWrite = useWrite(guild, data.csrf, true);
  const [accepting, setAccepting] = useState(false);
  const works = data.manager && data.teamModule && moduleOn(scope, "team");
  const counts = useCounts(works);
  const games = useNextGames(works);
  const zone = useQuery(officeHomeQuery(scope)).data?.timeZone;
  // Only a manager may read it, and it names only the teams with a confirmed link.
  const league = useQuery({ ...fetchLeague(guild), enabled: works }).data
    ?.teams;
  /** One call per suggestion, so each outcome stands alone and the toast says what happened to each. */
  const acceptEach = async (
    items: Suggestion[],
    text: (item: Suggestion) => string,
  ) => {
    setAccepting(true);
    const saved: string[] = [];
    const missed: string[] = [];
    for (const item of items) {
      try {
        const result = await acceptWrite.mutateAsync({
          action: "team-suggestions-accept",
          items: [
            {
              kind: item.kind,
              teamId: item.teamId,
              targetRef: item.targetRef,
            },
          ],
          strongOnly: false,
        });
        if (result.applied) saved.push(text(item));
        else missed.push(`${text(item)} is no longer available to link`);
      } catch (error) {
        if (denied(error)) {
          setAccepting(false);
          return;
        }
        missed.push(
          `${text(item)}: ${error instanceof Error ? error.message : "Unable to save."}`,
        );
      }
    }
    setAccepting(false);
    if (missed.length === 0) toast(`Saved ${saved.join(" and ")}.`);
    else
      toast(
        `${saved.length ? `Saved ${saved.join(" and ")}. ` : ""}Couldn’t save ${missed.join("; ")}`,
        "error",
      );
  };
  const taken = (item: Suggestion) =>
    item.kind === "team-role"
      ? data.teams.some(
          (team) =>
            team.id !== item.teamId && team.role_ids.includes(item.targetRef),
        )
      : data.links.some(
          (link) =>
            link.id !== item.teamId && link.channelId === item.targetRef,
        );
  const strong = data.manager
    ? data.suggestions.filter(
        (item) =>
          item.strong &&
          !taken(item) &&
          (item.kind === "team-role"
            ? !data.rankRoleIds.includes(item.targetRef) &&
              roleName(data, item.targetRef) &&
              !data.teams.some((team) => team.role_ids.includes(item.targetRef))
            : channelName(data, item.targetRef) &&
              !data.links.some(
                (link) => link.id === item.teamId && link.channelId,
              )),
      )
    : [];
  const route = scopedSearch(search, guild);
  const close = () => {
    setLocal(undefined);
    if (adding) void navigate({ to: "/teams", search: route, replace: true });
  };
  const open = (team: Team) => {
    const next = () => {
      setLocal(undefined);
      if (data.teamModule)
        void navigate({
          to: "/teams/$teamId",
          params: { teamId: team.id },
          search: route,
        });
      else if (data.manager) setLocal({ kind: "edit", team });
    };
    if (team.id === teamId && !local) next();
    else swap(next);
  };
  const unlinked = data.teams.filter(
    (team) => !linkOf(data, team).roles.some((role) => !roleGone(data, role)),
  );
  const silent = data.teams.filter((team) => {
    const link = linkOf(data, team);
    return !link.channelId && !link.effective;
  });
  const linked = (missing: Team[]) =>
    `${data.teams.length - missing.length} of ${data.teams.length}`;
  const ranks = [data.setup?.captainRoleId, data.setup?.alternateRoleId]
    .flatMap((id) => (id && roleName(data, id)) || [])
    .map((name) => `@${name}`);
  useTourPlan(
    "officeTeam",
    works
      ? {
          subject: data.teams.length ? "existing" : "first",
          steps: data.teams.length
            ? ["office-team-roles", "office-team-ranks"]
            : ["teams-add", "office-team-name", "office-team-color"],
        }
      : { steps: [] },
  );
  const editing = dialog?.kind === "edit";
  // Sent to an administrator only, for the teams that have Hone+.
  const plus = Object.keys(data.honePlus ?? {}).length > 0;
  const pane = editing || !!teamId;

  const feed = (teamId: string) => {
    const state = leagueState(
      league?.find((one) => one.id === teamId),
      (at) => dayLabel(at, zone),
    );
    if (!state) return orNone();
    return state.tone ? (
      <Badge key="league" tone={state.tone === "danger" ? "error" : state.tone}>
        {state.words}
      </Badge>
    ) : (
      state.words
    );
  };

  const row = (team: Team) => {
    const link = linkOf(data, team);
    const badges = teamBadges(data, link);
    const has = (problem: string) =>
      badges.some((badge) => badge.problem === problem);
    const suggested = (kind: Suggestion["kind"]) =>
      data.suggestions.find(
        (item) =>
          item.kind === kind &&
          item.teamId === team.id &&
          (kind === "team-role"
            ? !data.rankRoleIds.includes(item.targetRef) &&
              roleName(data, item.targetRef)
            : channelName(data, item.targetRef)) &&
          !taken(item),
      );
    const roleSuggestion =
      data.manager && link.roles.length === 0
        ? suggested("team-role")
        : undefined;
    const channelSuggestion =
      data.manager && !link.channelId ? suggested("team-channel") : undefined;
    const pending = [roleSuggestion, channelSuggestion].filter(isSuggestion);
    const roles = link.roles.map((role) =>
      roleGone(data, role) ? "Deleted role" : `@${roleName(data, role.id)}`,
    );
    const channel = () => {
      if (link.channelId && !diverted(link)) {
        if (!data.channels) return "Unavailable";
        const name = channelName(data, link.channelId);
        return name ? `#${name}` : "Deleted channel";
      }
      if (!link.effective) return null;
      const name = data.channels && channelName(data, link.effective.channelId);
      return [SLOT_COPY[link.effective.via].label, name && `#${name}`]
        .filter(Boolean)
        .join(" · ");
    };
    const suggestion = (item?: Suggestion) =>
      item && (
        <span className="office-person__none">
          Suggested {suggestionText(data, item)}
        </span>
      );
    const recheckLink = has("Can't post") && data.manager;
    const recheckThread =
      (has(NO_THREAD) || has(CANT_ADD)) && !has("Can't post") && data.manager;
    const canRecheck = recheckLink || recheckThread;
    const reinstall = recheckThread && has(NO_THREAD) && data.reinstallUrl;
    const recheck = () =>
      recheckLink
        ? void act({ action: "team-link-check", teamId: team.id })
        : threadCheck.mutate(
            { action: "thread-check", teamId: team.id },
            {
              onError: (error) => {
                denied(error);
                toast(error.message, "error");
              },
            },
          );
    const outside = (href: string, words: string, className?: string) => (
      <a
        className={className}
        href={href}
        target="_blank"
        rel="noreferrer"
        onClick={(event) => {
          if (!embedded) return;
          event.preventDefault();
          void openOutside(href);
        }}
      >
        {words}
      </a>
    );
    const reinstallFirst = pending.length === 0 && !!reinstall;
    const accept = (items: Suggestion[]) =>
      setDialog({ kind: "accept", team, items });
    const missing =
      pending.length || canRecheck || !data.manager
        ? undefined
        : link.roles.length === 0
          ? "roles"
          : !link.channelId && !link.effective
            ? "channel"
            : undefined;
    const waiting = busy || threadCheck.isPending;
    const again = {
      disabled: waiting,
      "data-tour": "office-access-recheck",
      onClick: recheck,
    };
    const action = pending.length ? (
      <Button
        aria-label={`Review ${plural(pending.length, "link")} for ${team.name}`}
        disabled={busy || accepting}
        onClick={() => accept(pending)}
      >
        Review {plural(pending.length, "link")}
      </Button>
    ) : reinstall ? (
      outside(reinstall, "Reinstall", "button button--secondary")
    ) : canRecheck ? (
      <Button {...again}>Check again</Button>
    ) : missing ? (
      <Button
        data-tour={
          missing === "roles" ? "office-link-team-roles" : "office-team-channel"
        }
        onClick={() => setDialog({ kind: missing, team })}
      >
        {missing === "roles" ? "Link roles" : "Link channel"}
      </Button>
    ) : null;
    const menu = data.manager && (
      <RowMenu label={`Actions for ${team.name}`}>
        {pending.length > 1 &&
          pending.map((item) => (
            <RowMenuItem
              key={item.kind}
              disabled={busy || accepting}
              onClick={() => accept([item])}
            >
              Review {suggestionText(data, item)}
            </RowMenuItem>
          ))}
        <RowMenuItem onClick={() => setDialog({ kind: "edit", team })}>
          Edit team
        </RowMenuItem>
        {data.teamModule && (
          <RowMenuItem
            render={outside(
              appHref(`/apps/gameday?guild=${guild}&team=${team.id}`),
              APP_NAMES.gameday,
            )}
          />
        )}
        {missing !== "roles" && (
          <RowMenuItem
            onClick={() =>
              setDialog({
                kind: "roles",
                team,
                preselect: roleSuggestion?.targetRef,
              })
            }
          >
            {link.roles.length ? "Edit roles" : "Link roles"}
          </RowMenuItem>
        )}
        {missing !== "channel" && (
          <RowMenuItem
            onClick={() =>
              setDialog({
                kind: "channel",
                team,
                preselect: channelSuggestion?.targetRef,
              })
            }
          >
            {link.channelId || link.effective ? "Edit channel" : "Link channel"}
          </RowMenuItem>
        )}
        {canRecheck && (pending.length > 0 || reinstallFirst) && (
          <RowMenuItem {...again}>Check again</RowMenuItem>
        )}
        {reinstall && !reinstallFirst && (
          <RowMenuItem render={outside(reinstall, "Reinstall")} />
        )}
      </RowMenu>
    );
    const game = games?.get(team.id);
    return {
      id: team.id,
      name: team.name,
      current: team.id === teamId,
      cells: [
        <span
          key="team"
          className="office-teams__team"
          data-tour={canRecheck ? "office-access-issue" : undefined}
        >
          <TeamCrest team={team} />
          <NameCell
            name={team.name}
            word={
              badges.length
                ? { word: badges.map((badge) => badge.text).join(" · ") }
                : null
            }
            under={works ? undefined : channel()}
            onOpen={() => open(team)}
          />
        </span>,
        ...(works
          ? [
              counts ? (counts.counts.get(team.id) ?? 0) : "",
              ...(["C", "A"] as const).map(
                (letter) =>
                  counts && (counts.wearing(team.id, letter) || orNone()),
              ),
              games &&
                (game ? (
                  <span key="game" className="office-teams__game">
                    {game.opponent}{" "}
                    <small>{gameTime(game.startsAt, zone)}</small>
                  </span>
                ) : (
                  orNone()
                )),
              data.records?.[team.id] ?? orNone(),
            ]
          : []),
        roles.length
          ? roles.join(" ")
          : (suggestion(roleSuggestion) ?? orNone()),
        channel() ?? suggestion(channelSuggestion) ?? orNone(),
        ...(league?.length ? [feed(team.id)] : []),
        ...(plus
          ? [
              data.honePlus?.[team.id] === undefined
                ? orNone()
                : data.honePlus[team.id]
                  ? "On"
                  : "Off",
            ]
          : []),
        <span key="act" className="office-teams__act">
          {action}
          {menu}
        </span>,
      ],
    };
  };

  return (
    <Frame
      fact={data.teams.length}
      action={
        // Teams off refuses a new team, so only its switch stands.
        data.manager &&
        moduleOn(scope, "team") && (
          <Button
            variant={pane ? "secondary" : "primary"}
            data-tour="teams-add"
            onClick={() => setDialog({ kind: "edit" })}
          >
            <Plus aria-hidden />
            Add team
          </Button>
        )
      }
    >
      <RosterStyles />
      {data.manager && <ModuleOffSwitch id="team" />}
      {data.teams.length === 0 && <Empty>No teams</Empty>}
      {!data.channels && data.teams.length > 0 && (
        <Failure error={new Error("Unable to load channels.")} retry={retry} />
      )}
      {data.manager && data.teams.length > 0 && (
        <div className="office-teams__links" data-tour="teams-setup">
          {strong.length > 0 && (
            <Button
              onClick={() =>
                setDialog({ kind: "accept", items: strong.slice(0, 100) })
              }
            >
              {strong.length > 100
                ? "Review 100 suggested links"
                : plural(strong.length, "suggested link")}
            </Button>
          )}
          {unlinked[0] && (
            <Button
              data-tour="office-team-roles"
              onClick={() =>
                setDialog({ kind: "roles", team: unlinked[0] as Team })
              }
            >
              Link roles <small>{linked(unlinked)}</small>
            </Button>
          )}
          {silent[0] && (
            <Button
              onClick={() =>
                setDialog({ kind: "channel", team: silent[0] as Team })
              }
            >
              Link channels <small>{linked(silent)}</small>
            </Button>
          )}
          <Link
            className="button button--secondary"
            to="/settings/$section"
            data-tour="office-team-ranks"
            params={{ section: "roles" }}
            search={route}
          >
            Captains and alternates{" "}
            {ranks.length > 0 && <small>{ranks.join(" ")}</small>}
          </Link>
        </div>
      )}
      {data.teams.length > 0 && (
        <div
          className="office-teams__table"
          data-games={works || undefined}
          data-pane={pane || undefined}
          data-plus={plus || undefined}
          data-tour={unlinked[0] ? "office-membership" : "office-team-roles"}
        >
          <DataTable
            label="Teams"
            columns={[
              { key: "team", label: "Team" },
              ...(works
                ? [
                    { key: "players", label: "Players", num: true },
                    { key: "captain", label: "Captain", extra: true },
                    { key: "alternate", label: "Alternate", extra: true },
                    { key: "game", label: "Next game", extra: true },
                    { key: "record", label: "Record", extra: true },
                  ]
                : []),
              { key: "roles", label: "Roles", extra: true },
              { key: "channel", label: "Channel", extra: true },
              ...(league?.length
                ? [{ key: "league", label: "League", extra: true }]
                : []),
              ...(plus ? [{ key: "plus", label: "Hone+", extra: true }] : []),
              { key: "act", label: "" },
            ]}
            rows={data.teams.map(row)}
            onOpen={(id) => {
              const team = data.teams.find((one) => one.id === id);
              if (team) open(team);
            }}
          />
        </div>
      )}
      <Held>
        {teamId && !editing && (
          <TeamPane
            key={teamId}
            teamId={teamId}
            onClose={() => void navigate({ to: "/teams", search: route })}
          />
        )}
        {dialog && data.manager && (
          <TeamDialog
            key={"team" in dialog ? dialog.team?.id : "new"}
            data={data}
            dialog={dialog}
            retry={retry}
            accepting={accepting}
            acceptEach={acceptEach}
            onClose={close}
          />
        )}
      </Held>
    </Frame>
  );
}
