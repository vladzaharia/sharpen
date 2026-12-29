import { useQuery } from "@tanstack/react-query";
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
  FILM_WORK,
  FIND_ACTION,
  NETWORKS_WORD,
} from "../../../../src/copy";
import { dayOfDate } from "../../../../src/core/game-clock";
import type { PlatformAudit } from "../../../../src/core/platform";
import { appHref, get } from "../../../client";
import { PrivateRead } from "../../../platform-read";
import { Sign } from "../../../shell/sign";
import { EmptyPage } from "../states";
import { clock, day } from "./days";
import { Screen, useGo } from "./parts";
import { systemName } from "./versions";

const ACTIONS: Record<string, string> = {
  "hone-on": "Turned on Hone",
  "hone-off": "Turned off Hone",
  "credit-grant": "Granted credits",
  "film-reconcile": "Counted an analysis reservation in full",
  suspend: "Paused",
  forget: "Left a player out of film and lineups",
  "forget-other": "Took an opponent’s number out of film",
  "person-removed": "Removed a person",
  "find-player": "Looked for a player",
  resume: "Resumed",
  gone: "Counted as gone",
  deleted: "Records deleted",
  "deletion-hold": "Held the deletion",
  "deletion-release": "Released the deletion",
  "deletion-stopped": "Deletion stopped",
  remove: "Removed",
  "remove-failed": "Remove failed",
  "retry-posts": "Retried posts",
  "retry-notices": "Retried notices",
  admin: "Used administrator access",
  "sign-out-everywhere": "Signed out everywhere",
  "remove-method": AUDIT_REMOVED_METHOD,
  "app-minimum": "Set the oldest version",
  "app-newest": "Corrected the newest build",
  "film-work": "Changed film work",
  "networks-word": "Changed new networks",
};

const FILM_WORDS = { ...FILM_WORK, ...NETWORKS_WORD };
const actionLabel = (action: string) => ACTIONS[action] ?? "Unknown action";
const normalize = (text: string) => text.trim().normalize("NFKC").toLowerCase();

type Kind = "all" | "servers" | "accounts" | "apps";
/** A row about the film machine is under All alone. */
const kindOf = (entry: PlatformAudit): Kind | "film" =>
  entry.app
    ? "apps"
    : entry.film
      ? "film"
      : entry.accountId
        ? "accounts"
        : "servers";
type Read = { csrf: string; audit: PlatformAudit[] };
const value = (minimum: NonNullable<PlatformAudit["app"]>["to"]) =>
  !minimum
    ? "any"
    : minimum.day
      ? `${minimum.held ? `${minimum.held}, ` : ""}${minimum.build} from ${dayOfDate(minimum.day, null)}`
      : String(minimum.build);
const changed = ({ from, to }: NonNullable<PlatformAudit["app"]>) =>
  `${value(from)} to ${value(to)}`;

export function AuditPage() {
  const query = useQuery({
    refetchOnWindowFocus: "always",
    queryKey: ["platform", "audit"],
    queryFn: ({ signal }) => get<Read>("/api/platform/audit", { signal }),
  });
  return (
    <Screen title="Audit" sign={<Sign of="past" />}>
      <PrivateRead query={query} what="the audit">
        {({ audit }) => <Log audit={audit} />}
      </PrivateRead>
    </Screen>
  );
}

export function Log({ audit }: { audit: PlatformAudit[] }) {
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState<Kind>("all");
  const go = useGo();
  if (!audit.length)
    return <EmptyPage sign={<Sign of="past" />}>No actions yet</EmptyPage>;
  const term = normalize(search);
  const matches = audit.filter(
    (entry) =>
      (kind === "all" || kind === kindOf(entry)) &&
      [
        entry.name,
        entry.operatorName,
        entry.guildId,
        entry.accountId,
        entry.operatorId,
        entry.app?.app,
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
          label={FIND_ACTION}
          hideLabel
          placeholder={FIND_ACTION}
          value={search}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setSearch(event.currentTarget.value)}
        />
        <Chips<Kind>
          label="Show"
          single
          options={[
            { value: "all", label: "All", count: audit.length },
            {
              value: "servers",
              label: "Servers",
              count: audit.filter((entry) => kindOf(entry) === "servers")
                .length,
            },
            {
              value: "accounts",
              label: ACCOUNTS_HEADING,
              count: audit.filter((entry) => entry.accountId).length,
            },
            {
              value: "apps",
              label: "Apps",
              count: audit.filter((entry) => entry.app).length,
            },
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
              const { app, film } = entry;
              const on = app
                ? `${app.app} on ${systemName(app.system)}: ${changed(app)}`
                : film
                  ? `${FILM_WORDS[film.from]} to ${FILM_WORDS[film.to]}`
                  : (entry.name ??
                    (entry.accountId ? "Unknown account" : "Unknown server"));
              const to = app
                ? "/platform/apps"
                : film
                  ? "/platform/film"
                  : entry.accountId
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
                      {clock(entry.at)}
                    </time>
                    <span
                      className={
                        entry.action === "remove-failed"
                          ? "platform-did platform-did--bad"
                          : "platform-did"
                      }
                    >
                      {app && !app.to
                        ? "Removed the oldest version"
                        : actionLabel(entry.action)}
                    </span>
                    <span className="platform-on">
                      {app || film ? (
                        <Sign of={app ? "appVersions" : "film"} />
                      ) : (
                        <Avatar name={on} size={24} />
                      )}
                      <span>{on}</span>
                    </span>
                    <span className="platform-by">
                      {/* A name can change and be shared: the ID says who it was. */}
                      <b>{entry.operatorName ?? "Unknown"}</b>
                      {entry.operatorId}
                    </span>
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
