import { useState } from "react";
import { feel } from "../../../../packages/ui/src/feel";
import { clock, useWrite, weekdayLong } from "../shared";
import { useSkates } from "./context";

/** What the shop said no to, and about which session. */
export type Refusal = { words: string; about: string };

/** Takes a slot, or changes the hollow of the one I have. */
export function useReserve() {
  const { onSkates, told, zone, go, data } = useSkates();
  const { write, isBusy } = useWrite();
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const reserve = async (
    session: { id: string; startsAt: number; name: string },
    hollow: string,
    changing: boolean,
  ) => {
    const current = onSkates ?? told;
    setRefusal(null);
    const outcome = await write(
      "reserve",
      "reserve",
      {
        sessionId: session.id,
        hollow,
        ...(data.current ? {} : { currentHollow: current }),
        changeConfirmed: Boolean(current && current !== hollow),
      },
      { inlineFailure: true, recheck: true, waitForRead: true },
    );
    if (!outcome.ok) {
      if (outcome.kind === "failed") {
        feel("failure");
        setRefusal({ words: outcome.message, about: session.name });
      }
      return;
    }
    // The start of the session is never said as the time of a slot.
    const at = outcome.data.reserved?.at ?? null;
    const day = weekdayLong(at ?? session.startsAt, zone);
    feel("success");
    outcome.notify(
      `${changing ? "Changed" : "Reserved"} ${day}${at === null ? "" : `, ${clock(at, zone)}`}`,
    );
    go({ is: "home" });
  };
  return { reserve, busy: isBusy("reserve"), refusal, setRefusal };
}
