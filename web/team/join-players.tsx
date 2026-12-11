import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  JOIN_ACTION,
  JOIN_CHOOSE_PLAYER,
  JOIN_KEEP,
  JOIN_KEEP_ACCOUNT,
  JOIN_RECORDS,
  JOIN_TWO_ACCOUNTS,
  JOINED,
  joinBody,
  joinOption,
  joinReplaced,
  joinSame,
  joinTitle,
} from "../../src/copy";
import type { PlayerRow } from "../../src/team/players";
import { get, workspaceKey } from "../client";
import {
  Button,
  ConfirmDialog,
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
  const [otherId, setOtherId] = useState("");
  const [keepThis, setKeepThis] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const people = useQuery({
    queryKey: [...workspaceKey(guild), "team-join-people"],
    queryFn: ({ signal }) =>
      get<{ people: Person[] }>("/api/team/players/join-people", {
        guild,
        signal,
      }),
    gcTime: 0,
  });
  const here: Person = {
    personId: row.personId ?? "",
    name: row.name || row.discord?.name || "",
    number: row.number,
    account: !!row.discord,
    games: 0,
  };
  const others = (people.data?.people ?? []).filter(
    (item) => item.personId !== row.personId,
  );
  const other = others.find((item) => item.personId === otherId);
  // The record with the Discord account is the one to keep; with two accounts there is nothing to join.
  const mustKeep = other && here.account !== other.account;
  const bothAccounts = !!other && here.account && other.account;
  const keepHere = mustKeep ? here.account : keepThis;
  const keep = keepHere ? here : other;
  const drop = keepHere ? other : here;
  const preview = useQuery({
    queryKey: [
      ...workspaceKey(guild),
      "team-join",
      keep?.personId,
      drop?.personId,
    ],
    queryFn: ({ signal }) =>
      get<Moved>("/api/team/players/join", {
        guild,
        signal,
        values: { keep: keep?.personId ?? "", drop: drop?.personId ?? "" },
      }),
    enabled: confirming && !!keep && !!drop && !bothAccounts,
    retry: false,
    gcTime: 0,
  });
  const join = () =>
    write.mutate(
      { action: "player-join", keepId: keep?.personId, dropId: drop?.personId },
      {
        onSuccess: () => {
          toast(JOINED);
          onClose();
        },
      },
    );
  return (
    <Sheet
      title={JOIN_RECORDS}
      onClose={onClose}
      busy={write.isPending}
      footer={
        <Button
          variant="primary"
          disabled={!other || bothAccounts || write.isPending}
          onClick={() => setConfirming(true)}
        >
          {JOIN_ACTION}
        </Button>
      }
    >
      <SelectField
        label={joinSame(label(here))}
        value={otherId}
        empty={JOIN_CHOOSE_PLAYER}
        options={others.map((item) => ({
          value: item.personId,
          label: joinOption(label(item), item.account, item.games),
        }))}
        onValueChange={setOtherId}
      />
      {bothAccounts && <Notice tone="error">{JOIN_TWO_ACCOUNTS}</Notice>}
      {mustKeep && <Notice tone="neutral">{JOIN_KEEP_ACCOUNT}</Notice>}
      {other && !bothAccounts && (
        <fieldset className="work-choice">
          <legend>{JOIN_KEEP}</legend>
          {[
            { value: true, item: here },
            { value: false, item: other },
          ].map(({ value, item }) => (
            <label className="work-option" key={String(value)}>
              <input
                type="radio"
                name="join-keep"
                checked={keepHere === value}
                disabled={!!mustKeep && item.account !== true}
                onChange={() => setKeepThis(value)}
              />
              {label(item)}
            </label>
          ))}
        </fieldset>
      )}
      {confirming && keep && drop && (
        <ConfirmDialog
          title={joinTitle(label(keep), label(drop))}
          confirm={JOIN_ACTION}
          tone="danger"
          busy={write.isPending}
          disabled={!preview.data}
          error={write.error}
          onClose={() => {
            setConfirming(false);
            write.reset();
          }}
          onConfirm={() => {
            if (preview.data) join();
          }}
        >
          {preview.isError && (
            <Notice tone="error">{preview.error.message}</Notice>
          )}
          {preview.data && (
            <>
              <p>{joinBody(label(keep), preview.data)}</p>
              {preview.data.replaced > 0 && (
                <p>{joinReplaced(label(keep), preview.data.replaced)}</p>
              )}
            </>
          )}
        </ConfirmDialog>
      )}
    </Sheet>
  );
}
