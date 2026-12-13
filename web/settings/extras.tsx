import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { SetupView } from "../../src/core/onboarding";
import { type Choice, serversQuery } from "../client";
import { fetchLeague } from "../team/league";
import {
  Button,
  Field,
  Form,
  formData,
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
  const value = chosen ?? current;
  return {
    shown,
    editable,
    sources,
    value,
    choose: setChosen,
    reset: () => setChosen(undefined),
    changed: shown && editable && !!value && value !== current,
    /** Leaving shared equipment cannot be undone, so it is confirmed first. */
    leaving: value === "own" && !!equipment?.shared,
    poolId: equipment?.id,
  };
}
export type EquipmentPool = ReturnType<typeof useEquipmentPool>;

/** Which server's equipment this one uses: its own, or another's it manages. */
export function EquipmentPoolGroup({
  pool,
  heading,
  busy,
}: {
  pool: EquipmentPool;
  heading: boolean;
  busy: boolean;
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
