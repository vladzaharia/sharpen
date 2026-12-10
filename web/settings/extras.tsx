import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { type Choice, serversQuery } from "../client";
import { fetchLeague } from "../team/league";
import {
  Badge,
  Button,
  ConfirmDialog,
  Field,
  Form,
  formData,
  Modal,
  Notice,
  Options,
  SelectField,
  StatusBadge,
  toast,
} from "../ui";
import { useWrite } from "../use-write";
import { useWorkspace } from "../workspace";
import type { PageData } from "./data";

type Manager = Extract<PageData, { scope: "manager" }>;

/** The channel a service panel is posted to, and the panels already posted. */
export function ServicePanel({
  data,
  channels,
  channelId,
  part,
}: {
  data: PageData;
  channels: Choice[];
  channelId: string;
  /** The Post button goes in the panel's heading, the posted panels below its fields. */
  part: "button" | "list";
}) {
  const { guild } = useWorkspace();
  const panel = useWrite(guild, data.csrf);
  const [posting, setPosting] = useState(false);
  const name = (id: string) => channels.find((c) => c.id === id)?.name ?? id;
  return (
    <>
      {part === "button" && (
        <Button
          onClick={() => {
            panel.reset();
            setPosting(true);
          }}
        >
          Post service panel
        </Button>
      )}
      {part === "button" && posting && (
        <Modal
          title="Post service panel"
          onClose={() => setPosting(false)}
          busy={panel.isPending}
          footer={
            <Button
              type="submit"
              form="panel-form"
              variant="primary"
              disabled={panel.isPending}
            >
              Post and pin
            </Button>
          }
        >
          <Form
            id="panel-form"
            className="stack"
            onSubmit={async (event) => {
              const fields = formData(event);
              try {
                await panel.mutateAsync({
                  action: "panel",
                  channelId: fields.get("channelId"),
                });
                setPosting(false);
                toast("Posting service panel.");
              } catch {}
            }}
          >
            <Field label="Channel">
              <Options
                options={channels}
                name="channelId"
                empty="Choose channel"
                defaultValue={channelId}
                required
              />
            </Field>
            {panel.error && <Notice tone="error">{panel.error.message}</Notice>}
          </Form>
        </Modal>
      )}
      {part === "list" && data.panels.length > 0 && (
        <div className="record-list">
          {data.panels.map((post) => (
            <div className="record" key={post.id}>
              <span className="record-label">
                <strong>Service panel · #{name(post.channel_id)}</strong>
                {post.last_error && <span>{post.last_error}</span>}
              </span>
              {post.last_error ? (
                <StatusBadge status="post-failed" />
              ) : !post.message_id ? (
                <Badge>Posting</Badge>
              ) : post.pin === -1 ? (
                <Badge tone="warning">Pin failed</Badge>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

/** Which server's equipment this one uses: its own, or another's it manages. */
export function EquipmentPoolGroup({
  data,
  editable,
}: {
  data: Manager;
  editable: boolean;
}) {
  const { guild } = useWorkspace();
  const servers = useQuery(serversQuery());
  const pool = useWrite(guild, data.csrf);
  const [leave, setLeave] = useState<string>();
  const [chosen, setChosen] = useState<string>();
  const members = data.equipment.members;
  const sources = (servers.data?.servers ?? []).filter(
    (server) => server.id !== guild && server.manager !== false,
  );
  const source = sources.find((server) => members.includes(server.id));
  const current = source?.id ?? (members.length > 1 ? "" : "own");
  const value = chosen ?? current;
  if (data.equipment.exclusive) return null;
  const save = () => {
    if (value === "own" && data.equipment.shared) {
      setLeave(data.equipment.id);
      return;
    }
    pool.mutate(
      { action: "equipment-pool", sourceGuildId: value },
      {
        onSuccess: () => {
          setChosen(undefined);
          toast("Equipment pool saved.");
        },
        onError: (error) => toast(error.message, "error"),
      },
    );
  };
  return (
    <div className="settings-group">
      <header className="panel-heading">
        <h2>Equipment pool</h2>
      </header>
      <Form
        className="stack"
        key={data.equipment.epoch}
        onSubmit={(event) => {
          event.preventDefault();
          if (value && value !== current) save();
        }}
      >
        <div className="form-grid">
          <SelectField
            label="Source"
            name="sourceGuildId"
            value={value}
            onValueChange={setChosen}
            options={[
              { value: "own", label: "Own equipment" },
              ...sources.map((server) => ({
                value: server.id,
                label: server.name,
              })),
            ]}
            empty="Choose equipment"
            required
            disabled={!editable || pool.isPending}
          />
        </div>
        <div className="actions">
          <Button
            type="submit"
            variant="primary"
            disabled={
              !editable || pool.isPending || !value || value === current
            }
          >
            Save
          </Button>
        </div>
      </Form>
      {leave && (
        <ConfirmDialog
          title="Permanently leave shared equipment?"
          tone="danger"
          confirm="Leave permanently"
          busy={pool.isPending}
          error={pool.error}
          onClose={() => setLeave(undefined)}
          onConfirm={() =>
            pool.mutate(
              {
                action: "equipment-pool",
                sourceGuildId: "own",
                confirmLeavePool: leave,
              },
              {
                onSuccess: () => {
                  setLeave(undefined);
                  setChosen(undefined);
                  toast("Sharing permanently disabled.");
                },
              },
            )
          }
        >
          <p>Leaving cannot be undone.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

/** League updates the Worker's own setting holds off, whatever this server chose. */
export function LeagueOffNotice() {
  const { guild } = useWorkspace();
  const query = useQuery(fetchLeague(guild));
  return query.data?.connection.global === "off" ? (
    <Notice tone="warning">League updates are off</Notice>
  ) : null;
}
