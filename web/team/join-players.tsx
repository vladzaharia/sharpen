import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import {
  JOIN_ACTION,
  JOIN_CHOOSE_PLAYER,
  JOIN_KEEP,
  JOIN_KEEP_ACCOUNT,
  JOIN_RECORDS,
  JOIN_TWO_ACCOUNTS,
  JOINED,
  joinOption,
  joinReplaced,
  joinSame,
  joinTitle,
} from "../../src/copy";
import type { PlayerRow } from "../../src/team/players";
import { JerseyDisc } from "../brand";
import { ApiError, get, workspaceKey } from "../client";
import { QueryFailure } from "../dashboard";
import { useRosterDenial } from "../office-roster";
import {
  Button,
  ConfirmDialog,
  InFlight,
  Notice,
  SelectField,
  Sheet,
  toast,
} from "../ui";
import { useWrite } from "../use-write";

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
  [row.name || "Player", row.number && `#${row.number}`]
    .filter(Boolean)
    .join(" ");

/** Join: a manager picks the second record of the same person and which of the two stays; the confirm says what moves. */
export function JoinPlayers({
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
  const [review, setReview] = useState<{ keep: Person; drop: Person }>();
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
    refetchOnWindowFocus: !review,
  });
  const here = people.isSuccess
    ? people.data.find((person) => person.personId === row.personId)
    : undefined;
  const others = people.isSuccess
    ? people.data.filter((person) => person.personId !== row.personId)
    : [];
  const other = others.find((person) => person.personId === otherId);
  const mustKeep = here && other && here.account !== other.account;
  const bothAccounts = here?.account && other?.account;
  const blocked = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (bothAccounts) blocked.current?.scrollIntoView({ block: "center" });
  }, [bothAccounts]);
  const keepHere = mustKeep ? here?.account : keepThis;
  const keep = keepHere ? here : other;
  const drop = keepHere ? other : here;
  const preview = useQuery({
    queryKey: [
      ...workspaceKey(guild),
      "team-join",
      review?.keep.personId,
      review?.drop.personId,
    ],
    queryFn: async ({ signal }) => {
      const result = await get<Moved & { guildId: string }>(
        "/api/team/players/join",
        {
          guild,
          signal,
          values: { keep: review?.keep.personId, drop: review?.drop.personId },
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
    enabled: !!review && people.isSuccess,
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
  const ready =
    !!review &&
    preview.isSuccess &&
    !preview.isFetching &&
    people.isSuccess &&
    !people.isFetching &&
    !write.isPending &&
    !stale;
  const close = () => {
    setReview(undefined);
    if (stale) void people.refetch();
    write.reset();
  };
  const join = () => {
    if (!ready || !review || !preview.data) return;
    write.mutate(
      {
        action: "player-join",
        keepId: review.keep.personId,
        dropId: review.drop.personId,
        expectedJoin: { ...review, moved: preview.data },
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
  // Open the confirmation at its measured height. Focusing the safe footer
  // before a late preview grows can scroll the first identity out of sight.
  const checking = !!review && !preview.isFetched;
  const moved = preview.data;
  const separate =
    review &&
    (label(review.keep) === label(review.drop) ||
      label(review.keep).length + label(review.drop).length > 48);
  return (
    <Sheet
      title={JOIN_RECORDS}
      onClose={onClose}
      busy={write.isPending}
      footer={
        <Button
          variant="primary"
          disabled={
            !keep ||
            !drop ||
            !!bothAccounts ||
            checking ||
            people.isFetching ||
            write.isPending
          }
          onClick={() => {
            if (keep && drop) setReview({ keep, drop });
          }}
        >
          {checking ? <InFlight>Review join</InFlight> : "Review join"}
        </Button>
      }
    >
      {people.isPending && <InFlight>Loading players</InFlight>}
      {people.isError && (
        <QueryFailure
          error={people.error}
          retry={() => void people.refetch()}
        />
      )}
      {people.isSuccess && (!here || !others.length) && (
        <Notice tone="neutral">
          {here ? "No other players." : "Player unavailable."}
        </Notice>
      )}
      {here && others.length > 0 && (
        <>
          <div className="team-person">
            {here.number && <JerseyDisc number={here.number} size={32} />}
            <div>
              <strong>{here.name || "Player"}</strong>
              {here.account && <span>Discord account</span>}
            </div>
          </div>
          <SelectField
            label={joinSame(label(here))}
            disabled={checking}
            hideLabel
            required
            value={otherId}
            empty={JOIN_CHOOSE_PLAYER}
            options={others.map((item) => ({
              value: item.personId,
              label: joinOption(label(item), item.account, item.games),
            }))}
            onValueChange={(value) => {
              setOtherId(value);
              setKeepThis(true);
            }}
          />
          {bothAccounts && (
            <Notice tone="error">
              <span ref={blocked}>{JOIN_TWO_ACCOUNTS}</span>
            </Notice>
          )}
          {mustKeep && <Notice tone="neutral">{JOIN_KEEP_ACCOUNT}</Notice>}
          {other && !bothAccounts && (
            <fieldset className="join-options">
              <legend>{JOIN_KEEP}</legend>
              {[here, other].map((item) => (
                <label key={item.personId}>
                  <input
                    type="radio"
                    name="join-keep"
                    checked={keep?.personId === item.personId}
                    disabled={checking || (!!mustKeep && !item.account)}
                    onChange={() => setKeepThis(item === here)}
                  />
                  <span>
                    {joinOption(label(item), item.account, item.games)}
                  </span>
                </label>
              ))}
            </fieldset>
          )}
        </>
      )}
      {people.isSuccess && review && !checking && (
        <ConfirmDialog
          title={
            separate
              ? "Join these records?"
              : joinTitle(label(review.keep), label(review.drop))
          }
          confirm={JOIN_ACTION}
          tone="danger"
          busy={write.isPending}
          disabled={!ready}
          error={stale ? null : write.error}
          onClose={close}
          onConfirm={join}
        >
          {separate && (
            <dl className="roster-facts">
              <div>
                <dt>Move from</dt>
                <dd>
                  {joinOption(
                    label(review.drop),
                    review.drop.account,
                    review.drop.games,
                  )}
                </dd>
              </div>
              <div>
                <dt>Keep</dt>
                <dd>
                  {joinOption(
                    label(review.keep),
                    review.keep.account,
                    review.keep.games,
                  )}
                </dd>
              </div>
            </dl>
          )}
          {preview.isFetching && <InFlight>Checking records</InFlight>}
          {preview.isError && (
            <QueryFailure
              error={preview.error}
              retry={() => void preview.refetch()}
            />
          )}
          {stale && (
            <>
              <Notice tone="error">{write.error?.message}</Notice>
              <div className="actions">
                <Button onClick={close}>Review changes</Button>
              </div>
            </>
          )}
          {preview.isSuccess && moved && !stale && !preview.isFetching && (
            <>
              <strong>This cannot be undone.</strong>
              <dl className="roster-facts">
                {review.keep.account && !separate && (
                  <div>
                    <dt>Discord account</dt>
                    <dd>{label(review.keep)}</dd>
                  </div>
                )}
                {moved.teams > 0 && (
                  <div>
                    <dt>Teams</dt>
                    <dd>{moved.teams}</dd>
                  </div>
                )}
                {moved.answers > 0 && (
                  <div>
                    <dt>Answers</dt>
                    <dd>{moved.answers}</dd>
                  </div>
                )}
                {moved.stats > 0 && (
                  <div>
                    <dt>Game records</dt>
                    <dd>{moved.stats}</dd>
                  </div>
                )}
                {moved.penalties > 0 && (
                  <div>
                    <dt>Penalties</dt>
                    <dd>{moved.penalties}</dd>
                  </div>
                )}
                {moved.suspensions > 0 && (
                  <div>
                    <dt>Suspensions</dt>
                    <dd>{moved.suspensions}</dd>
                  </div>
                )}
                {moved.lineupSpots > 0 && (
                  <div>
                    <dt>Lineup spots</dt>
                    <dd>{moved.lineupSpots}</dd>
                  </div>
                )}
                {moved.leagueLink && (
                  <div>
                    <dt>League link</dt>
                    <dd>Moves</dd>
                  </div>
                )}
                {moved.phone && (
                  <div>
                    <dt>Phone number</dt>
                    <dd>Moves</dd>
                  </div>
                )}
              </dl>
              {moved.replaced > 0 && (
                <p>{joinReplaced(label(review.keep), moved.replaced)}</p>
              )}
            </>
          )}
        </ConfirmDialog>
      )}
    </Sheet>
  );
}
