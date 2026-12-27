import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Link,
  useLocation,
  useNavigate,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import {
  ArrowUpRight,
  Building2,
  LayoutGrid,
  ListChecks,
  Package,
  Radius,
  Shield,
  Snowflake,
} from "lucide-react";
import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import {
  ACCESS_ERRORS,
  COULDNT_SAVE,
  hourName,
  MODULE_NAMES,
  WEEKDAY_NAMES,
} from "../../../../src/copy";
import {
  MODULES,
  type ModuleId,
  switchesModules,
} from "../../../../src/core/module-registry";
import type { SetupView, StepView } from "../../../../src/core/onboarding";
import { workspaceKey } from "../../../client";
import {
  type ControlProps,
  draftOf,
  type FieldEnv,
  fieldLabel,
  fieldSummary,
  isChanged,
  rendererOf,
  valueOfDraft,
  ZONES,
} from "../../../settings/fields";
import {
  Button,
  ConfirmDialog,
  Empty,
  Failure,
  Group,
  ListRow,
  Notice,
  Pending,
  RowList,
  Switch,
} from "../../../ui";
import { useCurrentPage } from "../../../use-current-page";
import { useMutationPost } from "../../../use-write";
import { scopedSearch, useWorkspace } from "../../../workspace";
import { MyAppsLink } from "../../directory";
import { problemOf } from "../form-fields";
import { FailedRead, LoadingRows, NameComing } from "../states";
import { AnswerPane, type Ask, Picks } from "./answers";
import {
  entryOf,
  fieldById,
  MODULES_TITLE,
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
import { askOf } from "./fields";
import { Finish, finished } from "./finish";
import { Deck, Halt, SetupPlace, useFocusWhen } from "./parts";
import { leagueQuery, type Pool, usePool } from "./reads";
import { ServerLeague, TeamList } from "./teams";
import { useMedia, Way, type Zone } from "./way";

declare module "@tanstack/react-router" {
  interface HistoryState {
    setupFrom?: PageKey;
  }
}

const SIGNS = {
  switches: LayoutGrid,
  basics: Building2,
  team: Shield,
  sharpening: Radius,
  "stick-puck": Snowflake,
  finish: ListChecks,
};
const MODULE_SIGNS = {
  team: Shield,
  sharpening: Radius,
  "stick-puck": Snowflake,
};

export function SetupPage() {
  const { guild, administrator } = useWorkspace();
  const query = useQuery({
    ...setupQuery(guild),
    retry: false,
    refetchOnWindowFocus: "always",
  });
  if (query.isPending)
    return (
      <NameComing>
        <SetupPlace id="loading" title="Setup">
          <LoadingRows what="setup" />
        </SetupPlace>
      </NameComing>
    );
  const retry = () => void query.refetch();
  const failure = (
    <SetupPlace id="failed" title="Setup">
      <FailedRead what="setup" error={query.error} retry={retry} />
      <Deck>
        <MyAppsLink guild={guild} />
      </Deck>
    </SetupPlace>
  );
  // The three pages on which nobody can go on are one form.
  if (query.error?.message === ACCESS_ERRORS.membership)
    return (
      <Halt
        title="We couldn’t check your Discord access"
        retry={retry}
        busy={query.isFetching}
        unknown
      />
    );
  if (!query.data) return failure;
  const blocked = query.error ? (
    failure
  ) : query.data.paused ? (
    <Halt title="Server paused" retry={retry} busy={query.isFetching} />
  ) : null;
  return (
    <Flow
      key={guild + String(administrator)}
      data={query.data}
      blocked={blocked}
    />
  );
}

/** Setup is over, or was never offered: the overview takes its place. */
function Leave() {
  const { guild } = useWorkspace();
  const navigate = useNavigate();
  const search = useSearch({ strict: false });
  const gone = useRef(false);
  useEffect(() => {
    if (gone.current) return;
    gone.current = true;
    void navigate({
      to: "/dashboard",
      search: scopedSearch(search, guild),
      replace: true,
    });
  }, [guild, navigate, search]);
  return <Pending />;
}

/** How many teams have a captain or alternate role, and the way to add more. */
function teamsFact(step: StepView) {
  const progress = step.progress;
  if (!progress) return undefined;
  return progress.total
    ? `${progress.done} of ${progress.total} with a role`
    : "No teams";
}

function TeamsLink({ step }: { step: StepView }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  return (
    <Link
      className="button button--quiet"
      to="/teams"
      search={scopedSearch(search, guild)}
      target="_blank"
      rel="noopener"
    >
      {step.progress?.total ? "Open teams" : "Add team"}
      <ArrowUpRight aria-hidden size={16} />
    </Link>
  );
}

type Edit = { draft: unknown; base: unknown };
type Send = {
  values?: Record<string, unknown>;
  base?: Record<string, unknown>;
  skip?: true;
};

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a ?? "") === JSON.stringify(b ?? "");

function Flow({ data, blocked }: { data: SetupData; blocked: ReactNode }) {
  const { guild, administrator } = useWorkspace();
  const client = useQueryClient();
  const router = useRouter();
  const search = useSearch({ strict: false });
  const previous = useLocation({ select: (l) => l.state.setupFrom });
  const isCurrent = useCurrentPage();
  const save = useMutationPost("/api/setup", guild, data.csrf);
  const equipment = useMutationPost("/api/action", guild, data.csrf);
  const pool = usePool(data.equipment, administrator);
  const pages = pagesOf(data, administrator);
  const complete = finished(data);
  const at: PageKey = complete ? "finish" : resumeAt(pages, search.step);
  const index = pages.findIndex((page) => page.key === at);
  const page: Page | undefined = pages[index];

  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [picked, setPicked] = useState<Partial<Record<ModuleId, boolean>>>({});
  const [error, setError] = useState<unknown>(null);
  const [ran, setRan] = useState(false);
  const [approved, setApproved] = useState<string | null>(null);
  if (approved && approved !== data.panelChannelId) setApproved(null);
  const [dirty, setDirty] = useState(
    () => !!(data.finishedAt && data.steps.length),
  );
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState<string>();
  const [asked, setAsked] = useState<string | null>(null);
  const sending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const beside = useMedia("(min-width: 68.75em)");

  const step = search.step;
  useEffect(() => {
    if (blocked || complete || step === at || !isCurrent()) return;
    void router.navigate({
      to: "/setup",
      search: scopedSearch(search, guild, { step: at }),
      replace: true,
      resetScroll: false,
    });
  }, [at, step, blocked, complete, guild, router, search, isCurrent]);
  // Each page starts on its own first question, or none.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the page is what resets it.
  useEffect(() => setAsked(null), [at]);

  const leagues = useQuery({
    ...leagueQuery(guild),
    enabled: !blocked && administrator && page?.key === "team",
  });
  const env: FieldEnv = {
    channels: data.channels,
    forums: data.forums,
    roles: data.roles,
    messages: null,
  };
  const root = useFocusWhen(error ? "go" : null);

  if (blocked) return blocked;
  // Only an administrator stays for the end of a run they made.
  if (
    !(ran && administrator) &&
    (complete || (!ran && !data.offered && !data.steps.length))
  )
    return <Leave />;
  if (!page || (!administrator && at === "finish"))
    return <Halt title="Ask an administrator to finish setup" handOver />;

  const moduleChoice = (id: ModuleId) =>
    picked[id] ?? data.modules.some((m) => m.id === id && m.on);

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

  const refresh = async () => {
    setBusy(true);
    setError(null);
    try {
      await client.fetchQuery({
        ...setupQuery(guild, true),
        staleTime: 0,
        retry: false,
      });
    } catch (problem) {
      setError(problem);
    }
    setBusy(false);
  };

  const propsFor = (id: string, of: StepView): ControlProps | undefined => {
    if (id === "fetchScope" && !leagues.data?.scoped) return;
    const field = fieldById(id);
    if (!field) return;
    const renderer = rendererOf(field);
    const label = (id === "postHour" && of.postTimeLabel) || fieldLabel(field);
    if (!renderer || !label) return;
    if (id === "groups" && !of.groupChoices?.length) return;
    if (!administrator && field.editor !== "manager") return;
    return {
      field,
      label,
      options: id === "groups" ? of.groupChoices : undefined,
      env,
      disabled: busy,
      draft: edits[id]?.draft ?? draftOf(of.values[id], renderer, env),
      onChange: (draft) => {
        setError(null);
        setEdits((now) => {
          const before = now[id];
          return {
            ...now,
            [id]: { draft, base: before ? before.base : of.values[id] },
          };
        });
      },
    };
  };

  // Someone else saved a field this page is changing.
  const conflicts = page.steps.flatMap((of) =>
    (entryOf(of)?.fields ?? []).flatMap((id) => {
      const edit = edits[id];
      const props = edit && propsFor(id, of);
      const renderer = props && rendererOf(props.field);
      if (!edit || !props || !renderer) return [];
      const current = of.values[id];
      if (
        same(edit.base, current) ||
        !isChanged(props.field, edit.draft, current, renderer, env)
      )
        return [];
      const saved = draftOf(current, renderer, env);
      const settle = (draft: unknown) =>
        setEdits((now) => ({ ...now, [id]: { base: current, draft } }));
      return [
        {
          id,
          label: props.label,
          saved: fieldSummary({ ...props, draft: saved }),
          mine: fieldSummary(props),
          useSaved: () => settle(saved),
          keepMine: () => settle(edit.draft),
        },
      ];
    }),
  );
  const invalid = page.steps.some((of) =>
    (entryOf(of)?.fields ?? []).some((id) => {
      const field = fieldById(id);
      return field?.kind === "integer" && edits[id]
        ? !!problemOf(field, edits[id].draft)
        : false;
    }),
  );

  const submit = async (skip: boolean, confirmed?: string) => {
    if (sending.current || busy || (!skip && (conflicts.length || invalid)))
      return;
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
    setRan(true);
    setBusy(true);
    setError(null);
    setAsked("");
    const key = setupQuery(guild).queryKey;
    let view: SetupView = data;
    const send = async (current: StepView, payload: Send) => {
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
      return view.steps.find((item) => stepKey(item) === stepKey(current));
    };
    try {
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
            for (const item of data.modules)
              if (item.on !== moduleChoice(item.id))
                values[item.id] = moduleChoice(item.id);
          } else
            for (const id of entry.fields) {
              const edit = edits[id];
              const props = edit && propsFor(id, current);
              const renderer = props && rendererOf(props.field);
              if (
                edit &&
                props &&
                renderer &&
                isChanged(
                  props.field,
                  edit.draft,
                  current.values[id],
                  renderer,
                  env,
                )
              ) {
                values[id] = valueOfDraft(edit.draft, renderer, env);
                base[id] = edit.base ?? "";
              }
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
      const fields = page.steps.flatMap((of) => entryOf(of)?.fields ?? []);
      setEdits((now) =>
        Object.fromEntries(
          Object.entries(now).filter(([id]) => !fields.includes(id)),
        ),
      );
      if (page.key === "switches") setPicked({});
      if (page.key === "sharpening" && skip) pool.reset();
      const after = pagesOf(next, administrator);
      setDirty(true);
      go(
        after[after.findIndex((item) => item.key === page.key) + 1]?.key ??
          "finish",
      );
      void client.invalidateQueries({
        queryKey: workspaceKey(guild),
        predicate: (query) => query.queryKey[2] !== "setup",
      });
    } catch (problem) {
      if (!mounted.current) return;
      setError(problem);
      await client.invalidateQueries({ queryKey: workspaceKey(guild) });
    } finally {
      sending.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  // The sheet of ice: one zone for each page, and for each module being chosen.
  const chosen = MODULES.filter((item) => moduleChoice(item.id));
  const keys: PageKey[] =
    page.key === "switches"
      ? [
          ...pages
            .map((item) => item.key)
            .filter((key) => key === "switches" || key === "basics"),
          ...chosen.map((item) => item.id),
          "finish",
        ]
      : pages.map((item) => item.key);
  const zoneName = (key: PageKey) =>
    key === "switches"
      ? MODULES_TITLE
      : key === "basics"
        ? "Basics"
        : key === "finish"
          ? "Final checks"
          : MODULE_NAMES[key];
  const zones: Zone[] = keys.map((key) => {
    const own = pages.find((item) => item.key === key)?.steps ?? [];
    const done =
      key === "finish"
        ? complete
        : !!own.length && own.every((item) => settled(item));
    return {
      key,
      name: zoneName(key),
      done,
      fact: done ? zoneFact(key, own, chosen.length) : undefined,
    };
  });

  const Sign = SIGNS[page.key];
  const count = `${keys.indexOf(page.key) + 1} of ${keys.length}`;
  const way = <Way zones={zones} at={page.key} onGo={(key) => go(key, true)} />;

  if (page.key === "finish")
    return (
      <Finish
        data={data}
        way={way}
        step={count}
        dirty={dirty}
        setDirty={setDirty}
        approved={approved}
        approve={setApproved}
        onRun={() => setRan(true)}
        onBack={
          index > 0 ? () => go(pages[index - 1]?.key ?? page.key, true) : null
        }
      />
    );

  const poolAsk: Ask = {
    key: "pool",
    name: "Source",
    value: poolName(pool),
    muted: pool.value === "own",
    icon: <Package aria-hidden size={20} />,
    draft: pool.value,
    commit: (value) => pool.choose(String(value)),
    body: (held, change) => (
      <Picks
        name="Source"
        options={[
          { value: "own", label: "Own equipment" },
          ...pool.sources.map((server) => ({
            value: server.id,
            label: server.name,
          })),
        ]}
        value={[String(held)]}
        onChange={([next = ""]) => change(next)}
      />
    ),
  };

  const sections = page.steps.flatMap((of) => {
    const key = stepKey(of);
    if (of.id === "pool")
      return pool.shown
        ? [{ step: of, key, asks: [poolAsk], empty: undefined }]
        : [];
    if (
      of.id === "league" &&
      !of.progress &&
      leagues.isSuccess &&
      !leagues.data.teams.length
    )
      return [];
    const fields = (entryOf(of)?.fields ?? []).flatMap((id) => {
      const props = propsFor(id, of);
      const renderer = props && rendererOf(props.field);
      return props && renderer ? [{ props, renderer }] : [];
    });
    // Nothing to pick from: say so, unless something is already picked.
    const kinds = new Set(fields.map(({ props }) => props.field.kind));
    const channels =
      fields.length &&
      [...kinds].every((kind) => kind === "channel") &&
      !data.channels.length;
    const roles =
      fields.length &&
      [...kinds].every((kind) => kind === "role" || kind === "roles") &&
      !data.roles.length;
    const drafted = fields.some(({ props }) => edits[props.field.id]);
    const empty =
      !drafted && (channels || roles)
        ? channels
          ? ("channels" as const)
          : ("roles" as const)
        : undefined;
    return [
      {
        step: of,
        key,
        empty,
        asks: empty
          ? []
          : fields.map(({ props, renderer }) => askOf(props, renderer)),
      },
    ];
  });
  const asks = sections.flatMap((section) => section.asks);
  const open = asked === null && beside ? asks[0]?.key : (asked ?? "");
  const ask = asks.find((item) => item.key === open);

  return (
    <SetupPlace
      id={page.key}
      title={page.title}
      sign={<Sign aria-hidden />}
      step={count}
    >
      {way}
      <div ref={root} className="office-setup__body">
        {page.key === "switches" ? (
          <ul className="office-setup__modules">
            {MODULES.map(({ id }) => {
              const Icon = MODULE_SIGNS[id];
              return (
                <li key={id}>
                  <Switch
                    name={id}
                    label={
                      <>
                        <Icon aria-hidden size={20} />
                        <strong>{MODULE_NAMES[id]}</strong>
                      </>
                    }
                    checked={moduleChoice(id)}
                    disabled={busy}
                    onCheckedChange={(on) =>
                      setPicked((now) => ({ ...now, [id]: on }))
                    }
                  />
                </li>
              );
            })}
          </ul>
        ) : (
          sections.map(({ step: of, key, asks, empty }) => (
            <Fragment key={key}>
              <Group
                key={key}
                name={STEP_NAMES[key]}
                fact={of.id === "teams" ? teamsFact(of) : undefined}
                action={of.id === "teams" ? <TeamsLink step={of} /> : undefined}
              >
                {empty ? (
                  <Empty
                    action={
                      <Button disabled={busy} onClick={() => void refresh()}>
                        Refresh {empty}
                      </Button>
                    }
                  >
                    No {empty}
                  </Empty>
                ) : asks.length ? (
                  <RowList
                    label={STEP_NAMES[key] ?? page.title}
                    cells={{ lead: true, fact: true }}
                  >
                    {asks.map((item) => (
                      <ListRow
                        key={item.key}
                        item={item.key}
                        lead={item.icon}
                        name={item.name}
                        fact={
                          <span
                            id={`setup-value-${item.key}`}
                            data-muted={item.muted || undefined}
                          >
                            {item.value}
                          </span>
                        }
                        open={
                          <button
                            type="button"
                            aria-haspopup="dialog"
                            aria-current={open === item.key || undefined}
                            aria-describedby={`setup-value-${item.key}`}
                            disabled={busy}
                            onClick={() => setAsked(item.key)}
                          />
                        }
                      />
                    ))}
                  </RowList>
                ) : null}
                {of.id === "teams" && <TeamList />}
                {of.id === "league" && <ServerLeague />}
              </Group>
              {of.module === "stick-puck" && of.id === "schedule" && (
                <Group
                  name="Rinks"
                  action={
                    <Link
                      className="button button--quiet"
                      to="/settings/$section"
                      params={{ section: "ice-times" }}
                      search={scopedSearch(search, guild, { part: "rinks" })}
                      target="_blank"
                      rel="noopener"
                    >
                      Choose rinks
                      <ArrowUpRight aria-hidden size={16} />
                    </Link>
                  }
                >
                  {null}
                </Group>
              )}
            </Fragment>
          ))
        )}
        {conflicts.map((conflict) => (
          <div className="office-setup__clash" key={conflict.id}>
            <Notice tone="warning">
              Somebody else just set {conflict.label} to {conflict.saved}.
            </Notice>
            <div>
              <Button onClick={conflict.useSaved}>Use {conflict.saved}</Button>
              <Button onClick={conflict.keepMine}>Keep {conflict.mine}</Button>
            </div>
          </div>
        ))}
        {error && !conflicts.length ? (
          <Failure error={error as Error} fallback={COULDNT_SAVE} />
        ) : null}
        <Deck>
          {index > 0 ? (
            <Button
              disabled={busy}
              onClick={() => go(pages[index - 1]?.key ?? page.key, true)}
            >
              Back
            </Button>
          ) : (
            <MyAppsLink guild={guild} />
          )}
          <span />
          {page.key !== "switches" && (
            <Button
              disabled={busy || !!conflicts.length}
              onClick={() => void submit(true)}
            >
              Skip
            </Button>
          )}
          <Button
            variant="primary"
            data-focus="go"
            aria-busy={busy}
            disabled={busy || !!conflicts.length || invalid}
            onClick={() => void submit(false)}
          >
            {administrator ? "Continue" : "Save"}
          </Button>
        </Deck>
      </div>
      {ask && (
        <AnswerPane
          key={ask.key}
          ask={ask}
          beside={beside}
          unasked={asked === null}
          onClose={() => setAsked("")}
        />
      )}
      {leaving && (
        <ConfirmDialog
          title="Permanently leave shared equipment?"
          tone="danger"
          confirm="Leave permanently"
          onClose={() => setLeaving(undefined)}
          onConfirm={() => {
            setLeaving(undefined);
            void submit(false, leaving);
          }}
        >
          Leaving cannot be undone.
        </ConfirmDialog>
      )}
    </SetupPlace>
  );
}

function poolName(pool: Pool) {
  if (pool.value === "own") return "Own equipment";
  return (
    pool.sources.find((server) => server.id === pool.value)?.name ??
    "Choose equipment"
  );
}

/** What a finished zone says in a word or two. */
function zoneFact(key: PageKey, steps: StepView[], count: number) {
  if (key === "finish") return undefined;
  if (key === "switches") return `${count} on`;
  if (steps.every((step) => step.status === "skipped")) return "Skipped";
  const value = (id: string) =>
    steps.find((step) => id in step.values)?.values[id];
  if (key === "basics") {
    const zone = ZONES.find((item) => item.id === value("timeZone"));
    return zone?.name
      .split(" · ")
      .pop()
      ?.replace(/ Time$/, "");
  }
  if (key === "team") {
    const teams = steps.find((step) => step.id === "teams")?.progress?.total;
    return teams === undefined
      ? undefined
      : `${teams} ${teams === 1 ? "team" : "teams"}`;
  }
  if (key === "sharpening") {
    const passes = Number(value("cyclesPerBlade"));
    return passes ? `${passes} ${passes === 1 ? "pass" : "passes"}` : undefined;
  }
  const day =
    WEEKDAY_NAMES[Number(value("postDay")) as keyof typeof WEEKDAY_NAMES];
  const hour = value("postHour");
  return day && hour !== undefined && value("postDay") !== ""
    ? `${day.slice(0, 3)} ${hourName(Number(hour))}`
    : undefined;
}
