import { useEffect } from "react";
import { Button } from "../../../../packages/ui/src";
import { HOLLOW_CHANGE_PASSES, passesPerBlade } from "../../../../src/copy";
import { HOLLOW_CATALOG } from "../../../../src/hollows";
import type { SharpeningReservation } from "../api";
import { useNeedsSignal } from "../next/signal";
import { clock, dateShort } from "../shared";
import { hollowWords } from "./blade";
import { firstSlot, useHeld, useSkates } from "./context";
import { Curves, Elsewhere, OnSkatesNow, Refused } from "./deck-parts";
import { useReserve } from "./use-reserve";

export function ChangeDeck({
  sessionId,
  slot,
}: {
  sessionId: string;
  slot: SharpeningReservation | null;
}) {
  const skates = useSkates();
  const { data, zone, available, onSkates, told, want, setWant } = skates;
  const { refusal, setRefusal } = useSkates();
  const noSignal = useNeedsSignal(
    slot ? "Changing a slot needs a signal" : "Reserving needs a signal",
  );
  const { reserve, busy } = useReserve();
  useHeld(busy);
  const session = data.sessions.find(({ id }) => id === sessionId);
  const chosen = HOLLOW_CATALOG.find(({ id }) => id === want);
  const gone = available.some(({ id }) => id === want) ? undefined : chosen?.id;
  const current = onSkates ?? told;
  const options = gone && chosen ? [...available, chosen] : available;
  const first = available[0]?.id;
  useEffect(() => {
    if (!want && first) setWant(first);
  }, [want, first, setWant]);
  const at = slot
    ? slot.at
    : session && firstSlot(session, { onSkates: current || null, want });
  const starts = slot?.startsAt ?? session?.startsAt;
  const same = want === current;
  const words = chosen ? hollowWords(chosen.label) : "";
  // A changed hollow is picked up from the start of the session, as the server
  // times it (`reservationArrival`); back to the one on the skates, the slot's
  // own time is only known to the next read.
  const moved =
    slot && want !== slot.hollowId && current && !same ? slot.startsAt : null;
  if (starts === undefined) return null;
  return (
    <form
      className="stride-skates__deck is-change"
      onSubmit={(event) => {
        event.preventDefault();
        void reserve(
          {
            id: sessionId,
            startsAt: starts,
            name: "",
          },
          want,
          Boolean(slot),
        );
      }}
    >
      <Curves
        label="Hollow, deepest first"
        options={options}
        value={want}
        gone={gone}
        onChange={(id) => {
          setWant(id);
          setRefusal(null);
        }}
      />
      <OnSkatesNow />
      <p className="stride-skates__sum is-wide">
        <span>
          {dateShort(at ?? starts, zone)}
          {at && (!slot || want === slot.hollowId) && `, ${clock(at, zone)}`}
          {slot && moved !== null && moved !== slot.at && (
            <>
              <s>
                <span className="sr-only">was </span>
                {clock(slot.at, zone)}
              </s>
              <b>{clock(moved, zone)}</b>
            </>
          )}
          {slot && moved !== null && moved === slot.at && (
            <>, {clock(moved, zone)}</>
          )}
        </span>
        {at && (!slot || want === slot.hollowId) && (
          <Elsewhere at={at} zone={zone} />
        )}
        {moved !== null && <Elsewhere at={moved} zone={zone} />}
        {current && !same && (
          <small>Changes go last, {passesPerBlade(HOLLOW_CHANGE_PASSES)}</small>
        )}
      </p>
      <Refused refusal={refusal} />
      <Button
        type="submit"
        variant="primary"
        size="big"
        wide
        blocked={noSignal}
        disabled={
          busy || !current || !chosen || !!gone || slot?.hollowId === want
        }
      >
        {slot ? "Save" : "Reserve"} {words}
        {!slot && at ? ` at ${clock(at, zone)}` : ""}
      </Button>
    </form>
  );
}
