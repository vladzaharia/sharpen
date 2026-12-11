import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  JOIN_RECORDS,
  joinBody,
  joinDiffering,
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
  differing: number;
  stats: number;
  suspensions: number;
};
const label = (row: PlayerRow) =>
  [row.name || row.discord?.name || "Player", row.number && `#${row.number}`]
    .filter(Boolean)
    .join(" ");

/** Join: a manager picks the second record of the same person and which of the two stays; the confirm says what moves. */
export function JoinPlayers({
  guild,
  csrf,
  row,
  rows,
  onClose,
}: {
  guild: string;
  csrf: string;
  row: PlayerRow;
  rows: PlayerRow[];
  onClose: () => void;
}) {
  const write = useWrite(guild, csrf, "team");
  const [otherId, setOtherId] = useState("");
  const [keepThis, setKeepThis] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const others = rows.filter(
    (item) => item.personId && item.personId !== row.personId,
  );
  const other = others.find((item) => item.personId === otherId);
  const keep = keepThis ? row : other;
  const drop = keepThis ? other : row;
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
    enabled: confirming && !!keep && !!drop,
    retry: false,
    gcTime: 0,
  });
  const join = () =>
    write.mutate(
      { action: "player-join", keepId: keep?.personId, dropId: drop?.personId },
      {
        onSuccess: () => {
          toast("Records joined.");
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
          disabled={!other || write.isPending}
          onClick={() => setConfirming(true)}
        >
          Join
        </Button>
      }
    >
      <SelectField
        label={`Same person as ${label(row)}`}
        value={otherId}
        empty="Choose a player"
        options={others.map((item) => ({
          value: item.personId ?? "",
          label: label(item),
        }))}
        onValueChange={setOtherId}
      />
      {other && (
        <fieldset className="work-choice">
          <legend>Keep</legend>
          {[
            { value: true, item: row },
            { value: false, item: other },
          ].map(({ value, item }) => (
            <label className="work-option" key={String(value)}>
              <input
                type="radio"
                name="join-keep"
                checked={keepThis === value}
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
          confirm="Join"
          tone="danger"
          busy={write.isPending}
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
              {preview.data.differing > 0 && (
                <p>{joinDiffering(label(keep), preview.data.differing)}</p>
              )}
            </>
          )}
        </ConfirmDialog>
      )}
    </Sheet>
  );
}
