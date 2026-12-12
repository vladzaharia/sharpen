import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { ArrowRight, ImagePlus, Plus, Trash2, Upload } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { CANT_ADD, NO_THREAD, SLOT_COPY } from "../src/copy";
import { APP_NAMES } from "../src/core/app-names";
import type { Team } from "../src/profiles";
import { Crest } from "./brand";
import {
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
import { QueryContent } from "./dashboard";
import { ListRow, PageActions, RowList } from "./list";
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
  type Link as TeamLink,
  teamBadges,
  useLinkAction,
} from "./team-links";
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
  Options,
  PageHeading,
  Panel,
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
  size = 47,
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

export function TeamsPage() {
  const { guild } = useWorkspace();
  const teams = useQuery({
    queryKey: [...workspaceKey(guild), "teams"],
    queryFn: ({ signal }) => get<Teams>("/api/teams", { guild, signal }),
  });
  return (
    <QueryContent query={teams}>
      {(data) => <TeamList data={data} retry={() => void teams.refetch()} />}
    </QueryContent>
  );
}

type Dialog =
  | { kind: "edit"; team?: Team }
  | { kind: "roles" | "channel"; team: Team; preselect?: string }
  | { kind: "accept" };

function Chips({ data, link }: { data: Teams; link: TeamLink }) {
  return (
    <>
      {link.roles.map((role) =>
        roleGone(data, role) ? (
          <span className="link-chip link-chip--deleted" key={role.id}>
            Deleted role
          </span>
        ) : (
          <span className="link-chip" key={role.id}>
            @{roleName(data, role.id)}
          </span>
        ),
      )}
    </>
  );
}

function SuggestionChip({
  text,
  label,
  onOpen,
}: {
  text: string;
  label: string;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      className="link-value link-chip link-chip--suggested"
      aria-label={label}
      onClick={onOpen}
    >
      {text}
    </button>
  );
}

/** A cell that opens a link dialog for managers and reads as plain content otherwise. */
function LinkCell({
  manager,
  label,
  onOpen,
  children,
}: {
  manager: boolean;
  label: string;
  onOpen: () => void;
  children: ReactNode;
}) {
  return manager ? (
    <button
      type="button"
      className="link-value"
      aria-label={label}
      onClick={onOpen}
    >
      {children}
    </button>
  ) : (
    <span className="link-cell">{children}</span>
  );
}

function TeamList({ data, retry }: { data: Teams; retry: () => void }) {
  const [localDialog, setDialog] = useState<Dialog>();
  const { act, busy } = useLinkAction(data);
  const search = useSearch({ strict: false });
  const { guild } = useWorkspace();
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
  const linkOf = (team: Team) =>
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
            ? roleName(data, item.targetRef)
            : channelName(data, item.targetRef)),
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
  const withRole = data.teams.filter((team) => team.role_ids.length > 0).length;
  const rank = (id: string) => {
    const name = roleName(data, id);
    return name ? [`@${name}`] : [];
  };
  const ranks = [
    ...rank(data.setup?.captainRoleId ?? ""),
    ...rank(data.setup?.alternateRoleId ?? ""),
  ];
  return (
    <>
      <PageHeading title="Teams">
        <PageActions
          primary={
            <Button
              className="heading-action"
              variant="primary"
              data-tour="teams-add"
              onClick={() => setDialog({ kind: "edit" })}
            >
              <Plus size={17} aria-hidden /> <span>Add team</span>
            </Button>
          }
        >
          {strong.length > 0 && (
            <RowMenuItem onClick={() => setDialog({ kind: "accept" })}>
              Accept all ({strong.length})
            </RowMenuItem>
          )}
        </PageActions>
      </PageHeading>
      {data.setup && data.manager && (
        <Panel title="Setup" data-tour="teams-setup">
          <div className="record-list">
            <div className="record">
              <div className="record-label">
                <strong>Roles</strong>
                <span>{ranks.length ? ranks.join(" ") : "None"}</span>
              </div>
              <Link
                className="button"
                to="/settings"
                search={scopedSearch(search, guild)}
              >
                {ranks.length ? "Change" : "Map roles"}
              </Link>
            </div>
            {data.teams.length > 0 && (
              <div className="record">
                <div className="record-label">
                  <strong>Teams</strong>
                  <span>
                    {withRole} of {data.teams.length} with a role
                  </span>
                </div>
              </div>
            )}
          </div>
        </Panel>
      )}
      {data.teams.length === 0 && <Empty>No teams.</Empty>}
      {!data.channels && data.teams.length > 0 && (
        <Failure error={new Error("Unable to load channels.")} retry={retry} />
      )}
      {data.teams.length > 0 && (
        <Panel className="teams-panel">
          <RowList
            label="Teams"
            cells={{ lead: true, badge: true, action: true, last: true }}
          >
            {data.teams.map((team) => {
              const link = linkOf(team);
              const badges = teamBadges(data, link);
              const has = (problem: string) =>
                badges.some((badge) => badge.problem === problem);
              const roleSuggestion =
                data.manager && link.roles.length === 0
                  ? data.suggestions.find(
                      (item) =>
                        item.kind === "team-role" &&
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
              // The full line for a hover, since the row shows two lines at most.
              const metaText = [
                link.roles
                  .map((role) =>
                    roleGone(data, role)
                      ? "Deleted role"
                      : `@${roleName(data, role.id)}`,
                  )
                  .join(" "),
                !channelSuggestion && link.channelId && !diverted(link)
                  ? channel
                    ? `#${channel}`
                    : "Deleted channel"
                  : "",
                pending.length > 0
                  ? `Suggested: ${[
                      roleSuggestion &&
                        `@${roleName(data, roleSuggestion.targetRef)}`,
                      channelSuggestion &&
                        `#${channelName(data, channelSuggestion.targetRef)}`,
                    ]
                      .filter(Boolean)
                      .join(" ")}`
                  : "",
                badges[1]?.text ?? "",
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
                        onError: (error) => toast(error.message, "error"),
                      },
                    );
              const canRecheck = recheckLink || recheckThread;
              const openLink = (className?: string) => (
                <Link
                  className={className}
                  to="/teams/$teamId"
                  params={{ teamId: team.id }}
                  search={scopedSearch(search, guild)}
                >
                  Open
                </Link>
              );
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
              const suggestionText = (item: Suggestion) =>
                item.kind === "team-role"
                  ? `@${roleName(data, item.targetRef)}`
                  : `#${channelName(data, item.targetRef)}`;
              const accept = (items: Suggestion[]) =>
                void acceptEach(items, suggestionText);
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
                  className="team-line"
                  name={team.name}
                  open={
                    <button
                      type="button"
                      aria-label={`Edit ${team.name}`}
                      onClick={() => setDialog({ kind: "edit", team })}
                    >
                      {null}
                    </button>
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
                    <span className="team-line__meta" title={metaText}>
                      {link.roles.length > 0 && (
                        <LinkCell
                          manager={data.manager}
                          label={`Roles of ${team.name}`}
                          onOpen={() => setDialog({ kind: "roles", team })}
                        >
                          <Chips data={data} link={link} />
                        </LinkCell>
                      )}
                      {!channelSuggestion &&
                        (link.channelId || link.effective) && (
                          <LinkCell
                            manager={data.manager}
                            label={`Channel of ${team.name}`}
                            onOpen={() => setDialog({ kind: "channel", team })}
                          >
                            {link.channelId && !diverted(link) ? (
                              !data.channels ? (
                                <span className="link-empty">Unavailable</span>
                              ) : channel ? (
                                <span>#{channel}</span>
                              ) : (
                                <span className="link-chip link-chip--deleted">
                                  Deleted channel
                                </span>
                              )
                            ) : link.effective ? (
                              <span>
                                {SLOT_COPY[link.effective.via].label}
                                {data.channels &&
                                  channelName(data, link.effective.channelId) &&
                                  ` · #${channelName(data, link.effective.channelId)}`}
                              </span>
                            ) : null}
                          </LinkCell>
                        )}
                      {pending.length > 0 && (
                        <span className="team-line__suggested">
                          <span className="link-empty">Suggested:</span>
                          {roleSuggestion && (
                            <SuggestionChip
                              text={`@${roleName(data, roleSuggestion.targetRef)}`}
                              label={`Roles of ${team.name}`}
                              onOpen={() =>
                                setDialog({
                                  kind: "roles",
                                  team,
                                  preselect: roleSuggestion.targetRef,
                                })
                              }
                            />
                          )}
                          {channelSuggestion && (
                            <SuggestionChip
                              text={`#${channelName(data, channelSuggestion.targetRef)}`}
                              label={`Channel of ${team.name}`}
                              onOpen={() =>
                                setDialog({
                                  kind: "channel",
                                  team,
                                  preselect: channelSuggestion.targetRef,
                                })
                              }
                            />
                          )}
                        </span>
                      )}
                      {badges[1] && <span>{badges[1].text}</span>}
                    </span>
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
                        variant="primary"
                        aria-label={`Accept ${pending
                          .map(suggestionText)
                          .join(" and ")} for ${team.name}`}
                        disabled={busy || accepting}
                        onClick={() => accept(pending)}
                      >
                        Accept
                      </Button>
                    ) : reinstallPrimary ? (
                      reinstallLink("button button--secondary")
                    ) : canRecheck ? (
                      <Button
                        variant="secondary"
                        disabled={busy || threadCheck.isPending}
                        onClick={recheck}
                      >
                        Check again
                      </Button>
                    ) : linkPrimary ? (
                      <Button
                        variant="secondary"
                        onClick={() => setDialog({ kind: linkPrimary, team })}
                      >
                        {linkPrimary === "roles"
                          ? "Link roles"
                          : "Link channel"}
                      </Button>
                    ) : (
                      data.teamModule && openLink("button button--secondary")
                    )
                  }
                  menu={
                    <RowMenu label={`Actions for ${team.name}`}>
                      {data.teamModule &&
                        (pending.length > 0 || canRecheck || linkPrimary) && (
                          <RowMenuItem render={openLink()}>Open</RowMenuItem>
                        )}
                      {pending.length > 1 &&
                        pending.map((item) => (
                          <RowMenuItem
                            key={item.kind}
                            disabled={busy || accepting}
                            onClick={() => accept([item])}
                          >
                            Accept {suggestionText(item)}
                          </RowMenuItem>
                        ))}
                      <RowMenuItem
                        onClick={() => setDialog({ kind: "edit", team })}
                      >
                        Edit team
                      </RowMenuItem>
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
                      {data.manager &&
                        link.roles.length === 0 &&
                        linkPrimary !== "roles" && (
                          <RowMenuItem
                            onClick={() => setDialog({ kind: "roles", team })}
                          >
                            Link roles
                          </RowMenuItem>
                        )}
                      {data.manager &&
                        !link.channelId &&
                        !link.effective &&
                        linkPrimary !== "channel" && (
                          <RowMenuItem
                            onClick={() => setDialog({ kind: "channel", team })}
                          >
                            Link channel
                          </RowMenuItem>
                        )}
                      {canRecheck &&
                        (pending.length > 0 || reinstallPrimary) && (
                          <RowMenuItem
                            disabled={busy || threadCheck.isPending}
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
                  }
                />
              );
            })}
          </RowList>
        </Panel>
      )}
      {dialog?.kind === "edit" && (
        <TeamEditor
          team={dialog.team}
          data={data}
          onClose={close}
          onSaved={(message) => {
            toast(message);
            close();
          }}
        />
      )}
      {dialog?.kind === "roles" && (
        <RolesDialog
          data={data}
          team={dialog.team}
          link={linkOf(dialog.team)}
          preselect={dialog.preselect}
          onClose={close}
        />
      )}
      {dialog?.kind === "channel" && (
        <ChannelDialog
          data={data}
          team={dialog.team}
          link={linkOf(dialog.team)}
          preselect={dialog.preselect}
          onClose={close}
          retry={retry}
        />
      )}
      {dialog?.kind === "accept" && (
        <AcceptDialog data={data} items={strong} onClose={close} />
      )}
    </>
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
  onSaved: (message: string) => void;
}) {
  const { guild } = useWorkspace();
  const queryClient = useQueryClient();
  const directory = team ? null : data.leagueOptions;
  const [picked, setPicked] = useState("");
  const [teamUrl, setTeamUrl] = useState("");
  const manual = !directory || picked === "manual" || !directory.teams.length;
  const [name, setName] = useState(team?.name ?? "");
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
  const [uploading, setUploading] = useState(false);
  const [fileError, setFileError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [adopted, setAdopted] = useState<string>();
  const write = useWrite(guild, data.csrf, true);
  const busy = uploading || write.isPending;
  const tiles = data.teamModule;
  // A saved team's logo is the server's: every tile action commits at once.
  const stored = team ? data.logos[team.id] : undefined;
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
      } catch {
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
  const shown = team && tiles && stored ? stored.emojiId : logo?.id;
  const tileImage = (kind: "upload" | "league") =>
    team && stored && (source !== kind || !shown)
      ? endpoint("/api/logo-image", guild, {
          team: team.id,
          source: kind,
          v: stored[kind],
        }).toString()
      : undefined;
  async function choose(next: "upload" | "league") {
    if (!team || next === source) return;
    setFileError("");
    try {
      await write.mutateAsync({
        action: "team-logo-source",
        teamId: team.id,
        source: next,
      });
    } catch {}
  }

  async function changeLogo(value: string) {
    const emoji = data.emojis.find((item) => item.id === value);
    setLogo(emoji);
    setFileError("");
    if (!emoji) return;
    setUploading(true);
    try {
      const image = await request(
        endpoint("/api/emoji-image", guild, { id: value }),
      );
      const suggestion = await accent(await image.blob());
      if (suggestion) setColor(suggestion);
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
      setAdopted(hash);
      if (team)
        await queryClient.invalidateQueries({ queryKey: workspaceKey(guild) });
      toast("Logo uploaded.");
      const suggestion = await accent(file).catch(() => undefined);
      if (suggestion) setColor(suggestion);
    } catch (error) {
      setFileError(
        error instanceof Error ? error.message : "Unable to upload logo.",
      );
    } finally {
      setUploading(false);
    }
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    formData(event);
    try {
      await write.mutateAsync({
        action: "team-save",
        ...(manual ? (teamUrl ? { teamUrl } : {}) : { leagueTeam: picked }),
        id: team?.id,
        name,
        logoEmojiId: team && tiles && stored ? stored.emojiId : logo?.id,
        logoEmojiName:
          team && tiles && stored ? (stored.emojiName ?? "team") : logo?.name,
        logoImage: adopted && !team ? adopted : undefined,
        labelColor: color,
      });
      onSaved("Team saved.");
    } catch {}
  }
  if (removing && team)
    return (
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
          } catch {}
        }}
      >
        <div className="logo-swap">
          <TeamLogo id={stored?.emojiId} size={48} src={tileImage("upload")} />
          <ArrowRight size={18} aria-hidden />
          <TeamLogo
            id={source === "league" ? stored?.emojiId : undefined}
            size={48}
            src={hasLeague ? tileImage("league") : undefined}
          />
        </div>
      </ConfirmDialog>
    );
  if (deleting && team)
    return (
      <ConfirmDialog
        title={`Delete ${team.name}?`}
        tone="danger"
        confirm="Delete team"
        busy={write.isPending}
        error={write.error}
        onClose={() => {
          write.reset();
          setDeleting(false);
        }}
        onConfirm={async () => {
          try {
            await write.mutateAsync({ action: "team-delete", id: team.id });
            onSaved("Team deleted.");
          } catch {}
        }}
      />
    );
  return (
    <Modal
      title={team ? "Edit team" : "Add team"}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          {team && (
            <Button
              variant="danger"
              onClick={() => {
                write.reset();
                setDeleting(true);
              }}
              disabled={busy}
            >
              Delete team
            </Button>
          )}
          <Button
            variant="primary"
            type="submit"
            form="team-form"
            disabled={busy || (!manual && !picked)}
          >
            Save team
          </Button>
        </>
      }
    >
      <Form id="team-form" className="stack" onSubmit={(e) => void save(e)}>
        <div className="form-grid form-grid--one">
          {directory && directory.teams.length > 0 && (
            <SelectField
              label="Name"
              empty="Choose a team"
              value={picked}
              onValueChange={(key) => {
                setPicked(key);
                setName(directory.teams.find((t) => t.key === key)?.name ?? "");
                setTeamUrl("");
              }}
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
                      disabled={busy || !hasLeague || !team}
                      onChange={() => void choose("league")}
                    />
                    League
                    {leagueState === "pending" && <InFlight>Fetching</InFlight>}
                    {leagueBadge && <StatusBadge status={leagueBadge} />}
                  </label>
                  <TeamLogo
                    id={source === "league" ? shown : undefined}
                    size={64}
                    src={hasLeague ? tileImage("league") : undefined}
                  />
                  {(leagueState === "failed" || leagueState === "fetch") &&
                    team && (
                      <Button
                        disabled={busy}
                        onClick={() =>
                          void write
                            .mutateAsync({
                              action: "team-logo-retry",
                              teamId: team.id,
                            })
                            .catch((error: unknown) =>
                              toast(
                                error instanceof Error
                                  ? error.message
                                  : "Couldn’t do that. Try again.",
                                "error",
                              ),
                            )
                        }
                      >
                        {leagueState === "fetch" ? "Fetch logo" : "Retry"}
                      </Button>
                    )}
                </div>
              )}
              <div className="logo-tile">
                <label className="logo-tile-head">
                  <input
                    type="radio"
                    name="logo"
                    checked={hasUpload && source === "upload"}
                    disabled={busy || !hasUpload || !team}
                    onChange={() => void choose("upload")}
                  />
                  Uploaded
                </label>
                {hasUpload ? (
                  <TeamLogo
                    id={source === "upload" ? shown : undefined}
                    size={64}
                    src={tileImage("upload")}
                  />
                ) : (
                  <span className="logo-drop" aria-hidden>
                    <ImagePlus size={22} />
                  </span>
                )}
                <span className="actions">
                  <span
                    className={`button button--secondary upload-control${busy ? " is-disabled" : ""}`}
                  >
                    <Upload size={17} aria-hidden />
                    {uploading
                      ? "Uploading…"
                      : hasUpload
                        ? "Replace"
                        : "Upload logo"}
                    <input
                      className="sr-only"
                      type="file"
                      accept="image/png,image/jpeg,image/gif"
                      disabled={busy}
                      onChange={(e) => {
                        void upload(e.target.files?.[0]);
                        e.target.value = "";
                      }}
                    />
                  </span>
                  {hasUpload && team && (
                    <IconButton
                      label="Remove logo"
                      variant="quiet"
                      disabled={busy}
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
            {fileError && <p className="field-error">{fileError}</p>}
          </fieldset>
        ) : (
          <div className="field">
            <span className="field-label">Logo</span>
            <div className="logo-row">
              <TeamLogo id={logo?.id} />
              <label className="button button--secondary upload-control">
                <input
                  className="sr-only"
                  type="file"
                  accept="image/png,image/jpeg,image/gif"
                  disabled={busy}
                  onChange={(e) => {
                    void upload(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
                {uploading
                  ? "Uploading…"
                  : logo
                    ? "Replace logo"
                    : "Upload logo"}
              </label>
            </div>
            {fileError && <p className="field-error">{fileError}</p>}
          </div>
        )}
        <div className="form-grid">
          {(!tiles || !hasUpload) && (
            <Field label="Emoji">
              <Options
                options={
                  logo && !data.emojis.some((emoji) => emoji.id === logo.id)
                    ? [...data.emojis, logo]
                    : data.emojis
                }
                value={logo?.id ?? ""}
                empty="None"
                disabled={busy}
                onChange={(e) => void changeLogo(e.target.value)}
              />
            </Field>
          )}
          <Field label="Color" suffix={color}>
            <input
              type="color"
              value={color}
              onChange={(e) => setColor(e.target.value)}
            />
          </Field>
        </div>
        {write.error && <Notice tone="error">{write.error.message}</Notice>}
      </Form>
    </Modal>
  );
}
