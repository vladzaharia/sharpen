import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useRef, useState } from "react";
import { UNKNOWN_CHANNEL } from "../../src/copy";
import type { SetupView } from "../../src/core/onboarding";
import { fetchLeague } from "../apps/office/league-changes";
import { serversQuery } from "../client";
import {
  Button,
  ConfirmDialog,
  Field,
  Form,
  InFlight,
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

/** The channel a service panel is posted to, and the panels already posted. */
export function ServicePanel({ data }: { data: PageData }) {
  const { guild } = useWorkspace();
  const panel = useWrite(guild, data.csrf);
  const [target, setTarget] = useState<string>();
  const sending = useRef(false);
  const close = () => setTarget(undefined);
  const visible =
    data.scope === "manager" && data.access.manager && data.access.sharpener;
  const channels = data.channels.map((channel) => ({
    ...channel,
    name: `#${channel.name}`,
  }));
  const selected = channels.find((item) => item.id === target);
  const busy = panel.isPending;
  return (
    <>
      {visible && (
        <div className="actions">
          <Button
            disabled={data.paused || !channels.length}
            onClick={() => {
              panel.reset();
              setTarget(data.panelChannelId ?? "");
            }}
          >
            Post service panel
          </Button>
        </div>
      )}
      {visible && target !== undefined && !data.paused && (
        <Modal
          title="Post service panel"
          onClose={close}
          busy={busy}
          footer={
            <>
              <Button onClick={close} disabled={busy}>
                Cancel
              </Button>
              <Button
                type="submit"
                form="panel-form"
                variant="primary"
                disabled={busy || !selected}
              >
                Post and pin
              </Button>
            </>
          }
        >
          <Form
            id="panel-form"
            className="stack"
            onSubmit={async (event) => {
              event.preventDefault();
              if (!selected || sending.current) return;
              sending.current = true;
              try {
                await panel.mutateAsync({
                  action: "panel",
                  channelId: selected.id,
                });
                close();
                toast("Posting service panel.");
              } catch {
              } finally {
                sending.current = false;
              }
            }}
          >
            <Field label="Channel">
              <Options
                options={channels}
                name="channelId"
                empty="Choose channel"
                value={selected?.id ?? ""}
                onChange={(event) => {
                  panel.reset();
                  setTarget(event.target.value);
                }}
                disabled={busy}
                required
              />
            </Field>
            {panel.error && <Notice tone="error">{panel.error.message}</Notice>}
          </Form>
        </Modal>
      )}
      {data.panels.length > 0 && (
        <div className="record-list">
          {data.panels.map((post) => (
            <div className="record" key={post.id}>
              <span className="record-label">
                <strong>
                  Service panel ·{" "}
                  {channels.find((c) => c.id === post.channel_id)?.name ??
                    UNKNOWN_CHANNEL}
                </strong>
                {post.last_error && <span>{post.last_error}</span>}
              </span>
              {post.last_error ? (
                <StatusBadge status="post-failed" />
              ) : !post.message_id ? (
                <InFlight>Posting</InFlight>
              ) : post.pin === -1 ? (
                <StatusBadge status="pin-failed" />
              ) : null}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

/** The equipment pool as the page's Save sees it: the source being chosen and whether it differs from the stored one. */
export function useEquipmentPool(
  data: PageData | { scope: "manager"; equipment: SetupView["equipment"] },
  editable: boolean,
) {
  const { guild } = useWorkspace();
  const servers = useQuery(serversQuery());
  const [chosen, setChosen] = useState<string>();
  const equipment = data.scope === "manager" ? data.equipment : undefined;
  const shown = !!equipment && !equipment.exclusive;
  const members = equipment?.members ?? [];
  const sources = (servers.data?.servers ?? []).filter(
    (server) => server.id !== guild && server.administrator === true,
  );
  const source = sources.find((server) => members.includes(server.id));
  const current = source?.id ?? (members.length > 1 ? "" : "own");
  const value =
    chosen &&
    (chosen === "own" || sources.some((server) => server.id === chosen))
      ? chosen
      : current;
  return {
    shown,
    sourceName: source?.name,
    editable,
    sources,
    value,
    choose: setChosen,
    reset: () => setChosen(undefined),
    changed: shown && editable && !!value && value !== current,
    /** Leaving shared equipment cannot be undone, so it is confirmed first. */
    leaving: value === "own" && !!equipment?.shared,
    poolId: equipment?.id,
    epoch: equipment && "epoch" in equipment ? equipment.epoch : undefined,
  };
}
export type EquipmentPool = ReturnType<typeof useEquipmentPool>;

/** Which server's equipment this one uses: its own, or another's it manages. */
export function EquipmentPoolGroup({
  pool,
  heading,
  busy,
  children,
}: {
  pool: EquipmentPool;
  heading: boolean;
  busy: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="settings-group">
      {heading && (
        <header className="panel-heading">
          <h2>Equipment pool</h2>
        </header>
      )}
      <div className="form-grid">
        <SelectField
          label="Source"
          name="sourceGuildId"
          value={pool.value}
          onValueChange={pool.choose}
          options={[
            { value: "own", label: "Own equipment" },
            ...pool.sources.map((server) => ({
              value: server.id,
              label: server.name,
            })),
          ]}
          empty="Choose equipment"
          required
          disabled={!pool.editable || busy}
        />
      </div>
      {children}
    </div>
  );
}

/** The other servers using this one's equipment, for the server that owns it. */
export function ConnectedServers({
  data,
  disabled,
}: {
  data: PageData;
  disabled: boolean;
}) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, data.csrf);
  const [removing, setRemoving] = useState<{ id: string; name: string }>();
  const connected =
    data.scope === "manager" ? (data.equipment.connected ?? []) : [];
  if (!connected.length) return null;
  const close = () => {
    write.reset();
    setRemoving(undefined);
  };
  return (
    <>
      <h3>Connected servers</h3>
      <div className="record-list">
        {connected.map((server) => (
          <div className="record" key={server.id}>
            <span className="record-label">
              <strong>{server.name}</strong>
            </span>
            <Button disabled={disabled} onClick={() => setRemoving(server)}>
              Remove
            </Button>
          </div>
        ))}
      </div>
      {removing && (
        <ConfirmDialog
          title="Remove server?"
          tone="danger"
          confirm="Remove"
          busy={write.isPending}
          error={write.error}
          onClose={close}
          onConfirm={() =>
            write.mutate(
              { action: "equipment-detach", target: removing.id },
              { onSuccess: close },
            )
          }
        >
          <p>{removing.name} moves to its own equipment.</p>
        </ConfirmDialog>
      )}
    </>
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
