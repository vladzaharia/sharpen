import {
  keepPreviousData,
  useInfiniteQuery,
  useIsFetching,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  ChevronLeft,
  History,
  LogOut,
  Megaphone,
  Server,
  Users,
} from "lucide-react";
import {
  lazy,
  type ReactNode,
  Suspense,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import type { AccountSummary, PublicAccount } from "../src/accounts/directory";
import {
  ACCOUNTS_HEADING,
  ALLOW_HONE,
  AUDIT_REMOVED_METHOD,
  counted,
  MODULE_NAMES,
  NO_MATCHING_ACCOUNTS,
  SLOT_BADGE,
} from "../src/copy";
import { DELETION_REQUESTS, USER_REPORTS } from "../src/core/app-head";
import { APP_NAMES } from "../src/core/app-names";
import type {
  PlatformAudit,
  PlatformServer,
  PlatformSummary,
} from "../src/core/platform";
import { isReviewGuild } from "../src/core/review-scope";
import { CREDITS_NAME } from "../src/credits/catalog";
import { AppMark, AppNav } from "./apps/shell";
import { Crest, useChangeMotion } from "./brand";
import { ApiError, appHref, get, post } from "./client";
import { FilterBar, ListRow, RowList } from "./list";
import styles from "./platform.css?url";
import { FilmReview } from "./platform-film";
import { PrivateRead } from "./platform-read";
import { accessRefused } from "./query-client";
import { RowMenu, RowMenuItem } from "./row-menu";
import { SignInMethodsSection } from "./sign-in-methods";
import { useProductTheme } from "./theme";
import {
  Avatar,
  Badge,
  Button,
  ConfirmDialog,
  clearToasts,
  Empty,
  Field,
  IconButton,
  Notice,
  PageHeading,
  Pending,
  STATUS,
  Switch,
  toast,
  when,
} from "./ui";
import { useSignOut } from "./workspace";

const Promotions = lazy(() => import("./promotion/page"));

const moduleName = (id: string) =>
  (MODULE_NAMES as Record<string, string>)[id] ?? "Unknown module";
const PlatformUsage = lazy(() => import("./platform-credits"));
const serverHref = (id: string) => appHref(`/platform/servers/${id}`);

type Servers = {
  csrf: string;
  servers: PlatformServer[];
  next: string | null;
};
type Audit = { csrf: string; audit: PlatformAudit[] };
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
const auditQuery = () => ({
  refetchOnWindowFocus: "always" as const,
  queryKey: ["platform", "audit"],
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    get<Audit>("/api/platform/audit", { signal }),
});
const detailQuery = (id: string) => ({
  refetchOnWindowFocus: "always" as const,
  queryKey: ["platform", "server", id],
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    get<Detail>(`/api/platform/servers/${id}`, { signal }),
});

type Accounts = { csrf: string; accounts: AccountSummary[] };
type AccountRead = { csrf: string; account: PublicAccount };

const accountsQuery = (q: string) => ({
  refetchOnWindowFocus: "always" as const,
  queryKey: ["platform", "accounts", "list", q],
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    get<Accounts>(
      q
        ? `/api/platform/accounts?q=${encodeURIComponent(q)}`
        : "/api/platform/accounts",
      { signal },
    ),
  placeholderData: keepPreviousData,
});
const accountQuery = (id: string) => ({
  refetchOnWindowFocus: "always" as const,
  queryKey: ["platform", "accounts", "detail", id],
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    get<AccountRead>(`/api/platform/accounts/${id}`, { signal }),
});
const accountHref = (id: string) => appHref(`/platform/accounts/${id}`);
const avatarSrc = (id: string, hash?: string) =>
  hash ? `/avatars/${id}/${hash}.png` : undefined;

const nameOf = (server: Pick<PlatformServer, "id" | "name">) =>
  server.name ?? server.id;

function EmptyReport({ children }: { children: string }) {
  const client = useQueryClient();
  const current = { queryKey: ["platform"] };
  const fetching = useIsFetching(current);
  return (
    <Empty
      action={
        <Button
          disabled={fetching > 0}
          onClick={() => void client.invalidateQueries(current)}
        >
          Refresh
        </Button>
      }
    >
      {children}
    </Empty>
  );
}

function serverState(
  server: PlatformServer,
  paused = server.suspendedAt !== null,
) {
  const flags = [];
  if (server.removedAt !== null)
    flags.push({ label: "Removed", tone: "neutral" as const });
  if (paused) flags.push(STATUS.paused);
  return flags;
}

/** The same exceptions drive the directory filter and each server's Problems. */
function problems(summary: PlatformSummary | null) {
  const flags = [];
  if (summary?.modulesBroken.length) flags.push(STATUS["module-broken"]);
  if (summary?.failedPosts)
    flags.push({
      label: counted(summary.failedPosts, "failed post"),
      tone: STATUS["post-failed"].tone,
    });
  if (summary?.cantPost) flags.push(STATUS["cant-post"]);
  if (summary?.missingSlots)
    flags.push({
      label: "Missing channels or roles",
      tone: STATUS.missing.tone,
    });
  if (summary?.noticesRetrying)
    flags.push({
      label: `${counted(summary.noticesRetrying, "notice")} retrying`,
      tone: STATUS.retrying.tone,
    });
  return flags;
}

function ServerRow({ server }: { server: PlatformServer }) {
  const [state, ...states] = serverState(server);
  const issues = problems(server.summary);
  const flag = state ?? issues.shift();
  const name = nameOf(server);
  const status = useId();
  const meta = [
    server.summary &&
      `${counted(server.summary.modulesOn.length, "module")} on`,
    server.lastActivityAt && `Active ${when(server.lastActivityAt / 1000)}`,
    ...states.map((item) => item.label),
    issues.length > 1
      ? counted(issues.length, state ? "issue" : "more issue")
      : issues[0]?.label,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <ListRow
      name={name}
      className="list-row--wrap"
      meta={meta}
      lead={
        <Crest team={{ name, logoUrl: server.icon }} size={32} decorative />
      }
      badge={
        flag && (
          <span id={status}>
            <Badge tone={flag.tone}>{flag.label}</Badge>
          </span>
        )
      }
      open={
        <a href={serverHref(server.id)} aria-describedby={flag && status}>
          {null}
        </a>
      }
    />
  );
}

const normalize = (text: string) => text.trim().normalize("NFKC").toLowerCase();

function matchesStatus(server: PlatformServer, status: string) {
  switch (status) {
    case "issues":
      return problems(server.summary).length > 0;
    case "paused":
      return server.suspendedAt !== null;
    case "removed":
      return server.removedAt !== null;
    default:
      return true;
  }
}

function Directory({ pages, more }: { pages: Servers[]; more: boolean }) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const term = normalize(search);
  // A rename between pages can move the same server past the cursor.
  const records = new Map(
    pages.flatMap((page) =>
      page.servers.map((server) => [server.id, server] as const),
    ),
  );
  const filtered = Array.from(records.values()).filter(
    (server) =>
      matchesStatus(server, status) &&
      (normalize(nameOf(server)).includes(term) || server.id.includes(term)),
  );
  if (!records.size) return <EmptyReport>No servers yet.</EmptyReport>;
  return (
    <>
      <FilterBar
        tour="platform-filter"
        search={{
          value: search,
          onChange: setSearch,
          placeholder: "Name or ID",
        }}
        selects={[
          {
            label: "Status",
            value: status,
            onChange: setStatus,
            options: [
              { value: "issues", label: "Problems" },
              { value: "paused", label: "Paused" },
              { value: "removed", label: "Removed" },
            ],
            empty: "All",
          },
        ]}
      />
      {filtered.length ? (
        <RowList
          label="Servers"
          cells={{ lead: true, badge: true, last: true }}
        >
          {filtered.map((server) => (
            <ServerRow key={server.id} server={server} />
          ))}
        </RowList>
      ) : (
        <Empty
          action={
            <Button
              onClick={() => {
                setSearch("");
                setStatus("");
              }}
            >
              Clear filters
            </Button>
          }
        >
          {more
            ? `No matches in the first ${counted(records.size, "server")}.`
            : "No matching servers."}
        </Empty>
      )}
    </>
  );
}

function ServerList() {
  const query = useInfiniteQuery(serversQuery());
  return (
    <>
      <PageHeading title="Servers">
        <a className="button button--secondary" href={appHref(USER_REPORTS)}>
          Reports
        </a>
        <a
          className="button button--secondary"
          href={appHref(DELETION_REQUESTS)}
        >
          Deletion requests
        </a>
      </PageHeading>
      <PrivateRead query={query}>
        {({ pages }) => (
          <>
            <Directory pages={pages} more={query.hasNextPage} />
            {query.hasNextPage && (
              <div className="platform-more">
                <Button
                  disabled={query.isFetching}
                  onClick={() =>
                    void query.fetchNextPage({ cancelRefetch: false })
                  }
                >
                  Load more
                </Button>
                {query.isFetchingNextPage && <Pending />}
              </div>
            )}
          </>
        )}
      </PrivateRead>
    </>
  );
}

type Step = "suspend" | "resume" | "remove";
type ServerAction = Step | "film";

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
    confirm: "Remove",
  },
};

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="record record--pair">
      <span className="record-label">{label}</span>
      <span className="record-value">{children}</span>
    </div>
  );
}

function ServerDetail({ id }: { id: string }) {
  const query = useQuery(detailQuery(id));
  return (
    <>
      {!query.isSuccess && <PageHeading title="Server" />}
      <PrivateRead query={query}>
        {(detail) => (
          <DetailView
            key={JSON.stringify([
              detail.server.id,
              detail.server.name,
              detail.server.removedAt,
              detail.csrf,
            ])}
            detail={detail}
          />
        )}
      </PrivateRead>
    </>
  );
}

type Retry = "retry/posts" | "retry/notices";
type ServerWrite =
  | { action: Step | Retry; value?: string }
  | { action: "hone"; enabled: boolean };

function ServerConfirmation({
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

function ServerHeader({
  server,
  paused,
  resumed,
  busy,
  choose,
}: {
  server: PlatformServer;
  paused: boolean;
  resumed: boolean;
  busy: boolean;
  choose: (step: ServerAction) => void;
}) {
  const name = nameOf(server);
  const status = useChangeMotion<HTMLDivElement>(Number(paused), "receipt");
  const flags = serverState(server, paused);
  return (
    <div className="platform-server">
      <a
        className="button button--quiet platform-back"
        href={appHref("/platform")}
        aria-label="Back to servers"
      >
        <ChevronLeft size={18} aria-hidden /> <span>Servers</span>
      </a>
      <PageHeading
        title={name}
        leading={
          <Crest team={{ name, logoUrl: server.icon }} size={48} decorative />
        }
      />
      <div className="platform-tools" data-tour="platform-actions">
        <div ref={status} className="platform-status" aria-live="polite">
          {resumed && !paused && <span className="muted">Resumed</span>}
          {flags.map((flag) => (
            <Badge key={flag.label} tone={flag.tone}>
              {flag.label}
            </Badge>
          ))}
        </div>
        {paused && (
          <Button
            className="platform-resume"
            disabled={busy}
            onClick={() => choose("resume")}
          >
            Resume
          </Button>
        )}
        {server.removedAt === null && (
          <RowMenu label="Server actions" disabled={busy}>
            {!paused && (
              <RowMenuItem onClick={() => choose("suspend")}>Pause</RowMenuItem>
            )}
            {!isReviewGuild(server.id) && (
              <RowMenuItem
                render={
                  <a href={appHref(`/platform/servers/${server.id}/credits`)} />
                }
              >
                {CREDITS_NAME}
              </RowMenuItem>
            )}
            <RowMenuItem onClick={() => choose("film")}>
              Analysis review
            </RowMenuItem>
            <RowMenuItem destructive onClick={() => choose("remove")}>
              Remove Sharpen
            </RowMenuItem>
          </RowMenu>
        )}
      </div>
    </div>
  );
}

function Problems({
  summary,
  busy,
  retry,
  receipt,
}: {
  summary: PlatformSummary;
  busy: boolean;
  receipt: ReactNode;
  retry: (action: Retry) => void;
}) {
  const {
    failedPosts,
    noticesRetrying,
    cantPost,
    missingSlots,
    modulesBroken,
  } = summary;
  return (
    <section data-tour="platform-problems">
      <h2>Problems</h2>
      <div className="record-list">
        {failedPosts > 0 && <Row label="Failed posts">{failedPosts}</Row>}
        {noticesRetrying > 0 && (
          <Row label="Notices retrying">{noticesRetrying}</Row>
        )}
        {cantPost > 0 && <Row label={SLOT_BADGE["cant-post"]}>{cantPost}</Row>}
        {missingSlots > 0 && (
          <Row label="Missing channels and roles">{missingSlots}</Row>
        )}
        {modulesBroken.length > 0 && (
          <Row label="Broken modules">
            {modulesBroken.map(moduleName).join(", ")}
          </Row>
        )}
      </div>
      {(failedPosts > 0 || noticesRetrying > 0) && (
        <div className="platform-retry">
          {noticesRetrying > 0 && (
            <Button
              variant={failedPosts > 0 ? "secondary" : "primary"}
              disabled={busy}
              onClick={() => retry("retry/notices")}
            >
              Send notices again
            </Button>
          )}
          {failedPosts > 0 && (
            <Button
              variant="primary"
              disabled={busy}
              onClick={() => retry("retry/posts")}
            >
              Send posts again
            </Button>
          )}
        </div>
      )}
      {receipt}
    </section>
  );
}

function Summary({
  summary,
  league,
  lastReport,
  children,
}: {
  summary: PlatformSummary;
  league: Detail["league"];
  lastReport: boolean;
  children: ReactNode;
}) {
  return (
    <section data-tour="platform-summary">
      <h2>{lastReport ? "Last report" : "Summary"}</h2>
      <div className="record-list">
        <Row label="Teams">{summary.teams}</Row>
        <Row label="Sessions">{summary.sessions}</Row>
        <Row label="Last activity">
          {summary.lastInteractionAt
            ? when(summary.lastInteractionAt / 1000)
            : "—"}
        </Row>
        {league.map((source) => (
          <Row key={source.id} label={`${source.name} requests today`}>
            {source.sent} of {source.budget}
          </Row>
        ))}
        <Row label="Modules on">
          {summary.modulesOn.map(moduleName).join(", ") || "None"}
        </Row>
      </div>
      {children}
    </section>
  );
}

function DetailView({ detail }: { detail: Detail }) {
  const { server, live, league, csrf } = detail;
  const client = useQueryClient();
  const [step, setStep] = useState<ServerAction | null>(null);
  const writing = useRef(false);
  const summary = live ?? server.summary;
  const paused = live ? live.suspended : server.suspendedAt !== null;
  const queryKey = detailQuery(server.id).queryKey;
  const receiptScope = `platform:${server.id}`;
  const write = useMutation({
    mutationFn: (change: ServerWrite) =>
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
    onSuccess: async () => {
      setStep(null);
      await client.invalidateQueries({ queryKey: ["platform"] });
    },
    onError: async (error, { action }) => {
      if (accessRefused(error)) {
        // Retire the open action and its values before checking current access.
        await client.resetQueries({ queryKey });
        // A stale form can be refused even when the fresh read succeeds.
        if (client.getQueryData(queryKey))
          toast(error.message, "error", receiptScope);
      } else if (action === "hone") {
        toast(error.message, "error", receiptScope);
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
  const retry = write.variables?.action.startsWith("retry/");
  const receipt =
    retry &&
    (write.isPending ? (
      <Pending />
    ) : write.error ? (
      <Notice tone="error">{write.error.message}</Notice>
    ) : (
      <Notice>Trying again.</Notice>
    ));
  const stale =
    (step === "resume" && !paused) || (step === "suspend" && paused);
  useEffect(() => {
    if (stale) setStep(null);
  }, [stale]);
  function choose(next: ServerAction | null) {
    clearToasts(receiptScope);
    write.reset();
    setStep(next);
  }
  function submit(change: ServerWrite) {
    if (writing.current) return;
    writing.current = true;
    clearToasts(receiptScope);
    write.mutate(change);
  }
  return (
    <>
      <ServerHeader
        server={server}
        paused={paused}
        resumed={write.isSuccess && write.variables.action === "resume"}
        busy={write.isPending}
        choose={choose}
      />
      {summary ? (
        <div className="platform-reports">
          {problems(summary).length > 0 ? (
            <Problems
              summary={summary}
              busy={write.isPending}
              retry={(action) => submit({ action })}
              receipt={receipt}
            />
          ) : (
            receipt
          )}
          <Summary summary={summary} league={league} lastReport={!live}>
            {live && server.removedAt === null && (
              <Switch
                label={ALLOW_HONE}
                checked={live.honeEnabled}
                pending={write.isPending && write.variables.action === "hone"}
                disabled={write.isPending && write.variables.action !== "hone"}
                onCheckedChange={(enabled) =>
                  submit({ action: "hone", enabled })
                }
              />
            )}
          </Summary>
        </div>
      ) : (
        <EmptyReport>Nothing reported yet.</EmptyReport>
      )}
      {step === "film" ? (
        <FilmReview guild={server.id} close={() => choose(null)} />
      ) : (
        step &&
        !stale && (
          <ServerConfirmation
            server={server}
            action={step}
            busy={write.isPending}
            error={write.error}
            submit={(value) => submit({ action: step, value })}
            close={() => choose(null)}
          />
        )
      )}
    </>
  );
}

const ACTIONS: Record<string, string> = {
  "hone-on": "Turned on Hone",
  "hone-off": "Turned off Hone",
  "credit-grant": "Granted credits",
  "film-reconcile": "Counted an analysis reservation in full",
  suspend: "Paused",
  forget: "Cleared lineup data",
  resume: "Resumed",
  remove: "Removed",
  "remove-failed": "Remove failed",
  "retry-posts": "Retried posts",
  "retry-notices": "Retried notices",
  admin: "Used administrator access",
  "sign-out-everywhere": "Signed out everywhere",
  "remove-method": AUDIT_REMOVED_METHOD,
};

const actionLabel = (action: string) => ACTIONS[action] ?? "Unknown action";

function AuditRows({ audit }: { audit: PlatformAudit[] }) {
  const [search, setSearch] = useState("");
  if (!audit.length) return <EmptyReport>No actions yet.</EmptyReport>;
  const term = normalize(search);
  const matches = audit.filter((entry) =>
    [
      entry.name,
      entry.guildId,
      entry.accountId,
      entry.operatorId,
      actionLabel(entry.action),
    ].some((field) => field && normalize(field).includes(term)),
  );
  return (
    <>
      <FilterBar
        tour="platform-audit"
        search={{
          value: search,
          onChange: setSearch,
          placeholder: "Search audit",
        }}
      />
      {matches.length ? (
        <RowList label="Audit" cells={{ last: true }}>
          {matches.map((entry) => {
            const action = actionLabel(entry.action);
            return (
              <ListRow
                key={entry.id}
                className="list-row--wrap platform-event"
                name={
                  <>
                    <span>
                      {entry.name ?? entry.accountId ?? entry.guildId}
                    </span>
                    {entry.action === "remove-failed" ? (
                      <Badge tone="error">{action}</Badge>
                    ) : (
                      <span>{action}</span>
                    )}
                  </>
                }
                meta={
                  <>
                    <span>{when(entry.at / 1000)}</span>
                    <span>Operator {entry.operatorId}</span>
                  </>
                }
                open={
                  <a
                    href={
                      entry.accountId
                        ? accountHref(entry.accountId)
                        : serverHref(entry.guildId ?? "")
                    }
                  >
                    {null}
                  </a>
                }
              />
            );
          })}
        </RowList>
      ) : (
        <Empty
          action={<Button onClick={() => setSearch("")}>Clear search</Button>}
        >
          No matches in the latest {counted(audit.length, "action")}.
        </Empty>
      )}
    </>
  );
}

function AuditList() {
  const query = useQuery(auditQuery());
  return (
    <>
      <PageHeading title="Audit" />
      <PrivateRead query={query}>
        {({ audit }) => <AuditRows audit={audit} />}
      </PrivateRead>
    </>
  );
}

function AccountRows({
  accounts,
  searching,
  clear,
}: {
  accounts: AccountSummary[];
  searching: boolean;
  clear: () => void;
}) {
  if (!accounts.length)
    return searching ? (
      <Empty action={<Button onClick={clear}>Clear search</Button>}>
        {NO_MATCHING_ACCOUNTS}
      </Empty>
    ) : (
      <EmptyReport>No accounts yet.</EmptyReport>
    );
  return (
    <RowList label={ACCOUNTS_HEADING} cells={{ lead: true, last: true }}>
      {accounts.map((account) => (
        <ListRow
          key={account.discordId}
          name={account.name}
          meta={account.discordId}
          lead={
            <Avatar
              name={account.name}
              size={32}
              src={avatarSrc(account.discordId, account.avatar)}
            />
          }
          open={<a href={accountHref(account.discordId)}>{null}</a>}
        />
      ))}
    </RowList>
  );
}

function AccountList() {
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const term = text.trim().slice(0, 100);
  useEffect(() => {
    const timer = setTimeout(() => setQ(term), 250);
    return () => clearTimeout(timer);
  }, [term]);
  const query = useQuery(accountsQuery(q));
  return (
    <>
      <PageHeading title={ACCOUNTS_HEADING} />
      <FilterBar
        search={{
          value: text,
          onChange: setText,
          placeholder: "Name or Discord ID",
        }}
      />
      <PrivateRead query={query}>
        {({ accounts }) => (
          <AccountRows
            accounts={accounts}
            searching={q !== ""}
            clear={() => {
              setText("");
              setQ("");
            }}
          />
        )}
      </PrivateRead>
    </>
  );
}

function AccountView({ csrf, account }: AccountRead) {
  return (
    <div className="staff-profile platform-account" data-compact>
      <PageHeading
        title={account.name}
        leading={
          <Avatar
            name={account.name}
            size={40}
            src={avatarSrc(account.discordId, account.avatar)}
          />
        }
      />
      <div className="record-list">
        <Row label="Discord ID">{account.discordId}</Row>
      </div>
      <SignInMethodsSection
        name={account.name}
        account={account}
        path={`/api/platform/accounts/${account.discordId}/sign-out`}
        removePath={`/api/platform/accounts/${account.discordId}/remove`}
        guild=""
        csrf={csrf}
        body={{}}
        invalidate={["platform", "accounts"]}
      />
    </div>
  );
}

function AccountDetail({ id }: { id: string }) {
  const query = useQuery(accountQuery(id));
  if (
    query.isError &&
    query.error instanceof ApiError &&
    query.error.status === 404
  )
    return (
      <>
        <PageHeading title="Account" />
        <Empty
          action={
            <a
              className="button button--primary"
              href={appHref("/platform/accounts")}
            >
              {ACCOUNTS_HEADING}
            </a>
          }
        >
          No account with this Discord ID.
        </Empty>
      </>
    );
  return (
    <>
      {!query.isSuccess && <PageHeading title="Account" />}
      <PrivateRead query={query}>
        {(read) => <AccountView key={read.csrf} {...read} />}
      </PrivateRead>
    </>
  );
}

export function PlatformApp() {
  useProductTheme("dashboard", null);
  const path = location.pathname.replace(/\/$/, "");
  const detail = /^\/platform\/servers\/(\d{17,20})$/.exec(path)?.[1];
  const credits = /^\/platform\/servers\/(\d{17,20})\/credits$/.exec(path)?.[1];
  const promotion = path === "/platform/promotion";
  const audit = path === "/platform/audit";
  const account = /^\/platform\/accounts\/(\d{17,20})$/.exec(path)?.[1];
  const accounts = path === "/platform/accounts" || account !== undefined;
  const { pending: leaving, signOut } = useSignOut();
  const client = useQueryClient();
  useEffect(() => {
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) void client.resetQueries({ queryKey: ["platform"] });
    };
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, [client]);
  return (
    <div className="office platform">
      <link rel="stylesheet" href={styles} precedence="office-platform" />
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="app-header">
        <a
          className="app-wordmark"
          href={appHref("/platform")}
          aria-label={APP_NAMES.dashboard}
        >
          <AppMark app="dashboard" />
        </a>
        <AppNav label="Pages">
          <a
            href={appHref("/platform")}
            aria-current={
              !audit && !accounts && !promotion ? "page" : undefined
            }
          >
            <Server size={18} aria-hidden /> Servers
          </a>
          <a
            href={appHref("/platform/accounts")}
            aria-current={accounts ? "page" : undefined}
          >
            <Users size={18} aria-hidden /> {ACCOUNTS_HEADING}
          </a>
          <a
            href={appHref("/platform/audit")}
            aria-current={audit ? "page" : undefined}
          >
            <History size={18} aria-hidden /> Audit
          </a>
          <a
            href={appHref("/platform/promotion")}
            aria-current={promotion ? "page" : undefined}
          >
            <Megaphone size={18} aria-hidden /> Promotions
          </a>
        </AppNav>
        <div className="app-identity">
          <IconButton
            label="Sign out"
            variant="quiet"
            disabled={leaving}
            onClick={signOut}
          >
            <LogOut size={18} aria-hidden />
          </IconButton>
        </div>
      </header>
      <main id="main" className="app-content" tabIndex={-1}>
        {detail ? (
          <ServerDetail id={detail} />
        ) : credits ? (
          <Suspense fallback={<Pending page />}>
            <PlatformUsage guild={credits} />
          </Suspense>
        ) : account ? (
          <AccountDetail id={account} />
        ) : path === "/platform/accounts" ? (
          <AccountList />
        ) : audit ? (
          <AuditList />
        ) : promotion ? (
          <Suspense fallback={<Pending page />}>
            <Promotions />
          </Suspense>
        ) : (
          <ServerList />
        )}
      </main>
    </div>
  );
}
