import { queryOptions, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  RINK_FIELD,
  RINK_LINK,
  RINK_LINKED,
  RINK_LOOK_UP,
  RINK_NONE_FOUND,
  RINK_REMOVE,
  RINK_REMOVE_EFFECT,
  RINK_REMOVED,
  RINK_TRY_LATER,
  rinkLookLabel,
  rinkRemoveTitle,
} from "../../src/copy";
import type { TeamCandidate } from "../../src/stick-puck/types";
import type { companyNames } from "../../src/team/rink/company-names";
import type { rinkView } from "../../src/team/rink/link";
import { get, workspaceKey } from "../client";
import { Button, ConfirmDialog, Failure, Pending, toast } from "../ui";
import { useWrite } from "../use-write";
import { useWorkspace } from "../workspace";

export type RinkSchedule = ReturnType<typeof rinkView> & {
  names: ReturnType<typeof companyNames>;
  csrf: string;
};

type Looked = TeamCandidate[] | "none" | "later";

/** `GET /api/team/rink`: a team's rink links, the candidates its last look-ups kept, and the rinks it can look at. */
export const rinkScheduleQuery = (guild: string, team: string) =>
  queryOptions({
    queryKey: [...workspaceKey(guild), "team-rink", team],
    queryFn: ({ signal }) =>
      get<RinkSchedule>("/api/team/rink", {
        guild,
        values: { team },
        signal,
      }),
  });

const describe = (item: { name: string; season: string }) =>
  [item.name, item.season].filter(Boolean).join(" · ");

function RinkRows({
  team,
  teamName,
  data,
}: {
  team: string;
  teamName: string;
  data: RinkSchedule;
}) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, data.csrf, "rink");
  const [found, setFound] = useState<Record<string, Looked>>({});
  const [removing, setRemoving] = useState<
    RinkSchedule["links"][number] | null
  >(null);
  const named = data.companies.filter((company) => data.names[company]);
  const label = (company: string) => data.names[company] as string;
  const kept = (company: string): Looked | undefined => {
    const stored = data.candidates.find(
      (item) => item.company === company,
    )?.candidates;
    return found[company] ?? (stored?.length === 0 ? "none" : stored);
  };
  const look = (company: string) => {
    write.mutate(
      { op: "look", teamId: team, company },
      {
        onSuccess: (answer) => {
          const result = answer as unknown as {
            status: string;
            team?: TeamCandidate;
            candidates?: TeamCandidate[];
          };
          setFound((now) => ({
            ...now,
            [company]:
              result.status === "matched" && result.team
                ? [result.team]
                : result.status === "candidates" && result.candidates?.length
                  ? result.candidates
                  : result.status === "candidates"
                    ? "none"
                    : "later",
          }));
        },
      },
    );
  };
  const confirm = (company: string, rinkTeamId: number) =>
    write.mutate(
      { op: "confirm", teamId: team, company, rinkTeamId },
      {
        onSuccess: () => {
          setFound((now) => {
            const { [company]: _, ...rest } = now;
            return rest;
          });
          toast(RINK_LINKED);
        },
      },
    );
  const unlink = (company: string) =>
    write.mutate(
      { op: "unlink", teamId: team, company },
      {
        onSuccess: () => {
          setRemoving(null);
          toast(RINK_REMOVED);
        },
      },
    );
  const removed = data.links.find(
    (item) =>
      item.company === removing?.company &&
      item.rinkTeamId === removing.rinkTeamId,
  );
  return (
    <section className="stack settings-rinks">
      <h3>{RINK_FIELD}</h3>
      <div className={named.length > 1 ? "record-list" : undefined}>
        {named.map((company) => {
          const link = data.links.find((item) => item.company === company);
          const options = kept(company);
          return (
            <div key={company}>
              <div className="record">
                <div className="record-label">
                  <strong>{label(company)}</strong>
                  {link && <span>{describe(link)}</span>}
                </div>
                {link ? (
                  <Button
                    disabled={write.isPending}
                    onClick={() => {
                      write.reset();
                      setRemoving(link);
                    }}
                  >
                    {RINK_REMOVE}
                  </Button>
                ) : (
                  <Button
                    aria-label={rinkLookLabel(teamName, label(company))}
                    disabled={write.isPending}
                    onClick={() => look(company)}
                  >
                    {RINK_LOOK_UP}
                  </Button>
                )}
              </div>
              {!link && options === "none" && <p>{RINK_NONE_FOUND}</p>}
              {!link && options === "later" && <p>{RINK_TRY_LATER}</p>}
              {!link &&
                Array.isArray(options) &&
                options.map((item) => (
                  <div className="record" key={item.id}>
                    <div className="record-label">
                      <strong>{item.name}</strong>
                      {item.season && <span>{item.season}</span>}
                    </div>
                    <Button
                      variant="primary"
                      disabled={write.isPending}
                      onClick={() => confirm(company, item.id)}
                    >
                      {RINK_LINK}
                    </Button>
                  </div>
                ))}
            </div>
          );
        })}
      </div>
      {write.error instanceof Error && !removed && (
        <p className="field-error" role="alert">
          {write.error.message}
        </p>
      )}
      {removed && (
        <ConfirmDialog
          title={rinkRemoveTitle(removed.name)}
          tone="danger"
          confirm={RINK_REMOVE}
          busy={write.isPending}
          error={write.error}
          onClose={() => setRemoving(null)}
          onConfirm={() => unlink(removed.company)}
        >
          <p>{RINK_REMOVE_EFFECT}</p>
        </ConfirmDialog>
      )}
    </section>
  );
}

/** A team's rink schedule: look it up at a rink, confirm one of the teams found, or remove the link. */
export function RinkScheduleRead({
  team,
  teamName,
}: {
  team: string;
  teamName: string;
}) {
  const { guild } = useWorkspace();
  const query = useQuery(rinkScheduleQuery(guild, team));
  if (query.isPending) return <Pending />;
  if (query.error)
    return <Failure error={query.error} retry={() => void query.refetch()} />;
  if (!query.data.companies.some((company) => query.data.names[company]))
    return null;
  return <RinkRows team={team} teamName={teamName} data={query.data} />;
}
