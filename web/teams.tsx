import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { Check, CheckCheck, Plus, Shield, X } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import type { Team } from "../src/profiles";
import {
  type Choice,
  endpoint,
  get,
  post,
  request,
  type Teams,
  workspaceKey,
} from "./client";
import { QueryContent } from "./dashboard";
import {
  AcceptDialog,
  ChannelDialog,
  channelName,
  RolesDialog,
  reasons,
  roleGone,
  roleName,
  type Suggestion,
  type Link as TeamLink,
  teamProblem,
  useLinkAction,
} from "./team-links";
import {
  Badge,
  Button,
  ConfirmDialog,
  Empty,
  Field,
  Form,
  formData,
  IconButton,
  Modal,
  Notice,
  Options,
  PageHeading,
  Panel,
  Table,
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

export function TeamLogo({
  id,
  size = 47,
}: {
  id?: string | null;
  size?: number;
}) {
  const [failed, setFailed] = useState<string>();
  return id && id !== failed ? (
    <img
      className="team-logo"
      src={`/team-logos/${id}.png`}
      width={size}
      height={size}
      alt=""
      onError={() => setFailed(id)}
    />
  ) : (
    <span className="logo-placeholder" aria-hidden>
      <Shield size={Math.min(20, size)} />
    </span>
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
  | { kind: "roles" | "channel"; team: Team }
  | { kind: "accept" };

function Chips({
  data,
  team,
  link,
}: {
  data: Teams;
  team: Team;
  link: TeamLink;
}) {
  return (
    <>
      {link.roles.map((role) =>
        roleGone(data, role) ? (
          <span className="link-cell" key={role.id}>
            <span className="link-chip link-chip--deleted">
              @{roleName(data, role.id) ?? "Role"}
            </span>
            <Badge tone="warning">Deleted</Badge>
          </span>
        ) : (
          <span className="link-chip" key={role.id}>
            @{roleName(data, role.id) ?? team.name}
          </span>
        ),
      )}
    </>
  );
}

function SuggestionCell({
  data,
  suggestion,
  text,
}: {
  data: Teams;
  suggestion: Suggestion;
  text: string;
}) {
  const { act, busy } = useLinkAction(data);
  const key = {
    kind: suggestion.kind,
    teamId: suggestion.teamId,
    targetRef: suggestion.targetRef,
  };
  return (
    <span className="link-suggestion">
      <span className="link-chip link-chip--suggested">{text}</span>
      <span className="note">{reasons(suggestion.evidence)}</span>
      <span className="link-suggestion-actions">
        <IconButton
          label={`Accept ${text}`}
          variant="quiet"
          disabled={busy || !data.manager}
          onClick={() =>
            void act(
              {
                action: "team-suggestions-accept",
                items: [key],
                strongOnly: false,
              },
              "Link saved.",
            )
          }
        >
          <Check size={17} aria-hidden />
        </IconButton>
        <IconButton
          label={`Dismiss ${text}`}
          variant="quiet"
          disabled={busy || !data.manager}
          onClick={() =>
            void act({ action: "team-suggestion-dismiss", ...key })
          }
        >
          <X size={17} aria-hidden />
        </IconButton>
      </span>
    </span>
  );
}

/** A table cell that opens a link dialog for managers and reads as plain content otherwise. */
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
  const [dialog, setDialog] = useState<Dialog>();
  const { act, busy } = useLinkAction(data);
  const search = useSearch({ strict: false });
  const { guild } = useWorkspace();
  const linkOf = (team: Team) =>
    data.links.find((link) => link.id === team.id) ?? {
      id: team.id,
      channelId: null,
      channelConflict: null,
      roles: [],
      stamp: "",
      posts: 0,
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
  const close = () => setDialog(undefined);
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
        {strong.length > 0 && (
          <Button
            className="heading-action"
            onClick={() => setDialog({ kind: "accept" })}
          >
            <CheckCheck size={17} aria-hidden />{" "}
            <span>Accept suggestions ({strong.length})</span>
          </Button>
        )}
        <Button
          className="heading-action"
          variant="primary"
          aria-label="Add team"
          onClick={() => setDialog({ kind: "edit" })}
        >
          <Plus size={17} aria-hidden /> <span>Add team</span>
        </Button>
      </PageHeading>
      {data.setup && data.manager && (
        <Panel title="Setup">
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
            <div className="record">
              <div className="record-label">
                <strong>Teams</strong>
                <span>
                  {withRole} of {data.teams.length} with a role
                </span>
              </div>
              <Button
                disabled={data.teams.length === 0}
                onClick={() =>
                  document
                    .getElementById("teams-table")
                    ?.scrollIntoView({ block: "start" })
                }
              >
                Review
              </Button>
            </div>
          </div>
        </Panel>
      )}
      {data.teams.length === 0 && (
        <Empty
          action={
            <Button onClick={() => setDialog({ kind: "edit" })}>
              Add team
            </Button>
          }
        >
          No teams.
        </Empty>
      )}
      {data.teams.length > 0 && (
        <Panel className="teams-panel">
          <div id="teams-table">
            <Table
              label="Teams"
              wide
              headers={["Team", "Roles", "Channel", "Problem"]}
              rows={data.teams.map((team) => {
                const link = linkOf(team);
                const problem = teamProblem(data, link);
                const roleSuggestion = data.suggestions.find(
                  (item) =>
                    item.kind === "team-role" &&
                    item.teamId === team.id &&
                    roleName(data, item.targetRef) &&
                    !taken(item),
                );
                const channelSuggestion = data.suggestions.find(
                  (item) =>
                    item.kind === "team-channel" &&
                    item.teamId === team.id &&
                    channelName(data, item.targetRef) &&
                    !taken(item),
                );
                const channel = link.channelId
                  ? channelName(data, link.channelId)
                  : undefined;
                return {
                  key: team.id,
                  cells: [
                    <button
                      type="button"
                      className="link-value"
                      key="team"
                      aria-label={`Edit ${team.name}`}
                      onClick={() => setDialog({ kind: "edit", team })}
                    >
                      <TeamLogo id={team.logo_emoji_id} size={32} />
                      {team.name}
                    </button>,
                    link.roles.length === 0 && roleSuggestion ? (
                      <SuggestionCell
                        key="roles"
                        data={data}
                        suggestion={roleSuggestion}
                        text={`@${roleName(data, roleSuggestion.targetRef)}`}
                      />
                    ) : (
                      <LinkCell
                        key="roles"
                        manager={data.manager}
                        label={`Roles of ${team.name}`}
                        onOpen={() => setDialog({ kind: "roles", team })}
                      >
                        {link.roles.length ? (
                          <Chips data={data} team={team} link={link} />
                        ) : (
                          <span className="link-empty">
                            {data.manager ? "Link" : "None"}
                          </span>
                        )}
                      </LinkCell>
                    ),
                    !link.channelId && channelSuggestion ? (
                      <SuggestionCell
                        key="channel"
                        data={data}
                        suggestion={channelSuggestion}
                        text={`#${channelName(data, channelSuggestion.targetRef)}`}
                      />
                    ) : (
                      <LinkCell
                        key="channel"
                        manager={data.manager}
                        label={`Channel of ${team.name}`}
                        onOpen={() => setDialog({ kind: "channel", team })}
                      >
                        {link.channelId ? (
                          channel || !data.channels ? (
                            <span>{channel ? `#${channel}` : "Channel"}</span>
                          ) : (
                            <span className="link-chip link-chip--deleted">
                              Channel
                            </span>
                          )
                        ) : (
                          <span className="link-empty">
                            {data.manager ? "Link" : "None"}
                          </span>
                        )}
                      </LinkCell>
                    ),
                    problem ? (
                      <span className="problem-cell" key="problem">
                        <Badge
                          tone={problem === "Can't post" ? "error" : "warning"}
                        >
                          {problem}
                        </Badge>
                        {problem === "Can't post" && data.manager && (
                          <Button
                            disabled={busy}
                            onClick={() =>
                              void act({
                                action: "team-link-check",
                                teamId: team.id,
                              })
                            }
                          >
                            Check again
                          </Button>
                        )}
                      </span>
                    ) : null,
                  ],
                };
              })}
            />
          </div>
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
          onClose={close}
        />
      )}
      {dialog?.kind === "channel" && (
        <ChannelDialog
          data={data}
          team={dialog.team}
          link={linkOf(dialog.team)}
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
  const [name, setName] = useState(team?.name ?? "");
  const [logo, setLogo] = useState<Choice | undefined>(
    team?.logo_emoji_id
      ? { id: team.logo_emoji_id, name: team.logo_emoji_name ?? "team" }
      : undefined,
  );
  const [color, setColor] = useState(team?.label_color ?? "#c3e8de");
  const [uploading, setUploading] = useState(false);
  const [fileError, setFileError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const write = useWrite(guild, data.csrf, true);
  const busy = uploading || write.isPending;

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
      const { emoji } = await post<{ emoji: Choice }>(
        "/api/team-logo",
        guild,
        data.csrf,
        { image: await imageData(file), teamName: name },
      );
      setLogo(emoji);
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
    const values = formData(event);
    try {
      await write.mutateAsync({
        action: "team-save",
        id: team?.id,
        name,
        roleId: values.get("roleId") || null,
        logoEmojiId: logo?.id,
        logoEmojiName: logo?.name,
        labelColor: color,
      });
      onSaved("Team saved.");
    } catch {}
  }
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
            disabled={busy}
          >
            Save team
          </Button>
        </>
      }
    >
      <Form id="team-form" className="stack" onSubmit={(e) => void save(e)}>
        <div className="form-grid">
          <Field label="Name">
            <input
              name="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
              required
            />
          </Field>
          <Field label="Discord role">
            <Options
              name="roleId"
              options={data.roles}
              empty="None"
              defaultValue={team?.role_ids[0] ?? ""}
            />
          </Field>
        </div>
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
              {uploading ? "Uploading…" : logo ? "Replace logo" : "Upload logo"}
            </label>
          </div>
          {fileError && <p className="field-error">{fileError}</p>}
        </div>
        <div className="form-grid">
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
