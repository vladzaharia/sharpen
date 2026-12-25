import { Notice, toast } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import type { Snapshot } from "../../../src/mobile/model";
import type { Phone } from "./context";
import type { useCommand } from "./phone";
import { offerOf, offWords, readWasOn } from "./was-on";

/** What signing out turned off, put back with one press. */
export function TurnOnAgain({
  scope,
  phone,
  snapshot,
  command: { run, pending },
  blocked,
}: {
  scope: string;
  phone: Phone;
  snapshot: Snapshot;
  command: ReturnType<typeof useCommand>;
  blocked: boolean;
}) {
  const offer =
    phone.status && offerOf(readWasOn(scope), phone.status, snapshot);
  if (!offer) return null;
  const restore = async () => {
    let all = true;
    if (offer.alerts)
      all = !!(await run("alerts", { enabled: true }))?.ok && all;
    for (const { plan, time } of offer.alarms)
      all = !!(await run("wake", { plan, time, enabled: true }))?.ok && all;
    if (offer.calendar)
      all = !!(await run("calendar", { enabled: true }))?.ok && all;
    if (all) toast("Turned on again", "neutral");
  };
  return (
    <div className="device-trip__trouble">
      <Notice tone="warning">
        {offWords(offer)}{" "}
        <button
          type="button"
          className={buttonClass({ variant: "quiet" })}
          disabled={blocked || !!pending}
          onClick={() => void restore()}
        >
          Turn on again
        </button>
      </Notice>
    </div>
  );
}
