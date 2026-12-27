import { useQueryClient } from "@tanstack/react-query";
import { useBlocker, useLocation } from "@tanstack/react-router";
import { Lock } from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { ConfirmDialog, Form, toast } from "../../../packages/ui/src";
import { EDITOR_REFUSED } from "../../../src/copy";
import type { SectionDescriptor } from "../../../src/core/sections";
import { ApiError, settingsQuery, workspaceKey } from "../../client";
import { envOf, type PageData } from "../../settings/data";
import { fieldSummary, valueOfDraft } from "../../settings/fields";
import {
  Changes,
  type Diff,
  Lost,
  outOfDate,
  SaveBar,
} from "../../shell/save-bar";
import saveBar from "../../shell/save-bar.css?url";
import { Styles } from "../../shell/styles";
import { useWrite } from "../../use-write";
import { useWorkspace } from "../../workspace";
import css from "./form.css?url";
import { problemOf, SettingRow, Stale } from "./form-fields";
import { type Edit, type Edits, forget, keep, keptOn } from "./form-kept";
import { type FormRow, type GroupView, rowsOf, same } from "./form-rows";
import { Beside, BesideStyles, type Picture } from "./settings-sections/beside";
import {
  ConnectedServers,
  EquipmentPoolGroup,
  useEquipmentPool,
} from "./settings-sections/equipment";

/** Values of this page that are written another way and saved by the same bar. */
export type FormPart = {
  diffs: Diff[];
  error: Error | null;
  reset: () => void;
  editable: boolean;
  save: () => Promise<void>;
  /** Puts the saved values back; the answer undoes that. */
  discard: () => () => void;
  body: (busy: boolean) => ReactNode;
};

/** What a tour points at within a group, besides the group itself. */
// A short list of answers stands side by side, a long one in a select.
const AREA = '[role="combobox"], .ui-slab';
const TOUR_CONTROL = {
  area: AREA,
  rinks: ".office-extra__rinks",
  schedule: '[role="combobox"]',
  restricted: undefined,
};

/** A list of ticks asks about what was added and taken away, not all of it twice. */
const namedBy = (rows: readonly FormRow[]) => (diff: Diff) => {
  const row = rows.find(({ field }) => field.id === diff.field);
  if (!row || !Array.isArray(row.saved) || !Array.isArray(row.props.draft))
    return diff;
  const without = (from: unknown[], other: unknown[]) =>
    from.filter((item) => !other.some((one) => same(one, item)));
  const gone = without(row.saved, row.props.draft);
  const come = without(row.props.draft, row.saved);
  const words = (draft: unknown[]) =>
    draft.length ? fieldSummary({ ...row.props, draft }) : "";
  return gone.length || come.length
    ? { ...diff, was: words(gone), now: words(come) }
    : diff;
};

export function SettingsForm({
  data,
  section,
  title,
  groups,
  withPool,
  before,
  picture,
  more,
  children,
}: {
  data: PageData;
  section: SectionDescriptor;
  title: string;
  groups: readonly GroupView[];
  withPool: boolean;
  before?: ReactNode;
  /** Drawn from what the form holds now. */
  picture?: (values: Record<string, unknown>) => Picture | undefined;
  more?: FormPart;
  /** What belongs to the section and stands under its rows. */
  children?: ReactNode;
}) {
  const { guild } = useWorkspace();
  const visit = useLocation();
  const formId = useId();
  const queryClient = useQueryClient();
  const refresh = useCallback(
    () => queryClient.invalidateQueries({ queryKey: workspaceKey(guild) }),
    [queryClient, guild],
  );
  const write = useWrite(guild, data.csrf, "settings");
  const poolWrite = useWrite(guild, data.csrf);
  const pool = useEquipmentPool(
    data,
    withPool && data.access.administrator && !data.paused,
  );
  const env = envOf(data);
  const key = `${guild}/${section.id}/${title}`;
  const [earlier] = useState(() => keptOn(visit, key));
  const [edits, setEdits] = useState<Edits>(earlier?.edits ?? {});
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  const [leaving, setLeaving] = useState<string>();
  const [moving, setMoving] = useState<string>();
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const { reset: resetWrite } = write;
  const { reset: resetPool } = poolWrite;
  const edited = useCallback(() => {
    resetWrite();
    resetPool();
  }, [resetWrite, resetPool]);
  const extra = more?.diffs ?? [];
  const change = (id: string, edit?: Edit) => {
    edited();
    setEdits((prev) => {
      const copy = { ...prev };
      if (edit) copy[id] = edit;
      else delete copy[id];
      return copy;
    });
  };
  const rows = rowsOf({ data, section, groups, edits, busy, change });
  const all = rows.flatMap((group) => group.rows);
  const changed = all.filter((row) => row.altered);
  const stale = busy ? undefined : changed.find((row) => row.conflict);
  const area = changed.find((row) => row.field.id === "area" && row.stored);
  const dirty = !!changed.length || pool.changed || !!extra.length;
  const failure = poolWrite.error ?? write.error ?? more?.error;
  const refused = failure instanceof ApiError ? failure.field : undefined;
  const problems = new Map(
    changed.flatMap((row) => {
      const said = problemOf(row.field, row.props.draft);
      return said ? [[row.field.id, said] as const] : [];
    }),
  );
  const diffs = [
    ...changed.flatMap((row) => row.diffs),
    ...extra,
    ...(pool.changed
      ? [
          {
            id: "pool",
            field: "pool",
            label: "Equipment",
            was: pool.sourceName ?? "Own equipment",
            now:
              pool.sources.find(({ id }) => id === pool.value)?.name ??
              "Own equipment",
          },
        ]
      : []),
  ];
  // The same form after new grants: what may no longer be changed is said, not dropped.
  const open = new Set(
    all.filter((row) => row.editable).map((row) => row.field.id),
  );
  const lost = (earlier?.diffs ?? []).filter(
    ({ field }) => field !== "pool" && !open.has(field),
  );
  const had = useRef(false);
  useEffect(() => {
    if (diffs.length) keep(visit, { key, edits, diffs });
    else if (had.current) forget(visit);
    had.current = diffs.length > 0;
  });
  const blocked = useBlocker({
    withResolver: true,
    disabled: !dirty || busy,
    enableBeforeUnload: dirty && !busy,
    shouldBlockFn: ({ current, next }) =>
      current.pathname !== next.pathname ||
      current.search.part !== next.search.part ||
      current.search.guild !== next.search.guild,
  });
  // A change made elsewhere stands at the head of the form, where it is seen.
  const clash = useRef<HTMLDivElement>(null);
  const clashing = !!stale;
  useEffect(() => {
    if (!clashing) return;
    clash.current?.scrollIntoView({ block: "nearest" });
    clash.current?.querySelector("button")?.focus({ preventScroll: true });
  }, [clashing]);
  const focusRow = (id?: string) =>
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>(
          `[data-row="${id}"] :is(input, button.office-form__choose, [role="combobox"], select):enabled`,
        )
        ?.focus(),
    );
  const refetch = () =>
    queryClient.invalidateQueries({ queryKey: settingsQuery(guild).queryKey });
  const run = async () => {
    if (sending.current || !dirty || stale) return;
    sending.current = true;
    setBusy(true);
    const last = changed.at(-1)?.field.id;
    try {
      if (changed.length) {
        // One write for each place the changed fields are kept.
        for (const id of new Set(changed.map((row) => row.section))) {
          const rows = changed.filter((row) => row.section === id);
          await write.mutateAsync({
            action: "settings-section",
            section: id,
            values: Object.fromEntries(
              rows.map(({ field, props, renderer }) => [
                field.id,
                valueOfDraft(props.draft, renderer, env),
              ]),
            ),
            base: Object.fromEntries(
              rows.map((row) => [row.field.id, row.stored ?? ""]),
            ),
          });
        }
        await refetch();
        setEdits({});
      }
      if (extra.length) await more?.save();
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
      setSeen(new Set());
      toast(`${title} saved`);
      focusRow(last);
    } catch (error) {
      const code = error instanceof ApiError ? error.status : 0;
      if (error instanceof ApiError && error.field) focusRow(error.field);
      // A lost session, an old page and too many tries leave everything where it stands.
      if (code === 401 || code === 429 || outOfDate(error as Error)) return;
      if (code === 403)
        await queryClient.invalidateQueries({ queryKey: workspaceKey(guild) });
      else await refetch();
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  /** A choice made at the side is saved as it is made; its notice takes it back. */
  const settle = async (row: FormRow, draft: unknown) => {
    const { field, props, renderer } = row;
    const wire = (value: unknown) => valueOfDraft(value, renderer, env);
    const put = (value: unknown, base: unknown) =>
      write.mutateAsync({
        action: "settings-section",
        section: row.section,
        values: { [field.id]: value },
        base: { [field.id]: base },
      });
    const before = wire(row.saved);
    try {
      await put(wire(draft), row.stored ?? "");
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) {
        // The row may be gone after this read: what was picked is then said over the form.
        change(field.id, { draft, base: row.stored });
        await queryClient.invalidateQueries({ queryKey: workspaceKey(guild) });
      } else await refetch();
      throw error;
    }
    await refetch();
    toast(`${props.label}: ${fieldSummary({ ...props, draft })}`, "success", {
      undo: () => {
        void put(before, wire(draft))
          .catch((error: Error) => toast(error.message, "error"))
          .then(refetch);
      },
    });
  };
  const editable = open.size > 0 || pool.editable || !!more?.editable;
  useEffect(() => {
    if (!editable) return;
    const save = (event: KeyboardEvent) => {
      if (
        event.key.toLowerCase() !== "s" ||
        !(event.metaKey || event.ctrlKey) ||
        event.shiftKey ||
        event.altKey
      )
        return;
      event.preventDefault();
      if (!document.querySelector('[role="dialog"], [role="alertdialog"]'))
        document
          .querySelector<HTMLFormElement>(`form[id="${formId}"]`)
          ?.requestSubmit();
    };
    window.addEventListener("keydown", save);
    return () => window.removeEventListener("keydown", save);
  }, [editable, formId]);
  const drawn = picture?.(
    Object.fromEntries(all.map((row) => [row.field.id, row.props.draft])),
  );
  if (!rows.length)
    return (
      <>
        <Lost diffs={lost} />
        {children}
      </>
    );
  const discard = () => {
    const undo = edits;
    const source = pool.changed ? pool.value : undefined;
    edited();
    setEdits({});
    setSeen(new Set());
    pool.reset();
    more?.reset();
    const restore = more?.discard();
    toast("Changes discarded", "neutral", {
      scope: "settings-form",
      undo: () => {
        setEdits(undo);
        restore?.();
        if (source) pool.choose(source);
      },
    });
    focusRow(changed[0]?.field.id);
  };
  return (
    <div className="office-form">
      <Styles href={css} />
      {/* Read with the form: a bar that is styled only once it shows changes size as it is measured. */}
      <Styles href={saveBar} />
      {picture && <BesideStyles />}
      <Lost diffs={lost} />
      {before}
      {!editable && !data.access.administrator && (
        <p className="office-settings__locked office-form__locked">
          <Lock aria-hidden />
          {EDITOR_REFUSED.admin.replace(/\.$/, "")}
        </p>
      )}
      <Form
        id={formId}
        data-tour-silent={dirty || busy ? "" : undefined}
        onSubmit={(event) => {
          event.preventDefault();
          if (busy || !dirty || stale) return;
          const wrong = problems.keys().next().value;
          if (wrong) {
            setSeen(new Set([...seen, ...problems.keys()]));
            focusRow(wrong);
          } else if (area) setMoving(String(area.props.draft));
          else if (pool.changed && pool.leaving) setLeaving(pool.poolId);
          else void run();
        }}
      >
        {stale && (
          <div className="office-form__clash" ref={clash}>
            {changed.map(
              (row) =>
                row.conflict && (
                  <Stale
                    key={row.field.id}
                    conflict={row.conflict}
                    onUse={() => {
                      change(row.field.id);
                      focusRow(row.field.id);
                    }}
                    onKeep={() => {
                      change(row.field.id, {
                        draft: row.props.draft,
                        base: row.stored,
                      });
                      focusRow(row.field.id);
                    }}
                  />
                ),
            )}
          </div>
        )}
        {rows.map((group) => (
          <section
            key={group.rows[0]?.field.id}
            className="office-form__group"
            data-tour={
              group.part === "area"
                ? "office-ice-area"
                : group.part === "rinks"
                  ? "office-ice-follow"
                  : group.part === "schedule"
                    ? "office-ice-schedule"
                    : group.part === "restricted"
                      ? "office-access-limited"
                      : undefined
            }
            data-tour-control={group.part && TOUR_CONTROL[group.part]}
          >
            {group.title && <h2>{group.title}</h2>}
            {group.part === "restricted" && editable && (
              <p className="office-settings__locked office-form__locked">
                <Lock aria-hidden />
                {EDITOR_REFUSED.admin.replace(/\.$/, "")}
              </p>
            )}
            <div className="office-form__rows">
              {group.rows.map((row) => {
                const id = row.field.id;
                return (
                  <SettingRow
                    key={id}
                    row={row}
                    settle={(draft) => settle(row, draft)}
                    error={
                      (seen.has(id) && problems.get(id)) ||
                      (refused === id && !stale ? failure?.message : undefined)
                    }
                    onBlur={() =>
                      problems.has(id) &&
                      !seen.has(id) &&
                      setSeen(new Set([...seen, id]))
                    }
                  />
                );
              })}
            </div>
          </section>
        ))}
        {more?.body(busy)}
        {withPool && pool.shown && (
          <div className="settings-main">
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
          </div>
        )}
      </Form>
      {children}
      {drawn && <Beside {...drawn} />}
      {(dirty || busy) && (
        <SaveBar
          diffs={diffs.map(namedBy(changed))}
          form={formId}
          busy={busy}
          stale={!!stale}
          failure={busy || stale ? undefined : failure}
          reset={edited}
          refresh={refresh}
          onDiscard={discard}
        />
      )}
      {blocked.status === "blocked" && (
        <ConfirmDialog
          title="Discard changes?"
          tone="danger"
          confirm="Discard changes"
          cancel="Keep editing"
          onClose={blocked.reset}
          onConfirm={() => {
            forget(visit);
            blocked.proceed();
          }}
        >
          <Changes diffs={diffs.map(namedBy(changed))} />
        </ConfirmDialog>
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
            {pool.sourceName && <p>Now: {pool.sourceName}</p>}
            <p>New: Own equipment</p>
            <p>Leaving cannot be undone.</p>
          </ConfirmDialog>
        )}
    </div>
  );
}
