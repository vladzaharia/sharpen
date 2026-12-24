import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useRouter } from "@tanstack/react-router";
import { Flag, UserX } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import {
  Button,
  Checkbox,
  SelectField,
  toast,
} from "../../../../packages/ui/src";
import { DELETION_REQUESTS, USER_REPORTS } from "../../../../src/core/app-head";
import type {
  PlatformDeletion,
  PlatformReport,
} from "../../../../src/core/platform";
import { DEFAULT_TIMEZONE } from "../../../../src/zones";
import { ApiError, get, request } from "../../../client";
import { PrivateRead } from "../../../platform-read";
import { CopyRow, Refreshable, Screen } from "./parts";

const day = new Intl.DateTimeFormat("en-US", {
  dateStyle: "long",
  timeZone: DEFAULT_TIMEZONE,
});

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

/** A later page with nothing left on it says nothing about the pages before. */
export const stepsBack = (page: number, rows: number) => page > 1 && !rows;

function Cases<
  Name extends "reports" | "requests",
  Row extends { id: unknown },
>({
  name,
  path,
  read,
  empty,
  children,
}: {
  name: Name;
  path: string;
  read: string;
  empty: string;
  children: (row: Row, csrf: string) => ReactNode;
}) {
  const router = useRouter();
  const page = useLocation({
    select: (location) => pageOf(location.searchStr),
  });
  const query = useQuery({
    refetchOnWindowFocus: "always",
    queryKey: ["platform", name, page],
    queryFn: ({ signal }) =>
      get<Page<Name, Row>>(read, { values: { page }, signal }),
  });
  const turn = (to: number, replace = false) =>
    void router.navigate({
      to: path,
      search: { page: to },
      replace,
    } as never);
  const count = query.data?.[name].length;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the page and what it holds decide
  useEffect(() => {
    if (count !== undefined && stepsBack(page, count)) turn(page - 1, true);
  }, [page, count]);
  return (
    <PrivateRead query={query}>
      {(data) => {
        const rows: Row[] = data[name];
        return (
          <div className="platform-section">
            {rows.length ? (
              <ul className="platform-cases">
                {rows.map((row) => (
                  <li className="platform-case" key={String(row.id)}>
                    {children(row, data.csrf)}
                  </li>
                ))}
              </ul>
            ) : stepsBack(page, 0) ? null : (
              <Refreshable>{empty}</Refreshable>
            )}
            {(page > 1 || data.more) && (
              <nav className="platform-actions" aria-label="Pages">
                {page > 1 && (
                  <Button onClick={() => turn(page - 1)}>Previous</Button>
                )}
                {data.more && (
                  <Button onClick={() => turn(page + 1)}>Next</Button>
                )}
              </nav>
            )}
          </div>
        );
      }}
    </PrivateRead>
  );
}

function Report({ report, csrf }: { report: PlatformReport; csrf: string }) {
  const [outcome, setOutcome] = useState("");
  const answer = useAnswer(
    "reports",
    USER_REPORTS,
    "Report resolved",
    "Report already closed.",
    csrf,
  );
  return (
    <>
      <div className="platform-told">
        <h2>
          {report.kind === "user" ? "User" : "Team content"} ·{" "}
          <bdi>{report.subject}</bdi>
        </h2>
        <p className="platform-id">
          <bdi>{report.context}</bdi> · {day.format(report.submittedAt)}
        </p>
        <p className="platform-words" dir="auto">
          {report.details}
        </p>
      </div>
      <div className="platform-deal">
        <CopyRow label="Reporter’s Discord ID" value={report.discordId} />
        <CopyRow label="Report ID" value={report.id} />
        <form
          className="platform-answer"
          onSubmit={(event) => {
            event.preventDefault();
            answer.mutate({ report: report.id, outcome });
          }}
        >
          <SelectField
            label="Review outcome"
            hideLabel
            empty="Choose an outcome"
            value={outcome}
            onValueChange={setOutcome}
            options={[
              { value: "action", label: "Action taken" },
              { value: "no-violation", label: "No violation" },
              { value: "duplicate", label: "Duplicate" },
            ]}
          />
          <Button type="submit" disabled={!outcome || answer.isPending}>
            Resolve report
          </Button>
        </form>
      </div>
    </>
  );
}

function Deletion({ asked, csrf }: { asked: PlatformDeletion; csrf: string }) {
  const [removed, setRemoved] = useState(false);
  const answer = useAnswer(
    "requests",
    DELETION_REQUESTS,
    "Marked fulfilled",
    "Request changed or account still exists.",
    csrf,
  );
  return (
    <>
      <div className="platform-told">
        <h2>{day.format(asked.requestedAt)}</h2>
        {!asked.removed && (
          <p className="platform-problem">Account still exists</p>
        )}
      </div>
      <div className="platform-deal">
        <CopyRow label="Account ID" value={asked.accountId} />
        <CopyRow label="Discord ID" value={asked.discordId} />
        {asked.removed && (
          <form
            className="platform-answer"
            onSubmit={(event) => {
              event.preventDefault();
              answer.mutate({ request: String(asked.id), done: "yes" });
            }}
          >
            <Checkbox
              label="I removed the account"
              checked={removed}
              onCheckedChange={setRemoved}
            />
            <Button type="submit" disabled={!removed || answer.isPending}>
              Mark fulfilled
            </Button>
          </form>
        )}
      </div>
    </>
  );
}

export function ReportsPage() {
  return (
    <Screen title="Reports" sign={<Flag size={22} aria-hidden />}>
      <Cases<"reports", PlatformReport>
        name="reports"
        path={USER_REPORTS}
        read="/api/platform/reports"
        empty="No open reports."
      >
        {(report, csrf) => <Report report={report} csrf={csrf} />}
      </Cases>
    </Screen>
  );
}

export function DeletionsPage() {
  return (
    <Screen title="Deletion requests" sign={<UserX size={22} aria-hidden />}>
      <Cases<"requests", PlatformDeletion>
        name="requests"
        path={DELETION_REQUESTS}
        read="/api/platform/deletions"
        empty="No pending requests."
      >
        {(asked, csrf) => <Deletion asked={asked} csrf={csrf} />}
      </Cases>
    </Screen>
  );
}
