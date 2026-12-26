import { useContext, useEffect, useId, useState } from "react";
import {
  Button,
  Checkbox,
  Form,
  ListRow,
  Refusal,
  RowList,
  TextField,
  toast,
} from "../../../../packages/ui/src";
import {
  printColor,
  printNumber,
  validColor,
} from "../../../../src/team/coaching/replay-print";
import { ApiError } from "../../../client";
import { useSignal } from "../../../offline/signal";
import { Task } from "../../../shell/side";
import { replayClock } from "./clock";
import { ReadContext } from "./context";
import type { Desk } from "./use-desk";

/** What is sent: the path looked at, the second of the film, and the number. */
export type NumberChange = { path: number; at: number } & (
  | { was: number; number: number | null }
  | { undo: true }
);
export type NumberChanged = { ok: true; twice?: true };
export type NumberChanges = {
  at: number;
  path: number;
  was: number;
  number: number | null;
}[];

/** One or two digits, and no number is written with a leading zero. */
export const typedNumber = (text: string) =>
  /^(0|[1-9]\d?)$/.test(text) ? Number(text) : undefined;

const refused = "That number can't be changed here.";

export function refusal(error: unknown) {
  if (!(error instanceof ApiError) || error.status >= 500)
    return "No answer. Try again.";
  return error.status === 409 || error.message === "Film changed. Try again."
    ? "Film changed. Try again."
    : refused;
}

/** The number on the followed skater, where it is one of ours. */
export const shownNumber = (
  followed: Desk["followed"],
  ours: Desk["catalog"],
): number | undefined =>
  followed?.print != null &&
  validColor(printColor(followed.print)) &&
  ours.has(followed.print)
    ? printNumber(followed.print)
    : undefined;

export function useWrongNumber(desk: Desk) {
  const api = useContext(ReadContext)?.numbers;
  const { id, revision } = desk;
  const [held, hold] = useState<{ id: string; list: NumberChanges }>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `revision` asks again
  useEffect(() => {
    if (!api) return;
    const stop = new AbortController();
    api
      .list(id, stop.signal)
      .then((list) => {
        if (!stop.signal.aborted) hold({ id, list });
      })
      .catch(() => {});
    return () => stop.abort();
  }, [api, id, revision]);
  // A film whose numbers can't be read can't be put right either.
  const changes = api && held?.id === id ? held.list : undefined;
  const [target, open] = useState<{ path: number; at: number; was: number }>();
  const [listing, list] = useState(false);
  const number = changes && shownNumber(desk.followed, desk.catalog);
  // An emptied list is closed: the next change must not bring it back.
  if (listing && changes && !changes.length) list(false);

  const send = async (change: NumberChange) => {
    if (!api) return;
    desk.pause();
    const answer = await api.change(id, change);
    desk.reread();
    return answer;
  };
  const undo = (path: number, at: number) =>
    send({ path, at, undo: true }).catch((error) =>
      toast(refusal(error), "error"),
    );

  return {
    changes: changes ?? [],
    number,
    target,
    listing,
    list,
    close: () => open(undefined),
    press: () => {
      if (number === undefined || !desk.followed) return;
      desk.pause();
      open({
        path: desk.followed.path,
        at: desk.state.seconds,
        was: number,
      });
    },
    save: async (next: number | null) => {
      if (!target) return;
      const { path, at } = target;
      const answer = await send({ ...target, number: next });
      open(undefined);
      toast(
        answer?.twice
          ? `${next} is on two skaters here. Neither counts.`
          : `Now ${next ?? "no number"}`,
        answer?.twice ? "neutral" : "success",
        { undo: () => void undo(path, at) },
      );
    },
    undo,
    go: (at: number) => desk.go(at, true),
  };
}
export type WrongNumber = ReturnType<typeof useWrongNumber>;

/** Last under the film, while one of ours with a number is followed. */
export function WrongNumberRow({
  desk,
  numbers,
}: {
  desk: Desk;
  numbers: WrongNumber;
}) {
  const online = useSignal().on;
  const follows = desk.following && !desk.net?.netOnly && desk.view === "auto";
  if (!follows || numbers.number === undefined) return null;
  return (
    <RowList label="Skater" className="hone-wrong-number__row">
      <ListRow
        name="Wrong number"
        open={
          <button type="button" disabled={!online} onClick={numbers.press} />
        }
      />
    </RowList>
  );
}

function NumberForm({ numbers }: { numbers: WrongNumber }) {
  const form = useId();
  const online = useSignal().on;
  const [text, type] = useState("");
  const [cannot, setCannot] = useState(false);
  const [error, fail] = useState<string>();
  const [busy, work] = useState(false);
  const next = cannot ? null : typedNumber(text);
  return (
    <Task
      title="Wrong number"
      paint="plus"
      onClose={numbers.close}
      busy={busy}
      unsaved={!!text || cannot}
      footer={
        <>
          <Button onClick={numbers.close}>Cancel</Button>
          <Button
            type="submit"
            form={form}
            variant="primary"
            disabled={!online || next === undefined}
            working={busy}
          >
            Save
          </Button>
        </>
      }
    >
      <Form
        id={form}
        className="hone-wrong-number__form"
        onSubmit={(event) => {
          event.preventDefault();
          if (busy || next === undefined) return;
          work(true);
          fail(undefined);
          numbers.save(next).catch((thrown) => {
            fail(refusal(thrown));
            work(false);
          });
        }}
      >
        <TextField
          label="Number"
          hint="Everyone on the team sees this number."
          inputMode="numeric"
          autoComplete="off"
          maxLength={2}
          disabled={cannot}
          value={text}
          onChange={(event) => type(event.target.value)}
        />
        <Checkbox
          label="Can't tell"
          checked={cannot}
          onCheckedChange={setCannot}
        />
        {error && <Refusal>{error}</Refusal>}
      </Form>
    </Task>
  );
}

/** The text button beside the film's figures, only once something changed. */
export function ChangedNumbersButton({ numbers }: { numbers: WrongNumber }) {
  if (!numbers.changes.length) return null;
  return (
    <button
      type="button"
      className="hone-wrong-number__all"
      onClick={() => numbers.list(true)}
    >
      Changed numbers
    </button>
  );
}

export function WrongNumberSides({ numbers }: { numbers: WrongNumber }) {
  const online = useSignal().on;
  return (
    <>
      {numbers.target && <NumberForm numbers={numbers} />}
      {numbers.listing && (
        <Task
          title="Changed numbers"
          paint="plus"
          onClose={() => numbers.list(false)}
        >
          <RowList label="Changed numbers" cells={{ lead: true, action: true }}>
            {numbers.changes.map((change) => (
              <ListRow
                key={`${change.path}-${change.at}`}
                lead={
                  <button
                    type="button"
                    className="hone-wrong-number__time"
                    onClick={() => numbers.go(change.at)}
                  >
                    {replayClock(change.at)}
                  </button>
                }
                name={`${change.was} to ${change.number ?? "no number"}`}
                action={
                  <Button
                    disabled={!online}
                    onClick={() => void numbers.undo(change.path, change.at)}
                  >
                    Change back
                  </Button>
                }
              />
            ))}
          </RowList>
        </Task>
      )}
    </>
  );
}
