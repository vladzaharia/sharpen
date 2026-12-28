import { useQuery } from "@tanstack/react-query";
import {
  Link,
  useNavigate,
  useParams,
  useSearch,
} from "@tanstack/react-router";
import { Sparkles } from "lucide-react";
import { type ReactNode, useState } from "react";
import { AddButton, Badge, DataTable, Fault } from "../../../packages/ui/src";
import { refusalWords } from "../../../packages/ui/src/states";
import { CANT_ADD, couldntLoad, NO_THREAD, SLOT_COPY } from "../../../src/copy";
import { APP_NAMES } from "../../../src/core/app-names";
import { dayLabel } from "../../../src/core/game-clock";
import { moduleOn } from "../../../src/core/module-registry";
import type { Team } from "../../../src/profiles";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { Crest, clubCrest, emojiCrest } from "../../brand";
import {
  appHref,
  embedded,
  officeHomeQuery,
  openOutside,
  type Teams,
} from "../../client";
import { RosterStyles, useRosterDenial } from "../../office-roster";
import { accessRefused } from "../../query-client";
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
  suggestionsOf,
  suggestionText,
  teamBadges,
  useLinkAction,
} from "../../team-links";
import { useTourPlan } from "../../tour/context";
import { Button, Failure, toast } from "../../ui";
import { useWrite } from "../../use-write";
import { scopedSearch, useWorkspace } from "../../workspace";
import { fetchLeague } from "./league-changes";
import { ModuleOffSwitch } from "./module-switch";
import { GameName } from "./parts/game-name";
import { useSwap } from "./parts/office-pane";
import { NameCell, orNone, PersonCellStyles } from "./parts/person-cells";
import { playsFor } from "./players-list";
import { playersQuery } from "./players-query";
import { EmptyPage, FailedRead, LoadingRows } from "./states";
import { leagueState } from "./sync-words";
import { TeamPane } from "./team";
import { useNextGames } from "./team-data";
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
  const scope = useWorkspace();
  const { guild, manager } = scope;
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
    <Frame
      // In its place from the first moment, dimmed until the list is there.
      action={
        manager &&
        !accessRefused(teams.error) &&
        moduleOn(scope, "team") && (
          <AddButton disabled variant={teamId ? "secondary" : "primary"}>
            Add team
          </AddButton>
        )
      }
    >
      {teams.isPending ? (
        <LoadingRows what="teams" />
      ) : (
        // A captain reads the one team and not the list.
        !teamId && <FailedRead what="teams" error={teams.error} retry={retry} />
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
    for (const id of playsFor(player))
      counts.set(id, (counts.get(id) ?? 0) + 1);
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
        missed.push(`${text(item)}: ${refusalWords(error)}`);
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
  const suggested = data.manager ? suggestionsOf(data) : [];
  const suggestions = suggested.length;
  const only = suggestions === 1 ? suggested[0] : undefined;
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
  const suggesting = dialog?.kind === "suggestions";
  const pane = !!dialog || !!teamId;

  const feed = (teamId: string) => {
    const state = leagueState(
      league?.find((one) => one.id === teamId),
      (at) => dayLabel(at, Date.now() / 1000, zone),
    );
    if (!state) return null;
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
    const suggests = (kind: Suggestion["kind"]) =>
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
        ? suggests("team-role")
        : undefined;
    const channelSuggestion =
      data.manager && !link.channelId ? suggests("team-channel") : undefined;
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
        .join(", ");
    };
    const suggestion = (item?: Suggestion) =>
      item && (
        <span className="office-person__none">
          Suggested {suggestionText(data, item)}
        </span>
      );
    const recheckLink = has("Can’t post") && data.manager;
    const recheckThread =
      (has(NO_THREAD) || has(CANT_ADD)) && !has("Can’t post") && data.manager;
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
        : // The word beside the name says the channel first, and so does the button.
          !link.channelId && !link.effective
          ? "channel"
          : link.roles.length === 0
            ? "roles"
            : league?.length &&
                !leagueState(
                  league.find((one) => one.id === team.id),
                  String,
                )
              ? "league"
              : undefined;
    // What the row's button offers to link is not also said beside the name.
    const said = badges.filter(
      (badge) =>
        !(missing === "channel" && badge.problem === "No channel") &&
        !(missing === "roles" && badge.problem === "No roles"),
    );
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
    ) : missing === "league" ? (
      <Link
        className="button button--secondary"
        to="/settings/$section"
        params={{ section: "teams" }}
        search={{ ...route, part: "league" }}
      >
        Link league
      </Link>
    ) : missing ? (
      <Button
        aria-label={missing === "roles" ? "Link roles" : "Link channel"}
        data-tour={
          missing === "roles" ? "office-link-team-roles" : "office-team-channel"
        }
        onClick={() => setDialog({ kind: missing, team })}
      >
        <span>
          Link
          <span className="office-teams__what">
            {missing === "roles" ? " roles" : " channel"}
          </span>
        </span>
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
        {data.teamModule && (
          <RowMenuItem
            render={outside(
              appHref(`/apps/gameday?guild=${guild}&team=${team.id}`),
              `Open in ${APP_NAMES.gameday}`,
            )}
          />
        )}
      </RowMenu>
    );
    const game = games?.get(team.id);
    return {
      id: team.id,
      name: team.name,
      current: team.id === teamId,
      by: {
        team: (
          <span
            key="team"
            className="office-teams__team"
            data-tour={canRecheck ? "office-access-issue" : undefined}
          >
            <Crest team={emojiCrest(team)} size={22} decorative />
            <NameCell
              name={team.name}
              word={
                said.length
                  ? { word: said.map((badge) => badge.text).join(", ") }
                  : null
              }
              under={works ? undefined : channel()}
              onOpen={() => open(team)}
            />
          </span>
        ),
        players: counts ? (counts.counts.get(team.id) ?? 0) : "",
        captain: counts ? counts.wearing(team.id, "C") : "",
        alternate: counts ? counts.wearing(team.id, "A") : "",
        game: !games ? (
          ""
        ) : game ? (
          <GameName
            key="game"
            at={game.startsAt}
            timeZone={zone ?? DEFAULT_TIMEZONE}
            opponent={clubCrest({
              name: game.opponent,
              logo: game.opponentLogo,
              color: game.opponentColor,
            })}
            practice={game.kind === "practice"}
            away={game.home === false}
          />
        ) : null,
        league: feed(team.id),
        record: data.records?.[team.id],
        roles: roles.length ? roles.join(" ") : suggestion(roleSuggestion),
        channel: channel() ?? suggestion(channelSuggestion),
        plus:
          data.honePlus?.[team.id] === undefined
            ? null
            : data.honePlus[team.id]
              ? "On"
              : "Off",
        act: (
          <span key="act" className="office-teams__act">
            {action}
            {menu}
          </span>
        ),
      } as Record<string, ReactNode>,
    };
  };

  const drawn = data.teams.map(row);
  // A column stands only where some team has something to say in it.
  const columns = [
    { key: "team", label: "Team", always: true },
    { key: "players", label: "Players", num: true, always: works, on: works },
    { key: "captain", label: "Captain", extra: true, on: works },
    { key: "alternate", label: "Alternate", extra: true, on: works },
    { key: "game", label: "Next game", extra: true, on: works },
    { key: "league", label: "League", extra: true },
    { key: "record", label: "Record", extra: true, on: works },
    { key: "roles", label: "Roles", extra: true },
    { key: "channel", label: "Channel", extra: true },
    { key: "plus", label: "Hone+", extra: true, on: plus },
    { key: "act", label: "", always: true },
  ].filter(
    ({ key, on = true, always }) =>
      on &&
      (always ||
        // Still being read: its place is kept.
        (key === "game" && !games) ||
        (key !== "game" && counts === undefined && works && key !== "league"
          ? key === "captain" ||
            key === "alternate" ||
            drawn.some(({ by }) => by[key])
          : drawn.some(({ by }) => by[key]))),
  );
  /** Where the named columns stand, for the widths they leave at. */
  const at = (...keys: string[]) =>
    columns
      .flatMap(({ key }, index) => (keys.includes(key) ? [index + 1] : []))
      .join(" ") || undefined;

  // Teams off refuses a new team, so only its switch stands.
  const addTeam = data.manager && moduleOn(scope, "team") && (
    <AddButton
      variant={pane ? "secondary" : "primary"}
      data-tour="teams-add"
      onClick={() => setDialog({ kind: "edit" })}
    >
      Add team
    </AddButton>
  );
  return (
    <Frame
      fact={data.teams.length || undefined}
      action={data.teams.length > 0 && addTeam}
    >
      <RosterStyles />
      {data.manager && <ModuleOffSwitch id="team" />}
      {data.teams.length === 0 && (
        <EmptyPage sign={<Sign of="teams" />} action={addTeam}>
          No teams yet
        </EmptyPage>
      )}
      {!data.channels && data.teams.length > 0 && (
        <Failure error={couldntLoad("channels")} retry={retry} />
      )}
      {suggestions > 0 && (
        <ul className="office-teams__jobs">
          <Fault
            sign={<Sparkles />}
            name={
              only
                ? `Link ${data.teams.find((one) => one.id === only.teamId)?.name} to Discord`
                : plural(suggestions, "suggestion")
            }
            action={
              <Button
                aria-expanded={suggesting}
                onClick={() => setDialog({ kind: "suggestions" })}
              >
                Review
              </Button>
            }
          />
        </ul>
      )}
      {data.teams.length > 0 && (
        <div data-tour="teams-setup">
          <div data-tour="office-team-ranks">
            <div
              className="office-teams__table"
              data-games={works || undefined}
              data-leave-first={works ? at("roles") : undefined}
              data-leave-next={
                works ? at("alternate", "record", "plus") : undefined
              }
              data-leave-last={works ? at("captain", "game") : undefined}
              data-stay={works ? at("game") : undefined}
              data-tour="office-team-roles"
            >
              <DataTable
                label="Teams"
                columns={columns.map(({ key, label, num, extra }) => ({
                  key,
                  label,
                  num,
                  extra,
                }))}
                rows={drawn.map(({ by, ...line }) => ({
                  ...line,
                  cells: columns.map(
                    ({ key }) =>
                      by[key] || (counts || !works ? orNone() : by[key]),
                  ),
                }))}
                onOpen={(id) => {
                  const team = data.teams.find((one) => one.id === id);
                  if (team) open(team);
                }}
              />
            </div>
          </div>
        </div>
      )}
      <Held>
        {teamId && !editing && !suggesting && (
          <TeamPane
            key={teamId}
            teamId={teamId}
            onClose={() => void navigate({ to: "/teams", search: route })}
          />
        )}
        {dialog && data.manager && (
          <TeamDialog
            key={
              "team" in dialog
                ? dialog.team?.id
                : suggesting
                  ? "suggestions"
                  : "new"
            }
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
