import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { ROLE_SLOT_COPY, SLOT_COPY } from "../../src/copy";
import {
  type RoleSlotId,
  type SlotId,
  switchesModules,
} from "../../src/core/module-registry";
import type { SetupView, StepView } from "../../src/core/onboarding";
import type { SectionField } from "../../src/core/sections";
import { EquipmentPoolGroup, useEquipmentPool } from "../settings/extras";
import {
  draftOf,
  fieldLabel,
  isChanged,
  rendererOf,
  valueOfDraft,
} from "../settings/fields";
import {
  LeagueSourceRead,
  leagueSourcesQuery,
} from "../settings/league-source";
import { Button, Empty, Failure, Form, Pending } from "../ui";
import { useWrite } from "../use-write";
import { scopedSearch, useWorkspace } from "../workspace";
import { NO_CHANNELS, NO_ROLES } from "./copy";
import {
  entryOf,
  fieldById,
  type Page,
  type PageKey,
  pagesOf,
  resumeAt,
  type SetupData,
  STEP_NAMES,
  settled,
  setupQuery,
  stepKey,
} from "./data";
import { Finish } from "./finish";
import { Steps } from "./steps";

/** What the person receives or gets by a channel or role slot, in a few words. */
const slotNote = (field: SectionField) => {
  if (!field.slot) return undefined;
  return field.kind === "channel"
    ? SLOT_COPY[field.slot as SlotId]?.receives
    : ROLE_SLOT_COPY[field.slot as RoleSlotId]?.grants;
};

/** Leaves for the dashboard once; the pending location re-renders this. */
function Leave() {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const left = useRef(false);
  useEffect(() => {
    if (left.current) return;
    left.current = true;
    void navigate({
      to: "/dashboard",
      search: scopedSearch(search, guild),
      replace: true,
    });
  }, [guild, navigate, search]);
  return <Pending />;
}

/** `/setup`: the steps of a server's setup, one page at a time. */
export function SetupPage() {
  const { guild } = useWorkspace();
  const query = useQuery({ ...setupQuery(guild), retry: false });
  if (query.isPending) return <Pending />;
  if (query.error)
    return <Failure error={query.error} retry={() => void query.refetch()} />;
  return <Flow data={query.data} />;
}

function TeamsProgress({ step }: { step: StepView }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const { done = 0, total = 0 } = step.progress ?? {};
  return (
    <div className="record">
      <div className="record-label">
        <strong>
          {total ? `${done} of ${total} with a role` : "No teams"}
        </strong>
      </div>
      <Link
        className="button"
        to="/teams"
        search={scopedSearch(search, guild)}
        target="_blank"
      >
        {total ? "Open teams" : "Add teams"}
      </Link>
    </div>
  );
}

/** A step of one field that bears the group's own name needs no heading. */
const soleLabel = (step: StepView, name: string | undefined) => {
  const ids = entryOf(step)?.fields ?? [];
  const field = ids.length === 1 && fieldById(ids[0] as string);
  return Boolean(field && fieldLabel(field) === name);
};

/** A different step can replace a long form while its footer is in view. */
function startStep(heading: HTMLHeadingElement | null) {
  if (!heading) return;
  heading.focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: "instant" });
  // Let a short viewport fit the decision between the fixed header and navigation.
  heading
    .closest(".setup")
    ?.querySelector<HTMLElement>(
      ".setup-panel :is(.setup-modules label, input:not([type=hidden]), select, button[role=combobox], a[href], .button--primary)",
    )
    ?.scrollIntoView({ block: "nearest", behavior: "instant" });
}

function Flow({ data }: { data: SetupData }) {
  const { guild } = useWorkspace();
  const queryClient = useQueryClient();
  const write = useWrite(guild, data.csrf, "setup");
  const poolWrite = useWrite(guild, data.csrf);
  const pool = useEquipmentPool(
    { scope: "manager", equipment: data.equipment } as never,
    true,
  );
  // The Fetch row has a choice to make only while a team follows a league that can be read in two scopes.
  const leagues = useQuery({ ...leagueSourcesQuery(guild), retry: false });
  const pages = pagesOf(data);
  const [at, setAt] = useState<PageKey>(() => resumeAt(pages));
  const [touched, setTouched] = useState<Record<string, unknown>>({});
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<Error | null>(null);
  const [ran, setRan] = useState(false);
  const sending = useRef(false);
  const env = { channels: data.channels, roles: data.roles, messages: null };
  const index = Math.max(
    0,
    pages.findIndex((page) => page.key === at),
  );
  const page = pages[index] as Page;
  const busy = write.isPending || poolWrite.isPending;

  const queued = data.init.some((item) => item.status === "queued");
  const failed = data.init.some((item) => item.status === "failed");
  // A server set up before and visited again has nothing to show.
  if (!ran && !data.steps.length && data.finishedAt && !queued && !failed)
    return <Leave />;

  const setView = (view: SetupView) =>
    queryClient.setQueryData(setupQuery(guild).queryKey, {
      ...data,
      ...view,
    });
  const edited = () => {
    setError(null);
    write.reset();
  };

  /** The values of a step's fields the person changed, and the values they opened with. */
  const changes = (step: StepView) => {
    const values: Record<string, unknown> = {};
    const base: Record<string, unknown> = {};
    for (const id of entryOf(step)?.fields ?? []) {
      const field = fieldById(id);
      const renderer = field && rendererOf(field);
      if (!field || !renderer || !Object.hasOwn(touched, id)) continue;
      if (isChanged(field, touched[id], step.values[id], renderer, env)) {
        values[id] = valueOfDraft(touched[id], renderer, env);
        base[id] = step.values[id] ?? "";
      }
    }
    return { values, base };
  };
  const modulesOn = () =>
    Object.fromEntries(
      data.modules.map((item) => [item.id, picked[item.id] ?? item.on]),
    );

  /** Saves or skips every step of the page; a step left unsettled by its save is skipped. */
  const submit = async (skip: boolean) => {
    if (sending.current || busy) return;
    sending.current = true;
    setError(null);
    try {
      let view: SetupView = data;
      const step = async (current: StepView, payload: object) => {
        const result = await write.mutateAsync({
          action: "setup-step",
          module: current.module,
          step: current.id,
          ...payload,
        });
        if (result.setup) view = result.setup;
        return result.setup?.steps.find(
          (item) => stepKey(item) === stepKey(current),
        );
      };
      for (const shown of page.steps) {
        const current = view.steps.find(
          (item) => stepKey(item) === stepKey(shown),
        );
        if (!current) continue;
        const entry = entryOf(current);
        if (current.id === "pool") {
          if (!skip && pool.changed && pool.value !== "own") {
            await poolWrite.mutateAsync({
              action: "equipment-pool",
              sourceGuildId: pool.value,
            });
            await queryClient.invalidateQueries({
              queryKey: setupQuery(guild).queryKey,
            });
            view = {
              ...view,
              ...queryClient.getQueryData<SetupData>(
                setupQuery(guild).queryKey,
              ),
            };
            continue;
          }
        } else if (entry && !skip) {
          const { values, base } =
            entry && switchesModules(entry)
              ? { values: modulesOn(), base: undefined }
              : changes(current);
          const none = !Object.keys(values).length;
          // A step the data tells is done stays as it is until something changes.
          if (current.status === "done" && none) continue;
          if (!entry.needs || !none) {
            const after = await step(current, { values, base });
            if (after && after.status !== "todo") continue;
          }
        }
        if (settled(current) && current.status !== "todo") continue;
        await step(current, { skip: true });
      }
      setView(view);
      setTouched((now) =>
        Object.fromEntries(
          Object.entries(now).filter(
            ([id]) => !page.steps.some((item) => id in item.values),
          ),
        ),
      );
      const next = pagesOf({ ...data, ...view });
      const after = next[next.findIndex((item) => item.key === at) + 1];
      setAt(after?.key ?? "finish");
    } catch (failure) {
      setError(failure as Error);
      await queryClient.invalidateQueries({
        queryKey: setupQuery(guild).queryKey,
      });
    } finally {
      sending.current = false;
    }
  };

  const fields = (step: StepView) =>
    (entryOf(step)?.fields ?? []).flatMap((id) => {
      if (id === "fetchScope" && !leagues.data?.scoped) return [];
      const field = fieldById(id);
      const renderer = field && rendererOf(field);
      const label = field && fieldLabel(field);
      if (!field || !renderer || !label) return [];
      const draft = Object.hasOwn(touched, id)
        ? touched[id]
        : draftOf(step.values[id], renderer, env);
      const note = slotNote(field);
      const none =
        field.kind === "channel"
          ? !data.channels.length && NO_CHANNELS
          : (field.kind === "role" || field.kind === "roles") &&
            !data.roles.length &&
            NO_ROLES;
      if (none) return [<Empty key={id}>{none}</Empty>];
      return [
        <div key={id} className={renderer.wide ? "settings-wide" : undefined}>
          <renderer.Control
            field={field}
            label={label}
            draft={draft}
            onChange={(next) => {
              edited();
              setTouched((now) => ({ ...now, [id]: next }));
            }}
            disabled={busy}
            env={env}
          />
          {note && <p className="setup-note">{note}</p>}
        </div>,
      ];
    });

  let body: ReactNode;
  if (page.key === "finish")
    body = (
      <Finish
        data={data}
        onRun={() => setRan(true)}
        onBack={
          index > 0 && !queued
            ? () => setAt(pages[index - 1]?.key as PageKey)
            : undefined
        }
      />
    );
  else {
    const many = page.steps.length > 1;
    body = (
      <Form
        className="settings-groups"
        onSubmit={(event) => {
          event.preventDefault();
          void submit(false);
        }}
      >
        {page.key === "switches" ? (
          <div className="record-list setup-modules">
            {data.modules.map((item) => (
              <label className="record" key={item.id}>
                {item.name}
                <input
                  type="checkbox"
                  checked={picked[item.id] ?? item.on}
                  disabled={busy}
                  onChange={(event) => {
                    edited();
                    setPicked((now) => ({
                      ...now,
                      [item.id]: event.target.checked,
                    }));
                  }}
                />
              </label>
            ))}
          </div>
        ) : (
          page.steps.map((step) => (
            <div className="settings-group" key={stepKey(step)}>
              {many &&
                STEP_NAMES[stepKey(step)] !== page.title &&
                !soleLabel(step, STEP_NAMES[stepKey(step)]) && (
                  <header className="panel-heading">
                    <h2>{STEP_NAMES[stepKey(step)]}</h2>
                  </header>
                )}
              {step.id === "teams" ? (
                <div className="record-list">
                  <TeamsProgress step={step} />
                </div>
              ) : step.id === "league" ? (
                <>
                  <LeagueSourceRead />
                  <div className="form-grid">{fields(step)}</div>
                </>
              ) : step.id === "pool" ? (
                <EquipmentPoolGroup pool={pool} heading={false} busy={busy} />
              ) : (
                <div className="form-grid">{fields(step)}</div>
              )}
            </div>
          ))
        )}
        {(error ?? write.error ?? poolWrite.error) && (
          <Failure error={(error ?? write.error ?? poolWrite.error) as Error} />
        )}
        <div className="actions setup-actions">
          {index > 0 && (
            <Button
              disabled={busy}
              onClick={() => setAt(pages[index - 1]?.key as PageKey)}
            >
              <ChevronLeft size={16} aria-hidden /> Back
            </Button>
          )}
          <div className="setup-actions__end">
            {page.key !== "switches" && (
              <Button
                variant="quiet"
                disabled={busy}
                onClick={() => void submit(true)}
              >
                Skip
              </Button>
            )}
            <Button type="submit" variant="primary" disabled={busy}>
              Continue
            </Button>
          </div>
        </div>
      </Form>
    );
  }

  return (
    <div className="setup">
      <header className="setup-start">
        <h1 key={page.key} ref={startStep} tabIndex={-1}>
          {page.title}
        </h1>
        <Steps pages={pages} at={page.key} />
      </header>
      <section className="panel setup-panel">{body}</section>
    </div>
  );
}
