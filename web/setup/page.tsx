import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Link,
  useLocation,
  useNavigate,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { MODULES, switchesModules } from "../../src/core/module-registry";
import type { SetupView, StepView } from "../../src/core/onboarding";
import { MyAppsLink } from "../apps/directory";
import { LeagueSourceRead } from "../apps/office/settings-sections/league";
import { leagueSourcesQuery } from "../apps/office/settings-sections/league-data";
import { workspaceKey } from "../client";
import { ModuleToggle } from "../settings/controls";
import { EquipmentPoolGroup, useEquipmentPool } from "../settings/extras";
import {
  type ControlProps,
  draftOf,
  fieldLabel,
  fieldSummary,
  isChanged,
  rendererOf,
  valueOfDraft,
} from "../settings/fields";
import { Button, ConfirmDialog, Empty, Failure, Notice, Pending } from "../ui";
import { useCurrentPage } from "../use-current-page";
import { useMutationPost } from "../use-write";
import { scopedSearch, useWorkspace } from "../workspace";
import {
  entryOf,
  fieldById,
  type Page,
  type PageKey,
  pagesOf,
  resumeAt,
  type SetupData,
  STEP_NAMES,
  setupQuery,
  stepKey,
} from "./data";
import { SetupEditor } from "./editor";
import { Finish, findings, finished } from "./finish";
import { Steps } from "./steps";

declare module "@tanstack/react-router" {
  interface HistoryState {
    setupFrom?: PageKey;
  }
}

/** A finished first run may have a new module to configure later. */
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

export function SetupPage() {
  const { guild, administrator } = useWorkspace();
  const query = useQuery({
    ...setupQuery(guild),
    retry: false,
    refetchOnWindowFocus: "always",
  });
  if (query.isPending) return <Pending page />;
  const retry = () => void query.refetch();
  if (!query.data) return <Failure error={query.error} retry={retry} />;
  const blocked = query.error ? (
    <Failure error={query.error} retry={retry} />
  ) : query.data.paused ? (
    <Stop title="Server paused" retry={retry} busy={query.isFetching} />
  ) : null;
  return (
    <Flow
      key={guild + String(administrator)}
      data={query.data}
      blocked={blocked}
    />
  );
}

function Stop({
  title,
  retry,
  busy,
}: {
  title: string;
  retry?: () => void;
  busy?: boolean;
}) {
  const { guild } = useWorkspace();
  return (
    <div className="setup">
      <Steps pages={[]} at="finish" />
      <div className="setup-panel">
        <h1 ref={startStep} tabIndex={-1}>
          {title}
        </h1>

        <div className="setup-actions">
          <MyAppsLink guild={guild} />
          {retry && (
            <Button variant="primary" disabled={busy} onClick={retry}>
              Try again
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function TeamsProgress({ step }: { step: StepView }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const { done = 0, total = 0 } = step.progress ?? {};
  return (
    <div className="setup-pair">
      <strong>{total ? `${done} of ${total} with a role` : "No teams"}</strong>
      <Link
        className="button"
        to="/teams"
        search={scopedSearch(search, guild)}
        target="_blank"
        rel="noopener"
      >
        {total ? "Open teams" : "Add team"}{" "}
        <ArrowUpRight size={16} aria-hidden />
      </Link>
    </div>
  );
}

/** Restore the task start without losing the first control behind a phone dock. */
function startStep(heading: HTMLHeadingElement | null) {
  if (!heading) return;
  heading.focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: "instant" });
  heading.parentElement
    ?.querySelector<HTMLElement>(
      ".setup-modules label, .setting-value, .setup-check, a[href], .button--primary",
    )
    ?.scrollIntoView({ block: "nearest", behavior: "instant" });
}

type Edit = { draft: unknown; base: unknown };
const same = (a: unknown, b: unknown) =>
  JSON.stringify(a ?? "") === JSON.stringify(b ?? "");

function Flow({ data, blocked }: { data: SetupData; blocked: ReactNode }) {
  const { guild, administrator } = useWorkspace();
  const search = useSearch({ strict: false });
  const client = useQueryClient();
  const save = useMutationPost("/api/setup", guild, data.csrf);
  const equipment = useMutationPost("/api/action", guild, data.csrf);
  const pool = useEquipmentPool(
    { scope: "manager", equipment: data.equipment },
    administrator,
  );
  const pages = pagesOf(data, administrator);
  const router = useRouter();
  const isCurrent = useCurrentPage();
  const previous = useLocation({ select: (l) => l.state.setupFrom });
  const complete = finished(data);
  const at = complete ? "finish" : resumeAt(pages, search.step);
  useEffect(() => {
    if (blocked || complete || !isCurrent() || search.step === at) return;
    void router.navigate({
      to: "/setup",
      search: scopedSearch(search, guild, { step: at }),
      replace: true,
      resetScroll: false,
    });
  }, [at, blocked, complete, guild, isCurrent, router, search]);
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<Error | null>(null);
  const [ran, setRan] = useState(false);
  const [approved, approve] = useState<string | null>(null);
  const [dirty, setDirty] = useState(() =>
    Boolean(data.finishedAt && data.steps.length),
  );
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState<string>();
  const sending = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (approved && approved !== data.panelChannelId) approve(null);
  }, [approved, data.panelChannelId]);
  const index = pages.findIndex((candidate) => candidate.key === at);
  const page = pages[index] ?? pages[0];
  const leagues = useQuery({
    ...leagueSourcesQuery(guild),
    enabled: !blocked && administrator && page?.key === "team",
    retry: false,
  });
  const env = { channels: data.channels, roles: data.roles, messages: null };
  const ranChecks = !!data.init.find((item) => item.step === "check");
  if (blocked) return blocked;
  if (!ran && (complete || (!data.offered && !data.steps.length)))
    return <Leave />;
  if (!page || (!administrator && at === "finish"))
    return <Stop title="Ask an administrator to finish setup" />;
  const moduleChoice = (id: string) =>
    picked[id] ?? data.modules.some((item) => item.id === id && item.on);
  const progress =
    page.key === "switches"
      ? [
          ...pages.filter(
            (item) => item.key === "switches" || item.key === "basics",
          ),
          ...MODULES.filter((item) => moduleChoice(item.id)).map((item) => ({
            key: item.id,
            title: item.name,
            steps: [],
          })),
          ...pages.filter((item) => item.key === "finish"),
        ]
      : pages;

  const go = (key: PageKey, back = false) => {
    if (!isCurrent()) return;
    setError(null);
    if (back && previous === key) router.history.back();
    else
      void router.navigate({
        to: "/setup",
        search: scopedSearch(search, guild, { step: key }),
        state: { setupFrom: back ? undefined : at },
        replace: back,
      });
  };
  const queued = data.init.some((item) => item.status === "queued");
  const failed = data.init.some((item) => item.status === "failed");
  const title =
    page.key === "switches"
      ? "Choose modules"
      : page.key === "basics"
        ? "Server basics"
        : page.key === "finish"
          ? complete
            ? findings(data).length
              ? "Setup saved"
              : "Setup complete"
            : failed
              ? "Setup interrupted"
              : ranChecks && !dirty
                ? "Check results"
                : page.title
          : page.title;
  const refresh = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await client.fetchQuery({
        ...setupQuery(guild, true),
        staleTime: 0,
        retry: false,
      });
    } catch (failure) {
      setError(failure as Error);
    } finally {
      setBusy(false);
    }
  };
  const propsFor = (id: string, step: StepView): ControlProps | undefined => {
    if (id === "fetchScope" && !leagues.data?.scoped) return;
    const field = fieldById(id);
    const renderer = field && rendererOf(field);
    const label =
      field && ((id === "postHour" && step.postTimeLabel) || fieldLabel(field));
    if (
      !field ||
      !renderer ||
      !label ||
      (id === "groups" && !step.groupChoices?.length) ||
      (!administrator && field.editor !== "manager")
    )
      return;
    return {
      field,
      label,
      options: id === "groups" ? step.groupChoices : undefined,
      env,
      disabled: busy,
      draft: edits[id]?.draft ?? draftOf(step.values[id], renderer, env),
      onChange: (draft) => {
        setError(null);
        setEdits((previous) => ({
          ...previous,
          [id]: {
            draft,
            base: previous[id] ? previous[id].base : step.values[id],
          },
        }));
      },
    };
  };
  const conflict = page.steps.flatMap((step) =>
    (entryOf(step)?.fields ?? []).flatMap((id) => {
      const edit = edits[id];
      if (!edit || same(edit.base, step.values[id])) return [];
      const props = propsFor(id, step);
      const renderer = props && rendererOf(props.field);
      if (
        !props ||
        !renderer ||
        !isChanged(props.field, edit.draft, step.values[id], renderer, env)
      )
        return [];
      return [
        {
          id,
          props,
          current: step.values[id],
          saved: draftOf(step.values[id], renderer, env),
        },
      ];
    }),
  )[0];
  const submit = async (skip: boolean, confirmed?: string) => {
    if (sending.current || busy || (!skip && conflict)) return;
    if (
      !skip &&
      page.key === "sharpening" &&
      pool.changed &&
      pool.leaving &&
      pool.poolId !== confirmed
    ) {
      setLeaving(pool.poolId);
      return;
    }
    sending.current = true;
    setBusy(true);
    setError(null);
    const key = setupQuery(guild).queryKey;
    try {
      let view: SetupView = data;
      const send = async (current: StepView, payload: object) => {
        const result = await save<{ setup: SetupView }>(
          {
            action: "setup-step",
            module: current.module,
            step: current.id,
            ...payload,
          },
          stepKey(current),
        );
        view = result.setup;
        return result.setup.steps.find(
          (item) => stepKey(item) === stepKey(current),
        );
      };
      for (const shown of page.steps) {
        if (!mounted.current) return;
        const current = view.steps.find(
          (item) => stepKey(item) === stepKey(shown),
        );
        if (!current) continue;
        const entry = entryOf(current);
        if (current.id === "pool") {
          if (!skip && pool.changed) {
            await equipment({
              action: "equipment-pool",
              sourceGuildId: pool.value,
              confirmLeavePool: pool.leaving ? confirmed : undefined,
            });
            view = await client.fetchQuery({
              ...setupQuery(guild),
              staleTime: 0,
            });
            pool.reset();
            continue;
          }
        } else if (entry && !skip) {
          const values: Record<string, unknown> = {};
          const base: Record<string, unknown> = {};
          if (switchesModules(entry)) {
            // Do not revert a different switch changed by another administrator.
            for (const item of data.modules)
              if (item.on !== moduleChoice(item.id))
                values[item.id] = moduleChoice(item.id);
          } else
            for (const id of entry.fields) {
              const edit = edits[id];
              const props = edit && propsFor(id, current);
              const renderer = props && rendererOf(props.field);
              if (
                !edit ||
                !props ||
                !renderer ||
                !isChanged(
                  props.field,
                  edit.draft,
                  current.values[id],
                  renderer,
                  env,
                )
              )
                continue;
              values[id] = valueOfDraft(edit.draft, renderer, env);
              base[id] = edit.base ?? "";
            }
          const none = !Object.keys(values).length;
          if (current.status === "done" && none) continue;
          if (!entry.needs || !none) {
            const after = await send(current, { values, base });
            if (after?.status !== "todo") continue;
          }
        }
        if (current.status === "todo") await send(current, { skip: true });
      }
      if (!mounted.current) return;
      const next = { ...data, ...view };
      client.setQueryData(key, next);
      setEdits((previous) =>
        Object.fromEntries(
          Object.entries(previous).filter(
            ([id]) =>
              !page.steps.some((item) => entryOf(item)?.fields.includes(id)),
          ),
        ),
      );
      if (page.key === "switches") setPicked({});
      if (page.key === "sharpening" && skip) pool.reset();
      const nextPages = pagesOf(next, administrator);
      setDirty(true);
      go(
        nextPages[nextPages.findIndex((item) => item.key === page.key) + 1]
          ?.key ?? "finish",
      );
      void client.invalidateQueries({
        queryKey: workspaceKey(guild),
        predicate: (query) => query.queryKey[2] !== "setup",
      });
    } catch (failure) {
      setError(failure as Error);
      await client.invalidateQueries({ queryKey: workspaceKey(guild) });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  const fields = (step: StepView) => {
    const items = (entryOf(step)?.fields ?? []).flatMap((id) => {
      const props = propsFor(id, step);
      return props ? [props] : [];
    });
    if (!items.length) return null;
    const empty = items.every(
      ({ field }) => field.kind === "channel" && !data.channels.length,
    )
      ? "channels"
      : items.every(
            ({ field }) => field.kind.startsWith("role") && !data.roles.length,
          )
        ? "roles"
        : undefined;
    return (
      <>
        {(!empty || items.some((item) => item.draft && String(item.draft))) && (
          <div className="setting-list">
            {items.map((props) => (
              <SetupEditor key={props.field.id} {...props} />
            ))}
          </div>
        )}
        {empty && (
          <Empty
            action={
              <Button onClick={refresh} disabled={busy}>
                Refresh {empty}
              </Button>
            }
          >
            No {empty} available.
          </Empty>
        )}
      </>
    );
  };
  const section = (step: StepView): ReactNode => {
    if (step.id === "teams") return <TeamsProgress key={step.id} step={step} />;
    if (step.id === "pool")
      return pool.shown ? (
        <EquipmentPoolGroup key={step.id} pool={pool} heading busy={busy} />
      ) : null;
    if (
      step.id === "league" &&
      !step.progress &&
      leagues.isSuccess &&
      !leagues.data.teams.length
    )
      return null;
    const heading = STEP_NAMES[stepKey(step)];
    return (
      <section className="setup-section" key={stepKey(step)}>
        {heading && <h2>{heading}</h2>}
        {step.id === "league" && <LeagueSourceRead />}
        {fields(step)}
        {step.module === "stick-puck" && step.id === "schedule" && (
          <Link
            className="button"
            to="/settings/$section"
            params={{ section: "ice-times" }}
            search={scopedSearch(search, guild, { part: "rinks" })}
            target="_blank"
            rel="noopener"
          >
            Choose rinks <ArrowUpRight size={16} aria-hidden />
          </Link>
        )}
      </section>
    );
  };
  return (
    <div className="setup">
      <Steps pages={complete ? [] : progress} at={page.key} />
      <section className="setup-panel">
        <h1 key={page.key} ref={startStep} tabIndex={-1}>
          {title}
        </h1>
        {page.key === "finish" ? (
          <Finish
            data={data}
            onRun={() => setRan(true)}
            approved={approved}
            approve={approve}
            dirty={dirty}
            setDirty={setDirty}
            onBack={
              index > 0 && !queued
                ? () => go((pages[index - 1] as Page).key, true)
                : undefined
            }
          />
        ) : (
          <div className="setup-content">
            {page.key === "switches" ? (
              <div className="setting-list setup-modules">
                {data.modules.map((item) => (
                  <ModuleToggle
                    key={item.id}
                    id={item.id}
                    on={moduleChoice(item.id)}
                    disabled={busy}
                    onChange={(on) => {
                      setError(null);
                      setPicked((prev) => ({ ...prev, [item.id]: on }));
                    }}
                  />
                ))}
              </div>
            ) : (
              page.steps.map(section)
            )}
            {conflict && (
              <section className="setup-section">
                <Notice tone="error">
                  {conflict.props.label} changed while you were editing.
                </Notice>
                <p>
                  Saved ·{" "}
                  {fieldSummary({ ...conflict.props, draft: conflict.saved })}
                </p>
                <p>Your choice · {fieldSummary(conflict.props)}</p>
                <div className="actions">
                  <Button
                    onClick={() =>
                      setEdits((previous) => ({
                        ...previous,
                        [conflict.id]: {
                          base: conflict.current,
                          draft: conflict.saved,
                        },
                      }))
                    }
                  >
                    Use saved
                  </Button>
                  <Button
                    onClick={() =>
                      setEdits((previous) => ({
                        ...previous,
                        [conflict.id]: {
                          base: conflict.current,
                          draft: conflict.props.draft,
                        },
                      }))
                    }
                  >
                    Keep mine
                  </Button>
                </div>
              </section>
            )}
            {error && !conflict && <Failure error={error} />}
            <div className="setup-actions">
              {index > 0 ? (
                <Button
                  variant="quiet"
                  disabled={busy}
                  onClick={() => go((pages[index - 1] as Page).key, true)}
                >
                  Back
                </Button>
              ) : (
                <MyAppsLink guild={guild} />
              )}
              {page.key !== "switches" && (
                <Button disabled={busy} onClick={() => void submit(true)}>
                  Skip
                </Button>
              )}
              <Button
                variant="primary"
                disabled={busy || !!conflict}
                aria-busy={busy || undefined}
                onClick={() => void submit(false)}
              >
                {administrator ? "Continue" : "Save"}
              </Button>
            </div>
          </div>
        )}
      </section>
      {leaving && (
        <ConfirmDialog
          title="Permanently leave shared equipment?"
          tone="danger"
          confirm="Leave permanently"
          busy={busy}
          onClose={() => setLeaving(undefined)}
          onConfirm={() => {
            setLeaving(undefined);
            void submit(false, leaving);
          }}
        >
          <p>Leaving cannot be undone.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
