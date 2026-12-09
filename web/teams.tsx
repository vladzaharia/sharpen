import { useQuery } from "@tanstack/react-query";
import { Plus, Shield } from "lucide-react";
import { type FormEvent, useState } from "react";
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
  Button,
  Empty,
  Field,
  formData,
  Modal,
  Notice,
  Options,
  PageHeading,
  Panel,
} from "./ui";
import { useWrite } from "./use-write";
import { useWorkspace } from "./workspace";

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
      {(data) => <TeamList data={data} />}
    </QueryContent>
  );
}

function TeamList({ data }: { data: Teams }) {
  const [selected, setSelected] = useState<Team | "new">();
  const [notice, setNotice] = useState("");
  return (
    <>
      <PageHeading title="Teams">
        <Button variant="primary" onClick={() => setSelected("new")}>
          <Plus size={17} aria-hidden /> Add team
        </Button>
      </PageHeading>
      {notice && <Notice tone="success">{notice}</Notice>}
      {data.teams.length === 0 && <Empty>No teams.</Empty>}
      <div className="panel-grid">
        {data.teams.map((team) => (
          <Panel key={team.id}>
            <div className="record">
              <TeamLogo id={team.logo_emoji_id} />
              <div className="record-label">
                <strong>{team.name}</strong>
                <span>
                  {data.roles.find((role) => role.id === team.role_id)?.name ||
                    "No Discord role"}
                </span>
              </div>
              <Button onClick={() => setSelected(team)}>Edit team</Button>
            </div>
          </Panel>
        ))}
      </div>
      {selected && (
        <TeamEditor
          team={selected === "new" ? undefined : selected}
          data={data}
          onClose={() => setSelected(undefined)}
          onSaved={(message) => {
            setNotice(message);
            setSelected(undefined);
          }}
        />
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
  const [uploaded, setUploaded] = useState(false);
  const [fileError, setFileError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const write = useWrite(guild, data.csrf, true);
  const busy = uploading || write.isPending;

  async function changeLogo(value: string) {
    const emoji = data.emojis.find((item) => item.id === value);
    setLogo(emoji);
    setUploaded(false);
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
    setUploaded(false);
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
      setUploaded(true);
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
        roleId: values.get("roleId"),
        logoEmojiId: logo?.id,
        logoEmojiName: logo?.name,
        labelColor: color,
      });
      onSaved("Team saved.");
    } catch {}
  }
  return (
    <Modal
      title={team ? "Edit team" : "Add team"}
      onClose={onClose}
      busy={busy}
    >
      <form className="stack" onSubmit={(e) => void save(e)}>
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
              defaultValue={team?.role_id ?? ""}
            />
          </Field>
        </div>
        <div className="logo-editor stack">
          <div className="actions">
            <TeamLogo id={logo?.id} />
            <strong>Team logo</strong>
          </div>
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
          {fileError && <Notice tone="error">{fileError}</Notice>}
          {uploaded && <Notice tone="success">Logo uploaded.</Notice>}
          <details>
            <summary>Choose a Discord emoji</summary>
            <Options
              aria-label="Logo emoji"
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
          </details>
        </div>
        <Field label="Label color">
          <input
            type="color"
            value={color}
            onChange={(e) => setColor(e.target.value)}
          />
        </Field>
        {write.error && <Notice tone="error">{write.error.message}</Notice>}
        <div className="actions spread">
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
          <Button variant="primary" type="submit" disabled={busy}>
            Save team
          </Button>
        </div>
      </form>
      {deleting && team && (
        <Modal
          title={`Delete ${team.name}?`}
          onClose={() => setDeleting(false)}
          busy={write.isPending}
        >
          {write.error && <Notice tone="error">{write.error.message}</Notice>}
          <Button
            variant="danger"
            disabled={write.isPending}
            onClick={async () => {
              try {
                await write.mutateAsync({ action: "team-delete", id: team.id });
                onSaved("Team deleted.");
              } catch {}
            }}
          >
            Delete team
          </Button>
        </Modal>
      )}
    </Modal>
  );
}
