import { useQuery } from "@tanstack/react-query";
import { AtSign, Hash } from "lucide-react";
import { valueAt, viewableFields } from "../../../../src/core/sections";
import { settingsQuery } from "../../../client";
import { fieldLabel } from "../../../settings/fields";
import { ListRow, RowList } from "../../../ui";
import { useWorkspace } from "../../../workspace";
import { Beside } from "../settings-sections/beside";

/** Beside the final checks and what follows them: the channels and roles this server has set, each with what uses it. */
export function Wired() {
  const { guild } = useWorkspace();
  const { data } = useQuery({ ...settingsQuery(guild), retry: false });
  if (data?.scope !== "manager") return null;
  const channels = new Map<string, string[]>();
  const roles = new Map<string, string[]>();
  for (const { field } of viewableFields(data.access, data)) {
    const used =
      field.kind === "channel"
        ? channels
        : field.kind === "role" || field.kind === "roles"
          ? roles
          : null;
    const label = fieldLabel(field);
    if (!used || !label) continue;
    const value = valueAt(data.settings, field.path ?? field.id);
    for (const id of [value].flat()) {
      if (typeof id !== "string" || !id) continue;
      const labels = used.get(id) ?? [];
      if (!labels.includes(label)) used.set(id, [...labels, label]);
    }
  }
  const list = (
    name: string,
    used: Map<string, string[]>,
    known: { id: string; name: string }[],
    Sign: typeof Hash,
  ) => (
    <RowList label={name} cells={{ lead: true }}>
      {known
        .filter((item) => used.has(item.id))
        .map((item) => (
          <ListRow
            key={item.id}
            item={item.id}
            lead={<Sign aria-hidden size={20} />}
            name={item.name}
            meta={used.get(item.id)?.join(", ")}
          />
        ))}
    </RowList>
  );
  const all = [...data.channels, ...(data.forums ?? [])];
  const posted = all.some((item) => channels.has(item.id));
  const held = (data.roles ?? []).some((item) => roles.has(item.id));
  if (!posted && !held) return null;
  return (
    <Beside
      title={posted ? "Where posts go" : "Roles"}
      body={
        <>
          {posted && list("Channels", channels, all, Hash)}
          {posted && held && <h2>Roles</h2>}
          {held && list("Roles", roles, data.roles ?? [], AtSign)}
        </>
      }
    />
  );
}
