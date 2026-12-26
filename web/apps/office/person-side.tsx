import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { officeAccess } from "../../../src/core/office";
import type { PeopleRow } from "../../../src/people";
import { ApiError, get, workspaceKey } from "../../client";
import { RosterStyles, useRosterDenial } from "../../office-roster";
import { type SideProps, useSide } from "../../shell/area";
import { Sign } from "../../shell/sign";
import { toast } from "../../ui";
import { useWrite } from "../../use-write";
import { useWorkspace } from "../../workspace";
import { JoinPane } from "./join";
import { OfficePane } from "./parts/office-pane";
import { PersonPane, ProfilePane } from "./person";
import { playerRef, selectionKey } from "./players-list";
import { playersQuery } from "./players-query";
import { EmptyPage, FailedRead, LoadingRows } from "./states";

/** One person beside whatever the office shows. It reads by itself: the row may be on no page. */
export function PersonSide({ rest, onClose }: SideProps) {
  // `person/<who>/<step>`: the step a word in the list named.
  const [ref = "", step] = rest.split("/");
  const scope = useWorkspace();
  const { guild } = scope;
  const manager = scope.manager && officeAccess(scope).teams;
  const hidden =
    (useSearch({ strict: false }) as { show?: string }).show === "hidden";
  const client = useQueryClient();
  const side = useSide();
  const roster = useQuery({
    ...playersQuery(guild, "", hidden ? "ignored" : ""),
    enabled: manager,
  });
  const record = manager ? roster.data : undefined;
  const write = useWrite(guild, record?.csrf ?? "", "team");
  const denied = useRosterDenial(guild, "team-players");
  const teams = useMemo(
    () => new Map((record?.teams ?? []).map((item) => [item.id, item])),
    [record],
  );
  const [joining, setJoining] = useState(false);
  // An old profile address names the Discord account.
  const row =
    record?.players.find((item) => playerRef(item) === ref) ??
    record?.players.find((item) => item.discord?.id === ref);
  // A league player who is linked becomes a person: the address follows, the side stays.
  const league = useRef<string>(undefined);
  if (row && !row.personId) league.current = row.links[0]?.ref;
  const became = row
    ? undefined
    : record?.players.find(
        (item) =>
          item.personId &&
          item.links.some((link) => link.ref === league.current),
      );
  const elsewhere = useQuery({
    queryKey: [...workspaceKey(guild), "team-players", "person", ref],
    queryFn: ({ signal }) =>
      get<{ person: PeopleRow }>("/api/people/person", {
        guild,
        values: { ref },
        signal,
      }),
    enabled: !!ref && (!manager || !!record),
    retry: false,
  });
  const profile = row ? undefined : elsewhere.data?.person.discord?.id;
  // Joined into another record: the account it went to is in the list under that one.
  const kept =
    became ??
    (profile
      ? record?.players.find((item) => item.discord?.id === profile)
      : undefined);
  const next = kept && playerRef(kept);
  const { replace } = side;
  useEffect(() => {
    if (next && next !== ref) replace(`person/${next}`);
  }, [next, ref, replace]);
  const run = (payload: object, done?: () => void) => {
    if (write.isPending) return;
    write.mutate(payload, {
      onSuccess: (result) => {
        toast((result as { message?: string }).message || "Saved.");
        done?.();
      },
      onError: (error) => {
        if (denied(error)) return;
        if (error instanceof ApiError && error.field === "matches")
          void client.invalidateQueries({
            queryKey: [...workspaceKey(guild), "team-players"],
          });
      },
    });
  };
  if (row && record)
    return (
      <>
        <RosterStyles />
        {joining ? (
          <JoinPane
            key={row.key}
            guild={guild}
            csrf={record.csrf ?? ""}
            row={row}
            onClose={() => setJoining(false)}
          />
        ) : (
          <PersonPane
            key={selectionKey(row)}
            step={step}
            row={row}
            state={elsewhere.data?.person.state}
            data={record}
            error={write.error}
            reset={write.reset}
            teams={teams}
            busy={write.isPending}
            run={run}
            onJoin={() => {
              write.reset();
              setJoining(true);
            }}
            onClose={onClose}
          />
        )}
      </>
    );
  if (profile)
    return (
      <>
        <RosterStyles />
        <ProfilePane key={profile} discordId={profile} onClose={onClose} />
      </>
    );
  const gone =
    elsewhere.error instanceof ApiError && elsewhere.error.status === 404;
  const failed = roster.error ?? elsewhere.error;
  const paused = [roster, elsewhere].some(
    (read) => !read.data && read.isPaused,
  );
  const known = elsewhere.data?.person;
  return (
    <OfficePane
      title={gone ? "Person not found" : (known?.name ?? "Person")}
      onClose={onClose}
    >
      {/* A refused record is said here too: a name alone would be an empty side. */}
      {gone ? (
        <EmptyPage sign={<Sign of="members" />} />
      ) : failed || paused ? (
        <FailedRead
          what="this person"
          error={failed}
          retry={() => {
            if (manager) void roster.refetch();
            void elsewhere.refetch();
          }}
        />
      ) : (
        !known && <LoadingRows what="this person" />
      )}
    </OfficePane>
  );
}
