import { useQuery } from "@tanstack/react-query";
import { History } from "lucide-react";
import { useState } from "react";
import {
  Avatar,
  Button,
  Chips,
  Empty,
  SearchField,
} from "../../../../packages/ui/src";
import {
  ACCOUNTS_HEADING,
  AUDIT_REMOVED_METHOD,
  counted,
} from "../../../../src/copy";
import type { PlatformAudit } from "../../../../src/core/platform";
import { DEFAULT_TIMEZONE } from "../../../../src/zones";
import { appHref, get } from "../../../client";
import { PrivateRead } from "../../../platform-read";
import { Refreshable, Screen, useGo } from "./parts";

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
const normalize = (text: string) => text.trim().normalize("NFKC").toLowerCase();

const dayFormat = (year?: "numeric") =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: DEFAULT_TIMEZONE,
    weekday: "short",
    month: "short",
    day: "numeric",
    year,
  });
const full = dayFormat("numeric");
const short = dayFormat();
/** "Today", then the date; the year only when it is not this one. */
const day = (at: number) => {
  if (full.format(at) === full.format(Date.now())) return "Today";
  const sameYear =
    full.format(at).slice(-4) === full.format(Date.now()).slice(-4);
  return (sameYear ? short : full).format(at).replace(",", "");
};
const clock = new Intl.DateTimeFormat("en-US", {
  timeZone: DEFAULT_TIMEZONE,
  hour: "numeric",
  minute: "2-digit",
});

type Kind = "all" | "servers" | "accounts";
type Read = { csrf: string; audit: PlatformAudit[] };

export function AuditPage() {
  const query = useQuery({
    refetchOnWindowFocus: "always",
    queryKey: ["platform", "audit"],
    queryFn: ({ signal }) => get<Read>("/api/platform/audit", { signal }),
  });
  return (
    <Screen title="Audit" sign={<History size={22} aria-hidden />}>
      <PrivateRead query={query}>
        {({ audit }) => <Log audit={audit} />}
      </PrivateRead>
    </Screen>
  );
}

export function Log({ audit }: { audit: PlatformAudit[] }) {
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState<Kind>("all");
  const go = useGo();
  if (!audit.length) return <Refreshable>No actions yet.</Refreshable>;
  const term = normalize(search);
  const matches = audit.filter(
    (entry) =>
      (kind === "all" || (kind === "accounts") === Boolean(entry.accountId)) &&
      [
        entry.name,
        entry.guildId,
        entry.accountId,
        entry.operatorId,
        actionLabel(entry.action),
      ].some((field) => normalize(field ?? "").includes(term)),
  );
  const days = new Map<string, PlatformAudit[]>();
  for (const entry of matches) {
    const name = day(entry.at);
    days.set(name, [...(days.get(name) ?? []), entry]);
  }
  return (
    <>
      <search className="platform-bar">
        <SearchField
          label="Search audit"
          hideLabel
          placeholder="Search audit"
          value={search}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setSearch(event.currentTarget.value)}
        />
        <Chips<Kind>
          label="Show"
          single
          options={[
            { value: "all", label: "All" },
            { value: "servers", label: "Servers" },
            { value: "accounts", label: ACCOUNTS_HEADING },
          ]}
          value={[kind]}
          onChange={([next]) => setKind(next ?? "all")}
        />
      </search>
      {!matches.length && (
        <Empty
          action={
            <Button
              onClick={() => {
                setSearch("");
                setKind("all");
              }}
            >
              Clear search
            </Button>
          }
        >
          No matches in the latest {counted(audit.length, "action")}.
        </Empty>
      )}
      {[...days].map(([name, entries]) => (
        <section className="platform-section" key={name} aria-label={name}>
          <h2>{name}</h2>
          <ul className="platform-log">
            {entries.map((entry) => {
              const on = entry.name ?? entry.accountId ?? entry.guildId ?? "";
              const to = entry.accountId
                ? `/platform/accounts/${entry.accountId}`
                : `/platform/servers/${entry.guildId ?? ""}`;
              return (
                <li key={entry.id}>
                  <a
                    href={appHref(to)}
                    onClick={(event) => {
                      if (event.metaKey || event.ctrlKey || event.shiftKey)
                        return;
                      event.preventDefault();
                      go(to);
                    }}
                  >
                    <time dateTime={new Date(entry.at).toISOString()}>
                      {clock.format(entry.at)}
                    </time>
                    <span
                      className={
                        entry.action === "remove-failed"
                          ? "platform-did platform-did--bad"
                          : "platform-did"
                      }
                    >
                      {actionLabel(entry.action)}
                    </span>
                    <span className="platform-on">
                      <Avatar name={on} size={24} />
                      <span>{on}</span>
                    </span>
                    <span className="platform-by">{entry.operatorId}</span>
                  </a>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </>
  );
}
