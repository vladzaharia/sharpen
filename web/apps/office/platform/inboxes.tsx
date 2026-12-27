import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useLocation, useRouter } from "@tanstack/react-router";
import {
  type ReactElement,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  Avatar,
  Button,
  Checkbox,
  DataTable,
  toast,
} from "../../../../packages/ui/src";
import { Slab } from "../../../../packages/ui/src/slab";
import { COMPLAINTS } from "../../../../src/copy";
import { DELETION_REQUESTS, USER_REPORTS } from "../../../../src/core/app-head";
import type {
  PlatformDeletion,
  PlatformReport,
} from "../../../../src/core/platform";
import { ApiError, get, request } from "../../../client";
import { PrivateRead } from "../../../platform-read";
import {
  SideArea,
  SideLink,
  type SideProps,
  type Sides,
  useSide,
} from "../../../shell/area";
import { useFrame } from "../../../shell/frame";
import { Task } from "../../../shell/side";
import { Sign } from "../../../shell/sign";
import { EmptyPage } from "../states";
import { day, lately } from "./days";
import { avatarSrc, CopyRow, Screen } from "./parts";

type Page<Name extends string, Row> = { csrf: string; more: boolean } & Record<
  Name,
  Row[]
>;

/** The inbox's write is the form it always took, sent from the page. */
function useAnswer(
  name: string,
  to: string,
  done: string,
  closed: string,
  csrf: string,
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (fields: Record<string, string>) =>
      request(to, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ csrf, ...fields }).toString(),
      }),
    onSuccess: () => toast(done),
    onError: (error) => {
      const status = error instanceof ApiError ? error.status : 0;
      toast(
        status === 409
          ? closed
          : status === 403
            ? "Your sign-in changed. Try again."
            : "Unable to save. Try again.",
        "error",
      );
    },
    // Whatever was answered, what is open may have changed.
    onSettled: () => client.invalidateQueries({ queryKey: ["platform", name] }),
  });
}

/** The page an address asks for: a whole number from 1. */
export function pageOf(search: string) {
  const page = Number(new URLSearchParams(search).get("page"));
  return Number.isSafeInteger(page) && page >= 1 ? page : 1;
}

/** The first `pages` of an inbox as one list. It stops where there is no more, and a row that
 * moved between two reads stands once. */
export async function readPages<
  Name extends string,
  Row extends { id: unknown },
>(name: Name, pages: number, read: (page: number) => Promise<Page<Name, Row>>) {
  const rows = new Map<unknown, Row>();
  let number = 1;
  let last = await read(number);
  for (;;) {
    for (const row of last[name] as Row[]) rows.set(row.id, row);
    if (number >= pages || !last.more) break;
    last = await read(++number);
  }
  return { ...last, [name]: [...rows.values()] } as Page<Name, Row>;
}

type Inbox = { name: "reports" | "requests"; path: string; read: string };
const REPORTS: Inbox = {
  name: "reports",
  path: USER_REPORTS,
  read: "/api/platform/reports",
};
const REQUESTS: Inbox = {
  name: "requests",
  path: DELETION_REQUESTS,
  read: "/api/platform/deletions",
};

/** What is loaded of an inbox, as its list and whatever is open beside it read it. */
function useInbox<Name extends Inbox["name"], Row extends { id: unknown }>({
  name,
  read,
}: Inbox) {
  const page = useLocation({
    select: (location) => pageOf(location.searchStr),
  });
  const query = useQuery({
    refetchOnWindowFocus: "always",
    queryKey: ["platform", name, page],
    queryFn: ({ signal }) =>
      readPages<Name, Row>(name as Name, page, (number) =>
        get<Page<Name, Row>>(read, { values: { page: number }, signal }),
      ),
    placeholderData: keepPreviousData,
  });
  return { page, query };
}

function Cases<Name extends Inbox["name"], Row extends { id: unknown }>({
  inbox,
  sign,
  empty,
  children,
}: {
  inbox: Inbox & { name: Name };
  sign: ReactElement;
  empty: string;
  children: (rows: Row[]) => ReactNode;
}) {
  const { name, path } = inbox;
  const router = useRouter();
  const { page, query } = useInbox<Name, Row>(inbox);
  const load = () =>
    void router.navigate({
      to: path,
      search: { page: page + 1 },
      replace: true,
    } as never);
  return (
    <PrivateRead
      query={query}
      what={name === "reports" ? "complaints" : "deletion requests"}
    >
      {(data) => {
        const rows: Row[] = data[name];
        return (
          <div className="platform-section platform-inbox">
            {rows.length ? (
              children(rows)
            ) : (
              <EmptyPage sign={sign}>{empty}</EmptyPage>
            )}
            {data.more && (
              <div className="platform-more">
                <Button disabled={query.isFetching} onClick={load}>
                  Load more
                </Button>
              </div>
            )}
          </div>
        );
      }}
    </PrivateRead>
  );
}

const kindOf = (report: PlatformReport) =>
  report.kind === "user" ? "Person" : "Team content";
const beside = (id: string) => `report/${id}`;

function ReportRows({ rows }: { rows: PlatformReport[] }) {
  const side = useSide();
  const open = side.name === "report" ? side.rest : undefined;
  return (
    <DataTable
      label="Complaints"
      size={10000}
      columns={[
        { key: "about", label: "About" },
        { key: "report", label: "Complaint", extra: true, width: "54%" },
        { key: "sent", label: "Sent", num: true, width: "8rem" },
      ]}
      onOpen={(id) =>
        open ? side.replace(beside(String(id))) : side.open(beside(String(id)))
      }
      rows={rows.map((report) => ({
        id: report.id,
        name: report.subject,
        current: report.id === open,
        cells: [
          <SideLink
            key="about"
            className="platform-who"
            side={beside(report.id)}
            replace={!!open}
          >
            <span>
              <bdi>{report.subject}</bdi>
              <small>
                {kindOf(report)}, <bdi>{report.context}</bdi>
              </small>
            </span>
          </SideLink>,
          <span key="report" className="platform-line" dir="auto">
            {report.details}
          </span>,
          lately(report.submittedAt),
        ],
      }))}
    />
  );
}

type Outcome = "action" | "no-violation" | "duplicate";

/** One report beside the list. When it is gone from the list, whoever closed it, the next one
 * takes its place where there is room for both. */
function ReportSide({ rest: id, onClose }: SideProps) {
  const { replace } = useSide();
  const wide = useFrame().pane !== null;
  const { query } = useInbox<"reports", PlatformReport>(REPORTS);
  const answer = useAnswer(
    "reports",
    USER_REPORTS,
    "Complaint resolved",
    "Complaint already closed",
    query.data?.csrf ?? "",
  );
  const [chosen, setChosen] = useState<{ id: string; outcome: Outcome }>();
  const outcome = chosen?.id === id ? chosen.outcome : null;
  const rows = query.data?.reports;
  const at = rows?.findIndex((row) => row.id === id) ?? -1;
  const report = rows?.[at];
  const place = useRef(-1);
  const mark = useRef<HTMLSpanElement>(null);
  const answered = answer.variables?.report === id;
  const next =
    rows && place.current >= 0
      ? rows[Math.min(place.current, rows.length - 1)]?.id
      : undefined;
  useEffect(() => {
    if (at >= 0) place.current = at;
  }, [at]);
  const gone = !!rows && !report && !query.isFetching;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only its leaving the list decides
  useEffect(() => {
    if (!gone) return;
    if (!answered) toast("Complaint already closed", "error");
    if (!wide || !next) return onClose();
    replace(beside(next));
    // The button that was pressed waits for another outcome now, so the title takes the focus.
    mark.current
      ?.closest(".shell-side")
      ?.querySelector("h2")
      ?.focus({ preventScroll: true });
  }, [gone, id]);
  return (
    <Task
      title={report?.subject ?? (query.isError ? "Complaint" : "")}
      fact={report && kindOf(report)}
      unsaved={false}
      onClose={onClose}
      footer={
        report && (
          <Button
            variant="primary"
            wide
            disabled={!outcome || answer.isPending}
            onClick={() =>
              outcome && answer.mutate({ report: report.id, outcome })
            }
          >
            Resolve complaint
          </Button>
        )
      }
    >
      <span hidden ref={mark} />
      <PrivateRead query={query} what="the complaint">
        {() =>
          report && (
            <div className="office-platform platform-pane platform-report">
              <p className="platform-id">
                <bdi>{report.context}</bdi>
                <br />
                {day(report.submittedAt)}
              </p>
              <p className="platform-words" dir="auto">
                {report.details}
              </p>
              <Slab<Outcome>
                label="Outcome"
                value={outcome}
                onChange={(picked) => setChosen({ id, outcome: picked })}
                disabled={answer.isPending}
                options={[
                  { value: "action", label: "Action taken" },
                  { value: "no-violation", label: "No violation" },
                  { value: "duplicate", label: "Duplicate" },
                ]}
              />
              {outcome && (
                <p className="platform-problem">
                  Resolving deletes what was written.
                </p>
              )}
              <div className="platform-ids">
                <CopyRow
                  label="Reporter’s Discord ID"
                  value={report.discordId}
                />
                <CopyRow label="Complaint ID" value={report.id} />
              </div>
            </div>
          )
        }
      </PrivateRead>
    </Task>
  );
}

const asking = (id: number | string) => `request/${id}`;
const STILL = "Account still exists";
const REMOVED = "Account removed";

/** Who asked, as Accounts shows them. What identifies them stands in the side. */
function Asker({ asked }: { asked: PlatformDeletion }) {
  const name = asked.name ?? REMOVED;
  return (
    <span className="platform-named">
      <Avatar
        name={name}
        size={28}
        src={
          asked.discordId
            ? avatarSrc(asked.discordId, asked.avatar ?? undefined)
            : undefined
        }
      />
      <b>{name}</b>
    </span>
  );
}

function RequestRows({ rows }: { rows: PlatformDeletion[] }) {
  const side = useSide();
  const open = side.name === "request" ? side.rest : undefined;
  return (
    <DataTable
      label="Deletion requests"
      size={10000}
      columns={[
        { key: "account", label: "Account" },
        { key: "asked", label: "Asked", num: true, width: "8rem" },
        { key: "state", label: "State", width: "34%" },
      ]}
      onOpen={(id) => (open ? side.replace(asking(id)) : side.open(asking(id)))}
      rows={rows.map((asked) => ({
        id: asked.id,
        name: asked.name ?? REMOVED,
        current: String(asked.id) === open,
        cells: [
          <SideLink
            key="account"
            className="platform-who"
            side={asking(asked.id)}
            replace={!!open}
          >
            <Asker asked={asked} />
          </SideLink>,
          lately(asked.requestedAt),
          asked.removed ? (
            ""
          ) : (
            <span key="state" className="platform-problem">
              {STILL}
            </span>
          ),
        ],
      }))}
    />
  );
}

/** One request beside the list; it closes when the request has left it. */
function RequestSide({ rest: id, onClose }: SideProps) {
  const { query } = useInbox<"requests", PlatformDeletion>(REQUESTS);
  const answer = useAnswer(
    "requests",
    DELETION_REQUESTS,
    "Marked fulfilled",
    "Request changed or account still exists.",
    query.data?.csrf ?? "",
  );
  const [ticked, setTicked] = useState<string>();
  const removed = ticked === id;
  const rows = query.data?.requests;
  const asked = rows?.find((row) => String(row.id) === id);
  const gone = !!rows && !asked && !query.isFetching;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only its leaving the list decides
  useEffect(() => {
    if (gone) onClose();
  }, [gone]);
  return (
    <Task
      title="Deletion request"
      fact={asked && day(asked.requestedAt)}
      unsaved={false}
      onClose={onClose}
      footer={
        asked?.removed && (
          <Button
            variant="primary"
            wide
            disabled={!removed || answer.isPending}
            onClick={() =>
              answer.mutate({ request: String(asked.id), done: "yes" })
            }
          >
            Mark fulfilled
          </Button>
        )
      }
    >
      <PrivateRead query={query} what="the request">
        {() =>
          asked && (
            <div className="office-platform platform-pane platform-request">
              <Asker asked={asked} />
              {!asked.removed && <p className="platform-problem">{STILL}</p>}
              <div className="platform-ids">
                <CopyRow label="Account ID" value={asked.accountId} />
                <CopyRow label="Discord ID" value={asked.discordId} />
              </div>
              {asked.removed && (
                <Checkbox
                  label="I removed the account"
                  checked={removed}
                  onCheckedChange={(on) => setTicked(on ? id : undefined)}
                />
              )}
            </div>
          )
        }
      </PrivateRead>
    </Task>
  );
}

/** What opens beside an inbox: `?side=report/<id>` or `?side=request/<id>`. */
export const inboxSides: Sides = {
  report: { title: "Complaint", with: USER_REPORTS, Side: ReportSide },
  request: {
    title: "Deletion request",
    with: DELETION_REQUESTS,
    Side: RequestSide,
  },
};

export function ReportsPage() {
  const { page, query } = useInbox<"reports", PlatformReport>(REPORTS);
  const read = query.data;
  return (
    <Screen
      title={COMPLAINTS}
      sign={<Sign of="complaints" />}
      // Other pages hold more than this one can count.
      fact={
        page === 1 && read && !read.more && read.reports.length
          ? read.reports.length
          : undefined
      }
    >
      <Cases<"reports", PlatformReport>
        inbox={{ ...REPORTS, name: "reports" }}
        sign={<Sign of="complaints" />}
        empty="No complaints"
      >
        {(rows) => <ReportRows rows={rows} />}
      </Cases>
      <SideArea sides={inboxSides} place={USER_REPORTS} />
    </Screen>
  );
}

export function DeletionsPage() {
  const { page, query } = useInbox<"requests", PlatformDeletion>({
    ...REQUESTS,
    name: "requests",
  });
  const read = query.data;
  return (
    <Screen
      title="Deletion requests"
      sign={<Sign of="deletions" />}
      // Other pages hold more than this one can count.
      fact={
        page === 1 && read && !read.more && read.requests.length
          ? read.requests.length
          : undefined
      }
    >
      <Cases<"requests", PlatformDeletion>
        inbox={{ ...REQUESTS, name: "requests" }}
        sign={<Sign of="deletions" />}
        empty="No deletion requests"
      >
        {(rows) => <RequestRows rows={rows} />}
      </Cases>
      <SideArea sides={inboxSides} place={DELETION_REQUESTS} />
    </Screen>
  );
}
