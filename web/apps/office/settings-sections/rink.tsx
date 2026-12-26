import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button, ConfirmDialog, toast } from "../../../../packages/ui/src";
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
} from "../../../../src/copy";
import { Styles } from "../../../shell/styles";
import { useWrite } from "../../../use-write";
import { useWorkspace } from "../../../workspace";
import { FailedRead, LoadingRows } from "../states";
import css from "./league.css?url";
import {
  type FoundTeam,
  type RinkSchedule,
  rinkScheduleQuery,
} from "./league-data";

type Looked = FoundTeam[] | "none" | "later";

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
  const look = (company: string) =>
    write.mutate(
      { op: "look", teamId: team, company },
      {
        onSuccess: (answer) => {
          const result = answer as unknown as {
            status: string;
            team?: FoundTeam;
            candidates?: FoundTeam[];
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
    <>
      <ul className="office-league__rows">
        {named.flatMap((company) => {
          const link = data.links.find((item) => item.company === company);
          const options = link ? undefined : kept(company);
          const note = link
            ? [link.name, link.season].filter(Boolean).join(" · ")
            : options === "none"
              ? RINK_NONE_FOUND
              : options === "later"
                ? RINK_TRY_LATER
                : null;
          return [
            <li key={company}>
              <span className="office-league__who">
                <b>{label(company)}</b>
                {note && <small role="status">{note}</small>}
              </span>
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
            </li>,
            ...(Array.isArray(options)
              ? options.map((item) => (
                  <li
                    className="office-league__found"
                    key={`${company}-${item.id}`}
                  >
                    <span className="office-league__who">
                      <b>{item.name}</b>
                      {item.season && <small>{item.season}</small>}
                    </span>
                    <Button
                      aria-label={[`${RINK_LINK} ${item.name}`, item.season]
                        .filter(Boolean)
                        .join(", ")}
                      disabled={write.isPending}
                      onClick={() => confirm(company, item.id)}
                    >
                      {RINK_LINK}
                    </Button>
                  </li>
                ))
              : []),
          ];
        })}
      </ul>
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
          cancel="Keep the link"
          busy={write.isPending}
          error={write.error}
          onClose={() => setRemoving(null)}
          onConfirm={() => unlink(removed.company)}
        >
          <p>{RINK_REMOVE_EFFECT}</p>
        </ConfirmDialog>
      )}
    </>
  );
}

/** A team's rink schedule: look it up at a rink, confirm one of the teams found, or remove the link. */
export function RinkSchedules({
  team,
  teamName,
}: {
  team: string;
  teamName: string;
}) {
  const { guild } = useWorkspace();
  const query = useQuery(rinkScheduleQuery(guild, team));
  const data = query.data;
  if (data && !data.companies.some((company) => data.names[company]))
    return null;
  return (
    <section className="office-league office-league__rink">
      <Styles href={css} />
      <h2>{RINK_FIELD}</h2>
      {query.isPending ? (
        <LoadingRows what="the rink schedule" rows={3} />
      ) : query.error ? (
        <FailedRead
          strip
          what="the rink schedule"
          error={query.error}
          retry={() => void query.refetch()}
        />
      ) : (
        <RinkRows team={team} teamName={teamName} data={query.data} />
      )}
    </section>
  );
}
