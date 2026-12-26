import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import {
  Button,
  ConfirmDialog,
  SelectField,
} from "../../../../packages/ui/src";
import type { SetupView } from "../../../../src/core/onboarding";
import { serversQuery } from "../../../client";
import type { PageData } from "../../../settings/data";
import { useWrite } from "../../../use-write";
import { useWorkspace } from "../../../workspace";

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
          title={`Remove ${removing.name}?`}
          tone="danger"
          confirm="Remove server"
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
          <p>It moves to its own equipment.</p>
        </ConfirmDialog>
      )}
    </>
  );
}
