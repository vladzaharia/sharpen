import { useQueryClient } from "@tanstack/react-query";
import { useBlocker } from "@tanstack/react-router";
import { type ReactNode, useId, useRef, useState } from "react";
import { DEFENSE_PAIRS, FORWARD_LINES, MESSAGE_CHOICE } from "../../src/copy";
import type { SectionDescriptor, SectionField } from "../../src/core/sections";
import { mayEdit, sectionOff } from "../../src/core/sections";
import type { GameSettings } from "../../src/team/settings";
import { ApiError, settingsQuery, workspaceKey } from "../client";
import { describe, patchOf, toValues, type Values } from "../team/messages";
import {
  Button,
  ConfirmDialog,
  Failure,
  Form,
  InFlight,
  Notice,
  toast,
} from "../ui";
import { useWrite } from "../use-write";
import { useWorkspace } from "../workspace";
import type { PageData } from "./data";
import { envOf, ownOf } from "./data";
import {
  ConnectedServers,
  EquipmentPoolGroup,
  useEquipmentPool,
} from "./extras";
import {
  draftOf,
  fieldLabel,
  fieldSummary,
  isChanged,
  rendererOf,
  storedValue,
  valueOfDraft,
} from "./fields";
import { Title } from "./navigation";

/** A field a section's store labels itself (`SectionStore.describe`), by the line that carries the label. */
const LABEL_LINES: Record<string, string> = { postHour: "postTimeLabel" };
/** A `choices` field whose store lists its choices in words, by the line that carries them. */
const CHOICE_LINES: Record<string, string> = {
  groups: "groupChoices",
  follow: "followChoices",
};

/** A field whose choices belong to another field's value: it is hidden while that field is changed and not saved. */
const DEPENDS_ON: Record<string, string> = { groups: "area", follow: "area" };

const optionsOf = (own: Record<string, unknown> | undefined, id: string) => {
  const said = own?.[CHOICE_LINES[id] ?? ""];
  return Array.isArray(said)
    ? (said as { value: string; label: string; parent?: string }[])
    : undefined;
};

export type GroupView = {
  title?: string;
  part?: "area" | "rinks" | "schedule" | "destinations" | "restricted";
  fields: readonly SectionField[];
};

type Edit = { draft: unknown; base: unknown };
type Edits = Record<string, Edit>;
const same = (a: unknown, b: unknown) =>
  JSON.stringify(a ?? "") === JSON.stringify(b ?? "");

/** Keep just the message controls this person touched. A refresh may have
 * changed a different setting, including a different part of the lineup. */
function messages(edit: Edit, current: GameSettings) {
  const base = edit.base as GameSettings;
  const before = toValues(base);
  const draft = { ...toValues(current) };
  for (const key of Object.keys(before) as (keyof Values)[]) {
    const value = (edit.draft as Values)[key];
    if (value !== before[key]) draft[key] = value;
  }
  const patch = patchOf(current, draft);
  const changed = (Object.keys(patch) as (keyof GameSettings)[]).find(
    (key) => base[key] !== current[key],
  );
  if (!changed) return { draft };
  const labels = {
    open_days: MESSAGE_CHOICE.openDays,
    ping_role: MESSAGE_CHOICE.pingRole,
    nudge: MESSAGE_CHOICE.nudge,
    gameday: MESSAGE_CHOICE.gameday,
    roster_publish_minutes: MESSAGE_CHOICE.lineup,
    max_lines: FORWARD_LINES,
    max_pairs: DEFENSE_PAIRS,
    min_dressed: MESSAGE_CHOICE.minimum,
  };
  const key = (
    changed === "nudge_minutes" ? "nudge" : changed
  ) as keyof typeof describe;
  const summary = describe[key];
  return {
    draft,
    conflict: {
      label: labels[key],
      saved: summary(current),
      mine: summary({ ...current, ...patch }),
    },
  };
}

export function SettingsForm({
  data,
  section,
  title,
  groups,
  withPool,
  before,
}: {
  data: PageData;
  section: SectionDescriptor;
  title: string;
  groups: readonly GroupView[];
  withPool: boolean;
  before?: ReactNode;
}) {
  const { guild } = useWorkspace();
  const formId = useId();
  const queryClient = useQueryClient();
  const write = useWrite(guild, data.csrf, "settings");
  const poolWrite = useWrite(guild, data.csrf);
  const pool = useEquipmentPool(
    data,
    withPool && data.access.administrator && !data.paused,
  );
  const env = envOf(data);
  const own = ownOf(data);
  const [edits, setEdits] = useState<Edits>({});
  const [leaving, setLeaving] = useState<string>();
  const [moving, setMoving] = useState<string>();
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const edited = () => {
    write.reset();
    poolWrite.reset();
  };
  const change = (id: string, edit?: Edit) => {
    edited();
    setEdits((prev) => {
      const copy = { ...prev };
      if (edit) copy[id] = edit;
      else delete copy[id];
      return copy;
    });
  };
  const rows = groups
    .map((group) => ({
      ...group,
      rows: group.fields.flatMap((field) => {
        const renderer = rendererOf(field);
        const source = own[section.id];
        const said = source?.[LABEL_LINES[field.id] ?? ""];
        const label =
          field.id === "timeZone" && section.id === "time"
            ? "Club time"
            : field.id === "fetchScope"
              ? "League updates"
              : typeof said === "string"
                ? said
                : fieldLabel(field);
        if (!renderer || !label || (field.kind === "messages" && !env.messages))
          return [];
        const options = optionsOf(source, field.id);
        if (CHOICE_LINES[field.id] && !options?.length) return [];
        const parent = DEPENDS_ON[field.id];
        if (
          parent &&
          edits[parent] &&
          !same(edits[parent].draft, source?.[parent])
        )
          return [];
        const stored =
          field.kind === "messages"
            ? env.messages
            : storedValue(
                field,
                { settings: data.settings, own },
                section.id,
                renderer,
              );
        const saved = draftOf(stored, renderer, env);
        const editable =
          mayEdit(field.editor, data.access) &&
          !sectionOff(section.owner, data) &&
          !sectionOff(field.module, data);
        const edit = editable ? edits[field.id] : undefined;
        const composite =
          field.kind === "messages" && edit && env.messages
            ? messages(edit, env.messages)
            : undefined;
        const draft = composite?.draft ?? (edit ? edit.draft : saved);
        const altered =
          !!edit && isChanged(field, draft, stored, renderer, env);
        const props = {
          field,
          label,
          draft,
          env,
          options,
          disabled: !editable || busy,
          onChange: (next: unknown) => {
            // A new choice explicitly supersedes an older draft of this same field.
            change(
              field.id,
              isChanged(field, next, stored, renderer, env)
                ? { draft: next, base: stored }
                : undefined,
            );
          },
        };
        const conflict = composite
          ? composite.conflict
          : altered && !same(edit?.base, stored)
            ? {
                label,
                saved: fieldSummary({ ...props, draft: saved }),
                mine: fieldSummary(props),
              }
            : undefined;
        return [
          { field, renderer, stored, altered, props, editable, conflict },
        ];
      }),
    }))
    .filter((group) => group.rows.length);
  const all = rows.flatMap((group) => group.rows);
  const changed = all.filter((row) => row.altered);
  const stale = changed.find((row) => row.conflict);
  const area = changed.find((row) => row.field.id === "area" && row.stored);
  const dirty = !!changed.length || pool.changed;
  const blocked = useBlocker({
    withResolver: true,
    disabled: !dirty || busy,
    enableBeforeUnload: dirty && !busy,
    shouldBlockFn: ({ current, next }) =>
      current.pathname !== next.pathname ||
      current.search.part !== next.search.part ||
      current.search.guild !== next.search.guild,
  });
  const failure = poolWrite.error ?? write.error;
  const refetch = () =>
    queryClient.invalidateQueries({ queryKey: settingsQuery(guild).queryKey });
  const run = async () => {
    if (sending.current || !dirty || stale) return;
    sending.current = true;
    setBusy(true);
    try {
      if (changed.length) {
        await write.mutateAsync({
          action: "settings-section",
          section: section.id,
          values: Object.fromEntries(
            changed.map(({ field, props, renderer }) => [
              field.id,
              valueOfDraft(props.draft, renderer, env),
            ]),
          ),
          base: Object.fromEntries(
            changed.map((row) => [row.field.id, row.stored ?? ""]),
          ),
        });
        await refetch();
        setEdits({});
      }
      if (pool.changed) {
        // A section save refetches the grant and pool. Never append a
        // second write if either changed while the first was saving.
        const read = queryClient.getQueryState<PageData>(
          settingsQuery(guild).queryKey,
        );
        if (
          read?.status !== "success" ||
          read.data?.scope !== "manager" ||
          !read.data.access.administrator ||
          read.data.paused ||
          read.data.equipment.exclusive ||
          read.data.equipment.id !== pool.poolId ||
          read.data.equipment.epoch !== pool.epoch
        ) {
          pool.reset();
          toast("Equipment sharing changed. Check the source.", "error");
          return;
        }
        await poolWrite.mutateAsync(
          pool.leaving
            ? {
                action: "equipment-pool",
                sourceGuildId: "own",
                confirmLeavePool: pool.poolId,
              }
            : { action: "equipment-pool", sourceGuildId: pool.value },
        );
        await refetch();
        pool.reset();
      }
      toast(`${title} saved.`);
    } catch (error) {
      if (
        error instanceof ApiError &&
        (error.status === 401 || error.status === 403)
      ) {
        await queryClient.invalidateQueries({ queryKey: workspaceKey(guild) });
      } else await refetch();
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  if (!rows.length) return <Title title={title} />;
  return (
    <>
      <Title title={title}>
        {(all.some((row) => row.editable) || pool.editable) && (
          <Button
            variant="primary"
            type="submit"
            form={formId}
            aria-busy={busy}
            aria-label="Save"
            disabled={!dirty || busy || !!stale}
          >
            {busy && (
              <InFlight>
                <span className="sr-only">Saving</span>
              </InFlight>
            )}
            Save
          </Button>
        )}
      </Title>
      {before}
      {!busy && stale?.conflict ? (
        <div className="settings-conflict">
          <Notice tone="error">
            {stale.conflict.label} changed while you were editing.
          </Notice>
          <p>Saved · {stale.conflict.saved}</p>
          <p>Your choice · {stale.conflict.mine}</p>
          <div className="actions">
            <Button onClick={() => change(stale.field.id)}>Use saved</Button>
            <Button
              onClick={() =>
                change(stale.field.id, {
                  draft: stale.props.draft,
                  base: stale.stored,
                })
              }
            >
              Keep mine
            </Button>
          </div>
        </div>
      ) : (
        failure && <Failure error={failure} />
      )}
      <Form
        id={formId}
        className="settings-groups"
        data-tour-silent={dirty || busy ? "" : undefined}
        onSubmit={(event) => {
          event.preventDefault();
          if (busy || !dirty || stale) return;
          if (area) setMoving(String(area.props.draft));
          else if (pool.changed && pool.leaving) setLeaving(pool.poolId);
          else void run();
        }}
      >
        {rows.map((group) => {
          const slots = group.rows.every((row) => row.field.slot);
          const fields = slots
            ? "setting-list"
            : section.id === "time"
              ? "form-grid settings-time"
              : group.part === "schedule"
                ? "form-grid settings-schedule"
                : "form-grid";
          return (
            <section
              key={group.rows[0]?.field.id}
              className="settings-group"
              data-tour={
                group.part === "area"
                  ? "office-ice-area"
                  : group.part === "rinks"
                    ? "office-ice-follow"
                    : group.part === "schedule"
                      ? "office-ice-schedule"
                      : group.part === "destinations"
                        ? "office-ice-destinations"
                        : group.part === "restricted"
                          ? "office-access-limited"
                          : undefined
              }
              data-tour-control={
                group.part === "rinks"
                  ? "legend"
                  : group.part === "destinations"
                    ? ".setting-value"
                    : group.part === "area" || group.part === "schedule"
                      ? '[role="combobox"]'
                      : undefined
              }
            >
              {group.title && <h2>{group.title}</h2>}
              <div className={fields}>
                {group.rows.map(({ field, renderer, props }) => (
                  <div
                    key={field.id}
                    className={renderer.wide ? "settings-wide" : undefined}
                  >
                    <renderer.Control {...props} />
                  </div>
                ))}
              </div>
            </section>
          );
        })}
        {withPool && pool.shown && (
          <EquipmentPoolGroup
            pool={{
              ...pool,
              choose: (next) => {
                edited();
                pool.choose(next);
              },
            }}
            heading
            busy={busy}
          >
            <ConnectedServers
              data={data}
              disabled={!data.access.administrator || data.paused || busy}
            />
          </EquipmentPoolGroup>
        )}
      </Form>
      {blocked.status === "blocked" && (
        <ConfirmDialog
          title="Discard changes?"
          tone="danger"
          confirm="Discard"
          onClose={blocked.reset}
          onConfirm={blocked.proceed}
        />
      )}
      {area && !stale && moving === area.props.draft && (
        <ConfirmDialog
          title={moving ? "Change area?" : "Clear area?"}
          tone="danger"
          confirm={moving ? "Change area" : "Clear area"}
          onClose={() => setMoving(undefined)}
          onConfirm={() => {
            setMoving(undefined);
            void run();
          }}
        >
          <p>Rink choices and additional groups will reset.</p>
        </ConfirmDialog>
      )}
      {leaving &&
        !stale &&
        leaving === pool.poolId &&
        pool.changed &&
        pool.leaving && (
          <ConfirmDialog
            title="Permanently leave shared equipment?"
            tone="danger"
            confirm="Leave permanently"
            busy={busy}
            onClose={() => setLeaving(undefined)}
            onConfirm={() => {
              setLeaving(undefined);
              void run();
            }}
          >
            {pool.sourceName && <p>Current · {pool.sourceName}</p>}
            <p>New · Own equipment</p>
            <p>Leaving cannot be undone.</p>
          </ConfirmDialog>
        )}
    </>
  );
}
