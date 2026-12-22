import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { ArrowRight, Plus, Trash2, Upload } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { CANT_ADD, NO_THREAD, SLOT_COPY } from "../src/copy";
import { APP_NAMES } from "../src/core/app-names";
import { jerseySettings, storedJerseys } from "../src/core/jerseys";
import { moduleOn } from "../src/core/module-registry";
import type { Team } from "../src/profiles";
import {
  sameTeam,
  TEAM_EDIT_CHANGED,
  TEAM_EDIT_REMOVED,
  teamSnapshot,
} from "../src/team-edit";
import { Crest } from "./brand";
import {
  ApiError,
  appHref,
  type Choice,
  embedded,
  endpoint,
  get,
  type LeagueLogoState,
  openOutside,
  post,
  request,
  type Teams,
  workspaceKey,
} from "./client";
import { QueryFailure } from "./dashboard";
import { JerseyEditor } from "./jersey-editor";
import { ListRow, PageActions, RowList } from "./list";
import { RosterHeading, RosterStyles, useRosterDenial } from "./office-roster";
import { accessRefused } from "./query-client";
import { RowMenu, RowMenuItem } from "./row-menu";
import { diverted } from "./team-badges";
import {
  AcceptDialog,
  ChannelDialog,
  channelName,
  RolesDialog,
  roleGone,
  roleName,
  type Suggestion,
  suggestionText,
  teamBadges,
  useLinkAction,
} from "./team-links";
import { useTourPlan } from "./tour/context";
import {
  type BadgeState,
  Button,
  ConfirmDialog,
  Empty,
  Failure,
  Field,
  Form,
  formData,
  IconButton,
  InFlight,
  Modal,
  Notice,
  Pending,
  SelectField,
  StatusBadge,
  TEAM_COLOR_FALLBACK,
  toast,
} from "./ui";
import { useWrite } from "./use-write";
import { scopedSearch, useWorkspace } from "./workspace";

export function imageData(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Unable to read the image."));
    reader.readAsDataURL(blob);
  });
}

const LEAGUE_BADGE: Partial<Record<LeagueLogoState, BadgeState>> = {
  retrying: "retrying",
  "no-link": "no-link",
  "no-image": "no-image",
  "upload-only": "upload-only",
  failed: "failed",
  "no-emoji": "not-in-discord",
};

export function TeamLogo({
  id,
  size = 48,
  src,
}: {
  id?: string | null;
  size?: number;
  /** An image that is not an emoji: a kept logo of an unselected source. */
  src?: string;
}) {
  const [failed, setFailed] = useState<string>();
  const url = src ?? (id ? `/team-logos/${id}.png` : undefined);
  // No logo, no mark: a stand-in on every row would orient nobody.
  if (!url || url === failed) return null;
  return (
    <img
      className="team-logo"
      src={url}
      width={size}
      height={size}
      alt=""
      onError={() => setFailed(url)}
    />
  );
}

export type TeamEditorKind = "roles" | "channel" | "edit";
type Dialog =
  | { kind: "edit"; team?: Team }
  | { kind: "roles" | "channel"; team: Team; preselect?: string }
  | { kind: "accept"; items: Suggestion[]; team?: Team };

async function readTeams(guild: string, signal?: AbortSignal) {
  const data = await get<Teams & { guildId?: string }>("/api/teams", {
    guild,
    signal,
  });
  if (data.guildId && data.guildId !== guild)
    throw new Error("Teams unavailable.");
  return data;
}
function useTeams() {
  const { guild } = useWorkspace();
  return useQuery({
    queryKey: [...workspaceKey(guild), "teams"],
    queryFn: ({ signal }) => readTeams(guild, signal),
  });
}
export function TeamsPage() {
  const teams = useTeams();
  const { manager } = useWorkspace();
  if (teams.isPending) return <Pending page />;
  const retry = () => void teams.refetch();
  if (teams.isError) return <QueryFailure error={teams.error} retry={retry} />;
  if (teams.data.manager && !manager)
    return (
      <QueryFailure error={new Error("Teams unavailable.")} retry={retry} />
    );
  return <TeamList data={teams.data} retry={retry} />;
}

function linkOf(data: Teams, team: Team) {
  return (
    data.links.find((link) => link.id === team.id) ?? {
      id: team.id,
      channelId: null,
      channelConflict: null,
      roles: [],
      stamp: "",
      posts: 0,
      thread: null,
      effective: null,
      unadded: [],
    }
  );
}

function TeamList({ data, retry }: { data: Teams; retry: () => void }) {
  const [localDialog, setDialog] = useState<Dialog>();
  const { act, busy } = useLinkAction(data);
  const search = useSearch({ strict: false });
  const scope = useWorkspace();
  const { guild } = scope;
  const denied = useRosterDenial(guild, "teams");
  const navigate = useNavigate();
  const addingFromSettings = search.action === "add-team" && data.manager;
  const dialog: Dialog | undefined =
    localDialog ?? (addingFromSettings ? { kind: "edit" } : undefined);
  const threadCheck = useWrite(guild, data.csrf, "team");
  const acceptWrite = useWrite(guild, data.csrf, true);
  const [accepting, setAccepting] = useState(false);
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
  const close = () => {
    setDialog(undefined);
    if (addingFromSettings)
      void navigate({
        to: "/teams",
        search: scopedSearch(search, guild),
        replace: true,
      });
  };
  const unlinked = data.teams.filter(
    (team) => !linkOf(data, team).roles.some((role) => !roleGone(data, role)),
  );
  const rank = (id?: string) => {
    const name = id && roleName(data, id);
    return name ? [`@${name}`] : [];
  };
  const ranks = [
    ...rank(data.setup?.captainRoleId),
    ...rank(data.setup?.alternateRoleId),
  ];
  const stats = data.manager && data.teamModule && moduleOn(scope, "team");
  useTourPlan(
    "officeTeam",
    stats
      ? {
          subject: data.teams.length ? "existing" : "first",
          steps: data.teams.length
            ? ["office-team-roles", "office-team-ranks"]
            : ["teams-add", "office-team-name", "office-team-color"],
        }
      : { steps: [] },
  );
  const route = scopedSearch(search, guild);
  return (
    <div className="office-teams">
      <RosterStyles />
      <RosterHeading title="Teams" total={data.teams.length}>
        <PageActions
          primary={
            data.manager && (
              <Button
                variant="primary"
                data-tour="teams-add"
                onClick={() => setDialog({ kind: "edit" })}
              >
                <Plus size={17} aria-hidden /> <span>Add team</span>
              </Button>
            )
          }
        >
          {stats && (
            <RowMenuItem render={<Link to="/players" search={route} />}>
              Players
            </RowMenuItem>
          )}
          {strong.length > 0 && (
            <RowMenuItem
              onClick={() =>
                setDialog({ kind: "accept", items: strong.slice(0, 100) })
              }
            >
              {strong.length > 100
                ? "Review 100 suggestions"
                : `Accept all (${strong.length})`}
            </RowMenuItem>
          )}
        </PageActions>
      </RosterHeading>
      {data.teams.length === 0 && <Empty>No teams.</Empty>}
      {!data.channels && data.teams.length > 0 && (
        <Failure error={new Error("Unable to load channels.")} retry={retry} />
      )}
      {data.teams.length > 0 && (
        <div className="roster-columns">
          <div className="roster-list" data-tour="office-membership">
            <RowList
              label="Teams"
              cells={{ lead: true, badge: true, action: true, last: true }}
            >
              {data.teams.map((team) => {
                const link = linkOf(data, team);
                const badges = teamBadges(data, link);
                const has = (problem: string) =>
                  badges.some((badge) => badge.problem === problem);
                const roleSuggestion =
                  data.manager && link.roles.length === 0
                    ? data.suggestions.find(
                        (item) =>
                          item.kind === "team-role" &&
                          !data.rankRoleIds.includes(item.targetRef) &&
                          item.teamId === team.id &&
                          roleName(data, item.targetRef) &&
                          !taken(item),
                      )
                    : undefined;
                const channelSuggestion =
                  data.manager && !link.channelId
                    ? data.suggestions.find(
                        (item) =>
                          item.kind === "team-channel" &&
                          item.teamId === team.id &&
                          channelName(data, item.targetRef) &&
                          !taken(item),
                      )
                    : undefined;
                const pending = [roleSuggestion, channelSuggestion].filter(
                  (item): item is Suggestion => !!item,
                );
                const channel = link.channelId
                  ? channelName(data, link.channelId)
                  : undefined;
                const metadata = [
                  link.roles
                    .map((role) =>
                      roleGone(data, role)
                        ? "Deleted role"
                        : `@${roleName(data, role.id)}`,
                    )
                    .join(" "),
                  !channelSuggestion && link.channelId && !diverted(link)
                    ? !data.channels
                      ? "Unavailable"
                      : channel
                        ? `#${channel}`
                        : "Deleted channel"
                    : link.effective && !channelSuggestion
                      ? [
                          SLOT_COPY[link.effective.via].label,
                          data.channels &&
                            channelName(data, link.effective.channelId) &&
                            `#${channelName(data, link.effective.channelId)}`,
                        ]
                          .filter(Boolean)
                          .join(" · ")
                      : "",
                  pending.length
                    ? `Suggested ${[
                        roleSuggestion &&
                          `@${roleName(data, roleSuggestion.targetRef)}`,
                        channelSuggestion &&
                          `#${channelName(data, channelSuggestion.targetRef)}`,
                      ]
                        .filter(Boolean)
                        .join(" ")}`
                    : "",
                ]
                  .filter(Boolean)
                  .join(" · ");
                const recheckLink = has("Can't post") && data.manager;
                const recheckThread =
                  (has(NO_THREAD) || has(CANT_ADD)) &&
                  !has("Can't post") &&
                  data.manager;
                const reinstall =
                  recheckThread && has(NO_THREAD) && data.reinstallUrl;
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
                const canRecheck = recheckLink || recheckThread;
                const gameDay = appHref(
                  `/apps/gameday?guild=${guild}&team=${team.id}`,
                );
                const reinstallPrimary = pending.length === 0 && !!reinstall;
                const reinstallLink = (className?: string) =>
                  reinstall ? (
                    <a
                      className={className}
                      href={reinstall}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(event) => {
                        if (!embedded) return;
                        event.preventDefault();
                        void openOutside(reinstall);
                      }}
                    >
                      Reinstall
                    </a>
                  ) : null;
                const accept = (items: Suggestion[]) =>
                  setDialog({ kind: "accept", team, items });
                const rolesFree =
                  data.manager && link.roles.length === 0 && !roleSuggestion;
                const channelFree =
                  data.manager &&
                  !link.channelId &&
                  !link.effective &&
                  !channelSuggestion;
                const linkPrimary =
                  pending.length === 0 && !canRecheck
                    ? rolesFree
                      ? "roles"
                      : channelFree
                        ? "channel"
                        : undefined
                    : undefined;
                return (
                  <ListRow
                    key={team.id}
                    className="team-line list-row--wrap"
                    tour={canRecheck ? "office-access-issue" : undefined}
                    name={team.name}
                    open={
                      data.teamModule ? (
                        <Link
                          to="/teams/$teamId"
                          params={{ teamId: team.id }}
                          search={scopedSearch(search, guild)}
                        />
                      ) : data.manager ? (
                        <button
                          type="button"
                          aria-label={`Edit ${team.name}`}
                          onClick={() => setDialog({ kind: "edit", team })}
                        />
                      ) : undefined
                    }
                    lead={
                      <Crest
                        team={{
                          name: team.name,
                          logoUrl: team.logo_emoji_id
                            ? `/team-logos/${team.logo_emoji_id}.png`
                            : null,
                          colour: team.label_color,
                        }}
                        size={32}
                        decorative
                      />
                    }
                    meta={
                      metadata || badges.length > 1 ? (
                        <>
                          {metadata}
                          {badges.slice(1).map((badge, index) => (
                            <span key={badge.problem}>
                              {metadata || index ? " · " : ""}
                              <span>{badge.text}</span>
                            </span>
                          ))}
                        </>
                      ) : null
                    }
                    badge={
                      badges[0] && (
                        <StatusBadge status={badges[0].state}>
                          {badges[0].text}
                        </StatusBadge>
                      )
                    }
                    action={
                      pending.length > 0 ? (
                        <Button
                          variant="secondary"
                          aria-label={`Review ${pending.length} for ${team.name}`}
                          disabled={busy || accepting}
                          onClick={() => accept(pending)}
                        >
                          Review {pending.length}
                        </Button>
                      ) : reinstallPrimary ? (
                        reinstallLink("button button--secondary")
                      ) : canRecheck ? (
                        <Button
                          variant="secondary"
                          disabled={busy || threadCheck.isPending}
                          data-tour="office-access-recheck"
                          onClick={recheck}
                        >
                          Check again
                        </Button>
                      ) : linkPrimary ? (
                        <Button
                          variant="secondary"
                          data-tour={
                            linkPrimary === "roles"
                              ? "office-link-team-roles"
                              : "office-team-channel"
                          }
                          onClick={() => setDialog({ kind: linkPrimary, team })}
                        >
                          {linkPrimary === "roles"
                            ? "Link roles"
                            : "Link channel"}
                        </Button>
                      ) : null
                    }
                    menu={
                      data.manager && (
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
                          {data.manager && data.teamModule && (
                            <RowMenuItem
                              onClick={() => setDialog({ kind: "edit", team })}
                            >
                              Edit team
                            </RowMenuItem>
                          )}
                          {data.manager && data.teamModule && (
                            <RowMenuItem
                              render={
                                <a
                                  href={gameDay}
                                  target="_blank"
                                  rel="noreferrer"
                                  onClick={(event) => {
                                    if (!embedded) return;
                                    event.preventDefault();
                                    void openOutside(gameDay);
                                  }}
                                />
                              }
                            >
                              {APP_NAMES.gameday}
                            </RowMenuItem>
                          )}
                          {data.manager && linkPrimary !== "roles" && (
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
                          {data.manager && linkPrimary !== "channel" && (
                            <RowMenuItem
                              onClick={() =>
                                setDialog({
                                  kind: "channel",
                                  team,
                                  preselect: channelSuggestion?.targetRef,
                                })
                              }
                            >
                              {link.channelId || link.effective
                                ? "Edit channel"
                                : "Link channel"}
                            </RowMenuItem>
                          )}
                          {canRecheck &&
                            (pending.length > 0 || reinstallPrimary) && (
                              <RowMenuItem
                                disabled={busy || threadCheck.isPending}
                                data-tour="office-access-recheck"
                                onClick={recheck}
                              >
                                Check again
                              </RowMenuItem>
                            )}
                          {reinstall && !reinstallPrimary && (
                            <RowMenuItem render={reinstallLink() ?? undefined}>
                              Reinstall
                            </RowMenuItem>
                          )}
                        </RowMenu>
                      )
                    }
                  />
                );
              })}
            </RowList>
          </div>
          {data.manager && (stats || data.setup) && (
            <div className="roster-index" data-tour="teams-setup">
              <section>
                <h2>Discord</h2>
                <RowList label="Discord" cells={{ last: true }}>
                  <ListRow
                    name="Captains and alternates"
                    meta={ranks.join(" ")}
                    open={
                      <Link
                        to="/settings/$section"
                        data-tour="office-team-ranks"
                        params={{ section: "roles" }}
                        search={route}
                      />
                    }
                  />
                  <ListRow
                    tour="office-team-roles"
                    name="Team roles"
                    meta={`${data.teams.length - unlinked.length} of ${data.teams.length} linked`}
                    open={
                      unlinked[0] && (
                        <button
                          type="button"
                          onClick={() => {
                            const team = unlinked[0];
                            if (team) setDialog({ kind: "roles", team });
                          }}
                        />
                      )
                    }
                  />
                </RowList>
              </section>
              {stats && (
                <section>
                  <h2>League</h2>
                  <RowList label="League" cells={{ last: true }}>
                    <ListRow
                      name="League and rinks"
                      open={
                        <Link
                          to="/settings/$section"
                          params={{ section: "teams" }}
                          search={{ ...route, part: "league" }}
                        />
                      }
                    />
                    <ListRow
                      name="Sync history"
                      open={<Link to="/sync-history" search={route} />}
                    />
                  </RowList>
                </section>
              )}
            </div>
          )}
        </div>
      )}
      {data.manager && dialog?.kind === "accept" && (
        <AcceptDialog
          data={data}
          items={dialog.items}
          individual={
            dialog.team && {
              name: dialog.team.name,
              busy: accepting,
              save: () =>
                acceptEach(dialog.items, (item) => suggestionText(data, item)),
            }
          }
          onClose={close}
        />
      )}
      {data.manager && dialog && dialog.kind !== "accept" && (
        <TeamDialog data={data} dialog={dialog} retry={retry} close={close} />
      )}
    </div>
  );
}

function TeamDialog({
  data,
  dialog,
  retry,
  close,
  deleted,
}: {
  data: Teams;
  dialog: Exclude<Dialog, { kind: "accept" }>;
  retry: () => void;
  close: () => void;
  deleted?: () => void;
}) {
  if (dialog.kind === "edit")
    return (
      <TeamEditor
        team={dialog.team}
        data={data}
        onClose={close}
        onSaved={(message, removed) => {
          toast(message);
          if (removed && deleted) deleted();
          else close();
        }}
      />
    );
  const team = data.teams.find((item) => item.id === dialog.team.id);
  if (!team)
    return (
      <Modal title="Team unavailable" onClose={close}>
        <Empty>{TEAM_EDIT_REMOVED}</Empty>
      </Modal>
    );
  const props = {
    data,
    team,
    link: linkOf(data, team),
    preselect: dialog.preselect,
    onClose: close,
  };
  return dialog.kind === "roles" ? (
    <RolesDialog {...props} />
  ) : (
    <ChannelDialog {...props} retry={retry} />
  );
}

/** A detail action reads the complete, currently authorized choices only when opened. */
export function TeamTools({
  teamId,
  kind,
  close,
  deleted,
}: {
  teamId: string;
  kind: TeamEditorKind;
  close: () => void;
  deleted: () => void;
}) {
  const { manager } = useWorkspace();
  const query = useTeams();
  const retry = () => void query.refetch();
  if (query.isPending || query.isError)
    return (
      <Modal title="Team actions" onClose={close}>
        {query.isPending ? (
          <Pending />
        ) : (
          <QueryFailure error={query.error} retry={retry} />
        )}
      </Modal>
    );
  const data = query.data;
  const team = data.teams.find((entry) => entry.id === teamId);
  if (!team || !data.manager || !manager)
    return (
      <Modal title="Team actions" onClose={close}>
        <Empty>Team unavailable.</Empty>
      </Modal>
    );
  return (
    <TeamDialog
      data={data}
      dialog={{ kind, team }}
      close={close}
      deleted={deleted}
      retry={retry}
    />
  );
}

async function accent(source: Blob) {
  const bitmap = await createImageBitmap(source);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 16;
    canvas.height = 16;
    const context = canvas.getContext("2d");
    if (!context) return undefined;
    context.drawImage(bitmap, 0, 0, 16, 16);
    const pixels = context.getImageData(0, 0, 16, 16).data;
    let strongest = 25;
    let color: number[] | undefined;
    for (let i = 0; i < pixels.length; i += 4) {
      const channels = [pixels[i] ?? 0, pixels[i + 1] ?? 0, pixels[i + 2] ?? 0];
      const saturation = Math.max(...channels) - Math.min(...channels);
      if ((pixels[i + 3] ?? 0) > 180 && saturation > strongest) {
        strongest = saturation;
        color = channels;
      }
    }
    return (
      color &&
      `#${color
        .map((channel) =>
          Math.round((255 - channel) * 0.42 + 148)
            .toString(16)
            .padStart(2, "0"),
        )
        .join("")}`
    );
  } finally {
    bitmap.close();
  }
}

function TeamEditor({
  team,
  data,
  onClose,
  onSaved,
}: {
  team?: Team;
  data: Teams;
  onClose: () => void;
  onSaved: (message: string, removed?: boolean) => void;
}) {
  const scope = useWorkspace();
  const { guild } = scope;
  const search = useSearch({ strict: false });
  const denied = useRosterDenial(guild, "teams");
  const queryClient = useQueryClient();
  const directory = team ? null : data.leagueOptions;
  const [picked, setPicked] = useState("");
  const [teamUrl, setTeamUrl] = useState("");
  const manual = !directory || picked === "manual" || !directory.teams.length;
  const [manualName, setName] = useState(team?.name ?? "");
  const name = manual
    ? manualName
    : (directory.teams.find((t) => t.key === picked)?.name ?? "");
  const [logo, setLogo] = useState<Choice | undefined>(
    team?.logo_emoji_id
      ? { id: team.logo_emoji_id, name: team.logo_emoji_name ?? "team" }
      : undefined,
  );
  const [color, setColor] = useState(
    () =>
      team?.label_color ??
      (getComputedStyle(document.documentElement)
        .getPropertyValue("--team-color")
        .trim() ||
        TEAM_COLOR_FALLBACK),
  );
  const [jerseys, setJerseys] = useState(() => jerseySettings(team));
  const [uploading, setUploading] = useState(false);
  const [fileError, setFileError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [adopted, setAdopted] = useState<string>();
  const write = useWrite(guild, data.csrf, true);
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<Error>();
  const [conflict, setConflict] = useState(false);
  const [emojiEdited, setEmojiEdited] = useState(false);
  const busy = uploading || write.isPending || reading;
  const tiles = data.teamModule;
  // A saved team's logo is the server's: every tile action commits at once.
  const stored = team ? data.logos[team.id] : undefined;
  const current = data.teams.find((candidate) => candidate.id === team?.id);
  const latest = current && stored ? teamSnapshot(current, stored) : undefined;
  const [baseline, setBaseline] = useState(latest);
  // Logo tiles commit independently. Without an emoji draft, saving the form
  // preserves the displayed source and never writes back a superseded logo.
  const expectedTeam =
    latest && baseline && !emojiEdited
      ? {
          ...latest,
          name: baseline.name,
          labelColor: baseline.labelColor,
          jerseys: baseline.jerseys,
        }
      : baseline;
  const activeLogo =
    !team || emojiEdited || !stored
      ? logo
      : stored.emojiId
        ? { id: stored.emojiId, name: stored.emojiName ?? "team" }
        : undefined;
  const removed = !!team && !current;
  const stale =
    !!team && (!latest || conflict || !sameTeam(latest, expectedTeam));
  const blocked = busy || stale;
  const pendingRead = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => pendingRead.current?.abort(), []);
  async function reload() {
    pendingRead.current?.abort();
    const controller = new AbortController();
    pendingRead.current = controller;
    setReading(true);
    setReadError(undefined);
    try {
      const next = await readTeams(guild, controller.signal);
      if (controller.signal.aborted) return;
      queryClient.setQueryData([...workspaceKey(guild), "teams"], next);
    } catch (error) {
      if (!controller.signal.aborted && !denied(error))
        setReadError(
          error instanceof Error ? error : new Error("Unable to load teams."),
        );
    } finally {
      if (!controller.signal.aborted) setReading(false);
    }
  }
  function resume(keep: boolean) {
    if (!latest) return;
    if (!keep || name === baseline?.name) setName(latest.name);
    if (!keep || color === baseline?.labelColor) setColor(latest.labelColor);
    if (!keep || (JSON.stringify(jerseys) ?? null) === baseline?.jerseys)
      setJerseys(storedJerseys(latest.jerseys));
    if (!keep) {
      setEmojiEdited(false);
      setAdopted(undefined);
    }
    setBaseline(latest);
    setConflict(false);
    write.reset();
  }
  const hasUpload = Boolean(
    stored
      ? stored.upload || (stored.source === "upload" && stored.emojiId)
      : adopted,
  );
  const source = stored?.source ?? "upload";
  const hasLeague = Boolean(stored?.league);
  const leagueState = (team && data.leagueLogos[team.id]) || "no-link";
  // The League tile is there when the team's source offers logos, or an image from one is stored.
  const showLeague = hasLeague || Boolean(team && team.id in data.leagueLogos);
  const leagueBadge = LEAGUE_BADGE[leagueState];
  // Poll only the open editor. Keep unsaved fields while its logo becomes available.
  const polling = leagueState === "pending" || leagueState === "retrying";
  const teamId = team?.id;
  useEffect(() => {
    if (!polling || !teamId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const { logos, leagueLogos } = await get<
          Pick<Teams, "logos" | "leagueLogos">
        >("/api/teams", {
          guild,
          values: { logos: "1" },
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (teamId && leagueLogos[teamId] !== leagueState) {
          queryClient.setQueryData<Teams>(
            [...workspaceKey(guild), "teams"],
            (current) =>
              current && current.leagueLogos[teamId] === leagueState
                ? { ...current, logos, leagueLogos }
                : current,
          );
          return;
        }
      } catch (error) {
        if (accessRefused(error) && !controller.signal.aborted) {
          await queryClient.resetQueries({
            queryKey: [...workspaceKey(guild), "teams"],
            exact: true,
          });
          return;
        }
        // A temporary connection failure leaves the form intact for the next read.
      }
      if (!controller.signal.aborted)
        timer = setTimeout(refresh, leagueState === "retrying" ? 30000 : 5000);
    }
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [guild, teamId, leagueState, polling, queryClient]);
  const shown = activeLogo?.id;
  const tileImage = (kind: "upload" | "league") =>
    team && stored && (source !== kind || !shown)
      ? endpoint("/api/logo-image", guild, {
          team: team.id,
          source: kind,
          v: stored[kind],
        }).toString()
      : undefined;
  async function choose(next: "upload" | "league") {
    if (!team || blocked || next === source) return;
    setFileError("");
    try {
      await write.mutateAsync({
        action: "team-logo-source",
        teamId: team.id,
        source: next,
      });
      setEmojiEdited(false);
    } catch (error) {
      denied(error);
    }
  }

  async function changeLogo(value: string) {
    const emoji = data.emojis.find((item) => item.id === value);
    setLogo(emoji);
    setEmojiEdited(true);
    setAdopted(undefined);
    setFileError("");
    if (!emoji) return;
    setUploading(true);
    try {
      const image = await request(
        endpoint("/api/emoji-image", guild, { id: value }),
      );
      const suggestion = await accent(await image.blob());
      if (suggestion)
        setColor((current) => (current === color ? suggestion : current));
    } catch {
      // A missing color suggestion leaves the existing editable value in place.
    } finally {
      setUploading(false);
    }
  }
  async function upload(file?: File) {
    if (!file) return;
    setFileError("");
    if (
      file.size > 256 * 1024 ||
      !["image/png", "image/jpeg", "image/gif"].includes(file.type)
    ) {
      setFileError("Choose a PNG, JPEG, or GIF under 256 KB.");
      return;
    }
    setUploading(true);
    try {
      const { emoji, hash } = await post<{ emoji: Choice; hash: string }>(
        "/api/team-logo",
        guild,
        data.csrf,
        { image: await imageData(file), teamName: name, teamId: team?.id },
      );
      setLogo(emoji);
      setEmojiEdited(!team || !tiles);
      setAdopted(hash);
      if (team)
        await queryClient.invalidateQueries({ queryKey: workspaceKey(guild) });
      toast("Logo uploaded.");
      const suggestion = await accent(file).catch(() => undefined);
      if (suggestion)
        setColor((current) => (current === color ? suggestion : current));
    } catch (error) {
      if (denied(error)) return;
      setFileError(
        error instanceof Error ? error.message : "Unable to upload logo.",
      );
    } finally {
      setUploading(false);
    }
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    formData(event);
    if (blocked || !name.trim() || (!manual && !picked)) return;
    try {
      await write.mutateAsync({
        action: "team-save",
        ...(manual
          ? teamUrl.trim()
            ? { teamUrl: teamUrl.trim() }
            : {}
          : { leagueTeam: picked }),
        id: team?.id,
        expectedTeam,
        name: name.trim(),
        logoEmojiId: activeLogo?.id,
        logoEmojiName: activeLogo?.name,
        logoImage: adopted && !team ? adopted : undefined,
        labelColor: color,
        ...(jerseys ?? { jerseyColors: null }),
      });
      onSaved("Team saved.");
    } catch (error) {
      if (denied(error)) return;
      if (
        error instanceof Error &&
        [TEAM_EDIT_CHANGED, TEAM_EDIT_REMOVED].includes(error.message)
      ) {
        setConflict(true);
        await reload();
      }
    }
  }
  return (
    <Modal
      title={team ? "Edit team" : "Add team"}
      className="team-editor"
      onClose={onClose}
      busy={busy}
      footer={
        <>
          {team ? (
            <Button
              variant="quiet"
              className="is-danger"
              onClick={() => {
                write.reset();
                setDeleting(true);
              }}
              disabled={blocked}
            >
              Delete team
            </Button>
          ) : (
            <Button disabled={busy} onClick={onClose}>
              Cancel
            </Button>
          )}
          <Button
            variant="primary"
            type="submit"
            form="team-form"
            disabled={blocked || !name.trim() || (!manual && !picked)}
          >
            Save team
          </Button>
        </>
      }
    >
      {stale && (
        <div className="roster-conflict">
          {reading ? (
            <Pending />
          ) : readError ? (
            <Failure error={readError} retry={() => void reload()} />
          ) : removed ? (
            <Notice tone="warning">{TEAM_EDIT_REMOVED}</Notice>
          ) : !latest ? (
            <Failure
              error={new Error("Team unavailable.")}
              retry={() => void reload()}
            />
          ) : (
            <>
              <Notice tone="warning">{TEAM_EDIT_CHANGED}</Notice>
              <dl className="roster-facts">
                <div>
                  <dt>Current name</dt>
                  <dd>{latest.name}</dd>
                </div>
                <div>
                  <dt>Color</dt>
                  <dd>{latest.labelColor}</dd>
                </div>
                <div>
                  <dt>Logo</dt>
                  <dd>
                    {latest.logoEmojiId ? (
                      <TeamLogo id={latest.logoEmojiId} size={32} />
                    ) : (
                      "None"
                    )}
                  </dd>
                </div>
              </dl>
              <div className="actions">
                <Button onClick={() => resume(false)}>Use current</Button>
                <Button onClick={() => resume(true)}>Keep my edits</Button>
              </div>
            </>
          )}
        </div>
      )}
      <Form id="team-form" className="stack" onSubmit={(e) => void save(e)}>
        <div
          className="form-grid form-grid--one"
          data-tour={team ? undefined : "office-team-name"}
          data-tour-control='[role="combobox"], input[name="name"]'
        >
          {directory && directory.teams.length > 0 && (
            <SelectField
              label="Name"
              empty="Choose a team"
              value={picked}
              disabled={busy}
              onValueChange={setPicked}
              options={[
                ...directory.teams.map((t) => ({
                  value: t.key,
                  label: [t.name, t.division, t.season]
                    .filter(Boolean)
                    .join(" · "),
                })),
                { value: "manual", label: "Other team" },
              ]}
            />
          )}
          {manual && (
            <Field label={picked === "manual" ? "Team name" : "Name"}>
              <input
                name="name"
                disabled={busy}
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={80}
                required
              />
            </Field>
          )}
          {directory && manual && (
            <Field label={`${directory.name} team link`}>
              <input
                type="url"
                name="teamUrl"
                disabled={busy}
                value={teamUrl}
                onChange={(e) => setTeamUrl(e.target.value)}
              />
            </Field>
          )}
        </div>
        {tiles ? (
          <fieldset className="field">
            <legend className="field-label">Logo</legend>
            <div className="logo-tiles">
              {showLeague && (
                <div className={`logo-tile${hasLeague ? "" : " is-disabled"}`}>
                  <label className="logo-tile-head">
                    <input
                      type="radio"
                      name="logo"
                      checked={hasLeague && source === "league"}
                      disabled={blocked || !hasLeague || !team}
                      onChange={() => void choose("league")}
                    />
                    League
                    {leagueState === "pending" && <InFlight>Fetching</InFlight>}
                    {leagueBadge && <StatusBadge status={leagueBadge} />}
                  </label>
                  <TeamLogo
                    id={source === "league" ? shown : undefined}
                    size={48}
                    src={hasLeague ? tileImage("league") : undefined}
                  />
                  {(leagueState === "failed" || leagueState === "fetch") &&
                    team && (
                      <Button
                        disabled={blocked}
                        onClick={() =>
                          void write
                            .mutateAsync({
                              action: "team-logo-retry",
                              teamId: team.id,
                            })
                            .catch(denied)
                        }
                      >
                        {leagueState === "fetch" ? "Fetch logo" : "Try again"}
                      </Button>
                    )}
                </div>
              )}
              <div className="logo-tile">
                {team && (hasUpload || showLeague) && (
                  <label className="logo-tile-head">
                    <input
                      type="radio"
                      name="logo"
                      checked={hasUpload && source === "upload"}
                      disabled={blocked || !hasUpload || !team}
                      onChange={() => void choose("upload")}
                    />
                    Uploaded
                  </label>
                )}
                {emojiEdited && !hasUpload && activeLogo ? (
                  <TeamLogo id={activeLogo.id} />
                ) : (
                  hasUpload && (
                    <TeamLogo
                      id={source === "upload" ? shown : undefined}
                      size={48}
                      src={tileImage("upload")}
                    />
                  )
                )}
                <span className="actions">
                  <label className="button button--secondary upload-control">
                    <Upload size={17} aria-hidden />
                    {hasUpload ? "Replace" : "Upload logo"}
                    <input
                      className="sr-only"
                      type="file"
                      accept="image/png,image/jpeg,image/gif"
                      disabled={blocked}
                      onChange={(e) => {
                        void upload(e.target.files?.[0]);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  {hasUpload && team && (
                    <IconButton
                      label="Remove logo"
                      variant="quiet"
                      disabled={blocked}
                      onClick={(e) => {
                        e.preventDefault();
                        write.reset();
                        setRemoving(true);
                      }}
                    >
                      <Trash2 size={18} />
                    </IconButton>
                  )}
                </span>
              </div>
            </div>
            {uploading && <InFlight>Uploading</InFlight>}
            {fileError && (
              <p className="field-error" role="alert">
                {fileError}
              </p>
            )}
          </fieldset>
        ) : (
          <div className="field">
            <span className="field-label">Logo</span>
            <div className="logo-row">
              <TeamLogo id={activeLogo?.id} />
              <label className="button button--secondary upload-control">
                <input
                  className="sr-only"
                  type="file"
                  accept="image/png,image/jpeg,image/gif"
                  disabled={blocked}
                  onChange={(e) => {
                    void upload(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
                {activeLogo ? "Replace logo" : "Upload logo"}
              </label>
            </div>
            {uploading && <InFlight>Uploading</InFlight>}
            {fileError && (
              <p className="field-error" role="alert">
                {fileError}
              </p>
            )}
          </div>
        )}
        <div className="form-grid">
          {(!tiles || !hasUpload || emojiEdited) && (
            <SelectField
              label="Emoji"
              options={(activeLogo &&
              !data.emojis.some((emoji) => emoji.id === activeLogo.id)
                ? [...data.emojis, activeLogo]
                : data.emojis
              ).map(({ id, name }) => ({ value: id, label: name }))}
              value={activeLogo?.id ?? ""}
              empty="None"
              disabled={blocked}
              onValueChange={(value) => void changeLogo(value)}
            />
          )}
          <Field label="Color" suffix={color}>
            <input
              type="color"
              data-tour={team ? undefined : "office-team-color"}
              disabled={busy}
              value={color}
              onChange={(e) => setColor(e.target.value)}
            />
          </Field>
        </div>
        <JerseyEditor
          value={jerseys}
          change={setJerseys}
          labelColor={color}
          disabled={blocked}
        />
        {write.error && !deleting && !removing && !stale && (
          <Notice tone="error">{write.error.message}</Notice>
        )}
      </Form>
      {removing && team && (
        <ConfirmDialog
          title="Remove uploaded logo?"
          tone="danger"
          confirm="Remove"
          busy={write.isPending}
          error={write.error}
          onClose={() => {
            write.reset();
            setRemoving(false);
          }}
          onConfirm={async () => {
            try {
              await write.mutateAsync({
                action: "team-logo-remove",
                teamId: team.id,
              });
              setRemoving(false);
            } catch (error) {
              denied(error);
            }
          }}
        >
          <p>{team.name}</p>
          <div className="logo-swap">
            <TeamLogo
              id={stored?.emojiId}
              size={48}
              src={tileImage("upload")}
            />
            <ArrowRight size={18} aria-hidden />
            {hasLeague ? (
              <TeamLogo
                id={source === "league" ? stored?.emojiId : undefined}
                size={48}
                src={tileImage("league")}
              />
            ) : (
              <span>No logo</span>
            )}
          </div>
        </ConfirmDialog>
      )}
      {deleting && team && (
        <ConfirmDialog
          title={`Delete ${current?.name ?? team.name}?`}
          tone="danger"
          confirm="Delete team"
          disabled={
            stale ||
            (write.error instanceof ApiError && write.error.status === 400)
          }
          busy={write.isPending}
          error={write.error}
          onClose={() => {
            write.reset();
            setDeleting(false);
          }}
          onConfirm={async () => {
            try {
              await write.mutateAsync({ action: "team-delete", id: team.id });
              onSaved("Team deleted.", true);
            } catch (error) {
              denied(error);
            }
          }}
        >
          {stale && (
            <Notice tone="warning">
              {removed ? TEAM_EDIT_REMOVED : TEAM_EDIT_CHANGED}
            </Notice>
          )}
          <p>
            This deletes the team’s games. Player profiles keep the team name.
          </p>
          {write.error && moduleOn(scope, "team") && (
            <Link
              className="button button--secondary"
              to="/games"
              search={scopedSearch(search, guild, { team: team.id })}
            >
              View games
            </Link>
          )}
        </ConfirmDialog>
      )}
    </Modal>
  );
}
