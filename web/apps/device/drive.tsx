import { useState } from "react";
import type { Plan } from "../../../src/mobile/model";
import {
  driveKey,
  type Estimate,
  type Preferences,
} from "../../../src/mobile/planner";
import { Button } from "../../ui";
import type { Phone } from "./context";
import type { useCommand } from "./phone";

export function Drive({
  plan,
  phone,
  blocked,
  save,
  run,
}: {
  plan: Plan;
  phone: Phone;
  blocked: boolean;
  save: (settings: Preferences) => void;
  run: ReturnType<typeof useCommand>["run"];
}) {
  const { settings } = phone;
  const id = driveKey(plan);
  const saved = settings.drives?.find((item) => item.id === id);
  const [proposal, setProposal] = useState<Estimate>();
  const pending = proposal?.id === id ? proposal : undefined;
  const visible = pending ?? saved;
  function apply(estimate?: Estimate) {
    const stored = settings.drives?.filter((item) => item.id !== id) ?? [];
    save({
      ...settings,
      drives: estimate ? [estimate, ...stored.slice(0, 15)] : stored,
    });
    setProposal(undefined);
  }
  const ask = async () => {
    const result = await run("drive", { plan: plan.id });
    if (result?.ok && result.driveMinutes && result.estimatedAt)
      setProposal({ id, minutes: result.driveMinutes, at: result.estimatedAt });
  };
  return (
    <div className="trip-stack">
      <small className="trip-explanation">
        Use your current location for this trip only.
      </small>
      {visible && (
        <span>
          Drive · {visible.minutes} min
          {visible.at &&
            ` · estimated ${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(visible.at)}`}
        </span>
      )}
      <div className="actions">
        {pending ? (
          <>
            <Button
              disabled={blocked}
              variant="primary"
              onClick={() => apply(pending)}
            >
              Use for this trip
            </Button>
            <Button disabled={blocked} onClick={() => setProposal(undefined)}>
              Cancel
            </Button>
          </>
        ) : (
          <>
            <Button disabled={blocked} onClick={() => void ask()}>
              Estimate drive from here
            </Button>
            {saved && (
              <Button disabled={blocked} onClick={() => apply()}>
                Use saved times
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
