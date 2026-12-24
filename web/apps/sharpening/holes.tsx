import { useState } from "react";
import { Button } from "../../../packages/ui/src";
import { wearOf } from "../../../packages/ui/src/wear";
import { monthDay } from "../../../src/core/game-clock";
import type { ProfileContext } from "../../client";
import { HollowSelect } from "../../ui";
import { inches } from "./bench/art";
import type { PairWork } from "./pair-work";

type Work = ProfileContext["profile"]["history"][number];
export const recent = (history: Work[]) =>
  [...history].sort((a, b) => b.created_at - a.created_at);
export const dayOf = (at: number, timeZone: string) =>
  monthDay(at / 1000, Date.now() / 1000, timeZone);
/** The last three hollows that were put on. */
export const Trio = ({ last, zone }: { last: Work[]; zone: string }) => (
  <ol className="grind-pair__trio" data-plain="">
    {last.slice(0, 3).map((item) => (
      <li key={item.id} data-wear={wearOf(item.id)}>
        <small>{dayOf(item.created_at, zone)}</small>
        <b>{inches(item.hollow_id)}</b>
      </li>
    ))}
  </ol>
);

/** What the player had last, and the two hollows kept for next time. */
export function Holes({
  work,
  context,
  name,
  zone,
}: {
  work: PairWork;
  context: ProfileContext;
  name: string;
  zone: string;
}) {
  const [open, setOpen] = useState(!work.known);
  const { holes, own, locked } = work;
  const last = recent(context.profile.history);
  const dirty =
    holes.current !== own.current || holes.preferred !== own.preferred;
  return (
    <section className="grind-pair__group" data-tour="grind-preferred">
      <header>
        <h3>{`${name}’s hollows`}</h3>
        <Button
          aria-expanded={open}
          aria-label={`Change ${name}’s hollows`}
          onClick={() => setOpen(!open)}
        >
          Change
        </Button>
      </header>
      {last.length > 0 && <Trio last={last} zone={zone} />}
      {open && (
        <div className="grind-pair__holes">
          <HollowSelect
            label="Preferred"
            catalog={context.hollows}
            value={holes.preferred}
            empty="Choose"
            required
            disabled={locked}
            onChange={(preferred) => work.editHoles({ preferred })}
          />
          <HollowSelect
            label="Current"
            catalog={context.hollows}
            value={holes.current}
            empty="Choose"
            required
            disabled={locked}
            onChange={(current) => work.editHoles({ current })}
          />
          {dirty && (
            <Button
              wide
              disabled={locked || !work.known}
              onClick={work.saveHollows}
            >
              Save hollows
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
