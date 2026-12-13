import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { History, LogOut, Pause, Play, RotateCw, Server } from "lucide-react";
import { type ReactNode, useState } from "react";
import { counted, MODULE_NAMES, SLOT_BADGE } from "../src/copy";
import { APP_NAMES } from "../src/core/app-names";
import type {
  PlatformAudit,
  PlatformServer,
  PlatformSummary,
} from "../src/core/platform";
import { AppMark, AppNav } from "./apps/shell";
import { Crest, useChangeMotion } from "./brand";
import { ApiError, appHref, get, post } from "./client";
import { QueryContent } from "./dashboard";
import { ListRow, RowList } from "./list";
import { accessLost } from "./query-client";
import {
  Badge,
  Button,
  ConfirmDialog,
  Empty,
  Field,
  IconButton,
  PageHeading,
  Panel,
  STATUS,
  StatusBadge,
  toast,
  when,
} from "./ui";
import { ExternalLink, useSignOut } from "./workspace";

const moduleName = (id: string) =>
  (MODULE_NAMES as Record<string, string>)[id] ?? "Unknown module";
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
  live: (PlatformSummary & { suspended: boolean }) | null;
  league: { id: string; name: string; sent: number; budget: number }[];
};

const serversQuery = () => ({
  refetchOnWindowFocus: "always" as const,
  queryKey: ["platform", "servers"],
  queryFn: ({ pageParam }: { pageParam: string | null }) =>
    get<Servers>(
      pageParam
        ? `/api/platform/servers?after=${encodeURIComponent(pageParam)}`
        : "/api/platform/servers",
    ),
  initialPageParam: null as string | null,
  getNextPageParam: (last: Servers) => last.next,
});
const auditQuery = () => ({
  refetchOnWindowFocus: "always" as const,
  queryKey: ["platform", "audit"],
  queryFn: () => get<Audit>("/api/platform/audit"),
});
const detailQuery = (id: string) => ({
  refetchOnWindowFocus: "always" as const,
  queryKey: ["platform", "server", id],
  queryFn: () => get<Detail>(`/api/platform/servers/${id}`),
});

const nameOf = (server: Pick<PlatformServer, "id" | "name">) =>
  server.name ?? server.id;

/** Platform pages are private even to the sign-in router. Keep the tab and
 * recheck it when the operator returns from signing in. */
function accessAction(error: Error | null) {
  if (!(error instanceof ApiError)) return;
  if (error.status === 401)
    return (
      <ExternalLink
        className="button button--primary"
        href={appHref("/signin")}
      >
        Sign in
      </ExternalLink>
    );
  if (error.status === 404)
    return (
      <a className="button button--primary" href={appHref("/platform")}>
        Servers
      </a>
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

/** The row keeps secondary issues in its description. Details have a dedicated Problems panel. */
function serverFlags(server: PlatformServer) {
  const flags = serverState(server);
  const summary = server.summary;
  if (summary?.modulesBroken.length) flags.push(STATUS["module-broken"]);
  if (summary?.failedPosts)
    flags.push({
      label: counted(summary.failedPosts, "failed post"),
      tone: STATUS["post-failed"].tone,
    });
  if (summary?.cantPost) flags.push(STATUS["cant-post"]);
  return flags;
}

function ServerRow({ server }: { server: PlatformServer }) {
  const [flag, ...other] = serverFlags(server);
  const name = nameOf(server);
  const meta = [
    server.summary &&
      `${counted(server.summary.modulesOn.length, "module")} on`,
    server.lastActivityAt && `Active ${when(server.lastActivityAt / 1000)}`,
    ...other.map((item) => item.label),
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
      badge={flag && <Badge tone={flag.tone}>{flag.label}</Badge>}
      open={<a href={serverHref(server.id)}>{null}</a>}
    />
  );
}

function ServerList() {
  const query = useInfiniteQuery(serversQuery());
  const servers = query.data?.pages.flatMap((page) => page.servers) ?? [];
  return (
    <>
      <PageHeading title="Servers" />
      <QueryContent query={query} accessAction={accessAction(query.error)}>
        {() =>
          servers.length === 0 ? (
            <Empty>No servers yet.</Empty>
          ) : (
            <>
              <RowList
                label="Servers"
                cells={{ lead: true, badge: true, last: true }}
              >
                {servers.map((server) => (
                  <ServerRow key={server.id} server={server} />
                ))}
              </RowList>
              {query.hasNextPage && (
                <Button
                  className="platform-more"
                  disabled={query.isFetchingNextPage}
                  onClick={() => void query.fetchNextPage()}
                >
                  Load more
                </Button>
              )}
            </>
          )
        }
      </QueryContent>
    </>
  );
}

type Step = "suspend" | "resume" | "remove";

const COPY: Record<
  Step,
  { title: string; body: string; confirm: string; done: string }
> = {
  suspend: {
    title: "Pause",
    body: "Sharpen stops answering and posting here until you resume.",
    confirm: "Pause",
    done: "Paused.",
  },
  resume: {
    title: "Resume",
    body: "Sharpen answers and posts here again.",
    confirm: "Resume",
    done: "Resumed.",
  },
  remove: {
    title: "Remove Sharpen from",
    body: "The server is paused and Sharpen leaves. Its data is kept. Add Sharpen again, then resume.",
    confirm: "Remove",
    done: "Removed.",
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
      {!query.data && <PageHeading title="Server" />}
      <QueryContent query={query} accessAction={accessAction(query.error)}>
        {(detail) => <DetailView detail={detail} />}
      </QueryContent>
    </>
  );
}

function DetailView({ detail }: { detail: Detail }) {
  const { server, live, league, csrf } = detail;
  const queryClient = useQueryClient();
  const [step, setStep] = useState<Step | null>(null);
  const [typed, setTyped] = useState("");
  const [mismatch, setMismatch] = useState<Error | null>(null);
  const name = nameOf(server);
  const summary = live ?? server.summary;
  const paused = live ? live.suspended : server.suspendedAt !== null;
  const status = useChangeMotion<HTMLDivElement>(Number(paused), "receipt");
  const flags = serverState(server, paused);
  const write = useMutation({
    mutationFn: (action: string) =>
      post<unknown>(
        `/api/platform/servers/${server.id}/${action}`,
        "",
        csrf,
        action === "suspend" || action === "remove"
          ? { name: typed.trim() }
          : {},
      ),
    onSuccess: (_, action) => {
      void queryClient.invalidateQueries({ queryKey: ["platform"] });
      if (action.startsWith("retry")) toast("Retry requested.");
      else {
        toast(COPY[action as Step].done);
        close();
      }
    },
    onError: (error) => {
      if (accessLost(error)) {
        // Retire the open action and its values before checking current access.
        const queryKey = detailQuery(server.id).queryKey;
        void queryClient.resetQueries({ queryKey }).then(() => {
          // A stale form can be refused even when the fresh read succeeds.
          if (queryClient.getQueryData(queryKey)) toast(error.message, "error");
        });
        return;
      }
      if (!step) toast(error.message, "error");
    },
  });
  function close() {
    setStep(null);
    setTyped("");
    setMismatch(null);
    write.reset();
  }
  function confirm() {
    if (!step) return;
    if (step !== "resume" && typed.trim() !== name) {
      setMismatch(new Error("Type the server name."));
      return;
    }
    write.mutate(step);
  }
  const text = step && COPY[step];
  return (
    <>
      <div className="platform-server">
        <PageHeading
          title={name}
          leading={
            <Crest team={{ name, logoUrl: server.icon }} size={48} decorative />
          }
        />
        <div ref={status} className="platform-status" aria-live="polite">
          {flags.map((flag) => (
            <Badge key={flag.label} tone={flag.tone}>
              {flag.label}
            </Badge>
          ))}
        </div>
        <div className="platform-actions">
          <Button
            disabled={write.isPending}
            onClick={() => {
              write.reset();
              setStep(paused ? "resume" : "suspend");
            }}
          >
            {paused ? (
              <>
                <Play size={16} aria-hidden /> Resume
              </>
            ) : (
              <>
                <Pause size={16} aria-hidden /> Pause
              </>
            )}
          </Button>
          {!server.removedAt && (
            <Button
              variant="danger"
              disabled={write.isPending}
              onClick={() => {
                write.reset();
                setStep("remove");
              }}
            >
              <LogOut size={16} aria-hidden /> Remove
            </Button>
          )}
        </div>
      </div>
      {summary ? (
        <div className="platform-panels">
          {(summary.failedPosts > 0 ||
            summary.noticesRetrying > 0 ||
            summary.cantPost > 0 ||
            summary.missingSlots > 0) && (
            <Panel title="Problems">
              <div className="record-list">
                {summary.failedPosts > 0 && (
                  <Row label="Failed posts">
                    <span className="actions">
                      {summary.failedPosts}
                      <Button
                        disabled={write.isPending}
                        aria-label="Retry failed posts"
                        onClick={() => write.mutate("retry/posts")}
                      >
                        <RotateCw size={16} aria-hidden /> Retry
                      </Button>
                    </span>
                  </Row>
                )}
                {summary.noticesRetrying > 0 && (
                  <Row label="Notices retrying">
                    <span className="actions">
                      {summary.noticesRetrying}
                      <Button
                        disabled={write.isPending}
                        aria-label="Retry notices"
                        onClick={() => write.mutate("retry/notices")}
                      >
                        <RotateCw size={16} aria-hidden /> Retry
                      </Button>
                    </span>
                  </Row>
                )}
                {summary.cantPost > 0 && (
                  <Row label={SLOT_BADGE["cant-post"]}>{summary.cantPost}</Row>
                )}
                {summary.missingSlots > 0 && (
                  <Row label="Missing channels and roles">
                    {summary.missingSlots}
                  </Row>
                )}
              </div>
            </Panel>
          )}
          <Panel title="Summary">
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
                <span className="actions">
                  {summary.modulesOn.map(moduleName).join(", ") || "None"}
                  {summary.modulesBroken.map((id) => (
                    <StatusBadge key={id} status="module-broken">
                      {moduleName(id)} broken
                    </StatusBadge>
                  ))}
                </span>
              </Row>
            </div>
          </Panel>
        </div>
      ) : (
        <Empty>Nothing reported yet.</Empty>
      )}
      {text && step && (
        <ConfirmDialog
          title={`${text.title} ${name}?`}
          confirm={text.confirm}
          tone={step === "remove" ? "danger" : "primary"}
          busy={write.isPending}
          error={mismatch ?? write.error}
          onConfirm={confirm}
          onClose={close}
        >
          <p>{text.body}</p>
          {step !== "resume" && (
            <Field label="Server name">
              <input
                value={typed}
                autoComplete="off"
                onChange={(event) => {
                  setTyped(event.target.value);
                  setMismatch(null);
                }}
              />
            </Field>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}

const ACTIONS: Record<string, string> = {
  suspend: "Paused",
  resume: "Resumed",
  remove: "Removed",
  "remove-failed": "Remove failed",
  "retry-posts": "Retried posts",
  "retry-notices": "Retried notices",
};

function AuditList() {
  const query = useQuery(auditQuery());
  return (
    <>
      <PageHeading title="Audit" />
      <QueryContent query={query} accessAction={accessAction(query.error)}>
        {({ audit }) =>
          audit.length === 0 ? (
            <Empty>No actions yet.</Empty>
          ) : (
            <RowList label="Audit" cells={{ last: true }}>
              {audit.map((entry) => (
                <ListRow
                  key={entry.id}
                  className="list-row--wrap"
                  name={
                    <>
                      {entry.name ?? entry.guildId} ·{" "}
                      <span>{ACTIONS[entry.action] ?? "Unknown action"}</span>
                    </>
                  }
                  meta={`${when(entry.at / 1000)} · Operator ${entry.operatorId}`}
                  open={<a href={serverHref(entry.guildId)}>{null}</a>}
                />
              ))}
            </RowList>
          )
        }
      </QueryContent>
    </>
  );
}

export function PlatformApp() {
  const path = location.pathname.replace(/\/$/, "");
  const detail = /^\/platform\/servers\/(\d{17,20})$/.exec(path)?.[1];
  const audit = path === "/platform/audit";
  const { pending: leaving, signOut } = useSignOut();
  return (
    <div className="office platform">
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
            aria-current={!audit ? "page" : undefined}
          >
            <Server size={18} aria-hidden /> Servers
          </a>
          <a
            href={appHref("/platform/audit")}
            aria-current={audit ? "page" : undefined}
          >
            <History size={18} aria-hidden /> Audit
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
        ) : audit ? (
          <AuditList />
        ) : (
          <ServerList />
        )}
      </main>
    </div>
  );
}
