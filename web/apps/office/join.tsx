import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  Button,
  Failure,
  Pending,
  SearchField,
  Segmented,
  toast,
} from "../../../packages/ui/src";
import {
  counted,
  JOIN_ACTION,
  JOIN_BOTH,
  JOIN_KEEP,
  JOINED,
  joinOption,
  joinReplaced,
} from "../../../src/copy";
import type { PlayerRow } from "../../../src/team/players";
import { ApiError, get, workspaceKey } from "../../client";
import { QueryFailure } from "../../dashboard";
import { useRosterDenial } from "../../office-roster";
import { useWrite } from "../../use-write";
import { OfficePane, type PaneRow, PaneRows } from "./parts/office-pane";

type Moved = {
  teams: number;
  answers: number;
  replaced: number;
  stats: number;
  penalties: number;
  suspensions: number;
  phone: boolean;
  leagueLink: boolean;
  lineupSpots: number;
};
type Person = {
  personId: string;
  name: string;
  number: string;
  account: boolean;
  games: number;
};
const label = (row: { name: string; number: string }) =>
  [row.name || "Player", row.number].filter(Boolean).join(" ");
const games = (person: Person) =>
  person.games > 0 ? counted(person.games, "game") : undefined;

/** Two records of one person become one: pick the other record, then see who stays and what moves. */
export function JoinPane({
  guild,
  csrf,
  row,
  onClose,
}: {
  guild: string;
  csrf: string;
  row: PlayerRow;
  onClose: () => void;
}) {
  const write = useWrite(guild, csrf, "team");
  const denied = useRosterDenial(guild, "team-players");
  const [otherId, setOtherId] = useState("");
  const [keepThis, setKeepThis] = useState(true);
  const [find, setFind] = useState("");
  const people = useQuery({
    queryKey: [...workspaceKey(guild), "team-join-people"],
    queryFn: async ({ signal }) => {
      const result = await get<{ people: Person[]; guildId: string }>(
        "/api/team/players/join-people",
        { guild, signal },
      );
      if (result.guildId !== guild)
        throw new ApiError("Players unavailable.", 403);
      return result.people;
    },
    gcTime: 0,
    refetchOnWindowFocus: !otherId,
  });
  const here = people.data?.find((person) => person.personId === row.personId);
  const others =
    people.data?.filter((person) => person.personId !== row.personId) ?? [];
  const other = others.find((person) => person.personId === otherId);
  const mustKeep = !!here && !!other && here.account !== other.account;
  const keepHere = mustKeep ? here?.account : keepThis;
  const keep = keepHere ? here : other;
  const drop = keepHere ? other : here;
  const reviewing = !!here && !!other && !(here.account && other.account);
  const preview = useQuery({
    queryKey: [
      ...workspaceKey(guild),
      "team-join",
      keep?.personId,
      drop?.personId,
    ],
    queryFn: async ({ signal }) => {
      const result = await get<Moved & { guildId: string }>(
        "/api/team/players/join",
        {
          guild,
          signal,
          values: { keep: keep?.personId, drop: drop?.personId },
        },
      );
      if (result.guildId !== guild)
        throw new ApiError("Records unavailable.", 403);
      const {
        teams,
        answers,
        replaced,
        stats,
        penalties,
        suspensions,
        phone,
        leagueLink,
        lineupSpots,
      } = result;
      return {
        teams,
        answers,
        replaced,
        stats,
        penalties,
        suspensions,
        phone,
        leagueLink,
        lineupSpots,
      };
    },
    enabled: reviewing,
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: false,
    gcTime: 0,
  });
  const failure = people.error ?? preview.error;
  useEffect(() => {
    if (failure) denied(failure);
  }, [failure, denied]);
  const stale =
    write.error instanceof ApiError &&
    (write.error.field === "expectedJoin" || write.error.status === 400);
  const moved = preview.data;
  const ready =
    reviewing &&
    !!moved &&
    !preview.isFetching &&
    !preview.isError &&
    people.isSuccess &&
    !people.isFetching &&
    !write.isPending &&
    !stale;
  const join = () => {
    if (!ready || !keep || !drop) return;
    write.mutate(
      {
        action: "player-join",
        keepId: keep.personId,
        dropId: drop.personId,
        expectedJoin: { keep, drop, moved },
      },
      {
        onSuccess: () => {
          toast(JOINED);
          onClose();
        },
        onError: (error) => {
          denied(error);
        },
      },
    );
  };
  // The choice stays: the records and what moves are read again.
  const again = () => {
    write.reset();
    void people.refetch();
    void preview.refetch();
  };
  const back = () => {
    write.reset();
    setOtherId("");
  };

  if (!reviewing) {
    const wanted = find.trim().toLocaleLowerCase();
    const shown = others.filter((person) =>
      label(person).toLocaleLowerCase().includes(wanted),
    );
    return (
      <OfficePane title={`Join ${label(here ?? row)} with`} onClose={onClose}>
        {people.isPending && <Pending />}
        {people.isError && (
          <QueryFailure
            error={people.error}
            retry={() => void people.refetch()}
          />
        )}
        {people.isSuccess && (!here || !others.length) && (
          <p className="office-pane__note">
            {here ? "No other players" : "Player unavailable"}
          </p>
        )}
        {here && others.length > 0 && (
          <>
            {others.length > 8 && (
              <SearchField
                label="Find a player"
                hideLabel
                placeholder="Find a player"
                value={find}
                onChange={(event) => setFind(event.target.value)}
              />
            )}
            <PaneRows
              label="Players"
              rows={shown.map((person): PaneRow => {
                const blocked = here.account && person.account;
                return {
                  key: person.personId,
                  number: person.number,
                  name: person.name || "Player",
                  under: [
                    blocked
                      ? JOIN_BOTH
                      : person.account
                        ? "Discord account"
                        : "",
                  ],
                  end: blocked ? "Blocked" : games(person),
                  blocked,
                  onPress: blocked
                    ? undefined
                    : () => {
                        setOtherId(person.personId);
                        setKeepThis(true);
                      },
                };
              })}
            />
            {!shown.length && (
              <p className="office-pane__note">No matching players</p>
            )}
          </>
        )}
      </OfficePane>
    );
  }

  // Two records that read the same are told apart by their account and games.
  const same = label(here) === label(other);
  const option = (person: Person) => ({
    value: person === here ? "this" : "that",
    label: same
      ? joinOption(label(person), person.account, person.games)
      : label(person),
  });
  const side = (person: Person, stays: boolean): PaneRow => ({
    key: person.personId,
    number: person.number,
    name: person.name || "Player",
    under: [
      [person.account && "Discord account", games(person)]
        .filter(Boolean)
        .join(", "),
    ],
    end: stays ? "Stays" : "Joins it",
  });
  return (
    <OfficePane
      title="Review join"
      busy={write.isPending}
      onClose={onClose}
      refusal={write.error?.message}
      footer={
        <>
          <Button disabled={write.isPending} onClick={back}>
            Back
          </Button>
          {stale ? (
            <Button variant="primary" onClick={again}>
              Review join
            </Button>
          ) : (
            <Button variant="primary" disabled={!ready} onClick={join}>
              {JOIN_ACTION}
            </Button>
          )}
        </>
      }
    >
      {!mustKeep && (
        <div className="office-pane__fields">
          <Segmented
            label={JOIN_KEEP}
            value={keepThis ? "this" : "that"}
            options={[option(here), option(other)]}
            disabled={write.isPending || stale}
            onValueChange={(value) => {
              write.reset();
              setKeepThis(value === "this");
            }}
          />
        </div>
      )}
      {keep && drop && (
        <PaneRows
          label="Records"
          rows={[side(keep, true), side(drop, false)]}
        />
      )}
      {preview.isFetching && <Pending />}
      {preview.isError && !preview.isFetching && (
        <Failure error={preview.error} retry={() => void preview.refetch()} />
      )}
      {moved && !preview.isFetching && !preview.isError && (
        <>
          <h3 className="office-pane__group">Moves</h3>
          <PaneRows
            label="Moves"
            rows={(
              [
                ["Teams", moved.teams || undefined],
                ["Game records", moved.stats],
                ["Answers", moved.answers],
                ["Lineup spots", moved.lineupSpots],
                ["Penalties", moved.penalties],
                ["Suspensions", moved.suspensions],
                ["Phone number", Number(moved.phone)],
                ["League link", moved.leagueLink ? 1 : undefined],
              ] as const
            ).flatMap(([name, count]) =>
              count === undefined
                ? []
                : [{ key: name, name, end: String(count) }],
            )}
          />
          {keep && moved.replaced > 0 && (
            <p className="office-pane__note">
              {joinReplaced(label(keep), moved.replaced)}
            </p>
          )}
          <p className="office-pane__note">This cannot be undone.</p>
        </>
      )}
    </OfficePane>
  );
}
