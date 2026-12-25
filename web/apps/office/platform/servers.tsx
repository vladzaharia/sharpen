import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  Badge,
  Button,
  Chips,
  ConfirmDialog,
  clearToasts,
  DataTable,
  Empty,
  Fault,
  Field,
  Notice,
  Pending,
  SearchField,
  Switch,
  toast,
} from "../../../../packages/ui/src";
import {
  ALLOW_HONE,
  counted,
  FIND_SERVER,
  MODULE_NAMES,
  SLOT_BADGE,
} from "../../../../src/copy";
import type {
  PlatformServer,
  PlatformSummary,
} from "../../../../src/core/platform";
import { isReviewGuild } from "../../../../src/core/review-scope";
import { CREDITS_NAME } from "../../../../src/credits/catalog";
import { Crest } from "../../../brand";
import { appHref, get, post } from "../../../client";
import { PrivateRead } from "../../../platform-read";
import { accessRefused } from "../../../query-client";
import { Task } from "../../../shell/side";
import { Sign } from "../../../shell/sign";
import { STATUS } from "../../../ui";
import { lately } from "./days";
import { FilmReview } from "./film";
import { CopyRow, Facts, Refreshable, Screen, useGo } from "./parts";

type Servers = {
  csrf: string;
  servers: PlatformServer[];
  next: string | null;
  /** Servers the last pass of Discord's list could not account for. */
  held?: { gen: number; missing: number } | null;
};
type Detail = {
  csrf: string;
  server: PlatformServer;
  live: (PlatformSummary & { suspended: boolean; honeEnabled: boolean }) | null;
  league: { id: string; name: string; sent: number; budget: number }[];
};

const serversQuery = () => ({
  refetchOnWindowFocus: "always" as const,
  queryKey: ["platform", "servers"],
  queryFn: ({
    pageParam,
    signal,
  }: {
    pageParam: string | null;
    signal: AbortSignal;
  }) =>
    get<Servers>(
      pageParam
        ? `/api/platform/servers?after=${encodeURIComponent(pageParam)}`
        : "/api/platform/servers",
      { signal },
    ),
  initialPageParam: null as string | null,
  getNextPageParam: (last: Servers) => last.next,
});
const detailQuery = (id: string) => ({
  refetchOnWindowFocus: "always" as const,
  queryKey: ["platform", "server", id],
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    get<Detail>(`/api/platform/servers/${id}`, { signal }),
});

const moduleName = (id: string) =>
  (MODULE_NAMES as Record<string, string>)[id] ?? "Unknown module";
const nameOf = (server: PlatformServer) => server.name ?? server.id;

/** The same exceptions drive the directory filter and each server's Problems. */
function problems(summary: PlatformSummary | null) {
  const found: { label: string; tone: string }[] = [];
  if (summary?.modulesBroken.length) found.push(STATUS["module-broken"]);
  if (summary?.failedPosts)
    found.push({
      label: counted(summary.failedPosts, "failed post"),
      tone: STATUS["post-failed"].tone,
    });
  if (summary?.cantPost) found.push(STATUS["cant-post"]);
  if (summary?.missingSlots)
    found.push({
      label: "Missing channels or roles",
      tone: STATUS.missing.tone,
    });
  if (summary?.noticesRetrying)
    found.push({
      label: `${counted(summary.noticesRetrying, "notice")} retrying`,
      tone: STATUS.retrying.tone,
    });
  return found;
}

type Step = "suspend" | "resume" | "remove";
type Retry = "retry/posts" | "retry/notices";
type Change =
  | { action: Retry }
  | { action: Step; value: string }
  | { action: "hone"; enabled: boolean };

const COPY: Record<Step, { title: string; body: string; confirm: string }> = {
  suspend: {
    title: "Pause",
    body: "Sharpen stops answering and posting here until you resume.",
    confirm: "Pause",
  },
  resume: {
    title: "Resume",
    body: "Sharpen answers and posts here again.",
    confirm: "Resume",
  },
  remove: {
    title: "Remove Sharpen from",
    body: "The server is paused and Sharpen leaves. Its data is kept. Add Sharpen again, then resume.",
    confirm: "Remove Sharpen",
  },
};
const DONE: Record<Step, (name: string) => string> = {
  suspend: (name) => `${name} paused`,
  resume: (name) => `${name} resumed`,
  remove: (name) => `Sharpen left ${name}`,
};

/** Every write to one server, one at a time. */
function useServerWrite(
  server: PlatformServer,
  csrf: string,
  done: () => void,
) {
  const client = useQueryClient();
  const writing = useRef(false);
  const queryKey = detailQuery(server.id).queryKey;
  const scope = `platform:${server.id}`;
  const write = useMutation({
    mutationFn: (change: Change) =>
      post<unknown>(
        `/api/platform/servers/${server.id}/${change.action}`,
        "",
        csrf,
        change.action === "hone"
          ? { enabled: change.enabled }
          : change.action === "suspend" || change.action === "remove"
            ? { name: change.value }
            : {},
      ),
    onSuccess: async (_, { action }) => {
      done();
      if (action === "suspend" || action === "resume" || action === "remove")
        toast(DONE[action](nameOf(server)), undefined, scope);
      await client.invalidateQueries({ queryKey: ["platform"] });
    },
    onError: async (error, { action }) => {
      if (accessRefused(error)) {
        // Retire the open action and its values before checking current access.
        // The list beside it names servers too, so it is read again with it.
        await Promise.all([
          client.resetQueries({ queryKey }),
          client.invalidateQueries({ queryKey: serversQuery().queryKey }),
        ]);
        // A stale form can be refused even when the fresh read succeeds.
        if (client.getQueryData(queryKey)) toast(error.message, "error", scope);
      } else if (action === "hone") {
        toast(error.message, "error", scope);
        await client.invalidateQueries({ queryKey });
      } else if (action === "remove" || action === "suspend") {
        // The server may have been renamed. A failed departure can also
        // pause it. Keep the typed value for the same server and grant.
        await client.invalidateQueries({ queryKey });
      }
    },
    onSettled: () => {
      writing.current = false;
    },
  });
  return {
    write,
    clear() {
      clearToasts(scope);
      write.reset();
    },
    submit(change: Change) {
      if (writing.current) return;
      writing.current = true;
      clearToasts(scope);
      write.mutate(change);
    },
  };
}

function Confirmation({
  server,
  action,
  busy,
  error,
  submit,
  close,
}: {
  server: PlatformServer;
  action: Step;
  busy: boolean;
  error: Error | null;
  submit: (value: string) => void;
  close: () => void;
}) {
  const [typed, setTyped] = useState("");
  const [blurred, setBlurred] = useState(false);
  const name = nameOf(server);
  const text = COPY[action];
  const value = typed.trim();
  const matches = action === "resume" || value === name;
  const invalid = !matches && (blurred || !name.startsWith(value));
  return (
    <ConfirmDialog
      title={`${text.title} ${server.name ?? "this server"}?`}
      confirm={text.confirm}
      tone={action === "remove" ? "danger" : "primary"}
      busy={busy}
      disabled={!matches}
      error={error}
      onConfirm={() => {
        if (matches) submit(value);
      }}
      onClose={close}
    >
      {!server.name && <strong>{server.id}</strong>}
      <p>{text.body}</p>
      {action !== "resume" && (
        <Field
          label={server.name ? "Server name" : "Server ID"}
          error={
            invalid
              ? server.name
                ? "Type the server name."
                : "Type the server ID."
              : null
          }
        >
          <input
            value={typed}
            autoComplete="off"
            spellCheck={false}
            disabled={busy}
            onBlur={() => setBlurred(true)}
            onChange={(event) => {
              setTyped(event.target.value);
              setBlurred(false);
            }}
          />
        </Field>
      )}
      {busy && <Pending />}
    </ConfirmDialog>
  );
}

const face = (server: PlatformServer, size = 28) => (
  <Crest
    team={{ name: nameOf(server), logoUrl: server.icon }}
    size={size}
    decorative
  />
);

/** What is wrong with a server and the one thing that mends it, in its own row. */
function Problem({
  server,
  csrf,
  first,
}: {
  server: PlatformServer;
  csrf: string;
  first: boolean;
}) {
  // A phone has no column for the teams, so the line says them.
  const teams = server.summary
    ? counted(server.summary.teams, "team")
    : undefined;
  const [asked, setAsked] = useState(false);
  const { write, submit, clear } = useServerWrite(server, csrf, () =>
    setAsked(false),
  );
  const paused = server.suspendedAt !== null;
  const summary = server.summary;
  const retry: Retry | undefined = summary?.failedPosts
    ? "retry/posts"
    : summary?.noticesRetrying
      ? "retry/notices"
      : undefined;
  const [fault, ...rest] = problems(summary);
  const said = [
    paused ? `Paused since ${lately(server.suspendedAt ?? 0)}` : undefined,
    fault && `${fault.label}${rest.length > 0 ? ` +${rest.length}` : ""}`,
  ].filter(Boolean);
  if (!said.length)
    return teams ? <span className="platform-phone">{teams}</span> : null;
  return (
    // The row opens the server; nothing pressed here, or in the dialog, does.
    // biome-ignore lint/a11y/noStaticElementInteractions: it only keeps presses in
    <span
      className="platform-fix"
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <span className="platform-problem">
        {/* The fault is one piece of text, apart from what only a phone adds. */}
        <span>
          {write.error && write.variables?.action.startsWith("retry/")
            ? write.error.message
            : said.join(". ")}
        </span>
        {teams && <span className="platform-phone"> · {teams}</span>}
      </span>
      {paused ? (
        <Button
          variant={first ? "primary" : "secondary"}
          disabled={write.isPending}
          onClick={() => {
            clear();
            setAsked(true);
          }}
        >
          Resume
        </Button>
      ) : (
        retry && (
          <Button
            variant={first ? "primary" : "secondary"}
            disabled={write.isPending}
            onClick={() => submit({ action: retry })}
          >
            {write.isSuccess
              ? "Retry requested"
              : retry === "retry/posts"
                ? "Retry posts"
                : "Retry notices"}
          </Button>
        )
      )}
      {asked && paused && (
        <Confirmation
          server={server}
          action="resume"
          busy={write.isPending}
          error={write.error}
          submit={(value) => submit({ action: "resume", value })}
          close={() => setAsked(false)}
        />
      )}
    </span>
  );
}

type Filter = "all" | "issues" | "paused" | "removed";
const matches = (server: PlatformServer, filter: Filter) =>
  filter === "issues"
    ? problems(server.summary).length > 0
    : filter === "paused"
      ? server.suspendedAt !== null
      : filter === "removed"
        ? server.removedAt !== null
        : true;
const needs = (server: PlatformServer) =>
  server.removedAt === null &&
  (server.suspendedAt !== null || problems(server.summary).length > 0);

const normalized = (value: string) => value.normalize("NFKC").toLowerCase();

/** Too many servers gone from Discord's list at once: an operator says whether to believe it. */
function Missing({
  held,
  csrf,
}: {
  held: NonNullable<Servers["held"]>;
  csrf: string;
}) {
  const client = useQueryClient();
  const confirm = useMutation({
    mutationFn: () =>
      post<unknown>("/api/platform/gone", "", csrf, { gen: held.gen }),
    onError: (error) => toast(error.message, "error", "platform:gone"),
    onSettled: () => client.invalidateQueries({ queryKey: ["platform"] }),
  });
  return (
    <ul className="platform-faults">
      <Fault
        tone="warning"
        name={`${counted(held.missing, "server")} missing from Discord`}
        action={
          <Button disabled={confirm.isPending} onClick={() => confirm.mutate()}>
            {held.missing === 1
              ? "This server is really gone"
              : "These servers are really gone"}
          </Button>
        }
      />
    </ul>
  );
}

function Directory({
  pages,
  opened,
  more,
  loading,
  load,
}: {
  pages: Servers[];
  opened?: string;
  more: boolean;
  loading: boolean;
  load: () => void;
}) {
  const go = useGo();
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const all = [
    ...new Map(
      pages.flatMap((page) => page.servers).map((item) => [item.id, item]),
    ).values(),
  ];
  const csrf = pages.at(-1)?.csrf ?? "";
  const q = normalized(search.trim());
  const shown = all.filter(
    (server) =>
      matches(server, filter) &&
      (!q ||
        normalized(nameOf(server)).includes(q) ||
        server.id.includes(search.trim())),
  );
  const count = (value: Filter) =>
    all.filter((server) => matches(server, value)).length;
  const chips = (
    [
      ["issues", "Problems"],
      ["paused", "Paused"],
      ["removed", "Removed"],
    ] as const
  ).flatMap(([value, label]) =>
    count(value) || filter === value
      ? [{ value, label, count: count(value) }]
      : [],
  );
  // What needs a hand stands first, and only the first of its buttons leads.
  const listed = [...shown].sort((a, b) => Number(needs(b)) - Number(needs(a)));
  const lead = listed.find(
    (server) =>
      needs(server) &&
      (server.suspendedAt !== null ||
        server.summary?.failedPosts ||
        server.summary?.noticesRetrying),
  )?.id;
  const open = (id: string) => go(`/platform/servers/${id}`, true);
  const clear = () => {
    setFilter("all");
    setSearch("");
  };
  const loadMore = more && (
    <Button disabled={loading} onClick={load}>
      {loading ? "Loading" : "Load more"}
    </Button>
  );
  if (!all.length && !more)
    return (
      <Refreshable sign={<Sign of="servers" />}>No servers yet</Refreshable>
    );
  return (
    <>
      {pages[0]?.held && <Missing held={pages[0].held} csrf={csrf} />}
      <search className="platform-bar">
        <SearchField
          label={FIND_SERVER}
          hideLabel
          placeholder={FIND_SERVER}
          value={search}
          onChange={(event) => setSearch(event.currentTarget.value)}
        />
        <Chips<Filter>
          label="Show"
          single
          options={[
            { value: "all", label: "All", count: all.length },
            ...chips,
          ]}
          value={[filter]}
          onChange={([next]) => setFilter(next ?? "all")}
        />
      </search>
      <section
        className="platform-section platform-servers"
        aria-label="Servers"
      >
        {shown.length ? (
          <DataTable
            label="Servers"
            size={10000}
            columns={[
              { key: "server", label: "Server" },
              { key: "problems", label: "Problems", long: true, width: "36%" },
              { key: "modulesOn", label: "Modules", extra: true, width: "18%" },
              { key: "teams", label: "Teams", num: true },
              { key: "sessions", label: "Sessions", num: true, extra: true },
              { key: "active", label: "Last active", extra: true },
            ]}
            onOpen={(id) => open(String(id))}
            rows={listed.map((server) => {
              const summary = server.summary;
              return {
                id: server.id,
                name: nameOf(server),
                current: server.id === opened,
                cells: [
                  <a
                    key="name"
                    className="platform-who"
                    href={appHref(`/platform/servers/${server.id}`)}
                    onClick={(event) => {
                      if (event.metaKey || event.ctrlKey || event.shiftKey)
                        return;
                      event.preventDefault();
                      event.stopPropagation();
                      open(server.id);
                    }}
                  >
                    {face(server)}
                    <span>
                      <span className="platform-name">
                        <bdi>{nameOf(server)}</bdi>
                        {server.removedAt !== null && <Badge>Removed</Badge>}
                      </span>
                      {search && /^\d+$/.test(search.trim()) && (
                        <small>{server.id}</small>
                      )}
                    </span>
                  </a>,
                  <Problem
                    key="problems"
                    server={server}
                    csrf={csrf}
                    first={server.id === lead}
                  />,
                  <span key="modulesOn" className="platform-line">
                    {summary?.modulesOn.map(moduleName).join(", ")}
                  </span>,
                  summary?.teams ?? "",
                  summary?.sessions ?? "",
                  summary?.lastInteractionAt
                    ? lately(summary.lastInteractionAt)
                    : "",
                ],
              };
            })}
          />
        ) : (
          <Empty
            action={
              <>
                {loadMore}
                <Button onClick={clear}>Clear filters</Button>
              </>
            }
          >
            No matching servers
          </Empty>
        )}
        {more && shown.length > 0 && (
          <div className="platform-more">{loadMore}</div>
        )}
      </section>
    </>
  );
}

function Server({ detail, film }: { detail: Detail; film: () => void }) {
  const { server, live, league, csrf } = detail;
  const go = useGo();
  const [step, setStep] = useState<Step | null>(null);
  const [honeOff, setHoneOff] = useState(false);
  const { write, submit, clear } = useServerWrite(server, csrf, () => {
    setStep(null);
    setHoneOff(false);
  });
  const summary = live ?? server.summary;
  const paused = live ? live.suspended : server.suspendedAt !== null;
  const gone = server.removedAt !== null;
  const stale =
    (step === "resume" && !paused) || (step === "suspend" && paused);
  useEffect(() => {
    if (stale) setStep(null);
  }, [stale]);
  const choose = (next: Step) => {
    clear();
    setStep(next);
  };
  const retried = write.variables?.action.startsWith("retry/")
    ? write.variables.action
    : undefined;
  const retryButton = (action: Retry, label: string) => (
    <Button
      disabled={write.isPending || (write.isSuccess && retried === action)}
      onClick={() => submit({ action })}
    >
      {write.isSuccess && retried === action ? "Retry requested" : label}
    </Button>
  );
  const troubles = summary
    ? [
        summary.failedPosts > 0 && {
          name: counted(summary.failedPosts, "failed post"),
          action: retryButton("retry/posts", "Retry posts"),
          tone: "error" as const,
        },
        summary.noticesRetrying > 0 && {
          name: `${counted(summary.noticesRetrying, "notice")} retrying`,
          action: retryButton("retry/notices", "Retry notices"),
          tone: "warning" as const,
        },
        summary.cantPost > 0 && {
          name: `${SLOT_BADGE["cant-post"]}: ${summary.cantPost}`,
          tone: "warning" as const,
        },
        summary.missingSlots > 0 && {
          name: `Missing channels and roles: ${summary.missingSlots}`,
          tone: "warning" as const,
        },
        summary.modulesBroken.length > 0 && {
          name: `Broken modules: ${summary.modulesBroken.map(moduleName).join(", ")}`,
          tone: "error" as const,
        },
      ].filter((item) => !!item)
    : [];
  return (
    <div className="office-platform platform-pane">
      <div className="platform-glance">
        {face(server, 48)}
        {summary && (
          <Facts
            row
            items={[
              ["Teams", summary.teams],
              ["Sessions", summary.sessions],
              [
                live ? "Last active" : "Last report",
                summary.lastInteractionAt
                  ? lately(summary.lastInteractionAt)
                  : "—",
              ],
            ]}
          />
        )}
      </div>
      {!summary && <Refreshable>Nothing reported yet</Refreshable>}
      {troubles.length > 0 && (
        <ul className="platform-faults">
          {troubles.map((item) => (
            <Fault
              key={item.name}
              tone={item.tone}
              name={item.name}
              action={"action" in item ? item.action : undefined}
            />
          ))}
        </ul>
      )}
      {retried && write.isPending && <Pending />}
      {retried && write.error && (
        <Notice tone="error">{write.error.message}</Notice>
      )}
      {(!gone || (live && !gone)) && (
        <section className="platform-section" aria-label="Server actions">
          {live && !gone && <h3>Hone</h3>}
          {live && !gone && (
            <Switch
              label={ALLOW_HONE}
              checked={live.honeEnabled}
              pending={write.isPending && write.variables.action === "hone"}
              disabled={write.isPending && write.variables.action !== "hone"}
              onCheckedChange={(enabled) => {
                if (enabled) submit({ action: "hone", enabled });
                else {
                  clear();
                  setHoneOff(true);
                }
              }}
            />
          )}
          <div className="platform-nav">
            {!isReviewGuild(server.id) && (
              <button
                type="button"
                onClick={() => go(`/platform/servers/${server.id}/credits`)}
              >
                {CREDITS_NAME} <ChevronRight size={18} aria-hidden />
              </button>
            )}
            <button type="button" onClick={film}>
              Analysis review <ChevronRight size={18} aria-hidden />
            </button>
          </div>
        </section>
      )}
      <section className="platform-section" aria-labelledby="server-facts">
        <h3 id="server-facts">Server</h3>
        {summary && (
          <Facts
            items={[
              [
                "Modules on",
                summary.modulesOn.map(moduleName).join(", ") || "None",
              ],
              ...league.map((source): [string, string] => [
                `${source.name} requests today`,
                `${source.sent} of ${source.budget}`,
              ]),
            ]}
          />
        )}
        <CopyRow label="Server ID" value={server.id} />
      </section>
      {(!gone || paused) && (
        <div className="platform-ends">
          {paused ? (
            <Button
              variant="primary"
              disabled={write.isPending}
              onClick={() => choose("resume")}
            >
              Resume
            </Button>
          ) : (
            <Button
              disabled={write.isPending}
              onClick={() => choose("suspend")}
            >
              Pause
            </Button>
          )}
          {!gone && (
            <Button
              variant="danger"
              disabled={write.isPending}
              onClick={() => choose("remove")}
            >
              Remove Sharpen
            </Button>
          )}
          {paused && (
            <p className="platform-paused">
              {server.suspendedAt === null
                ? STATUS.paused.label
                : `Paused since ${lately(server.suspendedAt)}`}
            </p>
          )}
        </div>
      )}
      {step && !stale && (
        <Confirmation
          server={server}
          action={step}
          busy={write.isPending}
          error={write.error}
          submit={(value) => submit({ action: step, value })}
          close={() => setStep(null)}
        />
      )}
      {honeOff && (
        <ConfirmDialog
          title={`Turn off Hone for ${nameOf(server)}?`}
          confirm="Turn off"
          tone="danger"
          busy={write.isPending}
          onConfirm={() => submit({ action: "hone", enabled: false })}
          onClose={() => setHoneOff(false)}
        />
      )}
    </div>
  );
}

function ServerPane({ id }: { id: string }) {
  const go = useGo();
  const query = useQuery(detailQuery(id));
  const [film, setFilm] = useState(false);
  const server = query.data?.server;
  // The list knows the name already. Without it the place for it waits, so that
  // no other title is read first.
  const list = useInfiniteQuery(serversQuery()).data?.pages;
  const known =
    server ??
    list?.flatMap((page) => page.servers).find((listed) => listed.id === id);
  return (
    <>
      <Task
        links
        title={known ? nameOf(known) : query.isError ? "Server" : ""}
        fact={server && server.removedAt !== null ? "Removed" : undefined}
        onClose={() => go("/platform", true)}
      >
        <PrivateRead query={query} what="the server">
          {(detail) => (
            <Server
              key={detail.server.id}
              detail={detail}
              film={() => setFilm(true)}
            />
          )}
        </PrivateRead>
      </Task>
      {film && <FilmReview guild={id} close={() => setFilm(false)} />}
    </>
  );
}

export function ServersPage({ open }: { open?: string }) {
  const query = useInfiniteQuery(serversQuery());
  const unread = new Set(
    query.data?.pages.flatMap((page) => page.servers).filter(needs),
  ).size;
  return (
    <Screen
      title="Servers"
      sign={<Sign of="servers" />}
      fact={unread > 0 ? `${unread} to fix` : undefined}
    >
      <PrivateRead query={query} what="servers">
        {(data) => (
          <Directory
            pages={data.pages}
            opened={open}
            more={query.hasNextPage}
            loading={query.isFetchingNextPage}
            load={() => void query.fetchNextPage({ cancelRefetch: false })}
          />
        )}
      </PrivateRead>
      {open && <ServerPane key={open} id={open} />}
    </Screen>
  );
}
