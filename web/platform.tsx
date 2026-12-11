import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { ChevronRight, LogOut, Pause, Play, RotateCw } from "lucide-react";
import { type ReactNode, useState } from "react";
import { MODULE_NAMES, POST_FAILED_LABEL, SLOT_BADGE } from "../src/copy";

import type {
  PlatformAudit,
  PlatformServer,
  PlatformSummary,
} from "../src/core/platform";
import { ApiError, get, post, signOut } from "./client";
import { signedOutHref } from "./hosts";
import { plural } from "./team-links";
import {
  Avatar,
  Badge,
  Button,
  ConfirmDialog,
  Empty,
  Failure,
  Field,
  IconButton,
  PageHeading,
  Panel,
  Pending,
  StatusBadge,
  toast,
  when,
} from "./ui";

const moduleName = (id: string) =>
  (MODULE_NAMES as Record<string, string>)[id] ?? id;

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
  queryKey: ["platform", "audit"],
  queryFn: () => get<Audit>("/api/platform/audit"),
});
const detailQuery = (id: string) => ({
  queryKey: ["platform", "server", id],
  queryFn: () => get<Detail>(`/api/platform/servers/${id}`),
});

const nameOf = (server: Pick<PlatformServer, "id" | "name">) =>
  server.name ?? server.id;

function Query<T>({
  query,
  children,
}: {
  query: {
    isPending: boolean;
    isError: boolean;
    data: T | undefined;
    error: Error | null;
    refetch: () => unknown;
  };
  children: (data: T) => ReactNode;
}) {
  if (query.isPending) return <Pending page />;
  if (query.isError && query.data === undefined)
    return (
      <Failure
        error={query.error ?? new Error("Unable to load.")}
        retry={() => void query.refetch()}
      />
    );
  return <>{children(query.data as T)}</>;
}

/** The exceptions a server shows, and only those. */
function Exceptions({ server }: { server: PlatformServer }) {
  const summary = server.summary;
  return (
    <>
      {server.removedAt && <Badge>Removed</Badge>}
      {server.suspendedAt && <StatusBadge status="paused" />}
      {summary && summary.modulesBroken.length > 0 && (
        <StatusBadge status="module-broken" />
      )}
      {summary && summary.failedPosts > 0 && (
        <StatusBadge status="post-failed">
          {POST_FAILED_LABEL} {summary.failedPosts}
        </StatusBadge>
      )}
      {summary && summary.cantPost > 0 && <StatusBadge status="cant-post" />}
    </>
  );
}

function ServerList() {
  const query = useInfiniteQuery(serversQuery());
  const servers = query.data?.pages.flatMap((page) => page.servers) ?? [];
  return (
    <>
      <PageHeading title="Servers" />
      <Query query={query}>
        {() =>
          servers.length === 0 ? (
            <Empty>No servers yet.</Empty>
          ) : (
            <>
              <Panel>
                <div className="record-list">
                  {servers.map((server) => (
                    <a
                      key={server.id}
                      className="record record--link record--server"
                      href={`/platform/servers/${server.id}`}
                    >
                      <Avatar name={nameOf(server)} src={server.icon} />
                      <span className="record-label">
                        <strong>{nameOf(server)}</strong>
                        {server.summary && (
                          <span>
                            {plural(server.summary.modulesOn.length, "module")}{" "}
                            on
                            {server.lastActivityAt
                              ? `, active ${when(server.lastActivityAt / 1000)}`
                              : ""}
                          </span>
                        )}
                        <span className="actions">
                          <Exceptions server={server} />
                        </span>
                      </span>
                      <ChevronRight size={17} aria-hidden />
                    </a>
                  ))}
                </div>
              </Panel>
              {query.hasNextPage && (
                <Button
                  disabled={query.isFetchingNextPage}
                  onClick={() => void query.fetchNextPage()}
                >
                  Load more
                </Button>
              )}
            </>
          )
        }
      </Query>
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
    <Query query={query}>{(detail) => <DetailView detail={detail} />}</Query>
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
      if (action.startsWith("retry")) toast("Queued again.");
      else {
        toast(COPY[action as Step].done);
        close();
      }
    },
    onError: (error) => {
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
      <PageHeading
        title={name}
        leading={<Avatar name={name} src={server.icon} size={32} />}
      />
      <div className="platform-status">
        <Exceptions server={{ ...server, suspendedAt: paused ? 1 : null }} />
      </div>
      <div className="platform-actions">
        {paused ? (
          <Button onClick={() => setStep("resume")}>
            <Play size={16} aria-hidden /> Resume
          </Button>
        ) : (
          <Button onClick={() => setStep("suspend")}>
            <Pause size={16} aria-hidden /> Pause
          </Button>
        )}
        {!server.removedAt && (
          <Button variant="danger" onClick={() => setStep("remove")}>
            <LogOut size={16} aria-hidden /> Remove
          </Button>
        )}
      </div>
      {summary ? (
        <>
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
                  {summary.modulesOn.map((id) => moduleName(id)).join(", ")}
                  {summary.modulesBroken.map((id) => (
                    <StatusBadge key={id} status="module-broken">
                      {moduleName(id)} broken
                    </StatusBadge>
                  ))}
                </span>
              </Row>
            </div>
          </Panel>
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
        </>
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
      <Query query={query}>
        {({ audit }) =>
          audit.length === 0 ? (
            <Empty>No actions yet.</Empty>
          ) : (
            <Panel>
              <div className="record-list">
                {audit.map((entry) => (
                  <div key={entry.id} className="record">
                    <span className="record-label">
                      <strong>{ACTIONS[entry.action] ?? entry.action}</strong>
                      <span>
                        <a href={`/platform/servers/${entry.guildId}`}>
                          {entry.name ?? entry.guildId}
                        </a>
                        {" · "}
                        {entry.operatorId}
                      </span>
                    </span>
                    <span>{when(entry.at / 1000)}</span>
                  </div>
                ))}
              </div>
            </Panel>
          )
        }
      </Query>
    </>
  );
}

export function PlatformApp() {
  const path = location.pathname.replace(/\/$/, "");
  const detail = /^\/platform\/servers\/(\d{17,20})$/.exec(path)?.[1];
  const audit = path === "/platform/audit";
  const [leaving, setLeaving] = useState(false);
  async function leave() {
    setLeaving(true);
    try {
      await signOut();
      location.assign(signedOutHref(location));
    } catch (failure) {
      toast(
        failure instanceof ApiError || failure instanceof Error
          ? failure.message
          : "Unable to sign out.",
        "error",
      );
      setLeaving(false);
    }
  }
  return (
    <div className="app-shell app-shell--member app-shell--bare">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="utility member-header">
        <a className="brand" href="/platform">
          <img src="/brand/four-reverse.svg" width="28" height="28" alt="" />
          <span className="sr-only">Sharpen</span>
        </a>
        <nav className="member-links" aria-label="Pages">
          <a
            className="nav-link"
            href="/platform"
            aria-current={!audit ? "page" : undefined}
          >
            <span>Servers</span>
          </a>
          <a
            className="nav-link"
            href="/platform/audit"
            aria-current={audit ? "page" : undefined}
          >
            <span>Audit</span>
          </a>
        </nav>
        <IconButton
          className="utility-signout"
          label="Sign out"
          variant="quiet"
          disabled={leaving}
          onClick={() => void leave()}
        >
          <LogOut size={18} aria-hidden />
        </IconButton>
      </header>
      <main id="main" className="page" tabIndex={-1}>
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
